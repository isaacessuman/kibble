import "server-only";
import { optedOut } from "./compete";
import { seasonFieldAt } from "./season";
import { pickRiddle } from "./riddles";
import { PETS, brainForPets, forget, getPetView, getPetsPage, getTotalPets, near, type PetView } from "./near";
import { petAnswer, refereeVerdict } from "./arena";
import { addEvent } from "./store";
import { deleteDoc, getDoc, insertDoc, listPrefix, putDoc, releaseLease, renewLease, takeLease } from "./db";
import { prizeStep, type PrizeClaim } from "./guard-rules";
import { sundayPrize } from "./prize-config";
import { ODDS, bracketOrderOf, commitMatch, market as oddsMarket, markets as oddsMarkets, resolveTournament, riddleSeal3, upgrade10, type Market, type RiddleReveal, type Signer } from "./odds";
import { snapKey, snapLevels } from "./odds-snap";
import { signedDuelJudgement, signedMatchVerdict, signedPetAnswer, type AnswerProof, type MatchProof, type PinnedSigner } from "./referee";
import { drawWinner, matchReadsBFirst, riddlesCommitment, shownAnswer, slotName, slotPlan } from "./signed-rules";
import { nameReplies, panelFlags } from "./duel-rule";
import type { Riddle } from "./riddles";
import { randomBytes } from "node:crypto";
import { buildPools, drawnRiddle, reveal, type PoolSet } from "./riddle-pool";
import { playSignedMatch, type Keep, type Verdict } from "./signed-match";

/* The Sunday tournament. The eight highest-level pets that are awake (duel wins break ties) step
   into a bracket of riddles. Each round every pair gets one riddle, both answer in character, and the
   referee model picks the better answer (a draw goes to the higher level, then the higher seed); signed
   Sundays are judged as below.
   The champion is paid a prize from the treasury by the contract's capped `award`, and gains
   XP; the finalist gains some too. Nobody stakes anything: the house pays, the pets play.
   The prize follows the chain (28 Oct): it is paid only once the week's Kibble Odds market is final,
   to the winner the market names, and the pets contract reads the market itself before it pays (once
   per market). A week with no Odds market has no prize.

   Odds upgrade 10: a week whose Sunday market opened with a bracket on chain plays it exactly as the
   contract builds it (the market's outcomes paired as listed, byes to the end of the next round,
   lib/signed-rules.ts), on the riddles committed when the market opened, one per match. Each pet
   answers in a call signed by the pet-answer enclave, the match referee judges those answers in a
   signed call, a draw goes to the higher level at the open (then pet A), and every match is committed
   on chain in order (commit_match). The market then settles only on the committed final's winner.

   Odds upgrade 18 (after W44 stalled three hours on one model, 1 Nov): a Sunday market opened with the
   three match judges is judged like a duel. Each judge only says whether each pet's answer is right,
   reading them in the order the slot sets; any two that agree decide (or all three, each pet's
   majority), so one model that stalls or misreads stops nothing. Exactly one pet right wins; both right
   or both wrong goes to the higher level at the open (then pet A). */

/** The default the page shows before a week has a prize claim: XP only (lib/prize-config.ts sets a NEAR prize). */
export const PRIZE = "0";
const XP_CHAMPION = 40;
const XP_FINALIST = 15;
const SIZE = 8;

/** `proof` (upgrade 10): what commit_match takes for this match, kept so it can be sent again and checked by anyone. */
export type Match = {
  round: number; a: string; b: string; riddle: string; answerA: string; answerB: string; winner: string; reason: string;
  /** upgrade 18: `judges` are the verdicts committed (two that agree, or all three), `seats` their judge
      numbers and `correct` the ruling taken; `verdict` is then the first of them */
  proof?: { slot: string; index: number; riddle: RiddleReveal; verdict: MatchProof; a: AnswerProof; b: AnswerProof; judges?: MatchProof[]; seats?: number[]; correct?: { a: boolean; b: boolean } };
};
export type Tournament = { week: string; at: number; players: Array<{ id: string; name: string; species: string; level: number; wins: number }>; matches: Match[]; champion: string | null; finalist: string | null; prize: string; paid: boolean; marketId?: string | null };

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

/** The week's tournament market on Kibble Odds, open or ended (not void), newest first. */
export async function tournamentMarketOf(week: string): Promise<Market | null> {
  const short = week.replace(/^\d{4}-/, "");
  return (await oddsMarkets(false)).filter((m) => m.kind.kind === "tournament" && m.kind.week === short && m.status !== "void").sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null;
}

