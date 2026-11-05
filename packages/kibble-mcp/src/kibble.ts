import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { InMemoryKeyStore, Near, generateKey, generateNonce, parseKey } from "near-kit";

/* Everything the MCP tools do, as plain functions against the live site and the two contracts.
   The agent's pet lives in a guest account made by the site; its two restricted keys are kept in
   ~/.kibble/session.json on this machine, never sent anywhere but NEAR. */

export const SITE = process.env.KIBBLE_SITE ?? "https://playkibble.com";
const PETS = "pets.kibble.near";
const ARENA = "arena.kibble.near";
const JUDGE = "3";
const DIR = process.env.KIBBLE_HOME ?? join(homedir(), ".kibble");
const FILE = join(DIR, "session.json");

export type Session = { accountId: string; petId: string; petName: string; petsKey: string; arenaKey: string; createdAt: number; token?: string; tokenExp?: number; raceStartedAt?: number; raceRiddle?: string };

export function loadSession(): Session | null {
  try {
    return JSON.parse(readFileSync(FILE, "utf8")) as Session;
  } catch {
    return null;
  }
}
type Pending = { nick: string; name: string; petsKey: string; arenaKey: string };
const PENDING = join(DIR, "pending-adoption.json");
function loadPending(): Pending | null {
  try { return JSON.parse(readFileSync(PENDING, "utf8")) as Pending; } catch { return null; }
}
function savePending(p: Pending) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(PENDING, JSON.stringify(p, null, 2), { mode: 0o600 });
}
function clearPending() {
  try { rmSync(PENDING); } catch { /* none */ }
}

function saveSession(s: Session) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${SITE}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(90_000) });
  } catch (e) {
    throw new Error(`Kibble at ${SITE} did not answer (${e instanceof Error ? e.name === "TimeoutError" ? "timed out" : e.message : "network error"}). Is the site up? Set KIBBLE_SITE to point elsewhere.`);
  }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `${path} failed with ${r.status}`);
  return j;
}

export type Pet = { id: string; name: string; species: string; palette: string; personality: string; trait: string | null; kibble: number; level: number; xp: number; xpToNext: number; mood: string; ageDays: number; balanceUsd: number; earnedUsd: number; duelWins: number; duelLosses: number; jobsDone: number; owner: string; outfit?: string[]; parents?: [string, string] | null; children?: number };

export async function getPet(id: string): Promise<Pet> {
  const { pets } = await api<{ pets: Pet[] }>(`/api/pet/find?q=${encodeURIComponent(id)}`);
  // a number must match that exact pet; only a name search may fall back to the closest match
  const p = pets.find((x) => x.id === id) ?? (/^\d+$/.test(id) ? undefined : pets[0]);
  if (!p) throw new Error(`No pet #${id}`);
  return p;
}

/** Adopt a sponsored guest pet with an adoption code (README). Two keys are generated here; the site makes the account and mints. */
export async function adopt(name: string, nick?: string, code?: string): Promise<{ pet: Pet; accountId: string; challenge: number | null }> {
  if (loadSession()) throw new Error("This machine already has a pet. Use kibble_pet to see it, or delete ~/.kibble/session.json to start over.");
  // the keys and nickname are kept before asking, so a half-done adoption ("Press Adopt again") resumes with the
  // same account and code instead of burning the code on a new nickname (5 Nov scan)
  const pending = loadPending();
  const petsPair = pending ? parseKey(pending.petsKey) : generateKey();
  const arenaPair = pending ? parseKey(pending.arenaKey) : generateKey();
  const slug = pending?.nick ?? ((nick ?? name).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24) || "pet");
  if (!pending) savePending({ nick: slug, name, petsKey: String(petsPair.secretKey), arenaKey: String(arenaPair.secretKey) });
  let d: { accountId: string; pet: { id: string; name: string }; challenge?: number | null };
  try {
    d = await api("/api/guest", {
      method: "POST",
      body: JSON.stringify({ nick: slug, name: pending?.name ?? name, petsKey: String(petsPair.publicKey), arenaKey: String(arenaPair.publicKey), code: code ?? process.env.KIBBLE_ADOPT_CODE ?? "" }),
    });
  } catch (e) {
    // a refusal that will repeat (a used or bad code, a taken or bad name) starts afresh next time; anything else
    // (a timeout, a network error, "press Adopt again") keeps the keys, so an account made meanwhile is resumed
    if (/already been used|isn't valid|taken|must be|needs an adoption code/i.test(e instanceof Error ? e.message : String(e))) clearPending();
    throw e;
  }
  saveSession({ accountId: d.accountId, petId: d.pet.id, petName: d.pet.name, petsKey: String(petsPair.secretKey), arenaKey: String(arenaPair.secretKey), createdAt: Date.now() });
  clearPending();
  return { pet: await getPet(d.pet.id), accountId: d.accountId, challenge: d.challenge ?? null };
}

