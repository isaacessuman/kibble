import "server-only";
import { ARENA, PETS, near, type PetView } from "./near";
import { getDoc, listDocs } from "./db";
import { loadMemory, type PetEvent } from "./store";
import type { DuelTranscript, JobText } from "./arena";

/* Everything the owner's room reads: balances, both contracts' configs, fees, pets, activity.
   All of it comes from the chain or the diary; nothing here can change anything. */

export type PetsConfig = { admin: string; brain: string; arena: string; wrap_token: string; mint_fee: string; min_food: string; feed_fee_bps: number; base_uri: string; testnet_tools: boolean };
export type ArenaConfig = { admin: string; pets: string; brain: string; referee_fee_bps: number; job_fee_bps: number; sale_fee_bps: number };

export const ACCOUNTS = ["kibble.near", "pets.kibble.near", "arena.kibble.near", "odds.kibble.near", "brain.kibble.near", "players.kibble.near", "guests.kibble.near", "relayer.kibble.near", "oddsbrain.kibble.near"];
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
  const out: Record<string, Headroom> = {};
  await Promise.all(
    [PETS, ARENA].map(async (account) => {
      try {
        const a = await rpcQuery<{ amount: string; storage_usage: number }>({ request_type: "view_account", account_id: account });
        if (!a) return;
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

// ------------------------------------------------------------------ the control room (24 Oct)

const RPC = () => process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
/** One RPC query, tried up to three times: the control room makes a burst of reads and a public RPC
    may rate-limit one of them; a missing number is worse than a slower page. */
async function rpc<T>(params: Record<string, unknown>): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(RPC(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { finality: "final", ...params } }), signal: AbortSignal.timeout(8_000) });
      const j = (await r.json()) as { result?: T };
      if (j.result) return j.result;
    } catch {
      /* try again */
    }
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  return null;
}

const rpcQuery = <T,>(params: Record<string, unknown>) => rpc<T>(params);

export type ContractState = { account: string; balance: string; storage: string; codeHash: string };
/** Balance, storage stake and code fingerprint of each contract. */
export async function contracts(): Promise<Record<string, ContractState>> {
  const out: Record<string, ContractState> = {};
  await Promise.all(["pets.kibble.near", "arena.kibble.near", "odds.kibble.near"].map(async (account) => {
    const a = await rpc<{ amount: string; storage_usage: number; code_hash: string }>({ request_type: "view_account", account_id: account });
    if (a) out[account] = { account, balance: a.amount, storage: (BigInt(a.storage_usage) * 10_000_000_000_000_000_000n).toString(), codeHash: a.code_hash };
  }));
  return out;
}

export type KeySummary = { full: number; calls: Array<{ receiver: string; methods: string[]; gasKey?: boolean }> };
/** Which keys each account holds: full access, or function calls on which contract and methods. */
export async function keys(): Promise<Record<string, KeySummary>> {
  const out: Record<string, KeySummary> = {};
  await Promise.all(ACCOUNTS.map(async (account) => {
    type Call = { receiver_id: string; method_names: string[]; balance?: string };
    const r = await rpc<{ keys: Array<{ access_key: { permission: "FullAccess" | { FunctionCall?: Call; GasKeyFunctionCall?: Call; GasKeyFullAccess?: { balance: string } } } }> }>({ request_type: "view_access_key_list", account_id: account });
    if (!r) return;
    const k: KeySummary = { full: 0, calls: [] };
    for (const key of r.keys) {
      const p = key.access_key.permission;
      // gas keys (NEP-611) carry their own gas balance; a full-access one counts as full access
      if (p === "FullAccess" || p.GasKeyFullAccess) k.full++;
      else {
        const c = p.FunctionCall ?? p.GasKeyFunctionCall;
        if (c) k.calls.push({ receiver: c.receiver_id, methods: c.method_names, ...(p.GasKeyFunctionCall ? { gasKey: true } : {}) });
      }
    }
    out[account] = k;
  }));
  return out;
}

export type ArenaState = { owed: string; openDuels: number; staleDuels: Array<{ id: number; age: number }>; jobs: { open: number; assigned: number; delivered: number }; listings: number; featured?: { at: number; note: string; poolFull: boolean } | null };
export async function arenaState(): Promise<ArenaState | null> {
  try {
    const [owed, open, jo, ja, jd, li] = await Promise.all([
      near().view(ARENA, "owed", {}) as Promise<string>,
      near().view(ARENA, "open_duels", { limit: 100 }) as Promise<Array<{ id: number; created_at: number; status: string }>>,
      near().view(ARENA, "jobs_by_status", { status: "open", limit: 100 }) as Promise<unknown[]>,
      near().view(ARENA, "jobs_by_status", { status: "assigned", limit: 100 }) as Promise<unknown[]>,
      near().view(ARENA, "jobs_by_status", { status: "delivered", limit: 100 }) as Promise<unknown[]>,
      near().view(ARENA, "listings", { limit: 100 }) as Promise<unknown[]>,
    ]);
    const now = Date.now();
    const stale = open.filter((d) => d.status === "open" && now - d.created_at / 1e6 >= 2 * 86_400_000).map((d) => ({ id: d.id, age: now - d.created_at / 1e6 }));
    // the twice-daily featured duel's last pass, so a skip (e.g. the Odds pool is full) is seen here
    const featured = await import("./odds-ops").then((m) => m.featuredStatus()).catch(() => null);
    return { owed, openDuels: open.length, staleDuels: stale, jobs: { open: jo.length, assigned: ja.length, delivered: jd.length }, listings: li.length, featured };
  } catch {
    return null;
  }
}

