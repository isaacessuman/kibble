//! Kibble Odds: share markets on Kibble's own events, priced by an automated market maker.
//!
//! A market is a question with one outcome per pet: "who wins duel #31?" (two pets) or "who wins
//! Sunday?" (the tournament field). Anyone buys shares in a pet with NEAR (or wNEAR from any chain
//! through NEAR Intents) and may sell them back until the market closes. When it resolves, each
//! share of the winner pays 1 NEAR and the rest pay nothing; if it is void, everyone gets back
//! what they put in. Prices come from the LMSR in `lmsr.rs`, so there is always a price and the
//! house, which funds each market from its pool, can lose at most b · ln n per market.
//!
//! Who decides (docs/ODDS-RESEARCH.md, rules R1–R4):
//! - A duel market resolves only from the arena contract's own record of that duel, read by a
//!   cross-contract call anyone can trigger. The brain seals the duel's riddle hash at the bell;
//!   the arena must report the same hash, or the market is void.
//! - A tournament market is resolved by the brain naming the champion, which must be in the field.
//! - Anything not resolved in time can be voided by anyone. A void refunds what you put in (less
//!   the one-off storage charge) out of the money traders put into that market, pro rata if some
//!   took profit out by selling; the house's own stake is never used, so wash trades gain nothing.
//! - The accounts that write results (brain, admin) and the owners of a duel's pets cannot trade.
//!
//! Fees: 2% of every buy and sell, held in the market until it ends: 1% to the house pool, which is
//! its backers' (`pool.rs`), 1% to the pet the trade was about, paid into its bowl on
//! pets.kibble.near. On a void, what is not refunded (fees included) goes back to the pool.
//!
//! A riddle market settles only on the AI referee's verdict, signed inside its enclave on NEAR AI
//! Cloud and checked here against the riddle committed when the market opened (`referee.rs`).
//!
//! Upgrade 10 (`signed.rs`): once the pet-answer and match-referee enclaves are registered, a riddle
//! market's reply must be the pet's own enclave-signed answer, a Sunday market settles only on the
//! champion of a bracket committed match by match from signed verdicts, and a season market only on
//! the points of its committed Sundays. Markets opened before that keep their old rules.

use near_sdk::json_types::{U128, U64};
use near_sdk::serde::Deserialize;
use near_sdk::serde_json::{self, Value};
use near_sdk::store::{IterableMap, LookupMap};
use near_sdk::{assert_one_yocto, env, log, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise, PromiseError, PromiseOrValue};

pub mod draw;
pub mod lmsr;
pub mod pool;
pub mod referral;
pub mod referee;
pub mod signed;
use lmsr::FP;
use referee::{Referee, RiddleReveal, SignedVerdict};
use signed::{SignedCall, JUDGE_ROLES, RIDDLE_JUDGE_ROLES, ROLE_MATCH, ROLE_PET};

/// Shares and NEAR are both counted in yoctoNEAR on the outside and micro-NEAR inside the maths.
const MICRO: u128 = 1_000_000_000_000_000_000;
const MIN_TRADE: u128 = 10_000_000_000_000_000_000_000; // 0.01 NEAR
/// Charged once per account per market, for the storage its position, index entry and fills take
/// (about 250–650 bytes). Markets opened before upgrade 7 keep the old 0.002 NEAR. The charge stays
/// on the account as the storage it pays for; it is never booked as treasury.
const POSITION_STORAGE: u128 = 2_000_000_000_000_000_000_000; // 0.002 NEAR (before upgrade 7)
const POSITION_STORAGE_V7: u128 = 6_000_000_000_000_000_000_000; // 0.006 NEAR
/// Fees: per share, rate × p × (1 − p), highest at even odds and shrinking toward certainty. As a share
/// of the money that changes hands that is rate × (1 − p): 3% at even odds, less on
/// favourites, more on long shots, never more than 1.5% of what a share can pay. Half to the pet,
/// half to the house (the pool's backers, less PROTOCOL_CUT_BPS for the treasury).
const FEE_RATE_BPS: u128 = 600;
/// Of the house's half of a resolved market's fees, Kibble keeps this share for its treasury and the
/// pool's backers get the rest (26 Oct revenue review).
/// Kibble's share of the house's half of every fee (28 Oct: 50%, it was 20%); the rest goes to the pool's
/// backers. Referral rewards come out of this share, never out of the backers' or the pets'.
pub(crate) const PROTOCOL_CUT_BPS: u128 = 5_000;
const BPS: u128 = 10_000;
/// House-settled markets (riddle, Sunday, season): the brain proposes, anyone may flag within this
/// window with a bond, and an unflagged proposal becomes final after it (an optimistic challenge
/// window, with no token vote). Duels settle straight from the arena and skip it.
const CHALLENGE_NS: u64 = 2 * 3_600_000_000_000;
/// A proposal on a market whose house stake is more than a tenth of the pool's value waits a day
/// instead (the 26 Oct audit, O9): a large result gets time for the admin and backers to look at it.
const CHALLENGE_LONG_NS: u64 = NS_DAY;
/// The dispute bond: a tenth of the market's house stake, never less than 0.1 NEAR and never more
/// than 1 NEAR, so a big market can always be disputed for a sum a trader has (O9).
const FLAG_BOND: u128 = 100_000_000_000_000_000_000_000; // 0.1 NEAR
const FLAG_BOND_MAX: u128 = 1_000_000_000_000_000_000_000_000; // 1 NEAR
/// Every market trades for at least an hour (O9): a market that closes seconds after it opens can't be
/// bought and proposed by one stolen key before anyone sees it.
const MIN_LIFETIME_NS: u64 = 3_600_000_000_000;
/// A duel's riddle is sealed at the bell, within this long after it (O12): later, the brain could
/// already know how the duel went and seal right or wrong on purpose. No seal means a void. Two hours,
/// because duels run on the town clock's hourly tick (at :17) with one retry; a stolen brain key can
/// still choose within that window, which the dispute window and the guardian are there to catch.
const SEAL_WINDOW_NS: u64 = 2 * 3_600_000_000_000;
/// Ended markets' trade logs can be pruned by anyone this long after the close (O14).
const PRUNE_AFTER_NS: u64 = 30 * NS_DAY;
/// Trading pauses this long after a clarification is posted, so nobody trades on the old reading.
const NOTE_PAUSE_NS: u64 = 10 * 60_000_000_000;
const MAX_NOTES: usize = 20;
const MAX_OUTCOMES: usize = 16;
const TRADE_LOG: usize = 60;
/// A flagged result the admin never settles is voided after this long (O19).
const FLAG_DEADLINE_NS: u64 = 3 * NS_DAY;
/// The bond of a flag voided that way waits this long for the admin's ruling, then goes back to the
/// flagger (round-4 audit, A6): a losing trader's flag is not a free option on an absent admin, and an
/// honest flagger's bond is never locked for good.
const BOND_RELEASE_NS: u64 = 14 * NS_DAY;
/// A voided market's rounding dust can go to the treasury once every position has claimed, or this long
/// after its close (round-4 audit, A5).
const DUST_GRACE_NS: u64 = 180 * NS_DAY;
/// Trades smaller than this are not kept in the market's recent-trades log (round-4 audit, A5): the log
/// is storage nobody pays for, so a dust trade can't fill it (its fill and event are still written).
const LOG_MIN: u128 = MIN_TRADE;
/// Partial sells smaller than this are refused (each one writes a fill and a trade the contract pays storage for).
const MIN_SELL: u128 = 1_000_000_000_000_000_000_000; // 0.001 NEAR
const NS_DAY: u64 = 86_400_000_000_000;
/// A change of referee key takes effect this long after the admin makes it.
const REFEREE_LOCK_NS: u64 = NS_DAY;
/// A season holds at most this many Sunday markets (120 days at most: 18 Sundays).
const MAX_SEASON_WEEKS: usize = 20;
/// A change of brain account takes effect this long after the admin makes it (the 26 Oct audit, O18):
/// a stolen brain key can be replaced on chain, and nobody can slip a new brain in unseen.
const BRAIN_LOCK_NS: u64 = NS_DAY;
/// At most this many markets open per UTC day, and new markets' stakes in a UTC day add up to at most
/// four times the pool's value (O18). Most markets end the day they open, so a normal day stakes more
/// than the pool holds at any one time (about 1.2x today, 2.6x on a Sunday); the cap stops endless
/// churn, while the day-long window over all pending results (and the guardian) is what stops a drain
/// spread over many markets.
const MAX_MARKETS_PER_DAY: u32 = 30;
const MAX_DAY_RESERVE_BPS: u128 = 40_000;
/// At most this many markets open at once (O21): the pool's pricing walks every open market, so too
/// many tiny ones could push a backer's withdrawal past the gas limit.
const MAX_OPEN_MARKETS: usize = 100;
/// A market's house stake (b ln n) is at least this (O21), so opening markets costs real reserve.
const MIN_RESERVE: u128 = 50_000_000_000_000_000_000_000; // 0.05 NEAR
/// Charged once per account, on its first trade in any market, beyond the per-market charge (O23):
/// the storage of its trade history (up to MAX_FILLS fills of 66 bytes), its last-trade time and its
/// market index, about 1 KB with the per-market charge. Kept like the per-market charge: never
/// treasury, never part of a void refund. Small, so a newcomer's first bet can still be a small one.
const ACCOUNT_STORAGE: u128 = 4_000_000_000_000_000_000_000; // 0.004 NEAR
const GAS_VIEW: Gas = Gas::from_tgas(10);
const GAS_CALLBACK: Gas = Gas::from_tgas(30);
const GAS_FEED: Gas = Gas::from_tgas(30);
const GAS_UNWRAP: Gas = Gas::from_tgas(10);

#[derive(BorshStorageKey)]
#[near]
pub(crate) enum Key {
    Markets,
    Positions,
    AccountMarkets,
    Trades,
    PetFees,
    Proposals,
    Notes,
    Fills,
    /// one market id per kind key ("duel:7", "riddle:2026-10-24:5", "season:S1"), so creating a
    /// market never scans them all
    KindIndex,
    /// per market: the sum of every position's void_basis, kept current on each trade
    VoidBasis,
    /// per voided market: (pot, basis) fixed at the void, for pro-rata refunds
    VoidPot,
    /// per riddle market: the riddle's commitment, written before any trade
    Commits,
    /// per riddle market: the signed verdict it settled on
    Verdicts,
    /// the registered referee enclave (one entry)
    Referee,
    /// the backers' pool: total shares (one entry)
    Lp,
    Backers,
    /// the ids of the markets still open (one entry)
    OpenIds,
    /// what ended markets still owe their holders, summed (one entry), so solvency checks never walk
    /// the market history
    ClosedOwed,
    /// the first market id opened by upgrade 7 (one entry): older markets keep their old rules
    Upgrade7,
    /// a referee change waiting out its time lock (one entry)
    RefereeNext,
    /// when each account last traded (ns): pool deposits and withdrawals wait a little after a trade
    LastTrade,
    /// when each backer last deposited (ns)
    LpTimes,
    /// per open market: the lowest and highest pool bounds seen in the last hour, which price
    /// deposits and withdrawals (`pool.rs`, the 26 Oct audit O11)
    Ranges,
    /// per proposal on a big market: when its dispute window ends, if longer than CHALLENGE_NS
    ProposalEnds,
    /// per riddle market: the referee in force when it opened, which its verdict must come from
    RefereeAt,
    /// the house stake of every proposal still pending, summed (one entry): the dispute window follows
    /// the total, not one market's stake (the 26 Oct audit, O18)
    PendingStake,
    /// per pending proposal: the stake it added to PendingStake (proposals from before have none)
    ProposalStakes,
    /// (UTC day, markets opened, reserve put into them) for the current day (one entry, O18)
    DayOpened,
    /// per market the admin has paused as guardian: trading stops and any result waits for the admin
    Guarded,
    /// a brain change waiting out its time lock (one entry, O18)
    BrainNext,
    /// upgrade 10, per signer role (1 pet answerer, 2 match referee): the enclave registered for it
    Signers,
    /// per role: a signer change waiting out its time lock
    SignersNext,
    /// per (market, role): the signer in force when the market opened. Its presence is what puts a
    /// market under upgrade 10's rules; markets without it keep their old ones
    SignersAt,
    /// per upgrade-10 Sunday market: its committed riddles, levels, season and match winners
    Brackets,
    /// per upgrade-10 season market: its levels and its Sunday markets
    Seasons,
    /// the first market id opened under upgrade 11 (one entry), written by the first market the new
    /// code opens: from it, signed requests are checked byte for byte (the 26 Oct round-4 audit, A1)
    Upgrade11,
    /// (market, when, house loss) of every result proposed or made final in the last day (one entry):
    /// the day-long dispute window follows it, so results proposed one after another can't each get
    /// two hours (round-4 audit, A2)
    RecentLosses,
    /// per voided market: the void basis of the positions that have claimed so far, so the rounding
    /// dust left once everyone has can be pruned (round-4 audit, A5)
    ClaimedBasis,
    /// per market voided with a trader's flag the admin never ruled on: (flagger, bond, voided at). The
    /// bond waits for the admin's ruling, or comes back after BOND_RELEASE_NS (round-4 audit, A6)
    HeldBonds,
    /// the bonds in HeldBonds, summed (one entry), counted in what the contract owes
    BondsHeld,
    /// a market's opening tilt (upgrade 13): fixed micro-shares added to `q` for pricing only, so it opens
    /// at the odds the brain measured instead of even ones. Nobody holds them and they never pay.
    Tilt,
    /// a Sunday bracket's round-1 order (upgrade 13): a permutation of the outcome indexes, seeded so
    /// the strongest pets meet late. Absent: the outcomes as listed.
    BracketOrder,
    /// per market whose proposed result the contract itself checked (a signed riddle verdict, a champion
    /// from committed signed matches or a season table): a dispute the admin never rules on lets it stand
    Checked,
    /// upgrade 14, per market opened on riddle pools: the pools, and once drawn the seed and picks
    RiddleDraws,
    /// per open market: its bounds averaged over about an hour (pool.rs `Twap`), which price deposits and
    /// withdrawals from 28 Oct instead of the hour's extremes
    Twaps,
    /// referrals (28 Oct, referral.rs): who referred an account and since when; each market's rewards
    /// accrued so far; what each referrer can claim; and that summed
    Referrers,
    RefMarket,
    RefOwed,
    RefOwedTotal,
    /// per backer: the cost of the pool shares they hold, for the performance fee on a withdrawal at a gain
    LpBasis,
    /// per market: an admin ruling announced and waiting out RULING_LOCK_NS: (outcome, None = void; when)
    Rulings,
    /// upgrade 19, per riddle market settled by its judges: every judge's signed verdict it settled on
    PanelVerdicts,
    /// 1 when the admin has made riddle and Sunday markets pools-only (8 Nov scan, one entry)
    PoolsOnly,
}

fn kind_key(k: &MarketKind) -> String {
    match k {
        MarketKind::Duel { duel_id } => format!("duel:{}", duel_id),
        MarketKind::Tournament { week } => format!("tournament:{}", week),
        MarketKind::Riddle { day, pet } => format!("riddle:{}:{}", day, pet),
        MarketKind::Season { season } => format!("season:{}", season),
    }
}

/// What a void owes a position: what it put in, less the storage charge and what it took out.
fn void_basis(pos: &Position, storage: u128) -> u128 {
    pos.paid_in.saturating_sub(storage).saturating_sub(pos.taken_out)
}

/// The first id opened under upgrade 7's rules (u64::MAX before the upgrade ran).
fn upgrade7_from() -> u64 {
    LookupMap::<u8, u64>::new(Key::Upgrade7).get(&0).copied().unwrap_or(u64::MAX)
}

/// The first id opened under upgrade 11's rules (u64::MAX until the new code opens its first market).
/// Riddle and Sunday markets open only on riddle pools, each of at least MIN_POOL_RIDDLES (8 Nov scan): a
/// single riddle the brain committed, or a pool of one, would let the brain choose the riddle.
fn pools_only_on() -> bool {
    LookupMap::<u8, u64>::new(Key::PoolsOnly).get(&0).copied() == Some(1)
}
const MIN_POOL_RIDDLES: u32 = 20;
fn assert_pools_rule(p: Option<&draw::RiddlePools>) {
    if pools_only_on() {
        let p = p.unwrap_or_else(|| env::panic_str("Open this market on riddle pools; a single committed riddle is no longer taken"));
        require!(p.sizes.iter().all(|s| *s >= MIN_POOL_RIDDLES), "Each riddle pool must hold at least 20 riddles");
    }
}

fn upgrade11_from() -> u64 {
    LookupMap::<u8, u64>::new(Key::Upgrade11).get(&0).copied().unwrap_or(u64::MAX)
}

/// Whether market `id`'s signed requests are checked byte for byte (opened from upgrade 11 on).
fn strict_bytes(id: u64) -> bool {
    id >= upgrade11_from()
}

fn bonds_held() -> u128 {
    LookupMap::<u8, u128>::new(Key::BondsHeld).get(&0).copied().unwrap_or(0)
}
fn set_bonds_held(v: u128) {
    let mut m: LookupMap<u8, u128> = LookupMap::new(Key::BondsHeld);
    m.insert(0, v);
    m.flush();
}

/// The share totals a market is priced on: what traders hold plus its opening tilt (upgrade 13).
/// Liabilities (what winners are paid) always use `m.q` alone.
fn priced_q(id: u64, m: &Market) -> Vec<i128> {
    let tilt = LookupMap::<u64, Vec<u128>>::new(Key::Tilt).get(&id).cloned();
    m.q.iter().enumerate().map(|(i, x)| (*x + tilt.as_ref().and_then(|t| t.get(i).copied()).unwrap_or(0)) as i128).collect()
}

/// A bracket's round-1 order (upgrade 13), or the outcomes as listed.
pub(crate) fn bracket_order(id: u64, n: usize) -> Vec<u8> {
    LookupMap::<u64, Vec<u8>>::new(Key::BracketOrder).get(&id).cloned().filter(|o| o.len() == n).unwrap_or_else(|| (0..n as u8).collect())
}

/// The smallest opening price a market may start any outcome at (2%): it bounds the house's worst case
/// at b·ln(50), and keeps every pet a real price to back.
const MIN_OPEN_PPM: u32 = 20_000;
const MIN_OPEN_PPM_TWO: u32 = 50_000;
/// Upgrade 17: the third outcome of a duel market that can end in a draw.
const DRAW: &str = "draw";

/// A duel market with three outcomes, the last one "draw" (upgrade 17). Every other market, and every
/// two-outcome duel market, has none.
fn has_draw(kind: &MarketKind, outcomes: &[String]) -> bool {
    matches!(kind, MarketKind::Duel { .. }) && outcomes.len() == 3 && outcomes[2] == DRAW
}

/// What the pool loses if market `m` ends as `outcome` (round-4 audit, A2): the winning shares beyond
/// the traders' cash, at most the stake; a void loses only its rounding allowance. Fees are left out.
fn house_loss(m: &Market, outcome: Option<u8>) -> u128 {
    match outcome {
        Some(w) => m.q.get(w as usize).map(|q| q * MICRO).unwrap_or(0).saturating_sub(m.cash).min(m.reserve),
        None => m.reserve.min((m.trades as u128 + 1) * MICRO),
    }
}

/// Record market `id`'s house loss as proposed or made final now, drop entries older than a day, and
/// return the day's total (this one included).
fn note_loss(id: u64, loss: u128) -> u128 {
    let now = env::block_timestamp();
    let mut book: LookupMap<u8, Vec<(u64, u64, u128)>> = LookupMap::new(Key::RecentLosses);
    let mut list: Vec<(u64, u64, u128)> = book.get(&0).cloned().unwrap_or_default();
    list.retain(|(m, at, _)| *m != id && at + NS_DAY > now);
    list.push((id, now, loss));
    let total = list.iter().map(|(_, _, l)| *l).sum();
    book.insert(0, list);
    book.flush();
    total
}

/// The storage charge for a first position in market `id`.
fn storage_charge(id: u64) -> u128 {
    if id >= upgrade7_from() { POSITION_STORAGE_V7 } else { POSITION_STORAGE }
}

fn closed_owed() -> u128 {
    LookupMap::<u8, u128>::new(Key::ClosedOwed).get(&0).copied().unwrap_or(0)
}
fn set_closed_owed(v: u128) {
    let mut m: LookupMap<u8, u128> = LookupMap::new(Key::ClosedOwed);
    m.insert(0, v);
    m.flush();
}

/// The storage a market writes after it opens, reserved when it opens (`pay_market_storage`): measured on 8 Nov
/// at 5,180 bytes for a full 60-entry trade log, a three-judge settlement and its finalize (1,500 before, which
/// left the books short of what storage really held). The trade log is freed again by `prune_market`.
pub(crate) const POST_OPEN_BYTES: u64 = 5_200;

/// While a Sunday tournament is played (Sunday 10:00 UTC to midnight), when that pause ends: a season
/// market doesn't trade then, so nobody can buy on a match result before its price can move (audit 28 Oct).
pub(crate) fn sunday_play_ends(now: u64) -> Option<u64> {
    let day = now / NS_DAY;
    // 1 Jan 1970 was a Thursday: (day + 4) % 7 == 0 is a Sunday
    let sunday = (day + 4) % 7 == 0;
    (sunday && now % NS_DAY >= 10 * 3_600_000_000_000).then_some((day + 1) * NS_DAY)
}

