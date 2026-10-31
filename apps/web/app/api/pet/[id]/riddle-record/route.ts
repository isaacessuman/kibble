import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { petCategoryRecord } from "@/lib/riddle-quality";

export const runtime = "nodejs";

/** GET → the pet's riddle record by category (word play, logic, objects, nature, numbers, science,
    everyday): right answers out of total, from its real duels and Sundays only. Anyone may look. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const rec = await petCategoryRecord(id).catch(() => null);
  if (!rec) return NextResponse.json({ error: "The store is unavailable. Try again in a moment." }, { status: 503 });
  return NextResponse.json(rec, { headers: { "Cache-Control": "public, max-age=300" } });
}
