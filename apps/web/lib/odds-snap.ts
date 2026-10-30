import "server-only";
import { deleteDoc, getDoc, insertDoc } from "./db";

/* What a market's pets were when it opened. Level picks the model a pet answers with and settles
   Sunday draws and season ties, so it is fixed when trading starts: XP a pet gains after that, fed
   by anyone, can't change a result people have already priced. Markets opened before these
   snapshots existed fall back to the pet's level at the time. */

type Snap = { at: number; levels: Record<string, number> };

export const snapKey = {
  riddle: (day: string, pet: string) => `misc-odds-snap-riddle-${day}-${pet}`,
  week: (week: string) => `misc-odds-snap-week-${week}`,
  season: (season: string) => `misc-odds-snap-season-${season}`,
  duel: (duelId: number) => `misc-odds-snap-duel-${duelId}`,
};

/** Record the field's levels, once: written just before the market opens, and never overwritten,
    so a retry or a failed read later can't move the levels after people have traded. */
export async function snapshot(key: string, pets: Array<{ id: string; level: number }>): Promise<void> {
  await insertDoc(key, "misc", { at: Date.now(), levels: Object.fromEntries(pets.map((p) => [p.id, p.level])) } satisfies Snap).catch(() => false);
}

export async function snapLevels(key: string): Promise<Record<string, number> | null> {
  return (await getDoc<Snap>(key).catch(() => null))?.levels ?? null;
}

/** A pet's level when its market opened, else `fallback`. */
export async function snapLevel(key: string, petId: string, fallback: number): Promise<number> {
  return (await snapLevels(key))?.[petId] ?? fallback;
}

/** After a failed open: the snapshot goes unless the market opened after all, so the next try fixes the
    levels as they are then, not an hour or more ago. `market` answers null when there is no market; a
    failed read keeps the snapshot, since the market may be open. True when it was dropped. */
export async function dropSnapUnlessOpened(key: string, market: () => Promise<unknown>): Promise<boolean> {
  const m = await market().catch(() => "unknown");
  if (m !== null && m !== undefined) return false;
  await deleteDoc(key).catch(() => undefined);
  return true;
}
