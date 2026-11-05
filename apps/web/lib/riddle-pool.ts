import "server-only";
import { riddlesInPlay, type Riddle } from "./riddles";
import { drawRiddles, riddleDrawOf } from "./odds";
import { leaf, merkleProof, merkleRoot, type PoolCommit, type RiddleReveal } from "./riddle-pool-math";

/* Upgrade 14: the riddle pools a market opens on, and its riddles once drawn. A pool is every riddle of
   one difficulty available at the open (the bank and the recent weekly batches), in id order, salt "".
   The pools are public from the open (GET /api/odds/riddle-pool/<id>): fairness comes from the draw
   after the close, which nobody can know in advance, not from keeping the riddles secret. */

export type PoolSet = { at: number; lists: Riddle[][]; commit: PoolCommit };
export const reveal = (r: Riddle): RiddleReveal => ({ id: r.id, text: r.text, answer: r.answer, accepted: r.accepted, salt: "" });

/** Pools for slots of these difficulties (one per distinct difficulty), and each slot's pool. */
export async function buildPools(slots: Array<1 | 2 | 3>): Promise<PoolSet> {
  // retired riddles left out, the rest at their measured difficulty (lib/riddle-quality.ts)
  const all = await riddlesInPlay();
  const diffs = [...new Set(slots)].sort();
  const lists = diffs.map((d) => {
    const seen = new Set<string>();
    return all.filter((r) => r.difficulty === d && !seen.has(r.id) && seen.add(r.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, 256);
  });
  if (lists.some((l) => !l.length)) throw new Error("a riddle pool is empty");
  const roots = lists.map((l) => merkleRoot(l.map((r) => leaf(reveal(r)))));
  return { at: Date.now(), lists, commit: { roots, sizes: lists.map((l) => l.length), plan: slots.map((d) => diffs.indexOf(d)) } };
}

/** The riddle the chain drew for `slot`, with its proof; draws first if nobody has yet (after the close). */
export async function drawnRiddle(marketId: string, set: PoolSet, slot: number): Promise<{ riddle: Riddle; proof: string[] }> {
  let d = await riddleDrawOf(marketId);
  if (!d) throw new Error("this market has no riddle pools on chain");
  if (!d.seed) {
    await drawRiddles(marketId).catch((e) => { if (!/Already drawn|being drawn right now/i.test(e instanceof Error ? e.message : String(e))) throw e; });
    // the pick lands in the contract's own callback, a block or two after the ask: watch the chain for it
    for (let i = 0; i < 10 && !d?.seed; i++) {
      d = await riddleDrawOf(marketId);
      if (!d?.seed) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (!d?.seed) throw new Error("the riddles are not drawn yet");
  if (d.pools.roots.join() !== set.commit.roots.join()) throw new Error("the stored pools don't match the chain's");
  const list = set.lists[d.pools.plan[slot]];
  const at = d.picks[slot];
  return { riddle: list[at], proof: merkleProof(list.map((r) => leaf(reveal(r))), at) };
}
