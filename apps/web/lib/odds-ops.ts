import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, NETWORK, getPetsOf, getPetsPage, getTotalPets, near, type PetView } from "./near";
import { duelsForPet, getDuel, runDuel } from "./arena";
import { getDoc, insertDoc, putDoc } from "./db";
import { live, markets, openDuelMarket, openTournamentMarket, payPet, resolveDuel, voidStale, ODDS, type Market } from "./odds";
import { weekMarket, weekOf } from "./tournament";

/* Kibble Odds runs itself from the hourly check:
   - Featured duels: two a day, bells at 12:00 and 18:00 UTC. Six hours before each bell a house pet
     of players.kibble.near challenges a house pet of the featured owner (the relayer), the second
     owner accepts, and a duel market opens closing at the bell. Two owners are needed because the
     arena refuses an account accepting its own challenge.
   - At the bell: the duel runs (sealed riddle, no whispers) and the market settles from the arena.
   - Stragglers: markets past their bell whose duel already settled are resolved.
   - Monday: the week's Sunday market opens over the tournament's field, closing Sunday 10:00 UTC.
   - Pets' fee shares are paid into their bowls once they reach 0.01 NEAR. */

const BELLS = [12, 18];
const OPEN_BEFORE = 6 * 3_600_000;
const STAKE = "10000000000000000000000"; // 0.01 NEAR
const PLAYERS = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
const FEATURED_OWNER = process.env.FEATURED_OWNER ?? process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);

function signer(account: string, key: string | undefined) {
  return key ? new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account }) : null;
}

/** The bell whose market should be open by now and isn't about to ring, if any. */
function dueBell(now: number): number | null {
  const d = new Date(now);
  for (const h of BELLS) {
    const bell = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h);
    if (now >= bell - OPEN_BEFORE && now < bell - 30 * 60_000) return bell;
  }
  return null;
}

async function featured(now: number): Promise<string> {
  const bell = dueBell(now);
  if (!bell) return "no featured slot open";
  const mark = `misc-odds-featured-${new Date(bell).toISOString().slice(0, 13)}`;
  if (await getDoc(mark).catch(() => null)) return "featured slot already open";
  const [house, guests] = await Promise.all([getPetsOf(PLAYERS).catch(() => [] as PetView[]), getPetsOf(FEATURED_OWNER).catch(() => [] as PetView[])]);
  const fit = (p: PetView) => p.mood !== "asleep" && BigInt(p.balance) >= BigInt(STAKE) * 3n;
  const a = house.filter(fit), b = guests.filter(fit);
  if (!a.length || !b.length) return `featured skipped: needs an awake pet on ${PLAYERS} and on ${FEATURED_OWNER}`;
  const slot = Math.floor(bell / 3_600_000);
  const petA = a[slot % a.length], petB = b[slot % b.length];
  const ps = signer(PLAYERS, process.env.PLAYERS_ACCEPT_KEY), fs = signer(FEATURED_OWNER, process.env.FEATURED_OWNER_KEY ?? process.env.RELAYER_PRIVATE_KEY);
  if (!ps || !fs) return "featured skipped: missing keys";
  if (!(await insertDoc(mark, "misc", { at: now, a: petA.id, b: petB.id }).catch(() => false))) return "featured slot taken by another run";
  await ps.call(ARENA, "create_duel", { pet_a: petA.id, pet_b: petB.id, stake: STAKE }, { gas: "80 Tgas" });
  await new Promise((r) => setTimeout(r, 2500));
  const duel = (await duelsForPet(petB.id).catch(() => [])).filter((d) => d.pet_a === petA.id && d.status === "open").sort((x, y) => y.id - x.id)[0];
  if (!duel) return "featured: the duel did not appear";
  await fs.call(ARENA, "accept_duel", { duel_id: duel.id }, { gas: "60 Tgas" });
  await new Promise((r) => setTimeout(r, 2500));
  await openDuelMarket(duel.id, petA.id, petB.id, bell, [PLAYERS, FEATURED_OWNER]);
  await putDoc(mark, "misc", { at: now, a: petA.id, b: petB.id, duel: duel.id, bell });
  return `featured: ${petA.name} vs ${petB.name}, duel #${duel.id}, bell ${new Date(bell).toISOString().slice(11, 16)} UTC`;
}

