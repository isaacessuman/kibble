import "server-only";
import { getDoc, insertDoc, putDoc } from "./db";
import { getDuel, openDuels, recentDuelTranscripts, type Duel } from "./arena";
import { getPetView, type PetView } from "./near";
import { stageArt } from "./pets";

/* Duel of the day (31 Oct): the one duel the arena puts first. A duel live right now always wins the
   spot; otherwise the day's pick, chosen once a day and kept: an open challenge between two different
   species if there is one (the stage should show two kinds of pet), then the most evenly
   matched pets (newest first on a tie), else the day's most recent result. */

export type Featured = {
  duelId: number; state: "live" | "open" | "played"; a: string; b: string; species: { a: string; b: string }; levels: { a: number; b: number };
  /** each pet as it stands on the stage: its own colour, outfit or rare trait (lib/pets.ts stageArt) */
  art: { a: string; b: string };
  /** the day's pick, as opposed to another duel the arena's stage cycles through */
  day?: boolean;
};

/** One duel on the arena's stage. */
export const slideOf = (duelId: number, state: Featured["state"], a: PetView, b: PetView, day = false): Featured => ({
  duelId, state, a: a.name, b: b.name, species: { a: a.species, b: b.species }, levels: { a: a.level, b: b.level }, art: { a: stageArt(a), b: stageArt(b) }, day,
});
const dayKey = (now: number) => `misc-duel-of-day-${new Date(now).toISOString().slice(0, 10)}`;

async function describe(d: Duel, state: Featured["state"]): Promise<Featured | null> {
  const [a, b] = await Promise.all([getPetView(d.pet_a), getPetView(d.pet_b)]);
  if (!a || !b) return null;
  return slideOf(d.id, state, a, b, true);
}

export async function duelOfTheDay(now = Date.now()): Promise<Featured | null> {
  // live now: the duels the background runner is watching (lib/duel-sweep.ts)
  const sweep = await getDoc<{ seen?: Record<string, number> }>("misc-duel-sweep").catch(() => null);
  // only one the runner started watching in the last half hour: a duel stuck for days isn't "live now"
  for (const [key, since] of Object.entries(sweep?.seen ?? {}).sort((x, y) => Number(y[0]) - Number(x[0]))) {
    if (now - Number(since) > 30 * 60_000) continue;
    const d = await getDuel(Number(key)).catch(() => null);
    if (d?.status === "accepted") return describe(d, "live");
  }
  // v2 (31 Oct): picks made before species counted are picked again, once
  const kept = await getDoc<{ duelId: number; v?: number }>(dayKey(now)).catch(() => null);
  if (kept && kept.v === 2) {
    // an unreadable chain is not a missing duel: never re-pick (and overwrite) the day's duel over a hiccup
    const d = await getDuel(kept.duelId).catch(() => undefined);
    if (d === undefined) return null;
    // a pick that was called off (declined, cancelled, expired) never played: pick again
    if (d && d.status !== "cancelled") return describe(d, d.status === "settled" ? "played" : d.status === "accepted" ? "live" : d.status === "open" || d.status === "locking" || d.status === "accepting" ? "open" : "played");
  }
  const open = await openDuels().catch(() => [] as Duel[]);
  const views = await Promise.all(open.map(async (d) => ({ d, a: await getPetView(d.pet_a), b: await getPetView(d.pet_b) })));
  const same = (x: (typeof views)[number]) => (x.a!.species === x.b!.species ? 1 : 0);
  const best = views.filter((x) => x.a && x.b).sort((x, y) => same(x) - same(y) || Math.abs(x.a!.level - x.b!.level) - Math.abs(y.a!.level - y.b!.level) || y.d.id - x.d.id)[0];
  const pick = best?.d ?? null;
  if (pick) {
    await (kept ? putDoc(dayKey(now), "misc", { duelId: pick.id, v: 2 }) : insertDoc(dayKey(now), "misc", { duelId: pick.id, v: 2 })).catch(() => false);
    return describe(pick, "open");
  }
  const last = (await recentDuelTranscripts(1).catch(() => []))[0];
  if (!last) return null;
  const d = await getDuel(last.duelId).catch(() => null);
  return d ? describe(d, "played") : null;
}
