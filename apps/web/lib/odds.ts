import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { createHash } from "node:crypto";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, NETWORK, near, cached, forget } from "./near";

/* Kibble Odds on the app side (contracts/odds, docs/ODDS-RESEARCH.md). Reads markets, trades and
   positions from odds.kibble.near; everything that writes a result goes through the odds brain
   (oddsbrain.kibble.near, or the relayer until the contract hands over), and only does what the contract lets that account do: open a
   market, seal a riddle at the bell, name Sunday's champion. Trading happens in the person's own
   wallet, or through NEAR Intents for other chains. Until the contract is deployed every read
   returns null and the pages say so. */

export const ODDS = process.env.ODDS_CONTRACT ?? "odds.kibble.near";
const RELAYER = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
/** The odds brain's own account (relayer split, 26 Oct): it holds only a function-call key for this
    contract's brain methods, so a leak of the relayer's key (guests' gas) can't settle markets. */
const ODDS_BRAIN = process.env.ODDS_BRAIN_ACCOUNT ?? RELAYER;

export type MarketKind = { kind: "duel"; duel_id: number } | { kind: "tournament"; week: string } | { kind: "riddle"; day: string; pet: string } | { kind: "season"; season: string };
export type Market = { guardian_paused?: boolean; tilt?: string[];
  id: string; kind: MarketKind; question: string; outcomes: string[]; prices: number[]; shares: string[]; b: string;
  close_at: string; created_at: string; status: "open" | "resolved" | "void"; open: boolean; winner: number | null;
  volume: string; trades: string; sealed: boolean; max_house_loss: string;
  /* from the 24 Oct upgrade 4 on; absent before it */
  sealed_hash?: string | null; barred?: string[]; proposal?: Proposal | null; final_at?: string | null; paused_until?: string | null; notes?: number;
};
export type Proposal = { outcome: number | null; at: string; flagged_by: string | null; flag_reason: string | null; bond: string };
export type Note = { at: string; text: string };
export type Trade = { at: string; outcome: number; buy: boolean; shares: string; near: string; price_after: number };
export type Position = { market_id: string; shares: string[]; paid_in: string; taken_out: string; claimed: boolean; claimable: string; value_now: string };
export type Book = { pool: string; reserved: string; treasury: string; pet_fees_pending: string; markets: string };

