import { recoverMessageAddress, sha256, toBytes } from "viem";
import { rpcPost } from "./browser-rpc";

/* Checking a duel's signatures in the visitor's browser (the fair-play receipt and /duel/ID/proof):
   against arena.kibble.near itself, read straight from a public RPC, not from our server. */

export const ARENA = "arena.kibble.near";

export type Call = { model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string };
export type Pin = { address: string; model: string };
export type Pins = { pet_a: Pin; pet_b: Pin; referee: Pin; judges?: Pin[]; rule?: number };
export type Check = { ok: boolean; why: string };
/** Which pinned key a signed call must come from. */
export type Role = "pet_a" | "pet_b" | "j1" | "j2" | "j3";

export const arenaView = <T,>(method: string, args: Record<string, unknown>) => chainView<T>(ARENA, method, args);

/** A view call on any contract, straight from a public RPC in the visitor's browser. */
export async function chainView<T>(account: string, method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: account, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result: number[] } };
  return j.result ? (JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T) : null;
}

const hex = (s: string) => sha256(toBytes(s)).slice(2);
export const short = (s: string, n = 6) => (s.length > n + 5 ? `${s.slice(0, n)}…${s.slice(-4)}` : s);
const MODEL: Record<string, string> = { "z-ai/glm-5.3-flash": "GLM-5.3", "deepseek-ai/DeepSeek-V4.1-Flash-1017": "DeepSeek V4.1 Flash", "Qwen/Qwen3.6-35B-A3B-FP8": "Qwen3.6 35B", "Qwen/Qwen3.8-27B": "Qwen3.8 27B" };
export const modelName = (m: string) => MODEL[m] ?? m.split("/").pop() ?? m;

export const pinFor = (p: Pins, role: Role): Pin | undefined =>
  role === "pet_a" ? p.pet_a : role === "pet_b" ? p.pet_b : role === "j1" ? p.judges?.[0] ?? p.referee : role === "j2" ? p.judges?.[1] : p.judges?.[2];

/** One signed call checked: the signed text is the model and the hashes of exactly what was kept, the
    signature recovers to the signer, and that signer is the key the arena pinned for this role. */
export async function checkCall(c: Call, pin: Pin | undefined): Promise<Check> {
  if (`${c.model}:${hex(c.request_text)}:${hex(c.response_text)}` !== c.signed_text) return { ok: false, why: "the signed text is not the hashes of the request and reply kept" };
  const who = (await recoverMessageAddress({ message: c.signed_text, signature: c.signature as `0x${string}` })).toLowerCase();
  if (who !== c.signing_address.toLowerCase()) return { ok: false, why: `the signature recovers to ${short(who)}, not ${short(c.signing_address)}` };
  if (!pin) return { ok: false, why: "the arena pinned no key for this role" };
  if (pin.address.toLowerCase() !== who) return { ok: false, why: `signed by ${short(who)}, but the arena pinned ${short(pin.address)}` };
  if (pin.model && c.model !== pin.model) return { ok: false, why: `made by ${modelName(c.model)}, but the arena pinned ${modelName(pin.model)} for it` };
  return { ok: true, why: `recovers to ${short(who)}, the ${modelName(pin.model)} enclave key the arena pinned before the duel` };
}

/** One round's riddle draw, checked in the browser against the arena itself: the seed, pool root, size and
    index come from duel_round_draws on chain; the pool's riddles (published by Kibble, so not trusted) must
    rebuild that root; the contract's pick formula on that seed must give that index (draw.rs pick: sha256 of
    seed ‖ u32 0 ‖ u32 0, first 8 bytes big-endian, mod size); and the riddle there must be the one shown. */
export type DrawCheck = { round: number; ok: boolean; why: string };
/** `correct`: a round's ruling (each pet right or not), which a personal duel's (rule 4) next round follows:
    its chain draw is only a seed, and its pool is one harder after both right, one easier after both wrong. */
export async function checkDraws(duelId: number, shown: Array<{ round: number; text: string; correct?: { a: boolean; b: boolean } }>, origin = "", pathRule = false): Promise<DrawCheck[]> {
  const { poolRoot, drawPicks } = await import("./riddle-pool-browser");
  type Draw = { round?: number; pools_version?: number; pool: number; root: string; size: number; seed: string | null; index: number | null };
  const draws = (await arenaView<Draw[]>("duel_round_draws", { duel_id: duelId })) ?? [];
  const out: DrawCheck[] = [];
  // the rounds as played (pool and index), for a personal duel's path
  const played: Array<{ pool: number; index: number }> = [];
  for (const s of shown) {
    let d = draws.find((x) => (x.round ?? 1) === s.round);
    let path = "";
    // a personal or moods duel (rule 4, 5, `pathRule`): a later round's riddle follows the tied rounds, whatever
    // index the chain stored for it (the rule-5 release before 4 Nov stored the rule-3 one)
    if (d?.seed && (pathRule || d.index === null) && s.round > 1 && played.length === s.round - 1) {
      const set = await arenaView<{ roots: string[]; sizes: number[] }>("pool_set", { version: d.pools_version ?? 1 });
      const ties = shown.filter((x) => x.round < s.round).map((x) => x.correct);
      if (set && ties.every((t) => t && t.a === t.b)) {
        const pool = ties.reduce((p, t) => (t!.a ? Math.min(p + 1, 2) : Math.max(p - 1, 0)), played[0].pool);
        const [first] = await drawPicks(d.seed, [set.sizes[pool]], [0]);
        const taken = played.filter((x) => x.pool === pool).map((x) => x.index);
        let index = first;
        if (taken.length < set.sizes[pool]) while (taken.includes(index)) index = (index + 1) % set.sizes[pool];
        d = { ...d, pool, root: set.roots[pool], size: set.sizes[pool], index };
        path = `, the pool its tied rounds lead to,`;
      }
    }
    if (!d || !d.seed || d.index === null) { out.push({ round: s.round, ok: false, why: "the arena holds no draw for this round" }); continue; }
    played.push({ pool: d.pool, index: d.index });
    const pool = (await fetch(`${origin}/api/arena/riddle-pool?root=${d.root}`).then((r) => r.json()).catch(() => null)) as { riddles?: Array<{ id: string; text: string; answer: string; accepted: string[]; salt: string }> } | null;
    const list = pool?.riddles ?? [];
    if (!list.length) { out.push({ round: s.round, ok: false, why: "the pool's riddles couldn't be fetched" }); continue; }
    const root = await poolRoot(list);
    if (root !== d.root || list.length !== d.size) { out.push({ round: s.round, ok: false, why: `the published pool rebuilds to ${short(root)}, not the root ${short(d.root)} the arena locked` }); continue; }
    const [pick] = await drawPicks(d.seed, [d.size], [0]);
    if (!path && pick !== d.index) { out.push({ round: s.round, ok: false, why: `the seed picks riddle ${pick + 1}, but the arena recorded ${d.index + 1}` }); continue; }
    if (list[d.index].text !== s.text) { out.push({ round: s.round, ok: false, why: "the riddle at that index is not the one this duel shows" }); continue; }
    out.push({ round: s.round, ok: true, why: `the pool${path} rebuilds to the root the arena locked (${short(d.root)}), and the block's seed picks riddle ${d.index + 1} of ${d.size}, this one` });
  }
  return out;
}
