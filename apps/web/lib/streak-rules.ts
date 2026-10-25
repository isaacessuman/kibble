import type { CareDay } from "./care-rules";

/* The streak (Phase 4, design A: the flame calendar). A day counts when the pet was fed or its owner
   talked to it. One missed day a week is forgiven (a "freeze"), so a busy Tuesday doesn't wipe out a
   month. Rewards are looks you earn and can never buy: they change nothing in Predict or Trade. */

export const STREAK_REWARDS = [
  { at: 7, sku: "streak-bandana", name: "Streak bandana" },
  { at: 30, sku: "streak-collar", name: "Golden collar" },
] as const;

/** Monday-based week number of a YYYY-MM-DD day, for the one-freeze-a-week rule. */
const weekOf = (day: string) => Math.floor((Date.parse(`${day}T00:00:00Z`) / 86_400_000 + 3) / 7);

export type StreakInfo = {
  streak: number;
  /** today already counted */
  today: boolean;
  best: number;
  /** days forgiven inside the current streak */
  frozen: string[];
  /** the last 7 days, oldest first: cared, missed, frozen or today-to-do */
  week: Array<{ day: string; state: "cared" | "missed" | "frozen" | "todo" }>;
  /** the last 30 days, oldest first */
  month: Array<{ day: string; cared: boolean }>;
  next: { at: number; sku: string; name: string; left: number } | null;
};

/** Work the streak out from the care log's days (oldest first, the last one today). */
export function streakFrom(days: CareDay[]): StreakInfo {
  const n = days.length;
  const today = n > 0 && days[n - 1].care;
  // walk back from today (or from yesterday, if today isn't done yet): count care days, forgive one gap a week
  let streak = 0;
  const frozen: string[] = [];
  const usedWeeks = new Set<number>();
  for (let i = today ? n - 1 : n - 2; i >= 0; i--) {
    const d = days[i];
    if (d.care) { streak++; continue; }
    const w = weekOf(d.day);
    // a freeze only bridges a single missed day between two care days
    // (yesterday counts too while today is still to play: caring today keeps the streak alive)
    const bridged = streak > 0 || (!today && i === n - 2);
    if (bridged && !usedWeeks.has(w) && i > 0 && days[i - 1].care) { usedWeeks.add(w); frozen.push(d.day); continue; }
    break;
  }
  let best = 0, run = 0;
  for (const d of days) { run = d.care ? run + 1 : 0; best = Math.max(best, run); }
  best = Math.max(best, streak);
  const frozenSet = new Set(frozen);
  const week = days.slice(-7).map((d, i, a) => ({ day: d.day, state: (d.care ? "cared" : frozenSet.has(d.day) ? "frozen" : i === a.length - 1 ? "todo" : "missed") as StreakInfo["week"][number]["state"] }));
  const month = days.slice(-30).map((d) => ({ day: d.day, cared: d.care }));
  const goal = STREAK_REWARDS.find((r) => streak < r.at);
  return { streak, today, best, frozen, week, month, next: goal ? { at: goal.at, sku: goal.sku, name: goal.name, left: goal.at - streak } : null };
}
