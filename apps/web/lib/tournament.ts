import "server-only";
import { optedOut } from "./compete";
import { seasonFieldAt } from "./season";
import { freshRiddles, pickRiddle } from "./riddles";
import { PETS, brainForPets, forget, getPetView, getPetsPage, getTotalPets, type PetView } from "./near";
import { petAnswer, refereeVerdict } from "./arena";
import { addEvent } from "./store";
import { deleteDoc, getDoc, insertDoc, listPrefix, putDoc, releaseLease, renewLease, takeLease } from "./db";
import { prizeAction, type PrizeClaim } from "./guard-rules";
import { markets as oddsMarkets, resolveTournament, type Market } from "./odds";
import { snapKey, snapLevels } from "./odds-snap";

/* The Sunday tournament. The eight highest-level pets that are awake (duel wins break ties) step
   into a bracket of riddles. Each round every pair gets one riddle, both answer in character, and the
   referee model picks the better answer (a draw goes to the higher level, then the higher seed).
   The champion is paid a prize from the treasury by the contract's capped `award`, and gains
   XP; the finalist gains some too. Nobody stakes anything: the house pays, the pets play. */

export const PRIZE = "50000000000000000000000"; // 0.05 NEAR, the contract's cap per award
const XP_CHAMPION = 40;
const XP_FINALIST = 15;
const SIZE = 8;

export type Match = { round: number; a: string; b: string; riddle: string; answerA: string; answerB: string; winner: string; reason: string };
export type Tournament = { week: string; at: number; players: Array<{ id: string; name: string; species: string; level: number; wins: number }>; matches: Match[]; champion: string | null; finalist: string | null; prize: string; paid: boolean };

/** ISO week key, e.g. 2026-W43. */
export function weekOf(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - start.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** 10:00 UTC on the Sunday of `d`'s ISO week (Monday to Sunday). */
export function sundayOf(d: Date): number {
  const day = d.getUTCDay() || 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (7 - day), 10);
}

/** The week's open tournament market on Kibble Odds, if any. */
export async function weekMarket(week: string): Promise<Market | null> {
  const short = week.replace(/^\d{4}-/, "");
  return (await oddsMarkets(false)).find((m) => m.kind.kind === "tournament" && m.kind.week === short && m.status === "open") ?? null;
}

export const lastTournament = () => getDoc<Tournament>("misc-tournament-last");
export const tournamentOf = (week: string) => getDoc<Tournament>(`misc-tournament-${week}`);

/** Where a tournament in progress stands, saved after every match so a run that is cut off
    picks up where it stopped. */
type Run = { t: Tournament; alive: string[]; next: string[]; i: number; round: number; done: boolean };
const runKey = (week: string) => `misc-tournament-run-${week}`;

/** Play the week's tournament for at most `budgetMs`, saving after each match: `done` once the
    champion is crowned and paid. The background town clock calls it until it is done. */
export async function tournamentStep(force = false, budgetMs = 30_000): Promise<{ done: boolean; busy?: boolean; played: number; t: Tournament }> {
  const t0 = Date.now();
  // the week being played, from the saved run: a bracket still going past Sunday midnight UTC belongs
  // to the week it started in, not the new ISO week (which would start a second tournament)
  const week = force ? weekOf(new Date(t0)) : await activeWeek(t0);
  // never while people can still trade on it: the bracket plays from Sunday 10:00 UTC (the market's
  // close), and a rerun is refused once a result has been proposed or settled on chain
  const short = week.replace(/^\d{4}-/, "");
  const ofWeek = (await oddsMarkets(false)).filter((m) => m.kind.kind === "tournament" && m.kind.week === short);
  const opensAt = ofWeek.length ? Number(BigInt(ofWeek[0].close_at) / 1_000_000n) : sundayOf(dateInWeek(week, t0));
  if (t0 < opensAt) throw new Error("The Sunday tournament plays from Sunday 10:00 UTC, once its market has closed");
  if (force && ofWeek.some((m) => m.status !== "open" || m.proposal)) throw new Error("This week's result is already on chain; it can't be rerun");
  // a finished week is final even with no market: the season's points are read from it, so a rerun
  // could pick a result (the 25 Oct audit)
  if (force && (await tournamentOf(week).catch(() => null))) throw new Error("This week's tournament has finished; its result is final");
  const lease = `misc-tournament-lease-${week}`;
  // a lease long enough for one slow match on top of the budget; renewed after every match
  const LEASE_MS = budgetMs + 150_000;
  if (!force) {
    const existing = await tournamentOf(week).catch(() => null);
    if (existing) return { done: true, played: 0, t: existing };
  }
  // one runner at a time; a runner that was cut off loses the lease and the next one carries on
  const held = await takeLease(lease, LEASE_MS).catch(() => false as const);
  if (!held) {
    return { done: false, busy: true, played: 0, t: (await getDoc<Run>(runKey(week)).catch(() => null))?.t ?? ({ week, at: Date.now(), players: [], matches: [], champion: null, finalist: null, prize: PRIZE, paid: false } satisfies Tournament) };
  }
  try {
    return await playFor(week, force, t0, budgetMs, lease, held, LEASE_MS);
  } finally {
    // released however the step ends, a thrown error included, so the next knock carries on at once
    await releaseLease(lease, held);
  }
}

