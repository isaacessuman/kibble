//! Back the market: anyone puts NEAR into the house pool and gets pool shares, a slice of the house.
//!
//! The pool funds every market's worst case (b ln n) and takes the house's side of each trade, so
//! its value moves with the markets: it grows when they make money and shrinks when they lose.
//! Backers also get the house's half of every fee (the pets keep their half).
//!
//! Pricing is fair to whoever stays. While markets are open, nobody knows what they are worth yet,
//! so a deposit is priced at the best case for the pool and a withdrawal at the worst case. With no
//! market open both prices are the same. A market stays at its full range until it ends, even with a
//! result proposed (that result can still be overturned). Withdrawals come only from the free part of
//! the pool: what is reserved for open markets unlocks when they end. Deposits and withdrawals carry
//! slippage limits, and wait a few minutes after the account's own trade.
//!
//! A trade from a second account still moves a market's best and worst case, so the bounds are not
//! read as they stand: each market keeps the lowest worst case and the highest best case seen over
//! the last hour (the 26 Oct audit, O11). A deposit is priced at the highest of these and a
//! withdrawal at the lowest, so pushing a market for a moment and undoing it gains nothing.
//!
//! The pool's state lives in its own storage keys, so the main contract state is unchanged.

use near_sdk::json_types::{I128, U128, U64};
use near_sdk::store::LookupMap;
use near_sdk::{env, log, near, require, serde_json, AccountId, NearToken, Promise};

use crate::{Contract, ContractExt, Key, Market, Status, MICRO};

pub const MIN_DEPOSIT: u128 = 1_000_000_000_000_000_000_000_000; // 1 NEAR
/// A pool deposit or withdrawal waits this long after the account's own trade, so nobody can move a
/// market's bounds with a trade and price their pool action off it in the same breath.
pub const TRADE_COOLDOWN_NS: u64 = 10 * 60_000_000_000;
/// A backer withdraws no sooner than this after depositing (GMX's GLP cooldown is 15 minutes).
pub const DEPOSIT_LOCK_NS: u64 = 60 * 60_000_000_000;
/// How far back the pool's bounds look (O11).
pub const RANGE_NS: u64 = 60 * 60_000_000_000;
/// Kept from an account's first deposit for the storage its records take (O14). It is neither pool
/// money nor owed: it stays on the contract behind that storage.
pub const LP_STORAGE: u128 = 3_000_000_000_000_000_000_000; // 0.003 NEAR
/// The pool's shares are either none or at least this many (O17): with a dust remainder, rounding on
/// the next deposit or withdrawal could move value between backers.
pub const MIN_LIVE_SHARES: u128 = 1_000_000_000_000_000_000_000;

fn lp_times() -> LookupMap<AccountId, u64> {
    LookupMap::new(Key::LpTimes)
}
fn assert_no_recent_trade(who: &AccountId) {
    require!(env::block_timestamp() >= crate::last_trade(who) + TRADE_COOLDOWN_NS, "Wait ten minutes after your own trade before moving money in or out of the pool");
}

#[near(serializers = [json])]
pub struct LpUnlock {
    pub deposit_at: U64,
    pub withdraw_at: U64,
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default)]
pub struct LpState {
    pub total_shares: u128,
}

