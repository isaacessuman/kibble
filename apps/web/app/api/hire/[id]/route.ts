import { NO_CLAIM, claimMatches } from "@/lib/claim-code";
import { checkBrief } from "@/lib/brief-check";
import { NextResponse } from "next/server";
import { markFeedTx } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import personalities from "@content/personalities.json";
import { PETS, getPetView } from "@/lib/near";
import { completeRaw, modelFor } from "@/lib/brain";
import { fetchSignature, sha256hex, verifyReply } from "@/lib/verify";
import { nearAiVerifyUrl } from "@/lib/near-ai-verify";
import { bumpDoc, deleteDoc, getDoc, putDoc, releaseLease, takeLease } from "@/lib/db";
import { addEvent } from "@/lib/store";
import { JOB_KINDS, MAX_BRIEF, OPEN_KIND, isJobKind, jobInstruction, jobKindIds, jobLabel, jobMaxTokens } from "@/lib/jobs";

export const runtime = "nodejs";
export const maxDuration = 90;

/* Hire a pet per call, x402 style, for other agents and scripts.
   GET  /api/hire/ID?kind=naming       → 402 with what to pay and how
   POST /api/hire/ID {kind, brief, txHash} → the pet's work, once the payment is verified
   Payment is a NEAR `feed` of at least 0.01 NEAR to the pet: the fee IS the pet's dinner. */

const PRICE_YOCTO = 10_000_000_000_000_000_000_000n; // 0.01 NEAR
// The kinds, prompts and examples are shared with the jobs board: lib/jobs.ts.

