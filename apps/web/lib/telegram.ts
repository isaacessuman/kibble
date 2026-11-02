import "server-only";
import { randomBytes } from "node:crypto";
import { deleteDoc, getDoc, insertDoc, listPrefix, putDoc } from "./db";
import { PETS, getPetView, near, type PetView } from "./near";
import { fromView } from "./live";
import { IDLE_CLIPS } from "./motion";
import { dailyLetter, today } from "./letter";

/* The Telegram bot: a thin wrapper that delivers the daily letter. An owner subscribes by opening
   the one-time link from the pet's letter page, t.me/<bot>?start=<petId>-<code>; the webhook (app/api/telegram) records the chat and the pet, and
   the town clock sends every subscriber their pets' letters after the daily round. Each chat is
   its own record (`tgchat-<id>`: its pets and its price alerts), so two chats writing at once
   never overwrite each other, and the number of chats is capped so a crowd of groups can't
   stretch the hourly and daily rounds. */

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";
const LEGACY_SUBS = "misc-telegram-subs";
const LEGACY_ALERTS = "misc-odds-alerts";
const MAX_PETS = 5;
export const MAX_CHATS = 5000;
/** Group chats (negative ids) are capped on their own: anyone can make many groups, but each private
    chat is a real Telegram account, and a paying buyer always gets in (round-4 audit). */
const MAX_GROUPS = 100;

export const telegramConfigured = () => Boolean(TOKEN);
export type ChatAlert = { market: string; outcome: number; dir: "u" | "d"; pct: number; at: number };
/** `owners`: for each pet, the account that proved it owns the pet when this chat subscribed (a one-time
    link from the owner's page, or the Stars adoption itself). Letters are private (Isaac, 30 Oct): a pet
    writes to a chat only while that account still owns it. `relinked`: the chat was told once that
    subscriptions from before this need the owner's link. */
export type Chat = { pets: string[]; name?: string; since: number; alerts?: ChatAlert[]; owners?: Record<string, string>; relinked?: boolean };
const chatKey = (chatId: string) => `tgchat-${chatId}`;

/** Any Bot API method; the parsed `result`, or throws with Telegram's description. */
export async function tgApi<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
  if (!TOKEN) throw new Error("The bot is not configured");
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!j.ok) throw new Error(j.description ?? `Telegram ${method} failed`);
  return j.result as T;
}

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

/** Move the old shared documents (one for every subscription, one for every alert) into one record per chat, once. */
async function migrate(): Promise<void> {
  const subs = await getDoc<{ chats?: Record<string, { pets: string[]; name?: string; since: number }> }>(LEGACY_SUBS).catch(() => null);
  const alerts = await getDoc<{ alerts?: Array<ChatAlert & { chat: string }> }>(LEGACY_ALERTS).catch(() => null);
  const chats = Object.entries(subs?.chats ?? {});
  const pending = alerts?.alerts ?? [];
  if (!chats.length && !pending.length) return;
  const all = new Map<string, Chat>(chats.map(([id, c]) => [id, { ...c }]));
  for (const a of pending) {
    const c = all.get(a.chat) ?? { pets: [], since: a.at };
    c.alerts = [...(c.alerts ?? []), { market: a.market, outcome: a.outcome, dir: a.dir, pct: a.pct, at: a.at }];
    all.set(a.chat, c);
  }
  // a chat already moved (insert refused) is fine; a store error is not: then the old documents stay
  // as they are and the move is tried again on the next read, so no subscription is ever lost
  for (const [id, c] of all) {
    try {
      await insertDoc(chatKey(id), "misc", c);
    } catch {
      return;
    }
  }
  await putDoc(LEGACY_SUBS, "misc", { chats: {}, migrated: Date.now() });
  await putDoc(LEGACY_ALERTS, "misc", { alerts: [], migrated: Date.now() });
}

/** Every chat the bot writes to, with its record. */
export async function subscriptions(): Promise<Array<[string, Chat]>> {
  await migrate().catch(() => undefined);
  const rows = await listPrefix<Chat>("tgchat-", MAX_CHATS).catch(() => [] as Array<{ key: string; data: Chat }>);
  return rows.map((r) => [r.key.slice("tgchat-".length), r.data]);
}

export const chatOf = async (chatId: string) => {
  await migrate().catch(() => undefined);
  return getDoc<Chat>(chatKey(chatId)).catch(() => null);
};
export const saveChat = (chatId: string, chat: Chat) => putDoc(chatKey(chatId), "misc", chat);