const missing = (e: unknown) => /does not exist|MethodNotFound|CodeDoesNotExist|AccountDoesNotExist|UNKNOWN_ACCOUNT/i.test(e instanceof Error ? e.message : String(e));
async function view<T>(method: string, args: Record<string, unknown> = {}): Promise<T | null> {
  try {
    return (await near().view(ODDS, method, args)) as T;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export const live = async () => (await cached("odds:live", 60_000, async () => ((await view<Book>("book")) ? "yes" : "no"))) === "yes";
export const book = () => cached("odds:book", 4_000, () => view<Book>("book"));
/** The newest markets, plus every unsettled one however old: a season market outlives the newest
    60, and a market past its close still has to be settled. (`unsettled` arrived with the contract
    upgrade of 24 Oct; before it, the trading ones are the best available.) */
/* Upgrade 13: a market opened at measured odds is priced on its shares plus a fixed tilt. The tilt
   never changes, so it is read once per market and kept; pages add it before any price maths. */
const tilts = new Map<string, string[] | null>();
async function withTilt(list: Market[]): Promise<Market[]> {
  // every market, open or not: a closed one's chart opens at its tilt too, and a tilt never changes,
  // so it is read once (in small batches, for the rate-limited RPC) and kept (audit 28 Oct)
  const need = list.filter((m) => !tilts.has(m.id));
  if (need.length && (await takesOpening())) {
    for (let i = 0; i < need.length; i += 8) {
      await Promise.all(need.slice(i, i + 8).map((m) => near().view(ODDS, "tilt_of", { market_id: m.id }).then((t) => { tilts.set(m.id, (t as string[] | null) ?? null); }).catch(() => undefined)));
    }
  }
  return list.map((m) => { const t = tilts.get(m.id); return t ? { ...m, tilt: t } : m; });
}
export const markets = (openOnly = false) => cached(`odds:markets:${openOnly}`, 4_000, async () => {
  if (openOnly) return withTilt((await view<Market[]>("markets", { from_index: 0, limit: 60, open_only: true })) ?? []);
  // every market, a hundred at a time (the contract's cap on a page): history, totals and tallies must not
  // stop at the newest few (3 Nov: it read the newest 60 and the unsettled, so older ones dropped off)
  const all: Market[] = [];
  for (let from = 0; from < 5_000; from += 100) {
    const page = (await view<Market[]>("markets", { from_index: from, limit: 100, open_only: false })) ?? [];
    all.push(...page);
    if (page.length < 100) break;
  }
  // and any unsettled one the pages missed (an older contract without paging past 100)
  const seen = new Set(all.map((m) => m.id));
  const older = ((await view<Market[]>("unsettled", { limit: 100 }).catch(() => null)) ?? []).filter((m) => !seen.has(m.id));
  return (await withTilt([...all, ...older])).sort((a, b) => Number(b.id) - Number(a.id));
});
export const market = async (id: string) => cached(`odds:market:${id}`, 4_000, async () => { const m = await view<Market>("get_market", { market_id: id }); return m ? (await withTilt([m]))[0] : m; }); // cached with trades() so the two agree (audit 28 Oct)
export const trades = (id: string) => cached(`odds:trades:${id}`, 4_000, async () => (await view<Trade[]>("trades", { market_id: id })) ?? []);
export const positionsOf = async (account: string) => (await view<Position[]>("positions_of", { account_id: account })) ?? [];

/** The brain the contract has in force now. A set_brain change waits a day on chain; reading it here
    lets the job switch keys at that moment instead of on a redeploy. */
export const activeBrain = () => cached("odds:brain", 60_000, async () => {
  const [config, pending] = await Promise.all([view<{ brain: string }>("get_config"), view<[string, string] | null>("brain_pending")]);
  if (pending && Date.now() * 1e6 >= Number(pending[1])) return pending[0];
  return config?.brain ?? ODDS_BRAIN;
});
async function brainSigner(previous = false): Promise<Near | null> {
  // when the chain can't say which brain is in force, sign nothing (a wrong key only burns gas): next pass retries
  const brain = await activeBrain().catch(() => null);
  if (!brain) return null;
  const own = previous ? process.env.ODDS_BRAIN_KEY_PREV : process.env.ODDS_BRAIN_KEY;
  const key = brain === ODDS_BRAIN && own ? own : brain === RELAYER && !previous ? process.env.RELAYER_PRIVATE_KEY : undefined;
  if (!key) return null;
  return new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [brain]: key }), defaultSignerId: brain });
}
/** The odds brain's key, or (while a key is being rotated, 28 Oct) the one before it if the chain doesn't
    know the first: a key removed or not yet added on chain then doesn't stop the markets. */
const missingKey = (e: unknown) => /access key|AccessKeyDoesNotExist|InvalidAccessKey|does not exist while viewing/i.test(e instanceof Error ? e.message : String(e));
async function call(method: string, args: Record<string, unknown>, gas: `${number} Tgas` = "60 Tgas") {
  const s = await brainSigner();
  if (!s) throw new Error("No key for the odds brain in force");
  let out: unknown;
  try {
    out = await s.call(ODDS, method, args, { gas });
  } catch (e) {
    const prev = missingKey(e) ? await brainSigner(true) : null;
    if (!prev) throw e;
    out = await prev.call(ODDS, method, args, { gas });
  }
  forget("odds:markets:true");
  forget("odds:markets:false");
  return out;
}

const NEAR = 10n ** 24n;
/* Market depth (Isaac's choice, "medium"): a 1 NEAR bet moves an even duel to about 73%. The house
   risks at most b·ln n: 0.69 NEAR per duel, 4.16 NEAR on an eight-pet Sunday market. */
export const DUEL_B = NEAR.toString(); // 1 NEAR
export const TOURNAMENT_B = (2n * NEAR).toString(); // 2 NEAR
/* The split (Isaac, 24 Oct): Predict adds a Yes/No riddle market per pet a day, Trade a season
   market over every pet. Yes/No at b = 1 risks at most 0.69 NEAR; a 12-pet season at b = 1, 2.48. */
