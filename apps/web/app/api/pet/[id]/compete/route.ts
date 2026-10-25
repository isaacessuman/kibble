import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { readToken } from "@/lib/auth";
import { isOptedOut, setOptOut } from "@/lib/compete";

export const runtime = "nodejs";

/** GET → whether the pet sits out the Sunday tournament and the season. POST {out} with the owner token → change it. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  return NextResponse.json(await isOptedOut(id), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const s = readToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!s || s.kind !== "owner" || s.petId !== id) return NextResponse.json({ error: "Sign in as the owner first" }, { status: 401 });
  const { out } = (await req.json().catch(() => ({}))) as { out?: boolean };
  try {
    await setOptOut(id, s.accountId, Boolean(out));
    return NextResponse.json(await isOptedOut(id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "That didn't work" }, { status: 400 });
  }
}