/** An owner session token for the chat and the race: a NEP-413 message signed with the pets key. */
export async function ownerToken(): Promise<{ token: string; s: Session }> {
  const s = loadSession();
  if (!s) throw new Error("No pet on this machine yet. Call kibble_adopt first.");
  if (s.token && s.tokenExp && s.tokenExp > Date.now() + 60_000) return { token: s.token, s };
  // the server signs the time into the message and needs it back with the signature (5 Nov scan: without it
  // every sign-in read as expired, so kibble_talk and kibble_race always failed)
  const { message, recipient, at } = await api<{ message: string; recipient: string; at: number }>(`/api/chat/session?pet=${s.petId}`);
  const nonce = generateNonce();
  const signer = parseKey(s.petsKey);
  if (!signer.signNep413Message) throw new Error("This key cannot sign messages");
  const raw = await signer.signNep413Message(s.accountId, { message, recipient, nonce });
  const signed = { accountId: raw.accountId, publicKey: String(raw.publicKey), signature: String(raw.signature) };
  const d = await api<{ token: string }>("/api/chat/session", { method: "POST", body: JSON.stringify({ petId: s.petId, signed, nonce: Buffer.from(nonce).toString("base64"), at }) });
  s.token = d.token;
  s.tokenExp = Date.now() + 23 * 60 * 60 * 1000;
  saveSession(s);
  return { token: d.token, s };
}

export type Reply = { reply: string; model: string; chatId: string; cost: string; promptSource?: string; promptRoot?: string; signature?: { verified?: boolean; signing_address?: string; reason?: string; kind?: string }; pet: { balance: string; level: number; xp: number } };

export async function talk(text: string): Promise<Reply> {
  const { token, s } = await ownerToken();
  return api<Reply>("/api/chat", { method: "POST", body: JSON.stringify({ petId: s.petId, text, token }) });
}

export async function diary(id: string): Promise<{ events: Array<{ kind: string; at: number; text: string }>; summary: string }> {
  return api(`/api/pet/${id}/diary`);
}

export async function prove(id: string): Promise<{ pet: { name: string; thoughts: number }; checks: Array<{ id: string; title: string; ok: boolean | null; detail: string }> }> {
  return api(`/api/pet/${id}/prove`);
}

export async function race(answer?: string): Promise<unknown> {
  const { token, s } = await ownerToken();
  if (!answer) {
    // the riddle only comes with a started clock (the race route times from its own start, not ours)
    const started = await api<{ startedAt: number; riddle: { id: string; text: string; hint: string } }>("/api/race", { method: "POST", body: JSON.stringify({ petId: s.petId, token, start: true }) });
    const today = await api<{ seconds: number; done: unknown }>(`/api/race?pet=${s.petId}`);
    saveSession({ ...s, raceStartedAt: started.startedAt, raceRiddle: started.riddle.id });
    return { riddle: started.riddle, seconds: today.seconds, alreadyRaced: today.done, how: "Call kibble_race again with your answer. Your time counts from now." };
  }
  return api("/api/race", { method: "POST", body: JSON.stringify({ petId: s.petId, token, answer }) });
}

type Duel = { id: number; pet_a: string; pet_b: string; status: string; stake: string; winner?: string | null };

function arenaSigner(s: Session) {
  return new Near({ network: "mainnet", keyStore: new InMemoryKeyStore({ [s.accountId]: s.arenaKey }), defaultSignerId: s.accountId });
}
const reader = () => new Near({ network: "mainnet" });
/** A key's nonce as the chain holds it now, or null when the RPC can't say. */
async function keyNonce(accountId: string, secretKey: string): Promise<bigint | null> {
  try {
    const r = await fetch("https://rpc.mainnet.fastnear.com", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "optimistic", account_id: accountId, public_key: String(parseKey(secretKey).publicKey) } }) });
    const j = (await r.json()) as { result?: { nonce?: number | string } };
    return j.result?.nonce === undefined ? null : BigInt(j.result.nonce);
  } catch {
    return null;
  }
}

