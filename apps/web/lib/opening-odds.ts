/* Opening odds (Isaac, 27 Oct): every market opens at the odds the brains were measured at, not at even
   odds, so knowing a pet's level gives no free edge (it is already in the price) and the house pool isn't
   handing the first trader a bargain. The rates come from content/brain-odds.json (scripts/calib): how
   often each brain cracks a riddle of each difficulty, judged by the market referee.

   The contract (upgrade 13) opens a market at these prices with a pricing-only tilt and reserves its true
   worst case, b·ln(1/p_min). To keep each market's stake near what it was, b shrinks as the odds spread
   (at most 1.5× the even-odds stake). */
import { MAX_ROUNDS } from "./duel-rule";
import brainOdds from "@content/brain-odds.json";
import duelOdds from "@content/duel-odds.json";
import signedOdds from "@content/signed-odds.json";
import { winProb } from "./elo-math";

/* The signed path (odds upgrade 10, live since 26 Oct): in riddle-of-the-day and Sunday markets every pet
   answers with the same pinned model at temperature 0, whatever its level, so the brain-tier rates above
   don't apply there (audit 27 Oct). content/signed-odds.json (scripts/calib/signed.calib.ts) measures
   that path: one crack rate for hard riddles, and how often a match is drawn per difficulty (a drawn
   match goes to the higher level on chain, or to the first pet of the pair on equal levels). */
type SignedOdds = { riddle?: { rate: number | null; tried: number }; match_by_difficulty?: Record<string, { a: number; b: number; draw: number }> };
const SIGNED = signedOdds as unknown as SignedOdds;
const clamp = (r: number) => Math.min(0.97, Math.max(0.03, r));
/** The signed model's crack rate on a hard riddle, the same for every pet; null until measured. */
export function signedCrackRate(): number | null {
  const r = SIGNED.riddle;
  return r && r.rate !== null && r.tried >= 20 ? clamp(r.rate) : null;
}
/** How often a signed match on a riddle of `difficulty` is a draw (pooled when that round is thin). */
/** A signed match's measured split at difficulty `d`: A wins, B wins, draw. Pooled over every difficulty
    when one has fewer than 8 matches measured. A and B are the pair's first and second pet: the same
    pinned model answers for both, so the measured split is about the order, not the pets. */
function signedSplit(d: 1 | 2 | 3): { a: number; b: number; draw: number } {
  const by = SIGNED.match_by_difficulty ?? {};
  const one = by[String(d)], n = one ? one.a + one.b + one.draw : 0;
  const pick = one && n >= 8 ? one : Object.values(by).reduce((x, v) => ({ a: x.a + v.a, b: x.b + v.b, draw: x.draw + v.draw }), { a: 0, b: 0, draw: 0 });
  const t = pick.a + pick.b + pick.draw;
  // a light prior of one each, so a split that never saw a B win still prices one
  return t >= 10 ? { a: (pick.a + 1) / (t + 3), b: (pick.b + 1) / (t + 3), draw: (pick.draw + 1) / (t + 3) } : { a: 0.3, b: 0.3, draw: 0.4 };
}
/** P(pet A wins) in a signed match: A's measured wins, plus the draws, which go to the higher level, or to
    A (the pair's first pet) on equal levels. */
export function signedMatchWin(la: number, lb: number, d: 1 | 2 | 3): number {
  const s = signedSplit(d);
  return la >= lb ? s.a + s.draw : s.a;
}

/** P(pet A wins) in a judged Sunday match (odds upgrade 18): the judges only say whether each answer is
    right, and both pets answer with the same pinned model, each right with the same chance p. Exactly one
    right wins (p(1 − p) each way); both right or both wrong goes to the higher level, or to A on equal
    levels. p: the signed model's measured rate on a hard riddle, the medium brain's measured rates on
    easier ones until the signed path is measured there. */
