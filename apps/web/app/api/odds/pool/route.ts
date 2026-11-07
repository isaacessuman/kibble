import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { backerOf, lpUnlockAt, poolExposure, poolInfo, quoteDeposit, quoteWithdraw } from "@/lib/odds";

export const runtime = "nodejs";

const ACCOUNT = /^[a-z0-9._-]{2,64}$/;
const YOCTO = /^\d{1,40}$/;

/** The pool that backs every market, for the Earn page (KLP): its value, what is free and what is
    locked, one backer's position, and quotes for a deposit (NEAR in yocto) or a withdrawal (shares). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const account = q.get("account") ?? "";
  const amount = q.get("amount") ?? "";
  const shares = q.get("shares") ?? "";
  try {
    // each part on its own: one refused view (a rate-limited RPC) must not blank the others
    const parts = await Promise.allSettled([
      poolInfo(),
      ACCOUNT.test(account) ? backerOf(account) : Promise.resolve(null),
      // with the account, the quote counts the 0.003 NEAR kept from a first deposit; an older contract
      // that doesn't know the argument gets the plain quote
      YOCTO.test(amount) && amount !== "0" ? (ACCOUNT.test(account) ? quoteDeposit(amount, account).catch(() => quoteDeposit(amount)) : quoteDeposit(amount)) : Promise.resolve(null),
      YOCTO.test(shares) && shares !== "0" ? quoteWithdraw(shares, ACCOUNT.test(account) ? account : undefined) : Promise.resolve(null),
      // the same quote before the performance fee: the contract checks this gross amount against the free pool
      YOCTO.test(shares) && shares !== "0" ? quoteWithdraw(shares) : Promise.resolve(null),
      // before the contract has the view, the page falls back to its general wording
      ACCOUNT.test(account) ? lpUnlockAt(account).catch(() => null) : Promise.resolve(null),
      // the house's own stake (kibble.near backs the pool too, and pays no fee on gains): shown so a visitor
      // knows how much of the pool is the house's
      backerOf("kibble.near"),
      // every unsettled market's reserve and how its result is decided (cached 30 s)
      poolExposure(),
    ]);
    const [pool, backer, depositShares, withdrawNear, withdrawGross, unlock, house, exposure] = parts.map((p) => (p.status === "fulfilled" ? p.value : null)) as [Awaited<ReturnType<typeof poolInfo>> | null, Awaited<ReturnType<typeof backerOf>> | null, string | null, string | null, string | null, Awaited<ReturnType<typeof lpUnlockAt>> | null, Awaited<ReturnType<typeof backerOf>> | null, Awaited<ReturnType<typeof poolExposure>> | null];
    // without the pool itself nothing else means anything: say so, so the page shows "unavailable", not zeros
    if (!pool) return NextResponse.json({ error: "NEAR didn't answer just now; the pool's numbers will be back in a moment" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ pool, backer, depositShares, withdrawNear, withdrawGross, unlock, houseShare: parts[6].status === "fulfilled" ? (house?.share_ppm ?? 0) : null, exposure: exposure ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The pool did not answer") }, { status: 502 });
  }
}