/** A new chat may join only while there is room (a paying buyer always may). */
export async function chatOrNew(chatId: string, paid = false): Promise<Chat | null> {
  const have = await chatOf(chatId);
  if (have) return have;
  if (!paid) {
    const all = await subscriptions();
    if (chatId.startsWith("-") ? all.filter(([id]) => id.startsWith("-")).length >= MAX_GROUPS : all.length >= MAX_CHATS) return null;
  }
  return { pets: [], since: Date.now() };
}

/** Subscribe a chat to a pet's letters: the pet's name, "no pet", or "full" when the bot has no room for another chat. */
export async function subscribe(chatId: string, petId: string, name: string | undefined, paid: boolean, owner: string): Promise<string | { error: "no pet" | "full" }> {
  const pet = await getPetView(petId).catch(() => null);
  if (!pet) return { error: "no pet" };
  const cur = await chatOrNew(chatId, paid);
  if (!cur) return { error: "full" };
  if (!cur.pets.includes(petId)) cur.pets = [...cur.pets, petId].slice(-MAX_PETS);
  cur.owners = { ...(cur.owners ?? {}), [petId]: owner };
  if (name) cur.name = name;
  await saveChat(chatId, cur);
  return pet.name;
}

export async function unsubscribe(chatId: string): Promise<void> {
  const cur = await chatOf(chatId);
  // price alerts outlive the letters; with neither left, the record goes
  if (cur?.alerts?.length) await saveChat(chatId, { ...cur, pets: [] });
  else await deleteDoc(chatKey(chatId));
}

/** Whether a chat may read a pet's letters now: the account it subscribed with still owns the pet. */
export async function chatOwns(chat: Chat, petId: string): Promise<boolean> {
  const owner = chat.owners?.[petId];
  if (!owner) return false;
  return (await near().view(PETS, "is_owner", { pet_id: petId, account_id: owner }).catch(() => false)) === true;
}

/* One-time Telegram links: the owner's page asks for one (/api/pet/ID/telegram-link) and opens
   t.me/<bot>?start=<petId>-<code>; the bot accepts the code once, within half an hour, for that pet. */
const linkKey = (code: string) => `misc-tglink-${code}`;
export async function makeLink(petId: string, accountId: string): Promise<string> {
  const code = randomBytes(12).toString("hex");
  await putDoc(linkKey(code), "misc", { petId, accountId, exp: Date.now() + 30 * 60_000 });
  return code;
}
/** The account a link vouches for, once: null when unknown, used, expired or for another pet. */
export async function takeLink(petId: string, code: string): Promise<string | null> {
  if (!/^[0-9a-f]{24}$/.test(code)) return null;
  const l = await getDoc<{ petId: string; accountId: string; exp: number }>(linkKey(code)).catch(() => null);
  if (!l || l.petId !== petId || l.exp < Date.now()) return null;
  if (!(await insertDoc(`misc-tglink-used-${code}`, "misc", { at: Date.now() }).catch(() => false))) return null;
  return l.accountId;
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

const LINES = [
  (n: number) => `My bowl is down to ${n} kibble and my tummy is talking. Could you feed me today?`,
  (n: number) => `Only ${n} kibble left in my bowl. I am being brave about it, but a snack would help.`,
  (n: number) => `I counted my kibble: ${n}. That is not very many. Could you come by with a meal?`,
];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The hunger ping: the pet's hungry clip, a line in its own voice, and two buttons. Falls back to
    a plain message with the same buttons when Telegram will not take the clip. */
export async function sendPing(chatId: string | number, view: PetView, jarNear?: number): Promise<boolean> {
  if (!TOKEN) return false;
  const caption = `<b>${esc(view.name)}</b>\n${LINES[Number(view.id) % LINES.length](view.kibble)}${jarNear ? `\nThere is ${jarNear.toFixed(2)} NEAR in my jar: say the word and I top the bowl up myself.` : ""}`;
  const rows = [[{ text: `Feed ${view.name}`, url: `${SITE}/pet/${view.id}?feed=1` }]];
  if (jarNear) rows.push([{ text: "Top up from the jar", url: `${SITE}/pet/${view.id}/errands?do=unsave` }]);
  rows.push([{ text: "Say hi", url: `${SITE}/pet/${view.id}` }]);
  const reply_markup = { inline_keyboard: rows };
  const clip = clipFor(view);
  if (clip) {
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendAnimation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, animation: clip, caption, parse_mode: "HTML", reply_markup }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (r?.ok) return true;
  }
  return sendTelegram(chatId, caption, { parse_mode: "HTML", reply_markup });
}

/** A challenge at a pet this chat owns: who, the stake, and one button that opens the duel inside Telegram
    (a web_app button, so the Mini App's wallet and duel key are there); a plain link where Telegram won't
    take one (groups). */
