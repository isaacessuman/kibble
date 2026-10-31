import { recoverMessageAddress, sha256, toBytes } from "viem";

/* Checking a duel's signatures in the visitor's browser (the fair-play receipt and /duel/ID/proof):
   against arena.kibble.near itself, read straight from a public RPC, not from our server. */

const RPC = "https://rpc.mainnet.fastnear.com";
export const ARENA = "arena.kibble.near";

export type Call = { model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string };
export type Pin = { address: string; model: string };
export type Pins = { pet_a: Pin; pet_b: Pin; referee: Pin; judges?: Pin[] };
export type Check = { ok: boolean; why: string };
/** Which pinned key a signed call must come from. */
export type Role = "pet_a" | "pet_b" | "j1" | "j2" | "j3";

export async function arenaView<T>(method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ARENA, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result: number[] } };
  return j.result ? (JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T) : null;
}

const hex = (s: string) => sha256(toBytes(s)).slice(2);
export const short = (s: string, n = 6) => (s.length > n + 5 ? `${s.slice(0, n)}…${s.slice(-4)}` : s);
const MODEL: Record<string, string> = { "z-ai/glm-5.3-flash": "GLM-5.3", "Qwen/Qwen3.6-35B-A3B-FP8": "Qwen3.6 35B", "Qwen/Qwen3.8-27B": "Qwen3.8 27B" };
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
  return { ok: true, why: `recovers to ${short(who)}, the ${modelName(pin.model)} enclave key the arena pinned before the duel` };
}