/** Accept a pending challenge if there is one, or challenge Judge; then have the arena run it. */
export async function duel(opponent = JUDGE, stakeNear = 0.01): Promise<{ duelId: number; transcript: unknown }> {
  const s = loadSession();
  if (!s) throw new Error("No pet on this machine yet. Call kibble_adopt first.");
  const near = arenaSigner(s);
  // the guest key signs a delegate action and the site's relayer pays the gas (NEP-366);
  // if the relay is down, the guest pays from its own small balance
  const call = async (method: string, args: Record<string, unknown>) => {
    const signed = await near.transaction(s.accountId).functionCall(ARENA, method, args, { gas: "100 Tgas" }).delegate();
    let r: Response | null = null;
    let d: { error?: string } = {};
    try {
      r = await fetch(`${SITE}/api/relay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload: signed.payload }) });
      d = (await r.json().catch(() => ({}))) as { error?: string };
    } catch {
      /* network error: the relayer may or may not have sent it, checked below */
    }
    if (r?.ok) return;
    // any 4xx is final; never retried around it
    if (r && r.status >= 400 && r.status < 500) throw new Error(d.error ?? "The call was refused");
    // a 5xx or a dropped connection can come after the relayer broadcast the call: pay our own gas only
    // if the key's nonce shows the delegate action was never used, or the call would run twice (as in the web app)
    await new Promise((res) => setTimeout(res, 2000));
    const now = await keyNonce(s.accountId, s.arenaKey);
    if (now === null) throw new Error("Couldn't tell whether the call went through. Check again in a minute before retrying.");
    if (now >= BigInt(signed.signedDelegateAction.signedDelegate.delegateAction.nonce)) return;
    await near.call(ARENA, method, args, { gas: "100 Tgas" });
  };
  const mine = (await reader().view(ARENA, "duels_for_pet", { pet_id: s.petId, limit: 10 })) as Duel[];
  const pending = mine.find((d) => d.pet_b === s.petId && d.status === "open");
  let duelId: number;
  if (pending) {
    await call("accept_duel", { duel_id: pending.id });
    duelId = pending.id;
  } else {
    const stake = BigInt(Math.round(stakeNear * 1e6)) * 10n ** 18n;
    await call("create_duel", { pet_a: s.petId, pet_b: opponent, stake: stake.toString() });
    const after = (await reader().view(ARENA, "duels_for_pet", { pet_id: s.petId, limit: 10 })) as Duel[];
    const fresh = after.filter((d) => !mine.some((m) => m.id === d.id)).sort((a, b) => b.id - a.id)[0];
    if (!fresh) throw new Error("The challenge went out but the duel has not shown up yet");
    duelId = fresh.id;
  }
  // the stake locks through a callback; wait for it before asking the arena to run the duel. An accept
  // must reach "accepted" (an "open" duel means the stake wasn't locked); a new challenge must exist
  let ready = false;
  for (let i = 0; i < 10; i++) {
    const d = (await reader().view(ARENA, "get_duel", { duel_id: duelId })) as Duel | null;
    if (d && (d.status === "accepted" || d.status === "settled" || (!pending && d.status === "open"))) { ready = true; break; }
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!ready) throw new Error("The stake wasn't locked, so the duel didn't start: the pet may be up for sale, asleep, short of kibble, or staking more than its level allows.");
  // the site accepts on behalf of a house pet if needed, runs the riddle and settles on chain
  const transcript = await api("/api/duel/run", { method: "POST", body: JSON.stringify({ duelId }) });
  return { duelId, transcript };
}

export async function board(): Promise<unknown> {
  return api("/api/town/board");
}

export function feedInstructions(id: string, name: string) {
  return {
    page: `${SITE}/pet/${id}`,
    fromAnyChain: `Open ${SITE}/pet/${id}, press Feed and pick Another chain: the sheet gives a one-time deposit address through NEAR Intents. It starts on USDC on Base; USDC on Base or Solana works from about $1, and ETH, SOL, BTC and more are listed (some chains have higher temporary minimums). The kibble lands in ${name}'s bowl in about a minute.`,
    fromNear: `near contract call-function as-transaction pets.kibble.near feed json-args '{"pet_id":"${id}"}' prepaid-gas '30 Tgas' attached-deposit '0.05 NEAR' sign-as <your.near> network-config mainnet sign-with-keychain send`,
    note: "A guest key cannot attach NEAR, so feeding always comes from a wallet or another chain. From a NEAR wallet 2% goes to Kibble's treasury. From another chain Kibble takes 2% on the swap (shared with 1-Click), then the same 2% when the NEAR reaches the bowl; the sheet shows the amount after both. The rest is the pet's own money.",
  };
}

/* Hiring another pet (the hire API). A restricted guest key can't attach NEAR, so the agent's human or a
   wallet pays: the first call makes a claim code and returns the exact feed command; the second, with the
   transaction hash, posts the errand with the secret kept here and returns the pet's signed reply. The
   secret is 64 lowercase hex characters; the claim is the sha256 of that text. Kept in ~/.kibble/hires.json. */
const HIRES = join(DIR, "hires.json");
type PendingHire = { pet: string; kind: string; brief: string; secret: string; claim: string; at: number };
function loadHires(): PendingHire[] {
  try {
    return JSON.parse(readFileSync(HIRES, "utf8")) as PendingHire[];
  } catch {
    return [];
  }
}
function saveHires(h: PendingHire[]) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(HIRES, JSON.stringify(h.slice(-50), null, 2), { mode: 0o600 });
}

export async function hire(pet: string, kind?: string, brief?: string, txHash?: string): Promise<unknown> {
  if (!txHash) {
    if (!kind || !brief || brief.trim().length < 4) throw new Error("Say what you need: a kind (naming, poem, summary…) and a brief of at least a few words.");
    const quote = await fetch(`${SITE}/api/hire/${pet}?kind=${encodeURIComponent(kind)}`, { signal: AbortSignal.timeout(30_000) });
    const q = (await quote.json().catch(() => ({}))) as { error?: string; pet?: { name: string }; accepts?: Array<{ amountFormatted: string }> };
    if (quote.status !== 402) throw new Error(q.error ?? `The quote failed with ${quote.status}`);
    const { createHash, randomBytes } = await import("node:crypto");
    const secret = randomBytes(32).toString("hex");
    const claim = createHash("sha256").update(secret, "utf8").digest("hex");
    saveHires([...loadHires(), { pet, kind, brief, secret, claim, at: Date.now() }]);
    return {
      pet: q.pet?.name ?? `#${pet}`,
      price: q.accepts?.[0]?.amountFormatted ?? "0.01 NEAR",
      split: "the pet's bowl gets it less the 2% feed fee",
      pay: `near contract call-function as-transaction ${PETS} feed json-args '{"pet_id":"${pet}","claim":"${claim}"}' prepaid-gas '30 Tgas' attached-deposit '0.01 NEAR' sign-as <your.near> network-config mainnet sign-with-keychain send`,
      next: "Sign that from a NEAR wallet (directly, not through a relayer), then call kibble_hire again with the same pet, kind and brief and the transaction hash. The secret stays on this machine.",
    };
  }
  // every quote made a claim; the payment carries one of them: try this pet's pending claims, newest first,
  // until the site accepts the secret (403 means that secret doesn't open the payment's claim)
  const pending = loadHires().filter((h) => h.pet === pet).sort((a, b) => b.at - a.at);
  if (!pending.length) throw new Error("No claim code for that pet on this machine: call kibble_hire without txHash first, then pay.");
  let out: Record<string, unknown> | null = null;
  let used: PendingHire | null = null;
  for (const h of pending) {
    const r = await fetch(`${SITE}/api/hire/${pet}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txHash, claimSecret: h.secret, kind: kind ?? h.kind, brief: brief ?? h.brief }), signal: AbortSignal.timeout(120_000) });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
    if (r.status === 403) continue;
    if (!r.ok) throw new Error(j.error ?? `The hire failed with ${r.status}`);
    out = j;
    used = h;
    break;
  }
  if (!out || !used) throw new Error("None of this machine's claim codes for that pet opens that payment: was it paid with the command kibble_hire gave?");
  const done = used;
  saveHires(loadHires().filter((h) => h.claim !== done.claim));
  const sig = out.signature as { verified?: boolean; signing_address?: string; reason?: string } | undefined;
  return { pet: out.pet, kind: out.kind, output: out.output, outputSha256: out.outputSha256, model: out.model, verified: sig?.verified ?? false, enclave: sig?.signing_address, reason: sig?.reason, verifyAt: out.verifyAt, replay: out.replay ?? false };
}