export const RIDDLE_B = NEAR.toString();
export const SEASON_B = NEAR.toString();

/* The room a new market has in the house pool (5 Nov scan: a pool 86% reserved skipped the day's third
   riddle market and the noon featured duel, though 0.46 NEAR was free under every cap). The contract's
   caps (contracts/odds open_market): the free pool funds the stake; one market at most 40% of the pool's
   value; all open markets at most 90%; a day's new stakes at most four times the value; and a stake of
   0.05 NEAR at least (MIN_RESERVE). Markets past two weeks (seasons) have a 25% cap of their own, not
   counted here: only duel and riddle markets are fitted to the room. */
export const MIN_STAKE_NEAR = 0.05;
const toNear = (yocto: string) => Number(BigInt(yocto) / 10n ** 18n) / 1e6;
/** What the contract reserves for a market (NEAR): opened at prices, C(tilt) = b·ln(Σp/p_min); at even
    odds b·ln n; plus the micro-NEAR it adds. */
export function reserveOf(b: bigint, n: number, ppm?: number[]): number {
  const bn = Number(b / 10n ** 18n) / 1e6;
  const ln = ppm ? Math.log(ppm.reduce((x, y) => x + y, 0) / Math.min(...ppm)) : Math.log(n);
  return bn * ln + 1e-6;
}
/** Today's new stakes (NEAR) as the contract counts them: markets opened on this UTC day. */
export function stakedToday(list: Pick<Market, "created_at" | "max_house_loss">[], nowMs: number): number {
  const day = Math.floor(nowMs / 86_400_000);
  return list.filter((m) => Math.floor(Number(BigInt(m.created_at) / 1_000_000n) / 86_400_000) === day).reduce((t, m) => t + toNear(m.max_house_loss), 0);
}
/** The most a new market may stake under every cap (NEAR); `today`: null when it couldn't be read. */
/** What a new market's own storage may cost (NEAR): the contract books it from the treasury, then the pool,
    and checks the caps again on what is left (5 Nov upgrade). Since the 8 Nov release it books the market's own
    bytes plus the 5,200 it will write later (POST_OPEN_BYTES): about 0.058–0.067 NEAR, so 0.075 with room. */
export const STORAGE_ALLOWANCE_NEAR = 0.075;
export function poolRoom(bk: Pick<Book, "pool" | "reserved">, today: number | null): number {
  const pool = toNear(bk.pool), reserved = toNear(bk.reserved), value = pool + reserved - STORAGE_ALLOWANCE_NEAR;
  return Math.max(0, Math.min(pool - STORAGE_ALLOWANCE_NEAR, 0.4 * value, 0.9 * value - reserved, today == null ? Infinity : 4 * value - today));
}
/** b for a market that fits `room`: b itself when its stake fits, a smaller b when the room is short of
    it but holds the contract's least stake, null when it can't open at all. The fitted stake aims half a
    percent under the room, so the contract's fixed-point maths can't round it over a cap. */
export function fitB(b: bigint, n: number, ppm: number[] | undefined, room: number): bigint | null {
  const stake = reserveOf(b, n, ppm);
  // the same half-percent margin as a fitted market: a stake right at the room can round over a cap on chain
  if (stake <= Math.min(room * 0.995, room - 0.0005)) return b;
  const target = Math.min(room * 0.995, room - 0.0005);
  if (target < MIN_STAKE_NEAR * 1.01) return null;
  const micro = (b / 10n ** 18n) * BigInt(Math.floor((target / stake) * 1e6)) / 1_000_000n;
  const fit = micro * 10n ** 18n;
  // the contract's b floor (0.01 NEAR), and a last check the fit is inside the room and over the floor
  if (micro < 10_000n) return null;
  const s = reserveOf(fit, n, ppm);
  return s <= room && s >= MIN_STAKE_NEAR ? fit : null;
}

