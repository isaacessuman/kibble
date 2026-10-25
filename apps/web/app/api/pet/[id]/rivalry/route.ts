import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { rivalryOf } from "@/lib/rivalry";

export const runtime = "nodejs";

/** GET → this week's rivalry for the pet: its rival, both pets' care points, when the week ends. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const r = await rivalryOf(id).catch(() => null);
  if (!r) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
