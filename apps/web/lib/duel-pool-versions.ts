import "server-only";
import { getDoc, putDoc } from "./db";
import { duelPools, poolsOf, reveal } from "./duel-pools";
import { leaf, merkleProof, merkleRoot } from "./riddle-pool-math";
import { inPlay } from "./riddle-quality-math";
import type { Riddle } from "./riddles";
import estimates from "@content/estimates.json";

/* Versioned duel pools (30 Oct). Version 1 is content/riddles.json and never changes, so every duel pinned
   to it still finds its riddle. Each later version is the checked bank (content/riddles.json plus every
   finished factory week, lib/riddle-factory.ts) at the moment the server proposed it with
   propose_riddle_pools (the arena makes it wait a day in the open). Before proposing, the exact list of
   each pool is saved under that pool's Merkle root ("misc-duel-pool-<root>": its riddle ids, in order), so
   any duel, the public page and pnpm verify can rebuild the very pool a duel was pinned to.
   From 31 Oct each new version is the bank in play (lib/riddle-quality.ts): retired riddles left out, the
   rest filed by their measured difficulty. Retired riddles stay in the checked bank, so an older version
   that still lists them rebuilds as before.
   From 7 Nov a version may have a fourth pool, the estimate bank (content/estimates.json, every question in id
   order): a rule-7 duel's estimate round draws from it (lib/estimate.ts). It is proposed once the arena takes
   four pools; before that upgrade the arena refuses them, and the three are proposed as before. */

const MAX_POOL = 4096;
const key = (root: string) => `misc-duel-pool-${root}`;
type Saved = { root: string; size: number; difficulty: number; ids: string[]; at: number };

/** The estimate bank as pool entries: no accepted variants or hint (the contract reads the number). */
export const estimateList = (): Riddle[] =>
  estimates.questions.map((q) => ({ id: q.id, text: q.text, answer: q.answer, accepted: [], hint: "", difficulty: 4, category: q.category } as unknown as Riddle)).sort((a, b) => (a.id < b.id ? -1 : 1));

async function bankById(): Promise<Map<string, Riddle>> {
  const { checkedBank } = await import("./riddle-factory");
  return new Map([...(await checkedBank()), ...estimateList()].map((r) => [r.id, r]));
}

/** The riddles of the pool with this root, in pool order, or null when this server never saw it. */
export async function poolForRoot(root: string): Promise<{ difficulty: number; riddles: Riddle[] } | null> {
  const v1 = duelPools();
  const at = v1.roots.indexOf(root);
  if (at >= 0) return { difficulty: at + 1, riddles: v1.lists[at] };
  const saved = await getDoc<Saved>(key(root)).catch(() => null);
  if (!saved) return null;
  const byId = await bankById();
  const riddles = saved.ids.map((id) => byId.get(id));
  if (riddles.some((r) => !r)) return null;
  return { difficulty: saved.difficulty, riddles: riddles as Riddle[] };
}

/** The drawn riddle of a duel and its Merkle proof, from the very pool it pinned (checked against its root). */
export async function duelRiddleFor(draw: { pool: number; root: string; size: number; index: number }): Promise<{ riddle: Riddle; proof: string[] }> {
  const p = await poolForRoot(draw.root);
  if (!p || p.riddles.length !== draw.size) throw new Error("this server's riddle pools are not the ones the duel pinned on chain");
  const leaves = p.riddles.map((r) => leaf(reveal(r)));
  // rebuilt by id from today's bank: an edit to any entry since the root was proposed would send a pet a question
  // and a proof the arena refuses, so the whole pool must still hash to the pinned root (7 Nov scan)
  if (merkleRoot(leaves) !== draw.root) throw new Error(`the pool's content changed since root ${draw.root.slice(0, 8)}… was proposed; restore the entries as they were`);
  return { riddle: p.riddles[draw.index], proof: merkleProof(leaves, draw.index) };
}

/** The pools the checked bank in play gives now: easy, medium, hard, each in id order, at most 4096 (the
    newest); with `estimates`, the estimate bank as a fourth. */
export async function currentPools(estimates = false): Promise<{ lists: Riddle[][]; roots: string[]; sizes: number[] }> {
  const { checkedBank } = await import("./riddle-factory");
  const { riddleQuality } = await import("./riddle-quality");
  const three = poolsOf(inPlay(await checkedBank(), await riddleQuality()), MAX_POOL);
  if (!estimates) return three;
  const list = estimateList().slice(-MAX_POOL);
  return { lists: [...three.lists, list], roots: [...three.roots, merkleRoot(list.map((r) => leaf(reveal(r))))], sizes: [...three.sizes, list.length] };
}
/** The arena before the estimate upgrade refuses a fourth pool. */
const refusesFour = (e: unknown) => /Pass three pools/.test(e instanceof Error ? e.message : String(e));

/** Propose the checked bank as the next pool version when it differs from the pools in force and from any
    waiting proposal. Saves each pool's list under its root first, so nothing can be pinned to a pool this
    server can't rebuild. Returns what it did. */
export async function proposeIfGrown(): Promise<Record<string, unknown>> {
  const { near, ARENA } = await import("./near");
  const { arenaCall } = await import("./arena");
  const chain = (await near().view(ARENA, "riddle_pools", {}).catch(() => null)) as { active: { roots: string[] } | null; pending: { roots: string[] } | null } | null;
  if (!chain) return { proposed: false, why: "could not read the arena's pools" };
  // four pools (the estimate bank) when the arena takes them; three when it doesn't yet
  let next = await currentPools(true);
  const same = (r?: { roots: string[] } | null) => !!r && r.roots.join() === next.roots.join();
  if (same(chain.active) || same(chain.pending)) return { proposed: false, why: "the pools in force or waiting are already the checked bank", sizes: next.sizes };
  // a newer proposal would replace the waiting one and restart its day; with the quality verdict moving
  // every hour that could keep any version from ever coming into force, so one waits its day first
  if (chain.pending) return { proposed: false, why: "a proposal is waiting out its day; the next one goes after it", sizes: next.sizes };
  const save = async (n: typeof next) => {
    for (let i = 0; i < n.roots.length; i++) {
      await putDoc(key(n.roots[i]), "misc", { root: n.roots[i], size: n.sizes[i], difficulty: i + 1, ids: n.lists[i].map((r) => r.id), at: Date.now() } satisfies Saved);
    }
  };
  await save(next);
  try {
    await arenaCall("propose_riddle_pools", { pools: { roots: next.roots, sizes: next.sizes } }, "30 Tgas");
  } catch (e) {
    if (!refusesFour(e)) throw e;
    next = await currentPools(false);
    if (same(chain.active) || same(chain.pending)) return { proposed: false, why: "the arena takes three pools only; those in force are already the checked bank", sizes: next.sizes };
    await save(next);
    await arenaCall("propose_riddle_pools", { pools: { roots: next.roots, sizes: next.sizes } }, "30 Tgas");
  }
  return { proposed: true, sizes: next.sizes };
}
