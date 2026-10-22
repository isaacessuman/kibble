import { NextResponse } from "next/server";
import { feedTxUsed, markFeedTx } from "@/lib/auth";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import OpenAI from "openai";
import personalities from "@content/personalities.json";
import { PETS, getPetView } from "@/lib/near";
import { modelFor } from "@/lib/brain";
import { getDoc, putDoc } from "@/lib/db";
import { addEvent } from "@/lib/store";

export const runtime = "nodejs";

/* Hire a pet per call, x402 style, for other agents and scripts.
   GET  /api/hire/ID?kind=naming       → 402 with what to pay and how
   POST /api/hire/ID {kind, brief, txHash} → the pet's work, once the payment is verified
   Payment is a NEAR `feed` of at least 0.01 NEAR to the pet: the fee IS the pet's dinner. */

const PRICE_YOCTO = 10_000_000_000_000_000_000_000n; // 0.01 NEAR
const KINDS: Record<string, string> = {
  naming: "Give three name options, the best first, each with a few words on why. Under 80 words.",
  summary: "Summarize the text in five short sentences a busy person can read in twenty seconds.",
  writing: "Write the piece requested, under 120 words, warm and specific.",
  riddle: "Answer the riddle in one or two sentences and name your answer clearly.",
};

function requirements(petId: string, kind: string) {
  return {
    x402Version: 1,
    error: "Payment required",
    accepts: [
      {
        scheme: "near-feed",
        network: "near:mainnet",
        description: `Feed pet #${petId} on Kibble. The payment goes straight into its bowl and buys one ${kind} job.`,
        payTo: PETS,
        method: "feed",
        args: { pet_id: petId },
        amount: PRICE_YOCTO.toString(),
        amountFormatted: "0.01 NEAR",
        maxTimeoutSeconds: 3600,
        proof: "POST the transaction hash as txHash, with kind and brief",
      },
    ],
    kinds: Object.keys(KINDS),
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const kind = new URL(req.url).searchParams.get("kind") ?? "naming";
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  return NextResponse.json({ ...requirements(id, kind), pet: { id: pet.id, name: pet.name, species: pet.species, level: pet.level, rating: pet.rating, jobs_done: pet.jobs_done } }, { status: 402 });
}

type RpcTx = { transaction: { signer_id: string; receiver_id: string; actions: Array<{ FunctionCall?: { method_name: string; args: string; deposit: string } }> }; status: Record<string, unknown> };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { kind?: string; brief?: string; txHash?: string };
  const kind = String(body.kind ?? "naming");
  const brief = String(body.brief ?? "").trim().slice(0, 2000);
  const txHash = String(body.txHash ?? "");
  if (!KINDS[kind]) return NextResponse.json({ error: `kind must be one of ${Object.keys(KINDS).join(", ")}` }, { status: 400 });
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
  if (await feedTxUsed(txHash)) return NextResponse.json({ error: "That payment was already used" }, { status: 409 });

  // verify the payment on chain
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: PETS, wait_until: "FINAL" } }) });
  const tx = ((await r.json()) as { result?: RpcTx }).result;
  const call = tx?.transaction.actions.find((a) => a.FunctionCall?.method_name === "feed")?.FunctionCall;
  const args = call ? (JSON.parse(Buffer.from(call.args, "base64").toString()) as { pet_id?: string }) : null;
  if (!tx || tx.transaction.receiver_id !== PETS || !("SuccessValue" in tx.status) || !call || args?.pet_id !== id || BigInt(call.deposit) < PRICE_YOCTO) {
    return NextResponse.json({ ...requirements(id, kind), error: "Payment not found or too small" }, { status: 402 });
  }
  await markFeedTx(txHash, "hire", { petId: id, by: tx.transaction.signer_id, kind });

  // the work, in the pet's own voice, inside a private enclave
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const ai = new OpenAI({ apiKey: process.env.NEAR_AI_API_KEY, baseURL: process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1" });
  const c = await ai.chat.completions.create({
    model: modelFor(pet.level),
    messages: [
      { role: "system", content: `You are ${pet.name}, a ${pet.species} pet hired by another program for a small job. Personality: ${p.name}. ${p.prompt} Stay in character but do the work well. ${KINDS[kind]} No emoji.` },
      { role: "user", content: brief },
    ],
    max_tokens: 260,
    temperature: 0.8,
    ...({ chat_template_kwargs: { enable_thinking: false } } as object),
  });
  const output = c.choices[0]?.message?.content?.trim() || "...";
  await addEvent(id, { kind: "job", at: Date.now(), text: `${tx.transaction.signer_id} hired you by API for a ${kind} job and paid 0.01 NEAR into your bowl. You answered: "${output.slice(0, 140)}".` });
  return NextResponse.json({ pet: pet.name, kind, output, paidBy: tx.transaction.signer_id, model: modelFor(pet.level), private: true });
}
