import "server-only";
import { tournamentOf, weekOf, type Tournament } from "./tournament";
import { market, markets, upgrade10, type ChainSeason, type Market } from "./odds";
import { getDoc, putDoc } from "./db";

/* Kibble Odds seasons (the Trade side of the split). A season market lists the top 16 pets by level when it opens
   and trades until the season's last Sunday tournament. Points come only from the Sunday
   tournaments, which the house runs with no owner whispers:
   1 for playing, 1 for every riddle won, 1 more for the title (a champion of eight earns 5).
   The pet in the market's field with the most points tops the season; ties go to more titles,
   then more riddles won, then the higher level, then the older pet.

   Odds upgrade 10: a season market opened with both signers registered is settled by the contract's
   own table (contracts/odds/src/signed.rs `standings`, the same points and tie-breaks): it counts a
   Sunday only if that Sunday's market was linked to the season when it opened (an upgrade-10 market
   over the season's whole field, in its order), resolved, with a complete committed bracket whose
   champion is the market's winner; the level tie-break uses the levels put on chain at the season's
   open. For such a season `standings` shows that table, so the page and the result agree. */

export type Season = { id: string; name: string; start: number; end: number; /** the season's name on chain, when its market was reopened under another (S1 → S1b) */ chain?: string; /** the first Sunday its chain market counts, when that isn't the season's first (S1b) */ countsFrom?: number };
/* Seasons run back to back, four Sundays each (Isaac, 31 Oct: "structure the tournaments well"): Season 1
   from 26 Oct to its last Sunday on 22 Nov, then Season 2 from Monday 23 Nov, and so on. Each picks its
   field afresh when it opens (the 16 highest-level pets not sitting out), so new pets get in at the next
   season, and nobody can be fed in or taken out mid-season. */
const WEEK_MS = 7 * 86_400_000;
const S1 = { start: Date.UTC(2026, 9, 26), end: Date.UTC(2026, 10, 22, 10) };
export const SEASON_SUNDAYS = 4;
/* Season 1's first market (#5) opened before odds upgrade 10, so it would have settled on the brain's word alone; it
   was voided (announced 8 Nov, everyone refunded) and reopened as "S1b" (Isaac, 8 Nov), which the contract settles
   from its committed Sundays: W46 and W47, the two whose markets open after it. The calendar keeps all four Sundays
   (shop rewards count every Sunday a pet played). */
const S1B = { chain: "S1b", countsFrom: Date.UTC(2026, 10, 15, 10), replaces: "S1" };
export const SEASONS: Season[] = Array.from({ length: 26 }, (_, i) => ({ id: `S${i + 1}`, name: `Season ${i + 1}`, start: S1.start + i * SEASON_SUNDAYS * WEEK_MS, end: S1.end + i * SEASON_SUNDAYS * WEEK_MS, ...(i === 0 ? { chain: S1B.chain, countsFrom: S1B.countsFrom } : {}) }));
/** The season's name on chain (its market's `kind.season`). */
export const chainId = (s: Season) => s.chain ?? s.id;
/** The market a reopened season replaced, still to be voided before the new one may open ("S1" for S1b). */
export const replacedChainId = (s: Season) => (s.chain && s.chain !== s.id ? s.id : null);
/** The season being played, or the one that just ended (for a week after its last Sunday, while it settles). */
export const seasonNow = (now = Date.now()) => SEASONS.find((s) => now < s.end + WEEK_MS) ?? null;
/* The rest day between seasons (Isaac, 1 Nov). The pets contract holds a pet in a market for at most 45
   days in a row, then it must be free a day before it can be held again; with seasons back to back the
   same pets would be held without a break and their holds would lapse mid-season. So between two seasons
   every pet of the ending season gets a day with no hold: the old season's holds end two days after its
   last Sunday (lib/odds-holds.ts HOLD_AFTER_CLOSE), nothing holds those pets for the next 25 hours, and only
   then does the next season open (its first Sunday still has three days of trading). */