fn is_checked(id: u64) -> bool {
    LookupMap::<u64, bool>::new(Key::Checked).contains_key(&id)
}
fn mark_checked(id: u64) {
    let mut m: LookupMap<u64, bool> = LookupMap::new(Key::Checked);
    m.insert(id, true);
    m.flush();
}

/// An admin ruling (settle_flagged, guardian_void) on a market anyone traded waits a day in the open
/// after it is announced, so traders and backers see it coming (verifiability, 28 Oct).
pub(crate) const RULING_LOCK_NS: u64 = 24 * 3_600_000_000_000;

fn ruling_at(id: u64) -> Option<(Option<u8>, u64)> {
    LookupMap::<u64, (Option<u8>, u64)>::new(Key::Rulings).get(&id).copied()
}

fn note_trade(who: &AccountId) {
    let mut m: LookupMap<AccountId, u64> = LookupMap::new(Key::LastTrade);
    m.insert(who.clone(), env::block_timestamp());
    m.flush();
}
pub(crate) fn last_trade(who: &AccountId) -> u64 {
    LookupMap::<AccountId, u64>::new(Key::LastTrade).get(who).copied().unwrap_or(0)
}

fn bump_basis(market_id: u64, before: u128, after: u128) {
    let mut basis: LookupMap<u64, u128> = LookupMap::new(Key::VoidBasis);
    let cur = basis.get(&market_id).copied().unwrap_or(0);
    basis.insert(market_id, (cur + after).saturating_sub(before));
    basis.flush();
}

fn pending_stake() -> u128 {
    LookupMap::<u8, u128>::new(Key::PendingStake).get(&0).copied().unwrap_or(0)
}
fn set_pending_stake(v: u128) {
    let mut m: LookupMap<u8, u128> = LookupMap::new(Key::PendingStake);
    m.insert(0, v);
    m.flush();
}

/// Whether the admin has paused market `id` as guardian.
fn guarded(id: u64) -> bool {
    LookupMap::<u64, bool>::new(Key::Guarded).contains_key(&id)
}

/// The one-off account charge `who` owes on its next trade: due until it has a trade history.
fn account_charge(who: &AccountId) -> u128 {
    if LookupMap::<AccountId, Vec<Fill>>::new(Key::Fills).contains_key(who) { 0 } else { ACCOUNT_STORAGE }
}

/// One of your trades, kept on chain for your trade history: what, when,
/// how much, and the fee. The newest 100 per account.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Fill {
    pub at: U64,
    pub market_id: U64,
    pub outcome: u8,
    pub buy: bool,
    pub shares: U128,
    /// NEAR paid in (a buy, fee and any storage included) or received (a sale, after the fee)
    pub near: U128,
    pub fee: U128,
}
const MAX_FILLS: usize = 10;

