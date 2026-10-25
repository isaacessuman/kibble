import "server-only";
import { insertDoc, getDoc, putDoc } from "./db";
import { PETS, brainForPets, forget, getPetView, near } from "./near";
import { fromView } from "./live";
import { careRecord } from "./care";
import { STREAK_REWARDS, streakFrom, type StreakInfo } from "./streak-rules";
import { feedersOf } from "./stats";

/* A pet's streak, read from its care log, and the earned looks it unlocks. The looks are granted on
   chain by the brain (`grant_earned`, pets contract), once per pet per look; until that method is
   live the grant simply waits and is tried again on the next hourly check. */

export type StreakView = StreakInfo & { earned: string[]; friends: { feeders: string[]; meals: number } };

const grantKey = (petId: string, sku: string) => `misc-earned-${petId}-${sku}`;

export async function streakOfPet(petId: string): Promise<StreakView | null> {
  const v = await getPetView(petId).catch(() => null);
  if (!v) return null;
  const pet = fromView(v);
  const [record, fed, token] = await Promise.all([
    careRecord(pet),
    feedersOf(petId, Date.now() - 7 * 86_400_000),
    near().view(PETS, "nft_token", { token_id: petId }).catch(() => null) as Promise<{ owner_id?: string } | null>,
  ]);
  // friends: everyone who fed it this week except its owner and the house
  const info = streakFrom(record.days);
  const earned: string[] = [];
  for (const r of STREAK_REWARDS) if ((await getDoc<{ ok?: boolean }>(grantKey(petId, r.sku)).catch(() => null))?.ok) earned.push(r.sku);
  const house = (a: string) => /(^|\.)kibble\.near$/.test(a) && !/\.(guests|players)\.kibble\.near$/.test(a);
  const feeders = fed.feeders.filter((a) => a !== token?.owner_id && !house(a));
  return { ...info, earned, friends: { feeders, meals: fed.meals } };
}

/** The hourly check: grant any streak look a pet has reached and doesn't have yet. */
export async function grantStreakLooks(petId: string): Promise<string[]> {
  const s = await streakOfPet(petId);
  if (!s) return [];
  const out: string[] = [];
  for (const r of STREAK_REWARDS) {
    if (Math.max(s.streak, s.best) < r.at || s.earned.includes(r.sku)) continue;
    // one grant per pet and look, even if two hourly runs overlap
    const claimed = await insertDoc(grantKey(petId, r.sku), "misc", { at: Date.now(), ok: false }).catch(() => false);
    const prior = claimed ? null : await getDoc<{ at: number; ok: boolean }>(grantKey(petId, r.sku)).catch(() => null);
    if (!claimed && (prior?.ok || (prior && Date.now() - prior.at < 30 * 60_000))) continue;
    try {
      await brainForPets().call(PETS, "grant_earned", { pet_id: petId, sku: r.sku, reason: `${r.at}-day streak` }, { gas: "20 Tgas" });
      await putDoc(grantKey(petId, r.sku), "misc", { at: Date.now(), ok: true });
      forget(`pet:${petId}`);
      out.push(r.sku);
    } catch {
      // not live yet, or the look isn't in the catalogue: leave it unclaimed for the next run
      await putDoc(grantKey(petId, r.sku), "misc", { at: 0, ok: false }).catch(() => undefined);
    }
  }
  return out;
}
