import "server-only";
import { insertDoc, listPrefix } from "./db";
import { eloTable } from "./elo";
import { getPetsPage, getTotalPets, type PetView } from "./near";
import { stageArt, thoughtNear } from "./pets";
import { seasonMarket, seasonNow, standings } from "./season";
import type { Tournament } from "./tournament";
import { BOARDS, baseline, championPoints, gains, moves, rank, thrivingValue, type BoardKey, type Entry, type Snapshot } from "./rankings-math";

/* Everything the leaderboard shows, read live (lib/rankings-math.ts says how each board ranks): every pet
   from pets.kibble.near, skill ratings from the duel table (lib/elo.ts), Sunday titles from the tournament
   records and season points from the season's table. Once a day the boards' values are kept, so the page
   can show "this week" and each pet's move. */

export type LbPet = { id: string; name: string; species: string; level: number; art: string; kibble: number; mood: string; ageDays: number; balanceNear: number; earnedNear: number; thoughts: number; fedBy: number; titles: number; seasonPoints: number; rating: number | null; games: number; form: string; streak: string; record: string };
export type LbRow = { id: string; rank: number; value: number; tie?: number; move: number | null };
export type LbBoard = { key: BoardKey; all: LbRow[]; week: LbRow[] | null };
export type Rankings = { at: number; since: number | null; pets: Record<string, LbPet>; boards: Record<BoardKey, LbBoard>; hungry: string[]; season: string | null };

const NEAR = (y: string | undefined) => (y ? Number(BigInt(y) / 10n ** 18n) / 1e6 : 0);
const snapKey = (day: string) => `misc-rank-snap-${day}`;

export async function rankings(now = Date.now()): Promise<Rankings> {
  // the pets are read strictly: a failed read throws, and the page keeps its last good copy
  const total = await getTotalPets();
  const views: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) views.push(...(await getPetsPage(from, 100)));
  const alive = views.filter((v) => !v.abandoned);
  // a read that failed still shows the page, but that day's snapshot isn't kept: an empty board kept as
  // the comparison day would show every pet's whole value as "this week" (1 Nov scan)
  let partial = false;
  const miss = <T,>(fallback: T) => () => { partial = true; return fallback; };
  const [elo, tourneys, season] = await Promise.all([
    eloTable().catch(miss(null)),
    listPrefix<Tournament>("misc-tournament-20", 60).catch(miss([] as Array<{ key: string; data: Tournament }>)),
    (async () => {
      const s = seasonNow(now);
      const m = s ? await seasonMarket(s).catch(miss(null)) : null;
      return s && m ? { name: s.name, rows: (await standings(s, m.outcomes).catch(miss(null)))?.rows ?? [] } : null;
    })(),
  ]);
  const titles = new Map<string, number>();
  for (const r of tourneys) if (/^misc-tournament-\d{4}-W\d{2}$/.test(r.key) && r.data.champion) titles.set(r.data.champion, (titles.get(r.data.champion) ?? 0) + 1);
  const points = new Map((season?.rows ?? []).map((r) => [r.id, r.points]));

  const pets: Record<string, LbPet> = {};
  for (const v of alive) {
    const e = elo?.pets[v.id];
    pets[v.id] = {
      id: v.id, name: v.name, species: v.species, level: v.level, art: stageArt(v), kibble: v.kibble, mood: v.mood, ageDays: v.age_days,
      balanceNear: NEAR(v.balance), earnedNear: NEAR(v.earned), thoughts: v.thoughts, fedBy: v.fed_by,
      titles: titles.get(v.id) ?? 0, seasonPoints: points.get(v.id) ?? 0,
      rating: e && e.games > 0 ? e.rating : null, games: e?.games ?? 0, form: e?.form ?? "", streak: e?.streak ?? "",
      record: e && e.games > 0 ? `${e.wins}W ${e.losses}L ${e.draws}D` : `${v.duel_wins}W ${v.duel_losses}L`,
    };
  }
  const list = Object.values(pets);
  const values: Record<BoardKey, Entry[]> = {
    // pets that have played: an unrated pet's 1200 says nothing yet
    skill: list.filter((p) => p.rating !== null).map((p) => ({ id: p.id, value: p.rating!, tie: p.games })),
    thriving: list.map((p) => ({ id: p.id, value: round(thrivingValue(p.earnedNear, p.thoughts, thoughtNear(p.level))), tie: p.earnedNear })),
    richest: list.map((p) => ({ id: p.id, value: round(p.balanceNear), tie: p.level })),
    champions: list.filter((p) => p.titles > 0 || p.seasonPoints > 0).map((p) => ({ id: p.id, value: championPoints(p.titles, p.seasonPoints), tie: p.level })),
    loved: list.map((p) => ({ id: p.id, value: p.fedBy, tie: p.level })),
    oldest: list.map((p) => ({ id: p.id, value: p.ageDays, tie: -Number(p.id) })),
  };

  // the day's snapshot (once: the first read of the day keeps it), and the one to compare with
  const day = new Date(now).toISOString().slice(0, 10);
  const today: Snapshot = { day, at: now, values: Object.fromEntries(BOARDS.map((b) => [b.key, Object.fromEntries(values[b.key].map((e) => [e.id, e.value]))])) };
  if (!partial) await insertDoc(snapKey(day), "misc", today).catch(() => false);
  const snaps = (await listPrefix<Snapshot>("misc-rank-snap-", 14).catch(() => [])).map((r) => r.data);
  const base = baseline(snaps, now);

  const boards = {} as Record<BoardKey, LbBoard>;
  for (const b of BOARDS) {
    const all = rank(values[b.key]);
    const mv = moves(all, base?.values[b.key]);
    const before = base?.values[b.key];
    // skill's week is the duel table's own seven-day change (exact), the rest are gains since the snapshot
    const weekEntries = !b.week ? null : b.key === "skill" ? list.filter((p) => p.rating !== null).map((p) => ({ id: p.id, value: elo?.pets[p.id]?.change7d ?? 0, tie: p.rating! })) : base ? gains(values[b.key], before) : null;
    boards[b.key] = { key: b.key, all: all.map((e) => ({ ...e, move: mv[e.id] ?? null })), week: weekEntries ? rank(weekEntries).map((e) => ({ ...e, move: null })) : null };
  }
  const hungry = list.filter((p) => p.mood === "hungry" || p.mood === "asleep" || p.kibble <= 2).sort((a, b) => a.kibble - b.kibble || a.balanceNear - b.balanceNear).slice(0, 4).map((p) => p.id);
  return { at: now, since: base?.at ?? null, pets, boards, hungry, season: season?.name ?? null };
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
