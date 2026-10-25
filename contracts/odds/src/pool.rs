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

fn lp_times() -> LookupMap<AccountId, u64> {
    LookupMap::new(Key::LpTimes)
}
fn assert_no_recent_trade(who: &AccountId) {
    require!(env::block_timestamp() >= crate::last_trade(who) + TRADE_COOLDOWN_NS, "Wait ten minutes after your own trade before moving money in or out of the pool");
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default)]
pub struct LpState {
    pub total_shares: u128,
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
    /// the pool's value if every open market ends as badly for it as it still can: withdrawals pay this
    pub value_low: U128,
    /// ...and as well as it still can: deposits are priced at this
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
        Some(w) => (m.cash + m.reserve).saturating_sub(m.q[w as usize] * MICRO) + m.fee_treasury,
        None => m.reserve - m.reserve.min((m.trades as u128 + 1) * MICRO),
    }
}

/// The least and most an open market can still give back to the pool. Always the full range until
/// the market ends: a proposed result can still be flagged and overturned, so valuing the pool at it
/// would let a backer leave at a wrong value and then flag it (the 25 Oct audit). The full range is
/// enough on its own to stop anyone depositing ahead of a known gain or withdrawing ahead of a loss.
fn bounds(_id: u64, m: &Market) -> (u128, u128) {
    let void = returned(m, None);
    let all: Vec<u128> = (0..m.outcomes.len()).map(|w| returned(m, Some(w as u8))).collect();
    let lo = all.iter().copied().min().unwrap_or(0).min(void);
    let hi = all.iter().copied().max().unwrap_or(0).max(void);
    (lo, hi)
}

#[near]
impl Contract {
    /// (low, high, number of open markets) of the pool's value.
    fn pool_bounds(&self) -> (u128, u128, u32) {
        let (mut lo, mut hi, mut n) = (self.pool, self.pool, 0u32);
        for id in open_ids() {
            if let Some(m) = self.markets.get(&id) {
                if m.status == Status::Open {
                    let (a, b) = bounds(id, m);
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
    /// `min_shares` would come (the price can move between the quote and the transaction).
    #[payable]
    pub fn deposit(&mut self, min_shares: Option<U128>) -> BackerView {
        let who = env::predecessor_account_id();
        let amount = env::attached_deposit().as_yoctonear();
        require!(amount >= MIN_DEPOSIT, "The minimum deposit is 1 NEAR");
        assert_no_recent_trade(&who);
        let got = self.internal_deposit(who.clone(), amount);
        require!(got >= min_shares.map(|x| x.0).unwrap_or(0), "The price moved; this deposit gets fewer shares than you asked for");
        let mut t = lp_times();
        t.insert(who.clone(), env::block_timestamp());
        t.flush();
        self.backer(who).unwrap()
    }

    pub(crate) fn internal_deposit(&mut self, who: AccountId, amount: u128) -> u128 {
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
        me.shares += shares;
        me.deposited += amount;
        b.insert(who.clone(), me);
        b.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pool_deposit","data":{"by":who,"near":U128(amount),"shares":U128(shares)}}));
        shares
    }

    /// Take NEAR out of the pool by burning `shares`, at the pool's worst-case value, from its free
    /// part, refusing if it would pay less than `min_near`. Not within an hour of your last deposit,
    /// nor within ten minutes of your own trade.
    pub fn withdraw(&mut self, shares: U128, min_near: Option<U128>) -> Promise {
        let who = env::predecessor_account_id();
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
        self.pool -= amount;
        me.shares -= shares;
        me.withdrawn += amount;
        b.insert(who.clone(), me);
        b.flush();
        let mut s = state();
        s.insert(0, LpState { total_shares: total - shares });
        s.flush();
        self.assert_solvent_after(amount);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"pool_withdraw","data":{"by":who,"near":U128(amount),"shares":U128(shares)}}));
        amount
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

    /// How many shares `amount` would buy right now.
    pub fn quote_deposit(&self, amount: U128) -> U128 {
        let total = self.total_shares();
        let (_, high, _) = self.pool_bounds();
        U128(if total == 0 { amount.0 } else if high == 0 { 0 } else { mul_div(amount.0, total, high) })
    }

    /// What burning `shares` would pay right now (it may be more than the free pool allows).
    pub fn quote_withdraw(&self, shares: U128) -> U128 {
        let total = self.total_shares();
        let (low, _, _) = self.pool_bounds();
        U128(if total == 0 { 0 } else { mul_div(shares.0, low, total) })
    }

    /// The ids of the markets still open (the pool's exposure).
    pub fn open_market_ids(&self) -> Vec<U64> {
        open_ids().into_iter().map(U64).collect()
    }
}
