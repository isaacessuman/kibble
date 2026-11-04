import { NextResponse } from "next/server";
import { duelsForPet } from "@/lib/arena";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET ?pet=ID → the newest duel involving that pet; with &vs=ID, the newest that pet made against that one. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const pet = url.searchParams.get("pet") ?? "";
  const vs = url.searchParams.get("vs");
  if (!validPetId(pet)) return NextResponse.json({ error: "pet is required" }, { status: 400 });
  try {
    const duels = await duelsForPet(pet);
    const newest = duels.filter((d) => !vs || (d.pet_a === pet && d.pet_b === vs)).sort((a, b) => b.id - a.id)[0];
    if (!newest) return NextResponse.json({ error: "No duels" }, { status: 404 });
    return NextResponse.json({ id: newest.id, status: newest.status });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The arena did not answer" }, { status: 502 });
  }
}
