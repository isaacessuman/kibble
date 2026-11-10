import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { memoryForOwner } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET with "Authorization: Bearer <owner token>" → the pet's recent conversation, owner chat included.
   Chats are private (lib/chat-privacy.ts): the public page shows only the town's lines. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("history", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  let account: string;
  try {
    account = (await requireOwner(token, id)).accountId;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can read this chat" }, { status: 403 });
  }
  // a sale the diary hasn't seen yet is recorded first, so the buyer never reads the old owner's chats
  const memory = await memoryForOwner(id, account);
  // only what was said since this owner got the pet: the old owner's chats stay theirs. Past prices aren't shown
  // (the page dropped them on 1 Nov; 5 Nov scan: this said "-$0.004" on every reply, free ones included)
  const history = memory.messages
    .filter((m) => !memory.ownerSince || m.at >= memory.ownerSince)
    .slice(-12)
    .filter((m) => !m.content.startsWith("[asleep]"))
    .map((m) => ({ from: m.role === "user" ? ("you" as const) : ("pet" as const), text: m.content, cost: m.role === "assistant" && (m.verified === false || m.cost === "0") ? "free, unproven" : undefined, chatId: m.role === "assistant" ? m.chatId : undefined , ...(m.sealed ? { sealed: true } : {})}));
  return NextResponse.json({ history }, { headers: { "Cache-Control": "private, no-store" } });
}
