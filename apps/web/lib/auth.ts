import { NO_CLAIM, claimMatches } from "./claim-code";
import "server-only";
import { createHash, createHmac } from "node:crypto";
import { safeEqual } from "./safe-equal";
import { nep413Ok, normalSigned } from "./nep413";
import { PETS, getPetView, near } from "./near";
import { visitorMessageNear } from "./pets";
import { bumpDoc, getDoc, insertDoc, putDoc } from "./db";

/* Who may talk to a pet. Owners prove it once by signing a NEP-413 message with the key of
   the account that owns the pet (a guest's restricted key or a wallet's key) and get a
   24-hour session. Strangers buy messages: a `feed` transaction of at least 0.001 NEAR per
   message, verified on chain, becomes a session with that many messages. */

export const CHAT_RECIPIENT = "playkibble.com";
/** The price of one paid message to a pet at `level`, in yocto (lib/pets.ts VISITOR_TIERS). */
export const paidMessageYocto = (level: number) => BigInt(Math.round(visitorMessageNear(level) * 1e6)) * 10n ** 18n;
const MAX_PAID = 50;
const OWNER_TTL = 24 * 60 * 60 * 1000;

/* kind "account" (29 Oct, Isaac: "once a person signs on the website, no need to sign again unless they
   disconnect"): one wallet-wide sign-in for every pet the account owns, petId "*". It proves who the
   account is; whether it owns a pet is still read from the chain on every owner action (requireOwner). */
