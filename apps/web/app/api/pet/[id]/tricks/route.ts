import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { validPetId } from "@/lib/ratelimit";
import { loadMemory, teachTrick } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  return NextResponse.json({ tricks: (await loadMemory(id)).tricks });
}

/** POST { token, name, phrase } → the owner teaches a trick. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { token?: string; name?: string; phrase?: string };
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try { await requireOwner(body.token, id); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can teach tricks" }, { status: 403 }); }
  const name = String(body.name ?? "").trim().slice(0, 24);
  const phrase = String(body.phrase ?? "").trim().slice(0, 160);
  if (name.length < 2 || phrase.length < 2) return NextResponse.json({ error: "Give the trick a name and a phrase" }, { status: 400 });
  return NextResponse.json({ tricks: await teachTrick(id, name, phrase) });
}
