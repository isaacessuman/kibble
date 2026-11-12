import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { swr } from "./swr";
import { InMemoryKeyStore, Near } from "near-kit";

/* One read-only client for views, and one signer per restricted brain key. The brain holds
   function-call keys only: it can charge a pet for thinking and settle duels, nothing else. */

export const NETWORK = (process.env.NEAR_NETWORK ?? "mainnet") as "mainnet" | "testnet";
export const PETS = process.env.PETS_CONTRACT ?? "pets.kibble.near";
export const ARENA = process.env.ARENA_CONTRACT ?? "arena.kibble.near";
export const BRAIN = process.env.BRAIN_ACCOUNT ?? "brain.kibble.near";

/* Reads go to the keyed endpoint first (NEAR_RPC_URL, Kibble's paid Ankr plan on Netlify), then to the
   free public ones; a rate limit or a network error is retried on the next endpoint, so a busy minute
   doesn't turn a pet page into "not found". A contract error (a panic, a missing method) is final and
   not retried. */
const READ_RPCS = NETWORK === "mainnet"
  ? [process.env.NEAR_RPC_URL, "https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org", "https://rpc.mainnet.fastnear.com"].filter((u, i, a): u is string => Boolean(u) && a.indexOf(u) === i)
  : [];
const retryable = (e: unknown) => /\b(429|5\d\d)\b|too many|rate.?limit|fetch failed|network|ECONN|ETIMEDOUT|EAI_AGAIN|socket|timed? ?out|bad gateway|unavailable/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e));
const READ_DEADLINE_MS = 6_000;
const RAW_DEADLINE = () => AbortSignal.timeout(READ_DEADLINE_MS);
function withDeadline<T>(p: T | Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([Promise.resolve(p), new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`RPC timed out after ${ms} ms`)), ms); })]).finally(() => clearTimeout(t));
}
let reader: Near | undefined;
export function near(): Near {
  if (reader) return reader;
  if (READ_RPCS.length < 2) return (reader = new Near({ network: NETWORK }));
  // each endpoint gives up fast and hands over to the next; the last one keeps a little patience
  const all = READ_RPCS.map((rpcUrl, i) => new Near({ network: { networkId: "mainnet", rpcUrl }, retryConfig: i < READ_RPCS.length - 1 ? { maxRetries: 1, initialDelayMs: 250 } : { maxRetries: 2, initialDelayMs: 500 } }));
  reader = new Proxy(all[0], {
    get(target, prop, receiver) {
      const first = Reflect.get(target, prop, receiver);
      if (typeof first !== "function") return first;
      return async (...args: unknown[]) => {
        let last: unknown;
        for (const [i, n] of all.entries()) {
          try {
            // near-kit's fetch has no deadline: an endpoint that hangs (rather than refusing) used to hold a page
            // until the host cut it off; now it gets READ_DEADLINE_MS and the next endpoint takes over (12 Nov)
            return await withDeadline((Reflect.get(n, prop) as (...a: unknown[]) => unknown).apply(n, args), i < all.length - 1 ? READ_DEADLINE_MS : READ_DEADLINE_MS * 2);
          } catch (e) {
            if (!retryable(e)) throw e;
            last = e;
          }
        }
        throw last;
      };
    },
  });
  return reader;
}

function signer(key: string | undefined, what: string): Near {
  if (!key) throw new Error(`${what} is not set in .env`);
  return new Near({
    network: signerNetwork(),
    retryConfig: signerRetry(),
    keyStore: new InMemoryKeyStore({ [BRAIN]: key }),
    defaultSignerId: BRAIN,
  });
}

/* Gas keys (NEP-611, mainnet since protocol 86). A gas key carries its own prepaid gas balance and many
   nonce slots, so parallel calls (thoughts of different pets, duel steps) no longer race for one nonce,
   and a leaked key can burn only its own balance. The brain's pets and arena keys have gas-key twins with
   the same receiver and methods; when one is in the environment it signs, on a random slot per call. */
