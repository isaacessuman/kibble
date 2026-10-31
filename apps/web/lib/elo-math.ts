/* Skill ratings (Elo), the pure part (31 Oct): every settled duel and Sunday match in the order it was played,
   each pet starting at 1200, K = 32, a draw half a win. A duel between two pets of the same owner counts for
   nothing (a player can't farm a rating against themself). lib/elo.ts gathers the games and keeps the table. */

export const START = 1200;
export const K = 32;
const DAY = 24 * 60 * 60 * 1000;

/** One settled game: a duel or a Sunday match. `at` is when it was played (ms); `seq` breaks ties in order. */
export type Game = {
  id: string; at: number; seq: number; a: string; b: string; winner: "a" | "b" | "draw";
  ownerA?: string | null; ownerB?: string | null; source: "duel" | "sunday";
};
export type Result = "W" | "L" | "D";
export type PetRating = {
  pet: string; rating: number; games: number; wins: number; losses: number; draws: number;
  /** the last five results, oldest first (the newest is on the right) */
  form: string;
  /** the current run: "W3", "L1", "D2", or "" before any game */
  streak: string;
  /** rating now less rating seven days ago (1200 for a pet that hadn't played yet) */
  change7d: number;
  rank: number | null;
  last: number;
};
export type EloTable = { pets: Record<string, PetRating>; games: number; skipped: number; at: number };

/** P(A beats B) from the two ratings. */
export const winProb = (ra: number, rb: number) => 1 / (1 + 10 ** ((rb - ra) / 400));

/** Games in the order they were played: by time, then by their own sequence, then by id. */
export const ordered = (games: Game[]) => [...games].sort((x, y) => x.at - y.at || x.seq - y.seq || x.id.localeCompare(y.id));

/** Whether a game counts: two different pets, and not two pets of the same owner. */
export const counts = (g: Game) => g.a !== g.b && !(g.ownerA && g.ownerB && g.ownerA === g.ownerB);

/** The table from every game, played in order. */
export function computeTable(games: Game[], now = Date.now()): EloTable {
  const r = new Map<string, number>();
  const hist = new Map<string, Result[]>();
  const before7 = new Map<string, number>();
  const tally = new Map<string, { w: number; l: number; d: number; last: number }>();
  const cut = now - 7 * DAY;
  let used = 0, skipped = 0;
  for (const g of ordered(games)) {
    if (!counts(g)) { skipped++; continue; }
    const ra = r.get(g.a) ?? START, rb = r.get(g.b) ?? START;
    // the rating each pet carried into the week: what it had before its first game inside the window
    if (g.at >= cut) {
      if (!before7.has(g.a)) before7.set(g.a, ra);
      if (!before7.has(g.b)) before7.set(g.b, rb);
    }
    const sa = g.winner === "a" ? 1 : g.winner === "b" ? 0 : 0.5;
    const ea = winProb(ra, rb);
    r.set(g.a, ra + K * (sa - ea));
    r.set(g.b, rb + K * (1 - sa - (1 - ea)));
    const res: [Result, Result] = sa === 1 ? ["W", "L"] : sa === 0 ? ["L", "W"] : ["D", "D"];
    for (const [pet, x] of [[g.a, res[0]], [g.b, res[1]]] as const) {
      (hist.get(pet) ?? hist.set(pet, []).get(pet)!).push(x);
      const t = tally.get(pet) ?? { w: 0, l: 0, d: 0, last: 0 };
      if (x === "W") t.w++; else if (x === "L") t.l++; else t.d++;
      t.last = Math.max(t.last, g.at);
      tally.set(pet, t);
    }
    used++;
  }
  const pets: Record<string, PetRating> = {};
  for (const [pet, rating] of r) {
    const h = hist.get(pet) ?? [];
    const t = tally.get(pet)!;
    pets[pet] = {
      pet, rating: Math.round(rating), games: h.length, wins: t.w, losses: t.l, draws: t.d,
      form: formOf(h), streak: streakOf(h), change7d: Math.round(rating - (before7.get(pet) ?? rating)), rank: null, last: t.last,
    };
  }
  // rank by rating (ties: more games, then the lower pet id)
  const ranked = Object.values(pets).sort((x, y) => y.rating - x.rating || y.games - x.games || Number(x.pet) - Number(y.pet) || x.pet.localeCompare(y.pet));
  ranked.forEach((p, i) => { p.rank = i > 0 && ranked[i - 1].rating === p.rating ? ranked[i - 1].rank : i + 1; });
  return { pets, games: used, skipped, at: now };
}

/** The last five results, oldest first. */
export const formOf = (h: Result[]) => h.slice(-5).join("");

/** The current run of the same result, e.g. "W3". */
export function streakOf(h: Result[]): string {
  if (!h.length) return "";
  const last = h[h.length - 1];
  let n = 0;
  for (let i = h.length - 1; i >= 0 && h[i] === last; i--) n++;
  return `${last}${n}`;
}

/** What a pet that hasn't played yet shows. */
export const unrated = (pet: string): PetRating => ({ pet, rating: START, games: 0, wins: 0, losses: 0, draws: 0, form: "", streak: "", change7d: 0, rank: null, last: 0 });

export type Fairness = "fair" | "tough" | "easy";
/** How a match looks to the pet rated `mine` against `theirs`: fair within 100 points, tough when the
    opponent is 150 or more higher, easy when 150 or more lower. In between (100–149 apart) leans to the
    side it is on: a bit tough, a bit easy. */
export function fairness(mine: number, theirs: number): Fairness {
  const gap = theirs - mine;
  if (Math.abs(gap) <= 100) return "fair";
  return gap > 0 ? "tough" : "easy";
}

/** The `n` best-matched opponents for `pet` from `pool`: closest rating first, then more games played (a
    rating with games behind it means more), then the lower id. */
export function bestOpponents<T extends { pet: string; rating: number; games: number }>(me: { pet: string; rating: number }, pool: T[], n = 8): Array<T & { gap: number; fairness: Fairness; winChance: number }> {
  return pool
    .filter((p) => p.pet !== me.pet)
    .map((p) => ({ ...p, gap: p.rating - me.rating, fairness: fairness(me.rating, p.rating), winChance: Math.round(winProb(me.rating, p.rating) * 100) / 100 }))
    .sort((x, y) => Math.abs(x.gap) - Math.abs(y.gap) || y.games - x.games || Number(x.pet) - Number(y.pet))
    .slice(0, n);
}
