import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { optedOut } from "./compete";
import { seasonFieldAt } from "./season";
import { ODDS_UPGRADE7_FROM } from "./odds-upgrade";
import { randomBytes } from "node:crypto";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, BRAIN, NETWORK, PETS, brainForAutoAccept, brainForPets, forget, getPetView, getPetsOf, getPetsPage, getTotalPets, near, type PetView } from "./near";
import { spotlightPets } from "./spotlight";
import { autoAcceptOf } from "./auto-accept";
import { PAIR_CAP, autoAcceptRefusal } from "./auto-accept-rules";
import { HANDICAP, fightOdds, fighterOf } from "./fight";
import { arenaCall, arenaDraws, arenaEstimates, arenaMoods, arenaPersonal, commitDuelRiddle, commitPosted, drawHold, duelFight, duelsForPet, getDuel, petAnswer, runDuel } from "./arena";
import { dropSnapUnlessOpened, snapLevel, snapLevels, snapshot, snapKey } from "./odds-snap";
import { BARRED_CAP, fitBarred } from "./odds-field";
import { duelIdFromOutcome } from "./guard-rules";
import { deleteDoc, getDoc, insertDoc, putDoc, releaseLease, takeLease } from "./db";
import { sendTelegram } from "./telegram";
import { poolMode } from "./odds";
import { DUEL_B, RIDDLE_B, SEASON_B, fitB, poolRoom, reserveOf, stakedToday, takesOpening, type Opening, tournamentB, book, clarify, marketForDuel, marketForDuelStrict, finalize, live, markets, notesStrict, openDuelMarket, openRiddleMarket, takesDraw, riddleSeal2, riddleSeal3, openSeasonMarket, openTournamentMarket, payPet, resolveDuel, refereeOf, heldBond, releaseBond, resolveRiddleSigned, resolveRiddlePanel, resolveTournament, commitRiddle as commitOnChain, sealHeld, sealRiddle, signedMode, upgrade10, judgesReady, voidStale, ODDS, type Market } from "./odds";
import { signedPetAnswer, signedRiddleVerdict, type AnswerProof, type RiddleProof, type SignedRiddleVerdict } from "./referee";
import { askPanel } from "./signed-match";
import { bracketPools, commitPending, drawBracketRiddles, dropBracketPools, dropBracketRiddles, tournamentMarketOf, tournamentOf, weekMarket, weekOf } from "./tournament";
import { pickRiddle, type Riddle } from "./riddles";
import { drawStats, measuredDraw } from "./draw-rate";
import { duelTier } from "./signed-rules";
import { RIDDLE_DAY_DIFFICULTY, depthB, duelOpening, duelOpening3, toPpm, type DuelElo, riddleOpening, seasonOpening, stakeOf, sundayOpening, sundayOpeningRandomSeats, tiltedB } from "./opening-odds";
import { SEASONS, chainId, firstCounted, replacedChainId, restBefore, restOverlapping, seasonCrownKey, seasonMarket, seasonOfSunday, standings, type SeasonCrown } from "./season";
import { checkAlerts } from "./odds-alerts";
import { duelElo } from "./elo";
import { HOLD_AFTER_CLOSE, holdOf, holdingMarkets } from "./odds-holds";
import { buildPools, drawnRiddle, type PoolSet } from "./riddle-pool";

/* Kibble Odds runs itself from the hourly check:
   - Featured duels: two a day, bells at 12:00 and 18:00 UTC. Six hours before each bell a house pet
     of players.kibble.near challenges a house pet of the featured owner (the relayer), the second
     owner accepts, and a duel market opens closing at the bell. Two owners are needed because the
     arena refuses an account accepting its own challenge.
   - At the bell: the duel runs (sealed riddle, no whispers) and the market settles from the arena.
   - Stragglers: markets past their bell whose duel already settled are resolved.
   - Monday: the week's Sunday market opens over the tournament's field, closing Sunday 10:00 UTC.
   - Riddle of the day (Predict): from midnight UTC, a Yes/No market for each of the three highest-level
     awake pets, "will it crack today's riddle?", closing at 12:00 UTC. Then a riddle is drawn and its
     hash sealed on chain, the pet answers on its own, and the market settles on the referee's verdict.
   - Seasons (Trade): a season market over every pet opens with the season and is resolved to the
     pet with the most Sunday-tournament points once the last Sunday is played (lib/season.ts). Its
     pets are held like those of riddle and Sunday markets, until its close plus two days (Isaac,
     25 Oct; lib/odds-holds.ts). Duel markets hold nothing. A held pet can't be linked to a wallet
     either (link_owner checks the hold), so a guest's Season 1 pet stays a guest pet until 24 Nov.
   - Pets' fee shares are paid into their bowls once they reach 0.01 NEAR.
   - Upgrade 10 (lib/signed-rules.ts), once both signers are registered on chain: a riddle market's
     pet answers in a signed call and the referee judges exactly that answer; a Sunday market commits
     its riddles when it opens and its bracket match by match (lib/tournament.ts); a season market
     resolves to the top of the table the contract keeps from its committed Sundays. */

const RIDDLE_PETS = 3;
const RIDDLE_CLOSE_HOUR = 12;
/** v2 records are drawn when the market opens, salted, and their hash committed on chain before
    anyone trades (commit_riddle, and a note for people); v1 records (older markets) were drawn at the
    close and can no longer settle. `proof` is the referee's signed verdict the market settled on,
    kept so anyone can check it again (app/api/odds/[id] shows it once the market is settled). */
type RiddleRecord = {
  riddle: Riddle; hash: string; salt?: string; v?: 2 | 3 | 4; poolProof?: string[]; answer?: string; cracked?: boolean; reason?: string; proof?: RiddleProof; at: number;
  /** upgrade 19: the riddle judges' verdicts it settles on (two that agree, or all three); `proof` is then the first that stands */
  panel?: Array<{ judge: 1 | 2 | 3; cracked: boolean; proof: RiddleProof }>;
};

const BELLS = [12, 18];
const OPEN_BEFORE = 6 * 3_600_000;
/* The odds contract opens no market that closes within an hour (audit O9); five minutes' margin for
   the transaction and clock skew. */
const MIN_MARKET_LIFE = 65 * 60_000;
const STAKE = "10000000000000000000000"; // 0.01 NEAR
/** Combat duels (rule 6): featured duels are fought under Handicap rules once the arena has them and this
    is switched on (COMBAT_DUELS=1); the two house stances take turns by bell. */
const COMBAT = process.env.COMBAT_DUELS === "1";
const STANCES = ["aggressive", "balanced", "defensive"];
/** Whether a duel's market takes Draw as a third outcome: the odds contract takes it (upgrade 17), and the duel
    isn't rule 7 (its estimate round all but never ends level: a Draw there is free money against the pool). The
    duel's pinned rule when it has one, else whether duels pinned now are rule 7. One rule for every duel market
    and its preview (7 Nov scan: Showtime opened with a Draw at about 50% on rule-7 duels). */
/** Whether a duel market's outcomes fit the rule its duel is pinned to: Draw for rules that can draw, none for rule
    7. An unpinned duel fits either way (it is checked again once the hold pins it). */
export async function marketFitsRule(duelId: number, m: Market): Promise<boolean> {
  const { duelSigners } = await import("./arena");
  const p = await duelSigners(duelId);
  if (!p?.rule || p.rule === 6) return true;
  return (p.rule === 7) === !m.outcomes.includes("draw");
}
export async function marketTakesDraw(duelId?: number): Promise<boolean> {
  if (!(await takesDraw())) return false;
  if (duelId !== undefined) {
    const { duelSigners } = await import("./arena");
    const p = await duelSigners(duelId);
    if (p?.rule) return p.rule !== 7;
  }
  return !(await arenaEstimates());
}
/** A combat duel's opening prices [A, B]: pet A's chance over the simulator's practice fights (lib/fight.ts),
    the same for anyone who reruns it. A fight never ends level, so its market has no Draw. */
const combatPrices = (petA: PetView, petB: PetView, rules: number, stances: [string, string]) =>
  toPpm(((p) => [p, 1 - p])(fightOdds(fighterOf(petA, stances[0]), fighterOf(petB, stances[1]), rules)), 0.05);
const PLAYERS = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
const FEATURED_OWNER = process.env.FEATURED_OWNER ?? process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);
/** The house's own accounts and the pets brain, which can add XP: barred from every market. The relayer
    stays on the list after the odds brain moved to its own account (the contract bars only the brain
    in force and the admin). */