export function judgedMatchWin(la: number, lb: number, d: 1 | 2 | 3): number {
  const p = (d === 3 ? signedCrackRate() : null) ?? crackRate(5, d);
  const tie = p * p + (1 - p) * (1 - p);
  return p * (1 - p) + (la >= lb ? tie : 0);
}
/** How a Sunday is priced: on the brains' tiers (before upgrade 10), the signed referee's measured split
    (upgrade 10), or the judges' rule (upgrade 18). */
export type SundayRule = boolean | "judged";

/** The riddle of the day is a hard one for every pet (Isaac, 27 Oct): measured, every brain cracks an
    easy or medium riddle about nine times in ten, so "Yes" would be near certain and there'd be little to
    trade. On a hard riddle a small brain cracks about 65%, a medium 73% and a big 85%: a real question,
    real upsets, and a bigger brain still counts. */
export const RIDDLE_DAY_DIFFICULTY = 3 as const;

type Rates = Record<string, Record<string, { rate: number; tried: number }>>;
const tierOf = (level: number) => (level >= 10 ? "big" : level >= 5 ? "medium" : "small");
/** Used only until a brain/difficulty has been measured: a cautious guess, never the price of record. */
const FALLBACK: Record<string, number[]> = { small: [0.6, 0.4, 0.25], medium: [0.75, 0.6, 0.4], big: [0.85, 0.75, 0.6] };

/** How often a pet at `level` cracks a riddle of `difficulty` (1–3). */
export function crackRate(level: number, difficulty: 1 | 2 | 3): number {
  const t = tierOf(level);
  const m = (brainOdds as unknown as { rates?: Rates }).rates?.[t]?.[String(difficulty)];
  const r = m && m.tried >= 10 ? m.rate : FALLBACK[t][difficulty - 1];
  return Math.min(0.97, Math.max(0.03, r));
}

/** How often the bigger brain wins a riddle match, measured head to head with the duel referee
    (content/duel-odds.json, scripts/calib/duels.calib.ts): every pairing of different brains pooled,
    draws left out. 27 Oct: 81 of 148, 55%. The brain matters, but much less than its size suggests. */
function biggerBrainWins(): number {
  const pairs = (duelOdds as unknown as { pairs?: Record<string, { first: number; second: number }> }).pairs ?? {};
  let won = 0, played = 0;
  for (const [key, v] of Object.entries(pairs)) {
    const [x, y] = key.split("-");
    if (x === y) continue;
    const bigger = TIER_RANK[y] > TIER_RANK[x] ? v.second : v.first;
    won += bigger;
    played += v.first + v.second;
  }
  return played >= 60 ? won / played : 0.55;
}
const TIER_RANK: Record<string, number> = { small: 1, medium: 2, big: 3 };

/** One riddle match (a duel, a Sunday match): the bigger brain wins at the measured rate; between the
    same brain it is close to a coin flip, the higher level a little ahead (it takes a drawn Sunday match,
    and about one match in sixteen is a draw). */
export function matchWin(la: number, lb: number, _difficulty: 1 | 2 | 3 = 2): number {
  const ta = TIER_RANK[tierOf(la)], tb = TIER_RANK[tierOf(lb)];
  if (ta !== tb) { const p = biggerBrainWins(); return ta > tb ? p : 1 - p; }
  return la === lb ? 0.5 : la > lb ? 0.53 : 0.47;
}

/** Prices in ppm for the contract: at least `floor` each, adding up to exactly 1,000,000. */
export function toPpm(p: number[], floor = 0.02): number[] {
  const f = Math.max(0.02, floor);
  let x = p.map((v) => Math.max(v, 1e-9));
  const s0 = x.reduce((a, b) => a + b, 0);
  x = x.map((v) => v / s0);
  // lift anything under the floor, taking the difference from the rest in proportion
  for (let k = 0; k < 5; k++) {
    const low = x.map((v) => v < f);
    const need = x.reduce((a, v, i) => a + (low[i] ? f - v : 0), 0);
    const rest = x.reduce((a, v, i) => a + (low[i] ? 0 : v), 0);
    if (need <= 1e-12) break;
    x = x.map((v, i) => (low[i] ? f : v - (v / rest) * need));
  }
  const ppm = x.map((v) => Math.max(Math.ceil(f * 1e6), Math.round(v * 1e6)));
  const diff = 1_000_000 - ppm.reduce((a, b) => a + b, 0);
  const top = ppm.indexOf(Math.max(...ppm));
  ppm[top] += diff;
  return ppm;
}

