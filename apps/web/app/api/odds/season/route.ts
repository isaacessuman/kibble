import { NextResponse } from "next/server";
import { cached } from "@/lib/near";
import { seasonMarket, seasonNow, standings, sundays } from "@/lib/season";
import { getPetsPage, getTotalPets, type PetView } from "@/lib/near";

export const runtime = "nodejs";

/** The current season for the Trade page: its market id, dates, and the points table so far. */
export async function GET() {
  try {
    const s = seasonNow();
    if (!s) return NextResponse.json({ season: null });
    const out = await cached(`odds:season:${s.id}`, 30_000, async () => {
      const m = await seasonMarket(s);
      const total = await getTotalPets().catch(() => 0);
      const pets: PetView[] = [];
      for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
      const field = m?.outcomes ?? pets.filter((p) => !p.abandoned).map((p) => p.id);
      const table = await standings(s, field, Object.fromEntries(pets.map((p) => [p.id, p.level])));
      return { season: { ...s, sundays: sundays(s) }, marketId: m?.id ?? null, ...table };
    });
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Season did not answer" }, { status: 502 });
  }
}
