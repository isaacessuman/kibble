import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { rnearAccount, rnearSummary, rnearTx } from "@/lib/rnear";

export const runtime = "nodejs";

const ACCOUNT = /^[a-z0-9._-]{2,64}$/;

/** rNEAR on the Earn page (lib/rnear.ts): the price, RHEA's APY and, with ?account=, that account's rNEAR. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  const [summary, mine] = await Promise.allSettled([rnearSummary(), ACCOUNT.test(account) ? rnearAccount(account) : Promise.resolve(null)]);
  if (summary.status === "rejected") return NextResponse.json({ error: publicError(summary.reason, "rNEAR didn't answer just now. Try again in a moment.") }, { status: 502 });
  return NextResponse.json({ ...summary.value, account: mine.status === "fulfilled" ? mine.value : null }, { headers: { "Cache-Control": "no-store" } });
}

/** POST { action: stake | unstake | instant | withdraw, accountId, amount? } → the transaction for the player's
    wallet to sign. Nothing is sent from here. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: unknown; accountId?: unknown; amount?: unknown };
  const accountId = typeof body.accountId === "string" ? body.accountId : "";
  if (!ACCOUNT.test(accountId)) return NextResponse.json({ error: "Connect a NEAR wallet first" }, { status: 400 });
  try {
    await rateLimit("rnear-tx", callerIp(req), 60, 60 * 60_000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    return NextResponse.json(await rnearTx(String(body.action ?? ""), accountId, typeof body.amount === "string" ? body.amount : undefined));
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Couldn't build that just now. Try again in a moment.") }, { status: 400 });
  }
}