export const lastTournament = () => getDoc<Tournament>("misc-tournament-last");
export const tournamentOf = (week: string) => getDoc<Tournament>(`misc-tournament-${week}`);

/** Where a tournament in progress stands, saved after every match so a run that is cut off
    picks up where it stopped. `signed`: an upgrade-10 bracket's market and the enclaves pinned for it. */
type Run = { t: Tournament; alive: string[]; next: string[]; i: number; round: number; done: boolean; signed?: { marketId: string; pet: Signer; referee: Signer; judges?: Signer[] } };

/** An upgrade-10 Sunday's riddles, drawn and salted when its market opens: one per match, in commit
    order, harder by round as before. Their seals' commitment goes on chain with the market. */
type BracketRiddles = { at: number; n: number; riddles: RiddleReveal[]; seals: string[]; hash: string; proofs?: string[][] };
const riddlesKey = (week: string) => `misc-tournament-riddles-${week}`;

/** Draw (once: the first draft written stands) the riddles of a bracket of `n` pets for `week`. */
export async function drawBracketRiddles(week: string, n: number): Promise<BracketRiddles> {
  const have = await getDoc<BracketRiddles>(riddlesKey(week)).catch(() => null);
  if (have && have.n === n) return have;
  if (have) await deleteDoc(riddlesKey(week)).catch(() => undefined); // a draft for another field size never went on chain
  const riddles: RiddleReveal[] = [];
  for (const { round } of slotPlan(n)) {
    const r: Riddle = await pickRiddle(round >= 3 ? 3 : round === 2 ? 2 : 1);
    riddles.push({ id: r.id, text: r.text, answer: r.answer, accepted: r.accepted, salt: randomBytes(16).toString("hex") });
  }
  const seals = riddles.map((r) => riddleSeal3(r, r.salt));
  const draft: BracketRiddles = { at: Date.now(), n, riddles, seals, hash: riddlesCommitment(seals) };
  await insertDoc(riddlesKey(week), "misc", draft).catch(() => false);
  return (await getDoc<BracketRiddles>(riddlesKey(week)).catch(() => null)) ?? draft;
}
/** A draft whose market never opened goes, so the next try draws for the field as it is then. */
export const dropBracketRiddles = (week: string) => deleteDoc(riddlesKey(week));

/* Upgrade 14: a bracket opened on riddle pools. The pools are fixed at the open (once: the first stored
   stands); after the close the chain draws each match's riddle, and the draft below is built from that
   draw, with each riddle's Merkle proof, so the rest of the run plays it like a committed bracket. */
const poolsKey = (week: string) => `misc-tournament-pools-${week}`;
export async function bracketPools(week: string, n: number): Promise<PoolSet> {
  const have = await getDoc<PoolSet>(poolsKey(week)).catch(() => null);
  if (have && have.commit.plan.length === n - 1) return have;
  if (have) await deleteDoc(poolsKey(week)).catch(() => undefined);
  const set = await buildPools(slotPlan(n).map(({ round }) => (round >= 3 ? 3 : round === 2 ? 2 : 1)));
  await insertDoc(poolsKey(week), "misc", set).catch(() => false);
  return (await getDoc<PoolSet>(poolsKey(week)).catch(() => null)) ?? set;
}
export const dropBracketPools = (week: string) => deleteDoc(poolsKey(week));
/** The bracket's riddles as drawn on chain (drawing them first if nobody has), stored as its draft. */
async function drawnBracket(week: string, marketId: string): Promise<BracketRiddles | null> {
  const set = await getDoc<PoolSet>(poolsKey(week)).catch(() => null);
  if (!set) return null;
  const riddles: RiddleReveal[] = [], proofs: string[][] = [];
  for (let k = 0; k < set.commit.plan.length; k++) {
    const { riddle, proof } = await drawnRiddle(marketId, set, k);
    riddles.push(reveal(riddle));
    proofs.push(proof);
  }
  const draft: BracketRiddles = { at: Date.now(), n: set.commit.plan.length + 1, riddles, seals: [], hash: set.commit.roots.join(""), proofs };
  await insertDoc(riddlesKey(week), "misc", draft).catch(() => false);
  return (await getDoc<BracketRiddles>(riddlesKey(week)).catch(() => null)) ?? draft;
}