export const REST_MS = 25 * 3_600_000;
const HOLDS_END_AFTER = 2 * 86_400_000;
/** The rest window before season `s` (null for the first season): from when the previous season's holds
    end until `s` may open, and the previous season, whose pets rest. */
export function restBefore(s: Season): { from: number; until: number; prev: Season } | null {
  const i = SEASONS.findIndex((x) => x.id === s.id);
  if (i <= 0) return null;
  const prev = SEASONS[i - 1];
  const from = prev.end + HOLDS_END_AFTER;
  return { from, until: from + REST_MS, prev };
}
/** The rest window a hold from now until `holdEnd` would run into, if any. */
export function restOverlapping(now: number, holdEnd: number): { from: number; until: number; prev: Season } | null {
  for (const s of SEASONS) {
    const r = restBefore(s);
    if (r && now < r.until && holdEnd > r.from) return r;
  }
  return null;
}

/** The season a Sunday (10:00 UTC) belongs to. */
export const seasonOfSunday = (sundayMs: number) => SEASONS.find((x) => sundayMs >= x.start && sundayMs <= x.end) ?? null;
/** A season's crown, kept once it settles: its top pet (lib/odds-ops.ts crownSeason). */
export type SeasonCrown = { season: string; pet: string; points: number; at: number; xp: boolean; /** an XP call whose outcome wasn't known: left for a person to check */ unsure?: boolean };
export const seasonCrownKey = (id: string) => `misc-season-crown-${id.toLowerCase()}`;

/** The Sundays (10:00 UTC) a season's tournaments are played on. */
export function sundays(s: Season): number[] {
  const out: number[] = [];
  const d = new Date(s.start);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 10); t <= s.end; t += 7 * 86_400_000) out.push(t);
  return out;
}

/** The first Sunday a season's chain market counts: its first, or for a reopened season the one it starts from. */
export const firstCounted = (s: Season) => s.countsFrom ?? sundays(s)[0];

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

/** Points so far for a season's field, best first, and how many of its Sundays have been played.
    For an upgrade-10 season market, the chain's table (see above). */
export async function standings(s: Season, field: string[], levels: Record<string, number> = {}) {
  const m = await seasonMarket(s).catch(() => null);
  const chain = m ? (await upgrade10(m.id).catch(() => null))?.market?.season : null;
  if (m && chain) return chainStandings(s, chain);
  const table = new Map<string, Standing>(field.map((id) => [id, { id, points: 0, titles: 0, won: 0, played: 0, events: [] }]));
  // only the Sundays the season's market counts (a reopened season, S1b, from its first)
  const days = sundays(s).filter((t) => t >= firstCounted(s));
  let played = 0;
  for (const day of days) {
    if (day > Date.now()) break;
    const week = weekOf(new Date(day));
    // a Sunday played as a signed bracket counts from the chain's record, which anyone can check;
    // only a Sunday with no bracket on chain falls back to the house's own record (the 25 Oct audit, S1)
    const onChain = await chainSunday(week).catch(() => null);
    if (onChain) { played++; pointsFromChain(onChain, table); continue; }
    const t = await tournamentOf(week).catch(() => null);
    if (t?.champion) { played++; pointsFrom(t, table); }
  }
  const rows = [...table.values()].filter((r) => field.includes(r.id))
    .sort((a, b) => b.points - a.points || b.titles - a.titles || b.won - a.won || (levels[b.id] ?? 0) - (levels[a.id] ?? 0) || Number(a.id) - Number(b.id));
  return { rows, played, total: days.length };
}

/** A Sunday's result as committed on chain (upgrade 10): the market's pets and every match winner in
    commit order, once its bracket is complete and the market is settled on its champion. */
