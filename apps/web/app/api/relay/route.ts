import { NextResponse } from "next/server";
import { DELEGATE_ACTION_PREFIX, decodeSignedDelegateAction } from "near-kit";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58 } from "@scure/base";
import { ARENA, PETS, cached, near } from "@/lib/near";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { RELAYER, relayerSigner } from "@/lib/relayer";
import { deleteDoc, getDoc, insertDoc, putDoc } from "@/lib/db";

export const runtime = "nodejs";

/* Meta transactions (NEP-366). A guest signs a delegate action with its own restricted key and
   sends it here; relayer.kibble.near wraps it in a transaction and pays the gas. The relayer
   only forwards: it checks the sender is a guest, the receiver is one of the two Kibble
   contracts, the single action is a function call on the guest's own allow-list with no
   deposit and modest gas, and, before it spends a yocto of gas or counts a rate limit, that the
   signature really comes from a function-call key the sender holds for that receiver. The
   guest's key permissions are enforced by the protocol as well. */

const MAX_GAS = 100_000_000_000_000n;
const ALLOWED: Record<string, Set<string>> = {
  // buy_look and equip_look (28 Oct): a guest shops from its pet's bowl with its own key, never through the
  // server's (only on the pets keys of guests made since; older keys are refused on chain)
  // "retire" is refused for guest owners by the contract: the relayer doesn't pay gas for a call that always fails
  // errands (2 Nov, pets v18): a guest's own savings, gifts and standing orders, signed with its key (0 deposit for guests)
  [PETS]: new Set(["link_owner", "set_outfit", "set_stud_fee", "buy_look", "equip_look", "save", "unsave", "gift_from_bowl", "set_orders", "clear_orders"]),
  // decline_duel and cancel_accepted: a guest can turn a challenge down, and end a duel stuck accepted
  // for a day (both are on the arena keys of guests made since 26 Oct; older keys are refused on chain)
  [ARENA]: new Set(["create_duel", "accept_duel", "cancel_duel", "apply", "decline_duel", "cancel_accepted", "run_feed", "set_auto_accept"]),
};
const GUEST_SUFFIXES = [".guests.kibble.near", ".players.kibble.near"];
const RPC = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";

/** The contract's own words out of a panic: "Smart contract panicked: panicked at src/lib.rs:1:1:\nNo such duel". */
function panicMessage(text: string): string | null {
  const m = text.match(/Smart contract panicked: (?:panicked at [^\s:]+:\d+:\d+:\\?n?)?([^"\\]+)/);
  return m ? m[1].trim() : null;
}

type Call = { methodName?: string; args?: unknown; gas?: bigint | string | number; deposit?: bigint | string | number };
type KeyBytes = { ed25519Key?: { data: number[] | Uint8Array } };
type SigBytes = { ed25519Signature?: { data: number[] | Uint8Array } };
type Permission = "FullAccess" | { FunctionCall: { receiver_id: string; method_names: string[] } };

/** The access key as the chain holds it (permission and nonce), or null when the sender does not have that key. */
async function accessKey(accountId: string, publicKey: string): Promise<{ permission: Permission; nonce: bigint } | null> {
  const r = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "final", account_id: accountId, public_key: publicKey } }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { result?: { permission?: Permission; nonce?: number | string }; error?: unknown };
  return j.result?.permission ? { permission: j.result.permission, nonce: BigInt(j.result.nonce ?? 0) } : null;
}

/** The chain's current block height (cached a few seconds), or null when the RPC can't say. */
let heightAt = 0;
let heightVal: bigint | null = null;
async function currentHeight(): Promise<bigint | null> {
  if (Date.now() - heightAt < 5_000 && heightVal !== null) return heightVal;
  try {
    const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "block", params: { finality: "final" } }), signal: AbortSignal.timeout(5_000) });
    const j = (await r.json()) as { result?: { header?: { height?: number } } };
    if (j.result?.header?.height) { heightVal = BigInt(j.result.header.height); heightAt = Date.now(); }
  } catch {
    /* unknown: the chain will refuse an expired one anyway */
  }
  return heightVal;
}

/** A key's nonce on chain, or null when it can't be read. */
async function chainNonce(account: string, publicKey: string): Promise<bigint | null> {
  try {
    const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "final", account_id: account, public_key: publicKey } }), signal: AbortSignal.timeout(5_000) });
    const j = (await r.json()) as { result?: { nonce?: number | string } };
    return j.result?.nonce === undefined ? null : BigInt(String(j.result.nonce));
  } catch {
    return null;
  }
}

