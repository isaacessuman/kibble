import { NextResponse } from "next/server";
import { openDuels, recentDuelTranscripts } from "@/lib/arena";
import { withForms } from "@/lib/care";
import { fromView, withOwners } from "@/lib/live";
import { getPetView } from "@/lib/near";
import type { Pet } from "@/lib/pets";
import { swr } from "@/lib/swr";
import { theatreOf, type TheatreDuel } from "@/lib/world/theatre";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET /api/town/arena → what the arena in Kibble Town can show on its sand: the duel being played now, if
   there is one, and the last dozen settled, each with every round it kept (lib/world/theatre.ts) and both pets
   as they looked that day. Read from the arena contract and the transcripts the duel runner saves; cached
   fifteen seconds. */
export type ArenaBill = {
  live: { id: number; pets: [Pet, Pet] } | null;
  past: Array<TheatreDuel & { pets: [Pet, Pet] }>;
  at: number;
};

const PLAYING = new Set(["accepted", "accepting", "locking"]);

async function read(): Promise<ArenaBill> {
  const [settled, open] = await Promise.all([recentDuelTranscripts(12).catch(() => []), openDuels(40).catch(() => [])]);
  const playing = open.filter((d) => PLAYING.has(d.status)).sort((a, b) => b.id - a.id)[0];
  let live: ArenaBill["live"] = null;
  if (playing) {
    const views = await Promise.all([getPetView(playing.pet_a), getPetView(playing.pet_b)]).catch(() => [null, null]);
    if (views[0] && views[1]) { const p = await withOwners([views[0], views[1]]); live = { id: playing.id, pets: [p[0], p[1]] }; }
  }
  const fight = (t: (typeof settled)[number]) => !!t.fight; // combat duels are played on their own page, not as riddles
  const past = await Promise.all(settled.filter((t) => !fight(t) && t.pets?.a && t.pets?.b).map(async (t) => {
    const pets = await withForms([fromView(t.pets.a), fromView(t.pets.b)]);
    return { ...theatreOf(t), pets: [pets[0], pets[1]] as [Pet, Pet] };
  }));
  return { live, past, at: Date.now() };
}

export async function GET() {
  try {
    return NextResponse.json(await swr("town-arena", 15_000, read, 15 * 60_000), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "NEAR didn't answer just now" }, { status: 503 });
  }
}
