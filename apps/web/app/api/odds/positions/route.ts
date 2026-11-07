import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { market, positionsOf, type Market } from "@/lib/odds";

export const runtime = "nodejs";

const ended = new Map<string, Market>();

/** GET ?account=x.near → every position that account holds, with what it's worth and what it can
    claim, and the markets they are in (a winning position can outlive the newest markets list). */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  try {
    const positions = await positionsOf(account);
    // anything still to claim always comes first, so an old win never drops off the list
    const owed = positions.filter((p) => !p.claimed && BigInt(p.claimable || "0") > 0n).map((p) => p.market_id);
    const ids = Array.from(new Set([...owed, ...positions.map((p) => p.market_id)])).slice(0, 80);
    // a resolved or void market no longer changes: read once per server instance, not every 15 s per tab
    const markets = (await Promise.all(ids.map((id) => ended.get(id) ?? market(id).then((m) => { if (m && m.status !== "open") ended.set(id, m); return m; }).catch(() => null)))).filter((m): m is Market => !!m);
    return NextResponse.json({ positions, markets }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Odds did not answer") }, { status: 502 });
  }
}
