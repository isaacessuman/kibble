//! The savings jar: part of a pet's bowl, staked with a NEAR validator, earning for the pet.
//!
//! The owner moves NEAR from the bowl into savings (`save`) and asks for it back (`unsave`);
//! nothing else can. Staked NEAR sits in one staking-pool account held by this contract, so the
//! contract keeps the books per pet:
//!
//! - `principal`: NEAR the pet has staked and not asked back. `fresh` is the part staked since the
//!   last cycle began; it earns from the next cycle on, so a deposit made just before a cycle
//!   cannot take yield it did not earn.
//! - A cycle (`savings_tick`, anyone may call it): read the pool's staked balance; whatever is
//!   above principal plus queued withdrawals is yield. Split it over matured principal, add the
//!   queued withdrawals, and unstake that sum. The pool releases unstaked NEAR after four epochs
//!   (about two days); the next tick after that withdraws it and pays each pet: yield and
//!   returned savings both land in the bowl. One cycle at a time, because a new unstake would
//!   restart the pool's timer for everything already unstaked.
//! - Savings come back to the bowl, or, when the owner asks (`unsave` with `to_wallet`), to the
//!   wallet of the owner who asked, once the pool releases them. Nobody else can move them. They
//!   sell with the pet, and a pet with savings cannot be retired until they are out of the jar.
//!
//! Pages (30 Oct, replacing the 60-jar cap): every step that touches each jar runs a page of jars
//! per `savings_tick`, so the number of jars is bounded by nothing but the pool. A cycle goes
//! through these stages (`Run`, kept under its own storage key):
//!
//! 1. the pool's staked balance is read (one promise, as before); the callback only notes the
//!    yield and starts `Weighing`;
//! 2. `Weighing`: each tick sums a page of jars' matured principal (reads only);
//! 3. `Planning`: each tick fixes a page of jars' shares, now that the sum is known: the jar's
//!    yield and returned savings go into the plan (`PlanEntry`, own storage key), its fresh
//!    principal matures. The last page sets the cycle and unstakes it;
//! 4. `Waiting`: the pool's four epochs, then a tick withdraws (one promise; its callback only
//!    starts `Paying`);
//! 5. `Paying`: each tick pays a page of the plan into bowls and wallets.
//!
//! While jars are weighed and planned (a few ticks, minutes) `save`, `unsave` and retiring a pet
//! with a jar are refused, so every jar is counted once against the same totals. From the plan on,
//! each jar's amounts are fixed in it, so jars may change freely while the pool holds the cycle
//! and while it is paid, exactly as they could before pages.

use near_contract_standards::non_fungible_token::TokenId;
use near_sdk::json_types::U128;
use near_sdk::{near, AccountId, Gas};

/// The smallest deposit into a jar that already holds savings: 0.1 NEAR.
pub const MIN_SAVE: u128 = 100_000_000_000_000_000_000_000;
/// The smallest jar: a new jar opens with at least 1 NEAR, and a jar emptied part way keeps at least
/// this much (or nothing), round-4 audit P3. Since pages there is no jar limit to fill; the minimum
/// still keeps each jar worth the gas of counting and paying it. Jars opened under the old 0.1 NEAR
/// minimum keep working as they were.
pub const MIN_JAR: u128 = 1_000_000_000_000_000_000_000_000;
/// A cycle with less than this much to unstake (and nothing queued) waits: 0.001 NEAR.
pub const MIN_CYCLE: u128 = 1_000_000_000_000_000_000_000;
/// Jars handled per tick, by stage. There is no cap on the number of jars: more jars mean more
/// ticks. Measured on the built wasm with mainnet's gas parameters (30 Oct, 400 jars): weighing
/// about 0.25 Tgas a jar, planning about 0.45, paying about 0.85, and 2.0 at worst (every jar
/// cashing out to a wallet and emptying: a transfer, the jar removed, its earnings archived). So
/// a full page costs at most about 51, 48 and 81 Tgas (plus 60 Tgas attached to the unstake on
/// the last planning page) against the 300 Tgas a tick is sent with: room for trie-node charges
/// the measurement leaves out, and for longer account names.
pub const WEIGH_PAGE: u32 = 200;
pub const PLAN_PAGE: u32 = 100;
pub const PAY_PAGE: u32 = 40;
/// The staking pool releases unstaked NEAR after this many epochs.
pub const UNLOCK_EPOCHS: u64 = 4;
/// A busy flag older than this may be cleared by the admin (a callback that never came back).
pub const STUCK_NANOS: u64 = 3_600_000_000_000;
pub const DEFAULT_POOL: &str = "astro-stakers.poolv1.near";
/// rNEAR, RHEA Finance's liquid staking (7 Nov): it answers the staking-pool calls this jar uses
/// (`deposit_and_stake`, `get_account_staked_balance`, `unstake`, `withdraw`,
/// `get_account_unstaked_balance`) and stakes across its validator set. Its unstake waits four epochs,
/// sometimes more when its validators are already releasing; a withdraw tried too early fails and the
/// next tick tries again. The contract must hold rNEAR storage (`storage_deposit`) before the first
/// save, or that save's 0.00125 NEAR storage fee comes out of the stake.
pub const RNEAR_POOL: &str = "lst.rhealab.near";
pub const GAS_POOL: Gas = Gas::from_tgas(35);
pub const GAS_POOL_VIEW: Gas = Gas::from_tgas(10);
pub const GAS_SAVINGS_CALLBACK: Gas = Gas::from_tgas(25);
/// A cycle planned before pages (its `payouts` filled in, at most the old 60 jars) is still paid
/// in one callback with this much gas, as it was. Round-4 audit P2. Paged cycles' callbacks do no
/// per-jar work and get `GAS_SAVINGS_CALLBACK`.
pub const GAS_LEGACY_PAYOUT_CALLBACK: Gas = Gas::from_tgas(200);

