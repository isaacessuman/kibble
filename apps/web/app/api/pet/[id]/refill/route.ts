import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { bumpDoc, deleteDoc, getDoc, insertDoc } from "@/lib/db";
import { SPONSOR, codePetKey, sponsorRefill } from "@/lib/guest";
import { PETS, forget, getPetView, near } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* The shelter's one refill. A guest pet (owned by a <nick>.guests.kibble.near account, which has
   no NEAR of its own) whose bowl is nearly empty may ask once for 0.1 NEAR from the sponsor, so a
   player without a wallet gets a second week before the feeding wall. Counted like adoptions:
   a global cap, one per pet, and the sponsor must be able to pay. */

const CAP = Number(process.env.MAX_SPONSORED_REFILLS ?? 60);
const LOW_KIBBLE = 2;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string };
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // counted before the owner check, which is a chain view
  try {
    await rateLimit("refill", callerIp(req), 10, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    await requireOwner(body.token, id);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can ask" }, { status: 403 });
  }
  forget(`pet:${id}`);
  const [pet, token] = await Promise.all([getPetView(id), (near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>).catch(() => null)]);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const owner = token?.owner_id ?? "";
  if (!owner.endsWith(`.${SPONSOR}`)) return NextResponse.json({ error: "The refill is for guest pets; this one has a wallet behind it, which can feed it." }, { status: 409 });
  // the refill is part of the free (code) adoption: other pets are fed by their owners
  if (!(await getDoc(codePetKey(id)).catch(() => null))) return NextResponse.json({ error: "The shelter's refill is for pets adopted with an adoption code." }, { status: 409 });
  if (pet.kibble > LOW_KIBBLE && pet.mood !== "asleep") return NextResponse.json({ error: `${pet.name} still has kibble. Ask again when the bowl is nearly empty.` }, { status: 409 });
  // the sponsor must be able to pay before the pet's one refill is used up
  const balance = Number(await near().getBalance(SPONSOR).catch(() => "0"));
  if (!(balance >= 0.5)) return NextResponse.json({ error: "The shelter is being topped up; try again later." }, { status: 503 });
  // one per pet, ever
  if (!(await insertDoc(`misc-refill-${id}`, "misc", { at: Date.now(), by: owner }).catch(() => false))) return NextResponse.json({ error: `${pet.name} already had its one refill from the shelter.` }, { status: 409 });
  if ((await bumpDoc("misc-sponsored-refills", "misc", "n", 1, { max: CAP })) === null) {
    await deleteDoc(`misc-refill-${id}`).catch(() => undefined);
    return NextResponse.json({ error: "The shelter's refill jar is empty for now." }, { status: 409 });
  }
  try {
    const out = (await sponsorRefill(id)) as { transaction?: { hash?: string } } | undefined;
    forget(`pet:${id}`);
    await addEvent(id, { kind: "fed", at: Date.now(), text: "The shelter dropped about 0.098 NEAR of kibble into your bowl, its one refill, because your owner asked. Next time it is on them." }).catch(() => undefined);
    return NextResponse.json({ ok: true, amount: "0.1 NEAR", tx: out?.transaction?.hash ?? null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("refill", message);
    // the send may have landed even though the call errored (a timeout after broadcast), so the one
    // refill stays used unless the error says the transaction was never valid to send. Only errors the chain
    // gives before it takes a transaction count: an InvalidNonce can be a retry of a send that already landed,
    // so it (and anything unrecognised) keeps the marker
    if (/NotEnoughBalance|LackBalanceForState|InvalidSignature|InvalidAccessKey|AccessKeyNotFound/i.test(message) && !/InvalidNonce/i.test(message)) {
      await deleteDoc(`misc-refill-${id}`).catch(() => undefined);
      await bumpDoc("misc-sponsored-refills", "misc", "n", -1, { min: 0 }).catch(() => undefined);
      return NextResponse.json({ error: "The refill did not go through. Try again in a minute." }, { status: 502 });
    }
    // the answer was lost, not the send: the bowl says whether it landed, so the pet's one refill is spent
    // only when it did
    forget(`pet:${id}`);
    const after = await getPetView(id).catch(() => null);
    if (!after) return NextResponse.json({ error: "The refill may still be on its way. Check the bowl in a minute; if nothing arrived, ask in @PlayKibbleBot." }, { status: 202 });
    if (BigInt(after.balance) > BigInt(pet.balance)) {
      await addEvent(id, { kind: "fed", at: Date.now(), text: "The shelter dropped about 0.098 NEAR of kibble into your bowl, its one refill, because your owner asked. Next time it is on them." }).catch(() => undefined);
      return NextResponse.json({ ok: true, amount: "0.1 NEAR", tx: null });
    }
    // the bowl hasn't moved yet, but a send whose answer was lost may still land: the one refill stays spent rather
    // than risk paying it twice on a retry (5 Nov scan); a refill that truly never arrived is put right by hand
    return NextResponse.json({ error: "The refill may still be on its way. Check the bowl in a minute; if nothing arrived, ask in @PlayKibbleBot." }, { status: 202 });
  }
}