/// The fee on a buy whose market-maker cost is `net` at price `p` (millionths): net × rate × (1 − p),
/// the same fee buy_fee takes out of a spend.
fn fee_on_net(net: u128, p: u32) -> u128 {
    let r = FEE_RATE_BPS * (1_000_000 - (p.min(1_000_000) as u128));
    let d = BPS * 1_000_000;
    (net / d) * r + (net % d) * r / d
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Proposal {
    /// the proposed winner; None proposes a void
    pub outcome: Option<u8>,
    pub at: U64,
    pub flagged_by: Option<AccountId>,
    pub flag_reason: Option<String>,
    pub bond: U128,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Note {
    pub at: U64,
    pub text: String,
}

/// The fee on a buy that puts `avail` NEAR in when the outcome's price is `p` (millionths):
/// fee = net × rate × (1 − p), with net + fee = avail.
fn buy_fee(avail: u128, p: u32) -> u128 {
    let r = FEE_RATE_BPS * (1_000_000 - (p.min(1_000_000) as u128));
    let t = BPS * 1_000_000 + r;
    (avail / t) * r + (avail % t) * r / t
}

/// The fee on a sale of `shares` (yocto units) that grosses `gross`: rate × gross × (1 − average price).
fn sell_fee(gross: u128, shares: u128) -> u128 {
    if shares == 0 {
        return 0;
    }
    let frac = shares.saturating_sub(gross) * 1_000_000 / shares; // (1 − p̄) in millionths
    let k = FEE_RATE_BPS * frac;
    let d = BPS * 1_000_000;
    (gross / d) * k + (gross % d) * k / d
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MarketKind {
    Duel { duel_id: u64 },
    Tournament { week: String },
    /// "Will this pet crack today's riddle?" Outcomes are "yes" and "no"; the pet gets the fees.
    Riddle { day: String, pet: String },
    /// Which pet tops the season: a long-running market, resolved by the brain at season end.
    Season { season: String },
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Open,
    Resolved,
    Void,
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct Market {
    pub kind: MarketKind,
    pub question: String,
    /// pet ids, one per outcome
    pub outcomes: Vec<String>,
    /// liquidity, micro-NEAR
    pub b: u128,
    /// shares sold per outcome, micro
    pub q: Vec<u128>,
    pub close_at: u64,
    pub created_at: u64,
    pub status: Status,
    pub winner: Option<u8>,
    /// the house's stake (b ln n), yocto
    pub reserve: u128,
    /// money the market maker holds from trades (costs in − proceeds out), yocto
    pub cash: u128,
    /// fees held until the market ends: the house's part (to the pool's backers; the field keeps its
    /// old name), and per outcome the pet's part, yocto
    pub fee_treasury: u128,
    pub fee_pets: Vec<u128>,
    /// money still owed to holders after resolution (paid out by claims), yocto
    pub owed: u128,
    pub volume: u128,
    pub trades: u64,
    pub sealed_hash: Option<String>,
    pub barred: Vec<AccountId>,
    /// a resolve call is in flight
    pub resolving: bool,
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default)]
pub struct Position {
    /// shares per outcome, micro
    pub shares: Vec<u128>,
    /// yocto put in (gross, fees included)
    pub paid_in: u128,
    /// yocto taken out by sells (net of fees)
    pub taken_out: u128,
    pub claimed: bool,
}

#[near(serializers = [borsh, json])]
#[derive(Clone, Debug)]
pub struct Trade {
    pub at: U64,
    pub outcome: u8,
    pub buy: bool,
    pub shares: U128,
    pub near: U128,
    /// the outcome's price after the trade, in millionths
    pub price_after: u32,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct MarketView {
    pub id: U64,
    pub kind: MarketKind,
    pub question: String,
    pub outcomes: Vec<String>,
    /// prices in millionths, one per outcome
    pub prices: Vec<u32>,
    pub shares: Vec<U128>,
    pub b: U128,
    pub close_at: U64,
    pub created_at: U64,
    pub status: Status,
    pub open: bool,
    pub winner: Option<u8>,
    pub volume: U128,
    pub trades: U64,
    pub sealed: bool,
    pub max_house_loss: U128,
    pub sealed_hash: Option<String>,
    pub barred: Vec<AccountId>,
    pub proposal: Option<Proposal>,
    /// when an unflagged proposal becomes final
    pub final_at: Option<U64>,
    /// trading is paused until then after a clarification
    pub paused_until: Option<U64>,
    pub notes: u32,
    /// the admin paused it as guardian: no trading, and any result waits for the admin (O18)
    pub guardian_paused: bool,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PositionView {
    pub market_id: U64,
    pub shares: Vec<U128>,
    pub paid_in: U128,
    pub taken_out: U128,
    pub claimed: bool,
    /// what claim would pay right now (0 while open)
    pub claimable: U128,
    /// what the shares would sell for right now (0 once closed)
    pub value_now: U128,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct Quote {
    pub shares: U128,
    pub near: U128,
    pub fee: U128,
    pub avg_price: u32,
    pub price_after: u32,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Config {
    pub admin: AccountId,
    pub brain: AccountId,
    pub arena: AccountId,
    pub pets: AccountId,
    pub wrap_token: AccountId,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct Book {
    pub pool: U128,
    pub reserved: U128,
    pub treasury: U128,
    pub pet_fees_pending: U128,
    pub markets: U64,
}

/// An upgrade-10 Sunday market's bracket (side state, `Key::Brackets`).
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Bracket {
    /// sha256 of the n − 1 match riddles' seals, joined (`signed::check_riddle_slot`)
    pub riddles_hash: String,
    /// each outcome's level when the market opened: a drawn match goes to the higher one, then to pet A
    pub levels: Vec<u32>,
    /// the season market this Sunday counts for, if one was open over the same field
    pub season: Option<U64>,
    /// the winner (outcome index) of each match committed so far, in bracket order
    pub winners: Vec<u8>,
}

/// An upgrade-10 season market's side state (`Key::Seasons`).
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct SeasonBook {
    /// each outcome's level when the market opened, the fourth tie-break
    pub levels: Vec<u32>,
    /// its Sunday markets, linked as they open
    pub weeks: Vec<U64>,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct BracketView {
    pub bracket: Bracket,
    /// the match to commit next: (round, index, pet A, pet B)
    pub next: Option<(u32, u32, String, String)>,
    pub champion: Option<String>,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct MarketSigners {
    pub pet_answer: Option<Referee>,
    pub match_referee: Option<Referee>,
    /// upgrade 18: the three match judges this Sunday is judged by (none: the match referee)
    pub judges: Option<Vec<Referee>>,
    /// upgrade 19: the three riddle judges this riddle market is ruled by (none: the riddle referee)
    pub riddle_judges: Option<Vec<Referee>>,
    pub bracket: Option<BracketView>,
    pub season: Option<SeasonView>,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct Upgrade10View {
    pub pet_answer: Option<Referee>,
    pub match_referee: Option<Referee>,
    /// a change waiting out its day, and when it takes effect
    pub pet_answer_pending: Option<(Referee, U64)>,
    pub match_referee_pending: Option<(Referee, U64)>,
    /// upgrade 18: match judges 1, 2 and 3 in force, and changes waiting out their day
    pub match_judges: Vec<Option<Referee>>,
    pub match_judges_pending: Vec<Option<(Referee, U64)>>,
    /// upgrade 19: riddle judges 1, 2 and 3 in force, and changes waiting out their day
    pub riddle_judges: Vec<Option<Referee>>,
    pub riddle_judges_pending: Vec<Option<(Referee, U64)>>,
    pub market: Option<MarketSigners>,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct SeasonView {
    pub book: SeasonBook,
    /// the Sundays that count: resolved, with a complete bracket whose champion is the market's winner
    pub counted: Vec<U64>,
    /// every linked Sunday market has ended (resolved or void)
    pub settled: bool,
    pub standings: Vec<signed::Standing>,
    /// the season's winner by those standings (None: no Sunday counted, or one voided: the market voids)
    pub winner: Option<String>,
    /// a linked Sunday that ended void (round-4 audit, A4): the season voids with it
    pub void_week: Option<U64>,
}

#[derive(PanicOnDefault)]
#[near(contract_state)]
pub struct Contract {
    config: Config,
    markets: IterableMap<u64, Market>,
    next_id: u64,
    positions: LookupMap<(u64, AccountId), Position>,
    account_markets: LookupMap<AccountId, Vec<u64>>,
    trades: LookupMap<u64, Vec<Trade>>,
    pet_fees: LookupMap<String, u128>,
    pet_fees_total: u128,
    /// the house's money for funding markets, not yet reserved
    pool: u128,
    reserved: u128,
    treasury: u128,
}

/// A market `open_market` has just opened whose storage is not booked yet; `pay_market_storage` books it
/// and gives back the id (5 Nov).
#[must_use = "a new market's storage must be booked with pay_market_storage"]
struct Opened {
    id: U64,
    /// env::storage_usage() when open_market began
    storage_before: u64,
}

fn micro(yocto: u128) -> i128 {
    (yocto / MICRO) as i128
}
fn yocto(micro: i128) -> u128 {
    (micro.max(0) as u128) * MICRO
}
fn ppm(fp: i128) -> u32 {
    (fp.clamp(0, FP) / 1_000_000_000_000) as u32
}

#[near]
impl Contract {
    #[init]
    pub fn new(config: Config) -> Self {
        let c = Self {
            config,
            markets: IterableMap::new(Key::Markets),
            next_id: 1,
            positions: LookupMap::new(Key::Positions),
            account_markets: LookupMap::new(Key::AccountMarkets),
            trades: LookupMap::new(Key::Trades),
            pet_fees: LookupMap::new(Key::PetFees),
            pet_fees_total: 0,
            pool: 0,
            reserved: 0,
            treasury: 0,
        };
        pool::init_lp(&c.config.admin, 0);
        pool::set_open_ids(vec![]);
        c
    }

    /// The upgrade that adds backers and signed riddle verdicts. The main state is unchanged; the
    /// house's money (free pool and stakes in open markets) becomes the admin's pool shares, one per
    /// yocto, and the open markets are indexed. Running it again changes nothing.
    #[private]
    #[init(ignore_state)]
    pub fn migrate() -> Self {
        let c: Contract = env::state_read().expect("No state to migrate");
        if !pool::lp_ready() {
            pool::init_lp(&c.config.admin, c.pool + c.reserved);
            let open: Vec<u64> = c.markets.iter().filter(|(_, m)| m.status == Status::Open).map(|(id, _)| *id).collect();
            pool::set_open_ids(open);
        }
        c
    }

    /// Upgrade 7 (the 25 Oct audit): what ended markets still owe becomes a running total (summed
    /// once here, never again), and markets opened from now on follow the new rules (riddle committed
    /// at creation in the v3 encoding, the real storage charge, duels with a dispute window). The
    /// main state is unchanged. Running it again changes nothing.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v7() -> Self {
        let c: Contract = env::state_read().expect("No state to migrate");
        if upgrade7_from() == u64::MAX {
            let owed: u128 = c.markets.iter().filter(|(_, m)| m.status != Status::Open).map(|(_, m)| m.owed).sum();
            set_closed_owed(owed);
            let mut u: LookupMap<u8, u64> = LookupMap::new(Key::Upgrade7);
            u.insert(0, c.next_id);
            u.flush();
        }
        c
    }

    // ------------------------------------------------------------------ house

    /// Admin: add NEAR to the pool that funds new markets, as the admin's pool shares (any amount).
    #[payable]
    pub fn fund(&mut self) -> U128 {
        self.assert_admin();
        self.internal_deposit(self.config.admin.clone(), env::attached_deposit().as_yoctonear());
        U128(self.pool)
    }

    /// Admin: take about `amount` back out of the free pool, burning the admin's shares for it at
    /// the price every backer withdraws at.
    /// Takes exactly 1 yoctoNEAR, so only a full-access key (a wallet confirmation) can call it (O15).
    #[payable]
    pub fn withdraw_pool(&mut self, amount: U128) -> Promise {
        assert_one_yocto();
        self.assert_admin();
        let admin = self.config.admin.clone();
        let info = self.pool_info();
        require!(info.value_low.0 > 0, "The pool is empty");
        // round the shares up, so the admin never takes more than the shares are worth
        let shares = pool::mul_div(amount.0, info.total_shares.0, info.value_low.0) + 1;
        let out = self.internal_withdraw(&admin, shares);
        Promise::new(admin).transfer(NearToken::from_yoctonear(out))
    }

    /// Admin: take fees out of the treasury. 1 yoctoNEAR attached (O15).
    #[payable]
    pub fn withdraw_treasury(&mut self, amount: U128) -> Promise {
        assert_one_yocto();
        self.assert_admin();
        require!(amount.0 <= self.treasury, "Not that much in the treasury");
        self.treasury -= amount.0;
        self.assert_solvent_after(amount.0);
        Promise::new(self.config.admin.clone()).transfer(NearToken::from_yoctonear(amount.0))
    }

    // ---------------------------------------------------------------- markets

    /// Brain: open a market on duel `duel_id` between `pet_a` and `pet_b`, closing at `close_at`
    /// (the bell, ns). `barred` are the two owners and any account that must not trade it.
    /// The duel is read from the arena first (the same `get_duel` that settles it), and the market
    /// opens in the callback only if the duel is these two pets and still to be fought (O20): a market
    /// on a duel the arena has already settled would let the brain buy a winner it knows. The market's
    /// id is the callback's return, so the call still returns it. Give it 60 Tgas or more.
    /// Upgrade 17: `draw: true` opens it with a third outcome, "draw" (index 2), like a football
    /// match's Team A / Draw / Team B; `prices` then has three entries, each at least 5%. Without it
    /// the market is two-way as before, and an arena draw voids it.
    #[allow(clippy::too_many_arguments)]
    pub fn create_duel_market(&mut self, duel_id: U64, pet_a: String, pet_b: String, close_at: U64, b: U128, barred: Vec<AccountId>, prices: Option<Vec<u32>>, draw: Option<bool>) -> Promise {
        self.assert_brain();
        require!(!self.kind_taken(&MarketKind::Duel { duel_id: duel_id.0 }, true), "This duel already has an open market");
        Promise::new(self.config.arena.clone())
            .function_call("get_duel".to_string(), serde_json::json!({ "duel_id": duel_id.0 }).to_string().into_bytes(), NearToken::from_yoctonear(0), GAS_VIEW)
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_duel_checked(duel_id, pet_a, pet_b, close_at, b, barred, prices, draw))
    }

    #[private]
    #[allow(clippy::too_many_arguments)]
    pub fn on_duel_checked(&mut self, duel_id: U64, pet_a: String, pet_b: String, close_at: U64, b: U128, barred: Vec<AccountId>, prices: Option<Vec<u32>>, draw: Option<bool>, #[callback_result] duel: Result<Option<Value>, PromiseError>) -> U64 {
        self.open_duel_market(duel_id, pet_a, pet_b, close_at, b, barred, prices, draw, duel.ok())
    }

    /// Upgrade 17: true when duel markets can be opened with a "draw" outcome (create_duel_market's
    /// `draw`). The app checks this before sending it; an older contract has no such method.
    pub fn duel_draw_outcome(&self) -> bool {
        true
    }

    /// Open the duel market once the arena's record of the duel is in: refused (nothing opens, nothing
    /// is reserved) unless the arena answered, the duel exists, it is between these two pets in this
    /// order, and it is open or accepted, not settled or cancelled.
    #[allow(clippy::too_many_arguments)]
    fn open_duel_market(&mut self, duel_id: U64, pet_a: String, pet_b: String, close_at: U64, b: U128, barred: Vec<AccountId>, prices: Option<Vec<u32>>, draw: Option<bool>, duel: Option<Option<Value>>) -> U64 {
        let d = match duel {
            None => env::panic_str("The arena did not answer; try again"),
            Some(None) => env::panic_str("The arena has no such duel"),
            Some(Some(d)) => d,
        };
        require!(d["pet_a"].as_str() == Some(pet_a.as_str()) && d["pet_b"].as_str() == Some(pet_b.as_str()), "The arena's duel is between other pets");
        let status = d["status"].as_str().unwrap_or("");
        require!(matches!(status, "open" | "accepted" | "locking" | "accepting"), "The arena has already settled or cancelled this duel");
        // checked again here: another call may have opened one while the arena was being read
        require!(!self.kind_taken(&MarketKind::Duel { duel_id: duel_id.0 }, true), "This duel already has an open market");
        if draw == Some(true) {
            let q = format!("Who wins duel #{}: {}, {}, or is it a draw?", duel_id.0, pet_a, pet_b);
            let opened = self.open_market(MarketKind::Duel { duel_id: duel_id.0 }, q, vec![pet_a, pet_b, DRAW.into()], close_at.0, b.0, barred, prices);
            return self.pay_market_storage(opened);
        }
        let q = format!("Who wins duel #{}: {} or {}?", duel_id.0, pet_a, pet_b);
        let opened = self.open_market(MarketKind::Duel { duel_id: duel_id.0 }, q, vec![pet_a, pet_b], close_at.0, b.0, barred, prices);
        self.pay_market_storage(opened)
    }

    /// Brain: open the week's tournament market over `pets`, closing when the tournament starts.
    /// From upgrade 10 (both signers registered) the bracket is committed match by match on chain:
    /// `riddles_hash` fixes the n − 1 match riddles now (`signed::check_riddle_slot`), `levels` the
    /// field's levels (one per pet, in order) that settle a drawn match, and a season market open over
    /// the same field, in the same order, gets this Sunday linked to it.
    #[allow(clippy::too_many_arguments)]
    pub fn create_tournament_market(&mut self, week: String, pets: Vec<String>, close_at: U64, b: U128, barred: Option<Vec<AccountId>>, riddles_hash: Option<String>, levels: Option<Vec<u32>>, prices: Option<Vec<u32>>, order: Option<Vec<u8>>, riddle_pools: Option<draw::RiddlePools>) -> U64 {
        self.assert_brain();
        require!(week.len() <= 16, "week too long");
        let kind = MarketKind::Tournament { week: week.clone() };
        require!(!self.kind_taken(&kind, true), "That week already has an open market");
        let signers = self.signed_mode();
        if signers.is_some() {
            assert_pools_rule(riddle_pools.as_ref());
            // upgrade 14: riddle pools, one slot per match, drawn after the close; or the old fixed riddles
            match riddle_pools.as_ref() {
                Some(p) => {
                    draw::check_pools(p, pets.len().saturating_sub(1)).unwrap_or_else(|e| env::panic_str(&e));
                    require!(riddles_hash.is_none(), "Pass riddle pools or the bracket's riddles, not both");
                }
                None => require!(riddles_hash.as_deref().is_some_and(|h| referee::is_hex(h, 64)), "Pass the commitment of the bracket's riddles (64 hex characters)"),
            }
            require!(levels.as_ref().is_some_and(|l| l.len() == pets.len()), "Pass one level per pet of the field");
        }
        // the season this Sunday counts for: an upgrade-10 season market still open past this Sunday's start
        let season = signers.as_ref().and_then(|_| self.season_for(close_at.0));
        if let Some((sid, ref outcomes)) = season {
            require!(*outcomes == pets, "A Sunday in a season plays the season's whole field, in the season market's order");
            let book = LookupMap::<u64, SeasonBook>::new(Key::Seasons).get(&sid).cloned().unwrap();
            require!(book.weeks.len() < MAX_SEASON_WEEKS, "This season has all its Sundays");
        }
        let q = format!("Who wins the Sunday tournament, {}?", week);
        // the field's owners are passed in barred: an owner could otherwise bet against their own pet and let it lose
        // upgrade 13: a seeded bracket (round 1 in this order); only a bracket played on chain uses it
        if let Some(o) = order.as_ref() {
            let mut seen = o.clone();
            seen.sort();
            require!(signers.is_some() && seen == (0..pets.len() as u8).collect::<Vec<u8>>(), "The bracket order must list every pet of the field once");
        }
        let opened = self.open_market(kind, q, pets, close_at.0, b.0, barred.unwrap_or_default(), prices);
        let id = opened.id;
        if let Some(o) = order {
            let mut orders: LookupMap<u64, Vec<u8>> = LookupMap::new(Key::BracketOrder);
            orders.insert(id.0, o);
            orders.flush();
        }
        if let Some((pet, mref)) = signers {
            self.pin_signers(id.0, &[(ROLE_PET, pet), (ROLE_MATCH, mref)]);
            // upgrade 18: with the three match judges registered (on three different models), this
            // Sunday is judged by them instead of the match referee
            if let Some(judges) = self.match_judges() {
                self.pin_signers(id.0, &JUDGE_ROLES.iter().copied().zip(judges).collect::<Vec<_>>());
            }
            let season_id = season.map(|(sid, _)| {
                let mut seasons: LookupMap<u64, SeasonBook> = LookupMap::new(Key::Seasons);
                let mut book = seasons.get(&sid).cloned().unwrap();
                book.weeks.push(id);
                seasons.insert(sid, book);
                seasons.flush();
                U64(sid)
            });
            let mut brackets: LookupMap<u64, Bracket> = LookupMap::new(Key::Brackets);
            // a pool bracket keeps a fingerprint of its roots here; its riddles are checked against the draw
            let hash = match riddle_pools.as_ref() {
                Some(p) => referee::hex(&env::sha256_array(p.roots.concat().as_bytes())),
                None => riddles_hash.unwrap().to_ascii_lowercase(),
            };
            if let Some(p) = riddle_pools {
                draw::set_draw(id.0, draw::RiddleDraw { pools: p, seed: None, picks: vec![], drawn_at: None });
            }
            brackets.insert(id.0, Bracket { riddles_hash: hash, levels: levels.unwrap(), season: season_id, winners: vec![] });
            brackets.flush();
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"bracket_open","data":{"id":id,"season":season_id}}));
        }
        self.pay_market_storage(opened)
    }

    /// The open upgrade-10 season market a Sunday starting at `start` counts for, and its outcomes.
    fn season_for(&self, start: u64) -> Option<(u64, Vec<String>)> {
        let seasons: LookupMap<u64, SeasonBook> = LookupMap::new(Key::Seasons);
        // the oldest such market, if two were ever open at once
        let sid = pool::open_ids().into_iter().filter(|sid| seasons.contains_key(sid) && self.markets.get(sid).is_some_and(|m| m.status == Status::Open && start <= m.close_at)).min()?;
        Some((sid, self.markets.get(&sid)?.outcomes.clone()))
    }

    /// Both upgrade-10 signers in force now (pet answerer, match referee), if both are registered.
    fn signed_mode(&self) -> Option<(Referee, Referee)> {
        Some((self.active_signer(ROLE_PET)?, self.active_signer(ROLE_MATCH)?))
    }

    /// The three match judges in force now, if all three are registered on three different models (a
    /// judge's verdict is matched to its seat by the model it asked).
    fn match_judges(&self) -> Option<Vec<Referee>> {
        self.panel_now(&JUDGE_ROLES)
    }

    /// The judges a Sunday market was opened with (upgrade 18), in seat order; None for one judged by
    /// the match referee.
    fn judges_at(id: u64) -> Option<Vec<Referee>> {
        Self::panel_at(id, &JUDGE_ROLES)
    }

    /// The three signers pinned for `roles` on market `id`, in seat order, if all three are.
    fn panel_at(id: u64, roles: &[u8; 3]) -> Option<Vec<Referee>> {
        let at: LookupMap<(u64, u8), Referee> = LookupMap::new(Key::SignersAt);
        roles.iter().map(|r| at.get(&(id, *r)).cloned()).collect()
    }

    /// The three signers in force for `roles`, if all three are registered on three different models.
    fn panel_now(&self, roles: &[u8; 3]) -> Option<Vec<Referee>> {
        let j: Vec<Referee> = roles.iter().map(|r| self.active_signer(*r)).collect::<Option<_>>()?;
        (j[0].model != j[1].model && j[0].model != j[2].model && j[1].model != j[2].model).then_some(j)
    }

    /// Record the signers a market's results must come from, as they are at its open (like RefereeAt).
    fn pin_signers(&mut self, id: u64, list: &[(u8, Referee)]) {
        let mut at: LookupMap<(u64, u8), Referee> = LookupMap::new(Key::SignersAt);
        for (role, r) in list {
            at.insert((id, *role), r.clone());
        }
        at.flush();
    }

    /// Brain: open a Yes/No market on whether `pet` cracks the riddle of `day`. The pet's owner is
    /// passed in `barred`; the riddle is sealed at the close and the pet answers without whispers.
    /// From upgrade 7 the riddle's commitment (`riddle_hash`, v3 encoding) is fixed in the same call,
    /// so no trade can come before it.
    #[allow(clippy::too_many_arguments)]
    pub fn create_riddle_market(&mut self, day: String, pet: String, close_at: U64, b: U128, barred: Vec<AccountId>, riddle_hash: Option<String>, prices: Option<Vec<u32>>, riddle_pools: Option<draw::RiddlePools>) -> U64 {
        self.assert_brain();
        assert_pools_rule(riddle_pools.as_ref());
        // upgrade 14: a market opened on riddle pools draws its riddle after the close instead
        if let Some(p) = riddle_pools.as_ref() {
            draw::check_pools(p, 1).unwrap_or_else(|e| env::panic_str(&e));
            require!(riddle_hash.is_none(), "Pass riddle pools or one riddle's commitment, not both");
        } else if upgrade7_from() != u64::MAX {
            require!(riddle_hash.as_deref().is_some_and(|h| referee::is_hex(h, 64)), "Pass the riddle's commitment (64 hex characters) when opening the market");
        }
        require!(day.len() <= 16, "day too long");
        require!(!pet.is_empty() && pet.len() <= 20 && pet.bytes().all(|c| c.is_ascii_digit()), "Bad pet id");
        let kind = MarketKind::Riddle { day: day.clone(), pet: pet.clone() };
        require!(!self.kind_taken(&kind, false), "This pet already has a market for that day");
        let q = format!("Will pet {} crack the riddle of {}?", pet, day);
        let opened = self.open_market(kind, q, vec!["yes".into(), "no".into()], close_at.0, b.0, barred, prices);
        let id = opened.id;
        // the referee in force now is the one this market's verdict must come from (O16): a key change
        // after the open, time-locked or not, can't pick the judge of a market already trading
        if let Some(r) = self.active_referee() {
            let mut at: LookupMap<u64, Referee> = LookupMap::new(Key::RefereeAt);
            at.insert(id.0, r);
            at.flush();
        }
        // upgrade 10: with a pet-answer enclave registered, the reply judged must be the pet's own signed
        // answer (O10), from the enclave in force now
        if let Some(r) = self.active_signer(ROLE_PET) {
            self.pin_signers(id.0, &[(ROLE_PET, r)]);
            // upgrade 19: with the three riddle judges registered (three models), any two of them settle it
            if let Some(judges) = self.panel_now(&RIDDLE_JUDGE_ROLES) {
                self.pin_signers(id.0, &RIDDLE_JUDGE_ROLES.iter().copied().zip(judges).collect::<Vec<_>>());
            }
        }
        if let Some(p) = riddle_pools {
            draw::set_draw(id.0, draw::RiddleDraw { pools: p.clone(), seed: None, picks: vec![], drawn_at: None });
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"riddle_pools","data":{"id":id,"roots":p.roots,"sizes":p.sizes,"plan":p.plan}}));
        }
        if let Some(h) = riddle_hash {
            let mut commits: LookupMap<u64, String> = LookupMap::new(Key::Commits);
            commits.insert(id.0, h.to_ascii_lowercase());
            commits.flush();
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"riddle_committed","data":{"id":id,"hash":h.to_ascii_lowercase()}}));
        }
        self.pay_market_storage(opened)
    }

    /// Brain: open a season market over `pets`; trading runs until the season ends at `close_at`.
    /// From upgrade 10 (both signers registered) it settles only on the points of its Sundays as
    /// committed on chain, and `levels` (one per pet, in order) fixes the last tie-break but one.
    pub fn create_season_market(&mut self, season: String, pets: Vec<String>, close_at: U64, b: U128, barred: Option<Vec<AccountId>>, levels: Option<Vec<u32>>, prices: Option<Vec<u32>>) -> U64 {
        self.assert_brain();
        require!(season.len() <= 16, "season too long");
        let kind = MarketKind::Season { season: season.clone() };
        require!(!self.kind_taken(&kind, false), "That season already has a market");
        let v10 = self.signed_mode().is_some();
        if v10 {
            require!(levels.as_ref().is_some_and(|l| l.len() == pets.len()), "Pass one level per pet of the field");
        }
        let q = format!("Which pet tops {}?", season);
        let opened = self.open_market(kind, q, pets, close_at.0, b.0, barred.unwrap_or_default(), prices);
        let id = opened.id;
        if v10 {
            let mut seasons: LookupMap<u64, SeasonBook> = LookupMap::new(Key::Seasons);
            seasons.insert(id.0, SeasonBook { levels: levels.unwrap(), weeks: vec![] });
            seasons.flush();
        }
        self.pay_market_storage(opened)
    }

    /// Open a market and put its stake aside. What comes back is not the id but an `Opened`, which only
    /// `pay_market_storage` turns into one: a create function has to book the market's storage to
    /// return at all (5 Nov).
    fn open_market(&mut self, kind: MarketKind, question: String, outcomes: Vec<String>, close_at: u64, b: u128, mut barred: Vec<AccountId>, prices: Option<Vec<u32>>) -> Opened {
        // every create function writes nothing before this, so the market's storage is all counted from here
        let storage_before = env::storage_usage();
        require!(outcomes.len() >= 2 && outcomes.len() <= MAX_OUTCOMES, "Between 2 and 16 outcomes");
        let mut seen = outcomes.clone();
        seen.sort();
        seen.dedup();
        require!(seen.len() == outcomes.len(), "Each pet once");
        let yes_no = matches!(kind, MarketKind::Riddle { .. });
        // upgrade 17: a duel market may have "draw" as its third and last outcome, and nowhere else
        let three_way = has_draw(&kind, &outcomes);
        let pets = if three_way { &outcomes[..2] } else { &outcomes[..] };
        require!(yes_no || pets.iter().all(|o| !o.is_empty() && o.len() <= 20 && o.bytes().all(|c| c.is_ascii_digit())), "Bad pet id");
        require!(close_at > env::block_timestamp(), "Closes in the past");
        // an hour at least, so a market can't open, take a stolen key's bet and close before anyone looks (O9)
        require!(close_at >= env::block_timestamp() + MIN_LIFETIME_NS, "A market trades for an hour at least");
        require!(close_at <= env::block_timestamp() + 120 * NS_DAY, "Closes too far in the future (120 days at most)");
        require!((MICRO * 10_000..=MICRO * 1_000_000_000).contains(&b), "b between 0.01 and 1000 NEAR");
        // upgrade 13: a market may open at measured odds instead of even ones. Its tilt is fixed micro-shares
        // for pricing only (priced_q), and its stake is the house's true worst case from there: the
        // cheapest outcome winning, C(tilt) − 0 = b·ln(1/p_min), which is at most b·ln 50
        let tilt: Option<Vec<u128>> = prices.map(|p| {
            require!(p.len() == outcomes.len(), "One opening price per outcome");
            require!(p.iter().all(|x| *x >= MIN_OPEN_PPM && *x <= 1_000_000), "Opening prices are between 2% and 100%");
            // a two-way market opens between 5% and 95%: a stolen brain key can't open one at 2/98 and
            // buy the cheap side, which is the house's largest loss per market (audit O-M2)
            require!(p.len() != 2 || p.iter().all(|x| *x >= MIN_OPEN_PPM_TWO), "A two-way market opens between 5% and 95%");
            // a duel with a draw has the same 5% floor on each of its three outcomes
            require!(!three_way || p.iter().all(|x| *x >= MIN_OPEN_PPM_TWO), "A duel market with a draw opens each outcome at 5% or more");
            let sum: u64 = p.iter().map(|x| *x as u64).sum();
            require!((990_000..=1_010_000).contains(&sum), "Opening prices add up to 100%");
            let min = *p.iter().min().unwrap() as i128;
            let bm = micro(b);
            p.iter().map(|x| (bm * lmsr::ln_fp(*x as i128 * FP / min) / FP) as u128).collect()
        });
        let reserve = match tilt.as_ref() {
            Some(t) => yocto(lmsr::cost(&t.iter().map(|x| *x as i128).collect::<Vec<i128>>(), micro(b)) + 1),
            None => yocto(lmsr::max_loss(micro(b), outcomes.len())),
        };
        // a real stake per market, and a cap on how many are open at once (O21)
        require!(reserve >= MIN_RESERVE, "b too small: a market must put at least 0.05 NEAR at stake (b ln n)");
        let mut open = pool::open_ids();
        require!(open.len() < MAX_OPEN_MARKETS, "Too many markets open (100 at most); settle some first");
        require!(reserve <= self.pool, "The pool cannot fund this market; fund() first");
        // Exposure caps: one market may take at most 40% of the pool's value, all markets
        // together at most 90%, so some of the backers' money is always free to withdraw
        let value = self.pool + self.reserved;
        require!(reserve * 10 <= value * 4, "One market may reserve at most 40% of the pool");
        require!((self.reserved + reserve) * 10 <= value * 9, "Open markets may reserve at most 90% of the pool");
        // markets that run longer than two weeks (a season) lock backers' money longest: together they may
        // reserve at most a quarter of the pool, so most of it always frees within a fortnight (audit 28 Oct)
        let long = env::block_timestamp() + 14 * NS_DAY;
        if close_at > long {
            let held: u128 = open.iter().filter_map(|id| self.markets.get(id)).filter(|m| m.status == Status::Open && m.close_at > long).map(|m| m.reserve).sum();
            require!((held + reserve) * 4 <= value, "Markets running past two weeks may reserve at most a quarter of the pool");
        }
        // a day's new markets: at most 30, and their stakes at most four times the pool's value (O18)
        let day = env::block_timestamp() / NS_DAY;
        let mut days: LookupMap<u8, (u64, u32, u128)> = LookupMap::new(Key::DayOpened);
        let (n_today, r_today) = match days.get(&0) {
            Some(&(d, n, r)) if d == day => (n, r),
            _ => (0, 0),
        };
        require!(n_today < MAX_MARKETS_PER_DAY, "No more markets today (30 a day at most)");
        require!((r_today + reserve) * BPS <= value * MAX_DAY_RESERVE_BPS, "Today's new markets may stake at most four times the pool's value");
        days.insert(0, (day, n_today + 1, r_today + reserve));
        days.flush();
        self.pool -= reserve;
        self.reserved += reserve;
        // keep room for the brain and admin, who must always be barred
        barred.truncate(16);
        barred.push(self.active_brain());
        barred.push(self.config.admin.clone());
        let id = self.next_id;
        self.next_id += 1;
        // upgrade 11 starts with the first market the new code opens: every market from it on has its
        // signed requests checked byte for byte; markets opened before keep the checks they opened with
        if upgrade11_from() == u64::MAX {
            let mut u: LookupMap<u8, u64> = LookupMap::new(Key::Upgrade11);
            u.insert(0, id);
            u.flush();
        }
        let mut index: LookupMap<String, u64> = LookupMap::new(Key::KindIndex);
        index.insert(kind_key(&kind), id);
        index.flush();
        let n = outcomes.len();
        open.push(id);
        pool::set_open_ids(open);
        self.markets.insert(id, Market {
            kind, question, outcomes, b: b / MICRO, q: vec![0; n], close_at, created_at: env::block_timestamp(), status: Status::Open, winner: None,
            reserve, cash: 0, fee_treasury: 0, fee_pets: vec![0; n], owed: 0, volume: 0, trades: 0, sealed_hash: None, barred, resolving: false,
        });
        if let Some(t) = tilt.filter(|t| t.iter().any(|x| *x > 0)) {
            let mut tilts: LookupMap<u64, Vec<u128>> = LookupMap::new(Key::Tilt);
            tilts.insert(id, t);
            tilts.flush();
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"market_open","data":{"id":U64(id)}}));
        Opened { id: U64(id), storage_before }
    }

    /// Book the storage a market just opened takes (5 Nov). Markets are opened by the brain with a
    /// function-call key, which can't attach a deposit, and only positions paid for their storage: the
    /// rest came out of the NEAR behind what the contract owes, until `pnpm verify` found it short
    /// (holds 11.312, owes 11.354). So the bytes the market and its side entries (index, commitment,
    /// pinned signers, bracket, season link, tilt, …) added since `open_market` began are paid out of
    /// what is owed: the treasury first, then the free pool, whose backers fund the markets and earn
    /// their fees. The NEAR stays on the account, locked behind those bytes. The stake was taken out of
    /// the pool before this, so the storage never eats into it. If neither can pay, nothing opens.
    fn pay_market_storage(&mut self, opened: Opened) -> U64 {
        // the market map holds its new entry in memory until flushed: write it now, so it is counted
        self.markets.flush();
        // and the bytes it writes later, paid now (7 Nov scan): its trade log (up to 60 entries), its verdicts (a
        // panel's three), its draw, refunds, referrals and checks come to about 1.5 KB a market, which drew the
        // books below what is owed again within weeks. The NEAR stays on the account for them
        let bytes = env::storage_usage().saturating_sub(opened.storage_before) + POST_OPEN_BYTES;
        let cost = bytes as u128 * env::storage_byte_cost().as_yoctonear();
        let from_treasury = cost.min(self.treasury);
        let from_pool = cost - from_treasury;
        require!(from_pool <= self.pool, "The pool can't pay for this market's storage");
        self.treasury -= from_treasury;
        self.pool -= from_pool;
        // the exposure caps were checked before the charge, on a pool's value up to `from_pool` higher: the
        // two that keep backers' money free to withdraw are checked again on what is left (the long-market
        // and daily caps may be off by that much, a few milliNEAR, which they can bear)
        if from_pool > 0 {
            let value = self.pool + self.reserved;
            let reserve = self.markets.get(&opened.id.0).map(|m| m.reserve).unwrap_or(0);
            require!(reserve * 10 <= value * 4, "One market may reserve at most 40% of the pool");
            require!(self.reserved * 10 <= value * 9, "Open markets may reserve at most 90% of the pool");
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"market_storage","data":{"id":opened.id,"bytes":U64(bytes),"from_treasury":U128(from_treasury),"from_pool":U128(from_pool)}}));
        opened.id
    }

    // ---------------------------------------------------------------- trading

    /// Buy shares of `outcome` with the attached NEAR. Refuses if fewer than `min_shares` would come.
    #[payable]
    pub fn buy(&mut self, market_id: U64, outcome: u8, min_shares: U128, referrer: Option<AccountId>) -> PositionView {
        let who = env::predecessor_account_id();
        let amount = env::attached_deposit().as_yoctonear();
        if account_charge(&who) > 0 {
            referral::note_first_trade(&who, referrer);
        }
        self.internal_buy(market_id.0, outcome, amount, min_shares.0, who.clone(), &who)
    }

    /// Sell `shares` of `outcome` back to the market. Refuses if it would pay less than `min_near`.
    pub fn sell(&mut self, market_id: U64, outcome: u8, shares: U128, min_near: U128) -> Promise {
        let who = env::predecessor_account_id();
        let now = env::block_timestamp();
        let mut m = self.markets.get(&market_id.0).cloned().expect("No such market");
        require!(m.status == Status::Open && now < m.close_at && !m.resolving, "This market is closed");
        let i = outcome as usize;
        require!(i < m.outcomes.len(), "No such outcome");
        let key = (market_id.0, who.clone());
        let mut pos = self.positions.get(&key).cloned().expect("You hold no shares here");
        let sh = (shares.0 / MICRO) as i128;
        require!(sh > 0 && (sh as u128) <= pos.shares[i], "You don't hold that many shares");
        let q: Vec<i128> = priced_q(market_id.0, &m);
        let gross = yocto(lmsr::proceeds_for(&q, m.b as i128, i, sh));
        require!(!self.paused(market_id.0, now), "Trading is paused for a few minutes after a clarification");
        require!(!guarded(market_id.0), "The guardian has paused this market");
        let fee = sell_fee(gross, sh as u128 * MICRO);
        let (ft, fp) = (fee / 2, fee - fee / 2);
        let net = gross - fee;
        require!(gross >= MIN_SELL || sh as u128 == pos.shares[i], "Sell at least 0.001 NEAR worth, or the whole position");
        require!(net >= min_near.0, "The price moved; selling now pays less than you asked for");
        pool::note_range(market_id.0, &m);
        m.q[i] -= sh as u128;
        m.cash -= gross.min(m.cash);
        m.fee_treasury += ft;
        m.fee_pets[i] += fp;
        referral::accrue(market_id.0, &who, ft);
        m.volume += gross;
        m.trades += 1;
        let sc = storage_charge(market_id.0);
        let before = void_basis(&pos, sc);
        pos.shares[i] -= sh as u128;
        pos.taken_out += net;
        bump_basis(market_id.0, before, void_basis(&pos, sc));
        note_trade(&who);
        pool::note_range(market_id.0, &m);
        self.record_fill(&who, Fill { at: U64(now), market_id, outcome, buy: false, shares: U128(sh as u128 * MICRO), near: U128(net), fee: U128(fee) });
        self.log_trade(market_id.0, &m, i, false, sh as u128 * MICRO, gross);
        self.markets.insert(market_id.0, m);
        self.positions.insert(key, pos);
        Promise::new(who).transfer(NearToken::from_yoctonear(net))
    }

    /// NEAR Intents and wNEAR: msg {"market_id":"7","outcome":1,"min_shares":"0","beneficiary":"x.near"}.
    /// The shares belong to `beneficiary` (default: the sender). A bet that cannot be placed (closed
    /// market, barred account, below minimum, bad msg) is refunded in full by returning the amount.
    pub fn ft_on_transfer(&mut self, sender_id: AccountId, amount: U128, msg: String) -> PromiseOrValue<U128> {
        require!(env::predecessor_account_id() == self.config.wrap_token, "Only wNEAR is accepted");
        #[derive(Deserialize)]
        #[serde(crate = "near_sdk::serde")]
        struct Msg {
            market_id: U64,
            outcome: u8,
            #[serde(default)]
            min_shares: Option<U128>,
            #[serde(default)]
            beneficiary: Option<AccountId>,
            #[serde(default)]
            referrer: Option<AccountId>,
        }
        let Ok(parsed) = serde_json::from_str::<Msg>(&msg) else { return PromiseOrValue::Value(amount) };
        // through NEAR Intents the sender is the intents contract, which can never claim: a bet from
        // there must name whose it is, or it is refunded
        if parsed.beneficiary.is_none() && sender_id.as_str() == "intents.near" {
            return PromiseOrValue::Value(amount);
        }
        // through NEAR Intents the sender is a solver's account inside intents.near, not the bettor: a bet
        // refused there would be credited back to that account. So a refused Intents bet is paid to the
        // beneficiary it names instead, in NEAR, and a slippage miss is refused here rather than by a panic
        let intents_refund = if sender_id.as_str() == "intents.near" { parsed.beneficiary.clone() } else { None };
        let who = parsed.beneficiary.unwrap_or(sender_id.clone());
        // a barred sender (the pet's owner, the brain, the admin) can't bet by naming someone else
        let sender_barred = self.markets.get(&parsed.market_id.0).is_some_and(|m| m.barred.contains(&sender_id))
            || sender_id == self.active_brain() || sender_id == self.config.admin;
        let refused = sender_barred || !self.can_buy(parsed.market_id.0, parsed.outcome, amount.0, &who)
            || (intents_refund.is_some() && self.quote_buy(parsed.market_id, parsed.outcome, amount, Some(who.clone())).shares.0 < parsed.min_shares.map(|x| x.0).unwrap_or(0).max(1));
        if refused {
            return match intents_refund {
                Some(to) => {
                    log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"intents_refund","data":{"to":to,"amount":amount}}));
                    PromiseOrValue::Promise(
                        Promise::new(self.config.wrap_token.clone())
                            .function_call("near_withdraw".to_string(), serde_json::json!({ "amount": amount }).to_string().into_bytes(), NearToken::from_yoctonear(1), GAS_UNWRAP)
                            .then(Self::ext(env::current_account_id()).with_static_gas(Gas::from_tgas(10)).on_refund_unwrapped(to, amount)),
                    )
                }
                None => PromiseOrValue::Value(amount),
            };
        }
        // the pool cooldown falls on the sender, who made the trade, not on whoever it names (O13)
        // …except through NEAR Intents, where the sender is the shared intents contract and the trader is
        // the beneficiary: the cooldown falls on the beneficiary as well, so a bet through Intents can't be
        // followed at once by a pool move from the same account (audit O-L3)
        if intents_refund.is_some() {
            note_trade(&who);
        }
        // a referrer is set only by the trader's own bet or one through NEAR Intents (8 Nov scan): a bet made for a
        // fresh account by someone else would otherwise name its referrer for it
        if account_charge(&who) > 0 && (who == sender_id || intents_refund.is_some()) {
            referral::note_first_trade(&who, parsed.referrer.clone());
        }
        self.internal_buy(parsed.market_id.0, parsed.outcome, amount.0, parsed.min_shares.map(|x| x.0).unwrap_or(0), who, &sender_id);
        // the market's books are in NEAR: unwrap what was kept
        PromiseOrValue::Promise(
            Promise::new(self.config.wrap_token.clone())
                .function_call("near_withdraw".to_string(), serde_json::json!({ "amount": amount }).to_string().into_bytes(), NearToken::from_yoctonear(1), GAS_UNWRAP)
                .then(Self::ext(env::current_account_id()).with_static_gas(Gas::from_tgas(5)).on_unwrapped()),
        )
    }

    /// A refused Intents bet, unwrapped: the NEAR goes to the bettor it named. The wNEAR is kept either way
    /// (returns 0), so it never goes back to the solver's account; if the unwrap failed it stays here as
    /// wNEAR for the admin to send on, and the event says to whom.
    #[private]
    pub fn on_refund_unwrapped(&mut self, to: AccountId, amount: U128, #[callback_result] r: Result<(), PromiseError>) -> U128 {
        if r.is_ok() {
            let _ = Promise::new(to).transfer(NearToken::from_yoctonear(amount.0));
        } else {
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"intents_refund_stuck","data":{"to":to,"amount":amount}}));
        }
        U128(0)
    }

    #[private]
    pub fn on_unwrapped(&mut self, #[callback_result] r: Result<(), PromiseError>) -> U128 {
        if r.is_err() {
            log!("near_withdraw failed; the wNEAR stays on this account for the admin to unwrap");
        }
        U128(0)
    }

    fn can_buy(&self, market_id: u64, outcome: u8, amount: u128, who: &AccountId) -> bool {
        let Some(m) = self.markets.get(&market_id) else { return false };
        let now = env::block_timestamp();
        // the brain and admin in force now are barred too: a brain changed by set_brain isn't on the
        // lists of markets opened before (O18). A first trade must also cover its storage charges (O23).
        m.status == Status::Open && !m.resolving && now < m.close_at && (outcome as usize) < m.outcomes.len() && amount >= MIN_TRADE && amount > self.storage_due(market_id, who)
            && !m.barred.contains(who) && *who != self.active_brain() && *who != self.config.admin && !self.paused(market_id, now) && !guarded(market_id)
    }

    /// What `who`'s next trade in market `market_id` pays for storage: the per-market charge on a first
    /// position there, and the one-off account charge on a first trade anywhere (O23).
    fn storage_due(&self, market_id: u64, who: &AccountId) -> u128 {
        let fresh = !self.positions.contains_key(&(market_id, who.clone()));
        (if fresh { storage_charge(market_id) } else { 0 }) + account_charge(who)
    }

    fn internal_buy(&mut self, market_id: u64, outcome: u8, amount: u128, min_shares: u128, who: AccountId, sender: &AccountId) -> PositionView {
        require!(self.can_buy(market_id, outcome, amount, &who), "You can't buy here: closed, paused, barred, or below 0.01 NEAR");
        let m = self.markets.get(&market_id).cloned().unwrap();
        let i = outcome as usize;
        let storage = self.storage_due(market_id, &who);
        let q: Vec<i128> = priced_q(market_id, &m);
        let fee = buy_fee(amount - storage, ppm(lmsr::prices(&q, m.b as i128)[i]));
        let spend = amount - storage - fee;
        let sh = lmsr::shares_for(&q, m.b as i128, i, micro(spend));
        require!(sh > 0 && (sh as u128) * MICRO >= min_shares, "The price moved; this buys fewer shares than you asked for");
        let mut after = q.clone();
        after[i] += sh;
        let cost = yocto(lmsr::cost(&after, m.b as i128) - lmsr::cost(&q, m.b as i128) + 1).min(spend);
        self.apply_buy(market_id, i, who, sender, sh, cost, fee, amount)
    }

    /// Buy exactly `shares` of `outcome` (an exact-quantity order), paying at most `max_cost`
    /// (fee and any storage included). The attached NEAR beyond the cost comes back.
    #[payable]
    pub fn buy_shares(&mut self, market_id: U64, outcome: u8, shares: U128, max_cost: U128, referrer: Option<AccountId>) -> PositionView {
        let who = env::predecessor_account_id();
        let attached = env::attached_deposit().as_yoctonear();
        if account_charge(&who) > 0 {
            referral::note_first_trade(&who, referrer);
        }
        require!(self.can_buy(market_id.0, outcome, attached, &who), "You can't buy here: closed, paused, barred, or below 0.01 NEAR");
        let sh = (shares.0 / MICRO) as i128;
        require!(sh > 0, "Buy at least one micro-share");
        let (total, cost, fee, _) = self.cost_of_shares(market_id.0, outcome as usize, sh, &who);
        // the same floor as a buy by amount: each trade writes records the contract pays storage for
        require!(total >= MIN_TRADE && cost > 0, "Buy at least 0.01 NEAR worth");
        require!(total <= max_cost.0, "The price moved; these shares now cost more than you allowed");
        require!(total <= attached, "Attach enough NEAR to cover the cost");
        let view = self.apply_buy(market_id.0, outcome as usize, who.clone(), &who, sh, cost, fee, total);
        if attached > total {
            let _ = Promise::new(who).transfer(NearToken::from_yoctonear(attached - total));
        }
        view
    }

    /// (total, market-maker cost, fee, storage) of buying `sh` micro-shares right now.
    fn cost_of_shares(&self, market_id: u64, i: usize, sh: i128, who: &AccountId) -> (u128, u128, u128, u128) {
        let m = self.markets.get(&market_id).expect("No such market");
        let storage = self.storage_due(market_id, who);
        let q: Vec<i128> = priced_q(market_id, &m);
        let mut after = q.clone();
        after[i] += sh;
        let cost = yocto(lmsr::cost(&after, m.b as i128) - lmsr::cost(&q, m.b as i128) + 1);
        let fee = fee_on_net(cost, ppm(lmsr::prices(&q, m.b as i128)[i]));
        (cost + fee + storage, cost, fee, storage)
    }

    /// The books for a buy of `sh` micro-shares that cost the market maker `cost`, with `fee` on top,
    /// out of `paid` in total; whatever is left of `paid` (storage, rounding) goes to the treasury.
    /// The shares are `who`'s; `sender` made the trade and waits out the pool cooldown.
    #[allow(clippy::too_many_arguments)]
    fn apply_buy(&mut self, market_id: u64, i: usize, who: AccountId, sender: &AccountId, sh: i128, cost: u128, fee: u128, paid: u128) -> PositionView {
        let mut m = self.markets.get(&market_id).cloned().unwrap();
        // the pool prices off the range seen over the last hour: the state before this trade goes in it
        pool::note_range(market_id, &m);
        let key = (market_id, who.clone());
        let fresh = !self.positions.contains_key(&key);
        let (ft, fp) = (fee / 2, fee - fee / 2);
        // the storage charges stay on the account behind the storage they pay for; rounding goes to the treasury
        let acct = account_charge(&who);
        let storage = if fresh { storage_charge(market_id) } else { 0 } + acct;
        self.treasury += (paid - cost - fee).saturating_sub(storage);
        m.q[i] += sh as u128;
        m.cash += cost;
        m.fee_treasury += ft;
        m.fee_pets[i] += fp;
        referral::accrue(market_id, &who, ft);
        m.volume += paid;
        m.trades += 1;
        let mut pos = self.positions.get(&key).cloned().unwrap_or_else(|| Position { shares: vec![0; m.outcomes.len()], ..Default::default() });
        let sc = storage_charge(market_id);
        let before = if fresh { 0 } else { void_basis(&pos, sc) };
        pos.shares[i] += sh as u128;
        // the account charge is not this market's money: it stays out of what a void refunds (O23)
        pos.paid_in += paid - acct;
        bump_basis(market_id, before, void_basis(&pos, sc));
        note_trade(sender);
        pool::note_range(market_id, &m);
        self.log_trade(market_id, &m, i, true, sh as u128 * MICRO, paid);
        self.record_fill(&who, Fill { at: U64(env::block_timestamp()), market_id: U64(market_id), outcome: i as u8, buy: true, shares: U128(sh as u128 * MICRO), near: U128(paid), fee: U128(fee) });
        if fresh {
            let mut list = self.account_markets.get(&who).cloned().unwrap_or_default();
            list.push(market_id);
            if list.len() > 200 {
                // drop the oldest entry that is done with (its market ended and nothing is left to claim),
                // so a position still waiting to be claimed never falls off the list (oldest only if none)
                let done = list.iter().take(50).position(|id| {
                    let ended = self.markets.get(id).map_or(true, |x| x.status != Status::Open);
                    ended && self.positions.get(&(*id, who.clone())).map_or(true, |p| self.view_position(*id, p).claimable.0 == 0)
                });
                list.remove(done.unwrap_or(0));
            }
            self.account_markets.insert(who.clone(), list);
        }
        self.markets.insert(market_id, m);
        self.positions.insert(key, pos.clone());
        self.view_position(market_id, &pos)
    }

    fn record_fill(&mut self, who: &AccountId, fill: Fill) {
        let mut book: LookupMap<AccountId, Vec<Fill>> = LookupMap::new(Key::Fills);
        let mut list = book.get(who).cloned().unwrap_or_default();
        list.push(fill);
        if list.len() > MAX_FILLS {
            list.remove(0);
        }
        book.insert(who.clone(), list);
        book.flush();
    }

    /// Your trades, newest first.
    pub fn fills_of(&self, account_id: AccountId, from_index: Option<u32>, limit: Option<u32>) -> Vec<Fill> {
        let book: LookupMap<AccountId, Vec<Fill>> = LookupMap::new(Key::Fills);
        book.get(&account_id).map(|l| l.iter().rev().skip(from_index.unwrap_or(0) as usize).take(limit.unwrap_or(50).min(100) as usize).cloned().collect()).unwrap_or_default()
    }

    /// What buying exactly `shares` costs right now for `account_id` (fee and storage included).
    pub fn quote_buy_shares(&self, market_id: U64, outcome: u8, shares: U128, account_id: AccountId) -> Quote {
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!((outcome as usize) < m.outcomes.len(), "No such outcome");
        let i = outcome as usize;
        let sh = (shares.0 / MICRO) as i128;
        let (total, cost, fee, _) = self.cost_of_shares(market_id.0, i, sh, &account_id);
        let q: Vec<i128> = priced_q(market_id.0, &m);
        let mut after = q.clone();
        after[i] += sh;
        let avg = if sh > 0 { (micro(cost) * 1_000_000 / sh) as u32 } else { 0 };
        Quote { shares: U128(sh as u128 * MICRO), near: U128(total), fee: U128(fee), avg_price: avg, price_after: ppm(lmsr::prices(&after, m.b as i128)[i]) }
    }

    fn log_trade(&mut self, id: u64, m: &Market, i: usize, buy: bool, shares: u128, near: u128) {
        let q: Vec<i128> = priced_q(id, &m);
        let p = lmsr::prices(&q, m.b as i128)[i];
        // only trades of 0.01 NEAR or more go in the log (A5): the event below records every trade
        if near >= LOG_MIN {
            let mut list = self.trades.get(&id).cloned().unwrap_or_default();
            list.push(Trade { at: U64(env::block_timestamp()), outcome: i as u8, buy, shares: U128(shares), near: U128(near), price_after: ppm(p) });
            if list.len() > TRADE_LOG {
                list.remove(0);
            }
            self.trades.insert(id, list);
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":if buy {"buy"} else {"sell"},"data":{"market":U64(id),"outcome":i,"shares":U128(shares),"near":U128(near),"price_after":ppm(p)}}));
    }

    // ------------------------------------------------------------- resolution

    /// Brain: at the bell, seal the hash of the riddle the duel will use. Once per market.
    /// A duel market's seal reads the duel from the arena first (round-4 audit, A3): the app seals before
    /// the duel runs, so a duel the arena already reports settled was settled before the seal, possibly
    /// before the close, with its result known to traders. That market is voided instead of sealed,
    /// whether or not the arena reports when it settled. Give it 100 Tgas. A riddle market seals at once.
    pub fn seal(&mut self, market_id: U64, riddle_hash: String) -> PromiseOrValue<String> {
        self.assert_brain();
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        require!(matches!(m.kind, MarketKind::Duel { .. } | MarketKind::Riddle { .. }), "Only duel and riddle markets are sealed");
        require!(m.status == Status::Open && m.sealed_hash.is_none(), "Already sealed or ended");
        require!(env::block_timestamp() >= m.close_at, "Seal at the bell, not before");
        // a duel's seal is taken only just after the bell (O12): by later the duel may have run, and a brain
        // that knows the result could seal the right riddle or a wrong one (a void) as suits it
        require!(!matches!(m.kind, MarketKind::Duel { .. }) || env::block_timestamp() <= m.close_at + SEAL_WINDOW_NS, "Too late to seal: a duel is sealed within two hours of the bell");
        require!(riddle_hash.len() == 64 && riddle_hash.bytes().all(|c| c.is_ascii_hexdigit()), "riddle_hash is 64 hex characters");
        if let MarketKind::Duel { duel_id } = m.kind {
            return PromiseOrValue::Promise(
                Promise::new(self.config.arena.clone())
                    .function_call("get_duel".to_string(), serde_json::json!({ "duel_id": duel_id }).to_string().into_bytes(), NearToken::from_yoctonear(0), GAS_VIEW)
                    .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_seal_checked(market_id, riddle_hash)),
            );
        }
        let mut m = m;
        m.sealed_hash = Some(riddle_hash.to_ascii_lowercase());
        self.markets.insert(market_id.0, m);
        PromiseOrValue::Value("sealed".into())
    }

    #[private]
    pub fn on_seal_checked(&mut self, market_id: U64, riddle_hash: String, #[callback_result] duel: Result<Option<Value>, PromiseError>) -> String {
        self.seal_from_duel(market_id, riddle_hash, duel.ok())
    }

    /// Seal a duel market once the arena's record is in: void it if the arena already reports the duel
    /// settled (A3), refuse nothing otherwise (a cancelled or missing duel voids at resolution as before).
    fn seal_from_duel(&mut self, market_id: U64, riddle_hash: String, duel: Option<Option<Value>>) -> String {
        let Some(mut m) = self.markets.get(&market_id.0).cloned() else { return "no such market".into() };
        if m.status != Status::Open || m.sealed_hash.is_some() {
            return "already sealed or ended".into();
        }
        let Some(record) = duel else { return "the arena did not answer; seal again".into() };
        let settled = record.as_ref().is_some_and(|d| d["status"].as_str() == Some("settled"));
        if settled {
            if LookupMap::<u64, Proposal>::new(Key::Proposals).contains_key(&market_id.0) {
                return "a result is already proposed".into();
            }
            // read from the arena's record like any duel result, so checked the same way (5 Nov)
            if market_id.0 >= upgrade7_from() || guarded(market_id.0) {
                mark_checked(market_id.0);
                self.propose(market_id.0, None)
            } else {
                self.end(market_id.0, None)
            }
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"void_at_seal","data":{"id":market_id}}));
            return "void: the arena had settled the duel before the seal".into();
        }
        m.sealed_hash = Some(riddle_hash.to_ascii_lowercase());
        self.markets.insert(market_id.0, m);
        "sealed".into()
    }

    /// Anyone, after the bell: read the duel from the arena and settle the market from it.
    pub fn resolve_duel(&mut self, market_id: U64) -> Promise {
        let mut m = self.markets.get(&market_id.0).cloned().expect("No such market");
        let MarketKind::Duel { duel_id } = m.kind else { env::panic_str("Not a duel market") };
        require!(m.status == Status::Open && !m.resolving, "Already ended or resolving");
        require!(env::block_timestamp() >= m.close_at, "The bell hasn't rung");
        require!(!LookupMap::<u64, Proposal>::new(Key::Proposals).contains_key(&market_id.0), "A result is already proposed: finalize it after the dispute window");
        m.resolving = true;
        self.markets.insert(market_id.0, m);
        Promise::new(self.config.arena.clone())
            .function_call("get_duel".to_string(), serde_json::json!({ "duel_id": duel_id }).to_string().into_bytes(), NearToken::from_yoctonear(0), GAS_VIEW)
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_duel(market_id))
    }

    #[private]
    pub fn on_duel(&mut self, market_id: U64, #[callback_result] duel: Result<Option<Value>, PromiseError>) -> String {
        self.settle_from_duel(market_id, duel.ok())
    }

    fn settle_from_duel(&mut self, market_id: U64, duel: Option<Option<Value>>) -> String {
        let mut m = self.markets.get(&market_id.0).cloned().expect("No such market");
        // a second callback (after an admin reset of a resolve still in flight) must never end it twice
        if m.status != Status::Open {
            return "already ended".into();
        }
        m.resolving = false;
        self.markets.insert(market_id.0, m.clone());
        // markets from upgrade 7 on settle like every other market: the arena's result is proposed and
        // can be disputed for two hours; older markets keep settling at once
        // (a market the guardian paused is always proposed, so its result waits for the admin)
        let windowed = market_id.0 >= upgrade7_from() || guarded(market_id.0);
        // a duel market resolves only from the arena's record (the file header), so what is proposed from it
        // is checked like a signed verdict (5 Nov): the admin may confirm it, or void it on a trader's bonded
        // dispute, never name another winner, and a dispute nobody rules on lets it stand (void_stale)
        let settle = |c: &mut Self, w: Option<u8>| {
            if windowed {
                mark_checked(market_id.0);
                c.propose(market_id.0, w)
            } else {
                c.end(market_id.0, w)
            }
        };
        let d = match duel {
            None => return "the arena did not answer".into(),
            // the arena deletes a challenge that was cancelled or expired: there is no duel to settle
            Some(None) => {
                settle(self, None);
                return "void: the duel no longer exists".into();
            }
            Some(Some(d)) => d,
        };
        let status = d["status"].as_str().unwrap_or("");
        let late = env::block_timestamp() > m.close_at + NS_DAY;
        let pets_match = d["pet_a"].as_str() == Some(m.outcomes[0].as_str()) && d["pet_b"].as_str() == Some(m.outcomes[1].as_str());
        if status == "cancelled" || !pets_match {
            settle(self, None);
            return "void: the duel was cancelled or is not this market's duel".into();
        }
        if status != "settled" {
            if late {
                settle(self, None);
                return "void: not settled within a day of the bell".into();
            }
            return "not settled yet".into();
        }
        // a seal still on its way is waited for (a losing trader must not be able to call this first
        // and void a correct result); only a seal missing a day after the bell voids
        if m.sealed_hash.is_none() && !late {
            return "not sealed yet".into();
        }
        // a duel the arena settled before the market closed was traded with its result known (O20).
        // create_duel_market refuses a duel already settled; this catches the rest, from an arena
        // that reports when it settled (`settled_at`, ns): without that field nothing changes here
        let settled_at = d["settled_at"].as_u64().or_else(|| d["settled_at"].as_str().and_then(|t| t.parse().ok()));
        if settled_at.is_some_and(|t| t < m.close_at) {
            settle(self, None);
            return "void: the duel was settled before the market closed".into();
        }
        let hash = d["riddle_hash"].as_str().map(|h| h.to_ascii_lowercase());
        if m.sealed_hash.is_none() || hash != m.sealed_hash {
            settle(self, None);
            return "void: the riddle was not the one sealed at the bell".into();
        }
        let three_way = has_draw(&m.kind, &m.outcomes);
        let winner = match d["winner"].as_str().map(|w| w.to_ascii_lowercase()) {
            Some(w) if w == "a" => Some(0u8),
            Some(w) if w == "b" => Some(1u8),
            // upgrade 17: a draw is an outcome of a market that has one, and a void of one that doesn't
            Some(w) if w == "draw" && three_way => Some(2u8),
            _ => None,
        };
        settle(self, winner);
        match winner {
            Some(2) => "resolved: a draw".into(),
            Some(_) => "resolved".into(),
            None => "void: a draw".into(),
        }
    }

    /// Brain: name Sunday's champion. A champion outside the field voids the market.
    /// Upgrade 10: a Sunday market with a bracket takes only the winner of its committed final, and a
    /// season market with a book only the top of its committed Sundays' table (None: a void).
    /// Round-4 audit A4: once the result is fixed on chain (every match of the bracket committed, or
    /// every Sunday of the season ended) anyone may call it, so a brain that dislikes a committed result
    /// can't hold it back until the market voids. `champion` must still be that result ("" for none).
    pub fn resolve_tournament(&mut self, market_id: U64, champion: String) {
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        require!(matches!(m.kind, MarketKind::Tournament { .. } | MarketKind::Season { .. }), "Not a tournament or season market");
        require!(m.status == Status::Open, "Already ended");
        require!(env::block_timestamp() >= m.close_at, "The tournament hasn't started");
        let winner = m.outcomes.iter().position(|o| *o == champion).map(|i| i as u8);
        let mut fixed = false;
        if let Some(b) = LookupMap::<u64, Bracket>::new(Key::Brackets).get(&market_id.0) {
            let c = signed::champion_in(&bracket_order(market_id.0, m.outcomes.len()), &b.winners);
            require!(c.is_some(), "Commit every match of the bracket first");
            require!(winner == c, "The champion must be the winner of the committed final");
            fixed = true;
        }
        if let Some(v) = self.season_view(market_id.0) {
            require!(v.settled, "A Sunday of this season has not ended yet");
            require!(winner.map(|i| m.outcomes[i as usize].clone()) == v.winner, "The season's winner must top the table of its committed Sundays");
            fixed = true;
        }
        if !fixed {
            self.assert_brain();
        } else {
            mark_checked(market_id.0);
        }
        self.propose(market_id.0, winner);
    }

    /// Brain, after a Sunday market's close: commit one match of its bracket (upgrade 10). The slot is
    /// the next one in bracket order (`signed::next_slot`: the market's outcomes paired as listed, byes
    /// to the end of the next round); `riddle` is that match's riddle revealed, with `riddle_seals` the
    /// seals of all n − 1 committed at the open; `answer_a` and `answer_b` are each pet's signed answer
    /// to it, and `verdict` the match referee's signed judgment of exactly those answers. A draw goes to
    /// the pet with the higher level at the open, then to pet A. Returns the winner. Give it 200 Tgas.
    /// Upgrade 18: a market opened with the match judges takes no `verdict` but `judges`, two or three
    /// judges' signed verdicts in any order (`signed::check_judge`): two that agree on both pets, or all
    /// three (each pet's majority). Exactly one pet right wins; otherwise the draw rule above.
    #[allow(clippy::too_many_arguments)]
    pub fn commit_match(&mut self, market_id: U64, round: u32, index: u32, riddle: RiddleReveal, riddle_seals: Vec<String>, verdict: Option<SignedCall>, answer_a: SignedCall, answer_b: SignedCall, riddle_proof: Option<Vec<String>>, judges: Option<Vec<SignedCall>>) -> String {
        self.assert_brain();
        let id = market_id.0;
        let m = self.markets.get(&id).cloned().expect("No such market");
        let mut brackets: LookupMap<u64, Bracket> = LookupMap::new(Key::Brackets);
        let mut b = brackets.get(&id).cloned().expect("Only a Sunday market opened under upgrade 10 commits matches");
        require!(m.status == Status::Open, "Already ended");
        require!(env::block_timestamp() >= m.close_at, "The tournament hasn't started");
        require!(!LookupMap::<u64, Proposal>::new(Key::Proposals).contains_key(&id), "A result is already proposed");
        let n = m.outcomes.len();
        let (r, i, a, z) = signed::next_slot_in(&bracket_order(id, n), &b.winners).expect("Every match of this bracket is committed");
        require!((round, index) == (r, i), format!("Matches are committed in bracket order: next is round {} match {}", r, i));
        if draw::draw_of(id).is_some() {
            draw::check_drawn(id, b.winners.len(), &riddle, &riddle_proof.unwrap_or_default()).unwrap_or_else(|e| env::panic_str(&e));
        } else {
            signed::check_riddle_slot(&b.riddles_hash, &riddle_seals, n, b.winners.len(), &riddle).unwrap_or_else(|e| env::panic_str(&e));
        }
        let at: LookupMap<(u64, u8), Referee> = LookupMap::new(Key::SignersAt);
        let pet = at.get(&(id, ROLE_PET)).cloned().unwrap();
        let slot = format!("{}:{}:{}:{}", env::current_account_id(), id, r, i);
        let (pa, pz) = (&m.outcomes[a as usize], &m.outcomes[z as usize]);
        let strict = strict_bytes(id);
        let (ans_a, ca) = signed::check_answer(&pet, &answer_a, &slot, pa, &riddle.text, strict).unwrap_or_else(|e| env::panic_str(&format!("Pet A: {}", e)));
        let (ans_z, cz) = signed::check_answer(&pet, &answer_b, &slot, pz, &riddle.text, strict).unwrap_or_else(|e| env::panic_str(&format!("Pet B: {}", e)));
        let (pick, ruling) = match Self::judges_at(id) {
            None => {
                require!(judges.is_none(), "This market is judged by the match referee: pass its verdict, no judges");
                let verdict = verdict.unwrap_or_else(|| env::panic_str("Pass the match referee's verdict"));
                let mref = at.get(&(id, ROLE_MATCH)).cloned().unwrap();
                let (pick, cv) = signed::check_match(&mref, &verdict, &slot, pa, pz, &riddle, &ans_a, &ans_z, strict).unwrap_or_else(|e| env::panic_str(&e));
                (pick, serde_json::json!({ "verdict": cv.log() }))
            }
            Some(seats) => {
                require!(verdict.is_none(), "This market is judged by its three match judges: pass their verdicts in judges, no referee verdict");
                let calls = judges.unwrap_or_else(|| env::panic_str("Pass two or three judges' verdicts"));
                require!(calls.len() == 2 || calls.len() == 3, "A match is ruled by two judges that agree, or by all three");
                let b_first = signed::reads_b_first(&slot);
                let ((p1, r1), (p2, r2)) = if b_first { ((pz, &ans_z), (pa, &ans_a)) } else { ((pa, &ans_a), (pz, &ans_z)) };
                let mut seen = vec![];
                let mut ruled = vec![];
                for call in &calls {
                    let model = signed::request_model(call).unwrap_or_else(|| env::panic_str("A judge's request is not JSON, or names no model"));
                    let seat = seats.iter().position(|j| j.model == model).unwrap_or_else(|| env::panic_str("A verdict is from a model that is not one of this market's judges"));
                    require!(!seen.contains(&seat), "Each judge rules once");
                    seen.push(seat);
                    let (c1, c2, said, cv) = signed::check_judge(&seats[seat], call, &slot, &riddle, p1, r1, p2, r2).unwrap_or_else(|e| env::panic_str(&format!("Judge {}: {}", seat + 1, e)));
                    ruled.push((seat + 1, if b_first { (c2, c1) } else { (c1, c2) }, said, cv.log()));
                }
                let (ca, cz) = signed::panel_flags(&ruled.iter().map(|x| x.1).collect::<Vec<_>>()).unwrap_or_else(|e| env::panic_str(&e));
                let reason = ruled.iter().find(|x| x.1 == (ca, cz)).map(|x| x.2.clone()).unwrap_or_default();
                let log: Vec<_> = ruled.iter().map(|x| serde_json::json!({ "judge": x.0, "correct_a": x.1 .0, "correct_b": x.1 .1, "verdict": x.3 })).collect();
                (signed::judged_pick(ca, cz), serde_json::json!({ "order": if b_first { "b_first" } else { "a_first" }, "correct_a": ca, "correct_b": cz, "reason": signed::byte_cut(&reason, 200), "judges": log }))
            }
        };
        let (la, lz) = (b.levels[a as usize], b.levels[z as usize]);
        let w = match pick {
            signed::Pick::A => a,
            signed::Pick::B => z,
            signed::Pick::Draw if lz > la => z,
            signed::Pick::Draw => a,
        };
        b.winners.push(w);
        brackets.insert(id, b);
        brackets.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"match_committed","data":{
            "id":market_id,"round":r,"index":i,"pet_a":pa,"pet_b":pz,"winner":m.outcomes[w as usize],"draw":pick == signed::Pick::Draw,
            "riddle_id":riddle.id,"ruling":ruling,"answer_a":ca.log(),"answer_b":cz.log()}}));
        m.outcomes[w as usize].clone()
    }

    /// Riddle markets no longer settle on the brain's word: see `resolve_riddle_signed`.
    pub fn resolve_riddle(&mut self, market_id: U64, cracked: bool) {
        let _ = (market_id, cracked);
        env::panic_str("A riddle market settles only with the referee's signed verdict: call resolve_riddle_signed");
    }

    /// Brain, before anyone trades: commit a riddle market to its riddle, as
    /// sha256("riddle2:<id>|<text>|<answer>|<accepted joined by ,>|<salt>"). The salt keeps the
    /// riddle secret until the close; the hash fixes it, so it can't be swapped once the odds move.
    pub fn commit_riddle(&mut self, market_id: U64, riddle_hash: String) {
        self.assert_brain();
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(matches!(m.kind, MarketKind::Riddle { .. }), "Not a riddle market");
        require!(m.status == Status::Open && env::block_timestamp() < m.close_at, "This market is closed");
        require!(m.trades == 0, "Commit the riddle before anyone trades");
        require!(referee::is_hex(&riddle_hash, 64), "riddle_hash is 64 hex characters");
        let mut commits: LookupMap<u64, String> = LookupMap::new(Key::Commits);
        require!(!commits.contains_key(&market_id.0), "This market's riddle is already committed");
        commits.insert(market_id.0, riddle_hash.to_ascii_lowercase());
        commits.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"riddle_committed","data":{"id":market_id,"hash":riddle_hash.to_ascii_lowercase()}}));
    }

    /// The riddle a market is committed to: from `commit_riddle`, or, for a market opened before it
    /// existed, the first "Riddle committed: sha256 <hash>" note, posted before the close.
    pub fn riddle_commitment(&self, market_id: U64) -> Option<String> {
        let commits: LookupMap<u64, String> = LookupMap::new(Key::Commits);
        if let Some(h) = commits.get(&market_id.0) {
            return Some(h.clone());
        }
        let m = self.markets.get(&market_id.0)?;
        // the note fallback is only for markets opened before commitments were fixed at creation
        if market_id.0 >= upgrade7_from() {
            return None;
        }
        let notes: LookupMap<u64, Vec<Note>> = LookupMap::new(Key::Notes);
        let first = notes.get(&market_id.0)?.iter().find(|n| n.text.starts_with("Riddle committed: sha256 "))?.clone();
        let h = first.text.get(25..89)?;
        (first.at.0 < m.close_at && referee::is_hex(h, 64)).then(|| h.to_ascii_lowercase())
    }

    /// Admin: register the referee enclave, after checking NEAR AI Cloud's attestation report for
    /// `model`: its signing `address` (0x…), and the sha256 of the riddle-market referee prompt.
    /// 1 yoctoNEAR attached (O15).
    #[payable]
    pub fn set_referee_key(&mut self, address: String, model: String, prompt_sha256: String) {
        assert_one_yocto();
        self.assert_admin();
        let address = address.to_ascii_lowercase();
        require!(address.starts_with("0x") && referee::is_hex(&address[2..], 40), "address is 0x and 40 hex characters");
        require!(!model.is_empty() && model.len() <= 100, "Bad model name");
        require!(referee::is_hex(&prompt_sha256, 64), "prompt_sha256 is 64 hex characters");
        let next = Referee { address: address.clone(), model, prompt_sha256: prompt_sha256.to_ascii_lowercase() };
        let mut book: LookupMap<u8, Referee> = LookupMap::new(Key::Referee);
        if !book.contains_key(&0) {
            // the first registration takes effect at once
            book.insert(0, next);
            book.flush();
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"referee_set","data":{"address":address}}));
            return;
        }
        // a pending change whose day has passed is the referee in force: write it down first, or this new
        // change would put the one before it back in force at once (audit O-M1)
        if let Some(cur) = self.active_referee() {
            book.insert(0, cur);
            book.flush();
        }
        // a change waits a day in the open, so nobody can swap the judge just before a settlement
        let at = env::block_timestamp() + REFEREE_LOCK_NS;
        let mut pending: LookupMap<u8, (Referee, u64)> = LookupMap::new(Key::RefereeNext);
        pending.insert(0, (next, at));
        pending.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"referee_pending","data":{"address":address,"active_at":U64(at)}}));
    }

    /// The referee in force: a pending change takes over once its day has passed.
    pub fn referee(&self) -> Option<Referee> {
        self.active_referee()
    }

    /// The referee a riddle market's verdict must come from: the one in force when it opened, or, for a
    /// market opened before that was recorded, the one in force now.
    /// Upgrade 13: a market's opening tilt (micro-shares, pricing only), or null for one that opened at
    /// even odds. Its existence also tells the app this contract takes opening prices.
    pub fn tilt_of(&self, market_id: U64) -> Option<Vec<U128>> {
        LookupMap::<u64, Vec<u128>>::new(Key::Tilt).get(&market_id.0).map(|t| t.iter().map(|x| U128(*x)).collect())
    }

    /// Upgrade 13: the order a Sunday bracket's first round is paired in (outcome indexes).
    pub fn bracket_order_of(&self, market_id: U64) -> Vec<u8> {
        let n = self.markets.get(&market_id.0).map(|m| m.outcomes.len()).unwrap_or(0);
        bracket_order(market_id.0, n)
    }

    pub fn referee_of(&self, market_id: U64) -> Option<Referee> {
        LookupMap::<u64, Referee>::new(Key::RefereeAt).get(&market_id.0).cloned().or_else(|| self.active_referee())
    }

    /// A referee change waiting out its time lock, and when it takes effect.
    pub fn referee_pending(&self) -> Option<(Referee, U64)> {
        LookupMap::<u8, (Referee, u64)>::new(Key::RefereeNext).get(&0).cloned().map(|(r, t)| (r, U64(t)))
    }

    /// Admin, upgrade 10: register the enclave for `role` ("pet_answer": the model pets answer riddles
    /// with; "match_referee": the Sunday match referee), after checking its attestation report: its
    /// signing `address`, the `model`, and the sha256 of its fixed prompt. As with the referee, the
    /// first registration counts at once and a change waits a day; a market keeps the signers in force
    /// when it opened. 1 yoctoNEAR attached.
    #[payable]
    pub fn set_signer_key(&mut self, role: String, address: String, model: String, prompt_sha256: String) {
        assert_one_yocto();
        self.assert_admin();
        let r = signed::role_of(&role).unwrap_or_else(|| env::panic_str("role is pet_answer, match_referee, match_judge(_2, _3) or riddle_judge(_2, _3)"));
        let address = address.to_ascii_lowercase();
        require!(address.starts_with("0x") && referee::is_hex(&address[2..], 40), "address is 0x and 40 hex characters");
        require!(!model.is_empty() && model.len() <= 100, "Bad model name");
        require!(referee::is_hex(&prompt_sha256, 64), "prompt_sha256 is 64 hex characters");
        // a judge's model must differ from the other two seats of its panel, in force or waiting: a panel of
        // three needs three models, or its markets fall back to one referee and a repin can't move them
        if let Some(panel) = [JUDGE_ROLES, RIDDLE_JUDGE_ROLES].into_iter().find(|p| p.contains(&r)) {
            let pending: LookupMap<u8, (Referee, u64)> = LookupMap::new(Key::SignersNext);
            for other in panel.iter().copied().filter(|o| *o != r) {
                let taken = self.active_signer(other).map(|x| x.model).into_iter().chain(pending.get(&other).map(|(x, _)| x.model.clone()));
                for m in taken {
                    require!(m != model, "Another judge of this panel already uses that model: a panel needs three different models");
                }
            }
        }
        let next = Referee { address: address.clone(), model, prompt_sha256: prompt_sha256.to_ascii_lowercase() };
        let mut book: LookupMap<u8, Referee> = LookupMap::new(Key::Signers);
        if !book.contains_key(&r) {
            book.insert(r, next);
            book.flush();
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"signer_set","data":{"role":role,"address":address}}));
            return;
        }
        // a change in force (its day is up) becomes the registered one before the next one waits
        if let Some(cur) = self.active_signer(r) {
            book.insert(r, cur);
            book.flush();
        }
        let at = env::block_timestamp() + REFEREE_LOCK_NS;
        let mut pending: LookupMap<u8, (Referee, u64)> = LookupMap::new(Key::SignersNext);
        pending.insert(r, (next, at));
        pending.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"signer_pending","data":{"role":role,"address":address,"active_at":U64(at)}}));
    }

    /// Upgrade 10 at a glance: the pet-answer and match-referee enclaves in force and any change waiting
    /// out its day; with `market_id`, the enclaves that market's results must come from (the ones in
    /// force when it opened: none means it keeps the rules from before), its bracket if it is a Sunday
    /// market and its table if it is a season market.
    pub fn upgrade_10(&self, market_id: Option<U64>) -> Upgrade10View {
        let pending = |r: u8| LookupMap::<u8, (Referee, u64)>::new(Key::SignersNext).get(&r).cloned().filter(|(_, t)| *t > env::block_timestamp()).map(|(x, t)| (x, U64(t)));
        let market = market_id.map(|id| {
            let at: LookupMap<(u64, u8), Referee> = LookupMap::new(Key::SignersAt);
            let bracket = LookupMap::<u64, Bracket>::new(Key::Brackets).get(&id.0).cloned().and_then(|b| {
                let m = self.markets.get(&id.0)?;
                let n = m.outcomes.len();
                let order = bracket_order(id.0, n);
                let next = signed::next_slot_in(&order, &b.winners).map(|(r, i, a, z)| (r, i, m.outcomes[a as usize].clone(), m.outcomes[z as usize].clone()));
                let champion = signed::champion_in(&order, &b.winners).map(|c| m.outcomes[c as usize].clone());
                Some(BracketView { bracket: b, next, champion })
            });
            MarketSigners { pet_answer: at.get(&(id.0, ROLE_PET)).cloned(), match_referee: at.get(&(id.0, ROLE_MATCH)).cloned(), judges: Self::judges_at(id.0), riddle_judges: Self::panel_at(id.0, &RIDDLE_JUDGE_ROLES), bracket, season: self.season_view(id.0) }
        });
        Upgrade10View {
            pet_answer: self.active_signer(ROLE_PET),
            match_referee: self.active_signer(ROLE_MATCH),
            pet_answer_pending: pending(ROLE_PET),
            match_referee_pending: pending(ROLE_MATCH),
            match_judges: JUDGE_ROLES.iter().map(|r| self.active_signer(*r)).collect(),
            match_judges_pending: JUDGE_ROLES.iter().map(|r| pending(*r)).collect(),
            riddle_judges: RIDDLE_JUDGE_ROLES.iter().map(|r| self.active_signer(*r)).collect(),
            riddle_judges_pending: RIDDLE_JUDGE_ROLES.iter().map(|r| pending(*r)).collect(),
            market,
        }
    }

    /// The season table: a linked Sunday counts once its market is resolved, its bracket complete and
    /// its winner that bracket's champion (one the admin settled otherwise, or a void, counts for no one).
    fn season_view(&self, id: u64) -> Option<SeasonView> {
        let book = LookupMap::<u64, SeasonBook>::new(Key::Seasons).get(&id).cloned()?;
        let m = self.markets.get(&id)?;
        let brackets: LookupMap<u64, Bracket> = LookupMap::new(Key::Brackets);
        let mut counted = vec![];
        let mut weeks = vec![];
        let mut settled = true;
        let mut void_week = None;
        for w in &book.weeks {
            let Some(t) = self.markets.get(&w.0) else { continue };
            settled &= t.status != Status::Open;
            if t.status == Status::Void && void_week.is_none() {
                void_week = Some(*w);
            }
            let Some(b) = brackets.get(&w.0) else { continue };
            let champ = signed::champion_in(&bracket_order(w.0, t.outcomes.len()), &b.winners);
            if t.status == Status::Resolved && champ.is_some() && t.winner == champ && t.outcomes == m.outcomes {
                counted.push(*w);
                weeks.push(b.winners.clone());
            }
        }
        let standings = signed::standings(&m.outcomes, &book.levels, &weeks);
        // a Sunday that voided counts for no one, so letting a Sunday void could shape the table (A4): any
        // void week voids the season
        let winner = standings.first().filter(|r| r.points > 0 && void_week.is_none()).map(|r| r.pet.clone());
        Some(SeasonView { book, counted, settled, standings, winner, void_week })
    }

    /// Admin: move a market that has not been settled onto the signers in force now (each of which went
    /// through its own time lock when it was registered). For an enclave that restarted with a new key, so
    /// its markets can still settle instead of voiding. Never an arbitrary key: only the active ones.
    /// Only before anyone has traded it and before its close (5 Nov): a key change after the open can't
    /// pick the judge of a market already trading (as create_riddle_market says), so once a trade is in,
    /// the market keeps the signers it opened with and voids if they can't settle it.
    #[payable]
    pub fn repin_signers(&mut self, market_id: U64) {
        assert_one_yocto();
        self.assert_admin();
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        require!(m.status == Status::Open && !m.resolving, "Already ended or resolving");
        require!(m.trades == 0, "This market has been traded: it keeps the signers it opened with");
        require!(env::block_timestamp() < m.close_at, "This market has closed: it keeps the signers it opened with");
        require!(!LookupMap::<u64, Proposal>::new(Key::Proposals).contains_key(&market_id.0), "A result is already proposed");
        let mut changed = vec![];
        let mut ref_at: LookupMap<u64, Referee> = LookupMap::new(Key::RefereeAt);
        if let (Some(old), Some(now)) = (ref_at.get(&market_id.0).cloned(), self.active_referee()) {
            if old.address != now.address || old.model != now.model || old.prompt_sha256 != now.prompt_sha256 {
                ref_at.insert(market_id.0, now);
                changed.push("referee");
            }
        }
        ref_at.flush();
        let mut at: LookupMap<(u64, u8), Referee> = LookupMap::new(Key::SignersAt);
        let mut moves: Vec<(u8, &str, Referee)> = vec![];
        for (role, name) in [(ROLE_PET, "pet_answer"), (ROLE_MATCH, "match_referee"), (signed::ROLE_JUDGE_1, "match_judge"), (signed::ROLE_JUDGE_2, "match_judge_2"), (signed::ROLE_JUDGE_3, "match_judge_3"), (RIDDLE_JUDGE_ROLES[0], "riddle_judge"), (RIDDLE_JUDGE_ROLES[1], "riddle_judge_2"), (RIDDLE_JUDGE_ROLES[2], "riddle_judge_3")] {
            if let (Some(old), Some(now)) = (at.get(&(market_id.0, role)).cloned(), self.active_signer(role)) {
                if old.address != now.address || old.model != now.model || old.prompt_sha256 != now.prompt_sha256 {
                    moves.push((role, name, now));
                }
            }
        }
        // a panel whose new pins would put two judges on one model keeps its old pins (and says so), so the
        // market's other signers still move rather than the whole repin failing
        let mut kept = vec![];
        for panel in [JUDGE_ROLES, RIDDLE_JUDGE_ROLES] {
            let after: Vec<Option<String>> = panel.iter().map(|r| moves.iter().find(|m| m.0 == *r).map(|m| m.2.model.clone()).or_else(|| at.get(&(market_id.0, *r)).map(|x| x.model.clone()))).collect();
            if let [Some(a), Some(b), Some(c)] = &after[..] {
                if a == b || a == c || b == c {
                    moves.retain(|m| !panel.contains(&m.0));
                    kept.push(if panel == JUDGE_ROLES { "match_judges" } else { "riddle_judges" });
                }
            }
        }
        for (role, name, now) in moves {
            at.insert((market_id.0, role), now);
            changed.push(name);
        }
        at.flush();
        if !kept.is_empty() {
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"panel_kept","data":{"id":market_id,"panels":kept,"why":"two judges would share a model"}}));
        }
        require!(!changed.is_empty(), if kept.is_empty() { "This market's signers are already the ones in force" } else { "Nothing to move: this market's judges stay as pinned, since the keys in force would put two of them on one model" });
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"signers_repinned","data":{"id":market_id,"roles":changed}}));
    }

    fn active_signer(&self, role: u8) -> Option<Referee> {
        if let Some((r, at)) = LookupMap::<u8, (Referee, u64)>::new(Key::SignersNext).get(&role) {
            if env::block_timestamp() >= *at {
                return Some(r.clone());
            }
        }
        LookupMap::<u8, Referee>::new(Key::Signers).get(&role).cloned()
    }

    fn active_referee(&self) -> Option<Referee> {
        if let Some((r, at)) = LookupMap::<u8, (Referee, u64)>::new(Key::RefereeNext).get(&0) {
            if env::block_timestamp() >= *at {
                return Some(r.clone());
            }
        }
        LookupMap::<u8, Referee>::new(Key::Referee).get(&0).cloned()
    }

    /// Brain, after the close: settle a riddle market on the referee's signed verdict. `riddle` is the
    /// committed riddle revealed; `request_text` and `response_text` are the exact bytes sent to and
    /// received from NEAR AI Cloud; `signature` is the enclave's. Any failed check refuses; the
    /// verdict, if it stands, is proposed like any house-settled result (and can be flagged).
    /// Upgrade 10: a market opened with a pet-answer enclave registered also takes `pet_answer`, the
    /// pet's signed answer to the committed riddle, and the referee's question must carry exactly it.
    #[allow(clippy::too_many_arguments)]
    pub fn resolve_riddle_signed(&mut self, market_id: U64, riddle: RiddleReveal, request_text: String, response_text: String, signature: String, cracked: bool, pet_answer: Option<SignedCall>, riddle_proof: Option<Vec<String>>) -> SignedVerdict {
        self.assert_brain();
        require!(Self::panel_at(market_id.0, &RIDDLE_JUDGE_ROLES).is_none(), "This market is ruled by its three riddle judges: settle it with resolve_riddle_panel");
        let m = self.riddle_to_settle(market_id, &riddle, riddle_proof);
        // the referee recorded when the market opened (O16); markets from before that record, the one in force
        let r = self.referee_of(market_id).expect("No referee enclave is registered");
        let market = format!("{}:{}", env::current_account_id(), market_id.0);
        // Trust note (O10): the signature proves the referee judged this request, but on a market opened
        // before upgrade 10 the pet's reply inside it comes from the brain, which could ask about a reply
        // the pet never gave; the guardian flag and the dispute window are the check on those. From
        // upgrade 10 the reply must be the pet's own answer, signed in the pet-answer enclave.
        let strict = strict_bytes(market_id.0);
        let verdict = referee::check(&r, &market, &riddle, &request_text, &response_text, &signature, strict).unwrap_or_else(|e| env::panic_str(&e));
        require!(verdict.cracked == cracked, "The referee's signed verdict says otherwise");
        if let Some(pet) = LookupMap::<(u64, u8), Referee>::new(Key::SignersAt).get(&(market_id.0, ROLE_PET)).cloned() {
            let MarketKind::Riddle { pet: pet_id, .. } = &m.kind else { env::panic_str("Not a riddle market") };
            let call = pet_answer.expect("This market settles only with the pet's signed answer");
            let (answer, c) = signed::check_answer(&pet, &call, &market, pet_id, &riddle.text, strict).unwrap_or_else(|e| env::panic_str(&e));
            signed::strict_referee_request(&request_text).unwrap_or_else(|e| env::panic_str(&e));
            require!(signed::question_reply(&request_text).as_deref() == Some(answer.as_str()), "The referee did not judge the pet's own signed answer");
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pet_answer","data":{"id":market_id,"answer":c.log()}}));
        }
        let mut book: LookupMap<u64, SignedVerdict> = LookupMap::new(Key::Verdicts);
        book.insert(market_id.0, verdict.clone());
        book.flush();
        mark_checked(market_id.0);
        self.propose(market_id.0, Some(if cracked { 0 } else { 1 }));
        verdict
    }

    /// The riddle market `market_id`, checked ready to settle: a riddle market, open, past its close, and
    /// `riddle` the one drawn for it (upgrade 14) or committed when it opened.
    fn riddle_to_settle(&self, market_id: U64, riddle: &RiddleReveal, riddle_proof: Option<Vec<String>>) -> Market {
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        require!(matches!(m.kind, MarketKind::Riddle { .. }), "Not a riddle market");
        require!(m.status == Status::Open, "Already ended");
        require!(env::block_timestamp() >= m.close_at, "Trading is still open");
        if draw::draw_of(market_id.0).is_some() {
            // upgrade 14: the riddle drawn after the close from the pool committed at the open
            draw::check_drawn(market_id.0, 0, riddle, &riddle_proof.unwrap_or_default()).unwrap_or_else(|e| env::panic_str(&e));
        } else {
            let committed = self.riddle_commitment(market_id).expect("This market was never committed to a riddle");
            let pre = if market_id.0 >= upgrade7_from() { referee::preimage_v3(riddle) } else { referee::preimage(riddle) };
            let revealed = referee::hex(&env::sha256_array(pre.as_bytes()));
            require!(revealed == committed, "That is not the riddle committed when the market opened");
        }
        m
    }

    /// Brain, upgrade 19: settle a riddle market opened with the three riddle judges pinned. `verdicts`
    /// are two or three judges' signed verdicts, in any order (each judge is the one whose model the call
    /// asked), each the riddle referee's canonical request about exactly the pet's signed answer
    /// `pet_answer`: two that agree, or all three by majority, decide. One judge that stalls or misreads
    /// can't hold up or decide the market. `cracked` must be what they decided. Give it 150 Tgas.
    pub fn resolve_riddle_panel(&mut self, market_id: U64, riddle: RiddleReveal, verdicts: Vec<SignedCall>, cracked: bool, pet_answer: SignedCall, riddle_proof: Option<Vec<String>>) -> SignedVerdict {
        self.assert_brain();
        let seats = Self::panel_at(market_id.0, &RIDDLE_JUDGE_ROLES).unwrap_or_else(|| env::panic_str("This market has no riddle judges: settle it with resolve_riddle_signed"));
        let m = self.riddle_to_settle(market_id, &riddle, riddle_proof);
        require!(verdicts.len() == 2 || verdicts.len() == 3, "A riddle is ruled by two judges that agree, or by all three");
        let market = format!("{}:{}", env::current_account_id(), market_id.0);
        let MarketKind::Riddle { pet: pet_id, .. } = &m.kind else { env::panic_str("Not a riddle market") };
        let pet = LookupMap::<(u64, u8), Referee>::new(Key::SignersAt).get(&(market_id.0, ROLE_PET)).cloned().expect("This market has no pet-answer enclave");
        let (answer, c) = signed::check_answer(&pet, &pet_answer, &market, pet_id, &riddle.text, true).unwrap_or_else(|e| env::panic_str(&e));
        let (mut seen, mut ruled) = (vec![], vec![]);
        for call in &verdicts {
            let model = signed::request_model(call).unwrap_or_else(|| env::panic_str("A judge's request is not JSON, or names no model"));
            let seat = seats.iter().position(|j| j.model == model).unwrap_or_else(|| env::panic_str("A verdict is from a model that is not one of this market's judges"));
            require!(!seen.contains(&seat), "Each judge rules once");
            seen.push(seat);
            let v = referee::check(&seats[seat], &market, &riddle, &call.request_text, &call.response_text, &call.signature, true).unwrap_or_else(|e| env::panic_str(&format!("Judge {}: {}", seat + 1, e)));
            signed::strict_referee_request(&call.request_text).unwrap_or_else(|e| env::panic_str(&e));
            require!(signed::question_reply(&call.request_text).as_deref() == Some(answer.as_str()), format!("Judge {} did not judge the pet's own signed answer", seat + 1));
            ruled.push((seat + 1, v));
        }
        let decided = signed::panel_cracked(&ruled.iter().map(|x| x.1.cracked).collect::<Vec<_>>()).unwrap_or_else(|e| env::panic_str(&e));
        require!(decided == cracked, "The judges' signed verdicts say otherwise");
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"riddle_judged","data":{"id":market_id,"cracked":cracked,"answer":c.log(),
            "judges":ruled.iter().map(|(j, v)| serde_json::json!({"judge":j,"cracked":v.cracked,"signer":v.signer,"request_sha256":v.request_sha256,"response_sha256":v.response_sha256})).collect::<Vec<_>>()}}));
        // the first judge whose verdict stands is the market's verdict (verdict_of); all of them are kept
        let first = ruled.iter().find(|x| x.1.cracked == cracked).map(|x| x.1.clone()).unwrap();
        let mut book: LookupMap<u64, SignedVerdict> = LookupMap::new(Key::Verdicts);
        book.insert(market_id.0, first.clone());
        book.flush();
        let mut all: LookupMap<u64, Vec<(u8, SignedVerdict)>> = LookupMap::new(Key::PanelVerdicts);
        all.insert(market_id.0, ruled.iter().map(|(j, v)| (*j as u8, v.clone())).collect());
        all.flush();
        mark_checked(market_id.0);
        self.propose(market_id.0, Some(if cracked { 0 } else { 1 }));
        first
    }

    /// Every judge's signed verdict a riddle market settled on (upgrade 19), with its seat (1 to 3).
    pub fn panel_verdicts_of(&self, market_id: U64) -> Vec<(u8, SignedVerdict)> {
        LookupMap::<u64, Vec<(u8, SignedVerdict)>>::new(Key::PanelVerdicts).get(&market_id.0).cloned().unwrap_or_default()
    }

    /// The signed verdict a riddle market settled on, for anyone to re-check.
    pub fn verdict_of(&self, market_id: U64) -> Option<SignedVerdict> {
        LookupMap::<u64, SignedVerdict>::new(Key::Verdicts).get(&market_id.0).cloned()
    }

    fn propose(&mut self, id: u64, outcome: Option<u8>) {
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        require!(!book.contains_key(&id), "An outcome is already proposed");
        let now = env::block_timestamp();
        // a market the guardian paused gets its result held for the admin from the start, as if the
        // admin had flagged it: only settle_flagged or guardian_void end it (or, after three days, a void)
        let held = guarded(id).then(|| self.config.admin.clone());
        let reason = held.as_ref().map(|_| "Held by the guardian".to_string());
        book.insert(id, Proposal { outcome, at: U64(now), flagged_by: held, flag_reason: reason, bond: U128(0) });
        book.flush();
        // results waiting on more than a tenth of the pool's value, counting every pending proposal's
        // house stake and this one's, wait a day, not two hours, before they are final (O9, O18): split
        // over many markets, a large result still gets time for the admin and backers to look at it. The
        // Proposal struct is stored as it was, so the stake and the longer end are side entries
        // a market nobody traded can't cost anyone anything, whatever its result: it adds no stake (audit 28 Oct)
        let (stake, loss) = self.markets.get(&id).map(|m| (if m.trades > 0 { m.reserve } else { 0 }, house_loss(m, outcome))).unwrap_or((0, 0));
        let total = pending_stake() + stake;
        set_pending_stake(total);
        let mut stakes: LookupMap<u64, u128> = LookupMap::new(Key::ProposalStakes);
        stakes.insert(id, stake);
        stakes.flush();
        // ...and results proposed one after another can't each get two hours (round-4 audit, A2): what
        // the pool loses on every result proposed or made final in the last day, this one's included,
        // counts too, so a second large loss within a day waits a day whatever is still pending
        let day_losses = note_loss(id, loss);
        let value = self.pool + self.reserved;
        if total * 10 > value || day_losses * 10 > value {
            let mut ends: LookupMap<u64, u64> = LookupMap::new(Key::ProposalEnds);
            ends.insert(id, now + CHALLENGE_LONG_NS);
            ends.flush();
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"outcome_proposed","data":{"id":U64(id),"outcome":outcome}}));
    }

    /// When the dispute window of market `id`'s proposal `p` ends: two hours, or a day for a big market.
    fn window_end(id: u64, p: &Proposal) -> u64 {
        LookupMap::<u64, u64>::new(Key::ProposalEnds).get(&id).copied().unwrap_or(p.at.0 + CHALLENGE_NS)
    }

    /// A proposal is gone (final, settled or void): drop its window entry with it, and take its stake
    /// off the pending total.
    fn drop_proposal(book: &mut LookupMap<u64, Proposal>, id: u64) {
        book.remove(&id);
        book.flush();
        let mut ends: LookupMap<u64, u64> = LookupMap::new(Key::ProposalEnds);
        if ends.remove(&id).is_some() {
            ends.flush();
        }
        let mut stakes: LookupMap<u64, u128> = LookupMap::new(Key::ProposalStakes);
        if let Some(s) = stakes.remove(&id) {
            stakes.flush();
            set_pending_stake(pending_stake().saturating_sub(s));
        }
    }

    /// Anyone, once the challenge window has passed with no flag: make the proposed outcome final.
    pub fn finalize(&mut self, market_id: U64) {
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        let p = book.get(&market_id.0).cloned().expect("Nothing proposed for this market");
        require!(p.flagged_by.is_none() && !guarded(market_id.0), "This outcome was flagged; the admin settles it");
        require!(env::block_timestamp() >= Self::window_end(market_id.0, &p), "The challenge window is still open");
        Self::drop_proposal(&mut book, market_id.0);
        // a result made final counts in the day's losses from now (A2), even one proposed over a day ago
        if let Some(m) = self.markets.get(&market_id.0) {
            note_loss(market_id.0, house_loss(m, p.outcome));
        }
        self.end(market_id.0, p.outcome);
    }

    /// The bond `flag` asks for on market `id`: a tenth of its house stake, between 0.1 and 1 NEAR.
    fn flag_bond(&self, id: u64) -> u128 {
        self.markets.get(&id).map(|m| m.reserve / 10).unwrap_or(0).clamp(FLAG_BOND, FLAG_BOND_MAX)
    }

    /// Anyone who thinks a proposed outcome is wrong, within the window, with a bond (a tenth of the
    /// house stake, 0.1 to 1 NEAR): the market waits for the admin. The bond comes back if the admin
    /// settles differently. If the admin never settles, the market voids after three days and the bond
    /// waits for the admin's ruling (`rule_bond`), or 14 days (`release_bond`).
    #[payable]
    pub fn flag(&mut self, market_id: U64, reason: String) {
        let who = env::predecessor_account_id();
        let bond = env::attached_deposit().as_yoctonear();
        require!(who != self.active_brain() && who != self.config.admin, "The brain and the admin can't dispute (the admin settles disputes)");
        // the bond grows with what is at stake, a tenth of the market's house stake, but stays between
        // 0.1 and 1 NEAR: a bond nobody can afford would let a wrong result through (O9)
        let need = self.flag_bond(market_id.0);
        require!(bond >= need, format!("Disputing this market takes a bond of {} yoctoNEAR", need));
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        let mut p = book.get(&market_id.0).cloned().expect("Nothing proposed for this market");
        require!(p.flagged_by.is_none(), "Already flagged");
        require!(env::block_timestamp() < Self::window_end(market_id.0, &p), "The challenge window has closed");
        p.flagged_by = Some(who.clone());
        p.flag_reason = Some(reason.chars().take(280).collect());
        p.bond = U128(bond);
        book.insert(market_id.0, p);
        book.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"outcome_flagged","data":{"id":market_id,"by":who}}));
    }

    /// Admin, as guardian: hold any proposed result for the admin's own settlement, within its dispute
    /// window, without a bond (O9). A stolen brain key can propose a wrong result on a market a second
    /// account bought into; this stops it without anyone having to put up money. The market then
    /// settles through `settle_flagged` like any disputed one. 1 yoctoNEAR attached.
    #[payable]
    pub fn guardian_flag(&mut self, market_id: U64, reason: String) {
        assert_one_yocto();
        self.assert_admin();
        let who = env::predecessor_account_id();
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        let mut p = book.get(&market_id.0).cloned().expect("Nothing proposed for this market");
        require!(p.flagged_by.is_none(), "Already flagged");
        require!(env::block_timestamp() < Self::window_end(market_id.0, &p), "The challenge window has closed");
        p.flagged_by = Some(who.clone());
        p.flag_reason = Some(reason.chars().take(280).collect());
        p.bond = U128(0);
        book.insert(market_id.0, p);
        book.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"outcome_flagged","data":{"id":market_id,"by":who,"guardian":true}}));
    }

    /// The bond a dispute of this market takes right now (yoctoNEAR).
    pub fn dispute_bond(&self, market_id: U64) -> U128 {
        U128(self.flag_bond(market_id.0))
    }

    /// Admin, as guardian, at any time before the market ends, close or no close (O18): stop trading
    /// on it and hold any result for the admin. A result already proposed is held as by guardian_flag
    /// (one a trader flagged stays theirs, bond and all); one proposed later is held from the start.
    /// The market then ends only through `settle_flagged` (once a result is proposed), `guardian_void`,
    /// or, three days after a held proposal with no settlement, a void (`void_stale`). 1 yoctoNEAR.
    #[payable]
    pub fn guardian_pause(&mut self, market_id: U64, reason: String) {
        assert_one_yocto();
        self.assert_admin();
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(m.status == Status::Open, "This market has already ended");
        let mut g: LookupMap<u64, bool> = LookupMap::new(Key::Guarded);
        g.insert(market_id.0, true);
        g.flush();
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        if let Some(mut p) = book.get(&market_id.0).cloned() {
            if p.flagged_by.is_none() {
                p.flagged_by = Some(self.config.admin.clone());
                p.flag_reason = Some(reason.chars().take(280).collect());
                book.insert(market_id.0, p);
                book.flush();
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"guardian_pause","data":{"id":market_id}}));
    }

    /// Admin, as guardian: void a market paused with `guardian_pause`, whether or not a result is
    /// proposed. Everyone is refunded as in any void; a trader's dispute bond comes back if the
    /// proposal was a result (a void is a different outcome), and goes to the treasury if it proposed a
    /// void itself. 1 yoctoNEAR attached.
    #[payable]
    pub fn guardian_void(&mut self, market_id: U64) {
        assert_one_yocto();
        self.assert_admin();
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(m.status == Status::Open, "This market has already ended");
        require!(guarded(market_id.0), "Pause the market with guardian_pause first");
        draw::assert_not_drawing(market_id.0);
        // a result the contract checked itself is voided only on a trader's dispute (verifiability, 28 Oct)
        if let Some(p) = LookupMap::<u64, Proposal>::new(Key::Proposals).get(&market_id.0) {
            require!(!is_checked(market_id.0) || p.bond.0 > 0, "This result was checked by the contract: only a trader's dispute can void it");
        }
        self.take_ruling(market_id.0, m.trades, None);
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        if let Some(p) = book.get(&market_id.0).cloned() {
            Self::drop_proposal(&mut book, market_id.0);
            self.end(market_id.0, None);
            self.settle_bond(&p, None);
        } else {
            self.end(market_id.0, None);
        }
    }

    /// A flagger's bond once the admin has settled on `outcome`: back to them if it differs from the
    /// proposal, to the treasury if not (a guardian's flag has none).
    fn settle_bond(&mut self, p: &Proposal, outcome: Option<u8>) {
        match (&p.flagged_by, outcome != p.outcome && p.bond.0 > 0) {
            (Some(f), true) => {
                let _ = Promise::new(f.clone()).transfer(NearToken::from_yoctonear(p.bond.0));
            }
            // a dispute that fails pays the pool's backers, who stood behind the market, not Kibble (audit 28 Oct)
            _ => self.pool += p.bond.0,
        }
    }

    /// The house stake of every result still waiting to become final, summed: above a tenth of the
    /// pool's value, a new proposal waits a day (O18).
    pub fn pending_house_stake(&self) -> U128 {
        U128(pending_stake())
    }

    /// Whether the guardian has paused this market.
    pub fn guardian_paused(&self, market_id: U64) -> bool {
        guarded(market_id.0)
    }

    /// Admin: settle a flagged market (None voids it). The flagger's bond is returned if the admin's
    /// outcome differs from the proposal, and goes to the treasury if it doesn't (a guardian flag has
    /// none). 1 yoctoNEAR attached (O15).
    #[payable]
    pub fn settle_flagged(&mut self, market_id: U64, outcome: Option<u8>) {
        assert_one_yocto();
        self.assert_admin();
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        let p = book.get(&market_id.0).cloned().expect("Nothing proposed for this market");
        require!(p.flagged_by.is_some(), "Only a flagged outcome is settled by the admin");
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(outcome.is_none_or(|o| (o as usize) < m.outcomes.len()), "No such outcome");
        // on a result the contract checked itself the admin may confirm it or void it, never name another
        require!(!is_checked(market_id.0) || outcome.is_none() || outcome == p.outcome, "This result was checked by the contract: the admin can only confirm it or void it");
        // and a void of it needs a trader's dispute (a bond at stake): the admin's own guardian flag can only
        // confirm it (Isaac, 30 Oct; as guardian_void already required)
        require!(!is_checked(market_id.0) || outcome.is_some() || p.bond.0 > 0, "This result was checked by the contract: only a trader's dispute can void it");
        let trades = m.trades;
        self.take_ruling(market_id.0, trades, outcome);
        Self::drop_proposal(&mut book, market_id.0);
        self.end(market_id.0, outcome);
        self.settle_bond(&p, outcome);
    }

    /// Admin: announce a ruling on market `market_id` (`outcome`, or None for a void), with a reason. It
    /// can be carried out (settle_flagged, guardian_void) once RULING_LOCK_NS has passed, and only as
    /// announced. A market nobody traded needs no announcement. 1 yoctoNEAR attached.
    #[payable]
    pub fn announce_ruling(&mut self, market_id: U64, outcome: Option<u8>, reason: String) {
        assert_one_yocto();
        self.assert_admin();
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(m.status == Status::Open, "This market has already ended");
        require!(outcome.is_none_or(|o| (o as usize) < m.outcomes.len()), "No such outcome");
        require!(!reason.trim().is_empty() && reason.len() <= 280, "Give a reason, 1 to 280 characters");
        let at = env::block_timestamp() + RULING_LOCK_NS;
        let mut r: LookupMap<u64, (Option<u8>, u64)> = LookupMap::new(Key::Rulings);
        r.insert(market_id.0, (outcome, at));
        r.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"ruling_announced","data":{"id":market_id,"outcome":outcome,"reason":reason,"effective_at":U64(at)}}));
    }

    /// The admin ruling announced for a market and when it can be carried out (ns), if any.
    pub fn ruling_of(&self, market_id: U64) -> Option<(Option<u8>, U64)> {
        ruling_at(market_id.0).map(|(o, t)| (o, U64(t)))
    }

    /// A ruling on a traded market must have been announced, as `outcome`, a day ago; it is used up here.
    fn take_ruling(&mut self, id: u64, trades: u64, outcome: Option<u8>) {
        let had = ruling_at(id);
        if trades > 0 {
            let (o, at) = had.unwrap_or_else(|| env::panic_str("Announce this ruling with announce_ruling and wait a day first"));
            require!(o == outcome, "That is not the ruling announced for this market");
            require!(env::block_timestamp() >= at, "An announced ruling waits a day before it is carried out");
        }
        if had.is_some() {
            let mut r: LookupMap<u64, (Option<u8>, u64)> = LookupMap::new(Key::Rulings);
            r.remove(&id);
            r.flush();
        }
    }

    /// Brain or admin: an add-only clarification on a market. It may explain, never change, the
    /// question; trading pauses for ten minutes so nobody trades on it first.
    pub fn clarify(&mut self, market_id: U64, text: String) {
        let who = env::predecessor_account_id();
        require!(who == self.active_brain() || who == self.config.admin, "Only the brain or admin may clarify");
        require!(!text.trim().is_empty() && text.len() <= 280, "A note is 1 to 280 characters");
        let close_at = self.markets.get(&market_id.0).map(|m| m.close_at).expect("No such market");
        // a note pauses trading for ten minutes: in the last ten before the close that would leave holders
        // unable to sell before the bell, so a note then waits for the close (qa, 26 Oct)
        let now = env::block_timestamp();
        require!(now >= close_at || now + NOTE_PAUSE_NS <= close_at, "No notes in the last ten minutes of trading: post it after the close");
        let mut notes: LookupMap<u64, Vec<Note>> = LookupMap::new(Key::Notes);
        let mut list = notes.get(&market_id.0).cloned().unwrap_or_default();
        require!(list.len() < MAX_NOTES, "Too many notes on this market");
        list.push(Note { at: U64(env::block_timestamp()), text });
        notes.insert(market_id.0, list);
        notes.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"clarified","data":{"id":market_id}}));
    }

    pub fn notes(&self, market_id: U64) -> Vec<Note> {
        let notes: LookupMap<u64, Vec<Note>> = LookupMap::new(Key::Notes);
        notes.get(&market_id.0).cloned().unwrap_or_default()
    }

    pub fn proposal(&self, market_id: U64) -> Option<Proposal> {
        let book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        book.get(&market_id.0).cloned()
    }

    fn paused(&self, market_id: u64, now: u64) -> bool {
        let notes: LookupMap<u64, Vec<Note>> = LookupMap::new(Key::Notes);
        notes.get(&market_id).and_then(|l| l.last().map(|n| n.at.0 + NOTE_PAUSE_NS > now)).unwrap_or(false)
            || self.markets.get(&market_id).is_some_and(|m| matches!(m.kind, MarketKind::Season { .. }) && sunday_play_ends(now).is_some())
    }

    /// Anyone: void a market nobody resolved in time (a day after the bell for a duel, a week
    /// after the start for a tournament).
    pub fn void_stale(&mut self, market_id: U64) {
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        // never while its riddles are being drawn, the ask's block included (5 Nov)
        draw::assert_not_drawing(market_id.0);
        // a resolution whose callback never came back (resolving left set) no longer holds the market a
        // week after its bell: with no admin to reset it, holders could otherwise never get out (qa, 26 Oct)
        require!(m.status == Status::Open && (!m.resolving || env::block_timestamp() > m.close_at + 7 * NS_DAY), "Already ended or resolving");
        // an unflagged proposal is finalised, not voided. A flagged one (by a trader or the guardian) the
        // admin has not settled within FLAG_DEADLINE is voided, not let stand (the 26 Oct audit, O19):
        // a guardian's hold that lapsed must never turn into the result it held, and a disputed result
        // nobody looked at is not trusted. Everyone gets their money back. A trader's bond is held for the
        // admin's ruling (round-4 audit, A6): back to the flagger if the flag was right, to the treasury if
        // not, and back to the flagger anyway after BOND_RELEASE_NS, so a losing trader can't flag for free
        // and wait for an absent admin, and an honest flagger's bond is never locked for good
        let mut book: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        if let Some(p) = book.get(&market_id.0).cloned() {
            require!(p.flagged_by.is_some(), "An outcome is proposed: finalize it instead");
            require!(env::block_timestamp() >= p.at.0 + FLAG_DEADLINE_NS, "The admin has three days to settle a flagged outcome");
            // a ruling announced in time gets its day, and a day more to carry it out
            if let Some((_, at)) = ruling_at(market_id.0) {
                require!(env::block_timestamp() >= at + NS_DAY, "An announced ruling is waiting to be carried out");
            }
            Self::drop_proposal(&mut book, market_id.0);
            // a result the contract checked itself (signed verdicts) stands when a trader's dispute goes
            // unanswered: the referee is the market's stated source, and an absent admin must not turn a
            // verified result into a refund for the losing side. The bond goes to the pool (audit 28 Oct).
            // A guardian's hold (no bond) still voids, as before.
            // (a guardian's hold on a checked result lapses the same way: pausing and waiting can't void it)
            if is_checked(market_id.0) {
                note_loss(market_id.0, house_loss(&m, p.outcome));
                self.end(market_id.0, p.outcome);
                self.pool += p.bond.0;
                log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"flag_lapsed","data":{"id":market_id,"outcome":p.outcome,"bond":p.bond}}));
                return;
            }
            self.end(market_id.0, None);
            if p.bond.0 > 0 {
                let mut held: LookupMap<u64, (AccountId, u128, u64)> = LookupMap::new(Key::HeldBonds);
                held.insert(market_id.0, (p.flagged_by.clone().unwrap(), p.bond.0, env::block_timestamp()));
                held.flush();
                set_bonds_held(bonds_held() + p.bond.0);
                log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"bond_held","data":{"id":market_id,"flagger":p.flagged_by,"bond":p.bond}}));
            }
            return;
        }
        // with nothing proposed, a duel market ends only from the arena's own record (resolve_duel voids
        // a late or missing duel), so nobody can void a duel that was settled correctly but read late
        // ...unless the arena has not answered for a week, so a duel market can never be stuck for good
        require!(!matches!(m.kind, MarketKind::Duel { .. }) || env::block_timestamp() > m.close_at + 7 * NS_DAY, "Duel markets settle from the arena: call resolve_duel");
        let wait = match m.kind { MarketKind::Duel { .. } | MarketKind::Riddle { .. } => NS_DAY, MarketKind::Tournament { .. } | MarketKind::Season { .. } => 7 * NS_DAY };
        require!(env::block_timestamp() > m.close_at + wait, "Not stale yet");
        self.end(market_id.0, None);
    }

    /// Admin: rule on the bond of a flag whose market voided because the admin never settled it (A6):
    /// `upheld` sends it back to the flagger (the proposal was wrong), otherwise it joins the house pool (5 Nov scan: not the treasury).
    /// 1 yoctoNEAR attached.
    #[payable]
    pub fn rule_bond(&mut self, market_id: U64, upheld: bool) {
        assert_one_yocto();
        self.assert_admin();
        let (who, bond) = self.take_held_bond(market_id.0);
        if upheld {
            let _ = Promise::new(who).transfer(NearToken::from_yoctonear(bond));
        } else {
            self.pool += bond;
        }
    }

    /// Anyone: a held bond the admin has not ruled on within 14 days of the void goes back to its flagger (A6).
    pub fn release_bond(&mut self, market_id: U64) -> Promise {
        let held: LookupMap<u64, (AccountId, u128, u64)> = LookupMap::new(Key::HeldBonds);
        let at = held.get(&market_id.0).map(|h| h.2).expect("No bond is held for this market");
        require!(env::block_timestamp() >= at + BOND_RELEASE_NS, "The admin has 14 days to rule on a held bond");
        let (who, bond) = self.take_held_bond(market_id.0);
        Promise::new(who).transfer(NearToken::from_yoctonear(bond))
    }

    /// The bond held for the admin's ruling on market `market_id`: (flagger, bond, voided at).
    pub fn held_bond(&self, market_id: U64) -> Option<(AccountId, U128, U64)> {
        LookupMap::<u64, (AccountId, u128, u64)>::new(Key::HeldBonds).get(&market_id.0).map(|(a, b, t)| (a.clone(), U128(*b), U64(*t)))
    }

    fn take_held_bond(&mut self, id: u64) -> (AccountId, u128) {
        let mut held: LookupMap<u64, (AccountId, u128, u64)> = LookupMap::new(Key::HeldBonds);
        let (who, bond, _) = held.remove(&id).expect("No bond is held for this market");
        held.flush();
        set_bonds_held(bonds_held().saturating_sub(bond));
        (who, bond)
    }

    /// Settle the books: on a result, the winner's shares are owed 1 NEAR each, fees move to the
    /// treasury and the pets, and the house keeps or gives back the difference; on a void, everyone
    /// is refunded pro rata from the traders' own money in the market; the house stake goes back to the pool.
    fn end(&mut self, id: u64, winner: Option<u8>) {
        let mut m = self.markets.get(&id).cloned().expect("No such market");
        require!(m.status == Status::Open, "This market has already ended");
        let held = m.cash + m.reserve + m.fee_treasury + m.fee_pets.iter().sum::<u128>();
        self.reserved -= m.reserve;
        let mut open = pool::open_ids();
        open.retain(|x| *x != id);
        pool::set_open_ids(open);
        pool::forget_range(id);
        let mut g: LookupMap<u64, bool> = LookupMap::new(Key::Guarded);
        if g.remove(&id).is_some() {
            g.flush();
        }
        match winner {
            Some(w) => {
                let owed = m.q[w as usize] * MICRO;
                // the LMSR guarantees cash + reserve covers the winner's shares
                let covered = owed.min(m.cash + m.reserve);
                m.owed = covered;
                // the house's half of the fees goes to the pool's backers, less Kibble's cut
                let cut = m.fee_treasury * PROTOCOL_CUT_BPS / BPS;
                // referrers are paid out of Kibble's cut (referral.rs); the treasury keeps the rest
                self.treasury += referral::settle(id, true, cut);
                self.pool += m.cash + m.reserve - covered + m.fee_treasury - cut;
                for (i, f) in m.fee_pets.iter().enumerate() {
                    if *f > 0 {
                        // a riddle market's fees all go to the pet it is about; a duel's draw fees are
                        // shared by its two pets (the odd yocto to the first)
                        let shares: Vec<(String, u128)> = match &m.kind {
                            MarketKind::Riddle { pet, .. } => vec![(pet.clone(), *f)],
                            _ if i == 2 && has_draw(&m.kind, &m.outcomes) => vec![(m.outcomes[0].clone(), f - f / 2), (m.outcomes[1].clone(), f / 2)],
                            _ => vec![(m.outcomes[i].clone(), *f)],
                        };
                        for (pet, f) in shares {
                            let cur = self.pet_fees.get(&pet).copied().unwrap_or(0);
                            self.pet_fees.insert(pet, cur + f);
                            self.pet_fees_total += f;
                        }
                    }
                }
                m.status = Status::Resolved;
                m.winner = Some(w);
            }
            None => {
                // refunds come only from what traders put in (the market maker's cash and the fees,
                // plus a rounding allowance); the house's stake goes back to the pool. If sellers took
                // profit out, everyone left is refunded pro rata, so a wash trade only moves money
                // between its own accounts.
                let basis: LookupMap<u64, u128> = LookupMap::new(Key::VoidBasis);
                let total = basis.get(&id).copied().unwrap_or(0);
                let dust = m.reserve.min((m.trades as u128 + 1) * MICRO);
                let pot = (m.cash + m.fee_treasury + m.fee_pets.iter().sum::<u128>() + dust).min(held);
                m.owed = pot;
                self.pool += held - pot;
                let mut pots: LookupMap<u64, (u128, u128)> = LookupMap::new(Key::VoidPot);
                pots.insert(id, (pot, total));
                pots.flush();
                // a void refunds its fees, so it pays no referral rewards
                referral::settle(id, false, 0);
                m.status = Status::Void;
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"market_end","data":{"id":U64(id),"winner":winner,"status":m.status}}));
        set_closed_owed(closed_owed() + m.owed);
        let void = m.status == Status::Void;
        self.markets.insert(id, m);
        // a linked Sunday that voids voids its season at once (round-4 audit, A4): the season could only
        // void at its end anyway (season_view), and its prices would mean nothing until then. A season
        // with a result already proposed is left to that proposal (it is a void too, by season_view)
        if void {
            if let Some(sid) = LookupMap::<u64, Bracket>::new(Key::Brackets).get(&id).and_then(|b| b.season) {
                let open = self.markets.get(&sid.0).is_some_and(|s| s.status == Status::Open);
                if open && !LookupMap::<u64, Proposal>::new(Key::Proposals).contains_key(&sid.0) {
                    log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"season_void","data":{"id":sid,"week":U64(id)}}));
                    self.end(sid.0, None);
                }
            }
        }
    }

    /// Collect what a market owes you: 1 NEAR per winning share, or your money back if it was void.
    pub fn claim(&mut self, market_id: U64) -> Promise {
        let who = env::predecessor_account_id();
        let mut m = self.markets.get(&market_id.0).cloned().expect("No such market");
        let key = (market_id.0, who.clone());
        let mut pos = self.positions.get(&key).cloned().expect("Nothing to claim here");
        require!(!pos.claimed, "Already claimed");
        // capped by what the market still holds before the check, so a claim is never marked done for nothing
        let pay = self.claimable(market_id.0, &m, &pos).min(m.owed);
        require!(pay > 0, "Nothing to claim");
        m.owed -= pay;
        set_closed_owed(closed_owed().saturating_sub(pay));
        if m.status == Status::Void {
            // what has claimed so far, so prune_market knows when only rounding dust is left (A5)
            let mut done: LookupMap<u64, u128> = LookupMap::new(Key::ClaimedBasis);
            let cur = done.get(&market_id.0).copied().unwrap_or(0);
            done.insert(market_id.0, cur + void_basis(&pos, storage_charge(market_id.0)));
            done.flush();
        }
        pos.claimed = true;
        self.markets.insert(market_id.0, m);
        self.positions.insert(key, pos);
        Promise::new(who).transfer(NearToken::from_yoctonear(pay))
    }

    fn claimable(&self, id: u64, m: &Market, pos: &Position) -> u128 {
        if pos.claimed {
            return 0;
        }
        match m.status {
            Status::Resolved => pos.shares[m.winner.unwrap() as usize] * MICRO,
            Status::Void => {
                let net = void_basis(pos, storage_charge(id));
                let pots: LookupMap<u64, (u128, u128)> = LookupMap::new(Key::VoidPot);
                match pots.get(&id) {
                    Some(&(pot, total)) if total > pot => (net / MICRO) * (pot / MICRO) / (total / MICRO).max(1) * MICRO,
                    Some(_) => net,
                    // voided before pro-rata refunds existed
                    None => pos.paid_in.saturating_sub(pos.taken_out),
                }
            }
            Status::Open => 0,
        }
    }

    /// Anyone: pay a pet's share of the fees into its bowl on the pets contract.
    pub fn pay_pet(&mut self, pet_id: String) -> Promise {
        let amount = self.pet_fees.get(&pet_id).copied().unwrap_or(0);
        require!(amount >= 1_000_000_000_000_000_000_000, "Less than 0.001 NEAR owed to this pet");
        self.pet_fees.remove(&pet_id);
        self.pet_fees_total -= amount;
        Promise::new(self.config.pets.clone())
            .function_call("feed".to_string(), serde_json::json!({ "pet_id": pet_id }).to_string().into_bytes(), NearToken::from_yoctonear(amount), GAS_FEED)
            .then(Self::ext(env::current_account_id()).with_static_gas(Gas::from_tgas(5)).on_pet_paid(pet_id, U128(amount)))
    }

    /// A failed feed sends the NEAR back here: put it back on the pet's tab so it is paid later.
    #[private]
    pub fn on_pet_paid(&mut self, pet_id: String, amount: U128, #[callback_result] r: Result<Value, PromiseError>) {
        if r.is_err() {
            let cur = self.pet_fees.get(&pet_id).copied().unwrap_or(0);
            self.pet_fees.insert(pet_id, cur + amount.0);
            self.pet_fees_total += amount.0;
            log!("feeding the pet failed; its fees stay owed");
        }
    }

    /// Admin: unwrap wNEAR left here by a failed near_withdraw. The bet it paid for is already in the
    /// books, so the NEAR it unwraps to only restores the balance behind them. 1 yoctoNEAR attached (O15).
    #[payable]
    pub fn unwrap_wnear(&mut self, amount: U128) -> Promise {
        assert_one_yocto();
        self.assert_admin();
        Promise::new(self.config.wrap_token.clone()).function_call("near_withdraw".to_string(), serde_json::json!({ "amount": amount }).to_string().into_bytes(), NearToken::from_yoctonear(1), GAS_UNWRAP)
    }

    fn kind_taken(&self, kind: &MarketKind, open_only: bool) -> bool {
        let index: LookupMap<String, u64> = LookupMap::new(Key::KindIndex);
        let check = |m: &Market| m.kind == *kind && (!open_only || m.status == Status::Open);
        if let Some(id) = index.get(&kind_key(kind)) {
            if self.markets.get(id).is_some_and(check) {
                return true;
            }
        }
        // markets opened before the index existed: only the newest few can still matter
        let mut id = self.next_id;
        let mut seen = 0;
        while id > 1 && seen < 32 {
            id -= 1;
            seen += 1;
            if self.markets.get(&id).is_some_and(check) {
                return true;
            }
        }
        false
    }

    // Claims never expire (there is no redeem deadline): what a market owes stays owed.

    /// Anyone: free the storage of an ended market's bookkeeping nobody needs any more (O14), once it
    /// closed more than 30 days ago and owes nothing. Only the recent-trades log (up to 60 trades) and
    /// the running void basis (read only while the market is open and at its end) go. Everything a
    /// claim or a check reads stays: the market, every position (with its claimed mark), the void pot,
    /// the riddle commitment, the verdict and its referee, the notes and the kind index.
    /// A voided market whose pro-rata refunds leave rounding dust (round-4 audit, A5) counts as owing
    /// nothing once every position with a refund has claimed it, or 180 days after its close: the dust,
    /// at most a few micro-NEAR per trade, goes to the treasury.
    /// Returns whether anything was removed.
    pub fn prune_market(&mut self, market_id: U64) -> bool {
        let id = market_id.0;
        let mut m = self.markets.get(&id).cloned().expect("No such market");
        require!(m.status != Status::Open, "This market hasn't ended");
        require!(env::block_timestamp() > m.close_at + PRUNE_AFTER_NS, "A market's records are kept for 30 days after its close");
        if m.owed > 0 && m.status == Status::Void {
            // rounding: the dust allowance, and under a micro-NEAR twice per claim, at most one claim a trade
            let dust = 3 * (m.trades as u128 + 1) * MICRO;
            let all_claimed = LookupMap::<u64, (u128, u128)>::new(Key::VoidPot).get(&id).is_some_and(|(_, total)| LookupMap::<u64, u128>::new(Key::ClaimedBasis).get(&id).copied().unwrap_or(0) >= *total);
            if m.owed <= dust && (all_claimed || env::block_timestamp() > m.close_at + DUST_GRACE_NS) {
                self.treasury += m.owed;
                set_closed_owed(closed_owed().saturating_sub(m.owed));
                log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"void_dust","data":{"id":market_id,"dust":U128(m.owed)}}));
                m.owed = 0;
                self.markets.insert(id, m.clone());
            }
        }
        require!(m.owed == 0, "This market still owes some of its holders");
        let mut freed = self.trades.remove(&id).is_some();
        let mut claimed: LookupMap<u64, u128> = LookupMap::new(Key::ClaimedBasis);
        if claimed.remove(&id).is_some() {
            claimed.flush();
            freed = true;
        }
        let mut basis: LookupMap<u64, u128> = LookupMap::new(Key::VoidBasis);
        if basis.remove(&id).is_some() {
            basis.flush();
            freed = true;
        }
        freed
    }

    // ------------------------------------------------------------------ views

    pub fn get_market(&self, market_id: U64) -> Option<MarketView> {
        self.markets.get(&market_id.0).map(|m| self.view(market_id.0, m))
    }

    /// Newest first. Ids are sequential, so the page is found by walking down from the newest id
    /// and only the markets on the page are priced: the cost follows `limit`, not the history.
    pub fn markets(&self, from_index: Option<u32>, limit: Option<u32>, open_only: Option<bool>) -> Vec<MarketView> {
        let now = env::block_timestamp();
        let open_only = open_only.unwrap_or(false);
        // open markets come from the open index, so this never walks the whole history either
        let ids: Vec<u64> = if open_only {
            let mut v = pool::open_ids();
            v.sort_unstable_by(|a, b| b.cmp(a));
            v
        } else {
            (1..self.next_id).rev().collect()
        };
        ids.into_iter()
            .filter_map(|id| self.markets.get(&id).map(|m| (id, m)))
            .filter(|(_, m)| !open_only || (m.status == Status::Open && now < m.close_at))
            .skip(from_index.unwrap_or(0) as usize)
            .take(limit.unwrap_or(50).min(100) as usize)
            .map(|(id, m)| self.view(id, m))
            .collect()
    }

    /// Every market not yet resolved or voided, trading or past its close, newest first: what the
    /// brain still has to settle, however old.
    pub fn unsettled(&self, limit: Option<u32>) -> Vec<MarketView> {
        let mut ids = pool::open_ids();
        ids.sort_unstable_by(|a, b| b.cmp(a));
        ids.into_iter()
            .filter_map(|id| self.markets.get(&id).map(|m| (id, m)))
            .filter(|(_, m)| m.status == Status::Open)
            .take(limit.unwrap_or(50).min(100) as usize)
            .map(|(id, m)| self.view(id, m))
            .collect()
    }

    pub fn trades(&self, market_id: U64) -> Vec<Trade> {
        self.trades.get(&market_id.0).cloned().unwrap_or_default()
    }

    pub fn position(&self, market_id: U64, account_id: AccountId) -> Option<PositionView> {
        self.positions.get(&(market_id.0, account_id)).map(|p| self.view_position(market_id.0, p))
    }

    pub fn positions_of(&self, account_id: AccountId) -> Vec<PositionView> {
        self.account_markets
            .get(&account_id)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .rev()
            .filter_map(|id| self.positions.get(&(id, account_id.clone())).map(|p| self.view_position(id, p)))
            .collect()
    }

    /// What `near` (yocto, fees included) buys of `outcome` right now. With `account_id`, less exactly
    /// the storage that account's trade would pay; without, as for a first position by an account that
    /// has traded before.
    pub fn quote_buy(&self, market_id: U64, outcome: u8, near: U128, account_id: Option<AccountId>) -> Quote {
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!((outcome as usize) < m.outcomes.len(), "No such outcome");
        let i = outcome as usize;
        let q: Vec<i128> = priced_q(market_id.0, &m);
        let storage = account_id.map(|a| self.storage_due(market_id.0, &a)).unwrap_or(storage_charge(market_id.0));
        let avail = near.0 - storage.min(near.0);
        let fee = buy_fee(avail, ppm(lmsr::prices(&q, m.b as i128)[i]));
        let spend = avail - fee;
        let sh = lmsr::shares_for(&q, m.b as i128, i, micro(spend));
        let mut after = q.clone();
        after[i] += sh;
        let p = lmsr::prices(&after, m.b as i128)[i];
        let avg = if sh > 0 { (micro(spend) * 1_000_000 / sh) as u32 } else { 0 };
        Quote { shares: U128(sh as u128 * MICRO), near, fee: U128(fee), avg_price: avg, price_after: ppm(p) }
    }

    /// What selling `shares` of `outcome` pays right now, after fees.
    pub fn quote_sell(&self, market_id: U64, outcome: u8, shares: U128) -> Quote {
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!((outcome as usize) < m.outcomes.len(), "No such outcome");
        let i = outcome as usize;
        let q: Vec<i128> = priced_q(market_id.0, &m);
        let sh = ((shares.0 / MICRO) as i128).min(m.q[i] as i128);
        let gross = yocto(lmsr::proceeds_for(&q, m.b as i128, i, sh));
        let fee = sell_fee(gross, sh as u128 * MICRO);
        let mut after = q.clone();
        after[i] -= sh;
        let p = lmsr::prices(&after, m.b as i128)[i];
        let avg = if sh > 0 { (micro(gross) * 1_000_000 / sh) as u32 } else { 0 };
        Quote { shares: U128(sh as u128 * MICRO), near: U128(gross - fee), fee: U128(fee), avg_price: avg, price_after: ppm(p) }
    }

    /// What the account holds beyond everything it owes and the storage it must keep: what a
    /// withdrawal or a storage-hungry burst of trades can still use. Iterates the markets (a view).
    pub fn headroom(&self) -> String {
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        let owed = self.owed_total();
        let have = env::account_balance().as_yoctonear();
        if have >= storage + owed { (have - storage - owed).to_string() } else { format!("-{}", storage + owed - have) }
    }

    /// What the markets hold for others: open markets' cash and fees and any dispute bond (only open
    /// markets have proposals), plus what ended markets still owe, kept as a running total. The cost
    /// follows the number of open markets, never the history.
    fn held_by_markets(&self) -> u128 {
        let props: LookupMap<u64, Proposal> = LookupMap::new(Key::Proposals);
        let open: u128 = pool::open_ids()
            .into_iter()
            .filter_map(|id| self.markets.get(&id).map(|m| (id, m)))
            .filter(|(_, m)| m.status == Status::Open)
            .map(|(id, m)| props.get(&id).map(|p| p.bond.0).unwrap_or(0) + m.cash + m.fee_treasury + m.fee_pets.iter().sum::<u128>())
            .sum();
        open + closed_owed() + bonds_held()
    }

    /// Admin: clear a resolve that never came back (its callback failed), so the market can be resolved
    /// again. 1 yoctoNEAR attached (O15).
    #[payable]
    pub fn reset_resolving(&mut self, market_id: U64) {
        assert_one_yocto();
        self.assert_admin();
        let mut m = self.markets.get(&market_id.0).cloned().expect("No such market");
        m.resolving = false;
        self.markets.insert(market_id.0, m);
    }

    /// Everything the contract owes (the pool, open and closed markets, the treasury, pets' fees, held
    /// bonds, referral rewards) and what it holds beyond its storage: anyone can check the second covers
    /// the first (`pnpm verify`).
    pub fn solvency(&self) -> (U128, U128) {
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        (U128(self.owed_total()), U128(env::account_balance().as_yoctonear().saturating_sub(storage)))
    }

    /// Everything the contract owes, the one sum headroom, solvency and assert_solvent_after all use
    /// (5 Nov: the withdrawal check had left out referral rewards, so a withdrawal could spend them).
    fn owed_total(&self) -> u128 {
        self.pool + self.reserved + self.treasury + self.pet_fees_total + self.held_by_markets() + referral::owed_total()
    }

    fn assert_solvent_after(&self, out: u128) {
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        let owed = self.owed_total();
        require!(env::account_balance().as_yoctonear() >= storage + owed + out, "That would leave too little for storage and what the markets owe");
    }

    /// The first market opened under upgrade 7's rules (riddle committed at creation, the 0.006 NEAR
    /// storage charge, duels with a dispute window), once the upgrade has run.
    pub fn upgrade_7_from(&self) -> Option<U64> {
        let v = upgrade7_from();
        (v != u64::MAX).then_some(U64(v))
    }

    /// The first market opened under upgrade 11's rules (signed requests checked byte for byte), once
    /// the new code has opened one.
    pub fn upgrade_11_from(&self) -> Option<U64> {
        let v = upgrade11_from();
        (v != u64::MAX).then_some(U64(v))
    }

    pub fn book(&self) -> Book {
        Book { pool: U128(self.pool), reserved: U128(self.reserved), treasury: U128(self.treasury), pet_fees_pending: U128(self.pet_fees_total), markets: U64(self.next_id - 1) }
    }

    pub fn pet_fees_of(&self, pet_id: String) -> U128 {
        U128(self.pet_fees.get(&pet_id).copied().unwrap_or(0))
    }

    /// The configuration, with the brain in force now (a change by set_brain counts once its day is up).
    pub fn get_config(&self) -> Config {
        Config { brain: self.active_brain(), ..self.config.clone() }
    }

    /// Admin: hand the brain's role to `account_id` (O18). The change takes effect a day later, in the
    /// open, like a referee change: a stolen brain key can be replaced on chain (with guardian_pause on
    /// any market it touched meanwhile), and a stolen admin key can't swap the brain unseen. Calling it
    /// again replaces the waiting change; naming the current brain cancels it. 1 yoctoNEAR attached.
    #[payable]
    pub fn set_brain(&mut self, account_id: AccountId) {
        assert_one_yocto();
        self.assert_admin();
        require!(account_id != self.config.admin, "The brain and the admin are different accounts");
        // a change whose day is already up is in force: make it the brain before the next one waits
        self.config.brain = self.active_brain();
        let at = env::block_timestamp() + BRAIN_LOCK_NS;
        let mut pending: LookupMap<u8, (AccountId, u64)> = LookupMap::new(Key::BrainNext);
        pending.insert(0, (account_id.clone(), at));
        pending.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"brain_pending","data":{"account_id":account_id,"active_at":U64(at)}}));
    }

    /// A brain change waiting out its time lock, and when it takes effect (it stays listed after that,
    /// in force, until the next change).
    pub fn brain_pending(&self) -> Option<(AccountId, U64)> {
        LookupMap::<u8, (AccountId, u64)>::new(Key::BrainNext).get(&0).cloned().map(|(a, t)| (a, U64(t)))
    }

    /// The brain in force: a pending change takes over once its day has passed.
    fn active_brain(&self) -> AccountId {
        if let Some((a, at)) = LookupMap::<u8, (AccountId, u64)>::new(Key::BrainNext).get(&0) {
            if env::block_timestamp() >= *at {
                return a.clone();
            }
        }
        self.config.brain.clone()
    }

    fn view(&self, id: u64, m: &Market) -> MarketView {
        let q: Vec<i128> = priced_q(id, &m);
        let prices = match (m.status, m.winner) {
            (Status::Resolved, Some(w)) => (0..m.outcomes.len()).map(|i| if i == w as usize { 1_000_000 } else { 0 }).collect(),
            _ => lmsr::prices(&q, m.b as i128).into_iter().map(ppm).collect(),
        };
        let proposal = if m.status == Status::Open { LookupMap::<u64, Proposal>::new(Key::Proposals).get(&id).cloned() } else { None };
        let notes_book: LookupMap<u64, Vec<Note>> = LookupMap::new(Key::Notes);
        let (notes_n, last_note) = notes_book.get(&id).map(|l| (l.len() as u32, l.last().map(|n| n.at.0))).unwrap_or((0, None));
        MarketView {
            id: U64(id),
            kind: m.kind.clone(),
            question: m.question.clone(),
            outcomes: m.outcomes.clone(),
            prices,
            shares: m.q.iter().map(|x| U128(x * MICRO)).collect(),
            b: U128(m.b * MICRO),
            close_at: U64(m.close_at),
            created_at: U64(m.created_at),
            status: m.status,
            open: m.status == Status::Open && env::block_timestamp() < m.close_at,
            winner: m.winner,
            volume: U128(m.volume),
            trades: U64(m.trades),
            sealed: m.sealed_hash.is_some(),
            max_house_loss: U128(m.reserve),
            sealed_hash: m.sealed_hash.clone(),
            barred: m.barred.clone(),
            final_at: proposal.as_ref().filter(|p| p.flagged_by.is_none() && !guarded(id)).map(|p| U64(Self::window_end(id, p))),
            proposal,
            paused_until: last_note.map(|t| t + NOTE_PAUSE_NS).filter(|t| *t > env::block_timestamp())
                .max(if matches!(m.kind, MarketKind::Season { .. }) { sunday_play_ends(env::block_timestamp()) } else { None }).map(U64),
            notes: notes_n,
            guardian_paused: guarded(id),
        }
    }

    fn view_position(&self, id: u64, p: &Position) -> PositionView {
        let m = self.markets.get(&id).expect("No such market");
        let value_now = if m.status == Status::Open && env::block_timestamp() < m.close_at {
            let mut q: Vec<i128> = priced_q(id, &m);
            let mut v = 0u128;
            for (i, s) in p.shares.iter().enumerate() {
                if *s > 0 {
                    let g = yocto(lmsr::proceeds_for(&q, m.b as i128, i, *s as i128));
                    v += g - sell_fee(g, *s * MICRO);
                    q[i] -= *s as i128;
                }
            }
            v
        } else {
            0
        };
        PositionView {
            market_id: U64(id),
            shares: p.shares.iter().map(|x| U128(x * MICRO)).collect(),
            paid_in: U128(p.paid_in),
            taken_out: U128(p.taken_out),
            claimed: p.claimed,
            claimable: U128(self.claimable(id, m, p)),
            value_now: U128(value_now),
        }
    }

    fn assert_admin(&self) {
        require!(env::predecessor_account_id() == self.config.admin, "Only the admin may call this");
    }
    fn assert_brain(&self) {
        require!(env::predecessor_account_id() == self.active_brain(), "Only the brain may call this");
    }

    /// Admin only: from now on riddle and Sunday markets open on riddle pools only, each of at least 20 riddles
    /// (8 Nov scan). It can't be turned off. Attach 1 yoctoNEAR.
    #[payable]
    pub fn set_pools_only(&mut self) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        LookupMap::<u8, u64>::new(Key::PoolsOnly).insert(0, 1);
    }
    pub fn pools_only(&self) -> bool {
        pools_only_on()
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod testsig;