/// One pet's savings.
#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Savings {
    /// Staked and not asked back, fresh included.
    pub principal: u128,
    /// Staked since the current cycle's yield was counted; earns from the next one.
    pub fresh: u128,
    /// Asked back, on its way to the bowl (or, for `cash_out` of it, to a wallet).
    pub withdrawing: u128,
    /// The part of `withdrawing` the owner asked to have sent to their wallet, and whose wallet.
    pub cash_out: u128,
    pub cash_to: Option<AccountId>,
    /// Yield paid into the bowl so far.
    pub earned: u128,
}

/// What one cycle will pay when the pool releases it. Since pages, `payouts` and `cash` stay empty
/// and each jar's part is in the plan (`PlanEntry`, see `savings_run` and `savings_plan`); a cycle
/// with them filled in was planned before pages and is paid the old way, in one callback.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct Cycle {
    pub amount: U128,
    pub ready_epoch: u64,
    /// (pet, yield, returned savings paid, returned savings asked): paid falls short of asked only
    /// by the pool's rounding, a few yocto at most
    pub payouts: Vec<(TokenId, U128, U128, U128)>,
    /// (pet, wallet, amount): returned savings that go to a wallet instead of the bowl
    pub cash: Vec<(TokenId, AccountId, U128)>,
    /// false until the pool confirmed the unstake
    pub unstaked: bool,
}

/// The contract-wide book.
#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct SavingsBook {
    pub pool: AccountId,
    /// Sum of every pet's principal (fresh included): what should sit staked in the pool.
    pub principal_total: u128,
    /// Sum of every pet's `withdrawing` not yet in a cycle.
    pub queued: u128,
    pub earned_total: u128,
    pub cycle: Option<Cycle>,
    /// A promise to the pool is in flight; nothing else may start until its callback runs.
    pub busy_since: Option<u64>,
    /// The last cycle: when it counted, how much it counted as yield, over how much principal.
    pub last_count_at: u64,
    pub last_yield: u128,
    pub last_matured: u128,
}

impl SavingsBook {
    pub fn new() -> Self {
        Self { pool: DEFAULT_POOL.parse().unwrap(), principal_total: 0, queued: 0, earned_total: 0, cycle: None, busy_since: None, last_count_at: 0, last_yield: 0, last_matured: 0 }
    }
}

