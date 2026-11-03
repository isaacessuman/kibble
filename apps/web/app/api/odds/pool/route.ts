import { NextResponse } from "next/server";
import { backerOf, lpUnlockAt, poolInfo, quoteDeposit, quoteWithdraw } from "@/lib/odds";
import { klpApr7d } from "@/lib/klp-history";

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
    const [pool, backer, depositShares, withdrawNear, withdrawGross, unlock] = await Promise.all([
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
    ]);
    const apr = await klpApr7d(Date.now(), pool).catch(() => null);
    return NextResponse.json({ pool, backer, depositShares, withdrawNear, withdrawGross, apr, unlock }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The pool did not answer" }, { status: 502 });
  }
}