const HOUSE_BARRED = [...new Set([PLAYERS, FEATURED_OWNER, BRAIN, process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near"])];
/** Each pet's owner, or an error: a market must never open with an owner it couldn't bar. */
async function ownerMap(ids: string[]): Promise<Map<string, string>> {
  const owners = await Promise.all(ids.map((id) => ownerOf(id)));
  if (owners.some((o) => !o)) throw new Error("could not look up every owner; trying again next hour");
  return new Map(ids.map((id, i) => [id, owners[i] as string]));
}
/** Every owner of a field and the house, or an error. The contract keeps at most 16 barred accounts and
    silently drops the rest (lib/odds-field.ts), so a longer list is refused here rather than opening
    with owners free to bet on their own pets. */
async function ownersOf(ids: string[]): Promise<string[]> {
  const list = [...new Set([...(await ownerMap(ids)).values(), ...HOUSE_BARRED])];
  if (list.length > BARRED_CAP) throw new Error(`${list.length} accounts to bar; the contract keeps ${BARRED_CAP}`);
  return list;
}

/** How long a field is held ahead of its market's open: until the full hold that follows the open
    (holds(), or the next hourly pass if this one runs out of time). */
const PRE_HOLD = 3 * 3_600_000;
/** Hold a field's pets before its market opens, so no owner can retire or pass on a pet in the blocks
    between the open and its full hold (audit 30 Oct). The brain can only lengthen a hold, never release
    one (contracts/pets set_hold is the admin's), so this hold is short: if the open then fails, it
    lapses by itself within PRE_HOLD. A pet that can't be held stops the open, to be tried next hour. */
async function holdAhead(ids: string[], now: number): Promise<void> {
  const until = BigInt(Math.max(now, Date.now()) + PRE_HOLD) * 1_000_000n;
  for (const id of ids) {
    // a pet already held past it (a season pet on a Sunday) needs no transaction
    const h = await near().view<string | null>(PETS, "market_hold_of", { pet_id: id }).catch(() => null);
    if (h != null && BigInt(h) >= until) continue;
    try { await brainForPets().call(PETS, "hold_for_market", { pet_id: id, until: String(until) }, { gas: "15 Tgas" }); }
    catch (e) { if (!/No such pet/i.test(e instanceof Error ? e.message : String(e))) throw new Error(`couldn't hold pet ${id} before the open; trying again next hour`); }
  }
}

/** The first market id opened under odds upgrade 7 (set after the deploy; older riddle markets keep their old commit path). */
const UPGRADE7_FROM = ODDS_UPGRADE7_FROM;

/** The pool's value (free + reserved), NEAR; null when the chain doesn't answer. */
async function poolValue(): Promise<number | null> {
  const bk = await book().catch(() => null);
  return bk ? (Number(BigInt(bk.pool) / 10n ** 18n) + Number(BigInt(bk.reserved) / 10n ** 18n)) / 1e6 : null;
}
/** The room a new market has under every cap of the contract (lib/odds.ts poolRoom), NEAR, read fresh
    (a market opened seconds ago is counted); null when the pool can't be read (the contract decides). */
async function room(): Promise<number | null> {
  forget("odds:book");
  const bk = await book().catch(() => null);
  if (!bk) return null;
  // today's new stakes for the four-times-the-pool cap; unread, that cap is left to the contract
  const today = await markets(false).then((l) => stakedToday(l, Date.now()), () => null);
  return poolRoom(bk, today);
}
/** A new market's depth and opening: b from the pool's size (depthB), shrunk to keep its stake when it
    opens at measured odds (tiltedB), and the stake it will take. `split` (Showtime): the market must
    leave room for that many like it, so it is fitted to that share of the room. */
async function sizing(kind: "duel" | "riddle" | "tournament" | "season", n: number, ppm: number[], fallbackB: string, order?: number[], split = 1): Promise<{ o: Opening | undefined; stake: number }> {
  const v = await poolValue();
  const b0 = v ? depthB(kind, n, v) : BigInt(fallbackB);
  if (!(await takesOpening())) return { o: undefined, stake: stakeOf(BigInt(fallbackB), n) };
  let b = tiltedB(b0, ppm);
  // a tilted market's worst case (b·ln(1/p_min)) can pass the contract's cap of 40% of the pool for one
  // market (28 Oct: W44 at measured odds needed 7.6 of a 6.8 NEAR cap): its depth shrinks to fit, at 38%
  const stake = stakeOf(b, n, ppm);
  if (v && stake > 0.38 * v) b = (b * BigInt(Math.floor(((0.38 * v) / stake) * 1e6))) / 1_000_000n;
  if (kind === "duel" || kind === "riddle") {
    // (5 Nov scan: a pool 86% reserved skipped the third riddle market and the noon featured duel with
    // 0.46 NEAR free under every cap) a duel or riddle market too big for the room opens shallower, at
    // what fits, while that holds the contract's least stake (lib/odds.ts fitB); Sundays and seasons don't
    const r = await room();
    const fit = r == null ? null : fitB(b, n, ppm, r / split);
    if (fit) b = fit;
    return { o: { prices: ppm, b: b.toString(), ...(order ? { order } : {}) }, stake: reserveOf(b, n, ppm) };
  }
  // a Sunday or a season holds its stake for days: at most a quarter of the pool, and never so much that the
  // day's featured duels and riddle markets find no room (7 Nov scan: W45 sized at 38% of a bigger pool held 50%
  // of it, and with the season the pool was 95% reserved: both 7 Nov bells were skipped)
  // aimed at 24%, a point under the contract's 25% cap on markets past two weeks, so rounding can't push a
  // season over it and have it refused every hour (8 Nov scan)
  if (v && stakeOf(b, n, ppm) > 0.24 * v) b = (b * BigInt(Math.floor(((0.24 * v) / stakeOf(b, n, ppm)) * 1e6))) / 1_000_000n;
  const r = await room();
  const fit = r == null || !v ? null : fitB(b, n, ppm, Math.max(0, r - DAILY_ROOM * v));
  if (fit) b = fit;
  return { o: { prices: ppm, b: b.toString(), ...(order ? { order } : {}) }, stake: stakeOf(b, n, ppm) };
}
/** The share of the pool a Sunday or season market leaves free for a day of featured duels and riddle markets. */
const DAILY_ROOM = 0.2;

/** Whether the house pool can set aside `need` NEAR: the contract's caps (upgrade 7: one market at most
    40% of the pool, all at most 90%; O18: a day's new stakes at most four times the pool's value). */
async function canFund(need: number): Promise<boolean> {
  const r = await room();
  if (r == null) return true; // let the contract decide
  return need <= r;
}

function signer(account: string, key: string | undefined) {
  return key ? new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account }) : null;
}

/** The bell whose market should be open by now and isn't about to ring, if any. */
function dueBell(now: number): number | null {
  const d = new Date(now);
  for (const h of BELLS) {
    const bell = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h);
    // the contract refuses a market that trades for less than an hour (audit O9): stop opening a
    // little before that, so the transaction lands in time
    if (now >= bell - OPEN_BEFORE && now < bell - MIN_MARKET_LIFE) return bell;
  }
  return null;
}

/** A featured slot's claim and how far it got: "creating" (claimed, create_duel sent), then the duel's
    id once known, then `bell` once its market is open, then `accepted`. `spot`: the owner of a spotlight
    pet (lib/spotlight.ts) on side B, barred from the market and accepted for through their auto-accept. */
type Slot = { at: number; a: string; b: string; duel?: number; bell?: number; accepted?: boolean; spot?: string; stances?: [string, string] };

/** A featured duel whose market never opened (5 Nov: the pool's 90% cap refused it, then its bell passed)
    stays open with the house pet's stake locked, because nobody accepts a featured duel before its market.
    Six hours on, the featured pet accepts it and it runs as a plain duel (lib/arena.ts plays a house duel
    with no market half an hour after it was made), so both stakes come back into play. */
async function strandedFeatured(now: number): Promise<string | null> {
  const fs = signer(FEATURED_OWNER, process.env.FEATURED_OWNER_KEY ?? process.env.RELAYER_PRIVATE_KEY);
  if (!fs) return null;
  const pets = await getPetsOf(FEATURED_OWNER).catch(() => [] as PetView[]);
  for (const p of pets) {
    const open = (await duelsForPet(p.id).catch(() => [])).filter((d) => d.status === "open" && d.pet_b === p.id && d.owner_a === PLAYERS && now - d.created_at / 1e6 > 6 * 3_600_000);
    for (const d of open) {
      // any market on it, open or not, means it isn't stranded: an unreadable list waits for the next pass
      const list = await markets(false).catch(() => null);
      if (!list) return null;
      if (list.some((m) => m.kind.kind === "duel" && m.kind.duel_id === d.id)) continue;
      if (BigInt(p.balance) < BigInt(d.stake) || BigInt(p.locked ?? "0") > 0n) continue;
      await fs.call(ARENA, "accept_duel", { duel_id: d.id }, { gas: "120 Tgas" });
      return `featured: duel #${d.id} never got a market, so it was accepted as a plain duel`;
    }
  }
  return null;
}

async function featured(now: number): Promise<string> {
  const freed = await strandedFeatured(now).catch((e: unknown) => `featured: freeing a stranded duel failed (${e instanceof Error ? e.message.slice(0, 80) : "?"})`);
  if (freed) return freed;
  const bell = dueBell(now);
  if (!bell) return "no featured slot open";
  const mark = `misc-odds-featured-${new Date(bell).toISOString().slice(0, 13)}`;
  const had = await getDoc<Slot>(mark).catch(() => null);
  const ps = signer(PLAYERS, process.env.PLAYERS_ACCEPT_KEY), fs = signer(FEATURED_OWNER, process.env.FEATURED_OWNER_KEY ?? process.env.RELAYER_PRIVATE_KEY);
  if (had) {
    // a featured duel whose accept failed after its market opened: try the accept again before the bell
    if (had.duel && had.bell && had.accepted === false && now < bell) {
      const d = await getDuel(had.duel).catch(() => null);
      if (d?.status === "open" && fs) {
        await acceptFeatured(had, had.duel, fs);
        await putDoc(mark, "misc", { ...had, accepted: true });
        return `featured: duel #${had.duel} accepted on retry`;
      }
    }
    if (had.bell) {
      // a commitment a run missed is added on a later pass, as long as the bell hasn't rung
      const fm = had.duel && now < bell ? await marketForDuel(had.duel).catch(() => null) : null;
      if (had.duel && fm && !(await featuredReady(had.duel, fm))) {
        const [pa, pb] = await Promise.all([getPetView(had.a), getPetView(had.b)]);
        if (pa && pb && (await commitFeatured(had.duel, pa, pb).catch(() => false))) return `featured: duel #${had.duel}'s riddle committed`;
      }
      return "featured slot already open";
    }
    // a run that died part way (after create_duel, before the market): carry on from where it stopped
    if (!fs) return "featured: missing keys to resume";
    return resumeFeatured(mark, had, bell, now, fs);
  }
  const [house, guests] = await Promise.all([getPetsOf(PLAYERS).catch(() => [] as PetView[]), getPetsOf(FEATURED_OWNER).catch(() => [] as PetView[])]);
  // a pet already locked in a duel or a job can't stake again (pets: "Pet is in a duel or job"), which is
  // what "the challenger's stake didn't lock" was: house pets are often mid-challenge
  const fit = (p: PetView) => p.mood !== "asleep" && BigInt(p.balance) >= BigInt(STAKE) * 3n && BigInt(p.locked ?? "0") === 0n;
  // a pet listed for sale can't stake either (pets lock_stake_for refuses it: the bowl goes with the sale),
  // so a listed house pet was picked every bell and its stake failed every pass (Pudding, 1 Nov scan)
  const listed = async (id: string) => {
    const t = (await near().view(PETS, "nft_token", { token_id: id }).catch(() => undefined)) as { approved_account_ids?: Record<string, number> } | null | undefined;
    return t === undefined || Object.keys(t?.approved_account_ids ?? {}).length > 0;
  };
  const unlisted = async (ps: PetView[]) => (await Promise.all(ps.map(async (p) => ((await listed(p.id)) ? null : p)))).filter((p): p is PetView => !!p);
  const a = await unlisted(house.filter(fit));
  // players' spotlight pets (lib/spotlight.ts) come first when one fits: awake, a stake to spare, nothing
  // locked, and on-chain auto-accept rules that would take this very duel against some house pet
  // only with the auto-accept key that will accept for them (otherwise every spotlight bell is wasted)
  const spots = brainForAutoAccept() ? await spotlightPets().catch(() => [] as Array<{ petId: string; owner: string }>) : [];
  const spotOwner = new Map<string, string>();
  const spotPets: PetView[] = [];
  for (const sp of spots) {
    const v = await getPetView(sp.petId).catch(() => null);
    if (!v || !fit(v) || a.some((x) => x.id === v.id)) continue;
    const rules = await autoAcceptOf(v.id).catch(() => null);
    if (!rules || rules.owner !== sp.owner) continue;
    // with the real weekly pair count, so a pet that has met every house pet three times this week isn't picked
    let fits = false;
    for (const x of a) {
      const pair = Number(await near().view(ARENA, "pair_duels", { pet_a: x.id, pet_b: v.id }).catch(() => PAIR_CAP));
      if (!autoAcceptRefusal({ id: 0, pet_a: x.id, pet_b: v.id, owner_a: PLAYERS, stake: STAKE, status: "open" }, rules, { a: x.level, b: v.level }, pair)) { fits = true; break; }
    }
    if (fits) { spotPets.push(v); spotOwner.set(v.id, sp.owner); }
  }
  const b = spotPets.length ? await unlisted(spotPets) : await unlisted(guests.filter(fit));
  if (!a.length || !b.length) return `featured skipped: needs an awake pet on ${PLAYERS} and on ${FEATURED_OWNER} (or a spotlight pet)`;
  // the bells take turns: one count per six hours, so 12:00 and 18:00 differ (an hour count is even at both)
  const slot = Math.floor(bell / 21_600_000);
  // a fair fight (Isaac, 27 Oct): the pairs with the same brain come first, then the closest levels,
  // and the bells take turns among those, so a level 8 isn't put up against a level 1 when it needn't be
  const tier = (l: number) => (l >= 10 ? 3 : l >= 5 ? 2 : 1);
  // a spotlight pet is paired only with house pets its owner's rules would accept (level gap, stake)
  const ok = async (x: PetView, y: PetView) => !spotOwner.has(y.id) || !autoAcceptRefusal({ id: 0, pet_a: x.id, pet_b: y.id, owner_a: PLAYERS, stake: STAKE, status: "open" }, await autoAcceptOf(y.id).catch(() => null), { a: x.level, b: y.level }, Number(await near().view(ARENA, "pair_duels", { pet_a: x.id, pet_b: y.id }).catch(() => 0)));
  const raw = a.flatMap((x) => b.filter((y) => y.id !== x.id).map((y) => ({ x, y, gap: Math.abs(tier(x.level) - tier(y.level)) * 100 + Math.abs(x.level - y.level) })));
  let pairs = (await Promise.all(raw.map(async (q) => ((await ok(q.x, q.y)) ? q : null)))).filter((q): q is (typeof raw)[number] => !!q);
  // no spotlight pair fits after all: the bell falls back to house vs the featured pet, never skipped
  if (!pairs.length && spotPets.length) {
    spotOwner.clear();
    const g = await unlisted(guests.filter(fit));
    pairs = a.flatMap((x) => g.filter((y) => y.id !== x.id).map((y) => ({ x, y, gap: Math.abs(tier(x.level) - tier(y.level)) * 100 + Math.abs(x.level - y.level) })));
  }
  if (!pairs.length) return "featured skipped: no pair of different pets";
  // the arena refuses a fourth duel between the same two pets in seven days (pair_full), so drop pairs at the
  // cap: otherwise one capped pair is picked every bell and its create_duel fails every time (Dozer and
  // Crumb, 10–12 Nov scan)
  const underCap = async (q: (typeof pairs)[number]) => Number(await near().view(ARENA, "pair_duels", { pet_a: q.x.id, pet_b: q.y.id }).catch(() => 0)) < PAIR_CAP;
  pairs = (await Promise.all(pairs.map(async (q) => ((await underCap(q)) ? q : null)))).filter((q): q is (typeof pairs)[number] => !!q);
  if (!pairs.length) return "featured skipped: every pair has duelled three times this week";
  const best = Math.min(...pairs.map((q) => Math.floor(q.gap / 100)));
  const fair = pairs.filter((q) => Math.floor(q.gap / 100) === best).sort((q, r) => q.gap - r.gap || Number(q.x.id) - Number(r.x.id) || Number(q.y.id) - Number(r.y.id));
  const close = fair.filter((q) => q.gap - fair[0].gap <= 2);
  const { x: petA, y: petB } = close[slot % close.length];
  if (!ps || !fs) return "featured skipped: missing keys";
  // the market must be fundable before the duel exists: the house key can't cancel a duel it made,
  // so a market that then fails to open would strand the duel and its stake until it expires
  // with Draw as a third outcome (upgrade 17) a market's worst case is b·ln 3: size it as a three-way one
  const stances: [string, string] | undefined = COMBAT ? [STANCES[slot % 3], STANCES[(slot + 1) % 3]] : undefined;
  // a rule-7 duel (the estimate round) is drawn only when both pets' own estimates are exactly as far off:
  // measured, 0 of 300 rounds (content/estimates-probe.json), so its market has no Draw
  const draw = !stances && (await marketTakesDraw());
  const elo = await duelElo(petA.id, petB.id);
  const prices = stances ? combatPrices(petA, petB, HANDICAP, stances) : await duelPrices(petA, petB, elo, draw);
  if (!(await canFund((await sizing("duel", draw ? 3 : 2, prices, DUEL_B)).stake))) return "featured skipped: the house pool can't fund a duel market (fund the pool)";
  const spot = spotOwner.get(petB.id);
  if (!(await insertDoc(mark, "misc", { at: now, a: petA.id, b: petB.id, ...(spot ? { spot } : {}), ...(stances ? { stances } : {}) } satisfies Slot).catch(() => false))) return "featured slot taken by another run";
  let outcome: unknown;
  try {
    outcome = await ps.call(ARENA, "create_duel", { pet_a: petA.id, pet_b: petB.id, stake: STAKE, ...(stances ? { combat: { rules: HANDICAP, stance: stances[0] } } : {}) }, { gas: "80 Tgas" });
  } catch (e) {
    // nothing was made unless the chain says so: look for it, and free the slot if it isn't there
    return resumeFeatured(mark, { at: now, a: petA.id, b: petB.id, ...(spot ? { spot } : {}) }, bell, now, fs, e);
  }
  // create_duel returns only whether the stake locked; the id is in the arena's log ("duel N open")
  const made = duelIdFromOutcome(outcome);
  if (made.dropped) {
    await deleteDoc(mark).catch(() => undefined);
    return "featured: the challenger's stake didn't lock; the slot is free for the next pass";
  }
  if (made.id === null) return resumeFeatured(mark, { at: now, a: petA.id, b: petB.id, ...(spot ? { spot } : {}) }, bell, now, fs);
  const s: Slot = { at: now, a: petA.id, b: petB.id, duel: made.id, ...(spot ? { spot } : {}), ...(stances ? { stances } : {}) };
  await putDoc(mark, "misc", s);
  return openFeatured(mark, s, made.id, bell, now, fs);
}

