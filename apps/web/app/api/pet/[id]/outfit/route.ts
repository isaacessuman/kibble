import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { requireOwner } from "@/lib/auth";
import { PETS, forget, getPetView, near, type PetView } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* The wardrobe. GET → the shop and what this pet owns and wears. Dressing is the owner's own
   set_outfit call (lib/owner-sign.ts); POST only notes it in the diary. */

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
    return NextResponse.json({ error: publicError(e, "The shop is closed") }, { status: 502 });
  }
}

/* POST { token, worn }: after the owner's own set_outfit landed (wallet, or the guest's key through the
   relayer), note it in the diary. The server signs nothing here (28 Oct): it reads the outfit back from
   chain and writes a line only when it is what the owner said. */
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
    await requireOwner(body.token, id);
    forget(`pet:${id}`);
    const pet: PetView | null = await getPetView(id);
    if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    const onChain = [...(pet.outfit ?? [])].sort().join(",");
    const landed = onChain === [...worn].sort().join(",");
    if (landed && worn.length) await addEvent(id, { kind: "level", at: Date.now(), text: `Your owner dressed you in ${worn.length === 1 ? `a ${worn[0]}` : worn.join(" and ")}.` });
    return NextResponse.json({ pet, noted: landed });
  } catch (e) {
    const message = publicError(e, "Could not note that");
    return NextResponse.json({ error: message }, { status: /owner|permission/.test(message) ? 403 : 500 });
  }
}
