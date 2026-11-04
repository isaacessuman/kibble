import { memoryForOwner } from "@/lib/store";
import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { dailyLetter, recentLetters, today } from "@/lib/letter";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET with "Authorization: Bearer <owner token>" → today's letter (written on the first ask) and the last
   week's. Letters are private (Isaac, 30 Oct): the pet writes them from its whole memory, chats included. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("letter", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let account: string;
  try {
    account = (await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id)).accountId;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can read its letters" }, { status: 403 });
  }
  const day = today();
  const [letter, past] = await Promise.all([dailyLetter(id, day), recentLetters(id, 7)]);
  // letters written to an earlier owner stay theirs
  // (a sale the diary hasn't seen yet is recorded first; a pet never sold has no ownerSince and shows all;
  // a memory that can't be read shows nothing older than now)
  const mem = await memoryForOwner(id, account).catch(() => null);
  const since = mem ? (mem.ownerSince ?? 0) : Date.now();
  return NextResponse.json({ day, letter: letter && (letter.at ?? 0) >= since ? letter : null, past: past.filter((l) => l.day !== day && (l.at ?? 0) >= since) }, { headers: { "Cache-Control": "private, no-store" } });
}