/** Find a slot's duel when its id wasn't kept, then open its market and accept it. A duel still being
    created ("locking") counts as found and waits a pass; no duel after ten minutes frees the slot. */
async function resumeFeatured(mark: string, had: Slot, bell: number, now: number, fs: Near, cause?: unknown): Promise<string> {
  let id = had.duel ?? null;
  if (id === null) {
    await new Promise((r) => setTimeout(r, 2500));
    const mine = (await duelsForPet(had.b).catch(() => [])).filter((d) => d.pet_a === had.a && (d.status === "open" || d.status === "locking") && d.created_at / 1e6 >= had.at - 60_000).sort((x, y) => y.id - x.id);
    id = mine[0]?.id ?? null;
    if (id === null) {
      // a create that errored may still land: wait the same ten minutes before freeing the slot
      if (now - had.at < 10 * 60_000) return `featured: waiting for the duel to appear${cause instanceof Error ? ` (${cause.message.slice(0, 60)})` : ""}`;
      await deleteDoc(mark).catch(() => undefined);
      return `featured: no duel was made${cause instanceof Error ? ` (${cause.message.slice(0, 60)})` : ""}; the slot is free for the next pass`;
    }
    had = { ...had, duel: id };
    await putDoc(mark, "misc", had);
  }
  const d = await getDuel(id).catch(() => undefined);
  if (d?.status === "locking") return `featured: duel #${id} is still locking its stake`;
  if (d === null || (d && d.status !== "open" && d.status !== "accepted")) {
    // gone (its stake never locked) or ended before a market opened: the slot is free again
    if (!(await marketForDuel(id).catch(() => null))) await deleteDoc(mark).catch(() => undefined);
    return `featured: duel #${id} is ${d?.status ?? "gone"}`;
  }
  if (d?.status === "accepted") {
    // accepted before any market opened (an auto-accept while a pass was cut off): its riddle draw was never
    // held, so anyone could draw it and know the result; no market opens on it, and the slot is free (4 Nov scan)
    const m = await marketForDuelStrict(id).catch(() => undefined);
    if (m === undefined) return `featured: duel #${id} is accepted; its market can't be read right now`;
    if (m === null) {
      await deleteDoc(mark).catch(() => undefined);
      return `featured: duel #${id} was accepted before its market opened, so it runs as a plain duel; the slot is free`;
    }
  }
  return openFeatured(mark, had, id, bell, now, fs, d?.status === "accepted");
}

/** Commit a featured duel's riddle on its market, once. Reads lag the chain by a few seconds, so right
    after the market opens it may not be visible yet: `wait` polls for it. A pass that still finds no
    market leaves it to the next one (featured() checks again until the bell). */
async function commitFeatured(duelId: number, petA: PetView, petB: PetView, wait = false): Promise<boolean> {
  let m: Market | null = null;
  for (let i = 0; i < (wait ? 6 : 1) && !m; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    forget("odds:markets:false");
    m = await marketForDuel(duelId).catch(() => null);
  }
  if (!m) return false;
  // a combat duel has no riddle: its fight is held until the bell, as a drawn riddle is
  const combat = await duelFight(duelId);
  if (combat) return holdFeatured(duelId, m, true);
  // the arena draws the riddle itself (pools registered): Kibble commits none, it holds the draw instead
  if (await arenaDraws()) return holdFeatured(duelId, m);
  // done only when the note is on the market (a store record alone isn't the public proof)
  if (await commitPosted(duelId, m.id)) return true;
  const snap = await snapLevels(snapKey.duel(duelId)).catch(() => null);
  // commitDuelRiddle posts the note (clarify) unless it is already there, and throws if the post fails
  await commitDuelRiddle(duelId, m.id, Math.round(((snap?.[petA.id] ?? petA.level) + (snap?.[petB.id] ?? petB.level)) / 2));
  return true;
}

/** Drawn riddles (arena, 29 Oct): a featured duel's riddle is drawn on chain, so the market must hold the
    draw until betting closes (pets answer at temperature 0: a riddle known early is a result known early).
    `hold_duel_draw` has the arena read this market from the Odds contract and hold the draw until its
    close; the duel is accepted only once the hold shows, and a note tells traders where the riddle comes from. */
const DRAW_NOTE = "Riddle: drawn on chain by the arena after betting closes (draw_duel_riddle), from its locked public pools";
const FIGHT_NOTE = "Fight: fought on chain by the arena after betting closes (fight_duel), on a seed drawn then; both pets as they were when betting opened, Handicap rules";
async function holdFeatured(duelId: number, m: Market, combat = false): Promise<boolean> {
  const held = async () => BigInt((await drawHold(duelId)) ?? "0") >= BigInt(m.close_at);
  if (!(await held())) {
    // 80 Tgas: the hold also reads both pets and freezes the duel's pins as betting opened (arena, 31 Oct)
    await arenaCall("hold_duel_draw", { duel_id: duelId, market_id: m.id }, "80 Tgas");
    for (let i = 0; i < 5 && !(await held()); i++) await new Promise((r) => setTimeout(r, 1_500));
    if (!(await held())) return false;
  }
  const note = combat ? FIGHT_NOTE : DRAW_NOTE;
  if (!(await notesStrict(m.id)).some((n) => n.text.startsWith(note))) await clarify(m.id, combat ? `${FIGHT_NOTE}. Replay it: /duel/${duelId}.` : `${DRAW_NOTE} (/api/arena/riddle-pool).`);
  return true;
}
/** Whether a featured duel's riddle is settled before its accept: held on chain (drawn riddles) or committed. */
async function featuredReady(duelId: number, m: Market): Promise<boolean> {
  if (await duelFight(duelId)) return BigInt((await drawHold(duelId)) ?? "0") >= BigInt(m.close_at) && (await notesStrict(m.id)).some((n) => n.text.startsWith(FIGHT_NOTE));
  if (await arenaDraws()) return BigInt((await drawHold(duelId)) ?? "0") >= BigInt(m.close_at) && (await notesStrict(m.id)).some((n) => n.text.startsWith(DRAW_NOTE));
  return commitPosted(duelId, m.id);
}

/** The market opens before the duel is accepted, so there is never an accepted featured duel without
    one (an accepted duel with no market could be run or peeked early). Barred: both house owners, and
    the arena's brain, which judges the duel and must never bet on it. */
/** Accept a featured duel: the featured owner's key for its own pet, or, for a spotlight pet, the arena's
    auto_accept through the brain's auto-accept key (the arena checks the owner's own rules again). */
async function acceptFeatured(s: Slot, duelId: number, fs: Near) {
  if (!s.spot) return fs.call(ARENA, "accept_duel", { duel_id: duelId, ...(s.stances ? { stance: s.stances[1] } : {}) }, { gas: "120 Tgas" });
  const auto = brainForAutoAccept();
  if (!auto) throw new Error("featured: no auto-accept key to accept for the spotlight pet");
  return auto.call(ARENA, "auto_accept", { duel_id: duelId }, { gas: "120 Tgas" });
}
const addEventSafe = (petId: string, text: string) => import("./store").then((m) => m.addEvent(petId, { kind: "duel", at: Date.now(), text })).catch(() => undefined);