/** b for a tilted market: its stake b·ln(1/p_min) at most 1.5× the even-odds stake b·ln n. */
export function tiltedB(b: bigint, ppm: number[]): bigint {
  const pmin = Math.min(...ppm) / 1e6;
  const scale = Math.min(1, (1.5 * Math.log(ppm.length)) / Math.log(1 / pmin));
  return (b * BigInt(Math.floor(scale * 1e6))) / 1_000_000n;
}

/** Riddle of the day: Yes = the pet cracks a hard riddle. */
export const riddleOpening = (level: number, signed = false) => {
  // signed: the same pinned model answers for every pet, so every riddle market opens at its one rate
  const p = (signed ? signedCrackRate() : null) ?? crackRate(level, RIDDLE_DAY_DIFFICULTY);
  return toPpm([p, 1 - p], 0.05);
};

/** A duel: the riddle's difficulty follows the two pets' average level (lib/arena.ts duelRiddle). Duels are
    judged right or wrong per pet (the arena's duel_judge rule). Sudden death (31 Oct): one right wins;
    both right plays another round, drawn from the next harder pool (lib/duel-pools.ts roundPool), up to
    MAX_ROUNDS; both wrong in a round, or both right in every round, is a draw: a two-way market voids, a three-way one (odds upgrade 17) pays its Draw outcome (duelOpening3). So a
    pet's chance, given a winner, is its chance to be the only one right in the round that decides, from
    the two brains' measured crack rates at each round's difficulty, blended with the pets' Elo win
    probability once they have a record (eloWeight). A personal duel (rule 4, `personal`) plays on after
    both wrong too (roundsSplit). */
export const duelOpening = (la: number, lb: number, elo?: DuelElo, personal = false) => {
  const { a, b } = roundsSplit(la, lb, personal);
  const brain = a + b > 0 ? a / (a + b) : 0.5;
  const w = elo ? eloWeight(elo) : 0;
  const p = (1 - w) * brain + w * winProb(elo?.a.rating ?? 1200, elo?.b.rating ?? 1200);
  return toPpm([p, 1 - p], 0.05);
};

/** How a sudden-death duel ends, from the two brains' crack rates at each round's difficulty: pet A the only
    one right in the round that decides, pet B, or a draw. Rule 3: both right plays a harder round, both
    wrong is a draw. A personal duel (rule 4, 3 Nov): both wrong plays an easier round too, and only
    MAX_ROUNDS tied rounds draw (lib/duel-pools.ts pathPool). */
export function roundsSplit(la: number, lb: number, personal = false): { a: number; b: number; draw: number } {
  const avg = Math.round((la + lb) / 2);
  const d0 = avg >= 10 ? 3 : avg >= 4 ? 2 : 1;
  let a = 0, b = 0, draw = 0;
  const go = (round: number, d: number, w: number) => {
    const pa = crackRate(la, d as 1 | 2 | 3), pb = crackRate(lb, d as 1 | 2 | 3);
    a += w * pa * (1 - pb);
    b += w * pb * (1 - pa);
    const right = w * pa * pb, wrong = w * (1 - pa) * (1 - pb);
    if (round === MAX_ROUNDS) { draw += right + wrong; return; }
    go(round + 1, Math.min(3, d + 1), right);
    if (personal) go(round + 1, Math.max(1, d - 1), wrong);
    else draw += wrong;
  };
  go(1, d0, 1);
  return { a, b, draw };
}