/// Kibble's performance fee (28 Oct): 15% of a backer's gain, taken when they withdraw at a profit over
/// what the withdrawn shares cost them; never on a loss. The admin (the house's own shares) pays none.
pub const PERF_FEE_BPS: u128 = 1_500;
fn lp_basis() -> LookupMap<AccountId, u128> {
    LookupMap::new(Key::LpBasis)
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default)]
pub struct Backer {
    pub shares: u128,
    /// yocto put in, and taken out, over all time: profit and loss is value + withdrawn − deposited
    pub deposited: u128,
    pub withdrawn: u128,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PoolView {
    pub total_shares: U128,
    /// free pool + every open market's stake, as if each returned its stake
    pub value: U128,
    /// the pool's value if every open market ends as badly for it as it still can (the worst seen over
    /// the last hour): withdrawals pay this
    pub value_low: U128,
    /// ...and as well as it still can (the best seen over the last hour): deposits are priced at this
    pub value_high: U128,
    /// not reserved for open markets: the most that can be withdrawn right now
    pub free: U128,
    pub reserved: U128,
    /// the most the pool can still lose on the markets open now (value − value_low)
    pub max_loss_open: U128,
    pub open_markets: u32,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct BackerView {
    pub account_id: AccountId,
    pub shares: U128,
    /// share of the pool, in millionths
    pub share_ppm: u32,
    pub deposited: U128,
    pub withdrawn: U128,
    /// what withdrawing every share pays right now
    pub value_now: U128,
    /// the shares at the pool's middle value (open markets at their stake)
    pub value: U128,
    /// value + withdrawn − deposited
    pub pnl: I128,
}

/// a × b ÷ c, rounded down, without overflow (the product can pass 2^128).
pub fn mul_div(a: u128, b: u128, c: u128) -> u128 {
    require!(c > 0, "division by zero");
    let (hi, lo) = mul_wide(a, b);
    require!(hi < c, "overflow");
    if hi == 0 {
        return lo / c;
    }
    let mut rem: u128 = hi;
    let mut q: u128 = 0;
    for i in (0..128).rev() {
        let carry = rem >> 127;
        rem = (rem << 1) | ((lo >> i) & 1);
        q <<= 1;
        if carry == 1 || rem >= c {
            rem = rem.wrapping_sub(c);
            q |= 1;
        }
    }
    q
}

fn mul_wide(a: u128, b: u128) -> (u128, u128) {
    let m = u64::MAX as u128;
    let (a1, a0, b1, b0) = (a >> 64, a & m, b >> 64, b & m);
    let p00 = a0 * b0;
    let p01 = a0 * b1;
    let p10 = a1 * b0;
    let p11 = a1 * b1;
    let mid = (p00 >> 64) + (p01 & m) + (p10 & m);
    let lo = (p00 & m) | (mid << 64);
    let hi = p11 + (p01 >> 64) + (p10 >> 64) + (mid >> 64);
    (hi, lo)
}

fn state() -> LookupMap<u8, LpState> {
    LookupMap::new(Key::Lp)
}
fn backers() -> LookupMap<AccountId, Backer> {
    LookupMap::new(Key::Backers)
}
fn open_book() -> LookupMap<u8, Vec<u64>> {
    LookupMap::new(Key::OpenIds)
}

pub fn open_ids() -> Vec<u64> {
    open_book().get(&0).cloned().unwrap_or_default()
}
pub fn set_open_ids(ids: Vec<u64>) {
    let mut b = open_book();
    b.insert(0, ids);
    b.flush();
}
pub fn lp_ready() -> bool {
    state().contains_key(&0)
}
/// Start the pool: `owner` holds one share per yocto of `value`.
pub fn init_lp(owner: &AccountId, value: u128) {
    let mut s = state();
    s.insert(0, LpState { total_shares: value });
    s.flush();
    if value > 0 {
        let mut b = backers();
        b.insert(owner.clone(), Backer { shares: value, deposited: value, withdrawn: 0 });
        b.flush();
    }
}

/// What a market ending as `winner` gives back to the pool (None: a void).
fn returned(m: &Market, winner: Option<u8>) -> u128 {
    match winner {
        Some(w) => (m.cash + m.reserve).saturating_sub(m.q[w as usize] * MICRO) + m.fee_treasury - m.fee_treasury * crate::PROTOCOL_CUT_BPS / crate::BPS,
        None => m.reserve - m.reserve.min((m.trades as u128 + 1) * MICRO),
    }
}

/// Per open market, the bounds seen recently: (start of this window, time of the last trade, lowest
/// low and highest high in this window, lowest low and highest high in the window before). Two
/// windows, so whatever stood at any moment of the last hour is always counted: a state that ended
/// in this window is in it, and is counted while the last trade is under an hour old; one that ended
/// in the window before ended by this window's start, and is counted while that is under an hour old.
type Range = (u64, u64, u128, u128, u128, u128);
fn ranges() -> LookupMap<u64, Range> {
    LookupMap::new(Key::Ranges)
}

/// Fold market `id`'s bounds as they stand into its recent range. Called before and after every trade
/// on it, so the state a trade leaves and the one it replaced are both on record.
/// Per open market, its bounds averaged over time (28 Oct): (time of the last note, the low and high
/// that stood since then, and the averages up to then). The average follows an hour's time constant,
/// so a state that stood a moment barely moves it and one that stood an hour moves it almost fully.
type Twap = (u64, u128, u128, u128, u128);
fn twaps() -> LookupMap<u64, Twap> {
    LookupMap::new(Key::Twaps)
}

/// `avg` moved toward `x`, which stood for `dt` ns: by dt/RANGE_NS of the gap, all of it after an hour.
fn ema(avg: u128, x: u128, dt: u64) -> u128 {
    let w = (dt.min(RANGE_NS) as u128) * 1_000_000 / RANGE_NS as u128;
    if x >= avg { avg + (x - avg) / 1_000_000 * w + (x - avg) % 1_000_000 * w / 1_000_000 } else { avg - ((avg - x) / 1_000_000 * w + (avg - x) % 1_000_000 * w / 1_000_000) }
}

#[cfg(test)]
pub(crate) fn ema_for_test(avg: u128, x: u128, dt: u64) -> u128 {
    ema(avg, x, dt)
}

/// The averaged (low, high) of a market's bounds now, or None before its first note under this rule.
fn averaged(id: u64, now: u64) -> Option<(u128, u128)> {
    twaps().get(&id).copied().map(|(at, lo, hi, alo, ahi)| {
        let dt = now.saturating_sub(at);
        (ema(alo, lo, dt), ema(ahi, hi, dt))
    })
}

pub(crate) fn note_range(id: u64, m: &Market) {
    let (lo, hi) = bounds(id, m);
    let now = env::block_timestamp();
    // the average first: the state that stood since the last note counts for the time it stood
    let (alo, ahi) = averaged(id, now).unwrap_or((lo, hi));
    let mut t = twaps();
    t.insert(id, (now, lo, hi, alo, ahi));
    t.flush();
    let mut r = ranges();
    let next = match r.get(&id).copied() {
        Some((start, _, l, h, pl, ph)) if now < start + RANGE_NS => (start, now, l.min(lo), h.max(hi), pl, ph),
        // an hour on: this window becomes the one before, and a new one starts at the state now
        Some((_, _, l, h, _, _)) => (now, now, lo, hi, l, h),
        None => (now, now, lo, hi, lo, hi),
    };
    r.insert(id, next);
    r.flush();
}

/// An ended market's range is no longer needed.
pub(crate) fn forget_range(id: u64) {
    let mut r = ranges();
    if r.remove(&id).is_some() {
        r.flush();
    }
    let mut t = twaps();
    if t.remove(&id).is_some() {
        t.flush();
    }
}

/// The bounds a deposit or withdrawal is priced at: the worse for the backer of now and the hour's
/// average (28 Oct). Withdrawals take the lower low, deposits the higher high. Moving a market's bounds
/// for a moment (a trade and its reverse) then changes almost nothing, whichever way it is pushed: it
/// can't tax someone else's withdrawal, and it can't get the pusher a better price (O11 stays closed).
/// A market with no average yet (open before this rule) keeps the hour's extremes, as before.
fn recent_bounds(id: u64, m: &Market) -> (u128, u128) {
    let (mut lo, mut hi) = bounds(id, m);
    let now = env::block_timestamp();
    if let Some((alo, ahi)) = averaged(id, now) {
        return (lo.min(alo), hi.max(ahi));
    }
    if let Some((start, last, l, h, pl, ph)) = ranges().get(&id).copied() {
        if now < last + RANGE_NS {
            lo = lo.min(l);
            hi = hi.max(h);
        }
        if now < start + RANGE_NS {
            lo = lo.min(pl);
            hi = hi.max(ph);
        }
    }
    (lo, hi)
}

/// The least and most an open market can still give back to the pool. Always the full range until
/// the market ends: a proposed result can still be flagged and overturned, so valuing the pool at it
/// would let a backer leave at a wrong value and then flag it (the 25 Oct audit). The full range is
/// enough on its own to stop anyone depositing ahead of a known gain or withdrawing ahead of a loss.
pub(crate) fn bounds(_id: u64, m: &Market) -> (u128, u128) {
    let void = returned(m, None);
    let all: Vec<u128> = (0..m.outcomes.len()).map(|w| returned(m, Some(w as u8))).collect();
    let lo = all.iter().copied().min().unwrap_or(0).min(void);
    let hi = all.iter().copied().max().unwrap_or(0).max(void);
    (lo, hi)
}

#[near]
impl Contract {
    /// (low, high, number of open markets) of the pool's value, each market at the worst and best it
    /// has stood over the last hour (O11).
    fn pool_bounds(&self) -> (u128, u128, u32) {
        let (mut lo, mut hi, mut n) = (self.pool, self.pool, 0u32);
        for id in open_ids() {
            if let Some(m) = self.markets.get(&id) {
                if m.status == Status::Open {
                    let (a, b) = recent_bounds(id, m);
                    lo += a;
                    hi += b;
                    n += 1;
                }
            }
        }
        (lo, hi, n)
    }

    fn total_shares(&self) -> u128 {
        require!(lp_ready(), "The pool has not been migrated yet");
        state().get(&0).map(|s| s.total_shares).unwrap_or(0)
    }

    /// Provide liquidity: put NEAR (at least 1) into the pool for KLP shares, refusing if fewer than
    /// `min_shares` would come (the price can move between the quote and the transaction). An
    /// account's first deposit keeps 0.003 NEAR of it for the storage its records take.
    #[payable]
    pub fn deposit(&mut self, min_shares: Option<U128>) -> BackerView {
        let who = env::predecessor_account_id();
        let amount = env::attached_deposit().as_yoctonear();
        require!(amount >= MIN_DEPOSIT, "The minimum deposit is 1 NEAR");
        assert_no_recent_trade(&who);
        let storage = if backers().contains_key(&who) { 0 } else { LP_STORAGE };
        let got = self.internal_deposit_net(who.clone(), amount, storage);
        require!(got >= min_shares.map(|x| x.0).unwrap_or(0), "The price moved; this deposit gets fewer shares than you asked for");
        let mut t = lp_times();
        t.insert(who.clone(), env::block_timestamp());
        t.flush();
        self.backer(who).unwrap()
    }

    pub(crate) fn internal_deposit(&mut self, who: AccountId, amount: u128) -> u128 {
        self.internal_deposit_net(who, amount, 0)
    }

    /// A deposit of `gross`, of which `storage` stays behind the storage it pays for and the rest
    /// goes into the pool. The backer's `deposited` counts the whole of it, so their profit and loss
    /// shows the storage as the cost it is.
    pub(crate) fn internal_deposit_net(&mut self, who: AccountId, gross: u128, storage: u128) -> u128 {
        let amount = gross - storage;
        let total = self.total_shares();
        let (_, high, _) = self.pool_bounds();
        let shares = if total == 0 {
            amount
        } else {
            require!(high > 0, "The pool has nothing left to price shares against");
            mul_div(amount, total, high)
        };
        require!(shares > 0, "Too small to buy a share");
        self.pool += amount;
        let mut s = state();
        s.insert(0, LpState { total_shares: total + shares });
        s.flush();
        let mut b = backers();
        let mut me = b.get(&who).cloned().unwrap_or_default();
        // what these shares cost, for the performance fee (a backer from before keeps what they put in, less
        // what they took out, as the cost of what they hold: see basis_of)
        if who != self.config.admin {
            let cur = self.basis_of(&who, &me);
            let mut lb = lp_basis();
            lb.insert(who.clone(), cur + amount);
            lb.flush();
        }
        me.shares += shares;
        me.deposited += gross;
        b.insert(who.clone(), me);
        b.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pool_deposit","data":{"by":who,"near":U128(amount),"shares":U128(shares)}}));
        shares
    }

    /// Take NEAR out of the pool by burning `shares`, at the pool's worst-case value, from its free
    /// part, refusing if it would pay less than `min_near`. Not within an hour of your last deposit,
    /// nor within ten minutes of your own trade. The admin attaches exactly 1 yoctoNEAR, as for
    /// withdraw_pool, so only a full-access key moves the admin's shares (the 26 Oct audit, O22); anyone
    /// else attaches nothing (or 1 yoctoNEAR, which stays with the contract).
    #[payable]
    pub fn withdraw(&mut self, shares: U128, min_near: Option<U128>) -> Promise {
        let who = env::predecessor_account_id();
        let attached = env::attached_deposit().as_yoctonear();
        if who == self.config.admin {
            require!(attached == 1, "Requires attached deposit of exactly 1 yoctoNEAR");
        } else {
            require!(attached <= 1, "withdraw takes no deposit");
        }
        assert_no_recent_trade(&who);
        let since = lp_times().get(&who).copied().unwrap_or(0);
        require!(env::block_timestamp() >= since + DEPOSIT_LOCK_NS, "Withdrawals open an hour after your last deposit");
        let amount = self.internal_withdraw(&who, shares.0);
        require!(amount >= min_near.map(|x| x.0).unwrap_or(0), "The price moved; this withdrawal pays less than you asked for");
        Promise::new(who).transfer(NearToken::from_yoctonear(amount))
    }

    pub(crate) fn internal_withdraw(&mut self, who: &AccountId, shares: u128) -> u128 {
        let total = self.total_shares();
        let mut b = backers();
        let mut me = b.get(who).cloned().unwrap_or_default();
        require!(shares > 0 && shares <= me.shares, "You don't hold that many pool shares");
        let (low, _, _) = self.pool_bounds();
        let amount = mul_div(shares, low, total);
        require!(amount > 0, "Those shares are worth nothing right now");
        require!(amount <= self.pool, "Only the free part of the pool can be withdrawn now; the rest unlocks as open markets end");
        let left = total - shares;
        require!(left == 0 || left >= MIN_LIVE_SHARES, "That would leave the pool a dust of shares: take them all, or leave at least 0.001 NEAR worth");
        // the performance fee on what these shares gained over their cost, to the treasury
        let fee = self.performance_fee(who, &me, shares, amount, true);
        self.treasury += fee;
        self.pool -= amount;
        me.shares -= shares;
        me.withdrawn += amount - fee;
        if me.shares == 0 {
            // an empty backer's records go, so they don't hold storage nobody pays for (O14)
            b.remove(who);
            let mut t = lp_times();
            if t.remove(who).is_some() {
                t.flush();
            }
        } else {
            b.insert(who.clone(), me);
        }
        b.flush();
        // the last backer out is paid at the worst case, so value can stay behind with no shares against it:
        // that goes to the house (the admin's shares, one per yocto, as at the migration), never as a
        // windfall to whoever deposits next
        let mut left_shares = total - shares;
        if left_shares == 0 && self.pool + self.reserved > 0 {
            let rest = self.pool + self.reserved;
            let admin = self.config.admin.clone();
            let mut house = b.get(&admin).cloned().unwrap_or_default();
            house.shares += rest;
            b.insert(admin, house);
            b.flush();
            left_shares = rest;
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pool_rest_to_house","data":{"near":U128(rest)}}));
        }
        let mut s = state();
        s.insert(0, LpState { total_shares: left_shares });
        s.flush();
        self.assert_solvent_after(amount);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pool_withdraw","data":{"by":who,"near":U128(amount - fee),"shares":U128(shares),"performance_fee":U128(fee)}}));
        amount - fee
    }

    /// The cost of the pool shares `who` holds: kept from 28 Oct; before that, what they put in less what
    /// they took out (never below zero).
    fn basis_of(&self, who: &AccountId, me: &Backer) -> u128 {
        lp_basis().get(who).copied().unwrap_or_else(|| if me.shares == 0 { 0 } else { me.deposited.saturating_sub(me.withdrawn) })
    }

    /// The performance fee on withdrawing `shares` of `me`'s for `amount`: PERF_FEE_BPS of the gain over
    /// those shares' share of the cost. `commit` also takes that cost off the backer's basis.
    fn performance_fee(&self, who: &AccountId, me: &Backer, shares: u128, amount: u128, commit: bool) -> u128 {
        if *who == self.config.admin || me.shares == 0 {
            return 0;
        }
        let basis = self.basis_of(who, me);
        let part = mul_div(basis, shares, me.shares);
        if commit {
            let mut lb = lp_basis();
            if shares == me.shares { lb.remove(who); } else { lb.insert(who.clone(), basis - part); }
            lb.flush();
        }
        amount.saturating_sub(part) * PERF_FEE_BPS / crate::BPS
    }

    pub fn pool_info(&self) -> PoolView {
        let (low, high, n) = self.pool_bounds();
        let value = self.pool + self.reserved;
        PoolView {
            total_shares: U128(self.total_shares()),
            value: U128(value),
            value_low: U128(low),
            value_high: U128(high),
            free: U128(self.pool),
            reserved: U128(self.reserved),
            max_loss_open: U128(value.saturating_sub(low)),
            open_markets: n,
        }
    }

    pub fn backer(&self, account_id: AccountId) -> Option<BackerView> {
        let me = backers().get(&account_id).cloned()?;
        let total = self.total_shares();
        let (low, _, _) = self.pool_bounds();
        let (value_now, value, ppm) = if total == 0 {
            (0, 0, 0)
        } else {
            (mul_div(me.shares, low, total), mul_div(me.shares, self.pool + self.reserved, total), mul_div(me.shares, 1_000_000, total) as u32)
        };
        Some(BackerView {
            account_id,
            shares: U128(me.shares),
            share_ppm: ppm,
            deposited: U128(me.deposited),
            withdrawn: U128(me.withdrawn),
            value_now: U128(value_now),
            value: U128(value),
            pnl: I128(value as i128 + me.withdrawn as i128 - me.deposited as i128),
        })
    }

    /// When `account_id` may next deposit or withdraw (ns): an hour after its last deposit for a withdrawal,
    /// ten minutes after its own last trade for either. Null for an account that holds no pool shares.
    pub fn lp_unlock_at(&self, account_id: AccountId) -> Option<LpUnlock> {
        let held = backers().get(&account_id).is_some_and(|b| b.shares > 0);
        let trade = crate::last_trade(&account_id).saturating_add(TRADE_COOLDOWN_NS);
        let deposit = lp_times().get(&account_id).copied().unwrap_or(0).saturating_add(DEPOSIT_LOCK_NS);
        Some(LpUnlock { deposit_at: U64(trade), withdraw_at: if held { U64(trade.max(deposit)) } else { U64(0) } })
    }

    /// How many shares `amount` would buy right now; with `account_id`, less the storage kept from that
    /// account's first deposit.
    pub fn quote_deposit(&self, amount: U128, account_id: Option<AccountId>) -> U128 {
        let total = self.total_shares();
        let (_, high, _) = self.pool_bounds();
        let first = account_id.is_some_and(|a| !backers().contains_key(&a));
        let net = if first { amount.0.saturating_sub(LP_STORAGE) } else { amount.0 };
        U128(if total == 0 { net } else if high == 0 { 0 } else { mul_div(net, total, high) })
    }

    /// What burning `shares` would pay right now (it may be more than the free pool allows).
    /// What withdrawing `shares` pays now; with `account_id`, after that backer's performance fee.
    pub fn quote_withdraw(&self, shares: U128, account_id: Option<AccountId>) -> U128 {
        let total = self.total_shares();
        let (low, _, _) = self.pool_bounds();
        let gross = if total == 0 { 0 } else { mul_div(shares.0, low, total) };
        let fee = account_id.and_then(|a| backers().get(&a).cloned().filter(|me| me.shares >= shares.0).map(|me| self.performance_fee(&a, &me, shares.0, gross, false))).unwrap_or(0);
        U128(gross - fee)
    }

    /// The ids of the markets still open (the pool's exposure).
    pub fn open_market_ids(&self) -> Vec<U64> {
        open_ids().into_iter().map(U64).collect()
    }
}
