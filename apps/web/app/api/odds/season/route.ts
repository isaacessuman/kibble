import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { cached } from "@/lib/near";
import { SEASONS, chainId, firstCounted, seasonMarket, seasonNow, standings, sundays } from "@/lib/season";
import { snapKey, snapLevels } from "@/lib/odds-snap";
import { getPetsPage, getTotalPets, type PetView } from "@/lib/near";

export const runtime = "nodejs";

/** A season for the Trade page (?season=S2, else the current one): its market id, dates, and the points
    table so far. Seasons run back to back, so a page showing one season's market asks for that season. */
export async function GET(req: Request) {
  try {
    const asked = new URL(req.url).searchParams.get("season");
    // after the last season ends, keep showing it (its results and claims) rather than "opens soon"
    const s = (asked ? SEASONS.find((x) => (x.id === asked || chainId(x) === asked) && x.start <= Date.now() + 7 * 86_400_000) : null) ?? seasonNow() ?? SEASONS.filter((x) => x.start <= Date.now()).at(-1) ?? null;
    if (!s) return NextResponse.json({ season: null });
    const out = await cached(`odds:season:${s.id}`, 30_000, async () => {
      const m = await seasonMarket(s);
      const total = await getTotalPets().catch(() => 0);
      const pets: PetView[] = [];
      for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
      const field = m?.outcomes ?? pets.filter((p) => !p.abandoned).map((p) => p.id);
      // ties break on the levels from when the market opened, exactly as the result does
      const levels = (await snapLevels(snapKey.season(chainId(s))).catch(() => null)) ?? Object.fromEntries(pets.map((p) => [p.id, p.level]));
      const table = await standings(s, field, levels);
      // the Sundays its market counts (S1b: from 15 Nov)
      return { season: { ...s, sundays: sundays(s).filter((t) => t >= firstCounted(s)) }, marketId: m?.id ?? null, ...table };
    });
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Season did not answer") }, { status: 502 });
  }
}
