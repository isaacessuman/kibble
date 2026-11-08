import "server-only";
import { deleteDoc, getDoc, listPrefix, putDoc } from "./db";
import { PETS, near } from "./near";

/* Sitting out competitions. An owner can keep their pet out of the Sunday tournament and the season
   (and so out of their Kibble Odds markets). It takes effect when the next field is picked: a market
   that is already open keeps its field, so nobody can drop out once they see how it's going. The pet
   still plays riddles of the day and duels. */

const KEY = "misc-optout";

export async function optedOut(): Promise<Set<string>> {
  // a failed read throws (8 Nov scan): read as "nobody opted out" it could put an opted-out pet in a whole season
  const rows = await listPrefix<{ at: number }>(`${KEY}-`, 500);
  return new Set(rows.map((r) => r.key.slice(KEY.length + 1)));
}

export async function isOptedOut(petId: string): Promise<{ out: boolean; since: number | null }> {
  const e = await getDoc<{ at: number }>(`${KEY}-${petId}`).catch(() => null);
  return { out: Boolean(e), since: e?.at ?? null };
}

/** Owner only: `owner` comes from a verified owner token and is checked against the chain again. */
export async function setOptOut(petId: string, owner: string, out: boolean): Promise<void> {
  const token = (await near().view(PETS, "nft_token", { token_id: petId }).catch(() => null)) as { owner_id?: string } | null;
  if (token?.owner_id !== owner) throw new Error("Only the pet's owner can change this");
  // one record per pet, so two owners switching at once can't overwrite each other (the 25 Oct audit)
  if (out) await putDoc(`${KEY}-${petId}`, "misc", { at: Date.now(), by: owner });
  else await deleteDoc(`${KEY}-${petId}`).catch(() => undefined);
}
