import "server-only";
import { loadMemory, type PetMemory } from "./store";
import { deleteDoc, getDoc, insertDoc } from "./db";
import { isHungerNote } from "./care-rules";
import { PETS, brainForPets, forget } from "./near";

/* Streaks and the week. A day counts when the owner talked to the pet or someone fed it. Three
   days running earns bonus XP, paid once per streak milestone through the brain's restricted key.
   The weekly report is read from the diary: thoughts, feeders, earnings, duels. */

const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY);
export const STREAK_XP = 15;

export type Week = {
  streak: number;
  /** today counted already */
  today: boolean;
  thoughts: number;
  fedBy: string[];
  feeds: number;
  earnedLines: number;
  duels: { won: number; lost: number };
  letters: number;
  bonusDue: boolean;
};

const ownerTurn = (c: string) => !/^\[/.test(c);

/** Days with activity, newest first, as day indexes. */
export function activeDays(m: PetMemory): Set<number> {
  const days = new Set<number>();
  for (const x of m.messages) if (x.role === "user" && ownerTurn(x.content)) days.add(dayOf(x.at));
  for (const e of m.events) if (e.kind === "fed" && !isHungerNote(e.text)) days.add(dayOf(e.at));
  return days;
}

export function streakOf(m: PetMemory, now = Date.now()): { streak: number; today: boolean } {
  const days = activeDays(m);
  const today = dayOf(now);
  const start = days.has(today) ? today : days.has(today - 1) ? today - 1 : null;
  if (start === null) return { streak: 0, today: false };
  let n = 0;
  for (let d = start; days.has(d); d--) n++;
  return { streak: n, today: days.has(today) };
}

const feederOf = (text: string) => text.match(/^(\S+) fed you/)?.[1] ?? text.match(/fed by (\S+)/)?.[1] ?? null;

export async function weekOf(petId: string): Promise<Week> {
  const m = await loadMemory(petId);
  const since = Date.now() - 7 * DAY;
  const recent = m.events.filter((e) => e.at >= since && !isHungerNote(e.text));
  const fedBy = Array.from(new Set(recent.filter((e) => e.kind === "fed").map((e) => feederOf(e.text)).filter((x): x is string => !!x)));
  const duels = recent.filter((e) => e.kind === "duel");
  const { streak, today } = streakOf(m);
  const bonusDue = streak > 0 && streak % 3 === 0 && !(await getDoc(streakClaim(petId, streak, today)).catch(() => null));
  return {
    streak,
    today,
    thoughts: m.messages.filter((x) => x.role === "assistant" && x.at >= since).length,
    fedBy,
    feeds: recent.filter((e) => e.kind === "fed").length,
    earnedLines: recent.filter((e) => e.kind === "paid" || (e.kind === "job" && /paid|bounty|hired/.test(e.text))).length,
    duels: { won: duels.filter((e) => /^You beat|won the|beat your owner/.test(e.text)).length, lost: duels.filter((e) => /^You lost/.test(e.text)).length },
    letters: 0,
    bonusDue,
  };
}

/** One claim per milestone of one streak: the day the streak began is in the key, so a new streak earns its
    3-day bonus again after a broken one (5 Nov scan: keyed by length alone, it paid once per pet, ever). */
const streakClaim = (petId: string, streak: number, today: boolean) => `misc-streak-${petId}-${dayOf(Date.now()) - (today ? 0 : 1) - streak + 1}-${streak}`;

/** Pay the streak bonus once per milestone (3, 6, 9 days…). Returns the XP paid, or 0. */
export async function payStreakBonus(petId: string): Promise<number> {
  const m = await loadMemory(petId);
  const { streak, today } = streakOf(m);
  if (streak === 0 || streak % 3 !== 0) return 0;
  const claim = streakClaim(petId, streak, today);
  if (!(await insertDoc(claim, "misc", { at: Date.now() }).catch(() => false))) return 0;
  try {
    await brainForPets().call(PETS, "add_xp", { pet_id: petId, xp: STREAK_XP }, { gas: "30 Tgas" });
    forget(`pet:${petId}`);
    return STREAK_XP;
  } catch (e) {
    // refused by the contract: not paid, so the claim goes back and the next look pays it. Any other error (a
    // timeout) may have landed: the claim stays, so the bonus is never paid twice (5 Nov scan)
    if (/panicked|Exceeded|NotEnoughBalance|InvalidAccessKey/i.test(e instanceof Error ? e.message : String(e))) await deleteDoc(claim).catch(() => undefined);
    return 0;
  }
}
