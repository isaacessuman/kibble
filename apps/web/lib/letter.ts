import "server-only";
import { PETS, getPetView, near } from "./near";
import { loadMemory, memoryForOwner } from "./store";
import { getDoc, insertDoc, putDoc } from "./db";
import { writeLetter } from "./brain";
import { feedersOf } from "./stats";
import { careRecord } from "./care";
import type { CareRecord } from "./care-rules";
import type { PetMemory } from "./store";
import type { PetView } from "./near";

/* The daily letter: once a day a pet writes to its owner from its diary, and gasses them up (Isaac,
   2 Nov: "hype pet"). Written on the first request of the day (the page, the Telegram bot or the town
   clock), claimed in the store so a burst of requests buys it once, and kept so every later reader
   gets the same letter. */

export type Letter = { day: string; text: string; at: number; pending?: boolean };

export const today = () => new Date().toISOString().slice(0, 10);
const key = (petId: string, day: string) => `misc-letter-${petId}-${day}`;

/** Today's letter, writing it if nobody has yet. Null when the pet does not exist or the brain is busy. */
export async function dailyLetter(petId: string, day = today()): Promise<Letter | null> {
  const k = key(petId, day);
  const [have, token] = await Promise.all([getDoc<Letter>(k).catch(() => null), (near().view(PETS, "nft_token", { token_id: petId }) as Promise<{ owner_id?: string } | null>).catch(() => null)]);
  // the memory as the current owner may see it: after a sale the old owner's summary and name are sealed
  // (memoryForOwner), and a letter written before the sale was written to them, never handed to the buyer
  const m = token?.owner_id ? await memoryForOwner(petId, token.owner_id) : await loadMemory(petId);
  if (token?.owner_id && m.snapshot?.owner && m.snapshot.owner !== token.owner_id) return null; // not caught up with the sale yet
  if (have?.text && have.at >= (m.ownerSince ?? 0)) return have;
  // claim the day; a claim older than two minutes with no text is a failed attempt, so try again
  const claimed = await insertDoc(k, "misc", { day, at: Date.now(), pending: true, text: "" }).catch(() => false);
  if (!claimed && have && !have.text && Date.now() - have.at < 120_000) return null;
  const pet = await getPetView(petId);
  if (!pet) return null;
  const owner = m.ownerName ?? (token?.owner_id ? token.owner_id.split(".")[0] : undefined);
  // friends who fed it since yesterday (not its owner), named in a thank-you line
  const since = Date.now() - 36 * 60 * 60 * 1000;
  const ownerId = token?.owner_id ?? "";
  const friends = (await feedersOf(petId, since).catch(() => ({ feeders: [] as string[] }))).feeders
    .filter((a) => a !== ownerId && (!/(^|\.)kibble\.near$/.test(a) || /\.(guests|players)\.kibble\.near$/.test(a)))
    .slice(0, 3)
    .map((a) => a.split(".")[0]);
  const care = await careRecord({ id: petId, ageDays: pet.age_days }, m).catch(() => null);
  const text = await writeLetter(pet, m, owner, day, friends, letterFacts(pet, m, care)).catch(() => null);
  if (!text) {
    await putDoc(k, "misc", { day, at: Date.now() - 100_000, pending: true, text: "" }).catch(() => undefined);
    return null;
  }
  const letter: Letter = { day, text, at: Date.now() };
  await putDoc(k, "misc", letter);
  return letter;
}

/** Today's letter if one is written and it is the current owner's (never one written to an earlier owner);
    reading only, nothing is written. */
export async function ownersLetter(petId: string, day = today()): Promise<Letter | null> {
  const have = await getDoc<Letter>(key(petId, day)).catch(() => null);
  if (!have?.text) return null;
  const token = (await near().view(PETS, "nft_token", { token_id: petId }).catch(() => null)) as { owner_id?: string } | null;
  if (!token?.owner_id) return null;
  const m = await memoryForOwner(petId, token.owner_id).catch(() => null);
  if (!m || (m.snapshot?.owner && m.snapshot.owner !== token.owner_id)) return null;
  return have.at >= (m.ownerSince ?? 0) ? have : null;
}

/** The letters of the last `days` days that were written, newest first. Reading only; nothing is written. */
export async function recentLetters(petId: string, days = 7): Promise<Letter[]> {
  const out: Letter[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    const l = await getDoc<Letter>(key(petId, d)).catch(() => null);
    if (l?.text) out.push(l);
  }
  return out;
}

/** The true things a pet can hype its owner about today: a feed streak, days cared for, a duel won
    this week, a job done, a level reached. Only what is real goes in, so the praise is never canned;
    a pet with nothing yet gets told so and hypes the start instead. */
export function letterFacts(pet: Pick<PetView, "level" | "duel_wins" | "duel_losses" | "jobs_done" | "age_days" | "thoughts">, m: Pick<PetMemory, "events">, care: Pick<CareRecord, "days" | "daysCared" | "longestStreak" | "age"> | null): string[] {
  const out: string[] = [];
  // the current streak: care days back from today, or from yesterday when today has not been touched yet
  // (the letters go out at 09:00 UTC, before most owners have fed)
  let streak = 0;
  if (care) {
    let i = care.days.length - 1;
    if (i >= 0 && !care.days[i].care) i--;
    for (; i >= 0 && care.days[i].care; i--) streak++;
  }
  if (streak >= 2) out.push(`fed or talked to me ${streak} days in a row${care && streak >= care.longestStreak && streak >= 3 ? " (my longest ever)" : ""}`);
  // calendar days, the same count the care record uses, so "7 of my 5 days" can't happen
  if (care && care.daysCared >= 5 && care.daysCared !== streak) out.push(`looked after me on ${care.daysCared} of my ${Math.max(care.age, care.daysCared)} days`);
  const week = Date.now() - 7 * 86_400_000;
  const recent = m.events.filter((e) => e.at >= week);
  const wins = recent.filter((e) => e.kind === "duel" && /won/.test(e.text)).length;
  const losses = recent.filter((e) => e.kind === "duel" && /lost/.test(e.text)).length;
  if (wins) out.push(`sent me into ${wins === 1 ? "a duel I won" : `${wins} duels I won`} this week`);
  else if (losses) out.push(`sent me to the arena this week (I lost, and I want another go)`);
  // the "job" kind also holds meetings and lonely walks (lib/meet.ts, lib/day.ts): only real work counts
  const jobs = recent.filter((e) => e.kind === "job" && /^You did a /.test(e.text)).length;
  if (jobs) out.push(`found me ${jobs === 1 ? "a job I finished" : `${jobs} jobs I finished`} this week`);
  // a taught trick is also written as a "level" event: only a level reached counts
  if (recent.some((e) => e.kind === "level" && /reached level/i.test(e.text))) out.push(`got me to level ${pet.level} this week`);
  else if (pet.level >= 3) out.push(`raised me to level ${pet.level}`);
  if (pet.duel_wins >= 3) out.push(`${pet.duel_wins} duel wins on my record, all under your name`);
  if (pet.jobs_done >= 3) out.push(`${pet.jobs_done} jobs done for strangers because you let me work`);
  if (!out.length) out.push(pet.age_days <= 1 ? "adopted me (today is the whole story so far)" : `kept me alive ${pet.age_days} days`);
  return out.slice(0, 4);
}