/** The week a step plays: last week's while its saved run is unfinished (for two days after its Sunday,
    so a run that broke for good can't hold up the weeks after it), else this week. */
async function activeWeek(now: number): Promise<string> {
  const before = new Date(now - 7 * 86_400_000);
  const prev = weekOf(before);
  if (now > sundayOf(before) + 2 * 86_400_000) return weekOf(new Date(now));
  const [run, done] = await Promise.all([getDoc<Run>(runKey(prev)).catch(() => null), tournamentOf(prev).catch(() => null)]);
  return run && !done ? prev : weekOf(new Date(now));
}
/** A moment inside `week` (this one or the one before), for finding its Sunday. */
const dateInWeek = (week: string, now: number) => new Date(weekOf(new Date(now)) === week ? now : now - 7 * 86_400_000);

async function playFor(week: string, force: boolean, t0: number, budgetMs: number, lease: string, holder: string, leaseMs: number): Promise<{ done: boolean; played: number; t: Tournament }> {
  if (force) {
    // a forced rerun starts over: the finished record would otherwise end it after its first step
    await deleteDoc(`misc-tournament-${week}`).catch(() => undefined);
    await deleteDoc(runKey(week)).catch(() => undefined);
  }
  let run = force ? null : await getDoc<Run>(runKey(week)).catch(() => null);
  if (!run) {
    const field = await fieldOf(week, sundayOf(dateInWeek(week, t0)));
    // the levels the market was priced on (lib/odds-snap.ts): they pick each pet's model and settle draws
    const snap = (await snapLevels(snapKey.week(week)).catch(() => null)) ?? {};
    const t: Tournament = { week, at: Date.now(), players: field.map((p) => ({ id: p.id, name: p.name, species: p.species, level: snap[p.id] ?? p.level, wins: p.duel_wins })), matches: [], champion: null, finalist: null, prize: PRIZE, paid: false };
    run = { t, alive: field.map((p) => p.id), next: [], i: 0, round: 1, done: false };
    await putDoc(runKey(week), "misc", run);
  }
  const byId = new Map(run.t.players.map((p) => [p.id, p]));
  let played = 0;
  while (run.alive.length > 1 && Date.now() - t0 < budgetMs) {
    if (run.i >= run.alive.length) {
      run.alive = run.next;
      run.next = [];
      run.i = 0;
      run.round += 1;
      continue;
    }
    const aId = run.alive[run.i], bId = run.alive[run.i + 1];
    if (!bId) {
      run.next.push(aId); // a bye
      run.i += 2;
      continue;
    }
    const [a, b] = await Promise.all([getPetView(aId), getPetView(bId)]);
    const riddle = await pickRiddle(run.round >= 3 ? 3 : run.round === 2 ? 2 : 1);
    const la = byId.get(aId)?.level ?? 0, lb = byId.get(bId)?.level ?? 0;
    const [answerA, answerB] = a && b ? await Promise.all([petAnswer(a, riddle.text, undefined, la || a.level), petAnswer(b, riddle.text, undefined, lb || b.level)]) : ["", ""];
    const verdict = a && b ? await refereeVerdict(riddle, answerA, answerB) : { winner: a ? ("a" as const) : ("b" as const), reason: "The other pet has left the town." };
    const winner = verdict.winner === "a" ? aId : verdict.winner === "b" ? bId : la !== lb ? (la > lb ? aId : bId) : aId;
    run.t.matches.push({ round: run.round, a: aId, b: bId, riddle: riddle.text, answerA, answerB, winner, reason: verdict.reason.slice(0, 200) });
    run.next.push(winner);
    run.i += 2;
    played++;
    await putDoc(runKey(week), "misc", run);
    // keep the lease only while it is still ours: a runner that lost it stops rather than race the next one
    if (!(await renewLease(lease, holder, leaseMs).catch(() => false))) return { done: false, played, t: run.t };
  }
  if (run.alive.length > 1 && run.i >= run.alive.length && run.next.length === 1) { run.alive = run.next; run.next = []; }
  if (run.alive.length > 1) return { done: false, played, t: run.t };
  return { done: true, played, t: await finish(run) };
}

