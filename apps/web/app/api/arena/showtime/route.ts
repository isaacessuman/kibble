import { drawStats, measuredDraw } from "@/lib/draw-rate";
import { NextResponse } from "next/server";
import { getPetView } from "@/lib/near";
import { duelElo } from "@/lib/elo";
import { duelOpening, duelOpening3 } from "@/lib/opening-odds";
import { takesDraw } from "@/lib/odds";
import { duelMarketRoom } from "@/lib/odds-ops";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/arena/showtime?a=PET&b=PET → what "Showtime" would be for this pair (design 2A, 31 Oct): whether
   the Kibble Odds pool has room for a market now, the bell the duel would run at, and the opening odds the
   market would open at (the same measured-brain and Elo blend the featured duels use), in parts per
   million: [a, b] or [a, b, draw]. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const a = url.searchParams.get("a"), b = url.searchParams.get("b");
  const room = await duelMarketRoom().catch(() => ({ ok: false, bell: 0 }));
  if (!a || !b || !validPetId(a) || !validPetId(b) || a === b) return NextResponse.json({ ...room, prices: null });
  const [pa, pb] = await Promise.all([getPetView(a).catch(() => null), getPetView(b).catch(() => null)]);
  if (!pa || !pb) return NextResponse.json({ ...room, prices: null });
  const draw = await takesDraw().catch(() => false);
  const elo = await duelElo(a, b).catch(() => undefined);
  const prices = draw ? duelOpening3(pa.level, pb.level, elo, await drawStats().then((st) => (m: number) => measuredDraw(st, pa.level, pb.level, m)).catch(() => undefined)) : duelOpening(pa.level, pb.level, elo);
  // Netlify's CDN keys a cached response by path only unless told to vary by the query (30 Oct gotcha)
  return NextResponse.json({ ...room, draw, prices }, { headers: { "Cache-Control": "public, max-age=60", "Netlify-Vary": "query=a|b" } });
}