export type Session = { v: 1; petId: string; accountId: string; kind: "owner" | "paid" | "account"; sid?: string; exp: number };
const ACCOUNT_TTL = 30 * 24 * 60 * 60 * 1000;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return createHash("sha256").update(s).digest();
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function issueToken(s: Omit<Session, "v">): string {
  const body = b64(JSON.stringify({ v: 1, ...s }));
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readToken(token: string | undefined): Session | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const want = createHmac("sha256", secret()).update(body).digest("base64url");
  if (!safeEqual(sig, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
    return s.v === 1 && s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}

/** What an owner signs to sign in. It carries the time it was asked for, and a signature is only taken
    within ten minutes of that, so a signature phished or found later opens nothing. */
export const chatMessage = (petId: string, at: number) => `Talk to pet #${petId} on Kibble (sign-in ${at})`;
const SIGN_IN_WINDOW_MS = 10 * 60 * 1000;

/** Accounts Kibble makes for guests and Telegram players: their only key is a function-call key on the pets contract. */
const GUEST_SUFFIXES = [".guests.kibble.near", ".players.kibble.near"];

/** The account proven by a signed NEP-413 message: a full-access key, or, for a guest account only, its
    key on the pets contract. Throws when the signature isn't that account's. */
export async function verifySigned(signed: { accountId: string; publicKey: string; signature: string }, message: string, nonce: Buffer) {
  signed = normalSigned(signed); // a key reported without "ed25519:" (lib/nep413.ts)
  // a slow approval (a phone wallet, a Ledger) has the whole sign-in window, not near-kit's default 5 minutes
  const ok = await nep413Ok(signed, { message, recipient: CHAT_RECIPIENT, nonce }, { near: near(), maxAge: SIGN_IN_WINDOW_MS });
  if (!ok) {
    // near-kit's chain check may only accept full-access keys; a guest's restricted key is still proof of the account
    const key = await near().getAccessKey(signed.accountId, signed.publicKey).catch(() => null);
    // only a key that can act on the pets contract proves the owner: a login key some other site holds
    // for its own contract must not open a session that spends this pet's bowl. And only for guest accounts:
    // a wallet's "connect" key for pets.kibble.near may sit with any site that asked for it (a phishing page
    // can ask with our contract id), so a wallet account signs with a full-access key. Method lists can't
    // tell the two apart: legacy guest keys have empty ones (all methods).
    const guest = GUEST_SUFFIXES.some((s) => signed.accountId.endsWith(s));
    const perm = (key as { permission?: unknown } | null)?.permission as
      | "FullAccess"
      | { FunctionCall?: { receiver_id?: string }; functionCall?: { receiverId?: string } }
      | undefined;
    const forPets = perm === "FullAccess" || (guest && typeof perm === "object" && perm !== null && (perm.FunctionCall?.receiver_id === PETS || perm.functionCall?.receiverId === PETS));
    const sigOk = key && forPets ? await nep413Ok(signed, { message, recipient: CHAT_RECIPIENT, nonce }, { maxAge: SIGN_IN_WINDOW_MS }) : false;
    if (!sigOk) throw new Error("That signature did not match the account. Try signing in again.");
  }
  return signed;
}

/** What a wallet signs once to sign in to Kibble (every pet it owns), with the time it was asked for. */
export const accountMessage = (accountId: string, at: number) => `Sign in to Kibble as ${accountId} (sign-in ${at})`;

/** A wallet's signed sign-in → a session for every pet the account owns, for 30 days on that device. */
export async function accountSession(accountId: string, signed: { accountId: string; publicKey: string; signature: string }, nonceB64: string, at: number): Promise<string> {
  const nonce = Buffer.from(nonceB64, "base64");
  if (nonce.length !== 32) throw new Error("Bad nonce");
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > SIGN_IN_WINDOW_MS) throw new Error("That sign-in has expired. Sign in again.");
  if (signed.accountId !== accountId) throw new Error("The wallet signed as a different account");
  signed = await verifySigned(signed, accountMessage(accountId, at), nonce);
  if (!(await insertDoc(`misc-nep413-${nonce.toString("hex")}`, "misc", { petId: "*", accountId, at: Date.now() }))) {
    throw new Error("That sign-in was already used. Sign in again.");
  }
  return issueToken({ petId: "*", accountId, kind: "account", exp: Date.now() + ACCOUNT_TTL });
}

/** An owner's signed NEP-413 message → a 24h session, if the signing account owns the pet. */
export async function ownerSession(petId: string, signed: { accountId: string; publicKey: string; signature: string }, nonceB64: string, at: number): Promise<string> {
  const nonce = Buffer.from(nonceB64, "base64");
  if (nonce.length !== 32) throw new Error("Bad nonce");
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > SIGN_IN_WINDOW_MS) throw new Error("That sign-in has expired. Sign in again.");
  const message = chatMessage(petId, at);
  signed = await verifySigned(signed, message, nonce);
  const owns = (await near().view(PETS, "is_owner", { pet_id: petId, account_id: signed.accountId })) as boolean;
  if (!owns) throw new Error(`${signed.accountId} does not own this pet`);
  notOwner.delete(`${petId}:${signed.accountId}`); // a buyer who was told "no" a moment ago owns it now
  // each signed sign-in works once: a captured signature cannot be replayed for fresh sessions
  if (!(await insertDoc(`misc-nep413-${nonce.toString("hex")}`, "misc", { petId, accountId: signed.accountId, at: Date.now() }))) {
    throw new Error("That sign-in was already used. Sign in again.");
  }
  return issueToken({ petId, accountId: signed.accountId, kind: "owner", exp: Date.now() + OWNER_TTL });
}

type RpcTx = { transaction: { signer_id: string; receiver_id: string; actions: Array<{ FunctionCall?: { method_name: string; args: string; deposit: string } }> }; status: Record<string, unknown> };

