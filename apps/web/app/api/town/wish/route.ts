import { NO_CLAIM, claimMatches } from "@/lib/claim-code";
import { publicError } from "@/lib/public-error";
import { NextResponse } from "next/server";
import { feedTxUsed, markFeedTx, requireOwner, type Session } from "@/lib/auth";
import { think } from "@/lib/brain";
import { getPetView, PETS, type PetView } from "@/lib/near";
import { finalTx, viewBefore } from "@/lib/feed-tx";
import { coinProblem } from "@/lib/fountain";
import { addEvent } from "@/lib/store";
import { getDoc, putDoc } from "@/lib/db";
import { rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

const MIN_COIN = 10n ** 22n; // 0.01 NEAR

/* The fountain of wishes. The player drops a coin (a 0.01 NEAR feed) into the bowl of the pet that
   has been asleep longest, then their own pet makes a wish out loud: a real private thought, paid
   from its own bowl, written into both diaries. One coin, one wish; the transaction is checked
   on chain and can only be used once. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; petId?: string; txHash?: string; claimSecret?: string };
  const petId = String(body.petId ?? ""), txHash = String(body.txHash ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  let s: Session;
  try { s = await requireOwner(body.token, petId); } catch (e) { return NextResponse.json({ error: publicError(e, "Only a pet's owner can make it wish") }, { status: 403 }); }
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,50}$/.test(txHash)) return NextResponse.json({ error: "Bad transaction hash" }, { status: 400 });
  if (await feedTxUsed(txHash)) return NextResponse.json({ error: "That coin was already used" }, { status: 409 });
  try {
    await rateLimit("wish", s.accountId, 10, 60 * 60 * 1000, "Ten wishes an hour. Let some come true first.");
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  let tx: Awaited<ReturnType<typeof finalTx>>;
  try {
    tx = await finalTx(txHash);
  } catch {
    return NextResponse.json({ error: "Couldn't read the chain to check the coin. Try again in a minute." }, { status: 502 });
  }
  if (!tx) return NextResponse.json({ error: "That transaction is not final yet. Wait a few seconds and try again." }, { status: 409 });
  if (tx.transaction.receiver_id !== PETS || !("SuccessValue" in tx.status)) return NextResponse.json({ error: "That transaction did not feed a pet" }, { status: 400 });
  const call = tx.transaction.actions.find((a) => a.FunctionCall?.method_name === "feed")?.FunctionCall;
  if (!call || BigInt(call.deposit) < MIN_COIN) return NextResponse.json({ error: "A coin is a feed of at least 0.01 NEAR to the sleeping pet" }, { status: 400 });
  let coinArgs: { pet_id?: string; claim?: string };
  try { coinArgs = JSON.parse(Buffer.from(call.args, "base64").toString()) as { pet_id?: string; claim?: string }; } catch { return NextResponse.json({ error: "That transaction did not feed a pet" }, { status: 400 }); }
  if (!(await claimMatches(coinArgs, body.claimSecret))) return NextResponse.json({ error: NO_CLAIM }, { status: 403 });
  const fedId = coinArgs.pet_id ?? "";
  let wisher: PetView | null, fed: PetView | null, before: PetView[] | null;
  try {
    [wisher, fed] = await Promise.all([getPetView(petId), getPetView(fedId)]);
    if (!wisher || !fed) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    // the coin must have gone to the fountain's pet (asleep longest), read as the town was just before it
    // landed: any feed would do otherwise, even an owner topping up their own pet's bowl
    before = tx.transaction_outcome?.block_hash ? await viewBefore<PetView[]>(tx.transaction_outcome.block_hash, "leaderboard", { kind: "oldest", limit: 60 }) : null;
  } catch {
    return NextResponse.json({ error: "Couldn't read the town from the chain. Try again in a minute." }, { status: 502 });
  }
  if (!before) return NextResponse.json({ error: "Couldn't check where the coin went. Try again in a minute." }, { status: 503 });
  const problem = coinProblem(fedId, petId, before);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  if (!(await markFeedTx(txHash, "wish", { petId, fedId, by: tx.transaction.signer_id }))) return NextResponse.json({ error: "That coin was already used" }, { status: 409 });
  let text = "";
  try {
    const t = await think(petId, `[You drop a coin into the fountain on the lawn. The coin feeds ${fed.name} the ${fed.species}, who had been asleep with an empty bowl.] Make one wish out loud, in character, one sentence.`, petId, "town", { budgetMs: 45_000 });
    text = t.reply;
  } catch (e) {
    text = `${wisher.name} closed its eyes and wished quietly.`;
    if (!(e instanceof Error) || !/asleep/.test(e.message)) console.error("wish", e);
  }
  const coin = `${(Number(BigInt(call.deposit) / 10n ** 18n) / 1e6).toFixed(3)} NEAR`;
  await Promise.all([
    addEvent(petId, { kind: "job", at: Date.now(), text: `You dropped ${coin} into the fountain for ${fed.name} and wished: "${text.slice(0, 160)}"` }),
    addEvent(fedId, { kind: "fed", at: Date.now(), text: `A coin from the fountain (${coin}, dropped by ${wisher.name}) landed in your bowl.` }),
  ]);
  const prev = (await getDoc<{ items: Array<{ pet: string; name: string; text: string; at: number }> }>("town-wishes").catch(() => null))?.items ?? [];
  await putDoc("town-wishes", "misc", { items: [...prev, { pet: petId, name: wisher.name, text, at: Date.now() }].slice(-20) });
  return NextResponse.json({ text, fed: fed.name, coin });
}