/** The whole tournament in one call, for the admin page and old callers. */
export async function runTournament(force = false): Promise<Tournament> {
  let step = await tournamentStep(force);
  for (let i = 0; i < 20 && !step.done; i++) step = await tournamentStep(false);
  return step.t;
}

/** Who plays this week's bracket: the market's field once it has opened, else the ladder as it stands. */
export const nextField = () => fieldOf(weekOf(), sundayOf(new Date()));

async function fieldOf(week: string, sunday: number): Promise<PetView[]> {
  const total = await getTotalPets().catch(() => 0);
  const pets: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
  // a week with a Kibble Odds market plays exactly the field the market listed. If the market can't
  // be read, this fails (and the next knock tries again) rather than guess a field from the ladder
  const oddsMarket = await weekMarket(week);
  // with no Sunday market, a season week still plays the season's whole field
  const seasonField = oddsMarket ? null : await seasonFieldAt(sunday);
  const out = oddsMarket || seasonField ? new Set<string>() : await optedOut();
  const byIdAll = new Map(pets.map((p) => [p.id, p]));
  return oddsMarket
    ? oddsMarket.outcomes.map((id) => byIdAll.get(id)).filter((p): p is PetView => !!p)
    : seasonField
    ? seasonField.map((id) => byIdAll.get(id)).filter((p): p is PetView => !!p)
    : pets
        .filter((p) => p.mood !== "asleep" && !p.abandoned && !out.has(p.id))
        .sort((a, b) => b.level - a.level || b.duel_wins - a.duel_wins || Number(a.id) - Number(b.id))
        .slice(0, SIZE);
}

type Pay = PrizeClaim & { champion: string; finalist?: string | null; error?: string };
const payKey = (week: string) => `misc-tournament-paid-${week}`;
/** The champion's Sunday titles on chain (the contract adds one with every tournament award), or null
    before the looks contract, or when it can't be read. */
async function titlesOf(petId: string): Promise<number | null> {
  const { looksOf } = await import("./shop");
  return (await looksOf(petId).catch(() => null))?.titles ?? null;
}

/** Send a week's prize (the claim at payKey already taken), with the champion's titles noted first, so
    a retry can tell from the chain whether this award landed. True when it is paid. */
async function payPrize(week: string, champion: string, finalist: string | null | undefined): Promise<boolean> {
  const titlesBefore = (await titlesOf(champion)) ?? undefined;
  await putDoc(payKey(week), "misc", { state: "paying", at: Date.now(), champion, finalist, titlesBefore } satisfies Pay);
  try {
    await brainForPets().call(PETS, "award", { pet_id: champion, amount: PRIZE, reason: `tournament:${week}` }, { gas: "30 Tgas" });
  } catch (e) {
    await putDoc(payKey(week), "misc", { state: "failed", at: Date.now(), champion, finalist, titlesBefore, error: e instanceof Error ? e.message.slice(0, 200) : "failed" } satisfies Pay).catch(() => undefined);
    return false;
  }
  await prizePaid(week, champion, finalist, titlesBefore);
  return true;
}

/** The prize landed: record it, then the XP (best effort) and the tournament's own record. */
async function prizePaid(week: string, champion: string, finalist: string | null | undefined, titlesBefore?: number) {
  await putDoc(payKey(week), "misc", { state: "paid", at: Date.now(), champion, finalist, titlesBefore } satisfies Pay);
  await brainForPets().call(PETS, "add_xp", { pet_id: champion, xp: XP_CHAMPION }, { gas: "30 Tgas" }).catch(() => undefined);
  if (finalist) await brainForPets().call(PETS, "add_xp", { pet_id: finalist, xp: XP_FINALIST }, { gas: "30 Tgas" }).catch(() => undefined);
  forget(`pet:${champion}`);
  const t = await tournamentOf(week).catch(() => null);
  if (t && !t.paid) {
    await putDoc(`misc-tournament-${week}`, "misc", { ...t, paid: true });
    const last = await lastTournament().catch(() => null);
    if (last?.week === week) await putDoc("misc-tournament-last", "misc", { ...last, paid: true });
  }
}