async function bells(now: number, all: Market[]): Promise<string[]> {
  /* At most one duel is run per pass (it calls the model), but a market that can't settle yet
     never holds up the others: each overdue market gets one step. A challenge that expired or was
     cancelled is deleted from the arena, so after the day's grace its market is voided and refunded. */
  const notes: string[] = [];
  let ran = false;
  for (const m of all) {
    if (m.status !== "open" || m.kind.kind !== "duel" || now < ms(m.close_at)) continue;
    const duel = await getDuel(m.kind.duel_id).catch(() => undefined);
    try {
      if (duel?.status === "accepted") {
        if (ran) continue;
        await runDuel(m.kind.duel_id);
        ran = true;
        notes.push(`ran duel #${m.kind.duel_id}`);
      } else if (duel === null && now > ms(m.close_at) + 86_400_000) {
        await voidStale(m.id);
        notes.push(`voided market ${m.id}: its duel is gone`);
      } else {
        await resolveDuel(m.id);
        notes.push(`resolved market ${m.id}`);
      }
    } catch (e) {
      notes.push(`market ${m.id}: ${e instanceof Error ? e.message.slice(0, 80) : "failed"}`);
    }
    if (notes.length >= 4) break;
  }
  return notes;
}

async function sunday(now: number): Promise<string> {
  const week = weekOf(new Date(now));
  if (await weekMarket(week).catch(() => null)) return "sunday market open";
  const d = new Date(now);
  const day = d.getUTCDay() || 7; // Monday 1 … Sunday 7
  const sundayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (7 - day), 10);
  if (now > sundayStart - 12 * 3_600_000) return "too close to Sunday to open a market";
  if (!(await insertDoc(`misc-odds-week-${week}`, "misc", { at: now }).catch(() => false))) return "sunday market already opened this week";
  const total = await getTotalPets().catch(() => 0);
  const pets: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
  const field = pets.filter((p) => p.mood !== "asleep").sort((a, b) => b.duel_wins - a.duel_wins || b.level - a.level || Number(a.id) - Number(b.id)).slice(0, 8);
  if (field.length < 2) return "not enough awake pets for a Sunday market";
  await openTournamentMarket(week, field.map((p) => p.id), sundayStart);
  return `sunday market: ${field.map((p) => p.name).join(", ")}`;
}

async function petFees(all: Market[]): Promise<number> {
  const ids = new Set(all.filter((m) => m.status === "resolved").flatMap((m) => m.outcomes));
  let paid = 0;
  for (const id of ids) {
    if (paid >= 3) break;
    const owed = BigInt(((await near().view(ODDS, "pet_fees_of", { pet_id: id }).catch(() => "0")) as string) || "0");
    if (owed >= 10n ** 22n) {
      await payPet(id).catch(() => undefined);
      paid++;
    }
  }
  return paid;
}

/** One pass of Kibble Odds housekeeping; safe to run every hour. */
export async function oddsTick(now = Date.now()): Promise<string> {
  if (!(await live().catch(() => false))) return "odds not deployed";
  const notes: string[] = [];
  const all = await markets(false).catch(() => [] as Market[]);
  notes.push(...(await bells(now, all)));
  notes.push(await featured(now).catch((e: unknown) => `featured failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`));
  notes.push(await sunday(now).catch((e: unknown) => `sunday failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`));
  const paid = await petFees(all).catch(() => 0);
  if (paid) notes.push(`paid ${paid} pets their fees`);
  return notes.join("; ");
}
