import { NextResponse } from "next/server";
import { cached } from "@/lib/near";
import { SEASONS, seasonMarket, seasonNow, standings, sundays } from "@/lib/season";
import { snapKey, snapLevels } from "@/lib/odds-snap";
import { getPetsPage, getTotalPets, type PetView } from "@/lib/near";

export const runtime = "nodejs";

/** The current season for the Trade page: its market id, dates, and the points table so far. */
export async function GET() {
  try {
    // after the last season ends, keep showing it (its results and claims) rather than "opens soon"
    const s = seasonNow() ?? SEASONS.filter((x) => x.start <= Date.now()).at(-1) ?? null;
    if (!s) return NextResponse.json({ season: null });
    const out = await cached(`odds:season:${s.id}`, 30_000, async () => {
      const m = await seasonMarket(s);
      const total = await getTotalPets().catch(() => 0);
      const pets: PetView[] = [];
      for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
      const field = m?.outcomes ?? pets.filter((p) => !p.abandoned).map((p) => p.id);
      // ties break on the levels from when the market opened, exactly as the result does
      const levels = (await snapLevels(snapKey.season(s.id)).catch(() => null)) ?? Object.fromEntries(pets.map((p) => [p.id, p.level]));
      const table = await standings(s, field, levels);
      return { season: { ...s, sundays: sundays(s) }, marketId: m?.id ?? null, ...table };
    });
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Season did not answer" }, { status: 502 });
  }
}