async function openFeatured(mark: string, s: Slot, duelId: number, bell: number, now: number, fs: Near, accepted = false): Promise<string> {
  const [petA, petB] = await Promise.all([getPetView(s.a), getPetView(s.b)]);
  if (!petA || !petB) return `featured: a pet of duel #${duelId} is gone`;
  forget("odds:markets:false"); // a fresh list: a market opened by a run that died must not be opened twice
  if (!(await marketForDuel(duelId).catch(() => null))) {
    if (now >= bell - MIN_MARKET_LIFE) return `featured: too close to the bell to open duel #${duelId}'s market`;
    await snapshot(snapKey.duel(duelId), [petA, petB]);
    // upgrade 13: the market opens at the measured odds of these two brains, not at 50/50, leaning on the
    // pets' skill ratings as their records grow (31 Oct, lib/opening-odds.ts eloWeight)
    // upgrade 17: Pet A / Pet B / Draw once the contract takes it (a draw no longer voids the market)
    const fv = await duelFight(duelId);
    const draw = !fv && (await marketTakesDraw(duelId));
    const elo = await duelElo(petA.id, petB.id);
    const prices = fv ? combatPrices(petA, petB, fv.rules, fv.stances) : await duelPrices(petA, petB, elo, draw);
    const { o, stake } = await sizing("duel", draw ? 3 : 2, prices, DUEL_B);
    // the room is read again: a riddle market opened in the same pass can fill it, and the contract would
    // refuse every pass until the bell (5 Nov, "at most 90% of the pool")
    if (!(await canFund(stake))) return `featured: the pool has no room for duel #${duelId}'s market yet`;
    // a spotlight pet's owner can't bet on their own pet's duel
    await openDuelMarket(duelId, petA.id, petB.id, bell, s.spot ? [...new Set([...HOUSE_BARRED, s.spot])] : HOUSE_BARRED, o, draw);
  }
  // the riddle is fixed now, before the duel is accepted (lib/arena.ts commitDuelRiddle)
  // the duel is accepted only once its commitment note is on the market; otherwise the next pass retries
  if (!accepted && !(await commitFeatured(duelId, petA, petB, true).catch(() => false))) return `featured: duel #${duelId}'s riddle isn't committed yet; trying again next pass`;
  await putDoc(mark, "misc", { ...s, duel: duelId, bell, accepted } satisfies Slot);
  if (!accepted) {
    // the hold pinned the duel's rule: a market whose outcomes don't fit it is never played into (a Draw priced on a
    // rule-7 duel, or no Draw on one that can draw): it voids and refunds instead (7 Nov scan)
    const m = await marketForDuel(duelId).catch(() => null);
    if (m && !(await marketFitsRule(duelId, m))) return `featured: duel #${duelId}'s market doesn't fit the rule its hold pinned; not accepting (it voids)`;
    await acceptFeatured(s, duelId, fs);
    // the arena refuses some accepts without failing the transaction (a spotlight owner's rules, the pair cap,
    // a stake that wouldn't lock): read the duel back before calling it accepted, so the next pass retries
    const after = await getDuel(duelId).catch(() => null);
    if (!after || !["accepted", "accepting", "locking"].includes(after.status)) return `featured: duel #${duelId}'s accept didn't take (${after?.status ?? "unreadable"}); trying again next pass`;
  }
  await putDoc(mark, "misc", { ...s, duel: duelId, bell, accepted: true } satisfies Slot);
  if (s.spot) await addEventSafe(petB.id, `${petA.name} challenged you to the featured duel at ${new Date(bell).toISOString().slice(11, 16)} UTC, and your auto-accept took it. People are betting on it in Kibble Odds.`);
  return `featured: ${petA.name} vs ${petB.name}, duel #${duelId}, bell ${new Date(bell).toISOString().slice(11, 16)} UTC`;
}

