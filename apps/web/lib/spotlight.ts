import "server-only";
import { getDoc, listPrefix, putDoc } from "./db";
import { PETS, near } from "./near";
import { autoAcceptOf } from "./auto-accept";

/* The spotlight (31 Oct, Isaac's pick A): an owner puts a pet forward for the twice-daily featured duels,
   the ones people bet on in Kibble Odds. At a bell the picker may pair a house pet with a spotlight pet; the
   house pet challenges, the market opens and the draw is held, and the arena accepts for the owner through
   their own on-chain auto-accept rules (arena `auto_accept`), so a market never opens on a duel nobody
   takes. The flag is only a wish: ownership and rules are read from the chain again at every bell. */

const key = (petId: string) => `misc-spotlight-${petId}`;
export type Spotlight = { on: boolean; owner: string; at: number };

export const spotlightOf = (petId: string) => getDoc<Spotlight>(key(petId)).catch(() => null);
export const setSpotlight = (petId: string, owner: string, on: boolean) => putDoc(key(petId), "misc", { on, owner, at: Date.now() } satisfies Spotlight);

/** Pets whose owner turned the spotlight on and still owns them, with that owner. */
export async function spotlightPets(): Promise<Array<{ petId: string; owner: string }>> {
  const rows = await listPrefix<Spotlight>("misc-spotlight-", 500).catch(() => []);
  const out: Array<{ petId: string; owner: string }> = [];
  for (const r of rows) {
    if (!r.data?.on) continue;
    const petId = r.key.slice("misc-spotlight-".length);
    const owns = await (near().view(PETS, "is_owner", { pet_id: petId, account_id: r.data.owner }) as Promise<boolean>).catch(() => false);
    if (owns) out.push({ petId, owner: r.data.owner });
  }
  return out;
}

/** Why a pet can't be in the spotlight right now (null: it can). Auto-accept is the one requirement. */
export async function spotlightBlocker(petId: string, owner: string): Promise<string | null> {
  const rules = await autoAcceptOf(petId).catch(() => null);
  if (!rules || !rules.enabled) return "Turn on auto-accept first: featured duels are accepted for you, with your own rules.";
  if (rules.owner !== owner) return "Auto-accept is set by a previous owner. Set it again as yourself.";
  return null;
}
