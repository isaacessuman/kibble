import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { makeLink, telegramConfigured } from "@/lib/telegram";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT;

/* POST with "Authorization: Bearer <owner token>" → a one-time Telegram link that subscribes the chat that
   opens it to this pet's letters, as this owner (good for half an hour). Letters are private: only the
   owner may get them, and only while the account still owns the pet (lib/telegram.ts chatOwns). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  if (!telegramConfigured() || !BOT) return NextResponse.json({ error: "The Telegram bot is not switched on" }, { status: 503 });
  try {
    await rateLimit("tglink", callerIp(req), 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let accountId: string;
  try {
    accountId = (await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id)).accountId;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can get its letters" }, { status: 403 });
  }
  const code = await makeLink(id, accountId);
  return NextResponse.json({ url: `https://t.me/${BOT}?start=${id}-${code}` }, { headers: { "Cache-Control": "private, no-store" } });
}
