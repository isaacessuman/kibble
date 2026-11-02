import "server-only";
import { getDoc, putDoc } from "./db";
import { PETS, getPetView, near, type PetView } from "./near";
import { jarOf, savingsRate, toNear } from "./savings";
import { addEvent, loadMemory } from "./store";
import { explainErrand } from "./brain";
import { thoughtNear } from "./pets";
import { pocketAddress, pocketState, prepareUsdcTransfer, type Prepared } from "./pocket";
import { quote } from "./intents";
import { ERRANDS, planErrand, toYocto, type ErrandKind, type Plan, type Purse } from "./errand-plan";
import { ordersAvailable, ordersOf } from "./orders";
import { findPets } from "./near";
import type { Session } from "./auth";
import { WRITE_RPC } from "./rpc-net";

/* The server side of an errand (lib/errand-plan.ts is the plan itself): prepare it from live balances, let
   the pet explain it, keep it so the signed transaction can be checked against it, and write the receipt
   into the diary once the chain confirms it. A pocket errand also makes the 1-Click quote and the unsigned
   Base transaction, the same way app/api/pet/[id]/pocket does. */

export type ErrandRecord = { id: string; petId: string; by: string; kind: ErrandKind; plan: Plan; said: string; at: number; done?: { txHash: string; at: number; baseTx?: string }; pocket?: { depositAddress: string; hash: string; amountUsdc: string } };
const key = (petId: string, id: string) => `misc-errand-${petId}-${id}`;
/** NEAR Intents' id for USDC on Base */
export const USDC_BASE_ASSET = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
const isGuest = (owner: string) => /\.(guests|players)\.kibble\.near$/.test(owner);

/** The three purses and the rules, read live. */
export async function purseOf(view: PetView, withPocket: boolean): Promise<Purse> {
  const [jar, rate, pocket, token, v18] = await Promise.all([jarOf(view.id).catch(() => null), savingsRate().catch(() => ({ rate: 0.05, measured: false })), withPocket ? pocketState(view.id).catch(() => null) : null, (near().view(PETS, "nft_token", { token_id: view.id }) as Promise<{ owner_id?: string } | null>).catch(() => null), ordersAvailable()]);
  const owner = token?.owner_id ?? "";
  return {
    petName: view.name,
    bowlNear: Number(BigInt(view.balance) / 10n ** 18n) / 1e6,
    jarNear: jar ? toNear(jar.principal) : 0,
    pocketUsdc: pocket ? Number(pocket.usdc) : 0,
    owner,
    isGuest: isGuest(owner),
    rate: rate.rate,
    thoughtNear: thoughtNear(view.level),
    v18,
  };
}

export type PreparedErrand = { id: string; plan: Plan; said: string; purse: Purse; pocket?: { depositAddress: string; amountInFormatted: string; amountOutFormatted: string; deadline: string; hash: string; payload: number[]; tx: Prepared["tx"]; version: Prepared["version"]; epoch?: number; contractTx?: Prepared["contractTx"] } };

export async function prepareErrand(petId: string, session: Session, kind: ErrandKind, args: Record<string, unknown>): Promise<PreparedErrand> {
  const view = await getPetView(petId);
  if (!view) throw new Error("No such pet");
  if (view.mood === "asleep" && kind !== "unsave" && kind !== "pocket_swap") throw new Error(`${view.name} is asleep: top up the bowl first.`);
  const purse = await purseOf(view, kind === "pocket_swap");
  // a gift names a friend: by number, or by name through the contract's search
  if (kind === "gift") {
    const to = String(args.to ?? "").trim();
    const target = /^\d+$/.test(to) ? await getPetView(to) : (await findPets(to, 1).catch(() => []))[0] ?? null;
    if (!target) throw new Error(`No pet called "${to}".`);
    if (target.id === petId) throw new Error(`${view.name} can't feed itself from its own bowl.`);
    args = { ...args, toId: target.id, toName: target.name };
  }
  // sitting out Sundays is a flag on the standing orders: the rest of the rules stay as they are
  if (kind === "sunday") {
    const cur = await ordersOf(petId);
    const optOut = args.optOut !== false;
    args = { ...args, optOut, orders: { until: cur?.until ?? String(BigInt(Date.now() + 90 * 86_400_000) * 1_000_000n), jar_top_up: cur?.jar_top_up ?? null, sweep: cur?.sweep ?? null, sunday_opt_out: optOut, day_budget: cur?.day_budget ?? toYocto(0.1), per_day_runs: cur?.per_day_runs ?? 2 } };
  }
  const planned = planErrand(kind, args, purse);
  if ("error" in planned) throw new Error(planned.error);
  if (planned.call) planned.call.args.pet_id = petId;
  // "ALL" was a marker for emptying the jar: the exact principal, so the contract empties it cleanly
  if (planned.call?.method === "unsave" && planned.call.args.amount === "ALL") planned.call.args.amount = (await jarOf(petId))?.principal ?? "0";
  const id = Math.random().toString(36).slice(2, 10);
  let pocket: PreparedErrand["pocket"];
  let rec: ErrandRecord = { id, petId, by: session.accountId, kind, plan: planned, said: "", at: Date.now() };
  if (planned.pocket) {
    // the quote: USDC on Base → NEAR into this pet's bowl (the feed delivery), refunds back to the pocket
    const address = await pocketAddress(petId);
    const units = (BigInt(Math.round(Number(planned.pocket.amountUsdc) * 1e6))).toString();
    const q = await quote({ petId, originAsset: USDC_BASE_ASSET, amount: units, refundTo: address, dry: false });
    if (!q.depositAddress) throw new Error("1-Click gave no deposit address");
    await putDoc(`intents-quote-${q.depositAddress}`, "misc", { petId, at: Date.now(), errand: id }).catch(() => undefined);
    const p = await prepareUsdcTransfer(petId, q.depositAddress as `0x${string}`, planned.pocket.amountUsdc);
    await putDoc(`pocket-pending-${petId}-${p.hash.slice(2, 18)}`, "misc", { tx: p.tx, hash: p.hash, to: q.depositAddress, amount: planned.pocket.amountUsdc, by: session.accountId, at: Date.now() });
    planned.rows.splice(3, 1, ["You get", `about ${q.amountOutFormatted} NEAR in the bowl (quote good for an hour)`]);
    pocket = { depositAddress: q.depositAddress, amountInFormatted: q.amountInFormatted, amountOutFormatted: q.amountOutFormatted, deadline: q.deadline, hash: p.hash, payload: Array.from(Buffer.from(p.hash.slice(2), "hex")), tx: p.tx, version: p.version, epoch: p.epoch, contractTx: p.contractTx };
    rec = { ...rec, pocket: { depositAddress: q.depositAddress, hash: p.hash, amountUsdc: planned.pocket.amountUsdc } };
  }
  const memory = await loadMemory(petId).catch(() => null);
  const said = (await explainErrand(view, memory, planned).catch(() => null)) ?? `${planned.title}. ${planned.facts} Shall I?`;
  rec.said = said;
  await putDoc(key(petId, id), "misc", rec);
  return { id, plan: planned, said, purse, pocket };
}

