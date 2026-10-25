/* Weekly rivalries (Phase 4, design A). Each Monday pets are paired with one of similar level; all
   week, care earns points: a meal, a chat with the owner, a riddle cracked. Daily caps keep it about
   showing up, not about spending: no amount of NEAR buys more than three meal points a day. The
   prize is the rivalry ribbon, a look you can't buy. Nothing here touches Predict or Trade. */

export const POINTS = { meal: 1, chat: 1, riddle: 3 } as const;
export const DAILY_CAP = { meal: 3, chat: 3 } as const;

/** The Monday (UTC, YYYY-MM-DD) that starts the week holding `t`. */
export function mondayOf(t: number): string {
  const d = new Date(t);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** Pair pets of similar level: sort by level (then id) and pair neighbours. An odd pet out sits the week out. */
export function pairByLevel(pets: Array<{ id: string; level: number }>): { pairs: Array<[string, string]>; bye: string | null } {
  const sorted = [...pets].sort((a, b) => b.level - a.level || Number(a.id) - Number(b.id));
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i + 1 < sorted.length; i += 2) pairs.push([sorted[i].id, sorted[i + 1].id]);
  return { pairs, bye: sorted.length % 2 ? sorted[sorted.length - 1].id : null };
}

export type Tally = { meals: number; chats: number; riddles: number; points: number };

/** Points from per-day counts, with the daily caps applied. */
export function tally(days: Record<string, { meals?: number; chats?: number }>, riddlesCracked: number): Tally {
  let meals = 0, chats = 0;
  for (const d of Object.values(days)) {
    meals += Math.min(DAILY_CAP.meal, d.meals ?? 0);
    chats += Math.min(DAILY_CAP.chat, d.chats ?? 0);
  }
  return { meals, chats, riddles: riddlesCracked, points: meals * POINTS.meal + chats * POINTS.chat + riddlesCracked * POINTS.riddle };
}
