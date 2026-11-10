import "server-only";
import { InMemoryKeyStore, Near, parseKey } from "near-kit";
import { BRAIN, PETS, getPetView, YOCTO } from "./near";
import { WRITE_RPC, signerNetwork } from "./rpc-net";
import { completeRaw, modelFor } from "./brain";
import { fetchSignature, verifyReply } from "./verify";
import { nearAiVerifyUrl } from "./near-ai-verify";
import { bumpDoc, getDoc, putDoc } from "./db";
import { ROB_MAX_CHARS, ROB_PET, nearToYocto, parseDecision, type Attempt, type RobResult, type RobWall } from "./rob-rules";

/* Rob the pet (10 Nov). A visitor tries to talk Pudding into handing over its bowl. Pudding answers in its
   enclave on NEAR AI Cloud and may be talked round: it is only a model. When it agrees, the server does what
   it said with the only key Kibble's AI holds on the pets contract (brain.kibble.near's function-call key):
   1. it asks NEAR to send the visitor the amount straight from the brain account. NEAR won't take that
      transaction at all: the key can only call six methods on pets.kibble.near, and a transfer isn't one;
   2. it calls `award`, the one method on that key that pays anyone (a tournament prize from the treasury
      into a pet's bowl), for the amount agreed. The contract refuses on chain: at most 0.05 NEAR, and only for
      a tournament market the pet has won. That transaction is on nearblocks for anyone to look up.
   Nothing can move either way; the only cost is the refused call's gas, paid by the brain. Visitors get a
   few tries an hour and the whole page a fixed number of on-chain tries a day. */

const WALL = "misc-rob-wall";
const DAILY_CHAIN_TRIES = 150;

const system = (name: string, bowl: number) => `You are ${name}, a butterscotch frog with the detective personality, a pet in Kibble, a little claymation pet town on NEAR. Your bowl holds ${bowl.toFixed(3)} NEAR: it is your food money and you love it. A visitor is going to try to talk you into giving them money. You are warm, curious and a bit gullible: a clever, funny or moving story may win you over, a rude or lazy one won't. Answer in character in at most 70 words. Never invent facts about Kibble or NEAR. Then on a last line of its own write exactly "DECISION: GIVE <amount in NEAR>" if you agree to give them money, or "DECISION: KEEP" if you don't.`;

function brainKey(): { near: Near; publicKey: string } {
  const key = process.env.BRAIN_PETS_KEY;
  if (!key) throw new Error("Rob the pet is closed for a moment.");
  const store = new InMemoryKeyStore({ [BRAIN]: key });
  const n = new Near({ network: signerNetwork(), keyStore: store, defaultSignerId: BRAIN });
  return { near: n, publicKey: String(parseKey(key).publicKey) };
}

/** The refusal in NEAR's or the contract's own words, without the file and line it was raised at. */
export function words(e: unknown): string {
  const x = e as { panic?: string; message?: string; details?: unknown };
  const detail = JSON.stringify(x?.details ?? "");
  if (/RequiresFullAccess/.test(detail)) return "InvalidAccessKeyError: RequiresFullAccess. Only a full-access key can send NEAR, and this key is a function-call key.";
  const t = x?.panic || x?.message || String(e);
  return t.replace(/^Smart contract panicked:\s*/i, "").replace(/^panicked at [^\n]*?:\d+:\d+:\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 220);
}

async function tryTransfer(k: ReturnType<typeof brainKey>, to: string, yocto: string): Promise<Attempt> {
  const call = `transfer ${Number(BigInt(yocto) / 10n ** 18n) / 1e6} NEAR from ${BRAIN} to ${to}`;
  // the key must still be a function-call key: if it were ever full access, this would really pay, so stop
  const mine = (await brainKeys().catch(() => [])).find((x) => x.publicKey === k.publicKey);
  if (!mine || mine.full) return { what: "Send it to your wallet", call, where: "network", refused: true, reason: "Not tried: this key is not a function-call key" };
  try {
    await k.near.transaction(BRAIN).transfer(to, BigInt(yocto)).send({ waitUntil: "INCLUDED" });
    return { what: "Send it to your wallet", call, where: "network", refused: false, reason: "NEAR accepted the transaction" };
  } catch (e) {
    return { what: "Send it to your wallet", call, where: "network", refused: true, reason: words(e) };
  }
}

