import "server-only";
import { PETS, brainForPets, forget, getPetView, near, type PetView } from "./near";
import { LOOKS, PASS, lookBySku, wornMap, type Worn } from "./looks";
import { SEASONS, sundays } from "./season";
import { tournamentOf, weekOf } from "./tournament";
import { getDoc, listPrefix, putDoc } from "./db";

/* The looks shop on the server (contracts/pets/src/looks.rs): the catalogue as the contract holds
   it, a pet's looks, buying and wearing from the bowl for a signed-in owner, the season pass rewards
   and the Sunday sponsor's payout. Wallet purchases go straight from the wallet to the contract. */

export type ChainLook = { kind: string; slot: string | null; price: string; until: string | null; champions_only: boolean; reward_of: string | null; name: string };
export type PetLooks = { owned: string[]; worn: Worn; titles: number };
export type Sponsor = { account: string; name: string; amount: string; sunday_at: string; paid_to: string | null; refunded: boolean };

const missing = (e: unknown) => /MethodNotFound|does not exist/i.test(e instanceof Error ? e.message : String(e));

/** The catalogue on chain, or null before the shop's contract is deployed. */
export async function chainCatalogue(): Promise<Record<string, ChainLook> | null> {
  try {
    const rows = (await near().view(PETS, "looks", {})) as Array<[string, ChainLook]>;
    return Object.fromEntries(rows);
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export async function looksOf(petId: string): Promise<PetLooks | null> {
  try {
    const v = (await near().view(PETS, "looks_of", { pet_id: petId })) as { owned: string[]; worn: Array<[string, string]>; titles: number };
    return { owned: v.owned, worn: wornMap(v.worn), titles: v.titles };
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export async function sponsorOf(week: string): Promise<Sponsor | null> {
  try {
    return ((await near().view(PETS, "sponsor_of", { week })) as Sponsor | null) ?? null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

type Outcome = { status?: { SuccessValue?: string } };
const viewFrom = (o: Outcome | undefined): PetView | null => {
  const v = o?.status?.SuccessValue;
  try { return v ? (JSON.parse(Buffer.from(v, "base64").toString("utf8")) as PetView) : null; } catch { return null; }
};

/** Buy from the bowl for the signed-in owner (the contract checks the owner and the daily cap). */
export async function buyFromBowl(petId: string, sku: string, owner: string, arg?: string): Promise<PetView | null> {
  if (!lookBySku(sku)) throw new Error("No such look");
  // a buy burns about 5 Tgas on mainnet (Oct 2026); 20 leaves a wide margin, and a smaller prepaid amount spends less
  // of the brain key's allowance (it is charged for the whole prepaid gas)
  const out = await brainForPets().call<Outcome>(PETS, "buy_look_for", { pet_id: petId, sku, arg: arg ?? null, owner }, { gas: "20 Tgas" });
  forget(`pet:${petId}`);
  return viewFrom(out) ?? (await getPetView(petId));
}

export async function wear(petId: string, slot: string, sku: string | null, owner: string): Promise<PetView | null> {
  // equip does less than a buy, and dress_for (which does more) burns about 4.5 Tgas: 15 is plenty
  const out = await brainForPets().call<Outcome>(PETS, "equip_look_for", { pet_id: petId, slot, sku, owner }, { gas: "15 Tgas" });
  forget(`pet:${petId}`);
  return viewFrom(out) ?? (await getPetView(petId));
}

/** Sundays a pet played in a season's tournaments so far. */
export async function sundaysPlayed(petId: string, seasonId = "S1"): Promise<number> {
  const s = SEASONS.find((x) => x.id === seasonId);
  if (!s) return 0;
  let n = 0;
  for (const day of sundays(s)) {
    if (day > Date.now()) break;
    const t = await tournamentOf(weekOf(new Date(day))).catch(() => null);
    if (t?.players.some((p) => p.id === petId)) n++;
  }
  return n;
}

/** Grant the season pass rewards a pass holder has earned. `petIds`: the pets to check (say a
    tournament's players); each grant is a brain call, so a pass holder is checked at most once a day. */
export async function grantPassRewards(petIds: string[]): Promise<string[]> {
  const rewards = LOOKS.filter((l) => l.kind === "reward" && l.rewardOf === PASS);
  const granted: string[] = [];
  for (const id of petIds) {
    const mark = `misc-pass-check-${id}-${new Date().toISOString().slice(0, 10)}`;
    if (await getDoc(mark).catch(() => null)) continue;
    const looks = await looksOf(id).catch(() => null);
    if (!looks?.owned.includes(PASS)) continue;
    const played = await sundaysPlayed(id);
    for (const r of rewards) {
      if ((r.sundays ?? 99) > played || looks.owned.includes(r.sku)) continue;
      await brainForPets().call(PETS, "grant_look", { pet_id: id, sku: r.sku }, { gas: "20 Tgas" });
      granted.push(`${id}:${r.sku}`);
    }
    await putDoc(mark, "misc", { at: Date.now(), played });
  }
  return granted;
}

/** Grant an earned look (a streak's bandana, a rivalry's ribbon): no pass needed, never sold, and
    granting one the pet already owns does nothing. `reason` (up to 64 characters, like "streak:7")
    goes in the contract's event. The pet wears it through `wear` like any other look. */
export async function grantEarned(petId: string, sku: string, reason: string): Promise<void> {
  const look = lookBySku(sku);
  if (!look || look.kind !== "earned") throw new Error(`${sku} is not an earned look`);
  await brainForPets().call(PETS, "grant_earned", { pet_id: petId, sku, reason: reason.slice(0, 64) }, { gas: "20 Tgas" });
  forget(`pet:${petId}`);
}

/** A week's sponsorship is due to its champion. Paying it is the admin's (the pets contract no longer
    lets the server's brain key move a sponsor's money): this notes it for the admin page's button. */
export async function paySponsor(week: string, champion: string): Promise<boolean> {
  const sp = await sponsorOf(week).catch(() => null);
  if (!sp || sp.paid_to || sp.refunded) return false;
  await putDoc(`misc-sponsor-due-${week}`, "misc", { week, champion, amount: sp.amount, at: Date.now() });
  return true;
}

/** Sponsorships waiting for the admin to pay them. */
export async function sponsorsDue(): Promise<Array<{ week: string; champion: string; amount: string }>> {
  const rows = await listPrefix<{ week: string; champion: string; amount: string }>("misc-sponsor-due-", 20).catch(() => []);
  const out: Array<{ week: string; champion: string; amount: string }> = [];
  for (const r of rows) {
    const sp = await sponsorOf(r.data.week).catch(() => null);
    if (sp && !sp.paid_to && !sp.refunded) out.push(r.data);
  }
  return out;
}