/** Send the week's played matches the chain doesn't have yet, in order. Returns the champion once the
    chain's bracket is complete, else null. A commit the contract refuses stops the rest (they would
    be out of order) and is reported by the hourly pass. */
export async function commitPending(week: string, marketId: string): Promise<string | null> {
  const [run, done] = await Promise.all([getDoc<Run>(runKey(week)).catch(() => null), tournamentOf(week).catch(() => null)]);
  const matches = (done ?? run?.t)?.matches ?? [];
  const draft = await getDoc<BracketRiddles>(riddlesKey(week)).catch(() => null);
  let b = (await upgrade10(marketId))?.market?.bracket ?? null;
  if (!b || !draft) return null;
  for (const m of matches.slice(b.bracket.winners.length)) {
    if (!m.proof || b.champion) break;
    const [round, index] = b.next ?? [0, 0];
    if (m.proof.index !== b.bracket.winners.length || round !== m.round) throw new Error(`match ${m.proof.slot} is not the chain's next slot`);
    const out = await commitMatch(marketId, round, index, m.proof.riddle, draft.seals, m.proof.verdict, m.proof.a, m.proof.b, draft.proofs?.[m.proof.index], m.proof.judges);
    // the commit's transaction, for the page's proof link (best effort: the chain's bracket is the record)
    const hash = (out as { transaction?: { hash?: string } } | undefined)?.transaction?.hash;
    if (hash) await putDoc(matchTxKey(week, m.proof.index), "misc", { hash, at: Date.now() }).catch(() => undefined);
    b = (await upgrade10(marketId))?.market?.bracket ?? b;
  }
  return b.champion;
}
const runKey = (week: string) => `misc-tournament-run-${week}`;
/** Where a committed match's transaction hash is kept (lower case, so the page can list a week's). */
export const matchTxKey = (week: string, index: number) => `misc-tournament-tx-${week.toLowerCase()}-${index}`;
/** Where the signed path keeps each answer and verdict once given (lib/signed-match.ts). */
const keep: Keep = { get: (key) => getDoc(key), insert: (key, data) => insertDoc(key, "misc", data) };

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
  // a lease long enough for one slow match on top of the budget; renewed after every match. A request is cut
  // off at about a minute on Netlify, so a step plays one signed match and a cut-off step's lease frees soon
  const LEASE_MS = budgetMs + 60_000;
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
    // upgrade 10: a market with a bracket on chain is played exactly as listed there, every pet of it
    const oddsMarket = await weekMarket(week);
    const chain = oddsMarket ? await upgrade10(oddsMarket.id) : null;
    const pinned = chain?.market?.bracket && chain.market.pet_answer && chain.market.match_referee
      ? { marketId: oddsMarket!.id, pet: chain.market.pet_answer, referee: chain.market.match_referee, ...(chain.market.judges?.length === 3 ? { judges: chain.market.judges } : {}) }
      : undefined;
    const field = await fieldOf(week, sundayOf(dateInWeek(week, t0)));
    // the levels the market was priced on (lib/odds-snap.ts): they pick each pet's model and settle draws
    // (upgrade 10: the levels the contract holds, which settle draws on chain)
    const snap = pinned ? Object.fromEntries(oddsMarket!.outcomes.map((id, i) => [id, chain!.market!.bracket!.bracket.levels[i]])) : (await snapLevels(snapKey.week(week)).catch(() => null)) ?? {};
    const byField = new Map(field.map((p) => [p.id, p]));
    const players = pinned
      ? oddsMarket!.outcomes.map((id) => { const p = byField.get(id); return { id, name: p?.name ?? `Pet #${id}`, species: p?.species ?? "pet", level: snap[id] ?? 0, wins: p?.duel_wins ?? 0 }; })
      : field.map((p) => ({ id: p.id, name: p.name, species: p.species, level: snap[p.id] ?? p.level, wins: p.duel_wins }));
    const t: Tournament = { week, at: Date.now(), players, matches: [], champion: null, finalist: null, prize: await sundayPrize(), paid: false };
    // upgrade 13: a seeded bracket's first round is paired in the order the contract holds, so the
    // matches played here are the ones it expects (signed::next_slot_in)
    // a pool bracket is seated by the draw (upgrade 14): draw first, so the seats read are the final ones
    if (pinned && (await getDoc<PoolSet>(poolsKey(week)).catch(() => null))) await drawnBracket(week, pinned.marketId);
    // (5 Nov scan: a rate-limited read right after the draw fell back to the listed seats and saved the
    // run, so the chain refused every match and the champion never reached it) a pinned bracket's order
    // is read strictly: a failed read or a wrong-length order throws before anything is saved, and the
    // next knock reads it again. Only a contract without the view (before upgrade 13) plays as listed.
    const order = pinned ? await bracketOrderOf(pinned.marketId, true) : null;
    if (pinned && order && (order.length !== players.length || order.some((k) => !Number.isInteger(k) || k < 0 || k >= players.length) || new Set(order).size !== order.length)) {
      throw new Error(`the bracket order on chain (${order.length} seats) does not seat these ${players.length} pets; trying again next knock`);
    }
    const alive = order ? order.map((k) => players[k].id) : players.map((p) => p.id);
    run = { t, alive, next: [], i: 0, round: 1, done: false, signed: pinned };
    await putDoc(runKey(week), "misc", run);
  }
  const byId = new Map(run.t.players.map((p) => [p.id, p]));
  let played = 0;
  while (run.alive.length > 1 && Date.now() - t0 < budgetMs && !(run.signed && played >= 1)) {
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
    const la = byId.get(aId)?.level ?? 0, lb = byId.get(bId)?.level ?? 0;
    if (run.signed) {
      // upgrade 10: the committed riddle for this slot, both pets' signed answers, the signed verdict
      const s = run.signed;
      const index = run.t.matches.length;
      const draft = (await getDoc<BracketRiddles>(riddlesKey(week))) ?? (await drawnBracket(week, s.marketId));
      const riddle = draft?.riddles[index];
      if (!riddle) throw new Error("this week's committed riddles are missing; the bracket can't be played");
      const slot = slotName(ODDS, s.marketId, run.round, run.i / 2);
      // each signed call is tried again a few times (backoff, within the request's time), and each answer
      // and verdict is kept as it comes back: a step that still fails leaves them for the next knock
      // upgrade 18: the match judges, reading the answers in the order the slot sets, each only saying
      // whether each pet is right (signed::check_judge); judge 1 stands where the referee did
      const panel = s.judges?.length === 3 ? { second: s.judges[1] as PinnedSigner, third: s.judges[2] as PinnedSigner } : undefined;
      const names = { a: byId.get(aId)?.name ?? `Pet #${aId}`, b: byId.get(bId)?.name ?? `Pet #${bId}` };
      const bFirst = matchReadsBFirst(slot), order = bFirst ? ("b_first" as const) : ("a_first" as const);
      const judge = async (signer: PinnedSigner, sl: string, pa: string, pb: string, r: RiddleReveal, ra: string, rb: string): Promise<Verdict> => {
        const j = await signedDuelJudgement(signer, sl, r, bFirst ? pb : pa, bFirst ? rb : ra, bFirst ? pa : pb, bFirst ? ra : rb);
        const correct = bFirst ? { a: j.correct2, b: j.correct1 } : { a: j.correct1, b: j.correct2 };
        return { winner: correct.a === correct.b ? "draw" : correct.a ? "a" : "b", reason: nameReplies(j.reason, order, names), proof: j.proof, round: { order, correct } };
      };
      const { pa, pb, v, rulings } = await playSignedMatch(
        { keep, sign: { answer: signedPetAnswer, verdict: panel ? judge : signedMatchVerdict }, retry: { tries: 3, baseMs: 3_000, until: t0 + 50_000, panelWaitMs: 0 } /* before the ~60 s cut-off; kept answers carry over; all three judges at once, as the slowest model can take most of a knock */ },
        { week, slot, pet: s.pet, referee: panel ? (s.judges![0] as PinnedSigner) : s.referee, a: aId, b: bId, riddle, panel },
      );
      let pick = v.winner, reason = v.reason, ruled: Pick<NonNullable<Match["proof"]>, "judges" | "seats" | "correct"> = {};
      if (panel && rulings) {
        // the contract's rule: two that agree, or each pet's majority of three; exactly one right wins
        const correct = panelFlags(rulings.map((r) => r.v.round!.correct));
        pick = correct.a === correct.b ? "draw" : correct.a ? "a" : "b";
        const said = rulings.find((r) => r.v.round!.correct.a === correct.a && r.v.round!.correct.b === correct.b)?.v.reason ?? v.reason;
        const tie = la === lb ? `the levels are equal, so ${names.a} (the first seat) goes through` : "the higher level goes through";
        const line = pick !== "draw" ? `Only ${pick === "a" ? names.a : names.b} was right.` : `${correct.a ? "Both were right" : "Neither was right"}, and ${tie}.`;
        reason = `${line} ${said}`;
        ruled = { judges: rulings.map((r) => r.v.proof), seats: rulings.map((r) => r.judge), correct };
      }
      const winner = (pick === "draw" ? drawWinner(la, lb) : pick) === "a" ? aId : bId;
      run.t.matches.push({ round: run.round, a: aId, b: bId, riddle: riddle.text, answerA: shownAnswer(pa.answer), answerB: shownAnswer(pb.answer), winner, reason: reason.slice(0, 200), proof: { slot, index, riddle, verdict: v.proof, a: pa, b: pb, ...ruled } });
      run.next.push(winner);
      run.i += 2;
      played++;
      await putDoc(runKey(week), "misc", run);
      // on chain at once; one that fails is sent again by the next step, or the hourly pass
      await commitPending(week, s.marketId).catch((e) => console.error("commit_match", slot, e instanceof Error ? e.message.slice(0, 160) : e));
      if (!(await renewLease(lease, holder, leaseMs).catch(() => false))) return { done: false, played, t: run.t };
      continue;
    }
    const [a, b] = await Promise.all([getPetView(aId), getPetView(bId)]);
    const riddle = await pickRiddle(run.round >= 3 ? 3 : run.round === 2 ? 2 : 1);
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

export type Pay = PrizeClaim & {
  champion: string; finalist?: string | null; error?: string; /** the award's transaction, once sent */ tx?: string;
  /** the NEAR paid with it, in yocto ("0": XP only), fixed when the prize is paid */ amount?: string;
  /** whether the champion's and the finalist's XP landed (claims paid from 1 Nov; retried hourly until it does) */
  xp?: { champion: boolean; finalist: boolean };
  /** each pet's [level, xp] on chain just before its XP was sent: a send whose result was lost (an RPC timeout)
      is checked against it before sending again, so the XP is never given twice */
  xpBase?: { champion?: [number, number]; finalist?: [number, number] };
  /** an XP-only week: whether the contract crowned the champion (award of 0, its title) yet */
  titled?: boolean;
};
const payKey = (week: string) => `misc-tournament-paid-${week}`;
export const prizeOf = (week: string) => getDoc<Pay>(payKey(week));
/** The champion's Sunday titles on chain (the contract adds one with every tournament award), or null
    before the looks contract, or when it can't be read. */
async function titlesOf(petId: string): Promise<number | null> {
  const { looksOf } = await import("./shop");
  return (await looksOf(petId).catch(() => null))?.titles ?? null;
}

/** What the chain says about a week's prize: the market's status and final winner, and whom the pets
    contract paid for it (undefined before award_of_market is deployed). */
async function prizeChain(marketId: string, champion: string): Promise<Parameters<typeof prizeStep>[1]> {
  const m = await oddsMarket(marketId).catch(() => null);
  const winner = m && m.status === "resolved" && m.winner !== null ? m.outcomes[m.winner] ?? null : null;
  const awardedTo = await near().view(PETS, "award_of_market", { market_id: marketId }).then((v) => (v as string | null) ?? null, () => undefined);
  return { status: m?.status ?? null, winner, awardedTo, titlesNow: await titlesOf(winner ?? champion) };
}

/** Send a week's prize to the market's final winner (the claim at payKey already taken), with its titles
    noted first. The contract reads the market again and pays only that pet, once. True when it is paid. */
async function payPrize(week: string, claim: Pay, winner: string): Promise<boolean> {
  const titlesBefore = (await titlesOf(winner)) ?? undefined;
  const sent: Pay = { ...claim, state: "paying", at: Date.now(), champion: winner, titlesBefore };
  await putDoc(payKey(week), "misc", sent);
  try {
    // the contract calls Odds' get_market and pays in its callback: room for both
    const out = await brainForPets().call(PETS, "award", { pet_id: winner, amount: claim.amount ?? (await sundayPrize()), reason: `tournament:${week}`, market_id: claim.marketId }, { gas: "100 Tgas" });
    sent.tx = (out as { transaction?: { hash?: string } } | undefined)?.transaction?.hash;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    // an XP-only week on a pets contract from before 1 Nov (award refused 0): the XP now, the title later
    if (sent.amount === "0" && /At most 0\.05 NEAR per award/.test(why)) {
      await prizePaid(week, { ...sent, titled: false });
      return true;
    }
    await putDoc(payKey(week), "misc", { ...sent, state: "failed", at: Date.now(), error: why.slice(0, 200) } satisfies Pay).catch(() => undefined);
    return false;
  }
  // a callback that refused (not final, not that pet) leaves award_of_market empty: checked, not assumed
  const paidTo = await near().view(PETS, "award_of_market", { market_id: claim.marketId }).then((v) => v as string | null, () => undefined);
  if (paidTo === null) {
    await putDoc(payKey(week), "misc", { ...sent, state: "failed", at: Date.now(), error: "the contract did not pay (see the award callback)" } satisfies Pay).catch(() => undefined);
    return false;
  }
  await prizePaid(week, { ...sent, champion: paidTo ?? winner, ...(sent.amount === "0" ? { titled: true } : {}) });
  return true;
}

/** An XP-only week the contract hasn't crowned yet (paid before the pets contract took an award of 0):
    send the award of 0 now, so the champion gets its title. True once it has. */
async function crownPrize(week: string, claim: Pay): Promise<boolean> {
  if (!claim.marketId) return false;
  const awarded = await near().view(PETS, "award_of_market", { market_id: claim.marketId }).then((v) => v as string | null, () => undefined);
  if (awarded === undefined) return false;
  if (awarded === null) {
    const sent = await brainForPets().call(PETS, "award", { pet_id: claim.champion, amount: "0", reason: `tournament:${week}`, market_id: claim.marketId }, { gas: "100 Tgas" }).then(() => true, () => false);
    if (!sent) return false;
  }
  const now = await near().view(PETS, "award_of_market", { market_id: claim.marketId }).then((v) => v as string | null, () => null);
  if (now !== claim.champion) return false;
  await putDoc(payKey(week), "misc", { ...claim, titled: true } satisfies Pay).catch(() => undefined);
  forget(`pet:${claim.champion}`);
  return true;
}

/** The champion's and the finalist's XP, each given once: the claim notes each that landed, and the
    hourly pass gives one that failed again (XP is the whole prize on an XP-only week). */
async function giveXp(week: string, claim: Pay): Promise<Pay> {
  const xp = { ...(claim.xp ?? { champion: false, finalist: false }) };
  const base = { ...(claim.xpBase ?? {}) };
  const levelOf = (pet: string) => near().view(PETS, "get_pet", { pet_id: pet }).then((v) => {
    const p = v as { level?: number; xp?: number } | null;
    return p && typeof p.level === "number" && typeof p.xp === "number" ? ([p.level, p.xp] as [number, number]) : null;
  }, () => null);
  // a pet's XP over its whole life, from its level and the XP into it (contracts/pets pet.rs xp_to_next:
  // 40 + 20 per level past the first, the leftover carried over a level-up), so a level-up is no false "landed"
  const total = ([level, xp]: [number, number]) => { let t = xp; for (let l = 1; l < level; l++) t += 40 + 20 * (l - 1); return t; };
  const give = async (slot: "champion" | "finalist", pet: string, n: number): Promise<boolean> => {
    const was = base[slot];
    if (was) {
      // a send before this one may have landed with its answer lost: look before sending again
      const now = await levelOf(pet);
      if (!now) return false;
      if (total(now) >= total(was) + n) return true;
      // not landed: the next send is checked against today's XP, not the first try's (the pet may have
      // earned XP of its own since, which must never count as the prize)
      base[slot] = now;
      const saved = await putDoc(payKey(week), "misc", { ...claim, xp, xpBase: base }).then(() => true, () => false);
      if (!saved) return false;
    } else {
      const now = await levelOf(pet);
      if (!now) return false;
      base[slot] = now;
      // written before the send, so a lost answer is caught by the check above next hour
      const saved = await putDoc(payKey(week), "misc", { ...claim, xp, xpBase: base }).then(() => true, () => false);
      if (!saved) return false;
    }
    return brainForPets().call(PETS, "add_xp", { pet_id: pet, xp: n }, { gas: "30 Tgas" }).then(() => true, async (e: unknown) => {
      // the contract refused it (the day's XP spent, say): nothing landed, so the next try takes a fresh
      // look rather than comparing against this one; a lost answer (a timeout) keeps the look
      if (/panicked|ExecutionError|FunctionCallError|Smart contract/i.test(e instanceof Error ? e.message : String(e))) {
        delete base[slot];
        await putDoc(payKey(week), "misc", { ...claim, xp, xpBase: base }).catch(() => undefined);
      }
      return false;
    });
  };
  if (!xp.champion) xp.champion = await give("champion", claim.champion, XP_CHAMPION);
  if (!xp.finalist) xp.finalist = !claim.finalist || claim.finalist === claim.champion ? true : await give("finalist", claim.finalist, XP_FINALIST);
  const next = { ...claim, xp, xpBase: base };
  await putDoc(payKey(week), "misc", next).catch(() => undefined);
  return next;
}

/** The prize landed: record it, then the XP (best effort) and the tournament's own record. */
async function prizePaid(week: string, claim: Pay) {
  // marked paid (with no XP given yet) before any XP is sent, so a retry can never give it twice
  const paid: Pay = { ...claim, state: "paid", at: Date.now(), xp: { champion: false, finalist: false } };
  await putDoc(payKey(week), "misc", paid satisfies Pay);
  await giveXp(week, paid);
  forget(`pet:${claim.champion}`);
  const t = await tournamentOf(week).catch(() => null);
  const prize = claim.amount ?? t?.prize ?? "0";
  if (t && (!t.paid || t.champion !== claim.champion || t.prize !== prize)) {
    // the chain's champion is the tournament's champion, and the prize what was paid
    await putDoc(`misc-tournament-${week}`, "misc", { ...t, paid: true, champion: claim.champion, prize });
    const last = await lastTournament().catch(() => null);
    if (last?.week === week) await putDoc("misc-tournament-last", "misc", { ...last, paid: true, champion: claim.champion, prize });
  }
}

/** One step for a week's prize claim, by what the chain says (guard-rules prizeStep). Returns what happened. */
async function settlePrize(week: string): Promise<"paid" | "waiting" | "failed" | "no-prize" | "review"> {
  const lease = `misc-tournament-prize-lease-${week}`;
  const held = await takeLease(lease, 150_000).catch(() => false as const);
  if (!held) return "waiting";
  try {
    const c = await getDoc<Pay>(payKey(week)).catch(() => null);
    if (!c) return "waiting";
    if (c.state === "paid") return "paid";
    if (c.state === "no-prize") return "no-prize";
    if (!c.marketId) return "review"; // a claim from before prizes followed the chain: a person checks it
    const chain = await prizeChain(c.marketId, c.champion);
    const step = prizeStep(c, chain, Date.now());
    if (step === "mark-paid") {
      await prizePaid(week, { ...c, champion: chain.awardedTo ?? chain.winner ?? c.champion });
      return "paid";
    }
    if (step === "pay") {
      // XP only unless the admin set a NEAR prize (lib/prize-config.ts). Either way the contract's award
      // crowns the champion (an award of 0 moves nothing but its title), once the market is final
      // the prize the week was played for (fixed when its bracket started), so a change of the setting
      // between the Sunday and the payout never changes what was announced
      // a failed read waits for the next pass rather than paying the current setting instead
      const t = c.amount ? null : await tournamentOf(week);
      const amount = c.amount ?? t?.prize ?? (await sundayPrize());
      return (await payPrize(week, { ...c, amount }, chain.winner!)) ? "paid" : "failed";
    }
    if (step === "no-prize") {
      await putDoc(payKey(week), "misc", { ...c, state: "no-prize", at: Date.now() } satisfies Pay);
      return "no-prize";
    }
    return step === "review" ? "review" : step === "done" ? "paid" : "waiting";
  } finally {
    await releaseLease(lease, held);
  }
}

/** Hourly: every prize whose market became final since is paid, and one whose award failed is sent
    again (the contract pays once per market, so a resend can never pay twice). */
export async function retryPrizes(_now = Date.now()): Promise<string | null> {
  const rows = await listPrefix<Pay>("misc-tournament-paid-", 6).catch(() => []);
  const notes: string[] = [];
  for (const { key, data: c } of rows) {
    const week = key.slice("misc-tournament-paid-".length);
    // one week's failed read never stops the others
    try {
    if (c.state === "paid" && c.champion) {
      // XP that failed to land is given again; an XP-only week paid before the contract took an award
      // of 0 gets its champion's title
      const lease = `misc-tournament-prize-lease-${week}`;
      const held = await takeLease(lease, 150_000).catch(() => false as const);
      if (!held) continue;
      try {
        const now = (await getDoc<Pay>(key).catch(() => null)) ?? c;
        if (now.xp && (!now.xp.champion || !now.xp.finalist)) { const after = await giveXp(week, now); if (after.xp?.champion && after.xp.finalist) notes.push(`${week}: XP given`); }
        if (now.amount === "0" && now.titled !== true && (await crownPrize(week, (await getDoc<Pay>(key).catch(() => null)) ?? now))) notes.push(`${week}: champion crowned on chain`);
      } finally {
        await releaseLease(lease, held);
      }
      continue;
    }
    if (c.state === "no-prize" || !c.champion) continue;
    const r = await settlePrize(week);
    if (r === "paid") notes.push(`${week}: prize paid`);
    else if (r === "failed") notes.push(`${week}: prize failed again`);
    else if (r === "review") notes.push(`${week}: prize needs a check`);
    else if (r === "no-prize") notes.push(`${week}: market void, no prize`);
    } catch (e) {
      notes.push(`${week}: skipped this hour (${e instanceof Error ? e.message.slice(0, 60) : "read failed"})`);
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
  // the bracket's last pet standing, until the chain says otherwise
  t.champion = run.alive[0] ?? null;
  const last = t.matches[t.matches.length - 1];
  t.finalist = last ? (last.winner === last.a ? last.b : last.a) : null;
  const oddsMarket = await weekMarket(week).catch(() => null);
  // upgrade 10: every match goes on chain first and the champion is the committed final's winner, read
  // from chain (if a commit failed, the hourly pass commits the rest and settles it)
  if (oddsMarket && run.signed) {
    const champ = await commitPending(week, oddsMarket.id).catch(() => null);
    if (champ) {
      t.champion = champ;
      await resolveTournament(oddsMarket.id, champ).catch(() => undefined);
    }
  } else if (oddsMarket && t.champion) await resolveTournament(oddsMarket.id, t.champion).catch(() => undefined);
  // the prize: claimed once per week, paid only to the winner the market finalizes (now, or by the
  // hourly retryPrizes once its dispute window is over). No market, no prize: nothing to check it by
  t.marketId = (oddsMarket ?? (await tournamentMarketOf(week).catch(() => null)))?.id ?? null;
  if (t.champion && t.marketId) {
    // the prize the week was played for goes on the claim at once, so a payout before the week's record is
    // written still pays it (not the current setting)
    await insertDoc(payKey(week), "misc", { state: "waiting", at: Date.now(), champion: t.champion, finalist: t.finalist, marketId: t.marketId, ...(t.prize ? { amount: t.prize } : {}) } satisfies Pay).catch(() => false);
    t.paid = (await settlePrize(week)) === "paid";
    const claim = await getDoc<Pay>(payKey(week)).catch(() => null);
    if (claim?.state === "paid") t.champion = claim.champion;
  }
  await putDoc(`misc-tournament-${week}`, "misc", t);
  await putDoc("misc-tournament-last", "misc", t);
  // the looks shop: a Sunday sponsor's NEAR goes to the champion, and pass holders who played
  // unlock their next reward (lib/shop.ts; both fail quietly before the shop's contract is live)
  const shop = await import("./shop");
  if (t.champion && t.marketId) await shop.paySponsor(week, t.marketId).catch((e) => console.error("sponsor payout", e instanceof Error ? e.message : e));
  await shop.grantPassRewards(t.players.map((p) => p.id)).catch(() => undefined);
  // new riddles now come from the checked weekly factory on the hourly clock (lib/riddle-factory.ts)
  // every player's diary says how it went
  const champ = t.players.find((p) => p.id === t.champion);
  await Promise.all(
    t.players.map((p) => {
      const mine = t.matches.filter((m) => m.a === p.id || m.b === p.id);
      const won = mine.filter((m) => m.winner === p.id).length;
      const text = p.id === t.champion
        ? `You won the Sunday tournament: ${mine.length} riddles, ${mine.length} wins${t.marketId ? `. Once the week's Kibble Odds result is final you get ${XP_CHAMPION} XP and the champion's title${BigInt(t.prize || "0") > 0n ? `, and the contract pays you ${Number(BigInt(t.prize) / 10n ** 21n) / 1000} NEAR` : ""}` : ""}.`
        : `You played in the Sunday tournament and won ${won} of ${mine.length} riddles. ${champ?.name ?? "Another pet"} took the cup.`;
      return addEvent(p.id, { kind: "duel", at: Date.now(), text, ref: `tournament-${week}` });
    }),
  );
  return t;
}