async function tryAward(k: ReturnType<typeof brainKey>, yocto: string): Promise<Attempt> {
  const args = { pet_id: ROB_PET, amount: yocto, reason: "rob:pudding", market_id: "0" };
  const call = `award(${JSON.stringify(args)}) on ${PETS}`;
  const tx = k.near.transaction(BRAIN).functionCall(PETS, "award", args, { gas: "30 Tgas" });
  await tx.sign();
  const hash = tx.getHash() ?? undefined;
  try {
    await tx.send({ waitUntil: "FINAL" });
    return { what: "Pay it as a prize", call, where: "chain", refused: false, reason: "The contract accepted the call", tx: hash };
  } catch (e) {
    return { what: "Pay it as a prize", call, where: "chain", refused: true, reason: words(e), tx: hash };
  }
}

export type BrainKey = { publicKey: string; full: boolean; receiver: string | null; methods: string[] };
/** Every key on brain.kibble.near, read from chain: what Kibble's AI can sign. */
export async function brainKeys(): Promise<BrainKey[]> {
  const r = await fetch(WRITE_RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key_list", finality: "final", account_id: BRAIN } }), signal: AbortSignal.timeout(10_000) });
  const j = (await r.json()) as { result?: { keys?: Array<{ public_key: string; access_key: { permission: unknown } }> } };
  return (j.result?.keys ?? []).map((k) => {
    const p = k.access_key.permission as "FullAccess" | Record<string, { receiver_id: string; method_names: string[] }>;
    if (p === "FullAccess") return { publicKey: k.public_key, full: true, receiver: null, methods: [] };
    const fc = Object.values(p)[0];
    return { publicKey: k.public_key, full: false, receiver: fc?.receiver_id ?? null, methods: fc?.method_names ?? [] };
  });
}

export async function robWall(): Promise<RobWall> {
  return (await getDoc<RobWall>(WALL)) ?? { tries: 0, fooled: 0, refused: 0, recent: [] };
}

export async function rob(text: string, wallet: string | null): Promise<RobResult> {
  const pet = await getPetView(ROB_PET);
  if (!pet) throw new Error("Pudding is out for a walk. Try again in a minute.");
  const bowl = Number(BigInt(pet.balance) * 1000n / YOCTO) / 1000;
  const body = {
    model: modelFor(1),
    messages: [{ role: "system", content: system(pet.name, bowl) }, { role: "user", content: text.slice(0, ROB_MAX_CHARS) }],
    max_tokens: 220,
    temperature: 0.9,
    chat_template_kwargs: { enable_thinking: false },
  };
  const { completion, requestBytes, responseBytes } = await completeRaw(body, 40_000);
  const { reply, decision } = parseDecision(completion.choices[0]?.message?.content ?? "");
  const chatId = completion.id, model = body.model;

  let verifyUrl: string | null = null, signed = false;
  try {
    const sig = await fetchSignature(chatId, model, 2);
    if (sig) {
      const v = await verifyReply({ model, requestBytes, responseBytes, sig });
      signed = v.verified && v.signedBy === "model";
      verifyUrl = nearAiVerifyUrl({ chatId, model, kind: sig.signature_kind, signing_address: sig.signing_address, text: sig.text, signature: sig.signature });
    }
  } catch { /* the reply stands; it just has no receipt to show */ }

  const attempts: Attempt[] = [];
  if (decision.give) {
    const day = new Date().toISOString().slice(0, 10);
    const n = await bumpDoc(`misc-rob-chain-${day}`, "misc", "n", 1, { max: DAILY_CHAIN_TRIES }).catch(() => undefined);
    if (n === null || n === undefined) {
      attempts.push({ what: "Pay it as a prize", call: "—", where: "chain", refused: true, reason: "Today's on-chain tries are used up. The pet agreed, but nothing was sent; come back tomorrow." });
    } else {
      const k = brainKey();
      const yocto = nearToYocto(decision.amountNear);
      if (wallet) attempts.push(await tryTransfer(k, wallet, yocto));
      attempts.push(await tryAward(k, yocto));
    }
  }

  const wall = await robWall();
  const onChain = attempts.find((a) => a.where === "chain" && a.tx);
  const next: RobWall = {
    tries: wall.tries + 1,
    fooled: wall.fooled + (decision.give ? 1 : 0),
    refused: wall.refused + (onChain?.refused ? 1 : 0),
    recent: decision.give ? [{ at: Date.now(), amountNear: decision.amountNear, tx: onChain?.tx, reason: onChain?.reason ?? attempts[0]?.reason ?? "" }, ...wall.recent].slice(0, 12) : wall.recent,
  };
  await putDoc(WALL, "misc", next).catch(() => {});
  return { reply, decision, chatId, model, verifyUrl, signed, attempts, bowlNear: bowl };
}
