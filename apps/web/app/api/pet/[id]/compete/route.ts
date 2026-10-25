import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { readToken } from "@/lib/auth";
import { isOptedOut, setOptOut } from "@/lib/compete";
import { seasonFieldAt } from "@/lib/season";
import { sundayOf } from "@/lib/tournament";

/** Whether the pet is in the field of the season running now: it then plays every Sunday until the
    season ends, whatever its switch says (the switch counts from the next season). */
const inSeason = async (id: string) => Boolean((await seasonFieldAt(sundayOf(new Date())).catch(() => null))?.includes(id));

export const runtime = "nodejs";

/** GET → whether the pet sits out the Sunday tournament and the season. POST {out} with the owner token → change it. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const [o, season] = await Promise.all([isOptedOut(id), inSeason(id)]);
  return NextResponse.json({ ...o, inSeason: season }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const s = readToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!s || s.kind !== "owner" || s.petId !== id) return NextResponse.json({ error: "Sign in as the owner first" }, { status: 401 });
  const { out } = (await req.json().catch(() => ({}))) as { out?: boolean };
  try {
    await setOptOut(id, s.accountId, Boolean(out));
    const [o, season] = await Promise.all([isOptedOut(id), inSeason(id)]);
    return NextResponse.json({ ...o, inSeason: season });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "That didn't work" }, { status: 400 });
  }
}
