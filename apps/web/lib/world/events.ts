/* What just happened on NEAR, for the town to show (GET /api/town/events): duels settled by the arena and
   pets adopted on the pets contract, newest first, each with where in town it belongs and a link to check it.
   Only real records go in: a settled duel's transcript (with its transaction) and a pet's own birth time on chain. */

import type { CelebrateAt } from "./engine";
import type { Palette } from "./show";

export type TownEvent = { id: string; kind: "duel" | "pet"; at: number; text: string; href: string; tx?: string; place: CelebrateAt; palette: Palette };

/** How far back the feed reaches, and how many it keeps. */
export const EVENTS_WINDOW_MS = 24 * 60 * 60_000, EVENTS_MAX = 8;

type Settled = { duelId: number; settledAt: number; tx?: string; referee: { winner: "a" | "b" | "draw" }; pets: { a: { id: string; name: string }; b: { id: string; name: string } } };
type Born = { id: string; name: string; born_at: number };

export function townEvents(settled: Settled[], born: Born[], now = Date.now()): TownEvent[] {
  const out: TownEvent[] = [];
  for (const t of settled) {
    const { a, b } = t.pets, w = t.referee.winner;
    out.push({
      id: `duel:${t.duelId}`, kind: "duel", at: t.settledAt, href: `/duel/${t.duelId}`, tx: t.tx, place: "arena", palette: w === "draw" ? "blue" : "gold",
      text: w === "draw" ? `${a.name} and ${b.name} drew a riddle duel` : `${w === "a" ? a.name : b.name} beat ${w === "a" ? b.name : a.name} in a riddle duel`,
    });
  }
  for (const p of born) {
    // born_at is nanoseconds on chain
    out.push({ id: `pet:${p.id}`, kind: "pet", at: Math.floor(Number(p.born_at) / 1e6), href: `/pet/${p.id}`, place: "shelter", palette: "pink", text: `${p.name} was adopted and joined the town` });
  }
  return out.filter((e) => Number.isFinite(e.at) && now - e.at < EVENTS_WINDOW_MS && e.at <= now + 60_000).sort((x, y) => y.at - x.at).slice(0, EVENTS_MAX);
}

/** "just now", "4 min ago", "2 h ago" */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/** Of a fresh read, the events the town hasn't celebrated yet. On the first read only the very recent ones
    count, so opening the town shows what happened in the last few minutes, not a day of fireworks at once. */
export function freshEvents(events: TownEvent[], seen: Set<string>, first: boolean, now = Date.now()): TownEvent[] {
  const fresh = events.filter((e) => !seen.has(e.id) && (!first || now - e.at < 5 * 60_000));
  for (const e of events) seen.add(e.id);
  return fresh;
}