impl Default for SavingsBook {
    fn default() -> Self {
        Self::new()
    }
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct SavingsView {
    pub principal: U128,
    pub fresh: U128,
    pub withdrawing: U128,
    /// of `withdrawing`, the part going to a wallet, and whose
    pub cash_out: U128,
    pub cash_to: Option<AccountId>,
    pub earned: U128,
}

impl From<Savings> for SavingsView {
    fn from(s: Savings) -> Self {
        Self { principal: U128(s.principal), fresh: U128(s.fresh), withdrawing: U128(s.withdrawing), cash_out: U128(s.cash_out), cash_to: s.cash_to, earned: U128(s.earned) }
    }
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct SavingsBookView {
    pub pool: AccountId,
    pub principal_total: U128,
    pub queued: U128,
    pub earned_total: U128,
    pub cycle: Option<Cycle>,
    pub busy: bool,
    pub last_count_at: u64,
    pub last_yield: U128,
    pub last_matured: U128,
}

/// Where a paged cycle is (see the module notes).
#[near(serializers = [borsh, json])]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stage {
    Weighing,
    Planning,
    Waiting,
    Paying,
}

/// A paged cycle, from the count to the last page paid. Stored under its own key, so the
/// contract's state layout does not change.
#[near(serializers = [borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub stage: Stage,
    /// The pool's staked balance at the count.
    pub staked: u128,
    /// The yield to split: the staked balance above principal and queued withdrawals (0 when the
    /// cycle only returns savings, or waits).
    pub gain: u128,
    /// `queued` at the count: savings asked back, returned by this cycle.
    pub queued: u128,
    /// Of `queued`, what the pool cannot cover (its rounding, a few yocto): cut from the first
    /// jars' returned savings, as before pages.
    pub short: u128,
    /// The matured principal `Weighing` summed: the yield's denominator.
    pub weight: u128,
    /// The next jar (Weighing, Planning) or plan entry (Paying).
    pub cursor: u64,
    /// Plan entries written.
    pub planned: u64,
    /// Yield and returned savings planned so far, and the part of `short` already cut.
    pub paid_yield: u128,
    pub paid_back: u128,
    pub cut: u128,
    /// While Paying: NEAR withdrawn from the pool that is not in a bowl or wallet yet. The
    /// contract owes it (see `owed` and the treasury guard).
    pub to_pay: u128,
    pub started_at: u64,
}

/// One jar's part of a paged cycle, fixed when it was planned.
#[near(serializers = [borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct PlanEntry {
    pub pet: TokenId,
    /// The jar's yield (before the jar's fee).
    pub gain: u128,
    /// Returned savings paid, and asked: paid falls short of asked only by the pool's rounding.
    pub paid: u128,
    pub asked: u128,
    /// The part of `paid` going to a wallet, and whose.
    pub cash: Option<(AccountId, u128)>,
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct SavingsRunView {
    pub stage: Stage,
    /// The next jar or plan entry, of `of` (the jars, or the plan's entries while Paying).
    pub cursor: u64,
    pub of: u64,
    pub gain: U128,
    pub weight: U128,
    pub planned: u64,
    pub to_pay: U128,
    pub started_at: u64,
    /// true while jars are weighed and planned: save, unsave and retiring a pet with a jar wait.
    pub jars_frozen: bool,
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct PlanEntryView {
    pub pet_id: TokenId,
    pub gain: U128,
    pub paid: U128,
    pub asked: U128,
    pub cash_to: Option<AccountId>,
    pub cash: U128,
}

impl From<PlanEntry> for PlanEntryView {
    fn from(e: PlanEntry) -> Self {
        let (cash_to, cash) = match e.cash {
            Some((to, a)) => (Some(to), a),
            None => (None, 0),
        };
        Self { pet_id: e.pet, gain: U128(e.gain), paid: U128(e.paid), asked: U128(e.asked), cash_to, cash: U128(cash) }
    }
}

/// Split `total` over `weights` in proportion, rounding down; the remainder stays unsplit.
pub fn split(total: u128, weights: &[(TokenId, u128)]) -> Vec<(TokenId, u128)> {
    let sum: u128 = weights.iter().map(|(_, w)| *w).sum();
    if sum == 0 || total == 0 {
        return vec![];
    }
    weights
        .iter()
        .filter(|(_, w)| *w > 0)
        .map(|(id, w)| (id.clone(), mul_div(total, *w, sum)))
        .filter(|(_, a)| *a > 0)
        .collect()
}

/// a * b / c for amounts of NEAR. When a * b would overflow u128, b and c are taken in
/// micro-NEAR (10^18 yocto) instead: shares lose at most a millionth of a NEAR of precision.
pub fn mul_div(a: u128, b: u128, c: u128) -> u128 {
    if c == 0 {
        return 0;
    }
    if let Some(p) = a.checked_mul(b) {
        return p / c;
    }
    // a * b / c = (a / c) * b + (a % c) * b / c; with b and c in micro-NEAR the second product fits
    const MICRO: u128 = 1_000_000_000_000_000_000;
    let (b, c) = if b.checked_mul(c).is_some() { (b, c) } else { (b / MICRO, (c / MICRO).max(1)) };
    (a / c).saturating_mul(b).saturating_add((a % c).checked_mul(b).map(|p| p / c).unwrap_or(0))
}
