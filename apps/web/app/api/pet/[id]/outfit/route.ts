import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { PETS, brainForPets, forget, getPetView, near, type PetView } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { NO_CHANGE, dressProblem } from "@/lib/guard-rules";

export const runtime = "nodejs";

/* The wardrobe. GET → the shop and what this pet owns and wears. POST { token, worn } → the
   owner dresses the pet: things it does not own yet are bought from its bowl by the contract,
   which checks the owner itself. The brain signs so guests with restricted keys can shop; its key pays
   the gas from its allowance, so changes are capped per pet and per account each day, and an outfit
   the contract would refuse (or that is already on) is never sent. */

const DAY = 24 * 60 * 60 * 1000;

export type Item = { slug: string; slot: string; price: string };

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    // the catalogue as the contract holds it; before the v6 contract is live, the same four at the same prices
    const fallback: Item[] = [{ slug: "beanie", slot: "head", price: "20000000000000000000000" }, { slug: "scarf", slot: "neck", price: "20000000000000000000000" }, { slug: "bow", slot: "neck", price: "15000000000000000000000" }, { slug: "specs", slot: "face", price: "30000000000000000000000" }];
    const [items, pet] = await Promise.all([(near().view(PETS, "items", {}) as Promise<Item[]>).catch(() => fallback), getPetView(id)]);
    if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    return NextResponse.json({ items, outfit: pet.outfit ?? [], wardrobe: pet.wardrobe ?? [] });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The shop is closed" }, { status: 502 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  let body: { token?: string; worn?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with token and worn" }, { status: 400 });
  }
  const worn = Array.isArray(body.worn) ? body.worn.filter((x): x is string => typeof x === "string" && /^[a-z]{2,12}$/.test(x)).slice(0, 4) : null;
  if (!worn) return NextResponse.json({ error: "worn must be a list of item names" }, { status: 400 });
  try {
    await rateLimit("outfit", callerIp(req), 30, 60 * 60 * 1000);
    const session = await requireOwner(body.token, id);
    const check = async () => {
      const [items, now] = await Promise.all([near().view(PETS, "items", {}) as Promise<Item[]>, getPetView(id)]);
      return now ? { problem: dressProblem(worn, items, now), now } : { problem: "No such pet", now };
    };
    // read once more before refusing: a feed a moment ago may not show in the view yet
    let seen = await check();
    if (seen.problem && seen.problem !== NO_CHANGE) seen = await new Promise((r) => setTimeout(r, 1500)).then(() => forget(`pet:${id}`)).then(check);
    if (seen.problem === NO_CHANGE) return NextResponse.json({ pet: seen.now });
    if (seen.problem) return NextResponse.json({ error: seen.problem }, { status: seen.problem === "No such pet" ? 404 : 409 });
    try {
      await rateLimit("outfit-pet", id, 20, DAY, "That's a lot of changing for one day. Try again tomorrow.");
      await rateLimit("outfit-account", session.accountId, 40, DAY, "That's a lot of changing for one day. Try again tomorrow.");
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
    }
    // dress_for burns about 4.5 Tgas on mainnet (Oct 2026): 15 leaves a wide margin and spends less of the brain's allowance
    const outcome = await brainForPets().call<{ status?: { SuccessValue?: string; Failure?: unknown } }>(PETS, "dress_for", { pet_id: id, worn, owner: session.accountId }, { gas: "15 Tgas" });
    forget(`pet:${id}`);
    const encoded = outcome?.status?.SuccessValue;
    const pet: PetView | null = encoded ? (JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView) : await getPetView(id);
    if (pet && worn.length) await addEvent(id, { kind: "level", at: Date.now(), text: `Your owner dressed you in ${worn.length === 1 ? `a ${worn[0]}` : worn.join(" and ")}.` });
    return NextResponse.json({ pet });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not dress the pet";
    const status = /owner|permission/.test(message) ? 403 : /kibble|asleep|slot|No such item/.test(message) ? 409 : 500;
    const friendly = /MethodNotFound/.test(message) ? "The wardrobe opens when the v6 pets contract is live." : message.replace(/^.*Smart contract panicked: /, "");
    return NextResponse.json({ error: friendly }, { status });
  }
}
