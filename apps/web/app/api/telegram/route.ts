import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/safe-equal";
import { getPetView } from "@/lib/near";
import { dailyLetter, today } from "@/lib/letter";
import { chatOf, sendLetter, sendTelegram, subscribe, telegramConfigured, unsubscribe } from "@/lib/telegram";
import { rateLimit, validPetId } from "@/lib/ratelimit";
import { addAlert, alertsOf, clearAlerts, parseAlert } from "@/lib/odds-alerts";
import { FOOD_PACKS, PAYSUPPORT, answerPreCheckout, newOrder, onPaid, sendInvoice, supportRequest } from "@/lib/stars";

export const runtime = "nodejs";
export const maxDuration = 60;

/* The Telegram webhook. Telegram posts every message sent to the bot here, with the secret token
   set when the webhook was registered. Commands: /start <petId> subscribes this chat to that
   pet's daily letter, /letter sends today's letters now, /pets lists the subscriptions,
   /stop ends them. Anything else gets the short help. */

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";

const ok = (given: string | null) => {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return safeEqual(given, want);
};

type Paid = { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string };
type Update = {
  message?: { chat: { id: number; first_name?: string }; from?: { id: number }; text?: string; successful_payment?: Paid };
  pre_checkout_query?: { id: string; from: { id: number }; currency: string; total_amount: number; invoice_payload: string };
};

const HELP = `I'm Kibble on Telegram: your pet's daily letter, hunger pings and Kibble Odds alerts.\n\n/start <pet number> to subscribe (for example /start 3)\n/letter to get today's letters now\n/pets to see which pets write to you\n/stop to end the letters\n/alerts to see your Kibble Odds price alerts\n/feed <pet number> to fill a bowl with Telegram Stars (add snack, meal or feast)\n/paysupport for help with a Stars purchase\n\nFind your pet's number on its page at ${SITE}.`;

