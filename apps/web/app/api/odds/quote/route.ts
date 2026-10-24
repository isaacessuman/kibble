import { NextResponse } from "next/server";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { quote } from "@/lib/intents";
import { market, ODDS } from "@/lib/odds";

export const runtime = "nodejs";

/* A bet from any chain: POST { marketId, outcome, beneficiary, originAsset, amount, refundTo, dry? }
   → a 1-Click quote whose wNEAR goes to the odds contract with the bet in the message. The contract
   buys the shares for `beneficiary`; if the market has closed by the time it lands, it bounces back. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { marketId?: string; outcome?: number; beneficiary?: string; originAsset?: string; amount?: string; refundTo?: string; dry?: boolean };
  const marketId = String(body.marketId ?? ""), beneficiary = String(body.beneficiary ?? "").trim(), refundTo = String(body.refundTo ?? "").trim();
  const outcome = Number(body.outcome);
  if (!/^\d{1,12}$/.test(marketId) || !Number.isInteger(outcome) || outcome < 0 || !/^[a-z0-9._-]{2,64}$/.test(beneficiary) || !body.originAsset || !/^\d+$/.test(String(body.amount ?? "")) || !refundTo) {
    return NextResponse.json({ error: "marketId, outcome, beneficiary, originAsset, amount and refundTo are required" }, { status: 400 });
  }
  try {
    await rateLimit("odds-quote", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const m = await market(marketId).catch(() => null);
  if (!m || !m.open || outcome >= m.outcomes.length) return NextResponse.json({ error: "That market is closed" }, { status: 409 });
  try {
    const q = await quote({ originAsset: String(body.originAsset), amount: String(body.amount), refundTo, dry: Boolean(body.dry), to: { recipient: ODDS, msg: { market_id: marketId, outcome, beneficiary }, feeBps: 0 } });
    return NextResponse.json(q);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Quote failed" }, { status: 502 });
  }
}
