import "server-only";
import { insertDoc } from "./db";
import { getPetView } from "./near";
import { getArenaFeeBps, readDuelTranscript, type Duel } from "./arena";
import { chatOwns, sendChallengePing, sendDuelLive, sendDuelResult, subscriptions, telegramConfigured } from "./telegram";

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

const nearOf = (y: bigint) => (Number(y / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

/** Both owners hear when their pet's duel goes live, and again with the result: once each per duel and chat. */
export async function notifyDuel(duel: Duel): Promise<number> {
  if (!telegramConfigured()) return 0;
  if (duel.status === "open") return notifyChallenge(duel);
  if (duel.status !== "accepted" && duel.status !== "settled") return 0;
  const subs = (await subscriptions()).filter(([, s]) => s.pets.includes(duel.pet_a) || s.pets.includes(duel.pet_b));
  if (!subs.length) return 0;
  const t = duel.status === "settled" ? await readDuelTranscript(duel.id).catch(() => null) : null;
  if (duel.status === "settled" && !t) return 0;
  // a result is news for six hours, not forever (a viewer opening an old duel must not re-announce it)
  if (t && Date.now() - t.settledAt > 6 * 3_600_000) return 0;
  const [a, b] = t ? [t.pets.a, t.pets.b] : await Promise.all([getPetView(duel.pet_a), getPetView(duel.pet_b)]);
  if (!a || !b) return 0;
  let sent = 0;
  for (const [chatId, sub] of subs) {
    for (const side of ["a", "b"] as const) {
      const petId = side === "a" ? duel.pet_a : duel.pet_b;
      if (!sub.pets.includes(petId) || !(await chatOwns(sub, petId))) continue;
      const mine = side === "a" ? a : b, other = side === "a" ? b : a;
      const what = t ? "result" : "live";
      if (!(await insertDoc(`misc-duel${what}ping-${duel.id}-${chatId}-${side}`, "misc", { at: Date.now() }).catch(() => false))) continue;
      const ok = t
        ? await sendDuelResult(chatId, { duelId: duel.id, mine: mine.name, other: other.name, outcome: t.referee.winner === "draw" ? "draw" : t.referee.winner === side ? "won" : "lost", answer: t.riddle.answer, winnings: nearOf(2n * BigInt(duel.stake) - (BigInt(duel.stake) * BigInt(await getArenaFeeBps().catch(() => 1000))) / 10_000n) })
        : await sendDuelLive(chatId, { duelId: duel.id, mine: mine.name, other: other.name });
      if (ok) sent++;
    }
  }
  return sent;
}
