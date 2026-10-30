import bank from "@content/riddles.json";
import { leaf, merkleProof, merkleRoot, poolPicks, type RiddleReveal } from "./riddle-pool-math";
import type { Riddle } from "./riddles";

/* Drawn duel riddles (arena, 29 Oct): the three pools the arena's `set_riddle_pools` locks are the bank in
   content/riddles.json and nothing else (no weekly batches, so the pools never move under a registered
   root): easy, medium and hard by difficulty, each in id order, salt "". Published whole at
   /api/arena/riddle-pool; anyone can rebuild the roots (lib/riddle-pool-math.ts, the odds upgrade-14 tree)
   and recompute a duel's pick from its seed. No server-only imports: pnpm verify and the tests use it. */

export const reveal = (r: Riddle): RiddleReveal => ({ id: r.id, text: r.text, answer: r.answer, accepted: r.accepted, salt: "" });

/** `version`: the arena's pool version (`riddle_pools`, a duel's `pools_version`). Pools are versioned
    from 30 Oct (the server proposes each week's bank with propose_riddle_pools); this reads the bank in
    content/riddles.json, which is version 1, whatever is asked. */
export function duelPools(version?: number): { lists: Riddle[][]; roots: string[]; sizes: number[] } {
  void version;
  const all = bank.riddles as Riddle[];
  const lists = [1, 2, 3].map((d) => all.filter((r) => r.difficulty === d).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  return { lists, roots: lists.map((l) => merkleRoot(l.map((r) => leaf(reveal(r))))), sizes: lists.map((l) => l.length) };
}

/** The pool a duel draws from: the arena's `draw::pool_for` (the pets' average level rounded half up;
    hard from 10, medium from 4), the same difficulty commitDuelRiddle used. */
export const poolFor = (levelA: number, levelB: number) => {
  const avg = Math.round((levelA + levelB) / 2);
  return avg >= 10 ? 2 : avg >= 4 ? 1 : 0;
};

/** The index a seed gives in a pool of `size`: the arena's `draw::pick` (odds `draw::picks`, one slot). */
export const duelPick = (seedHex: string, size: number) => poolPicks(seedHex, { roots: [""], sizes: [size], plan: [0] })[0];

/** The drawn riddle and its Merkle proof, refusing pools that aren't the ones the duel pinned. */
export function drawnDuelRiddle(draw: { pool: number; root: string; size: number; index: number; pools_version?: number }): { riddle: Riddle; proof: string[] } {
  const p = duelPools(draw.pools_version);
  const list = p.lists[draw.pool];
  if (!list || p.roots[draw.pool] !== draw.root || list.length !== draw.size) throw new Error("this server's riddle pools are not the ones the duel pinned on chain");
  return { riddle: list[draw.index], proof: merkleProof(list.map((r) => leaf(reveal(r))), draw.index) };
}
