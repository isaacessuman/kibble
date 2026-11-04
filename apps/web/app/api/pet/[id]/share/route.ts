import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { putDoc } from "@/lib/db";
import { memoryForOwner } from "@/lib/store";
import { sharedKey } from "@/lib/card";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* POST {chatId} with "Authorization: Bearer <owner token>": the owner shares one of the pet's replies, which
   its card (/card/ID?m=chatId) may then show to anyone. Chats are private otherwise (lib/chat-privacy.ts). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("share", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const body = ((await req.json().catch(() => null)) ?? {}) as { chatId?: unknown };
  const chatId = typeof body.chatId === "string" ? body.chatId.slice(0, 120) : "";
  if (!chatId) return NextResponse.json({ error: "Which line?" }, { status: 400 });
  let account: string;
  try {
    account = (await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id)).accountId;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can share a line" }, { status: 403 });
  }
  // only a line from this owner's own time with the pet: replies to an earlier owner stay theirs
  const memory = await memoryForOwner(id, account);
  const since = memory.ownerSince ?? 0;
  if (!memory.messages.some((m) => m.role === "assistant" && m.chatId === chatId && (m.at ?? 0) >= since)) return NextResponse.json({ error: "No such line" }, { status: 404 });
  await putDoc(sharedKey(chatId), "misc", { petId: id, at: Date.now() });
  return NextResponse.json({ ok: true, card: `/card/${id}?m=${encodeURIComponent(chatId)}` });
}