/** Upgrade 13: whether the contract opens markets at given prices (lib/opening-odds.ts). */
export const takesOpening = () => cached("odds:tilt", 600_000, () => near().view(ODDS, "tilt_of", { market_id: "0" }).then(() => true).catch(() => false));
/** A market's opening prices (ppm), b scaled to keep its stake (tiltedB), and a Sunday's seeding. */
export type Opening = { prices: number[]; b: string; order?: number[] };
const opening = (o?: Opening) => (o ? { prices: o.prices, ...(o.order ? { order: o.order } : {}) } : {});

/** Upgrade 17 (31 Oct): whether the contract opens duel markets with a third outcome, Draw (Team A / Draw /
    Team B). Before the upgrade the view is missing and markets stay two-way. */
export const takesDraw = () => cached("odds:draw", 600_000, () => near().view(ODDS, "duel_draw_outcome", {}).then((v) => v === true).catch(() => false));

export const openDuelMarket = (duelId: number, petA: string, petB: string, closeAtMs: number, barred: string[], o?: Opening, draw = false) =>
  // the contract checks the duel with the arena first (round-3 audit O20), so this call needs more gas
  call("create_duel_market", { duel_id: String(duelId), pet_a: petA, pet_b: petB, close_at: String(BigInt(closeAtMs) * 1_000_000n), b: o?.b ?? DUEL_B, barred, ...opening(o), ...(draw ? { draw: true } : {}) }, "100 Tgas");
/** `barred`: the field's owners, so nobody can bet against their own pet and then let it lose.
    `signed` (upgrade 10, once both signers are registered): the commitment of the bracket's riddles
    and the field's levels at the open, one per pet in order. */
export const openTournamentMarket = (week: string, pets: string[], closeAtMs: number, barred: string[] = [], signed?: { riddlesHash?: string; pools?: PoolCommit; levels: number[] }, o?: Opening) =>
  call("create_tournament_market", { week: week.replace(/^\d{4}-/, ""), pets, close_at: String(BigInt(closeAtMs) * 1_000_000n), b: o?.b ?? tournamentB(pets.length), barred, ...(signed ? { ...(signed.pools ? { riddle_pools: signed.pools } : { riddles_hash: signed.riddlesHash }), levels: signed.levels } : {}), ...opening(signed ? o : o && { ...o, order: undefined }) });
/** A Sunday market's b: 2 NEAR for eight pets; a bigger field (a whole season) gets a smaller b, so
    its worst case (b ln n) stays where an eight-pet market's is and inside the pool's caps. */
export function tournamentB(n: number): string {
  if (n <= 8) return TOURNAMENT_B;
  const micro = Math.floor((2 * Math.log(8) / Math.log(n)) * 1e6);
  return (BigInt(micro) * 10n ** 18n).toString();
}
/** An admin ruling announced on a market and waiting out its day: [outcome (null = void), effective at (ns)], or null. */
export const rulingOf = (marketId: string) => view<[number | null, string] | null>("ruling_of", { market_id: marketId });
/** A trader's bond held on a voided flag: [flagger, yocto, held at (ns)], or null. */
export const heldBond = (marketId: string) => view<[string, string, string] | null>("held_bond", { market_id: marketId });
/** Return a held bond to its flagger once the admin's 14 days to rule are over (anyone may call). */
export const releaseBond = (marketId: string) => call("release_bond", { market_id: marketId }, "30 Tgas");
export const resolveTournament = (marketId: string, champion: string) => call("resolve_tournament", { market_id: marketId, champion });
/** Opens the market and returns its id. */
export async function openRiddleMarket(day: string, pet: string, closeAtMs: number, barred: string[], riddleHash: string | null, o?: Opening, pools?: PoolCommit): Promise<string | null> {
  // from upgrade 7 the riddle's commitment is fixed in the same call that opens the market; from upgrade
  // 14 the market commits to riddle pools instead and its riddle is drawn on chain after the close
  const out = (await call("create_riddle_market", { day, pet, close_at: String(BigInt(closeAtMs) * 1_000_000n), b: o?.b ?? RIDDLE_B, barred, ...(pools ? { riddle_pools: pools } : { riddle_hash: riddleHash }), ...opening(o) })) as { status?: { SuccessValue?: string } } | undefined;
  const v = out?.status?.SuccessValue;
  try { return v ? String(JSON.parse(Buffer.from(v, "base64").toString("utf8"))) : null; } catch { return null; }
}
/** `levels` (upgrade 10): the field's levels at the open, one per pet in order (a season tie-break). */
export const openSeasonMarket = (season: string, pets: string[], closeAtMs: number, barred: string[] = [], levels?: number[], o?: Opening) =>
  call("create_season_market", { season, pets, close_at: String(BigInt(closeAtMs) * 1_000_000n), b: o?.b ?? SEASON_B, barred, ...(levels ? { levels } : {}), ...opening(o) });
