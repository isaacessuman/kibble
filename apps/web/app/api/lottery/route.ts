import { NextResponse } from "next/server";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { payoutOf, ticketsOf } from "@/lib/lottery";
import { lotteryPublic } from "@/lib/lottery-view";

export const runtime = "nodejs";

/* GET /api/lottery → the weekly pet lottery as the contract holds it: this week (its pets, tickets per pet,
   the pot), the last few drawn weeks with their draws, and the config. ?account=x.near adds that account's
   tickets this week and what it won in the drawn weeks. Read straight from lottery.kibble.near; cached a few
   seconds so a crowd watching the pot costs one read. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account");
  const st = await lotteryPublic().catch(() => null);
  if (!st) return NextResponse.json({ error: "The lottery can't be read right now" }, { status: 503 });
  // the same for everyone without an account: the CDN may keep it 5 s, so a crowd watching the pot costs one read
  if (!st.live || !account || !/^[a-z0-9_.-]{2,64}$/.test(account)) return NextResponse.json(st, { headers: { "Cache-Control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" } });
  // an account's tickets and payouts are up to six reads: a few a minute per caller (7 Nov scan)
  try { await rateLimit("lottery-account", callerIp(req), 30, 60_000, "Too many look-ups for now. Try again in a minute."); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const [mine, won] = await Promise.all([
    ticketsOf(st.week, account).catch(() => []),
    // this week once it is drawn (Saturday night) as well as the earlier drawn weeks
    Promise.all([...(st.current?.drawn ? [st.current] : []), ...st.past].map(async (p) => ({ week: p.week, ...((await payoutOf(Number(p.week), account).catch(() => null)) ?? { tickets: "0", amount: "0", paid: false }) }))),
  ]);
  return NextResponse.json({ ...st, mine: mine ?? [], won: won.filter((x) => BigInt(x.amount) > 0n) }, { headers: { "Cache-Control": "no-store" } });
}
