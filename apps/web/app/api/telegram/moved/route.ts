import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";

/* The old bot (@KibbleLettersBot) after the move: its webhook points here, and every message gets
   one reply saying where Kibble lives now, with a button that opens the new bot and carries the same
   /start argument (a pet number or an alert), so following a pet still takes one tap. */

const OLD = process.env.TELEGRAM_OLD_BOT_TOKEN;
const NEW = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";

const ok = (given: string | null) => {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
};

type Update = { message?: { chat: { id: number }; text?: string } };

export async function POST(req: Request) {
  if (!OLD) return NextResponse.json({ error: "The old bot is not configured" }, { status: 503 });
  if (!ok(req.headers.get("x-telegram-bot-api-secret-token"))) return NextResponse.json({ error: "Not Telegram" }, { status: 403 });
  const msg = ((await req.json().catch(() => ({}))) as Update).message;
  if (!msg) return NextResponse.json({ ok: true });
  const [cmd, arg] = (msg.text ?? "").trim().split(/\s+/, 2);
  const start = cmd?.toLowerCase().startsWith("/start") && arg && /^[\w-]{1,64}$/.test(arg) ? `?start=${arg}` : "";
  await fetch(`https://api.telegram.org/bot${OLD}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: msg.chat.id,
      text: `Kibble has moved to @${NEW}. Letters, hunger pings, alerts and the game itself all live there now. Tap below and press Start to carry on.`,
      reply_markup: { inline_keyboard: [[{ text: `Open @${NEW}`, url: `https://t.me/${NEW}${start}` }]] },
    }),
  }).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
