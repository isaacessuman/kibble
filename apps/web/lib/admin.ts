import "server-only";
import { ARENA, PETS, near, type PetView } from "./near";
import { listDocs } from "./db";
import { loadMemory, type PetEvent } from "./store";
import type { DuelTranscript, JobText } from "./arena";

/* Everything the owner's room reads: balances, both contracts' configs, fees, pets, activity.
   All of it comes from the chain or the diary; nothing here can change anything. */

export type PetsConfig = { admin: string; brain: string; arena: string; wrap_token: string; mint_fee: string; min_food: string; feed_fee_bps: number; base_uri: string; testnet_tools: boolean };
export type ArenaConfig = { admin: string; pets: string; brain: string; referee_fee_bps: number; job_fee_bps: number; sale_fee_bps: number };

export const ACCOUNTS = ["kibble.near", "pets.kibble.near", "arena.kibble.near", "brain.kibble.near", "players.kibble.near", "guests.kibble.near", "relayer.kibble.near"];
const POLYGON_USDC = "nep245:v2_1.omni.hot.tg:137_qiStmoQJDQPTebaPjgx5VBxZv6L";

/** Account balances in yoctoNEAR (near-kit's getBalance returns a decimal NEAR string). */
export async function balances(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    ACCOUNTS.map(async (a) => {
      const s = await near().getBalance(a).catch(() => "0");
      const n = Number(s);
      out[a] = Number.isFinite(n) && (s.includes(".") || s.length < 20) ? (BigInt(Math.round(n * 1e6)) * 10n ** 18n).toString() : s;
    }),
  );
  return out;
}

/** How much each contract can still afford to store: balance minus the storage stake minus what it owes others. */
export type Headroom = { free: string; storageNear: string; owed: string; /** pets only: what withdraw_treasury may pay right now */ withdrawable?: string };
export async function headroom(): Promise<Record<string, Headroom>> {
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  const out: Record<string, Headroom> = {};
  await Promise.all(
    [PETS, ARENA].map(async (account) => {
      try {
        const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: account } }), signal: AbortSignal.timeout(8_000) });
        const a = ((await r.json()) as { result: { amount: string; storage_usage: number } }).result;
        const owed = BigInt((await near().view(account, "owed", {})) as string);
        const storage = BigInt(a.storage_usage) * 10_000_000_000_000_000_000n; // 1e-5 NEAR per byte
        const free = BigInt(a.amount) - storage - owed;
        out[account] = { free: (free < 0n ? 0n : free).toString(), storageNear: storage.toString(), owed: owed.toString() };
        if (account === PETS) {
          // `owed` counts the treasury; the contract lets the treasury leave only up to what is
          // left after the storage stake and the pets' own money
          const treasury = BigInt((await near().view(PETS, "treasury_balance", {})) as string);
          const room = BigInt(a.amount) - storage - (owed - treasury);
          out[account].withdrawable = (room < 0n ? 0n : room < treasury ? room : treasury).toString();
        }
      } catch {
        /* the admin page still renders without it */
      }
    }),
  );
  return out;
}

export async function configs() {
  const [pets, arena, treasury, fees, intents] = await Promise.all([
    near().view(PETS, "get_config", {}) as Promise<PetsConfig>,
    near().view(ARENA, "get_config", {}) as Promise<ArenaConfig>,
    near().view(PETS, "treasury_balance", {}) as Promise<string>,
    near().view(ARENA, "fees_balance", {}) as Promise<string>,
    (near().view("intents.near", "mt_batch_balance_of", { account_id: "kibble.near", token_ids: ["nep141:wrap.near", POLYGON_USDC] }) as Promise<string[]>).catch(() => ["0", "0"]),
  ]);
  return { pets, arena, treasury, fees, intents: { wnear: intents[0], polygonUsdc: intents[1] } };
}

export type Activity = { at: number; kind: string; text: string; href?: string };

/** The latest things that happened, merged from the diaries and the transcripts. */
export async function activity(pets: PetView[], limit = 20): Promise<Activity[]> {
  const items: Activity[] = [];
  const memories = await Promise.all(pets.map((p) => loadMemory(p.id).catch(() => null)));
  memories.forEach((m, i) => {
    const p = pets[i];
    (m?.events ?? []).slice(-8).forEach((e: PetEvent) => items.push({ at: e.at, kind: e.kind, text: `${p.name}: ${e.text}`, href: `/pet/${p.id}` }));
  });
  const [duels, jobs] = await Promise.all([listDocs<DuelTranscript>("duel", 5).catch(() => []), listDocs<JobText>("job", 5).catch(() => [])]);
  duels.forEach((d) => items.push({ at: d.data.settledAt, kind: "duel", text: `Duel #${d.data.duelId}: ${d.data.pets.a.name} vs ${d.data.pets.b.name}, ${d.data.referee.winner === "draw" ? "draw" : (d.data.referee.winner === "a" ? d.data.pets.a.name : d.data.pets.b.name) + " won"}`, href: `/duel/${d.data.duelId}` }));
  jobs.forEach((j) => items.push({ at: 0, kind: "job", text: `Job #${j.data.jobId}: ${j.data.kind} delivered by ${j.data.pet ?? "a pet"}`, href: "/jobs" }));
  return items.sort((a, b) => b.at - a.at).slice(0, limit);
}