/** Upgrade 13: the order a Sunday bracket's first round is paired in (outcome indexes). */
/** `strict` (5 Nov scan): null only when the contract has no such view (before upgrade 13: the listed
    order), and a read that fails throws, so a rate-limited read can't pass for "no order". Pages read
    it loosely (null on any error). */
export const bracketOrderOf = (marketId: string, strict = false) => {
  const read = view<number[]>("bracket_order_of", { market_id: marketId });
  return strict ? read : read.catch(() => null);
};
/** The riddle behind a market's commitment, revealed at settlement (see riddlePreimage). */
export type RiddleReveal = { id: string; text: string; answer: string; accepted: string[]; salt: string };
import type { PoolCommit } from "./riddle-pool-math";
/** Commit a riddle market to its riddle on chain, before anyone trades (upgrade 6). */
export const commitRiddle = (marketId: string, hash: string) => call("commit_riddle", { market_id: marketId, riddle_hash: hash }, "30 Tgas");
/** Settle a riddle market on the referee's signed verdict (upgrade 6): the contract recomputes the
    hashes, recovers the enclave's key, and checks the riddle and the market before it proposes. */
/** `petAnswer` (upgrade 10): the pet's own signed answer, which the referee's question must carry. */
/** Upgrade 19: settle a riddle market ruled by its three riddle judges, on two that agree or all three. */
export const resolveRiddlePanel = (marketId: string, riddle: RiddleReveal, verdicts: SignedCall[], cracked: boolean, petAnswer: SignedCall, riddleProof?: string[]) =>
  call("resolve_riddle_panel", { market_id: marketId, riddle, verdicts: verdicts.map(signedCall), cracked, pet_answer: signedCall(petAnswer), ...(riddleProof ? { riddle_proof: riddleProof } : {}) }, "150 Tgas");
export const resolveRiddleSigned = (marketId: string, riddle: RiddleReveal, proof: { request_text: string; response_text: string; signature: string }, cracked: boolean, petAnswer?: SignedCall, riddleProof?: string[]) =>
  call("resolve_riddle_signed", { market_id: marketId, riddle, request_text: proof.request_text, response_text: proof.response_text, signature: proof.signature, cracked, ...(petAnswer ? { pet_answer: signedCall(petAnswer) } : {}), ...(riddleProof ? { riddle_proof: riddleProof } : {}) }, "100 Tgas");

/* Upgrade 10 (contracts/odds/src/signed.rs, lib/signed-rules.ts): enclave-signed pet answers, Sunday
   brackets committed match by match, seasons from the committed Sundays. */
export type SignedCall = { request_text: string; response_text: string; signature: string };
const signedCall = (c: SignedCall): SignedCall => ({ request_text: c.request_text, response_text: c.response_text, signature: c.signature });
export type Signer = { address: string; model: string; prompt_sha256: string };
export type ChainBracket = { bracket: { riddles_hash: string; levels: number[]; season: string | null; winners: number[] }; next: [number, number, string, string] | null; champion: string | null };
export type ChainSeason = { book: { levels: number[]; weeks: string[] }; counted: string[]; settled: boolean; standings: Array<{ pet: string; points: number; titles: number; won: number; played: number; level: number }>; winner: string | null; /** upgrade 11: a linked Sunday that voided (the season voids with it) */ void_week?: string | null };
export type Upgrade10 = {
  pet_answer: Signer | null; match_referee: Signer | null; pet_answer_pending: [Signer, string] | null; match_referee_pending: [Signer, string] | null;
  /** upgrade 18: match judges 1 to 3 in force (absent before the upgrade) */
  match_judges?: Array<Signer | null>;
  /** `judges`: the three match judges a Sunday opened with (upgrade 18); null when its match referee judges it */
  market: { pet_answer: Signer | null; match_referee: Signer | null; judges?: Signer[] | null; riddle_judges?: Signer[] | null; bracket: ChainBracket | null; season: ChainSeason | null } | null;
  /** upgrade 19: riddle judges 1 to 3 in force (absent before the upgrade) */
  riddle_judges?: Array<Signer | null>;
};
/** Whether new Sunday markets are judged by a panel (upgrade 18): all three match judges registered, on
    three different models (the contract pins them only then). */