export type SavingsBook = { pool: string; principal_total: string; queued: string; earned_total: string; cycle: { amount: string; ready_epoch: number; unstaked: boolean } | null; busy: boolean; last_count_at: number };
export const savingsBook = () => (near().view(PETS, "savings_book", {}) as Promise<SavingsBook>).catch(() => null);

export type OddsState = { book: { pool: string; reserved: string; treasury: string; pet_fees_pending: string; markets: string } | null; headroom: string | null };
export async function oddsState(): Promise<OddsState> {
  const ODDS = process.env.ODDS_CONTRACT ?? "odds.kibble.near";
  const [book, headroom] = await Promise.all([
    (near().view(ODDS, "book", {}) as Promise<OddsState["book"]>).catch(() => null),
    (near().view(ODDS, "headroom", {}) as Promise<string>).catch(() => null),
  ]);
  return { book, headroom };
}

export type ClockRun = { at: number; step: string; ok: boolean; ms: number; note?: string };
/** The town clock's last runs: each hourly step as the step route recorded it, the daily round's report. */
export async function clock() {
  const steps = ["savings", "pets", "pings", "odds", "expire", "prune", "rivals", "stats"];
  const hourly = await Promise.all(steps.map((s) => getDoc<ClockRun>(`misc-clock-${s}`).catch(() => null)));
  const day = await getDoc<{ at: number; actions: unknown[] }>("misc-day-last").catch(() => null);
  const last = await getDoc<{ week: string; champion: string | null; paid: boolean; at: number }>("misc-tournament-last").catch(() => null);
  return { hourly: hourly.filter((x): x is ClockRun => !!x), day: day ? { at: day.at, actions: day.actions.length } : null, tournament: last };
}

export type SafetyState = {
  /** house stake of results proposed and not yet final, and the pool's value (yocto) */
  pendingStake: string | null;
  poolValue: string | null;
  /** a brain change waiting out its day (or in force since), with when it takes effect (ms) */
  brainPending: { account: string; at: number } | null;
  /** markets the guardian has paused */
  paused: number[];
  /** duel payout legs that failed and wait for the hourly retry */
  owedLegs: number;
  /** duels stuck locking or accepting for over a day (admin can unstick) */
  stuck: Array<{ id: number; status: string; age: number }>;
};

/** What the control room's safety strip shows (round-3 audit controls, design A in light mode). */
export async function safetyState(marketIds: number[]): Promise<SafetyState> {
  const ODDS = process.env.ODDS_CONTRACT ?? "odds.kibble.near";
  const [pendingStake, pool, brain, owedLegs, paused, stuck] = await Promise.all([
    (near().view(ODDS, "pending_house_stake", {}) as Promise<string>).catch(() => null),
    (near().view(ODDS, "pool_info", {}) as Promise<{ value: string }>).catch(() => null),
    (near().view(ODDS, "brain_pending", {}) as Promise<[string, string] | null>).catch(() => null),
    (near().view(ARENA, "owed_legs", { limit: 50 }) as Promise<unknown[]>).then((l) => l.length).catch(() => 0),
    Promise.all(marketIds.slice(0, 40).map((id) => (near().view(ODDS, "guardian_paused", { market_id: String(id) }) as Promise<boolean>).then((p) => (p ? id : null)).catch(() => null))).then((l) => l.filter((x): x is number => x !== null)),
    stuckDuels(),
  ]);
  return { pendingStake, poolValue: pool?.value ?? null, brainPending: brain ? { account: brain[0], at: Number(BigInt(brain[1]) / 1_000_000n) } : null, paused, owedLegs, stuck };
}

/** Duels stuck in Locking or Accepting for over a day, among the newest 40 (the arena has no list of
    them, so the newest id is found by probing get_duel). */
async function stuckDuels(): Promise<SafetyState["stuck"]> {
  type D = { id: number; status: string; created_at: number } | null;
  const get = (id: number) => (near().view(ARENA, "get_duel", { duel_id: id }) as Promise<D>).catch(() => null);
  try {
    let hi = 1;
    while (hi < 1 << 20 && (await get(hi))) hi *= 2;
    let lo = Math.floor(hi / 2);
    while (lo + 1 < hi) { const mid = Math.floor((lo + hi) / 2); if (await get(mid)) lo = mid; else hi = mid; }
    const ids = Array.from({ length: Math.min(40, lo) }, (_, i) => lo - i);
    const now = Date.now();
    const duels = await Promise.all(ids.map(get));
    return duels
      .filter((d): d is NonNullable<D> => !!d && /locking|accepting/i.test(d.status) && now - d.created_at / 1e6 > 86_400_000)
      .map((d) => ({ id: d.id, status: d.status, age: now - d.created_at / 1e6 }));
  } catch {
    return [];
  }
}
