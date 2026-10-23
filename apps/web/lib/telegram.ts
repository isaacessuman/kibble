import "server-only";
import { getDoc, putDoc } from "./db";
import { getPetView, type PetView } from "./near";
import { fromView } from "./live";
import { IDLE_CLIPS } from "./motion";
import { dailyLetter, today } from "./letter";

/* The Telegram bot: a thin wrapper that delivers the daily letter. People subscribe by opening
   t.me/<bot>?start=<petId>; the webhook (app/api/telegram) records the chat and the pet, and
   the town clock sends every subscriber their pets' letters after the daily round. One index
   document holds every subscription; it is small (a chat id and a few pet ids per person). */

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.netlify.app";
const INDEX = "misc-telegram-subs";
const MAX_PETS = 5;

export const telegramConfigured = () => Boolean(TOKEN);
export type Subs = { chats: Record<string, { pets: string[]; name?: string; since: number }> };

export async function sendTelegram(chatId: string | number, text: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  if (!TOKEN) return false;
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: false, ...extra }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  return Boolean(r?.ok);
}

export async function subscriptions(): Promise<Subs> {
  return (await getDoc<Subs>(INDEX).catch(() => null)) ?? { chats: {} };
}

/** Subscribe a chat to a pet's letters; returns the pet's name, or null when there is no such pet. */
export async function subscribe(chatId: string, petId: string, name?: string): Promise<string | null> {
  const pet = await getPetView(petId).catch(() => null);
  if (!pet) return null;
  const subs = await subscriptions();
  const cur = subs.chats[chatId] ?? { pets: [], since: Date.now() };
  if (!cur.pets.includes(petId)) cur.pets = [...cur.pets, petId].slice(-MAX_PETS);
  if (name) cur.name = name;
  subs.chats[chatId] = cur;
  await putDoc(INDEX, "misc", subs);
  return pet.name;
}

export async function unsubscribe(chatId: string): Promise<void> {
  const subs = await subscriptions();
  delete subs.chats[chatId];
  await putDoc(INDEX, "misc", subs);
}

/** The letter as a Telegram message, with the links a reader wants. */
export function letterMessage(pet: { id: string; name: string }, text: string, day: string) {
  return `✉️ A letter from ${pet.name} · ${day}\n\n${text}\n\nRead it with the picture: ${SITE}/pet/${pet.id}/letter\nFeed or talk: ${SITE}/pet/${pet.id}`;
}

/** The pet's own living loop for its mood (the same clips the site plays), or null when it has none. */
function clipFor(view: PetView): string | null {
  const pet = fromView(view);
  const slug = `${pet.species}-${pet.mood === "content" ? "fed" : pet.mood}`;
  return IDLE_CLIPS.has(slug) ? `${SITE}/pets/live/${slug}.mp4` : null;
}

/** Deliver a letter as the pet itself: its live clip, moving, with the letter as the caption. A letter
    too long for a caption (1024 characters) follows the clip as its own message; if Telegram will not
    take the clip, the letter still arrives as plain text. */
export async function sendLetter(chatId: string | number, view: PetView, text: string, day: string): Promise<boolean> {
  const full = letterMessage(view, text, day);
  const clip = clipFor(view);
  if (clip && TOKEN) {
    const fits = full.length <= 1024;
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendAnimation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, animation: clip, caption: fits ? full : `✉️ A letter from ${view.name} · ${day}` }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (r?.ok) return fits ? true : sendTelegram(chatId, full);
  }
  return sendTelegram(chatId, full);
}

/** Send today's letter for every subscribed pet, once per chat and pet per day. */
export async function sendLetters(): Promise<{ sent: number; skipped: number }> {
  if (!TOKEN) return { sent: 0, skipped: 0 };
  const day = today();
  const subs = await subscriptions();
  let sent = 0, skipped = 0;
  for (const [chatId, sub] of Object.entries(subs.chats)) {
    for (const petId of sub.pets) {
      const mark = `misc-telegram-sent-${chatId}-${petId}-${day}`;
      if (await getDoc(mark).catch(() => null)) { skipped++; continue; }
      const [pet, letter] = await Promise.all([getPetView(petId).catch(() => null), dailyLetter(petId, day)]);
      if (!pet || !letter) { skipped++; continue; }
      if (await sendLetter(chatId, pet, letter.text, day)) {
        await putDoc(mark, "misc", { at: Date.now() }).catch(() => undefined);
        sent++;
      } else skipped++;
    }
  }
  return { sent, skipped };
}
