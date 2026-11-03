import { cached } from "@/lib/near";
import releases from "@/lib/releases.json";

/* Each contract's code hash, read from the chain now, beside the reproducible build recorded in
   docs/releases.json (copied to lib/releases.json, kept equal by a test). Anyone can rebuild the wasm
   from the commit with the command shown and hash it themselves. Shared by the Prover's contracts tile
   and the Judges page. */
type Release = { release: string; code_hash: string; build: string };
export type ContractRow = { account: string; release: string; recorded: string; on_chain: string | null; match: boolean | null; command: string; commit: string | null };
const RPC = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";

async function rpc<T>(params: Record<string, unknown>): Promise<T | null> {
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { finality: "final", ...params } }), signal: AbortSignal.timeout(8_000) });
  const j = (await r.json()) as { result?: T };
  return j.result ?? null;
}

export const contractChecks = () =>
  cached("prove:contracts", 60_000, () =>
    Promise.all(Object.entries(releases as Record<string, Release>).map(async ([account, rel]): Promise<ContractRow> => {
      const onChain = (await rpc<{ code_hash?: string }>({ request_type: "view_account", account_id: account }).catch(() => null))?.code_hash ?? null;
      const m = rel.build.match(/^(.*) at ([0-9a-f]{40})$/);
      return { account, release: rel.release, recorded: rel.code_hash, on_chain: onChain, match: onChain ? onChain === rel.code_hash : null, command: m?.[1] ?? rel.build, commit: m?.[2] ?? null };
    })),
  );

/* The keys an account holds, read live: how many are full access, and which methods its
   function-call keys may call on which contract (gas keys and plain keys merged). */
export type KeyRing = { account: string; full: number; calls: Array<{ receiver: string; methods: string[] }> };
type Perm = "FullAccess" | { FunctionCall?: { receiver_id: string; method_names: string[] }; GasKeyFunctionCall?: { receiver_id: string; method_names: string[] }; GasKeyFullAccess?: unknown };
export const keyRing = (account: string) =>
  cached(`keys:${account}`, 120_000, async (): Promise<KeyRing | null> => {
    const r = await rpc<{ keys: Array<{ access_key: { permission: Perm } }> }>({ request_type: "view_access_key_list", account_id: account }).catch(() => null);
    if (!r) return null;
    let full = 0;
    const by = new Map<string, Set<string>>();
    for (const k of r.keys) {
      const p = k.access_key.permission;
      if (p === "FullAccess" || p.GasKeyFullAccess) { full++; continue; }
      const c = p.FunctionCall ?? p.GasKeyFunctionCall;
      if (!c) continue;
      const s = by.get(c.receiver_id) ?? new Set<string>();
      c.method_names.forEach((m) => s.add(m));
      by.set(c.receiver_id, s);
    }
    return { account, full, calls: [...by].map(([receiver, s]) => ({ receiver, methods: [...s] })) };
  });
