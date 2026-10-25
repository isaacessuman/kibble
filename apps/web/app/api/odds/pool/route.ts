import { NextResponse } from "next/server";
import { backerOf, poolInfo, quoteDeposit, quoteWithdraw } from "@/lib/odds";

export const runtime = "nodejs";

const ACCOUNT = /^[a-z0-9._-]{2,64}$/;
const YOCTO = /^\d{1,40}$/;

/** The pool that backs every market, for the Back the market page: its value, what is free and what is
    locked, one backer's position, and quotes for a deposit (NEAR in yocto) or a withdrawal (shares). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const account = q.get("account") ?? "";
  const amount = q.get("amount") ?? "";
  const shares = q.get("shares") ?? "";
  try {
    const [pool, backer, depositShares, withdrawNear] = await Promise.all([
      poolInfo(),
      ACCOUNT.test(account) ? backerOf(account) : Promise.resolve(null),
      YOCTO.test(amount) && amount !== "0" ? quoteDeposit(amount) : Promise.resolve(null),
      YOCTO.test(shares) && shares !== "0" ? quoteWithdraw(shares) : Promise.resolve(null),
    ]);
    return NextResponse.json({ pool, backer, depositShares, withdrawNear }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The pool did not answer" }, { status: 502 });
  }
}
