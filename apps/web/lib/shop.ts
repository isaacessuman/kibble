import "server-only";
import { PETS, brainForPets, forget, near } from "./near";
import { LOOKS, PASS, lookBySku, wornMap, type Worn } from "./looks";
import { SEASONS, sundays } from "./season";
import { tournamentOf, weekOf } from "./tournament";
import { getDoc, listPrefix, putDoc } from "./db";

/* The looks shop on the server (contracts/pets/src/looks.rs): the catalogue as the contract holds
   it, a pet's looks, the season pass rewards and the Sunday sponsor's payout. Buying and wearing are
   the owner's own signatures (wallet or guest key, lib/owner-sign.ts): the server never spends a bowl. */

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

/** A Sunday sponsorship is due once the week's Odds market is final: noted with the market, so the
    admin's pay_sponsor names it and the contract pays only the winner it reads there. */
export async function paySponsor(week: string, marketId: string): Promise<boolean> {
  const sp = await sponsorOf(week).catch(() => null);
  if (!sp || sp.paid_to || sp.refunded) return false;
  await putDoc(`misc-sponsor-due-${week}`, "misc", { week, marketId, amount: sp.amount, at: Date.now() });
  return true;
}

/** Sponsorships waiting for the admin to pay them: only once the week's market is final, to its winner. */
export async function sponsorsDue(): Promise<Array<{ week: string; champion: string; amount: string; marketId: string }>> {
  const { market } = await import("./odds");
  const rows = await listPrefix<{ week: string; marketId?: string; amount: string }>("misc-sponsor-due-", 20).catch(() => []);
  const out: Array<{ week: string; champion: string; amount: string; marketId: string }> = [];
  for (const r of rows) {
    if (!r.data.marketId) continue; // noted before payouts followed the chain: a person looks it up
    const [sp, m] = await Promise.all([sponsorOf(r.data.week).catch(() => null), market(r.data.marketId).catch(() => null)]);
    const champion = m && m.status === "resolved" && m.winner !== null ? m.outcomes[m.winner] : null;
    if (sp && !sp.paid_to && !sp.refunded && champion) out.push({ week: r.data.week, champion, amount: sp.amount, marketId: r.data.marketId });
  }
  return out;
}
