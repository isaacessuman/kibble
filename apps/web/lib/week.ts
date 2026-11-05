import "server-only";
import { loadMemory, type PetMemory } from "./store";
import { deleteDoc, getDoc, insertDoc, putDoc } from "./db";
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
  const seen = streakOf(m);
  const { today } = seen;
  const run = carriedStreak(seen, await getDoc<Run>(runKey(petId)).catch(() => null));
  const streak = run?.streak ?? 0;
  const bonusDue = !!run && streak % 3 === 0 && !(await getDoc(streakClaim(petId, run.start, streak)).catch(() => null));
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
const streakClaim = (petId: string, start: number, streak: number) => `misc-streak-${petId}-${start}-${streak}`;
type Run = { start: number; last: number };
const runKey = (petId: string) => `misc-streak-run-${petId}`;
/** The streak as the memory shows it, carried back to where it really began: the memory keeps only its last
    messages, so a long streak's first days fall out of it and the streak seemed to start later each day,
    with a fresh milestone key every day (5 Nov scan). The run kept per pet remembers the true start. */
export function carriedStreak(seen: { streak: number; today: boolean }, run: Run | null, now = Date.now()): { start: number; end: number; streak: number } | null {
  if (seen.streak === 0) return null;
  const end = dayOf(now) - (seen.today ? 0 : 1);
  let start = end - seen.streak + 1;
  if (run && run.start < start && start <= run.last + 1) start = run.start;
  return { start, end, streak: end - start + 1 };
}

/** Pay the streak bonus once per milestone (3, 6, 9 days…). Returns the XP paid, or 0. */
export async function payStreakBonus(petId: string): Promise<number> {
  const m = await loadMemory(petId);
  const run = carriedStreak(streakOf(m), await getDoc<Run>(runKey(petId)).catch(() => null));
  if (!run) return 0;
  // the run is kept on every thought, so its start survives the memory forgetting it
  await putDoc(runKey(petId), "misc", { start: run.start, last: run.end } satisfies Run).catch(() => undefined);
  const { streak } = run;
  if (streak % 3 !== 0) return 0;
  const claim = streakClaim(petId, run.start, streak);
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
