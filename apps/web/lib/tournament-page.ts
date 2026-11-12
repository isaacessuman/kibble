import "server-only";
import { getDoc, listPrefix } from "./db";
import { getPetView, type PetView } from "./near";
import { bracketOrderOf, riddleDrawOf, upgrade10, type Market } from "./odds";
import { stageArt } from "./pets";
import { SEASON_SUNDAYS, seasonCrownKey, seasonMarket, seasonNow, seasonOfSunday, standings, sundays, type SeasonCrown } from "./season";
import { board, currentSlot, seatsFromMatches, stillIn, type BoardRound, type BoardSlot } from "./tournament-board";
import { sundayPrize } from "./prize-config";
import { matchTxKey, nextField, prizeOf, sundayOf, tournamentMarketOf, tournamentOf, weekOf, type Tournament } from "./tournament";

/* Everything the Sunday tournament page shows, for one week (the page, design 1 "Bracket board" in the
   phased layout Isaac agreed 31 Oct): before Sunday the seats and the Kibble Odds prices, on Sunday the
   bracket as it is played, after the final the champion with every match's proof and the prize. */

export type TPet = { id: string; name: string; species: string; level: number; art: string; wins: number; losses: number };
export type TMatch = { k: number; round: number; a: string; b: string; winner: string; riddle: string; answerA: string; answerB: string; reason: string; signed: boolean; onChain: boolean; tx: string | null; /** ruled by the three-judge panel (upgrade 18) rather than one referee */ panel: boolean };
export type TView = {
  week: string; sunday: number; phase: "upcoming" | "live" | "done";
  marketId: string | null; marketOpen: boolean; prices: Record<string, number> | null;
  seats: string[]; seeded: boolean; /** how the seats were set: seeded by level at the open, still to be drawn at the close, fixed on chain, or just the listed order */ seating: "seeded" | "draw-pending" | "fixed" | "listed"; rounds: BoardRound[]; current: BoardSlot | null; alive: string[];
  matches: TMatch[]; pets: Record<string, TPet>;
  champion: string | null; finalist: string | null; paid: boolean; prizeTx: string | null; prize: string;
  season: { id: string; name: string; end: number; played: number; total: number; rows: Array<{ id: string; points: number; titles: number; won: number; played: number }>; calendar: Array<{ at: number; week: string }>; crown: SeasonCrown | null } | null;
  champions: Array<{ week: string; id: string; paid: boolean }>;
  crowns: SeasonCrown[];
  seasonLength: number;
};

const WEEK = /^\d{4}-W\d{2}$/;
/** The first Sunday tournament on record. */
const FIRST_WEEK = "2026-W43";
/** A real ISO week from the first tournament to this one. */
export const validWeek = (w: string, now = Date.now()) => WEEK.test(w) && weekOf(dayIn(w)) === w && w >= FIRST_WEEK && w <= weekOf(new Date(now));
type Run = { t: Tournament };

/** A moment inside `week` (ISO), for its Sunday. */
export function dayIn(week: string): Date {
  const [y, w] = week.split("-W").map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const monday = Date.UTC(y, 0, 4 - ((jan4.getUTCDay() || 7) - 1) + (w - 1) * 7);
  return new Date(monday + 2 * 86_400_000);
}

/** The week the page shows: the one asked for, else a bracket still being finished from last week
    (as the runner plays it, lib/tournament.ts activeWeek), else this week. */
async function pickWeek(asked: string | undefined, now: number): Promise<string> {
  const current = weekOf(new Date(now));
  // a past week only if it was played (anything else shows this week, so made-up weeks can't fill the cache)
  if (asked && validWeek(asked, now) && (asked === current || (await tournamentOf(asked)))) return asked;
  const prev = weekOf(new Date(now - 7 * 86_400_000));
  if (now <= sundayOf(new Date(now - 7 * 86_400_000)) + 2 * 86_400_000) {
    const [run, done] = await Promise.all([getDoc<Run>(`misc-tournament-run-${prev}`), tournamentOf(prev)]);
    if (run && !done) return prev;
  }
  return weekOf(new Date(now));
}

const toPet = (v: PetView): TPet => ({ id: v.id, name: v.name, species: v.species, level: v.level, art: stageArt(v), wins: v.duel_wins ?? 0, losses: (v as { duel_losses?: number }).duel_losses ?? 0 });

