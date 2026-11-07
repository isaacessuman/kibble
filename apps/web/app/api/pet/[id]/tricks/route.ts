import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { requireOwner } from "@/lib/auth";
import { rateLimit, validPetId } from "@/lib/ratelimit";
import { loadMemory, teachTrick } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    return NextResponse.json({ tricks: (await loadMemory(id)).tricks });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Couldn't read the pet's memory" }, { status: 502 });
  }
}

/** POST { token, name, phrase } → the owner teaches a trick. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; name?: string; phrase?: string };
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  let accountId: string;
  try { accountId = (await requireOwner(body.token, id)).accountId; } catch (e) { return NextResponse.json({ error: publicError(e, "Only the owner can teach tricks") }, { status: 403 }); }
  // each lesson rewrites the pet's memory and adds a diary line
  try {
    await rateLimit("tricks", accountId, 20, 60 * 60 * 1000, "That is a lot of lessons for one hour.");
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  const name = String(body.name ?? "").trim().slice(0, 24);
  const phrase = String(body.phrase ?? "").trim().slice(0, 160);
  if (name.length < 2 || phrase.length < 2) return NextResponse.json({ error: "Give the trick a name and a phrase" }, { status: 400 });
  try {
    return NextResponse.json({ tricks: await teachTrick(id, name, phrase) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The lesson did not stick" }, { status: 502 });
  }
}
