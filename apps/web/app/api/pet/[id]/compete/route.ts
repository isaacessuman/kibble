import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { requireOwner } from "@/lib/auth";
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
  try {
    await rateLimit("compete", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  // the token and the chain: a pet sold since the token was issued is no longer this account's to opt out
  const s = await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id).catch(() => null);
  if (!s) return NextResponse.json({ error: "Sign in as the owner first" }, { status: 401 });
  const { out } = ((await req.json().catch(() => null)) ?? {}) as { out?: boolean };
  try {
    await setOptOut(id, s.accountId, Boolean(out));
    const [o, season] = await Promise.all([isOptedOut(id), inSeason(id)]);
    return NextResponse.json({ ...o, inSeason: season });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "That didn't work") }, { status: 400 });
  }
}
