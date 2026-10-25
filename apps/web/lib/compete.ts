import "server-only";
import { getDoc, putDoc } from "./db";
import { PETS, near } from "./near";

/* Sitting out competitions. An owner can keep their pet out of the Sunday tournament and the season
   (and so out of their Kibble Odds markets). It takes effect when the next field is picked: a market
   that is already open keeps its field, so nobody can drop out once they see how it's going. The pet
   still plays riddles of the day and duels. */

const KEY = "misc-optout";
type Doc = { pets: Record<string, { at: number; by: string }> };

export async function optedOut(): Promise<Set<string>> {
  const d = await getDoc<Doc>(KEY).catch(() => null);
  return new Set(Object.keys(d?.pets ?? {}));
}

export async function isOptedOut(petId: string): Promise<{ out: boolean; since: number | null }> {
  const d = await getDoc<Doc>(KEY).catch(() => null);
  const e = d?.pets?.[petId];
  return { out: Boolean(e), since: e?.at ?? null };
}

/** Owner only: `owner` comes from a verified owner token and is checked against the chain again. */
export async function setOptOut(petId: string, owner: string, out: boolean): Promise<void> {
  const token = (await near().view(PETS, "nft_token", { token_id: petId }).catch(() => null)) as { owner_id?: string } | null;
  if (token?.owner_id !== owner) throw new Error("Only the pet's owner can change this");
  const d = (await getDoc<Doc>(KEY).catch(() => null)) ?? { pets: {} };
  if (out) d.pets[petId] = { at: Date.now(), by: owner };
  else delete d.pets[petId];
  await putDoc(KEY, "misc", d);
}
