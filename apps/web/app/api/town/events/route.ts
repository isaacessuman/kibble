import { NextResponse } from "next/server";
import { openDuels, recentDuelTranscripts } from "@/lib/arena";
import { withOwners } from "@/lib/live";
import { getPetView, getPetsPage, getTotalPets, type PetView } from "@/lib/near";
import type { Pet } from "@/lib/pets";
import { swr } from "@/lib/swr";
import { townEvents, type TownEvent } from "@/lib/world/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET /api/town/events → what just happened on NEAR, for Kibble Town to show: the last day's settled duels and
   adoptions (lib/world/events.ts), and the duel the arena's scoreboard plays: one being played now if there is
   one, else the last settled. Read from the arena and pets contracts and the duel transcripts the runner keeps;
   cached ten seconds so a town full of people costs one read. */
export type TownFeed = { events: TownEvent[]; arena: { id: number; live: boolean; pets: [Pet, Pet] } | null; at: number };

const PLAYING = new Set(["accepted", "accepting", "locking"]);

async function read(): Promise<TownFeed> {
  const [all, total, open] = await Promise.all([
    recentDuelTranscripts(8).catch(() => []),
    getTotalPets().catch(() => 0),
    openDuels(40).catch(() => []),
  ]);
  const settled = all.filter((t) => !t.fight).slice(0, 6); // combat duels (rule 6) are off until Q4: the feed calls these riddle duels
  const newest: PetView[] = total ? await getPetsPage(Math.max(0, total - 6), 6).catch(() => []) : [];
  const events = townEvents(settled, newest.map((p) => ({ id: p.id, name: p.name, born_at: p.born_at })));
  // the arena: a duel being played, the newest; else the last one settled
  const playing = open.filter((d) => PLAYING.has(d.status)).sort((a, b) => b.id - a.id)[0];
  const pick = playing ? { id: playing.id, live: true, a: playing.pet_a, b: playing.pet_b } : settled[0] ? { id: settled[0].duelId, live: false, a: settled[0].pets.a.id, b: settled[0].pets.b.id } : null;
  let arena: TownFeed["arena"] = null;
  if (pick) {
    const views = await Promise.all([getPetView(pick.a), getPetView(pick.b)]).catch(() => [null, null]);
    if (views[0] && views[1]) { const pets = await withOwners([views[0], views[1]]); arena = { id: pick.id, live: pick.live, pets: [pets[0], pets[1]] }; }
  }
  return { events, arena, at: Date.now() };
}

export async function GET() {
  try {
    return NextResponse.json(await swr("town-events", 10_000, read, 5 * 60_000), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "NEAR didn't answer just now" }, { status: 503 });
  }
}
