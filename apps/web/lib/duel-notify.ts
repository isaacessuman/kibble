import "server-only";
import { insertDoc } from "./db";
import { getPetView } from "./near";
import type { Duel } from "./arena";
import { chatOwns, sendChallengePing, subscriptions, telegramConfigured } from "./telegram";

/* Tell the challenged pet's owner in Telegram, once per duel and chat: right after a challenge is sent
   (POST /api/duel/notify), and from the hourly round for any the site didn't see (house challenges).
   Private like letters: only a chat whose recorded owner still owns the pet. */
export async function notifyChallenge(duel: Duel): Promise<number> {
  if (!telegramConfigured() || duel.status !== "open") return 0;
  const subs = (await subscriptions()).filter(([, s]) => s.pets.includes(duel.pet_b));
  if (!subs.length) return 0;
  const [a, b] = await Promise.all([getPetView(duel.pet_a), getPetView(duel.pet_b)]);
  if (!a || !b) return 0;
  let sent = 0;
  for (const [chatId, sub] of subs) {
    if (!(await chatOwns(sub, duel.pet_b))) continue;
    // first writer wins: two rounds at once can't send it twice
    if (!(await insertDoc(`misc-challengeping-${duel.id}-${chatId}`, "misc", { at: Date.now() }).catch(() => false))) continue;
    if (await sendChallengePing(chatId, { duelId: duel.id, from: a.name, fromLevel: a.level, to: b.name, stake: duel.stake })) sent++;
  }
  return sent;
}