export async function sendChallengePing(chatId: string | number, c: { duelId: number; from: string; fromLevel: number; to: string; stake: string }): Promise<boolean> {
  if (!TOKEN) return false;
  const near = (Number(BigInt(c.stake) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");
  const text = `<b>${esc(c.from)} wants a riddle duel with ${esc(c.to)}</b>\nLevel ${c.fromLevel} · each puts in ${near} NEAR. Accept and watch it live: the riddle, both answers and the verdict, step by step.`;
  const url = `${SITE}/duel/${c.duelId}`;
  if (await sendTelegram(chatId, text, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Accept and watch live", web_app: { url } }]] } })) return true;
  return sendTelegram(chatId, text, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Accept and watch live", url }]] } });
}

/** A duel this chat's pet is in has started: one tap to watch it live. */
export async function sendDuelLive(chatId: string | number, c: { duelId: number; mine: string; other: string }): Promise<boolean> {
  if (!TOKEN) return false;
  const text = `<b>${esc(c.mine)} vs ${esc(c.other)} is live</b>\nThe riddle is being drawn on NEAR. Watch both answers and the verdict as they happen.`;
  const url = `${SITE}/duel/${c.duelId}`;
  if (await sendTelegram(chatId, text, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Watch live", web_app: { url } }]] } })) return true;
  return sendTelegram(chatId, text, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Watch live", url }]] } });
}

/** A duel this chat's pet was in has settled: the share card, who won, and the replay. */
export async function sendDuelResult(chatId: string | number, c: { duelId: number; mine: string; other: string; outcome: "won" | "lost" | "draw"; answer: string; winnings: string | null }): Promise<boolean> {
  if (!TOKEN) return false;
  const head = c.outcome === "won" ? `${esc(c.mine)} won!` : c.outcome === "lost" ? `${esc(c.other)} beat ${esc(c.mine)}` : `${esc(c.mine)} and ${esc(c.other)} drew`;
  const caption = `<b>${head}</b>\nThe answer was “${esc(c.answer)}”.${c.outcome === "won" && c.winnings ? ` +${c.winnings} NEAR into ${esc(c.mine)}'s bowl.` : c.outcome === "draw" ? " Both stakes went back." : ""}`;
  const url = `${SITE}/duel/${c.duelId}`;
  const reply_markup = { inline_keyboard: [[{ text: "Watch the replay", url }], [{ text: "Rematch", url: `${SITE}/arena` }]] };
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, photo: `${url}/opengraph-image`, caption, parse_mode: "HTML", reply_markup }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (r?.ok) return true;
  return sendTelegram(chatId, caption, { parse_mode: "HTML", reply_markup });
}

/** Send today's letter for every subscribed pet, once per chat and pet per day. */
/** The day's letters, as many as fit in `budgetMs` (each may be written by the model first); `done` once
    every subscribed owner has theirs. Each letter is marked sent, so the next step carries on. */
export async function sendLetters(budgetMs = 35_000): Promise<{ sent: number; skipped: number; done: boolean }> {
  if (!TOKEN) return { sent: 0, skipped: 0, done: true };
  const t0 = Date.now();
  const day = today();
  let sent = 0, skipped = 0;
  for (const [chatId, sub] of await subscriptions()) {
    if (Date.now() - t0 > budgetMs) return { sent, skipped, done: false };
    // letters are private: a subscription from before 30 Oct has no proven owner, so it is told once how to relink
    if (sub.pets.some((id) => !sub.owners?.[id]) && !sub.relinked) {
      await sendTelegram(chatId, `Pet letters are private now: only a pet's owner gets them. To keep yours coming, open your pet's page at ${SITE}, sign in, and tap "Get it on Telegram".`).catch(() => false);
      await saveChat(chatId, { ...sub, relinked: true }).catch(() => undefined);
    }
    for (const petId of sub.pets) {
      if (Date.now() - t0 > budgetMs) return { sent, skipped, done: false };
      const mark = `misc-telegram-sent-${chatId}-${petId}-${day}`;
      if (await getDoc(mark).catch(() => null)) { skipped++; continue; }
      if (!(await chatOwns(sub, petId))) { skipped++; continue; }
      const [pet, letter] = await Promise.all([getPetView(petId).catch(() => null), dailyLetter(petId, day)]);
      if (!pet || !letter) { skipped++; continue; }
      // claimed before sending: a step cut off mid-send (the ~60 s limit) must not send it again next step
      if (!(await insertDoc(mark, "misc", { at: Date.now(), sending: true }).catch(() => false))) { skipped++; continue; }
      if (await sendLetter(chatId, pet, letter.text, day)) {
        await putDoc(mark, "misc", { at: Date.now() }).catch(() => undefined);
        sent++;
      } else {
        await deleteDoc(mark).catch(() => undefined); // not sent: the next step tries again
        skipped++;
      }
    }
  }
  return { sent, skipped, done: true };
}