const GAS_SLOTS = 64;
export const gasSlot = (slots = GAS_SLOTS): number => Math.floor(Math.random() * slots);
function gasSigner(key: string): Near {
  const near = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [BRAIN]: key }), defaultSignerId: BRAIN });
  const call: Near["call"] = (contractId, methodName, args = {}, options = {}) =>
    near
      .transaction(BRAIN)
      .signWith(key as `ed25519:${string}`)
      .useGasKey(gasSlot())
      .functionCall(contractId, methodName, args, { ...(options.gas !== undefined ? { gas: options.gas } : {}), ...(options.attachedDeposit !== undefined ? { attachedDeposit: options.attachedDeposit } : {}) })
      .send(options.waitUntil ? { waitUntil: options.waitUntil } : {}) as never;
  near.call = call;
  return near;
}
/** A gas key that has run out of prepaid gas is refused before anything runs (the transaction never lands),
    so the call is sent again with the plain function-call key, which pays from the brain's own balance. A
    refusal from the contract itself (a panic) is not retried. 4 Nov: nothing switched before, so an empty
    gas key would have stopped every chat or duel settle. */
// only refusals of the transaction itself: LackBalanceForState and its kind fail a receipt after earlier ones
// ran, so sending again could repeat them (5 Nov scan)
const OUT_OF_GAS = /NotEnough(Gas)?(Key)?Balance|NotEnoughAllowance|gas key.*(balance|insufficient)/i;
function brainSigner(gasKey: string | undefined, key: string | undefined, what: string): Near {
  if (!gasKey) return signer(key, what);
  const gas = gasSigner(gasKey);
  if (!key) return gas;
  let plain: Near | undefined;
  const viaGas = gas.call;
  gas.call = (async (...args: Parameters<Near["call"]>) => {
    try {
      return await viaGas(...args);
    } catch (e) {
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (!OUT_OF_GAS.test(msg) || /FunctionCallError|ExecutionError|panicked|ForState/i.test(msg)) throw e;
      console.warn(`${what}: the gas key is out of prepaid gas; sent with the plain key instead`);
      plain ??= signer(key, what);
      return plain.call(...args);
    }
  }) as Near["call"];
  return gas;
}

let brainPets: Near | undefined;
let brainArena: Near | undefined;
/** Signs with brain.kibble.near's function-call key for the pets contract. Since 28 Oct none of its
    methods can spend a bowl except charge_inference, which needs the enclave's receipt and the tier price. */
export function brainForPets(): Near {
  if (!brainPets) brainPets = brainSigner(process.env.BRAIN_PETS_GAS_KEY, process.env.BRAIN_PETS_KEY, "BRAIN_PETS_KEY");
  return brainPets;
}
/** Signs with the brain's arena function-call key (settle_duel, settle_duel_signed, commit_duel_riddle,
    draw_duel_riddle, hold_duel_draw, deliver). */
export function brainForArena(): Near {
  if (!brainArena) brainArena = brainSigner(process.env.BRAIN_ARENA_GAS_KEY, process.env.BRAIN_ARENA_KEY, "BRAIN_ARENA_KEY");
  return brainArena;
}
let brainAuto: Near | undefined;
/** Signs auto_accept only (arena, 31 Oct): brain.kibble.near's own small function-call key for that one
    method, apart from the arena gas key, so adding auto-accept didn't widen the key that settles duels.
    Null when the key isn't set (auto-accept then waits). */
export function brainForAutoAccept(): Near | null {
  if (!process.env.BRAIN_AUTO_ACCEPT_KEY) return null;
  if (!brainAuto) brainAuto = signer(process.env.BRAIN_AUTO_ACCEPT_KEY, "BRAIN_AUTO_ACCEPT_KEY");
  return brainAuto;
}
let brainArenaPrev: Near | undefined;
/** The arena key before the current one, while a key is being rotated (null when there is none). */
export function brainForArenaPrev(): Near | null {
  if (!process.env.BRAIN_ARENA_KEY_PREV) return null;
  if (!brainArenaPrev) brainArenaPrev = signer(process.env.BRAIN_ARENA_KEY_PREV, "BRAIN_ARENA_KEY_PREV");
  return brainArenaPrev;
}