async function bells(now: number, all: Market[]): Promise<string[]> {
  /* At most one duel is run per pass (it calls the model), but a market that can't settle yet
     never holds up the others: each overdue market gets one step. A challenge that expired or was
     cancelled is deleted from the arena, so after the day's grace its market is voided and refunded. */
  const notes: string[] = [];
  let ran = false;
  for (const m of all) {
    if (m.status !== "open" || m.kind.kind !== "duel" || now < ms(m.close_at)) continue;
    // from upgrade 7 a duel's result is proposed and waits out the dispute window (finalizeDue ends it)
    if (m.proposal) continue;
    const duel = await getDuel(m.kind.duel_id).catch(() => undefined);
    try {
      if (duel?.status === "accepted") {
        if (ran) continue;
        ran = true;
        try {
          await runDuel(m.kind.duel_id);
          notes.push(`ran duel #${m.kind.duel_id}`);
        } catch (e) {
          // a duel that cannot run (a retired pet, a model outage) must not hold the market forever:
          // a day after the bell the contract voids it and refunds
          if (now > ms(m.close_at) + 86_400_000) {
            await resolveDuel(m.id);
            notes.push(`market ${m.id}: duel would not run, voided`);
          } else throw e;
        }
      } else if (duel === null && now > ms(m.close_at) + 86_400_000) {
        // the arena deletes a cancelled or expired challenge; resolve_duel reads that and voids
        await resolveDuel(m.id);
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
  const claim = `misc-odds-week-${week}`;
  if (!(await insertDoc(claim, "misc", { at: now }).catch(() => false))) {
    // no market came of an old claim (the pass was cut off after taking it): it is taken over rather than holding
    // the week for good (8 Nov scan). A second market can't result: the contract refuses a week already open
    const held = await getDoc<{ at?: number }>(claim).catch(() => null);
    if (!held || now - (held.at ?? 0) < 30 * 60_000) return "sunday market already opened this week";
    await putDoc(claim, "misc", { at: now });
  }
  try {
    const total = await getTotalPets().catch(() => 0);
    const pets: PetView[] = [];
    for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
    // by level, which only grows at a capped pace a day (contracts/pets: meals and duels earn XP three
    // times a day), not by lifetime duel wins, which two accounts dueling each other could farm
    // in a season, the field is the season's, fixed when it opened: every season pet plays every Sunday
    // (no feeding a pet in, no taking one out). Outside a season: the top eight by level, without pets
    // whose owners keep them out of competitions (lib/compete.ts)
    const seasonField = await seasonFieldAt(sundayStart).catch(() => { throw new Error("couldn't read the season's field; trying again next hour"); });
    // a season's Sunday waits for its season's market (opened the same Monday, just before this) until a
    // day before the Sunday; after that the Sunday goes ahead on the ladder and the season is skipped
    // (only its first Sunday: once a season is skipped, its later Sundays open on the ladder as usual)
    const due = seasonOfSunday(sundayStart);
    if (!seasonField && due && sundayStart === firstCounted(due) && now < sundayStart - 24 * 3_600_000) {
      await deleteDoc(claim).catch(() => undefined);
      return `waiting for ${due.name}'s market before opening the Sunday market`;
    }
    const out = seasonField ? new Set<string>() : await optedOut();
    const field = seasonField
      ? pets.filter((p) => seasonField.includes(p.id)).sort((a, b) => Number(a.id) - Number(b.id))
      : pets.filter((p) => p.mood !== "asleep" && !p.abandoned && !out.has(p.id)).sort((a, b) => b.level - a.level || b.duel_wins - a.duel_wins || Number(a.id) - Number(b.id)).slice(0, 8);
    if (field.length < 2) throw new Error("not enough awake pets for a Sunday market");
    const owners = await ownersOf(field.map((p) => p.id));
    // the pool must cover the market's worst case first; a short pool tries again next hour
    // signed Sundays (upgrade 10) are priced on the signed path's measured draws, not brain tiers
    const v10 = await signedMode();
    const judged = v10 && judgesReady(await upgrade10().catch(() => null));
    // priced on the rule the bracket will be judged by
    const rule = judged ? ("judged" as const) : v10;
    // Odds upgrade 18 (1 Nov, after W44 stalled three hours on the one match referee): a Sunday opened
    // once the three match judges are registered is judged by any two of them. Until they are, the
    // market waits, up to a day before its Sunday; then it opens on the match referee rather than skip
    if (v10 && !judged && now < sundayStart - 24 * 3_600_000) {
      await deleteDoc(claim).catch(() => undefined);
      return "waiting for the three match judges (Odds upgrade 18) before opening the Sunday market";
    }
    if (!(await canFund((await sizing("tournament", field.length, sundayOpening(field.map((p) => ({ id: p.id, level: p.level, wins: p.duel_wins })), rule).ppm, tournamentB(field.length))).stake))) throw new Error("the house pool can't fund a Sunday market (fund the pool)");
    // the levels the bracket plays at (models and draws), fixed now, before anyone trades
    await snapshot(snapKey.week(week), field);
    // upgrade 10: the bracket's riddles are drawn and committed now, and the levels go on chain too
    // (read back from the snapshot, so a retry passes the levels first written)
    const levels = v10 ? (await snapLevels(snapKey.week(week))) ?? {} : {};
    // upgrade 14: the bracket commits to riddle pools (easy, medium, hard by round, as before) and each
    // match's riddle is drawn on chain after the close; before it, the riddles are drawn and fixed now
    // pools only (odds 8 Nov release: the contract refuses a Sunday on fixed riddles): a read that fails skips
    // this pass rather than send the old path, which would only be refused after holding every pet
    if (!v10 || !(await poolMode())) throw new Error("the odds contract's signers or riddle pools couldn't be read; trying again next hour");
    const pools = await bracketPools(week, field.length);
    const signed = v10 ? { ...(pools ? { pools: pools.commit } : { riddlesHash: (await drawBracketRiddles(week, field.length)).hash }), levels: field.map((p) => levels[p.id] ?? p.level) } : undefined;
    // upgrade 13: seeded so the strongest meet late (a bracket played on chain), and priced at the
    // chances that bracket gives each pet, from the levels it plays at
    const atLevels = field.map((p) => ({ id: p.id, level: levels[p.id] ?? p.level, wins: p.duel_wins }));
    // a pool bracket (upgrade 14) is seated by the contract's draw at the close: priced over random seats,
    // and no order is sent. Before upgrade 14, seeded so the strongest meet late
    const seeded = sundayOpening(atLevels, rule);
    const ppm = pools ? sundayOpeningRandomSeats(atLevels, rule) : seeded.ppm;
    const { o } = await sizing("tournament", field.length, ppm, tournamentB(field.length), signed && !pools ? seeded.order : undefined);
    // held before the open, so there is no gap in which an owner can move a pet; the full hold follows it
    await holdAhead(field.map((p) => p.id), now);
    await openTournamentMarket(week, field.map((p) => p.id), sundayStart, owners, signed, o);
    await holds(now).catch(() => null);
    return `sunday market: ${field.map((p) => p.name).join(", ")}`;
  } catch (e) {
    // a failed open (a short pool, too few pets) is tried again next hour, not lost for the week; its
    // level snapshot goes too, so the next try fixes the levels as they are then (unless the market did open)
    if ((await weekMarket(week).catch(() => "unknown")) === null) {
      await deleteDoc(snapKey.week(week)).catch(() => undefined);
      await dropBracketRiddles(week).catch(() => undefined);
      await dropBracketPools(week).catch(() => undefined);
    }
    await deleteDoc(claim).catch(() => undefined);
    return `sunday market: ${e instanceof Error ? e.message.slice(0, 80) : "failed"}`;
  }
}

async function petFees(all: Market[]): Promise<number> {
  const ids = new Set(all.filter((m) => m.status === "resolved").flatMap((m) => (m.kind.kind === "riddle" ? [m.kind.pet] : m.outcomes)));
  let paid = 0;
  for (const id of ids) {
    if (paid >= 3) break;
    const owed = BigInt(((await near().view(ODDS, "pet_fees_of", { pet_id: id }).catch(() => "0")) as string) || "0");
    // a retired pet can't be fed: paying it would only bounce back and use up this hour's budget
    if (owed >= 10n ** 22n && (await getPetView(id).catch(() => null))) {
      await payPet(id).catch(() => undefined);
      paid++;
    }
  }
  return paid;
}

const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const ownerOf = async (petId: string) => ((await near().view(PETS, "nft_token", { token_id: petId }).catch(() => null)) as { owner_id?: string } | null)?.owner_id ?? null;
async function allPets(): Promise<PetView[]> {
  const total = await getTotalPets().catch(() => 0);
  const pets: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
  return pets;
}

/** Before noon UTC: open today's riddle markets if they aren't open yet. */
async function riddleOpen(now: number, all: Market[]): Promise<string> {
  const d = new Date(now);
  const close = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RIDDLE_CLOSE_HOUR);
  if (now > close - MIN_MARKET_LIFE) return "riddle markets: opening again at midnight";
  const day = dayKey(now);
  // a riddle market whose commitment note never made it on chain gets it posted again before the close
  // (and one that never got a riddle at all, say its id wasn't read back at open, is committed now)
  // (from upgrade 7 a market opened with its commitment; one whose record wasn't saved gets it from the pending draft)
  for (const m of all.filter((x) => x.kind.kind === "riddle" && x.status === "open" && x.open)) {
    if (m.kind.kind !== "riddle") continue;
    if (await getDoc<RiddleRecord>(`odds-riddle-${m.id}`).catch(() => null)) continue;
    const pending = await getDoc<RiddleRecord>(`odds-riddle-pending-${m.kind.day}-${m.kind.pet}`).catch(() => null);
    if (pending) await insertDoc(`odds-riddle-${m.id}`, "misc", pending).catch(() => false);
  }
  for (const m of all.filter((x) => x.kind.kind === "riddle" && x.status === "open" && x.open && !x.notes && Number(x.id) < UPGRADE7_FROM)) {
    const rec = await getDoc<RiddleRecord>(`odds-riddle-${m.id}`).catch(() => null);
    if (!rec) await commitRiddle(m.id, now).catch((e) => console.error("riddle commit", m.id, e instanceof Error ? e.message : e));
    else if (rec.v === 2) await clarify(m.id, `Riddle committed: sha256 ${rec.hash}. The riddle, its answer and the salt are shown after the close, so anyone can check this hash.`).catch(() => undefined);
  }
  const have = all.filter((m) => m.kind.kind === "riddle" && m.kind.day === day).length;
  if (have >= RIDDLE_PETS) return "riddle markets open";
  // sized for the most lopsided opening (a big brain's), so a market that passes here can always open
  // signed riddle markets (a pinned pet-answer model) open at that model's one measured rate
  const sig = await signedMode();
  if (!(await canFund((await sizing("riddle", 2, riddleOpening(12, sig), RIDDLE_B)).stake))) return "riddle markets: the house pool can't fund one (fund the pool)";
  // a riddle market holds its pet until two days after its close: in the days before a rest day, the
  // ending season's pets are left out so nothing holds them through it (lib/season.ts restBefore)
  const rest = restOverlapping(now, close + HOLD_AFTER_CLOSE);
  // a season that never had a market holds nobody (only a failed read waits for the next hour)
  const prev = rest ? await seasonMarket(rest.prev).then((m) => ({ m }), () => null) : { m: null };
  if (!prev) return "riddle markets: the rest day's pets can't be read; trying again next hour";
  if (rest && !prev.m && !(await markets(false).then((l) => l.length > 0, () => false))) return "riddle markets: the rest day's pets can't be read; trying again next hour";
  const resting = new Set(prev.m?.outcomes ?? []);
  const pets = (await allPets()).filter((p) => p.mood !== "asleep" && !p.abandoned && !resting.has(p.id))
    .sort((a, b) => b.level - a.level || b.duel_wins - a.duel_wins || Number(a.id) - Number(b.id)).slice(0, RIDDLE_PETS);
  const opened: string[] = [];
  const failed: string[] = [];
  for (const p of pets) {
    if (all.some((m) => m.kind.kind === "riddle" && m.kind.day === day && m.kind.pet === p.id)) continue;
    const owner = await ownerOf(p.id);
    if (!owner) continue; // the owner must be barred; if we can't tell who it is, skip the pet
    // the pool is checked for each market, not once for all three (1 Nov scan: the second panicked)
    if (!(await canFund((await sizing("riddle", 2, riddleOpening(p.level, sig), RIDDLE_B)).stake))) { failed.push("the pool is full for more"); break; }
    try {
      await snapshot(snapKey.riddle(day, p.id), [p]);
      forget("odds:markets:false");
      // the riddle is drawn, salted and fixed first (one per pet per day, even if two runs race), and
      // its commitment goes into the very call that opens the market, so no trade can come before it
      // upgrade 14: the market commits to the pool of hard riddles and draws one on chain after the close,
      // so nobody, Kibble included, knows which riddle the pet will get while trading is open
      // pools only (odds 8 Nov release): an unreadable pool mode skips this pass, never the single-riddle path
      if (!(await poolMode())) throw new Error("the odds contract isn't taking riddle pools; not opening a riddle market");
      const poolKey = `odds-riddle-pools-pending-${day}`;
      await insertDoc(poolKey, "misc", await buildPools([RIDDLE_DAY_DIFFICULTY])).catch(() => false);
      const set = await getDoc<PoolSet>(poolKey);
      if (!set) throw new Error("the riddle pool wasn't stored");
      const prices = riddleOpening(p.level, sig);
      const { o } = await sizing("riddle", 2, prices, RIDDLE_B);
      const id = (await openRiddleMarket(day, p.id, close, [...new Set([owner, ...HOUSE_BARRED])], null, o, set.commit))
        ?? (await markets(false).catch(() => [] as Market[])).find((m) => m.kind.kind === "riddle" && m.kind.day === day && m.kind.pet === p.id)?.id ?? null;
      if (id) await insertDoc(`odds-riddle-pools-${id}`, "misc", set).catch(() => false);
      opened.push(p.name);
    } catch (e) {
      await dropSnapUnlessOpened(snapKey.riddle(day, p.id), async () => {
        forget("odds:markets:false");
        return (await markets(false)).find((m) => m.kind.kind === "riddle" && m.kind.day === day && m.kind.pet === p.id) ?? null;
      });
      // one pet's failure doesn't stop the others
      failed.push(`${p.name}: ${e instanceof Error ? e.message.slice(0, 80) : "failed"}`);
    }
  }
  // hold the pets at once, not on the next hourly pass
  if (opened.length) await holds(now).catch(() => null);
  const note = [opened.length ? `opened ${opened.join(", ")}` : "", ...failed].filter(Boolean).join("; ");
  return note ? `riddle markets: ${note}` : "riddle markets open";
}

/** Draw a riddle market's riddle now, salted, and post its hash on chain as the market's first note,
    so the riddle (and its answer) were fixed before anyone could trade on it. */
async function commitRiddle(marketId: string, now: number): Promise<void> {
  const key = `odds-riddle-${marketId}`;
  const riddle = await pickRiddle(2);
  const salt = randomBytes(16).toString("hex");
  const rec: RiddleRecord = { riddle, salt, v: 2, hash: riddleSeal2(riddle, salt), at: now };
  if (!(await insertDoc(key, "misc", rec).catch(() => false))) return;
  // the commitment the contract checks at settlement; the note below is the same hash for people
  await commitOnChain(marketId, rec.hash).catch((e) => console.error("commit_riddle", marketId, e instanceof Error ? e.message : e));
  await clarify(marketId, `Riddle committed: sha256 ${rec.hash}. The riddle, its answer and the salt are shown after the close, so anyone can check this hash.`);
}

/** After noon: settle one riddle market (a model call), sealing the riddle before the pet sees it.
    The pet answers, the referee judges with a signed verdict, and the contract settles only if
    that signature and the committed riddle check out. Due markets are tried oldest first; one that
    fails this pass doesn't hold up the next. A market that was never committed can't settle and
    voids a day after its close. */
async function riddleClose(now: number, all: Market[]): Promise<string | null> {
  // one settle at a time: a retry knocked while the hour's pass is still settling waits its turn rather
  // than asking the pet and the judges a second time (each ask is paid)
  const lease = "misc-riddle-close-lease";
  const held = await takeLease(lease, 110_000).catch(() => false as const);
  if (!held) return "riddle settle already running";
  try {
    return await riddleCloseHeld(now, all);
  } finally {
    await releaseLease(lease, held).catch(() => undefined);
  }
}

async function riddleCloseHeld(now: number, all: Market[]): Promise<string | null> {
  const due = all.filter((x) => x.kind.kind === "riddle" && x.status === "open" && !x.proposal && now >= ms(x.close_at) && now < ms(x.close_at) + 86_400_000)
    .sort((a, b) => ms(a.close_at) - ms(b.close_at) || Number(a.id) - Number(b.id));
  const notes: string[] = [];
  // as many as fit in about 30 s of the pass, not one an hour: three markets close together and the last lagged
  // three hours (7 Nov scan)
  const t0 = Date.now();
  for (const m of due) {
    if (m.kind.kind !== "riddle") continue;
    if (notes.length && Date.now() - t0 > 30_000) break;
    const key = `odds-riddle-${m.id}`;
    try {
      let rec = await getDoc<RiddleRecord>(key).catch(() => null);
      // upgrade 14: a market opened on the pool gets its riddle from the chain's draw, made now (after the close)
      const set = rec ? null : await getDoc<PoolSet>(`odds-riddle-pools-${m.id}`).catch(() => null);
      if (set) {
        const { riddle, proof } = await drawnRiddle(m.id, set, 0);
        const drawn: RiddleRecord = { riddle, salt: "", v: 4, hash: riddleSeal3(riddle, ""), poolProof: proof, at: now };
        await insertDoc(key, "misc", drawn).catch(() => false);
        rec = (await getDoc<RiddleRecord>(key)) ?? drawn;
      }
      // only a riddle committed (salted) when the market opened, or drawn from its pool, can be proven; anything else voids
      if (!rec || (rec.v === 4 ? !rec.poolProof : !rec.salt || (rec.v !== 2 && rec.v !== 3))) { notes.push(`riddle market ${m.id}: never committed, it voids a day after the close`); continue; }
      if (!m.sealed) { const said = await sealRiddle(m.id, rec.hash); if (!sealHeld(said)) throw new Error(`not sealed (${said || "no reply"})`); }
      if (rec.cracked === undefined || !rec.proof) {
        const pet = await getPetView(m.kind.pet);
        // the pet thinks at the level it had when the market opened: XP gained since can't change the model
        // (a pet retired since the open is fine on the signed path below, where the pinned model answers)
        const level = pet ? await snapLevel(snapKey.riddle(m.kind.day, m.kind.pet), pet.id, pet.level) : 1;
        // the pet answers once: its answer is kept before the referee is asked, so a failed
        // signature or store write next hour reuses it instead of letting the pet try again
        // (upgrade 10: the answer is a signed call to the enclave pinned when the market opened, kept
        // under its own key with its proof, and the referee is asked about it byte for byte)
        // a failed read must not pass for "no pinned signer": the market waits for the next pass instead
        const u10 = await upgrade10(m.id);
        if (!u10) throw new Error("upgrade 10 state unreadable");
        const pinned = u10.market?.pet_answer ?? null;
        const answerKey = pinned ? `${key}-signed-answer` : `${key}-answer`;
        const kept = await getDoc<{ answer: string; proof?: AnswerProof }>(answerKey).catch(() => null);
        let answer = kept?.answer;
        let answerProof = kept?.proof;
        if (!answer || (pinned && !answerProof)) {
          const fresh = pinned ? await signedPetAnswer(pinned, `${ODDS}:${m.id}`, m.kind.pet, rec.riddle.text) : null;
          if (!fresh && !pet) throw new Error("no such pet");
          const text = fresh?.answer ?? (await petAnswer(pet!, rec.riddle.text, undefined, level));
          await insertDoc(answerKey, "misc", { answer: text, ...(fresh ? { proof: fresh } : {}), at: Date.now() }).catch(() => false);
          const won = await getDoc<{ answer: string; proof?: AnswerProof }>(answerKey).catch(() => null);
          answer = won?.answer ?? text;
          answerProof = won?.proof ?? fresh ?? undefined;
        }
        let mine: RiddleRecord;
        const judges = u10.market?.riddle_judges?.length === 3 ? u10.market.riddle_judges : null;
        if (judges) {
          // upgrade 19: the market's three riddle judges, any two that agree (or all three by majority), so
          // one model that stalls or misreads can't hold it up. Each judge's verdict is kept on its own key,
          // tied to the pet's signed answer it judged, so a later pass only asks for what is missing
          if (!answerProof) throw new Error("the pet's signed answer is missing");
          const on = answerProof.signature, market = `${ODDS}:${m.id}`;
          const rulings = await askPanel(async (k) => {
            const jk = `${key}-judge-${k + 1}`;
            const have = await getDoc<SignedRiddleVerdict & { on?: string }>(jk).catch(() => null);
            if (have?.on === on && have.proof?.signature) return have;
            const fresh = { ...(await signedRiddleVerdict(market, rec!.riddle, answer!, true, judges[k])), on };
            if (have) { await putDoc(jk, "misc", fresh).catch(() => undefined); return fresh; } // a stale one, about another answer
            await insertDoc(jk, "misc", fresh).catch(() => false);
            const won = await getDoc<SignedRiddleVerdict & { on?: string }>(jk).catch(() => null);
            return won?.on === on ? won : fresh;
          }, (x, y) => x.cracked === y.cracked, 0); // all three at once: this step has about a minute, and the slowest judge model can take most of it (1 Nov)
          const cracked = rulings.filter((r) => r.v.cracked).length * 2 > rulings.length;
          const stands = rulings.find((r) => r.v.cracked === cracked)!;
          mine = {
            ...rec, answer, cracked, reason: stands.v.reason.slice(0, 200), proof: { ...stands.v.proof, answer_proof: answerProof },
            panel: rulings.map((r) => ({ judge: r.judge, cracked: r.v.cracked, proof: r.v.proof })),
          };
        } else {
          // the referee's verdict alone decides, signed in its enclave; the contract checks the signature
          const v = await signedRiddleVerdict(`${ODDS}:${m.id}`, rec.riddle, answer, Boolean(pinned));
          // only a verdict from the enclave this market must settle with is worth keeping
          const ref = await refereeOf(m.id);
          if (!ref || v.proof.signing_address !== ref.address.toLowerCase()) throw new Error("the verdict was signed by another enclave than this market's referee");
          const proof: RiddleProof = answerProof ? { ...v.proof, answer_proof: answerProof } : v.proof;
          mine = { ...rec, answer, cracked: v.cracked, reason: v.reason.slice(0, 200), proof };
        }
        // one signed verdict per market, kept in the claim itself: whichever run inserts it first wins,
        // and a run that dies right after still leaves the verdict for the next one
        await insertDoc(`${key}-signed`, "misc", mine).catch(() => false);
        const won = await getDoc<RiddleRecord>(`${key}-signed`);
        if (!won?.proof || won.cracked === undefined) throw new Error("no verdict stored yet");
        await putDoc(key, "misc", won).catch(() => undefined);
        rec = won;
      }
      if (!rec.proof || (rec.v !== 4 && !rec.salt)) throw new Error("no signed verdict");
      try {
        const reveal = { id: rec.riddle.id, text: rec.riddle.text, answer: rec.riddle.answer, accepted: rec.riddle.accepted, salt: rec.salt ?? "" };
        if (rec.panel?.length) {
          if (!rec.proof.answer_proof) throw new Error("the pet's signed answer is missing");
          await resolveRiddlePanel(m.id, reveal, rec.panel.map((p) => p.proof), Boolean(rec.cracked), rec.proof.answer_proof, rec.v === 4 ? rec.poolProof : undefined);
        } else await resolveRiddleSigned(m.id, reveal, rec.proof, Boolean(rec.cracked), rec.proof.answer_proof, rec.v === 4 ? rec.poolProof : undefined);
      } catch (e) {
        // a kept verdict the contract refuses for its proof would be refused every hour until the market
        // voids: drop it so the next pass asks the referee again (the pet's own answer is kept, unless
        // that is what the contract refused, so the pet still answers only once per proof)
        const why = e instanceof Error ? e.message : String(e);
        // only the contract's own refusal: near-kit's "Network request failed" and "Request timed out" match the
        // words below too, and a resolve that may still land must never send the judges back (5 Nov scan)
        if (/panicked|ExecutionError/i.test(why) && /signature|signed|referee|request|canonical|temperature|format|The pet|this pet|answer is empty|riddle judges|not one of this market's judges|Each judge rules once|judges disagree/i.test(why) && !/already|still open|No such market|never committed|not the riddle committed/i.test(why)) {
          const answerRefused = /The pet's|this pet|The pet was|answer is empty/.test(why);
          await deleteDoc(`${key}-signed`).catch(() => undefined);
          for (const k of [1, 2, 3]) await deleteDoc(`${key}-judge-${k}`).catch(() => undefined);
          if (answerRefused) { await deleteDoc(`${key}-signed-answer`).catch(() => undefined); await deleteDoc(`${key}-answer`).catch(() => undefined); }
          const { cracked: _c, proof: _p, reason: _r, answer: _a, panel: _j, ...clean } = rec;
          await putDoc(key, "misc", clean).catch(() => undefined);
        }
        throw e;
      }
      notes.push(`riddle market ${m.id}: ${rec.cracked ? "cracked" : "missed"}`);
    } catch (e) {
      notes.push(`riddle market ${m.id}: ${e instanceof Error ? e.message.slice(0, 60) : "failed"}`);
    }
  }
  return notes.length ? notes.join("; ") : null;
}

/** A disputed result waits for the admin, and a dispute nobody rules on within three days voids the
    market (contract A6): so every new dispute is sent at once to the team's own Telegram chat
    (STARS_SUPPORT_CHAT), with the deadline, once per dispute (audit 27 Oct). */
async function alertFlags(now: number, all: Market[]): Promise<string | null> {
  const chat = process.env.STARS_SUPPORT_CHAT;
  if (!chat) return null;
  const sent: string[] = [];
  for (const m of all.filter((x) => x.status === "open" && x.proposal?.flagged_by)) {
    const p = m.proposal!;
    if (!(await insertDoc(`misc-odds-flag-alert-${m.id}-${p.at}`, "misc", { at: now }).catch(() => false))) continue;
    const deadline = new Date(ms(p.at) + 3 * DAY).toUTCString().replace(":00 GMT", " UTC");
    await sendTelegram(chat, `⚠️ Market #${m.id} was disputed by ${p.flagged_by}${p.flag_reason ? `: “${p.flag_reason.slice(0, 200)}”` : ""}.

Rule on it in the admin page before ${deadline}, or the market voids and everyone is refunded.

https://playkibble.com/admin`).catch(() => false);
    sent.push(m.id);
  }
  return sent.length ? `dispute alert: ${sent.join(", ")}` : null;
}

/** Proposed outcomes whose challenge window has passed unflagged become final (anyone may call it;
    the brain does, hourly, so nobody has to). Results are proposed at this same minute, so a window
    often closes seconds after the pass checks it: a window closing within the next three minutes is
    waited out (this runs as a background job), rather than left for another hour. */
async function finalizeDue(now: number, all: Market[]): Promise<string | null> {
  // at most 20 s: a longer wait inside a request cut off at about a minute killed the rest of the pass (7 Nov scan)
  const SOON = 20_000;
  const due = all.filter((m) => m.status === "open" && m.proposal && !m.proposal.flagged_by && m.final_at && now + SOON >= ms(m.final_at)).slice(0, 5);
  const last = Math.max(0, ...due.map((m) => ms(m.final_at!)));
  if (last > Date.now()) await new Promise((r) => setTimeout(r, Math.min(SOON, last - Date.now()) + 3_000)); // the chain's clock, plus a margin
  const done: string[] = [];
  for (const m of due) { try { await finalize(m.id); done.push(m.id); } catch { /* next hour */ } }
  return done.length ? `finalised ${done.join(", ")}` : null;
}

/** A Sunday market whose tournament has been played but whose one-shot resolution failed. Under
    upgrade 10 its matches still to be committed go first, and the champion is the chain's. */
async function sundayRetry(now: number, all: Market[]): Promise<string | null> {
  const m = all.find((x) => x.kind.kind === "tournament" && x.status === "open" && !x.proposal && now > ms(x.close_at) + 3_600_000);
  if (!m) return null;
  const week = weekOf(new Date(ms(m.close_at)));
  const bracket = (await upgrade10(m.id).catch(() => null))?.market?.bracket;
  if (bracket) {
    const champion = bracket.champion ?? (await commitPending(week, m.id));
    if (!champion) return `Sunday market ${m.id}: bracket not complete on chain yet`;
    await resolveTournament(m.id, champion);
    return `Sunday market ${m.id} resolved from its committed bracket`;
  }
  const t = await tournamentOf(week).catch(() => null);
  if (!t?.champion) return null;
  await resolveTournament(m.id, t.champion);
  return `Sunday market ${m.id} resolved`;
}

/** Void what nobody settled in time, so everyone can claim a refund: a riddle or a duel the arena never
    answered a day (a week) after its close, a Sunday or season market a week after, and any flagged
    outcome the admin hasn't settled three days after it was proposed (the contract's rules, void_stale).
    A trader's bond on a voided flag is held on chain; it is noted here so it is released after 14 days. */
const DAY = 86_400_000;
function voidableAt(m: Market): number {
  if (m.proposal) return m.proposal.flagged_by ? ms(m.proposal.at) + 3 * DAY : Infinity; // unflagged: finalised, never voided
  if (m.kind.kind === "duel") return ms(m.close_at) + 7 * DAY;
  return ms(m.close_at) + (m.kind.kind === "riddle" ? DAY : 7 * DAY);
}
/** A duel market's opening prices, [A, B] or with `draw` [A, B, Draw]: the brains' rates, Elo, and the arena's
    measured draw rate; personal (rule 4) when the arena's answer signers answer in character now, the draw
    rate then counted from personal duels by whether the two pets share a personality. */
export async function duelPrices(petA: PetView, petB: PetView, elo: DuelElo | undefined, draw: boolean): Promise<number[]> {
  const personal = await arenaPersonal().catch(() => false);
  if (!draw) return duelOpening(petA.level, petB.level, elo, personal);
  const st = await drawStats().catch(() => null);
  // rule 4: one size and one personality answer alike; rule 5 (moods): one size still ties most rounds, since
  // one model in two moods split only 13-22% of rounds when measured, so three ties (a draw) is about half
  const moods = personal && (await arenaMoods().catch(() => false));
  const sameSize = duelTier(petA.level) === duelTier(petB.level);
  const mind = personal ? { sameMind: moods ? true : petA.personality_id === petB.personality_id } : undefined;
  const floor = moods && sameSize ? 0.5 : 0;
  return duelOpening3(petA.level, petB.level, elo, st ? (m: number) => measuredDraw(st, petA.level, petB.level, Math.max(m, floor), mind) : floor ? () => floor : undefined, personal);
}
/** The arena's measured draw rate for this pairing (lib/draw-rate.ts), or none when the duels can't be read. */
const drawFrom = async (la: number, lb: number) => {
  const st = await drawStats().catch(() => null);
  return st ? (model: number) => measuredDraw(st, la, lb, model) : undefined;
};

export const HELD_BONDS = "misc-odds-held-bonds";
async function voidStragglers(now: number, all: Market[]): Promise<string | null> {
  const stale = all.filter((m) => m.status === "open" && now > voidableAt(m) + 60_000);
  const done: string[] = [];
  // a market that can't be voided this pass doesn't take the place of the ones after it
  for (const m of stale) {
    if (done.length >= 3) break;
    try {
      await voidStale(m.id);
      done.push(m.id);
      if (m.proposal?.flagged_by && BigInt(m.proposal.bond || "0") > 0n) {
        // what the admin needs to rule on it later: the flag's reason and the outcome it disputed
        await putDoc(`misc-odds-bond-${m.id}`, "misc", { reason: m.proposal.flag_reason ?? "", outcome: m.proposal.outcome, question: m.question, at: now }).catch(() => undefined);
        const held = (await getDoc<{ ids: string[] }>(HELD_BONDS).catch(() => null))?.ids ?? [];
        if (!held.includes(m.id)) await putDoc(HELD_BONDS, "misc", { ids: [...held, m.id] }).catch(() => undefined);
      }
    } catch { /* next hour */ }
  }
  return done.length ? `voided ${done.join(", ")}` : null;
}

/** Bonds held on voided flags go back to their flagger once the admin has had 14 days to rule
    (release_bond, callable by anyone). A bond the admin ruled on is gone from the chain and dropped. */
async function releaseBonds(now: number): Promise<string | null> {
  const ids = (await getDoc<{ ids: string[] }>(HELD_BONDS).catch(() => null))?.ids ?? [];
  if (!ids.length) return null;
  const keep: string[] = [];
  const done: string[] = [];
  for (const id of ids) {
    const h = await heldBond(id).catch(() => undefined);
    if (h === undefined) { keep.push(id); continue; } // unreadable: try next hour
    if (!h) continue;
    if (now < Number(BigInt(h[2]) / 1_000_000n) + 14 * DAY + 60_000) { keep.push(id); continue; }
    try { await releaseBond(id); done.push(id); } catch { keep.push(id); }
  }
  if (keep.length !== ids.length) await putDoc(HELD_BONDS, "misc", { ids: keep }).catch(() => undefined);
  return done.length ? `released the bonds of ${done.join(", ")}` : keep.length ? `${keep.length} flag bonds held for the admin's ruling` : null;
}

/** The Sunday bracket can't fall back to another model (every match must be signed by the enclave pinned
    at the open), so a bracket that stops (NEAR AI down, out of credit, an unreadable verdict) waits for a
    person. From 45 minutes after the start until two days later, each hourly pass says so in the team's
    Telegram chat (STARS_SUPPORT_CHAT) while the week's tournament isn't finished. */
async function tournamentWatch(now: number): Promise<string | null> {
  const d = new Date(now);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay(), 10);
  if (now - start < 45 * 60_000 || now - start > 2 * 86_400_000) return null;
  const week = weekOf(new Date(start));
  if (!(await tournamentMarketOf(week).catch(() => null))) return null;
  if (await tournamentOf(week).catch(() => "unknown")) return null;
  const run = await getDoc<{ t: { matches: unknown[]; players: unknown[] } }>(`misc-tournament-run-${week}`).catch(() => null);
  const played = run?.t.matches.length ?? 0;
  const total = Math.max(0, (run?.t.players.length ?? 0) - 1);
  const text = `Sunday tournament ${week} isn't finished ${Math.round((now - start) / 60_000)} minutes after the start: ${run ? `${played} of ${total} matches played` : "it hasn't started"}. Check NEAR AI (credit, the judge enclaves) and the town clock log.`;
  const chat = process.env.STARS_SUPPORT_CHAT;
  if (chat) await sendTelegram(chat, text).catch(() => false);
  return text;
}

/** Open each season's market as it starts; resolve one once its last Sunday has been played. Seasons
    run back to back (lib/season.ts), so in the week after a season's last Sunday the old one settles
    while the new one opens. */
async function season(now: number): Promise<string> {
  const live = SEASONS.filter((x) => now >= x.start && now < x.end + 7 * 86_400_000);
  if (!live.length) return "no season";
  const notes: string[] = [];
  for (const s of live) notes.push(await seasonStep(s, now).catch((e: unknown) => `${s.name} failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`));
  const crowned = await crownSeasons(now).catch(() => null);
  if (crowned) notes.push(crowned);
  return notes.join("; ");
}

async function seasonStep(s: (typeof SEASONS)[number], now: number): Promise<string> {
  const m = await seasonMarket(s).catch(() => null);
  if (!m) {
    if (now >= s.end - 7 * 86_400_000) return `${s.name}: too late to open`;
    // a season counts every one of its Sundays: once its first Sunday's market is due without it, the
    // season is skipped (that Sunday plays the ladder's top eight) rather than open short
    if (now >= firstCounted(s) - 24 * 3_600_000) return `${s.name}: skipped, its first Sunday came before its market opened`;
    // a reopened season (S1b) waits until the market it replaces has ended: while that one is still open, a new
    // Sunday would link to it (the oldest open season), not to the reopened one
    const replaced = replacedChainId(s);
    if (replaced) {
      const old = (await markets(false)).find((x) => x.kind.kind === "season" && x.kind.season === replaced);
      if (old && old.status === "open") return `${s.name}: waiting for ${replaced} (#${old.id}) to be voided before opening ${chainId(s)}`;
    }
    // the ending season's pets have their rest day first (lib/season.ts restBefore)
    const rest = restBefore(s);
    if (rest && now < rest.until) return `${s.name}: opens after the rest day (${new Date(rest.until).toISOString().slice(0, 16)} UTC)`;
    // one attempt an hour: a failed open (say the pool is short) is tried again next hour
    if (!(await insertDoc(`misc-odds-season-${chainId(s)}-${new Date(now).toISOString().slice(0, 13)}`, "misc", { at: now }).catch(() => false))) return `${s.name}: already opening`;
    const out = await optedOut();
    const ranked = (await allPets()).filter((p) => !p.abandoned && !out.has(p.id))
      .sort((a, b) => b.level - a.level || b.duel_wins - a.duel_wins || Number(a.id) - Number(b.id)).slice(0, 16);
    if (ranked.length < 2) return `${s.name}: not enough pets`;
    try {
      // the field shrinks until its owners fit the contract's barred list: the lowest-ranked pets whose
      // owners would add new names drop out, rather than a season that can never open
      const byPet = await ownerMap(ranked.map((p) => p.id));
      const kept = new Set(fitBarred(ranked.map((p) => ({ id: p.id, owner: byPet.get(p.id)! })), HOUSE_BARRED));
      const field = ranked.filter((p) => kept.has(p.id)).sort((a, b) => Number(a.id) - Number(b.id));
      if (field.length < 2) return `${s.name}: not enough pets whose owners fit the barred list`;
      const owners = await ownersOf(field.map((p) => p.id));
      await snapshot(snapKey.season(chainId(s)), field);
      // upgrade 10: the levels the table's tie-break uses go on chain with the market
      const levels = (await signedMode()) ? (await snapLevels(snapKey.season(chainId(s)))) ?? {} : null;
      const lv = field.map((p) => ({ id: p.id, level: levels?.[p.id] ?? p.level, wins: p.duel_wins }));
      const prices = seasonOpening(lv, levels !== null);
      const { o } = await sizing("season", field.length, prices, SEASON_B);
      // held before the open, as Sunday markets are; the full hold follows it (audit 27 and 30 Oct)
      await holdAhead(field.map((p) => p.id), now);
      await openSeasonMarket(chainId(s), field.map((p) => p.id), s.end, owners, levels ? field.map((p) => levels[p.id] ?? p.level) : undefined, o);
      await holds(now).catch(() => null);
      forget("odds:markets:false");
      await seasonMarket(s).catch(() => null); // keeps its id for when newer markets push it down
      return `${s.name} market: ${field.length} pets`;
    } catch (e) {
      // as on Sundays: a failed open drops its level snapshot, so the next try fixes the levels as they are then
      await dropSnapUnlessOpened(snapKey.season(chainId(s)), async () => { forget("odds:markets:false"); return seasonMarket(s); });
      return `${s.name}: ${e instanceof Error ? e.message.slice(0, 80) : "failed"}`;
    }
  }
  // a season market opened before snapshots existed takes its levels from the first pass that sees it
  if (!(await snapLevels(snapKey.season(chainId(s))))) await snapshot(snapKey.season(chainId(s)), (await allPets()).filter((p) => m.outcomes.includes(p.id)));
  if (m.status !== "open" || now < ms(m.close_at)) return `${s.name} market open`;
  if (m.proposal) return `${s.name}: result proposed`;
  // upgrade 10: the contract keeps the table from the committed Sundays and takes only its top
  const chain = (await upgrade10(m.id).catch(() => null))?.market?.season;
  if (chain) {
    if (!chain.settled) return `${s.name}: waiting for its Sundays to settle on chain`;
    await resolveTournament(m.id, chain.winner ?? "none");
    return `${s.name} resolved: ${chain.winner ? `pet ${chain.winner}` : "void"}`;
  }
  // the tie-break uses the levels from when the market opened, so feeding after the last Sunday can't decide it
  const levels = (await snapLevels(snapKey.season(chainId(s)))) ?? {};
  const { rows, played, total } = await standings(s, m.outcomes, levels);
  if (played < total && now < s.end + 2 * 86_400_000) return `${s.name}: waiting for the last Sunday`;
  // a Sunday that never got played can't be left out quietly: whoever could stop one could shape the
  // table. Like an upgrade-10 season with a void Sunday, the season voids and everyone is refunded (S1)
  if (played < total) {
    await resolveTournament(m.id, "none");
    return `${s.name}: void, ${total - played} of its ${total} Sundays never played`;
  }
  const top = rows[0];
  await resolveTournament(m.id, top && top.points > 0 ? top.id : "none");
  return `${s.name} resolved: ${top && top.points > 0 ? `pet ${top.id}` : "void"}`;
}

/** A season's top pet is crowned once its market is final (resolved, past any dispute): its name goes in
    the hall of champions, it gains SEASON_XP and its diary says so. The XP is tried again every pass until
    it lands (the pets contract caps the brain's XP a pet a day, and the Sunday champion's XP lands the
    same day). XP only, no NEAR (Isaac, 31 Oct). */
const SEASON_XP = 60;
async function crownSeasons(now: number): Promise<string | null> {
  const notes: string[] = [];
  for (const s of SEASONS.filter((x) => now >= x.end && now < x.end + 45 * 86_400_000)) {
    const m = await seasonMarket(s).catch(() => null);
    if (!m || m.status !== "resolved" || m.winner === null) continue;
    const pet = m.outcomes[m.winner];
    if (!pet) continue;
    const key = seasonCrownKey(s.id);
    let c = await getDoc<SeasonCrown>(key).catch(() => undefined);
    if (c === undefined) continue; // unreadable: next pass
    if (!c) {
      const points = (await standings(s, m.outcomes, (await snapLevels(snapKey.season(chainId(s))).catch(() => null)) ?? {}).catch(() => null))?.rows.find((r) => r.id === pet)?.points ?? 0;
      c = { season: s.id, pet, points, at: now, xp: false };
      if (!(await insertDoc(key, "misc", c).catch(() => false))) continue;
    }
    if (c.xp || c.unsure) continue;
    // one attempt a UTC day (the contract's daily XP cap resets then), claimed before the call
    if (!(await insertDoc(`${key}-try-${new Date(now).toISOString().slice(0, 10)}`, "misc", { at: now }).catch(() => false))) continue;
    try {
      await brainForPets().call(PETS, "add_xp", { pet_id: c.pet, xp: SEASON_XP }, { gas: "30 Tgas" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // the contract refused (the daily cap): nothing landed, so tomorrow tries again. Anything else (a
      // timeout) may have landed: stop and say so, rather than risk giving the XP twice
      if (/at most 100 XP a day/i.test(msg)) notes.push(`${s.name} crown: XP tried again tomorrow (daily cap)`);
      else {
        await putDoc(key, "misc", { ...c, unsure: true } satisfies SeasonCrown).catch(() => undefined);
        notes.push(`${s.name} crown: the XP call for pet ${c.pet} may not have landed; check it by hand (${msg.slice(0, 60)})`);
      }
      continue;
    }
    forget(`pet:${c.pet}`);
    await putDoc(key, "misc", { ...c, xp: true } satisfies SeasonCrown).catch(() => undefined);
    await addEventSafe(c.pet, `You topped ${s.name} with ${c.points} points: ${SEASON_XP} XP, and your name is in the hall of champions.`);
    notes.push(`${s.name} crowned pet ${c.pet}`);
  }
  return notes.length ? notes.join("; ") : null;
}

/** Hold every pet with an open riddle, Sunday or season market on the pets contract until the market can
    be settled (its close plus two days), so its owner can't retire it or pass it on to throw the result
    (lib/odds-holds.ts; season pets too, Isaac 25 Oct). Each market's holds are placed once; the brain
    can only ever lengthen a hold, and only the admin can shorten or release one (the admin page). */
async function holds(now: number): Promise<string | null> {
  forget("odds:markets:false");
  const all = await markets(false).catch(() => [] as Market[]);
  let placed = 0;
  for (const m of holdingMarkets(all, now)) {
    const mark = `misc-odds-held-${m.id}`;
    const done = await getDoc<{ checkedAt?: number; at?: number }>(mark).catch(() => null);
    const { pets, until: end } = holdOf(m, now);
    const until = String(BigInt(end) * 1_000_000n);
    // a hold placed once can be released later (the admin moving a house pet, say): every six hours the
    // field is read back and any pet whose hold is missing or short is held again (audit 28 Oct, pet 9)
    let todo = pets;
    if (done) {
      if (now - (done.checkedAt ?? done.at ?? 0) < 6 * 3_600_000) continue;
      const short: string[] = [];
      for (const id of pets) {
        const h = await near().view<string | null>(PETS, "market_hold_of", { pet_id: id }).catch(() => "unknown");
        if (h !== "unknown" && (h == null || BigInt(h) < BigInt(until))) short.push(id);
      }
      todo = short;
      if (!todo.length) { await putDoc(mark, "misc", { ...done, checkedAt: now }); continue; }
    }
    // one pet that can't be held (retired, say) doesn't stop the rest, or the markets after it
    const failed: string[] = [];
    for (const id of todo) {
      try { await brainForPets().call(PETS, "hold_for_market", { pet_id: id, until }, { gas: "15 Tgas" }); }
      catch (e) { if (!/No such pet/i.test(e instanceof Error ? e.message : String(e))) failed.push(id); }
    }
    if (!failed.length) { await putDoc(mark, "misc", { at: done?.at ?? now, checkedAt: now, pets, until }); placed++; }
    if (placed >= 3) break;
  }
  return placed ? `held the pets of ${placed} markets` : null;
}

/** Only the riddle settle, for the background clock's quick retries after an odds pass that left a riddle
    market unsettled: it never re-runs the bells, alerts or fees, so a retry can't send those twice. */
export async function riddleSettleTick(now = Date.now()): Promise<string> {
  if (!(await live().catch(() => false))) return "odds not deployed";
  // a failed read is a failed step (so the clock tries again), never "nothing to settle"
  const all = await markets(false);
  return (await riddleClose(now, all).catch((e: unknown) => `riddle settle failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`)) ?? "no riddle market to settle";
}

/** One pass of Kibble Odds housekeeping; safe to run every hour. */
export async function oddsTick(now = Date.now()): Promise<string> {
  // one request runs every step; the slow ones (a duel, a riddle) come first, and the tail steps
  // are skipped when the request is running out of time, to be done next hour
  const t0 = Date.now();
  const left = () => Date.now() - t0 < 50_000; // a request is cut at about a minute; the rest runs next hour
  if (!(await live().catch(() => false))) return "odds not deployed";
  const notes: string[] = [];
  // a failed read is not "no markets": opening on it would send opens the contract refuses (7 Nov scan)
  const all = await markets(false).catch(() => null);
  if (!all) return "odds: the markets couldn't be read; trying again next pass";
  const rung = await bells(now, all);
  notes.push(...rung);
  // one model-heavy step a pass: a riddle settles only on a pass that ran no duel
  if (!rung.some((n) => n.startsWith("ran duel"))) { const r = await riddleClose(now, all).catch(() => null); if (r) notes.push(r); }
  const flagged = await alertFlags(now, all).catch(() => null);
  if (flagged) notes.push(flagged);
  const fin = await finalizeDue(now, all).catch(() => null);
  if (fin) notes.push(fin);
  // pets' share of trading fees, paid early in the pass: on a long pass the tail steps slip an hour, and
  // this is money owed to pets
  const paid = await petFees(all).catch(() => 0);
  if (paid) notes.push(`paid ${paid} pets their fees`);
  const r = await sundayRetry(now, all).catch((e: unknown) => `Sunday retry failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`);
  if (r) notes.push(r);
  const v = await voidStragglers(now, all).catch(() => null);
  if (v) notes.push(v);
  const bonds = await releaseBonds(now).catch(() => null);
  if (bonds) notes.push(bonds);
  notes.push(await riddleOpen(now, all).catch((e: unknown) => `riddle markets failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`));
  const seasonNote = await season(now).catch((e: unknown) => `season failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`);
  notes.push(seasonNote);
  const fnote = await featured(now).catch((e: unknown) => `featured failed: ${e instanceof Error ? e.message.slice(0, 160) : "?"}`);
  notes.push(fnote);
  // every pass inside a featured window is kept (the last 40), so a slot that never opens says why (28 Oct)
  if (fnote !== "no featured slot open") {
    const log = (await getDoc<{ rows: Array<{ at: number; note: string }> }>("misc-odds-featured-log").catch(() => null))?.rows ?? [];
    await putDoc("misc-odds-featured-log", "misc", { rows: [{ at: now, note: fnote.slice(0, 300) }, ...log].slice(0, 40) }).catch(() => undefined);
  }
  // a season opened in this pass has used most of its minute (its holds are a transaction per pet): the Sunday market
  // opens in the next pass, so the two can't be cut off together (8 Nov scan)
  notes.push(/market: \d+ pets/.test(seasonNote) ? "sunday market: next pass, a season opened in this one" : await sunday(now).catch((e: unknown) => `sunday failed: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`));
  const stalled = await tournamentWatch(now).catch(() => null);
  if (stalled) notes.push(stalled);
  if (!left()) return [...notes, "out of time: holds and alerts next hour"].join("; ");
  const held = await holds(now).catch(() => null);
  if (held) notes.push(held);
  if (!left()) return [...notes, "out of time: alerts next hour"].join("; ");
  const alerted = await checkAlerts(all).catch(() => 0);
  if (alerted) notes.push(`sent ${alerted} price alerts`);
  return notes.join("; ");
}

/* Markets on players' own challenges (31 Oct, Isaac's B and C): the challenger ticks "put it on Kibble Odds"
   and a market on their open challenge opens, closing at the next bell; the arena holds the riddle draw
   until then, so the duel is fought at the bell, after betting closes. Against a house pet the house
   accepts at once (and the duel waits for the bell); against anyone else the owner accepts before the
   bell, or the duel never happens and the market voids with everyone refunded. Both owners are barred. */

/** The next bell a market can still open for (at least MIN_MARKET_LIFE away), as ms. */
export function nextOpenBell(now = Date.now()): number {
  for (let day = 0; day < 2; day++) {
    const d = new Date(now + day * 86_400_000);
    for (const h of BELLS) {
      const bell = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h);
      if (bell - now >= MIN_MARKET_LIFE + 5 * 60_000) return bell;
    }
  }
  return now + 86_400_000;
}

/** Whether the house pool has room for one more duel market right now (the contract's caps). */
export async function duelMarketRoom(): Promise<{ ok: boolean; bell: number }> {
  const draw = await marketTakesDraw().catch(() => false);
  // fitted to half the room (5 Nov scan), so the stake·2 check below holds whenever a shallower one fits
  const { stake } = await sizing("duel", draw ? 3 : 2, draw ? duelOpening3(1, 1, undefined, await drawFrom(1, 1)) : duelOpening(1, 1), DUEL_B, undefined, 2);
  // the same checks openChallengeMarket makes, so Showtime is only offered when it can open
  const open = (await markets(false).catch(() => [] as Market[])).filter((m) => m.kind.kind === "duel" && m.status === "open").length;
  return { ok: open < MAX_OPEN_DUEL_MARKETS && (await canFund(stake * 2)), bell: nextOpenBell() };
}

/** Open a market on a player's open challenge (the challenger asked for it). Throws a plain reason. */
/** At most this many duel markets open at once (featured and Showtime together). */
const MAX_OPEN_DUEL_MARKETS = 4;
export async function openChallengeMarket(duelId: number): Promise<{ bell: number; accepted: boolean; held: boolean }> {
  const d = await getDuel(duelId);
  if (!d) throw new Error("No such duel.");
  if (d.status !== "open") throw new Error("A market can only open on a challenge that hasn't been accepted yet.");
  if (await marketForDuel(duelId).catch(() => null)) throw new Error("This duel already has a market.");
  const [petA, petB] = await Promise.all([getPetView(d.pet_a), getPetView(d.pet_b)]);
  if (!petA || !petB) throw new Error("One of the pets is gone.");
  const bell = nextOpenBell();
  const draw = await marketTakesDraw(duelId);
  const elo = await duelElo(petA.id, petB.id);
  const prices = await duelPrices(petA, petB, elo, draw);
  const { stake, o } = await sizing("duel", draw ? 3 : 2, prices, DUEL_B, undefined, 2);
  // players' Showtime markets never crowd out the featured duels: at most a few open at once, and room
  // always left in the pool for one more featured market
  const openShows = (await markets(false).catch(() => [] as Market[])).filter((m) => m.kind.kind === "duel" && m.status === "open").length;
  if (openShows >= MAX_OPEN_DUEL_MARKETS) throw new Error("There are already several betting duels open, so Showtime is full for now. The challenge stands as a normal duel.");
  if (!(await canFund(stake * 2))) throw new Error("The Kibble Odds pool is full until open markets settle, so no betting market can open right now. The challenge stands as a normal duel.");
  // both owners, and the house accounts, can't trade it
  const owners = await ownerMap([d.pet_a, d.pet_b]);
  const house = owners.get(d.pet_b) === PLAYERS;
  // a house opponent must be able to take it, or the market would wait a day for nothing and void
  if (house) {
    const capNear = Math.min(1000, 40 + 20 * Math.max(0, petB.level - 1)) / 2000;
    const lockable = petB.mood !== "asleep" && BigInt(petB.balance) >= BigInt(d.stake) && Number(BigInt(petB.locked ?? "0") + BigInt(d.stake)) / 1e24 <= capNear + 1e-9 && BigInt(d.stake) <= 50_000_000_000_000_000_000_000n;
    if (!lockable) throw new Error(`${petB.name} can't take a betting duel right now (asleep, short of kibble, or already staked). The challenge stands as a normal duel.`);
  }
  await snapshot(snapKey.duel(duelId), [petA, petB]);
  await openDuelMarket(duelId, petA.id, petB.id, bell, [...new Set([...HOUSE_BARRED, ...owners.values()])], o, draw);
  // the draw is held until the bell (a duel accepted before then waits; lib/arena.ts runs it at the bell).
  // Only a held duel is accepted: one accepted without the hold could have its riddle drawn early.
  const held = await commitFeatured(duelId, petA, petB, true).catch(() => false);
  // a house pet takes it only when the market's outcomes fit the rule the hold pinned (7 Nov scan)
  const fits = held ? await marketForDuel(duelId).then((m) => (m ? marketFitsRule(duelId, m) : false)).catch(() => false) : false;
  const accepted = house && held && fits ? await import("./arena").then((m) => m.autoAccept(duelId)).catch(() => false) : false;
  return { bell, accepted, held };
}

/** What the twice-daily featured duel last did (its log), for the arena and the admin page: a skip because
    the pool is full is shown, so it never goes unnoticed for days again. */
export async function featuredStatus(): Promise<{ at: number; note: string; poolFull: boolean } | null> {
  const log = await getDoc<{ rows: Array<{ at: number; note: string }> }>("misc-odds-featured-log").catch(() => null);
  const last = log?.rows?.[0];
  if (!last) return null;
  return { at: last.at, note: last.note, poolFull: /can't fund/.test(last.note) };
}