export async function POST(req: Request) {
  if (!telegramConfigured()) return NextResponse.json({ error: "The bot is not configured" }, { status: 503 });
  if (!ok(req.headers.get("x-telegram-bot-api-secret-token"))) return NextResponse.json({ error: "Not Telegram" }, { status: 403 });
  const update = (await req.json().catch(() => ({}))) as Update;
  // Telegram Stars: approve the payment before Telegram takes the Stars, then deliver once they're taken
  if (update.pre_checkout_query) {
    await answerPreCheckout(update.pre_checkout_query).catch((e) => console.error("stars pre-checkout", e instanceof Error ? e.message : e));
    return NextResponse.json({ ok: true });
  }
  const paid = update.message?.successful_payment;
  if (paid && update.message?.from) {
    const chat = update.message.chat.id;
    const { text } = await onPaid(update.message.from.id, paid);
    if (text) await sendTelegram(chat, text).catch(() => undefined);
    return NextResponse.json({ ok: true });
  }
  const msg = update.message;
  if (!msg?.text) return NextResponse.json({ ok: true });
  const chatId = String(msg.chat.id);
  const [cmd, arg] = msg.text.trim().split(/\s+/, 2);
  const command = cmd.toLowerCase().replace(/@.+$/, "");
  // commands read the chain and /feed writes an order: thirty an hour per Telegram user, and past that
  // the bot stays quiet (a reply per spammed message would only be more work)
  const underCap = await rateLimit("tg-cmd", String(msg.from?.id ?? chatId), 30, 60 * 60 * 1000).then(() => true, () => false);
  if (!underCap) return NextResponse.json({ ok: true });
  try {
    const alert = command === "/start" ? parseAlert(arg ?? "") : null;
    if (alert) {
      await sendTelegram(chatId, await addAlert(chatId, alert));
    } else if (command === "/paysupport" || command === "/terms") {
      const note = msg.text.trim().slice(cmd.length).trim();
      // a few help messages an hour per Telegram user: each is stored and forwarded to the team
      const room = command === "/paysupport" && note && msg.from ? await rateLimit("paysupport", String(msg.from.id), 5, 60 * 60 * 1000).then(() => true, () => false) : false;
      if (command === "/paysupport" && note && msg.from && !room) {
        await sendTelegram(chatId, "The team already has your messages from this hour and will answer here. Send more in an hour if you need to.");
      } else if (command === "/paysupport" && note && msg.from) {
        await supportRequest(msg.from.id, chatId, note);
        await sendTelegram(chatId, "Thanks, the team has your message and will answer here.");
      } else await sendTelegram(chatId, command === "/terms" ? `Stars buy things for your pet on NEAR: a pet with its own NEAR account (made for you), food for its bowl, and looks. We pay the NEAR on chain; every delivery has a NEAR transaction you can check. Food bought with Stars is locked in the bowl for 30 days. Prediction markets and the liquidity pool are never paid with Stars. ${PAYSUPPORT}` : PAYSUPPORT);
    } else if (command === "/feed") {
      const [, petArg, sizeArg] = msg.text.trim().split(/\s+/, 3);
      const pack = FOOD_PACKS.find((p) => p.title.toLowerCase() === (sizeArg ?? "meal").toLowerCase()) ?? FOOD_PACKS[1];
      if (!validPetId(petArg ?? "") || !msg.from) await sendTelegram(chatId, "Which pet? Send /feed and its number, like /feed 3 (or /feed 3 snack, /feed 3 feast).");
      else if (!(await getPetView(petArg).catch(() => null))) await sendTelegram(chatId, `There is no pet #${petArg}.`);
      else {
        try {
          await sendInvoice(chatId, await newOrder(msg.from.id, pack.id, { pet: petArg }));
        } catch (e) {
          await sendTelegram(chatId, e instanceof Error ? e.message : "Couldn't make that invoice.");
        }
      }
    } else if (command === "/alerts") {
      const list = await alertsOf(chatId);
      await sendTelegram(chatId, list.length ? `Your Kibble Odds alerts:\n${list.map((a) => `market ${a.market}, outcome ${a.outcome}: ${a.dir === "u" ? "above" : "below"} ${a.pct}%`).join("\n")}\n\n/clearalerts to remove them.` : "No alerts. Set one from a pet’s page on Kibble Trade.");
    } else if (command === "/clearalerts") {
      await clearAlerts(chatId);
      await sendTelegram(chatId, "All your Kibble Odds alerts are cleared.");
    } else if (command === "/start" || command === "/subscribe") {
      if (!validPetId(arg ?? "")) {
        await sendTelegram(chatId, `Which pet? Send /start followed by its number, like /start 3.\n\n${HELP}`);
      } else {
        const name = await subscribe(chatId, arg, msg.chat.first_name);
        if (typeof name !== "string") await sendTelegram(chatId, name.error === "full" ? "The letter list is full right now. Try again another day." : `There is no pet #${arg}. Check the number on its page at ${SITE}.`);
        else {
          await sendTelegram(chatId, `${name} will write to you every morning after the town's daily round (about 09:00 UTC). Here is today's letter:`);
          const letter = await dailyLetter(arg, today());
          const pet = await getPetView(arg).catch(() => null);
          if (letter && pet) await sendLetter(chatId, pet, letter.text, letter.day);
          else await sendTelegram(chatId, `${name} is still thinking about what to write. Send /letter in a minute.`);
        }
      }
    } else if (command === "/letter" || command === "/today") {
      const pets = (await chatOf(chatId))?.pets ?? [];
      if (pets.length === 0) await sendTelegram(chatId, `No pet writes to you yet. ${HELP}`);
      for (const id of pets.slice(0, 5)) {
        const [pet, letter] = await Promise.all([getPetView(id).catch(() => null), dailyLetter(id, today())]);
        if (pet && letter) await sendLetter(chatId, pet, letter.text, letter.day);
        else if (pet) await sendTelegram(chatId, `${pet.name} is still thinking about what to write. Try again in a minute.`);
      }
    } else if (command === "/pets") {
      const pets = (await chatOf(chatId))?.pets ?? [];
      const names = await Promise.all(pets.map(async (id) => `${(await getPetView(id).catch(() => null))?.name ?? "?"} (#${id})`));
      await sendTelegram(chatId, names.length ? `Writing to you: ${names.join(", ")}.` : `No pet writes to you yet. ${HELP}`);
    } else if (command === "/stop" || command === "/unsubscribe") {
      await unsubscribe(chatId);
      await sendTelegram(chatId, "No more letters. Send /start <pet number> whenever you want them back.");
    } else {
      await sendTelegram(chatId, HELP);
    }
  } catch (e) {
    console.error("telegram", e instanceof Error ? e.message : e);
    await sendTelegram(chatId, "Something went wrong on my side. Try again in a minute.").catch(() => undefined);
  }
  return NextResponse.json({ ok: true });
}

/** GET → whether the bot is configured, for the pet page's letter card. */
export async function GET() {
  return NextResponse.json({ configured: telegramConfigured(), bot: process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? null });
}
