import "server-only";
import { PETS, getPetView, near } from "./near";
import { loadMemory } from "./store";
import { getDoc, insertDoc, putDoc } from "./db";
import { writeLetter } from "./brain";
import { feedersOf } from "./stats";

/* The daily letter: once a day a pet writes to its owner from its diary. Written on the first
   request of the day (the page, the Telegram bot or the town clock), claimed in the store so a
   burst of requests buys it once, and kept so every later reader gets the same letter. */

export type Letter = { day: string; text: string; at: number; pending?: boolean };

export const today = () => new Date().toISOString().slice(0, 10);
const key = (petId: string, day: string) => `misc-letter-${petId}-${day}`;

/** Today's letter, writing it if nobody has yet. Null when the pet does not exist or the brain is busy. */
export async function dailyLetter(petId: string, day = today()): Promise<Letter | null> {
  const k = key(petId, day);
  const have = await getDoc<Letter>(k).catch(() => null);
  if (have?.text) return have;
  // claim the day; a claim older than two minutes with no text is a failed attempt, so try again
  const claimed = await insertDoc(k, "misc", { day, at: Date.now(), pending: true, text: "" }).catch(() => false);
  if (!claimed && have && Date.now() - have.at < 120_000) return null;
  const [pet, m, token] = await Promise.all([getPetView(petId), loadMemory(petId), (near().view(PETS, "nft_token", { token_id: petId }) as Promise<{ owner_id?: string } | null>).catch(() => null)]);
  if (!pet) return null;
  const owner = m.ownerName ?? (token?.owner_id ? token.owner_id.split(".")[0] : undefined);
  // friends who fed it since yesterday (not its owner), named in a thank-you line
  const since = Date.now() - 36 * 60 * 60 * 1000;
  const ownerId = token?.owner_id ?? "";
  const friends = (await feedersOf(petId, since).catch(() => ({ feeders: [] as string[] }))).feeders
    .filter((a) => a !== ownerId && (!/(^|\.)kibble\.near$/.test(a) || /\.(guests|players)\.kibble\.near$/.test(a)))
    .slice(0, 3)
    .map((a) => a.split(".")[0]);
  const text = await writeLetter(pet, m, owner, day, friends).catch(() => null);
  if (!text) {
    await putDoc(k, "misc", { day, at: Date.now() - 100_000, pending: true, text: "" }).catch(() => undefined);
    return null;
  }
  const letter: Letter = { day, text, at: Date.now() };
  await putDoc(k, "misc", letter);
  return letter;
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