export async function tournamentView(asked?: string, now = Date.now()): Promise<TView> {
  const week = await pickWeek(asked, now);
  const sunday = sundayOf(dayIn(week));
  // the record and the market are read strictly: a failed read throws (the page keeps its last good copy)
  const [done, run, market] = await Promise.all([tournamentOf(week), getDoc<Run>(`misc-tournament-run-${week}`), tournamentMarketOf(week)]);
  const t = done ?? run?.t ?? null;
  const phase: TView["phase"] = done ? "done" : now >= sunday ? "live" : "upcoming";
  const played = t?.matches ?? [];

  // the seats: a signed bracket plays its market's round-1 order exactly (bracket_order_of; lib/tournament.ts
  // playFor), so it is read from the chain whenever there is one, played or not. An old house-run bracket
  // is read back from its first round.
  let seats: string[];
  let seating: TView["seating"] = "listed";
  const raw = market ? await bracketOrderOf(market.id) : null;
  const order = market && raw && raw.length === market.outcomes.length ? raw.map((k) => market.outcomes[k]) : null;
  const shuffled = !!raw && raw.some((k, i) => k !== i);
  const signedRun = played.some((m) => m.proof);
  const agrees = (o: string[]) => played.filter((m) => Number(m.round) === 1).every((m, j) => o[2 * j] === m.a && o[2 * j + 1] === m.b);
  if (order && (!played.length || (signedRun && agrees(order)))) {
    seats = order;
    if (phase === "upcoming") seating = shuffled ? "seeded" : (await riddleDrawOf(market!.id).catch(() => null)) ? "draw-pending" : "listed";
    else seating = shuffled ? "fixed" : "listed";
  } else if (t && played.length) {
    seats = seatsFromMatches(t.players.map((p) => p.id), played);
    seating = "fixed";
  } else if (market) seats = market.outcomes.slice();
  else if (t) seats = t.players.map((p) => p.id);
  else seats = (await nextField()).map((p) => p.id);
  const seeded = seating === "seeded" || seating === "fixed";

  const rounds = board(seats, played.map((m) => m.winner));
  // before the seats are drawn, a later round's waiting pet is only an artefact of the listed order: shown as
  // "still to play", not by name (12 Nov: the lowest seed read as already in the semi-final)
  if (seating === "draw-pending") for (const r of rounds.slice(1)) r.bye = null;
  const chainBracket = market ? await upgrade10(market.id).then((u) => u?.market?.bracket ?? null, () => null) : null;
  const committed = chainBracket?.bracket.winners.length ?? 0;
  const txs = new Map<number, string>();
  if (played.some((m) => m.proof)) {
    const rows = await listPrefix<{ hash: string }>(`misc-tournament-tx-${week.toLowerCase()}-`, 40).catch(() => []);
    for (let k = 0; k < played.length; k++) { const r = rows.find((x) => x.key === matchTxKey(week, k)); if (r) txs.set(k, r.data.hash); }
  }
  const matches: TMatch[] = played.map((m, k) => ({ k, round: Number(m.round), a: m.a, b: m.b, winner: m.winner, riddle: m.riddle, answerA: m.answerA, answerB: m.answerB, reason: m.reason, signed: !!m.proof, onChain: !!m.proof && k < committed, tx: txs.get(k) ?? null, panel: !!m.proof?.judges?.length }));

  const prize = done ? await prizeOf(week).catch(() => null) : null;
  const season = await seasonView(sunday, now).catch(() => null);
  const champions = await championsList().catch(() => []);
  const crowns = await listPrefix<SeasonCrown>("misc-season-crown-", 30).then((r) => r.map((x) => x.data).sort((a, b) => b.at - a.at), () => [] as SeasonCrown[]);

  const ids = new Set<string>([...seats, ...(season?.rows.map((r) => r.id) ?? []), ...champions.map((c) => c.id), ...crowns.map((c) => c.pet)]);
  const views = await Promise.all([...ids].map((id) => getPetView(id).catch(() => null)));
  const pets: Record<string, TPet> = {};
  for (const v of views) if (v) pets[v.id] = toPet(v);
  // a pet that can't be read still shows by the name it played under
  for (const p of t?.players ?? []) if (!pets[p.id]) pets[p.id] = { id: p.id, name: p.name, species: p.species, level: p.level, art: stageArt({ species: p.species }), wins: p.wins, losses: 0 };

  return {
    week, sunday, phase,
    marketId: market?.id ?? null, marketOpen: market?.status === "open",
    prices: market && market.status === "open" ? Object.fromEntries(market.outcomes.map((id, i) => [id, market.prices[i]])) : null,
    seats, seeded, seating, rounds, current: phase === "live" ? currentSlot(rounds) : null, alive: [...stillIn(seats, rounds)],
    matches, pets,
    champion: done?.champion ?? null, finalist: done?.finalist ?? null, paid: !!done?.paid, prizeTx: prize?.tx ?? null,
    // a week paid shows what it paid; one still to pay, the prize fixed when its bracket started (what it
    // will pay); a week not started yet, what the admin's setting will make it
    prize: prize?.state === "paid" ? (prize.amount ?? done?.prize ?? "0") : (t?.prize ?? await sundayPrize()),
    season, champions, crowns, seasonLength: SEASON_SUNDAYS,
  };
}

/** The season this week's Sunday belongs to (once its market is open), else the one running now or just
    ended: its points table (lib/season.ts standings, the chain's when it has one), its Sundays and its crown. */
async function seasonView(sunday: number, now: number): Promise<TView["season"]> {
  const own = seasonOfSunday(sunday);
  let s = own;
  let m: Market | null = own ? await seasonMarket(own) : null;
  if (!m) {
    s = seasonNow(now);
    m = s ? await seasonMarket(s) : null;
  }
  if (!s || !m) return null;
  const st = await standings(s, m.outcomes);
  const crown = await getDoc<SeasonCrown>(seasonCrownKey(s.id)).catch(() => null);
  return { id: s.id, name: s.name, end: s.end, played: st.played, total: st.total, rows: st.rows.map((r) => ({ id: r.id, points: r.points, titles: r.titles, won: r.won, played: r.played })), calendar: sundays(s).map((at) => ({ at, week: weekOf(new Date(at)) })), crown };
}

/** Every Sunday champion so far, newest first. */
async function championsList(): Promise<TView["champions"]> {
  const rows = await listPrefix<Tournament>("misc-tournament-20", 40);
  return rows
    .filter((r) => /^misc-tournament-\d{4}-W\d{2}$/.test(r.key) && r.data.champion)
    .map((r) => ({ week: r.data.week, id: r.data.champion!, paid: !!r.data.paid }))
    .sort((a, b) => b.week.localeCompare(a.week));
}