/** The signed NEAR transaction, read back from the chain: it must be the prepared call, nothing else. */
async function readCall(txHash: string, signer: string): Promise<{ receiver: string; method: string; args: Record<string, unknown>; ok: boolean } | null> {
  const r = await fetch(WRITE_RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: signer, wait_until: "FINAL" } }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as { result?: { transaction?: { receiver_id?: string; actions?: Array<{ FunctionCall?: { method_name?: string; args?: string } }> }; status?: Record<string, unknown> } } | null;
  const t = j?.result?.transaction;
  const fc = t?.actions?.find((a) => a.FunctionCall)?.FunctionCall;
  if (!t || !fc) return null;
  let args: Record<string, unknown> = {};
  try { args = JSON.parse(Buffer.from(fc.args ?? "", "base64").toString("utf8")); } catch { /* not JSON */ }
  return { receiver: t.receiver_id ?? "", method: fc.method_name ?? "", args, ok: !!j?.result?.status && !("Failure" in (j.result.status as object)) };
}

export async function finishErrand(petId: string, session: Session, id: string, txHash: string, baseTx?: string): Promise<{ receipt: string; txHash: string }> {
  const rec = await getDoc<ErrandRecord>(key(petId, id));
  if (!rec || rec.petId !== petId) throw new Error("No such errand");
  if (rec.done) return { receipt: rec.plan.title, txHash: rec.done.txHash };
  if (rec.plan.call) {
    if (!/^[A-Za-z0-9]{32,64}$/.test(txHash)) throw new Error("Bad transaction hash");
    const call = await readCall(txHash, session.accountId);
    if (!call) throw new Error("That transaction isn't final yet. Try again in a moment.");
    const want = rec.plan.call;
    if (call.receiver !== PETS || call.method !== want.method || JSON.stringify(call.args) !== JSON.stringify(want.args)) throw new Error("That transaction is not the errand that was prepared.");
    if (!call.ok) throw new Error("The transaction failed on chain, so nothing moved.");
  }
  const done = { txHash, at: Date.now(), baseTx };
  await putDoc(key(petId, id), "misc", { ...rec, done });
  const line = rec.kind === "save" ? `Your owner asked me to save ${rec.plan.amountNear} NEAR in the jar. Done: it earns from the next count.`
    : rec.kind === "unsave" ? `Your owner asked me to move ${rec.plan.amountNear} NEAR from the jar back into my bowl. Done: it lands in about two days.`
    : rec.kind === "cashout" ? `Your owner asked me to cash out ${rec.plan.amountNear} NEAR from the jar to their wallet. Done: it lands in about two days.`
    : rec.kind === "pocket_swap" ? `Your owner asked me to swap ${rec.pocket?.amountUsdc ?? ""} USDC from my pocket on Base into my bowl. Done: NEAR Intents brought it over.`
    : rec.kind === "gift" ? `Your owner asked me to ${rec.plan.title.toLowerCase()}. Done: it is in their bowl.`
    : rec.kind === "sunday" ? `Your owner asked me to ${rec.plan.title.toLowerCase()}. Done.`
    : `Your owner asked me to ${rec.plan.title.toLowerCase()}. Done.`;
  await addEvent(petId, { kind: "errand", at: Date.now(), text: line, ref: `errand-${txHash}` }).catch(() => undefined);
  return { receipt: rec.plan.title, txHash };
}

/** The errands recorded for a pet, newest first: the diary's errand lines, with their receipts. */
export async function errandsOf(petId: string, limit = 12): Promise<Array<{ at: number; text: string; ref?: string }>> {
  const m = await loadMemory(petId).catch(() => null);
  return (m?.events ?? []).filter((e) => e.kind === "errand" || e.kind === "order").slice(-limit).reverse().map((e) => ({ at: e.at, text: e.text, ref: e.ref }));
}

export const errandKinds = ERRANDS;