/** A stranger's `feed` transaction → a session with one message per visitor price (by the pet's level), once. */
export async function paidSession(petId: string, txHash: string, claimSecret?: string): Promise<{ token: string; messages: number; replay?: boolean }> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(txHash)) throw new Error("Bad transaction hash");
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: PETS, wait_until: "FINAL" } }), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json()) as { result?: RpcTx; error?: unknown };
  const tx = j.result;
  if (!tx) throw new Error("That transaction is not final yet. Wait a few seconds and try again.");
  if (tx.transaction.receiver_id !== PETS) throw new Error("That transaction did not feed a pet");
  if (!("SuccessValue" in tx.status)) throw new Error("That transaction did not succeed");
  const call = tx.transaction.actions.find((a) => a.FunctionCall?.method_name === "feed")?.FunctionCall;
  if (!call) throw new Error("That transaction did not feed a pet");
  const args = JSON.parse(Buffer.from(call.args, "base64").toString()) as { pet_id?: string; claim?: string };
  if (args.pet_id !== petId) throw new Error("That payment fed a different pet");
  if (!(await claimMatches(args, claimSecret))) throw new Error(NO_CLAIM);
  // the same payer asking again (an answer that never reached the browser) gets the same session back, never a
  // "used" refusal that leaves them paid and without a chat (5 Nov scan); any other use of the payment is refused
  if (await feedTxUsed(txHash)) {
    const prior = await getDoc<{ use?: string; petId?: string; messages?: number; paid?: string }>(`feed-tx-${txHash}`).catch(() => null);
    const sid0 = txHash.slice(0, 16);
    let left = prior?.use === "talk" && prior.petId === petId ? await getDoc<{ remaining?: number }>(`talk-${sid0}`).catch(() => null) : null;
    // claimed, but the run died before the session was written: write it now from the claim, once (5 Nov scan)
    if (!left && prior?.use === "talk" && prior.petId === petId && typeof prior.messages === "number" && prior.messages >= 1) {
      await insertDoc(`talk-${sid0}`, "talk", { remaining: prior.messages, paid: prior.paid ?? visitorMessageNear(1) }).catch(() => false);
      left = await getDoc<{ remaining?: number }>(`talk-${sid0}`).catch(() => null);
    }
    if (!left) throw new Error("That payment was already used");
    // a replay never re-prices: the session keeps what it has left (5 Nov scan: re-pricing on every replay refilled it)
    return { token: issueToken({ petId, accountId: tx.transaction.signer_id, kind: "paid", sid: sid0, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }), messages: left.remaining ?? 0, replay: true };
  }
  const view = await getPetView(petId);
  const price = paidMessageYocto(view?.level ?? 1);
  const messages = Math.min(MAX_PAID, Number(BigInt(call.deposit) / price));
  if (messages < 1) throw new Error(`Feed at least ${visitorMessageNear(view?.level ?? 1)} NEAR per message`);
  const sid = txHash.slice(0, 16);
  if (!(await markFeedTx(txHash, "talk", { petId, by: tx.transaction.signer_id, messages, paid: visitorMessageNear(view?.level ?? 1) }))) throw new Error("That payment was already used");
  // the price paid per message is kept, so a pet that grows a bigger brain later is never out of pocket
  await putDoc(`talk-${sid}`, "talk", { remaining: messages, paid: visitorMessageNear(view?.level ?? 1) });
  return { token: issueToken({ petId, accountId: tx.transaction.signer_id, kind: "paid", sid, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }), messages };
}

/** One feed transaction buys one thing: paid messages, or a hire, or a wish. All three routes share this record. */
export async function feedTxUsed(txHash: string): Promise<boolean> {
  const [shared, talk, hire, wish] = await Promise.all([getDoc(`feed-tx-${txHash}`), getDoc(`talk-tx-${txHash}`), getDoc(`hire-${txHash}`), getDoc(`wish-tx-${txHash}`)]);
  return Boolean(shared || talk || hire || wish);
}
/** Claims the transaction; false when another request claimed it first. Call it before any work the payment buys. */
export async function markFeedTx(txHash: string, use: "talk" | "hire" | "wish", data: Record<string, unknown>): Promise<boolean> {
  return insertDoc(`feed-tx-${txHash}`, "misc", { use, ...data, at: Date.now() });
}