/** A duel market with a Draw outcome (31 Oct, like Polymarket's Team A / Draw / Team B): opening prices for
    [pet A, pet B, draw], in ppm. The draw is the chance the duel ends with no winner under sudden death: both
    miss the same round, or both are right in all MAX_ROUNDS rounds. The winner's split is duelOpening's (the
    brains' crack rates, blended with Elo once the pets have a record). Each outcome keeps the 5% floor. */
export const duelOpening3 = (la: number, lb: number, elo?: DuelElo, drawFrom?: (model: number) => number, personal = false) => {
  let { draw } = roundsSplit(la, lb, personal);
  // the arena's measured draw rate for this kind of pairing, when given (lib/draw-rate.ts): the model above
  // treats the two answers as independent, and for pets of one brain size (and, in a personal duel, one
  // personality) they are not
  if (drawFrom) draw = drawFrom(draw);
  const [pa, pb] = duelOpening(la, lb, elo, personal).map((x) => x / 1_000_000);
  const won = 1 - draw;
  return toPpm([won * pa, won * pb, draw], 0.05);
};

/** The two pets' skill ratings (lib/elo.ts) and how many counted games each has behind it. */
export type DuelElo = { a: { rating: number; games: number }; b: { rating: number; games: number } };
/** How much a duel's opening price leans on the skill ratings (31 Oct) rather than the brains' measured
    rates: by the thinner record of the two, n/(n+10), never past 3/4. Two pets with no counted duels open
    on their brains alone; two with 10 duels each open halfway; the measured brains always keep a quarter.
    The Elo chance is 1/(1+10^((Rb−Ra)/400)). The 5% floor on each side (toPpm) still holds. */
export function eloWeight(e: DuelElo): number {
  const n = Math.max(0, Math.min(e.a.games, e.b.games));
  return Math.min(0.75, n / (n + 10));
}

/** The seeding of a bracket of `n`: round-1 positions holding seed indexes (0 = strongest), built back
    from the final so seed 1 and 2 can only meet in it, with the contract's pairing (adjacent pairs, an odd
    pet out passing to the end of the next round). */
export function seedOrder(n: number): number[] {
  const sizes: number[] = [];
  for (let m = n; m > 1; m = Math.floor(m / 2) + (m % 2)) sizes.push(m);
  let list = [0];
  for (let r = sizes.length - 1; r >= 0; r--) {
    const m = sizes[r], pairs = Math.floor(m / 2);
    let next = list;
    // an odd round's bye goes to the last of the next round's list: make that the best seed left, by
    // moving its pair to the end and putting it second (pairs and their order are free to swap)
    if (m % 2 === 1 && next.length % 2 === 0 && next.length >= 2) {
      const best = Math.min(...next), k = Math.floor(next.indexOf(best) / 2) * 2;
      const pair = next.slice(k, k + 2).sort((a, b) => b - a);
      next = [...next.slice(0, k), ...next.slice(k + 2), ...pair];
    }
    const winners = next.slice(0, pairs);
    const bye = m % 2 === 1 ? next[next.length - 1] : null;
    const opp = new Map<number, number>();
    const ranked = [...winners].sort((a, b) => a - b);
    let o = m - 1;
    for (const w of ranked) opp.set(w, o--);
    list = winners.flatMap((w) => [w, opp.get(w)!]);
    if (bye !== null) list.push(bye);
  }
  return list;
}

/** The difficulty of a Sunday round (lib/tournament.ts): easy, medium, then hard from round 3. */
const roundDifficulty = (round: number): 1 | 2 | 3 => (round >= 3 ? 3 : round === 2 ? 2 : 1);