/** Whether an account (or one of its keys) exists, as "yes", "no" or "unknown". near-kit's accountExists
    answers false on any error, including a rate limit, which must never read as "it isn't there" when
    money depends on it (a Stars refund, a code given back). Only the RPC's own "does not exist" is "no". */
async function rpcQuery(params: Record<string, unknown>): Promise<"yes" | "no" | "unknown"> {
  for (const url of READ_RPCS.length ? READ_RPCS : ["https://rpc.mainnet.fastnear.com"]) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { finality: "final", ...params } }), signal: RAW_DEADLINE() });
      if (!r.ok) continue;
      const j = (await r.json()) as { result?: { error?: string }; error?: { cause?: { name?: string }; data?: string; message?: string } };
      const err = `${j.error?.cause?.name ?? ""} ${j.error?.data ?? ""} ${j.result?.error ?? ""}`;
      if (/UNKNOWN_ACCOUNT|does not exist|UNKNOWN_ACCESS_KEY|AccessKeyDoesNotExist/i.test(err)) return "no";
      if (j.result && !j.result.error) return "yes";
    } catch {
      /* the next endpoint */
    }
  }
  return "unknown";
}
/** A contract's raw storage under a key prefix (view_state), as [key, value] byte pairs; null when no endpoint
    answered, so a caller can tell "nothing stored" ([]) from "couldn't read". */
export async function viewState(accountId: string, prefix: Uint8Array): Promise<Array<[Uint8Array, Uint8Array]> | null> {
  for (const url of READ_RPCS.length ? READ_RPCS : ["https://rpc.mainnet.fastnear.com"]) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { finality: "final", request_type: "view_state", account_id: accountId, prefix_base64: Buffer.from(prefix).toString("base64") } }), signal: RAW_DEADLINE() });
      if (!r.ok) continue;
      const j = (await r.json()) as { result?: { values?: Array<{ key: string; value: string }> } };
      if (!Array.isArray(j.result?.values)) continue;
      return j.result.values.map((v) => [new Uint8Array(Buffer.from(v.key, "base64")), new Uint8Array(Buffer.from(v.value, "base64"))]);
    } catch {
      /* the next endpoint */
    }
  }
  return null;
}
export const accountState = (accountId: string) => rpcQuery({ request_type: "view_account", account_id: accountId });
export const accessKeyState = (accountId: string, publicKey: string) => rpcQuery({ request_type: "view_access_key", account_id: accountId, public_key: publicKey });

/** What adopting costs on the pets contract: its mint fee and the least starting food, in yocto
    (from get_config, cached a minute), so prices follow the admin's setting with no redeploy. */
export const adoptionPrice = () => cached("pets:adopt-price", 60_000, async () => {
  const c = (await near().view(PETS, "get_config", {})) as { mint_fee: string; min_food: string };
  return { mintFee: BigInt(c.mint_fee), minFood: BigInt(c.min_food) };
});
/** yocto as a "x NEAR" string near-kit takes, rounded up to the micro-NEAR so a deposit never falls short. */
export const yoctoToNearString = (y: bigint) => `${Number((y + 10n ** 18n - 1n) / 10n ** 18n) / 1e6} NEAR` as `${number} NEAR`;