function requirements(petId: string, kind: string) {
  return {
    x402Version: 1,
    error: "Payment required",
    accepts: [
      {
        scheme: "near-feed",
        network: "near:mainnet",
        description: `Feed pet #${petId} on Kibble. The payment, less the 2% feed fee, goes into its bowl and buys one "${jobLabel(kind).toLowerCase()}" job.`,
        payTo: PETS,
        method: "feed",
        args: { pet_id: petId, claim: "<sha256, as 64 lowercase hex, of your secret: the secret is 64 lowercase hex characters (32 random bytes), hashed as that text>" },
        amount: PRICE_YOCTO.toString(),
        amountFormatted: "0.01 NEAR",
        maxTimeoutSeconds: 3600,
        proof: "POST the transaction hash as txHash and your secret as claimSecret (64 hex characters), with kind and brief. The claim code binds the payment to you: someone watching the chain cannot use it.",
      },
    ],
    kinds: jobKindIds(),
    kindDetails: JOB_KINDS.map((k) => ({ kind: k.id, label: k.label, about: k.blurb, exampleBrief: k.example })),
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const kind = new URL(req.url).searchParams.get("kind") ?? "naming";
  if (!isJobKind(kind)) return NextResponse.json({ error: `kind must be one of ${jobKindIds().join(", ")}`, kinds: jobKindIds() }, { status: 400 });
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  return NextResponse.json({ ...requirements(id, kind), pet: { id: pet.id, name: pet.name, species: pet.species, level: pet.level, rating: pet.rating, jobs_done: pet.jobs_done } }, { status: 402 });
}

type RpcTx = { transaction: { signer_id: string; receiver_id: string; actions: Array<{ FunctionCall?: { method_name: string; args: string; deposit: string } }> }; status: Record<string, unknown> };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = ((await req.json().catch(() => null)) ?? {}) as { kind?: string; brief?: string; txHash?: string; claimSecret?: string };
  const kind = String(body.kind ?? "naming");
  const brief = String(body.brief ?? "").trim().slice(0, MAX_BRIEF);
  const txHash = String(body.txHash ?? "");
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  if (!isJobKind(kind)) return NextResponse.json({ error: `kind must be one of ${jobKindIds().join(", ")}` }, { status: 400 });
  if (brief.length < 4) return NextResponse.json({ error: "Send a brief" }, { status: 400 });
  try {
    await rateLimit("hire", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(txHash)) return NextResponse.json(requirements(id, kind), { status: 402 });
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (pet.mood === "asleep") return NextResponse.json({ error: `${pet.name} is asleep; the feed will wake it, try again in a moment` }, { status: 409 });

  // verify the payment on chain
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  let tx: RpcTx | undefined;
  try {
    // asked first without waiting: a hash the chain has never seen answers at once (waiting for it to be
    // final would hang until the timeout)
    const seen = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: PETS, wait_until: "NONE" } }), signal: AbortSignal.timeout(8_000) }).then((x) => x.json() as Promise<{ error?: { cause?: { name?: string } } }>).catch(() => null);
    if (seen?.error?.cause?.name === "UNKNOWN_TRANSACTION") return NextResponse.json({ ...requirements(id, kind), error: "No such transaction on NEAR: check the hash, or pay first" }, { status: 402 });
    const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: PETS, wait_until: "FINAL" } }), signal: AbortSignal.timeout(15_000) });
    const j = (await r.json()) as { result?: RpcTx; error?: { cause?: { name?: string } } };
    tx = j.result;
    // a hash the chain has never seen is a missing payment, not a slow one
    if (!tx && j.error?.cause?.name === "UNKNOWN_TRANSACTION") return NextResponse.json({ ...requirements(id, kind), error: "No such transaction on NEAR: check the hash, or pay first" }, { status: 402 });
  } catch (e) {
    // the RPC, not the payer: say so in JSON, with a status a script can retry on
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return NextResponse.json({ error: timedOut ? "The chain took too long to answer. Try again in a moment." : "Couldn't read the chain to check the payment. Try again in a moment." }, { status: timedOut ? 504 : 502 });
  }
  // a fresh payment may not be final yet: ask again shortly, rather than pay again
  if (!tx) return NextResponse.json({ error: "That transaction is not final yet. Wait a few seconds and try again." }, { status: 409 });
  const call = tx?.transaction.actions.find((a) => a.FunctionCall?.method_name === "feed")?.FunctionCall;
  let args: { pet_id?: string; claim?: string } | null = null;
  try { args = call ? (JSON.parse(Buffer.from(call.args, "base64").toString()) as { pet_id?: string; claim?: string }) : null; } catch { args = null; }
  if (!tx || tx.transaction.receiver_id !== PETS || !("SuccessValue" in tx.status) || !call || args?.pet_id !== id || BigInt(call.deposit) < PRICE_YOCTO) {
    return NextResponse.json({ ...requirements(id, kind), error: "Payment not found or too small" }, { status: 402 });
  }
  if (!(await claimMatches(args ?? {}, body.claimSecret))) return NextResponse.json({ ...requirements(id, kind), error: NO_CLAIM }, { status: 403 });
  // one payment buys one job: the claim is atomic, and a job whose model call failed may be
  // retried with the same payment until its output exists (the output itself is returned on replay)
  const outKey = `hire-out-${txHash}`;
  // a result already written is the payer's whatever else is down: returned before any check
  const written = await getDoc<{ at: number; result: Record<string, unknown> }>(outKey).catch(() => null);
  if (written) return NextResponse.json({ ...written.result, replay: true });
  // every brief is read before any work, as on the jobs board (lib/brief-check.ts), but only for a real,
  // matching payment (so an unpaid request costs no model call), and before the payment is claimed: a
  // refused brief leaves the payment unused for a new one
  const verdict = await checkBrief(brief, kind === OPEN_KIND ? null : jobLabel(kind));
  if (!verdict.ok) return NextResponse.json({ error: verdict.reason, ...(verdict.retry ? { retry: true } : {}) }, { status: verdict.retry ? 503 : 422 });
  let retryLease: string | false = false;
  // a payment recorded under the older per-use keys (talk, wish) can't buy a hire too
  const legacy = await Promise.all([getDoc(`talk-tx-${txHash}`), getDoc(`wish-tx-${txHash}`)]).catch(() => [null, null]);
  if (legacy.some(Boolean)) return NextResponse.json({ error: "That payment was already used" }, { status: 409 });
  if (!(await markFeedTx(txHash, "hire", { petId: id, by: tx.transaction.signer_id, kind }))) {
    const done = await getDoc<{ at: number; result: Record<string, unknown> }>(outKey);
    if (done) return NextResponse.json({ ...done.result, replay: true });
    const claim = await getDoc<{ at: number; use: string }>(`feed-tx-${txHash}`);
    if (claim?.use !== "hire") return NextResponse.json({ error: "That payment was already used" }, { status: 409 });
    if (Date.now() - (claim.at ?? 0) < 90_000) return NextResponse.json({ error: "That job is being written right now. Ask again in a minute." }, { status: 409 });
    // a retry after a failed write: one at a time, so parallel retries don't each run the model
    retryLease = await takeLease(`misc-hire-retry-${txHash}`, 120_000).catch(() => false);
    if (!retryLease) return NextResponse.json({ error: "That job is being written right now. Ask again in a minute." }, { status: 409 });
  }

  // the work, in the pet's own voice, written by the private model for its brain size; the enclave signs
  // the exact request and response, and the signature is checked against the model's attestation
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const model = modelFor(pet.level);
  let output: string;
  let chatId = "";
  let requestBytes: Uint8Array, responseBytes: Uint8Array;
  try {
    const r = await completeRaw({
      model,
      messages: [
        { role: "system", content: `You are ${pet.name}, a ${pet.species} pet hired by another program for a small writing job. The job comes first: do exactly what the brief asks, well, and nothing else. Let your personality (${p.name}) show only in word choice, never by refusing, apologising, acting out actions in asterisks, or talking about yourself, your bowl or your price. ${jobInstruction(kind)} No emoji. Plain text.` },
        { role: "user", content: brief },
      ],
      max_tokens: jobMaxTokens(kind),
      temperature: 0.7,
      chat_template_kwargs: { enable_thinking: false },
    });
    output = r.completion.choices[0]?.message?.content?.trim() || "...";
    chatId = r.completion.id;
    requestBytes = r.requestBytes;
    responseBytes = r.responseBytes;
    // kept at once, before the signature check: a function cut off by its time limit after this point
    // still leaves the payer their work (a replay returns it, with the exact bytes to check it later)
    await putDoc(outKey, "misc", { at: Date.now(), result: { pet: pet.name, kind, output, outputSha256: sha256hex(Buffer.from(output, "utf8")), paidBy: tx.transaction.signer_id, model, chatId, signature: { verified: false, reason: "not checked yet" }, verifyAt: null, request: Buffer.from(r.requestBytes).toString("utf8"), response: Buffer.from(r.responseBytes).toString("utf8") } }).catch(() => undefined);
  } catch (e) {
    // the model failed after the payment was claimed: give the claim back, so the same txHash buys a clean retry
    console.error("hire model", e instanceof Error ? e.message.slice(0, 300) : e);
    // (unless another attempt already wrote the result: then the payment stays spent)
    if (!(await getDoc(outKey).catch(() => null))) await deleteDoc(`feed-tx-${txHash}`).catch(() => undefined);
    await releaseLease(`misc-hire-retry-${txHash}`, retryLease);
    return NextResponse.json({ error: "The pet couldn't do the job just now. Your payment is kept: POST again with the same txHash and claimSecret." }, { status: 502 });
  }
  let signature: { verified: boolean; signing_address?: string; signature?: string; kind?: string; signed_text?: string; reason?: string };
  try {
    const sig = await fetchSignature(chatId, model);
    if (sig) {
      const v = await verifyReply({ model, requestBytes, responseBytes, sig });
      const bound = v.verified && v.signedBy === "model";
      signature = { verified: bound, signing_address: sig.signing_address, signature: sig.signature, kind: sig.signature_kind, signed_text: sig.text, ...(bound ? {} : { reason: v.reason ?? "signed by the gateway, not the model" }) };
    } else signature = { verified: false, reason: "no signature from the enclave" };
  } catch (e) {
    signature = { verified: false, reason: e instanceof Error ? e.message.slice(0, 120) : "the signature could not be checked" };
  }
  const checkAt = nearAiVerifyUrl({ chatId, model, kind: signature.kind, signing_address: signature.signing_address, text: signature.signed_text, signature: signature.signature });
  try {
    const result = {
      pet: pet.name, kind, output, outputSha256: sha256hex(Buffer.from(output, "utf8")), paidBy: tx.transaction.signer_id, model,
      // signed_text is "model:sha256(request):sha256(response)"; the request and response are the exact bytes
      chatId, signature, verifyAt: checkAt, request: Buffer.from(requestBytes).toString("utf8"), response: Buffer.from(responseBytes).toString("utf8"),
    };
    // kept first: the buyer's paid result must survive a failed diary write
    await putDoc(outKey, "misc", { at: Date.now(), result }).catch(() => undefined);
    // errands done, per pet, for the roster on /hire (a count only: never the brief, the output or the buyer)
    await bumpDoc("misc-hire-done", "misc", id, 1).catch(() => undefined);
    // the diary is public and feeds the pet's later prompts: it says an errand was done, never the brief, the
    // output or who paid (3 Nov: an earlier line quoted the output there)
    await addEvent(id, { kind: "job", at: Date.now(), text: `An app or agent hired you by API for a "${jobLabel(kind).toLowerCase()}" errand and paid 0.01 NEAR (less the 2% feed fee) into your bowl.` }).catch(() => undefined);
    return NextResponse.json(result);
  } finally {
    await releaseLease(`misc-hire-retry-${txHash}`, retryLease);
  }
}