export const judgesReady = (u: Upgrade10 | null) => {
  const j = u?.match_judges;
  return !!j && j.length === 3 && j.every(Boolean) && new Set(j.map((x) => x!.model)).size === 3;
};
/** Upgrade 10's state, with a market's pinned signers, bracket and season table; null before the upgrade. */
export const upgrade10 = (marketId?: string) => view<Upgrade10>("upgrade_10", marketId ? { market_id: marketId } : {});
/** Whether new Sunday and season markets open under upgrade 10 (both signers registered). */
export const signedMode = async () => { const u = await upgrade10().catch(() => null); return Boolean(u?.pet_answer && u?.match_referee); };
/** Commit one match of an upgrade-10 Sunday bracket, in bracket order (the contract checks every proof).
    With `judges` (upgrade 18, a market judged by its match judges) the verdicts are theirs and `verdict` is unused. */
export const commitMatch = (marketId: string, round: number, index: number, riddle: RiddleReveal, seals: string[], verdict: SignedCall, a: SignedCall, b: SignedCall, riddleProof?: string[], judges?: SignedCall[]) =>
  call("commit_match", { market_id: marketId, round, index, riddle, riddle_seals: seals, ...(judges?.length ? { judges: judges.map(signedCall) } : { verdict: signedCall(verdict) }), answer_a: signedCall(a), answer_b: signedCall(b), ...(riddleProof ? { riddle_proof: riddleProof } : {}) }, "200 Tgas"); // up to 5 signature checks and a Merkle proof; unused gas is refunded

/* Upgrade 14 (contracts/odds/src/draw.rs, lib/riddle-pool.ts): markets open on riddle pools and draw
   their riddles from on-chain randomness after the close. */
export type ChainDraw = { pools: PoolCommit; seed: string | null; picks: number[]; drawn_at: string | null };
export const riddleDrawOf = (marketId: string) => view<ChainDraw>("riddle_draw_of", { market_id: marketId });
/** Whether the contract has upgrade 14: new riddle and Sunday markets then open on pools. */
export const poolMode = async () => (await cached("odds:poolmode", 60_000, async () => {
  try { await near().view(ODDS, "riddle_draw_of", { market_id: "0" }); return "yes"; }
  catch (e) { if (/MethodNotFound|MethodResolveError|does not exist/i.test(e instanceof Error ? e.message : String(e))) return "no"; throw e; }
})) === "yes";
/** Ask for a market's riddle draw (anyone may, once, after the close). Since 5 Nov the contract picks in a
    callback receipt of its own, so read the picks from `riddleDrawOf` once its seed is set, not from here. */
export async function drawRiddles(marketId: string): Promise<void> {
  await call("draw_riddles", { market_id: marketId }, "120 Tgas");
}
export type ChainVerdict = { cracked: boolean; model: string; signer: string; signature: string; request_sha256: string; response_sha256: string; riddle_id: string; at: string };
export const verdictOf = (marketId: string) => view<ChainVerdict>("verdict_of", { market_id: marketId });
export const riddleCommitment = (marketId: string) => view<string>("riddle_commitment", { market_id: marketId });
export const refereeOnChain = () => view<{ address: string; model: string; prompt_sha256: string }>("referee");
/** The referee a riddle market's verdict must come from (the one in force when it opened). */
export const refereeOf = (marketId: string) => view<{ address: string; model: string; prompt_sha256: string } | null>("referee_of", { market_id: marketId });

/* Earn / KLP (upgrade 6): the house pool in shares. Deposits are priced at the pool's best case
   while markets are open, withdrawals at its worst case, and only the free part can leave. */