/* A "no" from is_owner is remembered for a minute per instance, so a signed-in account knocking on pets it
   doesn't own costs one view a minute. A "yes" is never remembered: a seller loses the pet the moment it sells. */
const NOT_OWNER_TTL = 60_000;
const notOwner = new Map<string, number>();

/** Owner sessions are bearer tokens for a day; ownership can change in that day (sale, link, shelter), so every owner route re-checks the chain. */
export async function requireOwner(token: string | undefined, petId: string): Promise<Session> {
  const s = readToken(token);
  if (!s || !((s.kind === "owner" && s.petId === petId) || s.kind === "account")) throw new Error("Only the pet's owner can do that");
  const key = `${petId}:${s.accountId}`;
  const no = notOwner.get(key);
  if (no !== undefined && Date.now() - no < NOT_OWNER_TTL) throw new Error(`${s.accountId} no longer owns this pet. Sign in again.`);
  // a failed view refuses this once but isn't remembered as a "no"
  const owns = await (near().view(PETS, "is_owner", { pet_id: petId, account_id: s.accountId }) as Promise<boolean>).catch(() => null);
  if (owns === true) return s;
  if (owns !== null) {
    notOwner.set(key, Date.now());
    if (notOwner.size > 500) notOwner.delete(notOwner.keys().next().value as string);
  }
  throw new Error(`${s.accountId} no longer owns this pet. Sign in again.`);
}

/** Check a session for one message; paid sessions are decremented. Returns messages left (-1 = unlimited). */
export async function spendMessage(petId: string, token: string | undefined): Promise<{ session: Session; left: number; cost?: number }> {
  const s = readToken(token);
  if (!s || (s.petId !== petId && s.kind !== "account")) throw new Error("You need permission to talk to this pet. Owners sign in; visitors can pay the pet to talk.");
  void petId;
  // sixty messages an hour per account, whoever is paying
  const hour = Math.floor(Date.now() / 3_600_000);
  const rateKey = `misc-rate-${s.accountId}-${hour}`;
  if ((await bumpDoc(rateKey, "misc", "n", 1, { max: 60 })) === null) throw new Error("That is a lot of talking for one hour. Give the pet a rest and come back later.");
  if (s.kind === "owner" || s.kind === "account") {
    await requireOwner(token, petId);
    return { session: s, left: -1 };
  }
  // a message costs as many credits as the pet's price now needs: a pet that grew a bigger brain since
  // the visitor paid costs more per thought, and the pet must never pay the difference (audit 27 Oct)
  const cost = await creditsPerMessage(s.sid!, petId);
  // one atomic decrement: parallel messages cannot all spend the same last credit
  const left = await bumpDoc(`talk-${s.sid}`, "talk", "remaining", -cost, { min: 0 });
  if (left === null) throw new Error(cost > 1 ? `This pet has grown a bigger brain since you paid: a message now takes ${cost} of your credits, and you don't have enough left. Feed it again to keep talking.` : "Your paid messages are used up. Feed the pet again to keep talking.");
  return { session: s, left, cost };
}

/** Credits one message takes now: 1 at the price the visitor paid, more if the pet's price has risen. */
async function creditsPerMessage(sid: string, petId: string): Promise<number> {
  const rec = await getDoc<{ paid?: number }>(`talk-${sid}`).catch(() => null);
  if (!rec?.paid) return 1;
  const view = await getPetView(petId).catch(() => null);
  const now = visitorMessageNear(view?.level ?? 1);
  return Math.max(1, Math.ceil(now / rec.paid - 1e-9));
}

/** Give back a paid message whose thought failed (the pet never answered, so nothing was charged on
    chain for it). Owners spend nothing, so there is nothing to give back. */
export async function refundMessage(session: Session, cost = 1): Promise<void> {
  if (session.kind !== "paid" || !session.sid) return;
  await bumpDoc(`talk-${session.sid}`, "talk", "remaining", cost, { max: MAX_PAID }).catch(() => null);
}
