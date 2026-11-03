import bank from "@content/riddles.json";
import { leaf, merkleProof, merkleRoot, poolPicks, type RiddleReveal } from "./riddle-pool-math";
import type { Riddle } from "./riddles";

/* Drawn duel riddles (arena, 29 Oct): three pools, easy, medium and hard by difficulty, each in id order,
   salt "". Version 1 is the bank in content/riddles.json; from 30 Oct the server proposes the growing
   checked bank as later versions (lib/duel-pool-versions.ts). Published whole at
   /api/arena/riddle-pool; anyone can rebuild the roots (lib/riddle-pool-math.ts, the odds upgrade-14 tree)
   and recompute a duel's pick from its seed. No server-only imports: pnpm verify and the tests use it. */

export const reveal = (r: Riddle): RiddleReveal => ({ id: r.id, text: r.text, answer: r.answer, accepted: r.accepted, salt: "" });

/** Pools from a riddle list: easy, medium, hard, each in id order; with `max`, each keeps its newest
    `max` (the arena holds at most 4096 a pool). */
export function poolsOf(all: Riddle[], max?: number): { lists: Riddle[][]; roots: string[]; sizes: number[] } {
  const lists = [1, 2, 3].map((d) => {
    const l = all.filter((r) => r.difficulty === d).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return max && l.length > max ? l.slice(l.length - max) : l;
  });
  return { lists, roots: lists.map((l) => merkleRoot(l.map((r) => leaf(reveal(r))))), sizes: lists.map((l) => l.length) };
}

/** Version 1 of the duel pools: the bank in content/riddles.json. Later versions are saved by root
    (lib/duel-pool-versions.ts); this file stays free of server-only imports for pnpm verify and the tests. */
export function duelPools(version?: number): { lists: Riddle[][]; roots: string[]; sizes: number[] } {
  void version;
  return poolsOf(bank.riddles as Riddle[]);
}

/** The pool a duel draws from: the arena's `draw::pool_for` (the pets' average level rounded half up;
    hard from 10, medium from 4), the same difficulty commitDuelRiddle used. */
export const poolFor = (levelA: number, levelB: number) => {
  const avg = Math.round((levelA + levelB) / 2);
  return avg >= 10 ? 2 : avg >= 4 ? 1 : 0;
};

/** The index a seed gives in a pool of `size`: the arena's `draw::pick` (odds `draw::picks`, one slot). */
export const duelPick = (seedHex: string, size: number) => poolPicks(seedHex, { roots: [""], sizes: [size], plan: [0] })[0];

/** The pool round `round` of a sudden-death duel draws from (`draw::round_pool`): the duel's pool for
    round 1, one harder each round after, hard at most. */
export const roundPool = (pool: number, round: number) => Math.min(pool + Math.max(round - 1, 0), 2);

/** A personal duel's (arena rule 4) later round: the pool the tied rounds before it lead to
    (`draw::path_pool`): one harder after both pets were right, one easier after both were wrong. */
export const pathPool = (pool: number, ties: Array<{ a: boolean }>) => ties.reduce((p, t) => (t.a ? Math.min(p + 1, 2) : Math.max(p - 1, 0)), pool);

/** A personal duel's round `played.length + 1`: its pool after the rounds played (each with its pool, index
    and ruling), and that pool's fresh pick from the round's seed, as settle_duel_signed works it out. */
export function pathPick(played: Array<{ pool: number; index: number; correct: { a: boolean } }>, seedHex: string, sizes: number[]): { pool: number; index: number } {
  const pool = pathPool(played[0].pool, played.map((p) => p.correct));
  return { pool, index: roundPick(seedHex, sizes[pool], played.filter((p) => p.pool === pool).map((p) => p.index)) };
}

/** A later round's index (`draw::pick_fresh`): the seed's pick, stepped past (index + 1, mod size) any
    index an earlier round drew from the same pool, while the pool has another riddle. */
export function roundPick(seedHex: string, size: number, taken: number[]): number {
  let i = duelPick(seedHex, size);
  if (taken.length < size) while (taken.includes(i)) i = (i + 1) % size;
  return i;
}

/** The drawn riddle and its Merkle proof, refusing pools that aren't the ones the duel pinned. */
export function drawnDuelRiddle(draw: { pool: number; root: string; size: number; index: number; pools_version?: number }): { riddle: Riddle; proof: string[] } {
  const p = duelPools(draw.pools_version);
  const list = p.lists[draw.pool];
  if (!list || p.roots[draw.pool] !== draw.root || list.length !== draw.size) throw new Error("this server's riddle pools are not the ones the duel pinned on chain");
  return { riddle: list[draw.index], proof: merkleProof(list.map((r) => leaf(reveal(r))), draw.index) };
}