/** PetView as the contract returns it. Amounts are yoctoNEAR strings. */
export type PetView = {
  id: string;
  name: string;
  species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob";
  palette: string;
  personality_id: string;
  rare_trait: "none" | "crown" | "halo" | "shades" | "sparkle" | "comet";
  balance: string;
  locked: string;
  earned: string;
  kibble: number;
  level: number;
  xp: number;
  xp_to_next: number;
  abandoned: boolean;
  mood: "content" | "hungry" | "sad" | "asleep";
  age_days: number;
  born_at: number;
  last_fed_at: number;
  last_active_at: number;
  thoughts: number;
  fed_by: number;
  jobs_done: number;
  rating: number;
  duel_wins: number;
  duel_losses: number;
  memory_root: string | null;
  daily_spent: string;
  /** sha256 of the system prompt of the last charged thought (v6 contracts) */
  prompt_root?: string | null;
  /** the NEARFS CID of the diary snapshot memory_root hashes (from the 28 Oct contract) */
  memory_cid?: string | null;
  /** what the pet wears and owns, as item slugs (v6 contracts) */
  outfit?: string[];
  wardrobe?: string[];
  /** what it wears from the looks shop, as [slot, look] (v12 contracts) */
  looks?: Array<[string, string]>;
  /** breeding (v7 contracts): who it was born to, how many it has had, its stud fee while listed */
  parents?: [string, string] | null;
  children?: number;
  stud_fee?: string | null;
  last_bred_at?: number;
  /** savings jar (v11): NEAR staked for the pet, and the yield paid into its bowl so far */
  savings?: string;
  savings_earned?: string;
};
export type StudView = { pet: PetView; fee: string };
export type FamilyView = { parents: [string, string] | null; children: string[] };

/** Pets open to breeding, with their fee. */
export async function getStuds(): Promise<StudView[]> {
  await displayNearPrice();
  return cached("studs", 5000, () => near().view(PETS, "studs", { from_index: 0, limit: 100 }) as Promise<StudView[]>);
}
export async function getFamily(id: string): Promise<FamilyView> {
  return cached(`family:${id}`, 5000, () => near().view(PETS, "family_of", { pet_id: id }) as Promise<FamilyView>);
}

/* Short caches: a page can ask for the same pet several times in one render, and serverless
   instances answer many requests a minute. Seconds, not minutes, so chat and feeding stay live. */
const cache = new Map<string, { at: number; v: unknown }>();
// reads in flight: callers that ask for the same key while it loads share the one read (4 Nov: a burst
// of visitors each reread every market at once); a failed read is shared once, never kept. `forget` drops
// a read in flight too: the next caller reads afresh, and the older read no longer fills the cache
const inflight = new Map<string, Promise<unknown>>();
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const p: Promise<T> = load().then((v) => {
    if (inflight.get(key) === p) {
      cache.set(key, { at: Date.now(), v });
      if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    }
    return v;
  }).finally(() => { clearTimeout(stall); if (inflight.get(key) === p) inflight.delete(key); });
  inflight.set(key, p);
  // a read stuck on a dead socket isn't shared past 10 s: later callers start their own
  const stall = setTimeout(() => { if (inflight.get(key) === p) inflight.delete(key); }, 10_000);
  return p;
}
export function forget(key: string) {
  for (const k of Array.from(cache.keys())) if (k.includes(key)) cache.delete(k);
  for (const k of Array.from(inflight.keys())) if (k.includes(key)) inflight.delete(k);
}

/** Whether no pet has this name yet (names are unique on chain, ignoring case, spaces and dashes).
    Null when the chain can't say (or before the pets upgrade that added it): the contract still refuses
    a taken name, so callers that can only warn treat null as free. */
export async function nameFree(name: string): Promise<boolean | null> {
  try { return Boolean(await near().view(PETS, "name_free", { name: name.trim() })); } catch { return null; }
}
export const NAME_TAKEN = "Another pet already has that name: pick a different one";

export async function getPetView(id: string): Promise<PetView | null> {
  await displayNearPrice();
  return cached(`pet:${id}`, 2500, () => getPetViewLive(id));
}
/** The pet's NFT record (its owner), on the same short cache as its view: a pet page read it twice per visit
    (metadata, then the page) and once more for each pet in its friends list, uncached (12 Nov). The key sits
    under `pet:<id>`, so forget(`pet:<id>`) drops it with the view. Ownership checks read the chain directly. */
export function getPetToken(id: string): Promise<{ owner_id?: string } | null> {
  return cached(`pet:${id}:token`, 2500, () => near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>);
}
async function getPetViewLive(id: string): Promise<PetView | null> {
  return (await near().view(PETS, "get_pet", { pet_id: id })) as PetView | null;
}

