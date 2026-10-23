import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { weekOf } from "@/lib/week";

export const runtime = "nodejs";

/** GET → the pet's streak and its week, read from the diary. Anyone may look. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  return NextResponse.json(await weekOf(id));
}
