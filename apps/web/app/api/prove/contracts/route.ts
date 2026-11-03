import { NextResponse } from "next/server";
import { cached } from "@/lib/near";
import releases from "@/lib/releases.json";

export const runtime = "nodejs";

/* The contracts check: each contract's code hash, read from the chain now, beside the reproducible build
   recorded in docs/releases.json (copied to lib/releases.json, kept equal by a test). Anyone can rebuild
   the wasm from the commit with the command shown and hash it themselves. */
type Release = { release: string; code_hash: string; build: string };
const RPC = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";

async function codeHash(account: string): Promise<string | null> {
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: account } }), signal: AbortSignal.timeout(8_000) });
  const j = (await r.json()) as { result?: { code_hash?: string } };
  return j.result?.code_hash ?? null;
}

export async function GET() {
  const rows = await cached("prove:contracts", 60_000, () =>
    Promise.all(Object.entries(releases as Record<string, Release>).map(async ([account, rel]) => {
      const onChain = await codeHash(account).catch(() => null);
      const m = rel.build.match(/^(.*) at ([0-9a-f]{40})$/);
      return { account, release: rel.release, recorded: rel.code_hash, on_chain: onChain, match: onChain ? onChain === rel.code_hash : null, command: m?.[1] ?? rel.build, commit: m?.[2] ?? null };
    })),
  );
  return NextResponse.json({ contracts: rows, checked_at: Date.now() }, { headers: { "Cache-Control": "public, max-age=30" } });
}