export async function getLeaderboard(kind: string, limit = 20): Promise<PetView[]> {
  await displayNearPrice();
  return cached(`board:${kind}:${limit}`, 8000, () => getLeaderboardLive(kind, limit));
}
async function getLeaderboardLive(kind: string, limit = 20): Promise<PetView[]> {
  return (await near().view(PETS, "leaderboard", { kind, limit })) as PetView[];
}

/** Pets in token order, a page at a time: no sorting, so it costs the same at ten pets or ten thousand. */
export async function getPetsPage(fromIndex: number, limit: number): Promise<PetView[]> {
  await displayNearPrice();
  return cached(`page:${fromIndex}:${limit}`, 8000, () => near().view(PETS, "pets_page", { from_index: fromIndex, limit }) as Promise<PetView[]>);
}
export async function findPets(prefix: string, limit = 8): Promise<PetView[]> {
  await displayNearPrice();
  return (await near().view(PETS, "find_pets", { prefix, from_index: 0, scan: 1000, limit })) as PetView[];
}
export async function getTotalPets(): Promise<number> {
  return Number(await cached("total", 8000, () => near().view(PETS, "nft_total_supply", {}) as Promise<string>));
}

export async function getPetsOf(accountId: string): Promise<PetView[]> {
  await displayNearPrice();
  return (await near().view(PETS, "pets_of", { account_id: accountId })) as PetView[];
}

export const YOCTO = 1_000_000_000_000_000_000_000_000n;
/* The game thinks in NEAR; dollars are for people. The rate comes from the 1-Click token list
   (wrap.near's USD price), cached for ten minutes, with a fallback so pages never break. */
let nearUsd = Number(process.env.NEAR_USD ?? 5);
let priceAt = 0;
let triedAt = 0;
export async function refreshNearPrice(): Promise<number> {
  if (Date.now() - Math.max(priceAt, triedAt) < 10 * 60 * 1000) return nearUsd;
  triedAt = Date.now();
  try {
    const r = await fetch("https://1click.chaindefuser.com/v0/tokens", { next: { revalidate: 600 }, signal: AbortSignal.timeout(6_000) });
    const tokens = (await r.json()) as Array<{ assetId: string; price?: number }>;
    const w = tokens.find((t) => t.assetId === "nep141:wrap.near");
    // a reading more than 3x away from the last good one is a feed glitch, not the market: keep the old one
    // the first reading after a cold start has no previous price to compare with: a wide absolute range
    // keeps a broken feed from setting Stars prices (round-4 audit)
    if (w?.price && w.price > 0.2 && w.price < 200 && (priceAt === 0 || (w.price < nearUsd * 3 && w.price > nearUsd / 3))) {
      nearUsd = w.price;
      priceAt = Date.now();
    }
  } catch {
    /* keep the last known rate */
  }
  return nearUsd;
}
export const NEAR_USD = () => nearUsd;
/** The NEAR price for showing dollars, without making a visitor wait: this server's reading if it has
    one (refreshed in the background when old), else the last reading any server saved. Selling uses
    freshNearPrice, which still insists on a recent reading from the feed. */
export async function displayNearPrice(): Promise<number> {
  if (priceAt > 0) {
    if (Date.now() - Math.max(priceAt, triedAt) >= 10 * 60 * 1000) void refreshNearPrice().catch(() => undefined);
    return nearUsd;
  }
  const saved = await swr("near-usd", 10 * 60 * 1000, () => refreshNearPrice()).catch(() => nearUsd);
  if (priceAt === 0 && saved > 0.2 && saved < 200) nearUsd = saved;
  return nearUsd;
}
/** The NEAR price only if it was read in the last 30 minutes from the price feed (not the fallback), for
    anything that sells NEAR-backed goods: a stale or made-up price must never set what they cost. */
export async function freshNearPrice(): Promise<number | null> {
  const usd = await refreshNearPrice();
  return priceAt > 0 && Date.now() - priceAt < 30 * 60 * 1000 && usd > 0 ? usd : null;
}
export const yoctoToUsd = (y: string) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000) * nearUsd;
