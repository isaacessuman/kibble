import "server-only";
import { tournamentOf, weekOf, type Tournament } from "./tournament";
import { market, markets, type Market } from "./odds";
import { getDoc, putDoc } from "./db";

/* Kibble Odds seasons (the Trade side of the split). A season market lists the top 16 pets by level when it opens
   and trades until the season's last Sunday tournament. Points come only from the Sunday
   tournaments, which the house runs with no owner whispers:
   1 for playing, 1 for every riddle won, 1 more for the title (a champion of eight earns 5).
   The pet in the market's field with the most points tops the season; ties go to more titles,
   then more riddles won, then the higher level, then the older pet. */

export type Season = { id: string; name: string; start: number; end: number };
export const SEASONS: Season[] = [{ id: "S1", name: "Season 1", start: Date.UTC(2026, 9, 26), end: Date.UTC(2026, 10, 22, 10) }];
export const seasonNow = (now = Date.now()) => SEASONS.find((s) => now < s.end + 7 * 86_400_000) ?? null;

/** The Sundays (10:00 UTC) a season's tournaments are played on. */
export function sundays(s: Season): number[] {
  const out: number[] = [];
  const d = new Date(s.start);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 10); t <= s.end; t += 7 * 86_400_000) out.push(t);
  return out;
}

export type Standing = { id: string; points: number; titles: number; won: number; played: number; events: Array<{ week: string; text: string; points: number }> };

export function pointsFrom(t: Tournament, table: Map<string, Standing>) {
  if (!t.champion) return;
  for (const p of t.players) {
    const mine = t.matches.filter((m) => m.a === p.id || m.b === p.id);
    const won = mine.filter((m) => m.winner === p.id).length;
    const title = t.champion === p.id ? 1 : 0;
    const pts = 1 + won + title;
    const row = table.get(p.id) ?? { id: p.id, points: 0, titles: 0, won: 0, played: 0, events: [] };
    row.points += pts; row.titles += title; row.won += won; row.played += 1;
    row.events.push({ week: t.week, points: pts, text: title ? "Sunday champion" : t.finalist === p.id ? "Sunday finalist" : won ? `won ${won} on Sunday` : "played Sunday" });
    table.set(p.id, row);
  }
}

/** Points so far for a season's field, best first, and how many of its Sundays have been played. */
export async function standings(s: Season, field: string[], levels: Record<string, number> = {}) {
  const table = new Map<string, Standing>(field.map((id) => [id, { id, points: 0, titles: 0, won: 0, played: 0, events: [] }]));
  const days = sundays(s);
  let played = 0;
  for (const day of days) {
    if (day > Date.now()) break;
    const t = await tournamentOf(weekOf(new Date(day))).catch(() => null);
    if (t?.champion) { played++; pointsFrom(t, table); }
  }
  const rows = [...table.values()].filter((r) => field.includes(r.id))
    .sort((a, b) => b.points - a.points || b.titles - a.titles || b.won - a.won || (levels[b.id] ?? 0) - (levels[a.id] ?? 0) || Number(a.id) - Number(b.id));
  return { rows, played, total: days.length };
}

/** The season's market: by the id kept when it opened (so it is found however many markets came
    after it), else by looking through the recent and unsettled ones. */
export async function seasonMarket(s: Season): Promise<Market | null> {
  const kept = await getDoc<{ id: string }>(`misc-odds-season-market-${s.id}`).catch(() => null);
  if (kept?.id) { const m = await market(kept.id).catch(() => null); if (m) return m; }
  const m = (await markets(false)).find((x) => x.kind.kind === "season" && x.kind.season === s.id) ?? null;
  if (m) await putDoc(`misc-odds-season-market-${s.id}`, "misc", { id: m.id }).catch(() => undefined);
  return m;
}

/** The fixed field of the season a Sunday belongs to (the season market's pets), or null when that
    Sunday is in no season with an open market. While a season runs, every one of its pets plays
    every Sunday: nobody can feed a pet into the field or take one out mid-season (the 25 Oct audit). */
export async function seasonFieldAt(sundayMs: number): Promise<string[] | null> {
  const s = SEASONS.find((x) => sundayMs >= x.start && sundayMs <= x.end);
  if (!s) return null;
  const m = await seasonMarket(s);
  return m && m.status === "open" ? m.outcomes : null;
}
