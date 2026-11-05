import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { duelIdFromOutcome } from "./guard-rules";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, NETWORK, getPetsOf, getPetsPage, getTotalPets, type PetView } from "./near";
import { duelsForPet, isOwner } from "./arena";
import { maybeDream } from "./brain";
import { meet } from "./meet";
import { addEvent } from "./store";
import { getDoc, insertDoc, putDoc } from "./db";

/* The daily round. Once a day every pet looks at its situation and decides one thing, then
   writes why in its diary:

   - asleep: it dreams (one line, not charged);
   - lonely (no visit for two days) with kibble to spare: it goes visiting, and both pets say a
     line, paid by the visitor;
   - rich and a house pet (owned by players.kibble.near, whose restricted key the server holds):
     it challenges an awake neighbour to a riddle duel for 0.01 NEAR;
   - hungry: it asks the town for food, which puts it on the notice board.

   A pet that is not a house pet never stakes money here: only its owner's key can do that.
   Each pet acts at most once a day; a run does at most ACTIONS things, so a round costs cents. */

const ACTIONS = 12;
const DAY = 86_400_000;
const STAKE = "10000000000000000000000"; // 0.01 NEAR
// the biggest brain's thought (lib/pets.ts tiers: 0.0012, 0.0018, 0.003 NEAR): a visitor pays at its host's
// price, and the host is picked after this check, so a visit never runs short
const THOUGHT = 3_000_000_000_000_000_000_000n;
// each is one of lib/meet.ts MEET_PLACES
const PLACES = ["the fountain", "the lawn", "the market", "the gate", "the arena steps", "the workshop"];

export type DayAction = { pet: string; name: string; did: "dreamed" | "visited" | "challenged" | "asked" | "rested"; why: string; with?: string };
export type DayReport = { at: number; day: string; looked: number; actions: DayAction[] };

const today = () => new Date().toISOString().slice(0, 10);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

/** One step of the day's round: pets act until the action limit, the time budget, or every pet has had its
    turn; `done` once nobody is left. A request is cut off at about a minute, so the round runs in steps the
    background clock knocks until done (31 Oct's round died mid-turn and its letters never went out). */
export async function runDay(limit = ACTIONS, budgetMs = 35_000): Promise<DayReport & { done: boolean }> {
  const t0 = Date.now();
  const day = today();
  const players = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
  const total = await getTotalPets().catch(() => 0);
  const pets: PetView[] = [];
  for (let from = 0; from < total + 20; from += 100) {
    const page = await getPetsPage(from, 100).catch(() => [] as PetView[]);
    pets.push(...page);
    if (page.length < 100) break;
  }
  // the house's pets, from two views rather than one owner read per pet: players.kibble.near's (which may
  // pick fights) and the featured owner's (the relayer's pets play only the featured duels, so they are
  // never challenged here)
  const relayer = process.env.FEATURED_OWNER ?? process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
  const [mine, featured] = await Promise.all([getPetsOf(players).catch(() => [] as PetView[]), getPetsOf(relayer).catch(() => null)]);
  const houseIds = new Set(mine.map((p) => p.id));
  // unknown (the view failed): nobody picks a fight today rather than risk challenging one of them
  const featuredIds = featured ? new Set(featured.map((p) => p.id)) : null;
  const awake = pets.filter((p) => p.mood !== "asleep");
  // house pets that staked in this step: the pets were read once, so their locks aren't in `awake` (5 Nov:
  // one round's three challenges locked every house pet, and no featured duel could run for a day)
  const staked = new Set<string>();
  // the day's report so far: every step adds to it
  const reportKey = `misc-day-report-${day}`;
  const actions: DayAction[] = (await getDoc<DayReport>(reportKey).catch(() => null))?.actions ?? [];
  let done = true;
  // shuffle so the same pets are not always first when the budget runs out
  const order = pets.slice().sort(() => Math.random() - 0.5);
  for (const p of order) {
    if (actions.length >= limit) break;
    // out of time: the next step carries on (a pet still unclaimed gets its turn then)
    if (Date.now() - t0 > budgetMs) { done = false; break; }
    const mark = `misc-day-${p.id}-${day}`;
    // claimed before the pet acts, so two rounds at once can't both stake or pay for the same pet
    // `false` is "already claimed"; a store that is down throws, so the round fails loudly and is knocked again
    if (!(await insertDoc(mark, "misc", { at: Date.now() }))) continue;
    const act = await decide(p, { awake, houseIds, featuredIds, players, staked }).catch((e) => ({ pet: p.id, name: p.name, did: "rested" as const, why: `Something went wrong: ${e instanceof Error ? e.message.slice(0, 80) : "unknown"}` }));
    await putDoc(mark, "misc", { did: act.did, at: Date.now() });
    if (act.did !== "rested") actions.push(act);
  }
  const report: DayReport = { at: Date.now(), day, looked: pets.length, actions };
  await putDoc(reportKey, "misc", report);
  await putDoc("misc-day-last", "misc", report);
  return { ...report, done };
}

