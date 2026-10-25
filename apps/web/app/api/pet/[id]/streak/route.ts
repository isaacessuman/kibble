import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { streakOfPet } from "@/lib/streak";

export const runtime = "nodejs";

/** GET → the pet's streak (flame calendar), the next earned look, and who fed it this week. Anyone may look. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const s = await streakOfPet(id).catch(() => null);
  if (!s) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  return NextResponse.json(s, { headers: { "Cache-Control": "no-store" } });
}