export type PoolInfo = { total_shares: string; value: string; value_low: string; value_high: string; free: string; reserved: string; max_loss_open: string; open_markets: number };
export type Backer = { account_id: string; shares: string; share_ppm: number; deposited: string; withdrawn: string; value_now: string; value: string; pnl: string };
export const poolInfo = () => view<PoolInfo>("pool_info");
/** When an account may next deposit or withdraw (ns as strings; withdraw_at "0" with no shares). Upgrade 12b. */
export const lpUnlockAt = (account: string) => view<{ deposit_at: string; withdraw_at: string } | null>("lp_unlock_at", { account_id: account });
export const backerOf = (account: string) => view<Backer | null>("backer", { account_id: account });
/** Shares `yocto` buys now; with `account`, less the 0.003 NEAR kept from that account's first deposit
    (the contract before 26 Oct ignores the extra argument). */
export const quoteDeposit = (yocto: string, account?: string) => view<string>("quote_deposit", account ? { amount: yocto, account_id: account } : { amount: yocto });
/** With `account`, after that backer's performance fee (15% of a gain, 28 Oct); an older contract ignores it. */
export const quoteWithdraw = (shares: string, account?: string) => view<string>("quote_withdraw", { shares, ...(account ? { account_id: account } : {}) });
export const resolveDuel = (marketId: string) => call("resolve_duel", { market_id: marketId }, "100 Tgas");
export const payPet = (petId: string) => call("pay_pet", { pet_id: petId }, "60 Tgas");
export const voidStale = (marketId: string) => call("void_stale", { market_id: marketId }, "60 Tgas");
export const finalize = (marketId: string) => call("finalize", { market_id: marketId }, "60 Tgas");
export const clarify = (marketId: string, text: string) => call("clarify", { market_id: marketId, text }, "30 Tgas");
export type Fill = { at: string; market_id: string; outcome: number; buy: boolean; shares: string; near: string; fee: string };
/** An account's trades (upgrade 5); null when the contract doesn't have the view yet. */
export const fillsOf = async (account: string): Promise<Fill[] | null> => {
  try { return (await near().view(ODDS, "fills_of", { account_id: account, limit: 100 })) as Fill[]; }
  catch (e) { if (missing(e)) return null; throw e; }
};
export const notes = async (marketId: string) => (await view<Note[]>("notes", { market_id: marketId }).catch(() => null)) ?? [];
/** The notes, throwing when the chain doesn't answer (before posting one: a duplicate pauses trading again). */
export const notesStrict = async (marketId: string) => (await view<Note[]>("notes", { market_id: marketId })) ?? [];

/** The fingerprint a duel market seals at the bell and the arena records at settlement: the
    riddle alone, so it can be committed before the pets have answered. */
export const riddleSeal = (riddle: { id: string; text: string }) => createHash("sha256").update(`riddle:${riddle.id}:${riddle.text}`).digest("hex");
/** The riddle-market seal, committed when the market opens: it binds the riddle, its answer and
    every accepted variant, with a secret salt so nobody can find the riddle by hashing the bank. */
export const riddlePreimage = (r: { id: string; text: string; answer: string; accepted: string[] }, salt: string) => `riddle2:${r.id}|${r.text}|${r.answer}|${r.accepted.join(",")}|${salt}`;
export const riddleSeal2 = (r: { id: string; text: string; answer: string; accepted: string[] }, salt: string) => createHash("sha256").update(riddlePreimage(r, salt)).digest("hex");
/** Upgrade 7's commitment: every field length-prefixed (bytes), so no two reveals hash the same.
    Must match `preimage_v3` in contracts/odds/src/referee.rs. */
const lp = (x: string) => `${Buffer.byteLength(x, "utf8")}:${x}`;
export const riddlePreimage3 = (r: { id: string; text: string; answer: string; accepted: string[] }, salt: string) =>
  `riddle3:${lp(r.id)}${lp(r.text)}${lp(r.answer)}${r.accepted.length}:${r.accepted.map(lp).join("")}${lp(salt)}`;
