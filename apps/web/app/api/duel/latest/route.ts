import { NextResponse } from "next/server";
import { duelsForPet } from "@/lib/arena";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET ?pet=ID → the newest duel involving that pet. */
export async function GET(req: Request) {
  const pet = new URL(req.url).searchParams.get("pet") ?? "";
  if (!validPetId(pet)) return NextResponse.json({ error: "pet is required" }, { status: 400 });
  const duels = await duelsForPet(pet);
  const newest = duels.sort((a, b) => b.id - a.id)[0];
  if (!newest) return NextResponse.json({ error: "No duels" }, { status: 404 });
  return NextResponse.json({ id: newest.id, status: newest.status });
}