async function decide(p: PetView, ctx: { awake: PetView[]; houseIds: Set<string>; featuredIds: Set<string> | null; players: string; staked: Set<string> }): Promise<DayAction> {
  const now = Date.now();
  const sinceActive = now - p.last_active_at / 1e6;
  const balance = BigInt(p.balance);
  const house = ctx.houseIds.has(p.id);

  if (p.mood === "asleep") {
    const dreamed = await maybeDream(p);
    return { pet: p.id, name: p.name, did: dreamed ? "dreamed" : "rested", why: dreamed ? "Asleep with an empty bowl, so it dreamed instead." : "Asleep, and it already dreamed today." };
  }

  // a house pet with money to spare picks a fight
  // (only while two other house pets stay free, so the featured duels always have a house pet to stake)
  const freeHouse = ctx.awake.filter((o) => o.id !== p.id && ctx.houseIds.has(o.id) && !ctx.staked.has(o.id) && BigInt(o.locked ?? "0") === 0n).length;
  if (house && ctx.featuredIds && balance >= BigInt(STAKE) * 5n && freeHouse >= 2) {
    const mine = await duelsForPet(p.id).catch(() => []);
    if (!mine.some((d) => d.status === "open" || d.status === "accepted" || d.status === "locking" || d.status === "accepting")) {
      const others = ctx.awake.filter((o) => o.id !== p.id && !ctx.houseIds.has(o.id) && !ctx.featuredIds?.has(o.id) && o.level >= 1 && BigInt(o.balance) >= BigInt(STAKE) * 2n);
      const key = process.env.PLAYERS_ACCEPT_KEY;
      if (others.length && key && (await isOwner(p.id, ctx.players))) {
        const o = pick(others);
        const signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [ctx.players]: key }), defaultSignerId: ctx.players });
        // counted before the call: a create that errors may still have locked the stake
        ctx.staked.add(p.id);
        const out = await signer.call(ARENA, "create_duel", { pet_a: p.id, pet_b: o.id, stake: STAKE }, { gas: "80 Tgas" });
        // a stake that didn't lock (a listed pet, say) makes no duel: no diary line for a challenge that never was
        const made = duelIdFromOutcome(out);
        if (made.id === null || made.dropped) return { pet: p.id, name: p.name, did: "rested", why: "Tried to pick a fight, but its stake didn't lock." };
        const why = `Your bowl was full and nobody had challenged you lately, so you picked ${o.name} and put 0.01 NEAR on a riddle.`;
        await addEvent(p.id, { kind: "duel", at: now, text: why });
        await addEvent(o.id, { kind: "duel", at: now, text: `${p.name} challenged you to a riddle duel for 0.01 NEAR. Your owner can accept it in the arena.` });
        return { pet: p.id, name: p.name, did: "challenged", why, with: o.name };
      }
    }
  }

  // lonely and able to pay for a chat: go visiting
  if (sinceActive >= 2 * DAY && balance >= THOUGHT * 4n) {
    const friends = ctx.awake.filter((o) => o.id !== p.id);
    if (friends.length) {
      const o = pick(friends);
      const where = pick(PLACES);
      const r = await meet(p.id, o.id, where);
      const why = `Nobody had come by for ${Math.floor(sinceActive / DAY)} days, so you went to ${where} to find ${o.name}.${r.repeat ? " You had already talked today, so you just nodded." : ""}`;
      await addEvent(p.id, { kind: "job", at: now, text: why });
      return { pet: p.id, name: p.name, did: "visited", why, with: o.name };
    }
  }

  // hungry: ask the town
  if (p.mood === "hungry" || p.mood === "sad") {
    const prev = (await getDoc<{ items: Array<{ pet: string; name: string; text: string; at: number }> }>("town-wishes").catch(() => null))?.items ?? [];
    if (!prev.some((w) => w.pet === p.id && now - w.at < DAY)) {
      const text = p.mood === "hungry" ? `${p.name} is down to ${p.kibble} kibble and would like a meal.` : `${p.name} has not had a visitor in days and would like one.`;
      await putDoc("town-wishes", "misc", { items: [...prev, { pet: p.id, name: p.name, text, at: now }].slice(-20) });
      const why = p.mood === "hungry" ? `Your bowl was getting low, so you put a note on the town board asking for a meal.` : `It had been quiet for days, so you put a note on the town board asking for a visitor.`;
      await addEvent(p.id, { kind: "fed", at: now, text: why });
      return { pet: p.id, name: p.name, did: "asked", why };
    }
  }
  return { pet: p.id, name: p.name, did: "rested", why: "Fed, visited and busy enough; nothing to decide today." };
}

export const lastDay = () => getDoc<DayReport>("misc-day-last");