async function chainSunday(week: string): Promise<{ week: string; pets: string[]; winners: number[]; champion: number } | null> {
  const short = week.replace(/^\d{4}-/, "");
  // the market list covers the newest 60 and the unsettled, so an early Sunday drops out of it by the
  // season's end: its id is remembered the first time it is seen and read directly after (audit 28 Oct)
  const idKey = `misc-sunday-market-${short}`;
  let m: Market | null = (await markets(false)).find((x) => x.kind.kind === "tournament" && x.kind.week === short) ?? null;
  if (m) await putDoc(idKey, "misc", { id: m.id }).catch(() => undefined);
  else {
    const kept = await getDoc<{ id: string }>(idKey).catch(() => null);
    if (kept?.id) m = await market(kept.id).catch(() => null);
  }
  if (!m || m.status !== "resolved" || m.winner === null) return null;
  const b = (await upgrade10(m.id))?.market?.bracket;
  if (!b?.champion) return null;
  const champion = m.outcomes.indexOf(b.champion);
  if (champion !== m.winner) return null;
  return { week, pets: m.outcomes, winners: b.bracket.winners, champion };
}
/** The same points as `pointsFrom` (and the contract's season table): 1 for playing, 1 a match won, 1 the title. */
function pointsFromChain(c: { week: string; pets: string[]; winners: number[]; champion: number }, table: Map<string, Standing>) {
  c.pets.forEach((id, i) => {
    const won = c.winners.filter((w) => w === i).length;
    const title = c.champion === i ? 1 : 0;
    const pts = 1 + won + title;
    const row = table.get(id) ?? { id, points: 0, titles: 0, won: 0, played: 0, events: [] };
    row.points += pts; row.titles += title; row.won += won; row.played += 1;
    row.events.push({ week: c.week, points: pts, text: title ? "Sunday champion" : won ? `won ${won} on Sunday` : "played Sunday" });
    table.set(id, row);
  });
}

/** The season's market: by the id kept when it opened (so it is found however many markets came
    after it), else by looking through the recent and unsettled ones. */
export async function seasonMarket(s: Season): Promise<Market | null> {
  const id = chainId(s);
  const kept = await getDoc<{ id: string }>(`misc-odds-season-market-${id}`).catch(() => null);
  if (kept?.id) { const m = await market(kept.id).catch(() => null); if (m) return m; }
  const m = (await markets(false)).find((x) => x.kind.kind === "season" && x.kind.season === id) ?? null;
  if (m) await putDoc(`misc-odds-season-market-${id}`, "misc", { id: m.id }).catch(() => undefined);
  return m;
}

/** The fixed field of the season a Sunday belongs to (the season market's pets), or null when that
    Sunday is in no season with an open market. While a season runs, every one of its pets plays
    every Sunday: nobody can feed a pet into the field or take one out mid-season (the 25 Oct audit). */
export async function seasonFieldAt(sundayMs: number): Promise<string[] | null> {
  const s = seasonOfSunday(sundayMs);
  if (!s) return null;
  const m = await seasonMarket(s);
  return m && m.status === "open" ? m.outcomes : null;
}

/** An upgrade-10 season's table as the contract keeps it, with each pet's Sunday lines from the
    tournaments it counted (a Sunday it didn't count adds nothing, here as on chain). */
async function chainStandings(s: Season, chain: ChainSeason) {
  const counted = new Set<string>();
  for (const id of chain.counted) {
    const k = (await market(id).catch(() => null))?.kind;
    if (k?.kind === "tournament") counted.add(k.week);
  }
  const lines = new Map<string, Standing>();
  for (const day of sundays(s)) {
    const week = weekOf(new Date(day));
    if (!counted.has(week.replace(/^\d{4}-/, ""))) continue;
    const t = await tournamentOf(week).catch(() => null);
    if (t?.champion) pointsFrom(t, lines);
  }
  const rows: Standing[] = chain.standings.map((r) => ({ id: r.pet, points: r.points, titles: r.titles, won: r.won, played: r.played, events: lines.get(r.pet)?.events ?? [] }));
  return { rows, played: chain.counted.length, total: sundays(s).filter((t) => t >= firstCounted(s)).length };
}
