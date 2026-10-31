import { NextResponse } from "next/server";
import { near, ARENA } from "@/lib/near";
import { autoAcceptOf } from "@/lib/auto-accept";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET → { supported, rules }: a pet's auto-accept rules on the arena, and whether this arena has them at all. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // an arena from before auto-accept has no such view: the arena page then shows nothing
  const supported = await near().view(ARENA, "auto_accept_of", { pet_id: id }).then(() => true).catch(() => false);
  const rules = supported ? await autoAcceptOf(id).catch(() => null) : null;
  return NextResponse.json({ supported, rules }, { headers: { "cache-control": "no-store" } });
}