/** Each pet's chance to win a bracket, played in `order` (outcome indexes), from the pets' levels. */
export function bracketChances(levels: number[], order: number[], signed: SundayRule = false): number[] {
  // exact: the distribution of who comes out of each slot, round by round
  let slots: Array<Map<number, number>> = order.map((i) => new Map([[i, 1]]));
  for (let round = 1; slots.length > 1; round++) {
    const d = roundDifficulty(round), next: Array<Map<number, number>> = [];
    for (let j = 0; j + 1 < slots.length; j += 2) {
      const out = new Map<number, number>();
      for (const [a, pa] of slots[j]) for (const [b, pb] of slots[j + 1]) {
        const w = signed === "judged" ? judgedMatchWin(levels[a], levels[b], d) : signed ? signedMatchWin(levels[a], levels[b], d) : matchWin(levels[a], levels[b], d);
        out.set(a, (out.get(a) ?? 0) + pa * pb * w);
        out.set(b, (out.get(b) ?? 0) + pa * pb * (1 - w));
      }
      next.push(out);
    }
    if (slots.length % 2 === 1) next.push(slots[slots.length - 1]);
    slots = next;
  }
  const res = new Array(levels.length).fill(0);
  for (const [i, p] of slots[0]) res[i] = p;
  return res;
}

/** A Sunday market's seeding and opening prices: pets ranked by brain, then level, then duel wins. */
export function sundayOpening(pets: Array<{ level: number; wins: number; id: string }>, signed: SundayRule = false): { order: number[]; ppm: number[] } {
  const rank = pets.map((_, i) => i).sort((a, b) => pets[b].level - pets[a].level || pets[b].wins - pets[a].wins || Number(pets[a].id) - Number(pets[b].id));
  const order = seedOrder(pets.length).map((seed) => rank[seed]);
  return { order, ppm: toPpm(bracketChances(pets.map((p) => p.level), order, signed)) };
}

/** A Sunday whose seats the contract draws at the close (verifiability, 28 Oct): each pet's chance
    averaged over random seatings. A fixed-seed shuffle keeps the price reproducible from the field alone. */
export function sundayOpeningRandomSeats(pets: Array<{ level: number; wins: number; id: string }>, signed: SundayRule = false, samples = 400): number[] {
  const n = pets.length, levels = pets.map((p) => p.level), sum = new Array(n).fill(0);
  let x = 0x9e3779b9;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32; };
  for (let k = 0; k < samples; k++) {
    const order = pets.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    bracketChances(levels, order, signed).forEach((p, i) => (sum[i] += p / samples));
  }
  return toPpm(sum);
}

/** A season: priced like one Sunday of its whole field (the table rewards the same strength every week). */
export const seasonOpening = (pets: Array<{ level: number; wins: number; id: string }>, signed = false) => sundayOpening(pets, signed).ppm;

/** Market depth that follows the pool (Isaac, 27 Oct): each kind of market puts a set share of the pool's
    value at stake (its worst case, b·ln n at even odds), so when people deposit on Earn new markets get
    deeper by themselves. The shares match today's depth on a pool of about 12 NEAR: a duel or riddle ~6%
    (b ≈ 1 NEAR), a Sunday ~30%, a season ~20%. The contract still caps one market at 40% of the pool and
    all of them at 90%. Returns b in yocto, whole micro-NEAR. */
export const DEPTH_SHARE = { duel: 0.06, riddle: 0.06, tournament: 0.3, season: 0.2 } as const;
export function depthB(kind: keyof typeof DEPTH_SHARE, outcomes: number, poolValueNear: number): bigint {
  const stake = Math.max(0.06, DEPTH_SHARE[kind] * poolValueNear);
  const b = stake / Math.log(Math.max(2, outcomes));
  return BigInt(Math.floor(b * 1e6)) * 10n ** 18n;
}
/** What a market puts at stake (NEAR): b·ln(1/p_min) opened at prices, b·ln n at even odds. */
export const stakeOf = (b: bigint, outcomes: number, ppm?: number[]) => (Number(b / 10n ** 18n) / 1e6) * (ppm ? Math.log(1e6 / Math.min(...ppm)) : Math.log(outcomes));
