import "server-only";
import { getDoc, insertDoc, listPrefix, putDoc } from "./db";

/* The crowd at a duel (31 Oct): who is watching, cheers for each side, and a free "who will win?" pick.
   No money and no account: a viewer is a random id this browser keeps. Every viewer writes only its own
   records (a heartbeat, its cheer counts, its one pick), so a crowd never overwrites itself; totals are
   read by prefix. Picks close once the riddle is drawn, so nobody picks after seeing it. */

export type Side = "a" | "b";
/** a free pick may also be a draw (31 Oct); cheers are only for a pet */
export type Pick = Side | "draw";
export type Crowd = { watching: number; cheers: { a: number; b: number }; picks: { a: number; b: number; draw: number }; mine: Pick | null };
const WATCHING_MS = 25_000;
const MAX_CHEERS = 50;
export const validViewer = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{16,32}$/.test(v);

const viewKey = (duel: number, v: string) => `misc-duelcrowd-${duel}-view-${v}`;
const cheerKey = (duel: number, v: string) => `misc-duelcrowd-${duel}-cheer-${v}`;
const pickKey = (duel: number, v: string) => `misc-duelcrowd-${duel}-pick-${v}`;

export async function crowd(duel: number, viewer: string | null, now = Date.now()): Promise<Crowd> {
  const [views, cheers, picks] = await Promise.all([
    listPrefix<{ at: number }>(`misc-duelcrowd-${duel}-view-`, 500).catch(() => []),
    listPrefix<{ a: number; b: number }>(`misc-duelcrowd-${duel}-cheer-`, 500).catch(() => []),
    listPrefix<{ side: Pick }>(`misc-duelcrowd-${duel}-pick-`, 1000).catch(() => []),
  ]);
  const sum = (s: Side) => cheers.reduce((n, c) => n + Math.min(MAX_CHEERS, Number(c.data?.[s] ?? 0)), 0);
  const count = (s: Pick) => picks.filter((p) => p.data?.side === s).length;
  const mine = viewer ? picks.find((p) => p.key === pickKey(duel, viewer))?.data.side ?? null : null;
  return { watching: views.filter((v) => now - Number(v.data?.at ?? 0) < WATCHING_MS).length, cheers: { a: sum("a"), b: sum("b") }, picks: { a: count("a"), b: count("b"), draw: count("draw") }, mine };
}

export const heartbeat = (duel: number, viewer: string) => putDoc(viewKey(duel, viewer), "misc", { at: Date.now() });

/** One more cheer from this viewer for a side (each viewer counts at most 50 per side). */
export async function cheer(duel: number, viewer: string, side: Side): Promise<void> {
  const have = (await getDoc<{ a: number; b: number }>(cheerKey(duel, viewer)).catch(() => null)) ?? { a: 0, b: 0 };
  if (have[side] >= MAX_CHEERS) return;
  await putDoc(cheerKey(duel, viewer), "misc", { ...have, [side]: have[side] + 1 });
}

/** This viewer's own pick, by one read. */
export const myPick = async (duel: number, viewer: string): Promise<Pick | null> => (await getDoc<{ side: Pick }>(pickKey(duel, viewer)))?.side ?? null;

/** This viewer's pick, once: the first one counts. One pick per address too (`addr`, a keyed hash of the
    caller's address, so no address is stored): a fresh viewer id from the same address can't pick again. */
export async function pick(duel: number, viewer: string, side: Pick, addr: string): Promise<boolean | "address"> {
  if (await getDoc(pickKey(duel, viewer)).catch(() => null)) return false;
  if (!(await insertDoc(`misc-duelcrowd-${duel}-pickaddr-${addr}`, "misc", { at: Date.now() }))) return "address";
  return insertDoc(pickKey(duel, viewer), "misc", { side, at: Date.now() });
}
