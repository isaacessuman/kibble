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

use near_contract_standards::non_fungible_token::TokenId;
use near_sdk::json_types::U128;
use near_sdk::{near, AccountId, Gas};

/// The smallest deposit into a jar that already holds savings: 0.1 NEAR.
pub const MIN_SAVE: u128 = 100_000_000_000_000_000_000_000;
/// The smallest jar: a new jar opens with at least 1 NEAR, and a jar emptied part way keeps at least
/// this much (or nothing), so 60 dust jars can't fill the pool for everyone (round-4 audit P3). Jars
/// opened under the old 0.1 NEAR minimum keep working as they were.
pub const MIN_JAR: u128 = 1_000_000_000_000_000_000_000_000;
/// A cycle with less than this much to unstake (and nothing queued) waits: 0.001 NEAR.
/// At most this many jars, so one payout callback pays them all within its gas.
pub const MAX_JARS: u32 = 60;
pub const MIN_CYCLE: u128 = 1_000_000_000_000_000_000_000;
/// The staking pool releases unstaked NEAR after this many epochs.
pub const UNLOCK_EPOCHS: u64 = 4;
/// A busy flag older than this may be cleared by the admin (a callback that never came back).
pub const STUCK_NANOS: u64 = 3_600_000_000_000;
pub const DEFAULT_POOL: &str = "astro-stakers.poolv1.near";
pub const GAS_POOL: Gas = Gas::from_tgas(35);
pub const GAS_POOL_VIEW: Gas = Gas::from_tgas(10);
pub const GAS_SAVINGS_CALLBACK: Gas = Gas::from_tgas(25);
/// The payout callback pays every jar in one go: 200 Tgas leaves room for all MAX_JARS of them
/// (savings_tick is called with 300 Tgas: 35 for the pool, 200 here). Round-4 audit P2.
pub const GAS_PAYOUT_CALLBACK: Gas = Gas::from_tgas(200);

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

/// What one cycle will pay when the pool releases it.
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
