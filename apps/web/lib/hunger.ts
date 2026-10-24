import "server-only";
import { getDoc, putDoc } from "./db";
import { getPetsPage, getTotalPets, type PetView } from "./near";
import { fromView } from "./live";
import { formsIndex, settleForm, snapshot } from "./care";
import { sendPing, subscriptions, telegramConfigured } from "./telegram";
import { tickSavings } from "./savings";
import { oddsTick } from "./odds-ops";
import { expireStaleChallenges } from "./arena";

/* The hourly check. It moves the savings cycle along (lib/savings.ts), then for every pet it notes a hungry or asleep day in the care log and lets a pet
   that reached level 5 grow up. For pets someone follows on Telegram it sends the hunger ping:
   the pet's hungry clip and a line in its own voice, with Feed and Say hi buttons. One ping per
   hungry spell: it waits until the pet has been fed again before it can ask again, and never more
   than once in PING_GAP. */

const PING_GAP = 12 * 60 * 60 * 1000;
type Mark = { at: number };

export async function checkHunger(now = Date.now()): Promise<{ looked: number; hungry: number; pinged: number; grew: number; savings: string; odds: string; expired: number }> {
  // the savings cycle first: a jar that pays out can wake a pet before its hunger is counted
  const savings = await tickSavings().catch((e) => `tick failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`);
  const total = await getTotalPets().catch(() => 0);
  const views: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) views.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
  const byId = new Map(views.map((v) => [v.id, v]));
  const grown = await formsIndex().catch(() => ({} as Record<string, string>));
  let hungry = 0, grew = 0;
  for (const v of views) {
    if (v.mood === "hungry" || v.mood === "asleep") {
      if (v.mood === "hungry") hungry++;
      await snapshot(v.id, v.mood, now).catch(() => undefined);
    }
    if (v.level >= 5 && !grown[v.id] && (await settleForm(fromView(v)).catch(() => null))) grew++;
  }
  let pinged = 0;
  if (telegramConfigured()) {
    const subs = await subscriptions();
    for (const [chatId, sub] of Object.entries(subs.chats)) {
      for (const petId of sub.pets) {
        const v = byId.get(petId);
        if (!v || v.mood !== "hungry") continue;
        const key = `misc-hungerping-${chatId}-${petId}`;
        const mark = await getDoc<Mark>(key).catch(() => null);
        // a new hungry spell only: fed since the last ping, and not within the gap
        if (mark && (now - mark.at < PING_GAP || v.last_fed_at / 1e6 <= mark.at)) continue;
        if (await sendPing(chatId, v)) {
          await putDoc(key, "misc", { at: now }).catch(() => undefined);
          pinged++;
        }
      }
    }
  }
  const odds = await oddsTick(now).catch((e: unknown) => `odds failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`);
  const expired = await expireStaleChallenges(now).catch(() => 0);
  return { looked: views.length, hungry, pinged, grew, savings, odds, expired };
}