/** The relayer's balance (NEAR) under which guests' calls are refused. */
const RELAY_FLOOR_NEAR = 0.3;

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { payload?: string };
  if (typeof body.payload !== "string" || body.payload.length > 8_000) return NextResponse.json({ error: "Send the signed delegate action as payload" }, { status: 400 });
  let signed;
  try {
    signed = decodeSignedDelegateAction(body.payload);
  } catch {
    return NextResponse.json({ error: "That is not a signed delegate action" }, { status: 400 });
  }
  const delegate = signed.signedDelegate.delegateAction;
  const d = delegate as unknown as { senderId: string; receiverId: string; actions: Array<Record<string, Call>>; publicKey: KeyBytes; nonce?: bigint | number | string; maxBlockHeight?: bigint | number | string };
  if (typeof d.senderId !== "string" || !GUEST_SUFFIXES.some((s) => d.senderId.endsWith(s))) return NextResponse.json({ error: "The relayer pays gas for guest accounts only" }, { status: 403 });
  if (typeof d.receiverId !== "string" || !Object.hasOwn(ALLOWED, d.receiverId)) return NextResponse.json({ error: "The relayer only forwards calls to the Kibble contracts" }, { status: 403 });
  const allowed = ALLOWED[d.receiverId];
  if (!Array.isArray(d.actions) || d.actions.length !== 1) return NextResponse.json({ error: "One action at a time" }, { status: 400 });
  const [kind, call] = Object.entries(d.actions[0])[0] ?? [];
  if (kind !== "functionCall" || !call?.methodName || !allowed.has(call.methodName)) return NextResponse.json({ error: `That call is not one a guest may relay` }, { status: 403 });
  if (BigInt(call.deposit ?? 0) !== 0n) return NextResponse.json({ error: "Relayed calls carry no deposit" }, { status: 403 });
  if (BigInt(call.gas ?? 0) > MAX_GAS) return NextResponse.json({ error: "Too much gas" }, { status: 403 });

  // the signature must come from the sender's own key, and that key must be a function-call key
  // for this receiver: a forged payload costs the relayer nothing and counts against nobody
  const pub = d.publicKey?.ed25519Key?.data;
  const sig = (signed.signedDelegate.signature as unknown as SigBytes).ed25519Signature?.data;
  if (!pub || !sig) return NextResponse.json({ error: "Guests sign with ed25519 keys" }, { status: 403 });
  const pubBytes = Uint8Array.from(pub);
  // the payload is borsh(delegate action) followed by the 65-byte signature; what the key signed
  // is sha256 of the NEP-461 prefix and the delegate action bytes
  let valid = false;
  try {
    const raw = Buffer.from(body.payload, "base64");
    if (raw.length > 65) {
      const action = raw.subarray(0, raw.length - 65);
      const prefixed = new Uint8Array(4 + action.length);
      new DataView(prefixed.buffer).setUint32(0, DELEGATE_ACTION_PREFIX, true);
      prefixed.set(action, 4);
      valid = ed25519.verify(Uint8Array.from(sig), sha256(prefixed), pubBytes);
    }
  } catch {
    valid = false;
  }
  if (!valid) return NextResponse.json({ error: "That delegate action is not signed by the sender's key" }, { status: 403 });
  const publicKey = `ed25519:${base58.encode(pubBytes)}`;
  // a coarse per-IP cap before the access-key RPC: a payload self-signed with a made-up key costs nothing to make
  try {
    await rateLimit("relay-pre", callerIp(req), 300, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const key = await accessKey(d.senderId, publicKey).catch(() => null);
  if (!key) return NextResponse.json({ error: "The sender does not hold that key" }, { status: 403 });
  const permission = key.permission;
  // an expired delegate action would fail on chain after the relayer paid the gas: refuse it here
  const height = await currentHeight();
  if (height !== null && BigInt(d.maxBlockHeight ?? 0) < height) return NextResponse.json({ error: "That signed call has expired. Try again." }, { status: 409 });
  // a used or stale nonce would fail on chain after the relayer paid the gas: refuse it here
  if (BigInt(d.nonce ?? 0) <= key.nonce) return NextResponse.json({ error: "That signed call was already used. Try again." }, { status: 409 });
  if (permission === "FullAccess") return NextResponse.json({ error: "The relayer pays for restricted keys only" }, { status: 403 });
  const fc = permission.FunctionCall;
  if (fc.receiver_id !== d.receiverId || (fc.method_names.length > 0 && !fc.method_names.includes(call.methodName))) {
    return NextResponse.json({ error: "That key cannot make this call" }, { status: 403 });
  }

  // each signed payload is relayed once, even if two requests race past the nonce check
  // keyed on what the chain treats as one call (sender, key, nonce), not on the payload text, so two encodings can't both pass;
  // claimed before the limits below, so concurrent copies of one call are counted once and can't burn the site's daily budget
  // the relayer also pays the site's own jobs (savings ticks, duel expiry, pruning): guests' calls stop at a floor
  // so those keep running (7 Nov scan: 1.07 NEAR left). Checked before the call is claimed, so a refused one can be
  // sent again later
  const spendable = await cached("relayer:balance", 60_000, async () => Number(await near().getBalance(RELAYER))).catch(() => null);
  if (spendable !== null && spendable < RELAY_FLOOR_NEAR) return NextResponse.json({ error: "Kibble's relayer is low on gas right now. Try again later, or link a wallet to sign it yourself." }, { status: 503 });
  const once = Buffer.from(sha256(new TextEncoder().encode(`${d.senderId}|${publicKey}|${String(d.nonce ?? 0)}`))).toString("hex");
  if (!(await insertDoc(`misc-relay-${once}`, "misc", { by: d.senderId, at: Date.now() }))) {
    // a claim left by a call that never reached the chain (8 Nov scan) mustn't lock this key for good: wallets sign the
    // chain's nonce + 1, so the next call repeats this nonce. Older than five minutes with the chain's nonce still
    // below it, it was never sent, and may be sent now
    const prior = await getDoc<{ at?: number }>(`misc-relay-${once}`).catch(() => null);
    const onChain = prior && Date.now() - (prior.at ?? 0) > 5 * 60_000 ? await chainNonce(d.senderId, publicKey) : null;
    if (onChain === null || onChain >= BigInt(String(d.nonce ?? 0))) return NextResponse.json({ error: "That signed call was already sent" }, { status: 409 });
    await putDoc(`misc-relay-${once}`, "misc", { by: d.senderId, at: Date.now() });
  }
  try {
    await rateLimit("relay", d.senderId, 60, 60 * 60 * 1000, "That is a lot of relayed calls for one hour.");
    await rateLimit("relay-ip", callerIp(req), 120, 60 * 60 * 1000);
    // and a day's budget per guest and per network, so nobody can drain the relayer's gas with many guests
    await rateLimit("relay-day", d.senderId, 200, 24 * 60 * 60 * 1000, "That is this guest's relayed calls for today. Try again tomorrow, or link a wallet.");
    await rateLimit("relay-ip-day", callerIp(req), 600, 24 * 60 * 60 * 1000);
    // and one budget for the whole site, so many guests together can't drain the relayer either
    await rateLimit("relay-all", "site", 3000, 24 * 60 * 60 * 1000, "The relayer has done a lot today; try again later.");
  } catch (e) {
    // refused here, the call never went: its claim goes too, or this key could never relay again (8 Nov scan)
    await deleteDoc(`misc-relay-${once}`).catch(() => undefined);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const outcome = await relayerSigner().transaction(RELAYER).signedDelegateAction(signed).send();
    const status = (outcome as { status?: Record<string, unknown> }).status ?? {};
    const failure = "Failure" in status ? JSON.stringify(status.Failure).slice(0, 300) : null;
    const receipts = (outcome as { receipts_outcome?: Array<{ outcome?: { status?: Record<string, unknown> } }> }).receipts_outcome ?? [];
    const receiptFailure = receipts.map((r) => r.outcome?.status).find((s) => s && "Failure" in s);
    if (failure || receiptFailure) {
      const text = JSON.stringify(failure ?? receiptFailure);
      console.error("relay: call failed", text.slice(0, 500));
      return NextResponse.json({ error: panicMessage(text) ?? "The relayed call failed" }, { status: 409 });
    }
    return NextResponse.json({ hash: (outcome as { transaction?: { hash?: string } }).transaction?.hash ?? null, relayer: RELAYER, status: "ok" });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The relayer could not send that";
    console.error("relay", message.slice(0, 500));
    // near-kit throws when the call ran and the contract refused it (the delegate's nonce is used all the same):
    // that is a final no, so a 409 with the contract's words; a 5xx would make the client read the used nonce as success
    const refused = (e instanceof Error && e.name === "FunctionCallError") || /Smart contract panicked/.test(message);
    const panic = (e as { panic?: unknown }).panic;
    if (refused) return NextResponse.json({ error: panicMessage(message) ?? (typeof panic === "string" ? panic : null) ?? "The contract refused that call" }, { status: 409 });
    return NextResponse.json({ error: panicMessage(message) ?? "The relayer could not send that call" }, { status: 502 });
  }
}
