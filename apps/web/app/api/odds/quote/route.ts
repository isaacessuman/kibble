import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { quote } from "@/lib/intents";
import { market, ODDS } from "@/lib/odds";
import { microShares, sharesFor, toYocto, yocto } from "@/lib/odds-math";
import { dryRefundFor } from "@/lib/dry-refund";

/** Kibble's app fee on a bet paid from another chain (28 Oct): 0.25%, taken by NEAR Intents in the swap. */
const CROSS_CHAIN_FEE_BPS = 25;

export const runtime = "nodejs";

/* A bet from any chain: POST { marketId, outcome, beneficiary, originAsset, amount, refundTo, dry? }
   → a 1-Click quote whose wNEAR goes to the odds contract with the bet in the message. The contract
   buys the shares for `beneficiary`; if the market has closed by the time it lands, it bounces back. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { marketId?: string; outcome?: number; beneficiary?: string; originAsset?: string; amount?: string; refundTo?: string; dry?: boolean; referrer?: string };
  const dry = Boolean(body.dry);
  const marketId = String(body.marketId ?? "");
  // a dry run (1 Nov) needs no wallet and no address: it is a real, signed 1Click quote with no deposit
  // address, so it can't move money, and judges can try the money path with no funds
  const beneficiary = String(body.beneficiary ?? "").trim() || (dry ? "dry-run.near" : "");
  const refundTo = String(body.refundTo ?? "").trim() || (dry ? dryRefundFor(String(body.originAsset ?? "")) ?? "" : "");
  const outcome = Number(body.outcome);
  if (dry && body.originAsset && !refundTo) return NextResponse.json({ error: "For a dry run from this chain, enter any refund address on it: a dry run never uses it." }, { status: 400 });
  if (!/^\d{1,12}$/.test(marketId) || !Number.isInteger(outcome) || outcome < 0 || !/^[a-z0-9._-]{2,64}$/.test(beneficiary) || !body.originAsset || !/^\d+$/.test(String(body.amount ?? "")) || !refundTo) {
    return NextResponse.json({ error: "marketId, outcome, beneficiary, originAsset, amount and refundTo are required" }, { status: 400 });
  }
  try {
    await rateLimit("odds-quote", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  // a chain read that fails is said as such, not as a closed market
  const m = await market(marketId).catch(() => undefined);
  if (m === undefined) return NextResponse.json({ error: "Couldn't read the market just now. Try again in a moment." }, { status: 503 });
  if (!m || outcome >= m.outcomes.length || (!dry && !m.open)) return NextResponse.json({ error: "That market is closed" }, { status: 409 });
  // a refused arrival would go back through NEAR Intents, not to the person: only quote a bet the market
  // will surely take when the swap lands (up to an hour), never one into a pause or past the close
  const closeMs = Number(BigInt(m.close_at) / 1_000_000n);
  const pausedUntil = (m as { paused_until?: string | null }).paused_until;
  if (!dry && ((m as { guardian_paused?: boolean }).guardian_paused || (pausedUntil && Number(BigInt(pausedUntil) / 1_000_000n) > Date.now()))) return NextResponse.json({ error: "That market is paused right now. Pay with NEAR, or try again later." }, { status: 409 });
  if (!dry && closeMs - Date.now() < 60 * 60_000) return NextResponse.json({ error: "Paying from another chain closes an hour before the market does. Pay with NEAR instead." }, { status: 409 });
  if (!dry && (m.barred ?? []).includes(beneficiary)) return NextResponse.json({ error: "That account owns a pet in this market, so it can't trade it." }, { status: 409 });
  try {
    const base = { originAsset: String(body.originAsset), amount: String(body.amount), refundTo };
    const ref = typeof body.referrer === "string" && /^[a-z0-9._-]{2,64}$/.test(body.referrer) && body.referrer !== beneficiary ? body.referrer : undefined;
    const msg: { market_id: string; outcome: number; beneficiary: string; min_shares?: string; referrer?: string } = { market_id: marketId, outcome, beneficiary, ...(ref ? { referrer: ref } : {}) };
    if (!body.dry) {
      // the cross-chain leg takes minutes, so the bet carries a floor: 85% of the shares it would buy
      // at today's price, after the fee (at most 6%) and a first trade's storage (0.01). A market that
      // moved further than that refunds it in full.
      const est = await quote({ ...base, dry: true, to: { recipient: ODDS, msg, feeBps: CROSS_CHAIN_FEE_BPS } });
      if (yocto(est.amountOut) < 0.03) return NextResponse.json({ error: "That's too small to bet from another chain: it should bring at least 0.03 NEAR." }, { status: 400 });
      const shares = sharesFor(m.shares.map((x, k) => yocto(x) + (m.tilt?.[k] ? microShares(m.tilt[k]) : 0)), yocto(m.b), outcome, Math.max(0, yocto(est.amountOut) - 0.01) * 0.94);
      // 5% leeway (audit 28 Oct; it was 15%): a bet that would fill worse than that is refunded in NEAR
      msg.min_shares = toYocto(shares * 0.95);
    }
    const q = await quote({ ...base, dry, to: { recipient: ODDS, msg, feeBps: CROSS_CHAIN_FEE_BPS } });
    // a shared deposit address with a memo (XRP, TON): the bet's records and /status are keyed by the address
    if (q.depositMemo) return NextResponse.json({ error: "This chain uses a shared deposit address with a memo, which bets don't support yet. Pick another coin." }, { status: 400 });
    if (dry) {
      // what the arriving NEAR would buy at today's price, after the fee (at most 6%) and a first trade's storage
      const shares = sharesFor(m.shares.map((x, k) => yocto(x) + (m.tilt?.[k] ? microShares(m.tilt[k]) : 0)), yocto(m.b), outcome, Math.max(0, yocto(q.amountOut) - 0.01) * 0.94);
      // the same floor a real bet has, said rather than quoted as if it would go through
      const belowMin = yocto(q.amountOut) < 0.03;
      return NextResponse.json({ ...q, dry: true, depositAddress: "", sharesEst: shares, belowMin, refundPlaceholder: !String(body.refundTo ?? "").trim() });
    }
    return NextResponse.json(q);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Quote failed") }, { status: 502 });
  }
}