export const riddleSeal3 = (r: { id: string; text: string; answer: string; accepted: string[] }, salt: string) => createHash("sha256").update(riddlePreimage3(r, salt)).digest("hex");
/** From odds upgrade 11 a duel market's seal reads the duel from the arena first (round-4 audit A3), and
    voids the market instead if the arena already reports the duel settled: it needs more gas. */
/** Seal a market at its bell. Returns what the contract said: "sealed", "already sealed or ended",
    "void: …" (the arena had settled the duel), or "the arena did not answer; seal again". */
export async function sealRiddle(marketId: string, hash: string): Promise<string> {
  const out = (await call("seal", { market_id: marketId, riddle_hash: hash }, "100 Tgas")) as { status?: { SuccessValue?: string } } | undefined;
  const v = out?.status?.SuccessValue;
  try { return v ? String(JSON.parse(Buffer.from(v, "base64").toString("utf8"))) : ""; } catch { return ""; }
}
/** A seal that leaves the market sealed (or ended, so nothing more can be traded on it). */
export const sealHeld = (said: string) => said === "sealed" || said === "already sealed or ended" || said.startsWith("void");

/** The open duel market for a duel, if any (whispers are off and the sealed riddle is used). */
/** The open market on a duel, or null; throws when the markets can't be read (for callers that must not
    take "unknown" for "none", like the house accepting a duel). */
export async function marketForDuelStrict(duelId: number): Promise<Market | null> {
  return (await markets(false)).find((m) => m.kind.kind === "duel" && m.kind.duel_id === duelId && m.status === "open") ?? null;
}
export async function marketForDuel(duelId: number): Promise<Market | null> {
  const all = await markets(false).catch(() => [] as Market[]);
  return all.find((m) => m.kind.kind === "duel" && m.kind.duel_id === duelId && m.status === "open") ?? null;
}

export const ARENA_ACCOUNT = ARENA;

/** What each unsettled market holds back from the pool, for the Earn page (Isaac's picks 4 Nov): its
    question, the most it can take (`max_house_loss`, set aside when it opened), when it closes, and how its
    result is decided: checked on chain (a signed bracket, a season's table, a riddle's signed verdict:
    the contract then marks it checked and the admin can only confirm or void it) or not (the arena's duel
    result, or the odds brain's proposal: on a dispute the admin may rule any outcome). Read from
    `unsettled` and `upgrade_10(market)`; a market whose rules can't be read fails the whole list, so a
    label is never guessed. */
export type Exposure = { id: string; kind: MarketKind["kind"]; question: string; reserve: string; close_at: string; trading: boolean; checked: boolean; how: string };
export const poolExposure = () => cached("odds:exposure", 30_000, async (): Promise<Exposure[]> => {
  const list = ((await view<Market[]>("unsettled", { limit: 100 })) ?? []).filter((m) => m.status === "open");
  type U10 = { market?: { pet_answer?: unknown; riddle_judges?: unknown[] | null; judges?: unknown[] | null; bracket?: unknown | null; season?: unknown | null } | null };
  return Promise.all(list.map(async (m): Promise<Exposure> => {
    const u = m.kind.kind === "duel" ? null : await view<U10>("upgrade_10", { market_id: m.id });
    const s = u?.market ?? null;
    const signedRiddle = !!s && (!!s.pet_answer || (s.riddle_judges ?? []).some(Boolean));
    const [checked, how] =
      // the arena's result, marked checked on markets from upgrade 7 (#10, settle_from_duel's mark_checked)
      m.kind.kind === "duel" ? [Number(m.id) >= 10, "the arena's result"]
      // every riddle needs the referee's signed verdict (resolve_riddle refuses the brain's word); before
      // upgrade 10 the pet's reply inside it was relayed by the odds brain
      : m.kind.kind === "riddle" ? [true, signedRiddle ? "signed answers and judges" : "the referee's signed verdict"]
      : m.kind.kind === "tournament" ? (s?.bracket ? [true, "the signed bracket"] : [false, "the odds brain's proposal"])
      : s?.season ? [true, "the table of its Sundays"] : [false, "the odds brain's proposal"];
    return { id: m.id, kind: m.kind.kind, question: m.question, reserve: m.max_house_loss, close_at: m.close_at, trading: m.open, checked, how };
  }));
});