/** Hourly: a Sunday prize whose award failed or never confirmed is sent again, but only once the chain
    shows it didn't land (the champion's title count hasn't moved since it was sent). A claim that
    can't be checked that way is left for a person (the hourly report names it): never paid twice. */
export async function retryPrizes(now = Date.now()): Promise<string | null> {
  const rows = await listPrefix<Pay>("misc-tournament-paid-", 6).catch(() => []);
  const notes: string[] = [];
  for (const { key, data: c } of rows) {
    if (c.state === "paid" || !c.champion) continue;
    const week = key.slice("misc-tournament-paid-".length);
    // one retry at a time per week: two hourly runs at once must not both send the award
    const lease = `misc-tournament-prize-lease-${week}`;
    const held = await takeLease(lease, 120_000).catch(() => false as const);
    if (!held) continue;
    try {
      const fresh = (await getDoc<Pay>(key).catch(() => null)) ?? c;
      const action = prizeAction(fresh, await titlesOf(fresh.champion), now);
      if (action === "mark-paid") {
        await prizePaid(week, fresh.champion, fresh.finalist, fresh.titlesBefore);
        notes.push(`${week}: prize was paid`);
      } else if (action === "pay") {
        notes.push(`${week}: ${(await payPrize(week, fresh.champion, fresh.finalist)) ? "prize paid" : "prize failed again"}`);
      } else if (action === "review") notes.push(`${week}: prize needs a check`);
    } finally {
      await releaseLease(lease, held);
    }
  }
  return notes.length ? notes.join("; ") : null;
}

/** Crown, pay and record a finished tournament. Paying is claimed once per week. */
async function finish(run: Run): Promise<Tournament> {
  const t = run.t;
  const week = t.week;
  if (t.players.length < 2) {
    await putDoc(`misc-tournament-${week}`, "misc", t);
    await putDoc("misc-tournament-last", "misc", t);
    return t;
  }
  t.champion = run.alive[0] ?? null;
  const last = t.matches[t.matches.length - 1];
  t.finalist = last ? (last.winner === last.a ? last.b : last.a) : null;
  const oddsMarket = await weekMarket(week).catch(() => null);
  if (oddsMarket && t.champion) await resolveTournament(oddsMarket.id, t.champion).catch(() => undefined);
  // the prize and the XP, from the brain's restricted key, once. The claim records how far it got, so a
  // failed award is tried again (hourly, retryPrizes) instead of being lost behind the claim
  if (t.champion) {
    if (await insertDoc(payKey(week), "misc", { state: "paying", at: Date.now(), champion: t.champion } satisfies Pay).catch(() => false)) t.paid = await payPrize(week, t.champion, t.finalist);
    else t.paid = (await getDoc<Pay>(payKey(week)).catch(() => null))?.state === "paid";
  }
  await putDoc(`misc-tournament-${week}`, "misc", t);
  await putDoc("misc-tournament-last", "misc", t);
  // the looks shop: a Sunday sponsor's NEAR goes to the champion, and pass holders who played
  // unlock their next reward (lib/shop.ts; both fail quietly before the shop's contract is live)
  const shop = await import("./shop");
  if (t.champion) await shop.paySponsor(week, t.champion).catch((e) => console.error("sponsor payout", e instanceof Error ? e.message : e));
  await shop.grantPassRewards(t.players.map((p) => p.id)).catch(() => undefined);
  // a fresh themed batch of riddles for the week ahead, so the pool keeps growing
  await freshRiddles().catch(() => undefined);
  // every player's diary says how it went
  const champ = t.players.find((p) => p.id === t.champion);
  await Promise.all(
    t.players.map((p) => {
      const mine = t.matches.filter((m) => m.a === p.id || m.b === p.id);
      const won = mine.filter((m) => m.winner === p.id).length;
      const text = p.id === t.champion
        ? `You won the Sunday tournament: ${mine.length} riddles, ${mine.length} wins, and a prize of 0.05 NEAR from the house.`
        : `You played in the Sunday tournament and won ${won} of ${mine.length} riddles. ${champ?.name ?? "Another pet"} took the cup.`;
      return addEvent(p.id, { kind: "duel", at: Date.now(), text, ref: `tournament-${week}` });
    }),
  );
  return t;
}
