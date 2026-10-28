//! Referrals (28 Oct): a trader's first trade may name who sent them. For REF_WINDOW_NS after that,
//! the referrer earns REF_SHARE_BPS of Kibble's cut of that trader's fees. A referral reward is Kibble's
//! money, never the pet's or the backers': it is taken out of the protocol cut when a market ends with a
//! result. A market that voids refunds its fees, so its referral rewards are dropped with them.

use crate::{Contract, ContractExt, Key, BPS, PROTOCOL_CUT_BPS};
use near_sdk::json_types::{U128, U64};
use near_sdk::store::LookupMap;
use near_sdk::{env, log, near, require, AccountId, Gas, NearToken, Promise, PromiseError};

/// A referrer's share of Kibble's cut on the trades of the people they referred.
pub const REF_SHARE_BPS: u128 = 2_500;
/// How long a referral earns: six months from the referred account's first trade.
pub const REF_WINDOW_NS: u64 = 183 * 86_400_000_000_000;
/// At most this many referrers earn on one market (more would make a market's end too costly in gas).
const MAX_REFERRERS_PER_MARKET: usize = 64;

fn referrers() -> LookupMap<AccountId, (AccountId, u64)> {
    LookupMap::new(Key::Referrers)
}
fn market_refs() -> LookupMap<u64, Vec<(AccountId, u128)>> {
    LookupMap::new(Key::RefMarket)
}
fn owed() -> LookupMap<AccountId, u128> {
    LookupMap::new(Key::RefOwed)
}
pub(crate) fn owed_total() -> u128 {
    LookupMap::<u8, u128>::new(Key::RefOwedTotal).get(&0).copied().unwrap_or(0)
}
fn set_owed_total(v: u128) {
    let mut m: LookupMap<u8, u128> = LookupMap::new(Key::RefOwedTotal);
    m.insert(0, v);
    m.flush();
}

/// On an account's first trade: record who referred it, if anyone (never itself). Its storage is
/// covered by the one-off account charge that first trade pays.
pub(crate) fn note_first_trade(who: &AccountId, referrer: Option<AccountId>) {
    let Some(r) = referrer else { return };
    if &r == who {
        return;
    }
    let mut m = referrers();
    if m.contains_key(who) {
        return;
    }
    m.insert(who.clone(), (r.clone(), env::block_timestamp()));
    m.flush();
    log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"referred","data":{"account":who,"referrer":r}}));
}

/// A trade by `who` in market `id` put `house_fee` into the house's half: its referrer, if still in its
/// window, is owed their share of Kibble's cut of it, payable when the market ends with a result.
pub(crate) fn accrue(id: u64, who: &AccountId, house_fee: u128) {
    let Some((r, since)) = referrers().get(who).cloned() else { return };
    if env::block_timestamp() > since + REF_WINDOW_NS || house_fee == 0 {
        return;
    }
    let reward = house_fee * PROTOCOL_CUT_BPS / BPS * REF_SHARE_BPS / BPS;
    if reward == 0 {
        return;
    }
    let mut book = market_refs();
    let mut list = book.get(&id).cloned().unwrap_or_default();
    if let Some(e) = list.iter_mut().find(|(a, _)| *a == r) {
        e.1 += reward;
    } else if list.len() < MAX_REFERRERS_PER_MARKET {
        list.push((r, reward));
    } else {
        return;
    }
    book.insert(id, list);
    book.flush();
}

/// Market `id` ended. With a result, its referrers are paid out of Kibble's `cut` (never more than it);
/// returns what is left of the cut for the treasury. On a void the rewards are dropped.
pub(crate) fn settle(id: u64, resolved: bool, cut: u128) -> u128 {
    let mut book = market_refs();
    let Some(list) = book.remove(&id) else { return cut };
    book.flush();
    if !resolved {
        return cut;
    }
    let total: u128 = list.iter().map(|(_, x)| *x).sum();
    let pay = total.min(cut);
    if pay == 0 {
        return cut;
    }
    let mut o = owed();
    let mut paid = 0u128;
    for (r, x) in list {
        let share = if total == pay { x } else { x * pay / total };
        if share == 0 {
            continue;
        }
        let cur = o.get(&r).copied().unwrap_or(0);
        o.insert(r, cur + share);
        paid += share;
    }
    o.flush();
    set_owed_total(owed_total() + paid);
    cut - paid
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct ReferralView {
    /// who referred this account, and when its first trade was (ns)
    pub referrer: Option<AccountId>,
    pub since: Option<U64>,
    /// whether trades by this account still earn its referrer a share
    pub earning: bool,
    /// what this account has earned as a referrer and can claim now
    pub claimable: U128,
}

#[near]
impl Contract {
    /// An account's referral: who sent it, and what it can claim as a referrer itself.
    pub fn referral_of(&self, account_id: AccountId) -> ReferralView {
        let r = referrers().get(&account_id).cloned();
        ReferralView {
            earning: r.as_ref().is_some_and(|(_, s)| env::block_timestamp() <= s + REF_WINDOW_NS),
            since: r.as_ref().map(|(_, s)| U64(*s)),
            referrer: r.map(|(a, _)| a),
            claimable: U128(owed().get(&account_id).copied().unwrap_or(0)),
        }
    }

    /// Referrers' earnings still to be claimed, summed (counted in what the contract owes).
    pub fn referral_owed(&self) -> U128 {
        U128(owed_total())
    }

    /// A referrer: send what you have earned to your account.
    pub fn claim_referral(&mut self) -> Promise {
        let who = env::predecessor_account_id();
        let mut o = owed();
        let amount = o.remove(&who).unwrap_or(0);
        o.flush();
        require!(amount > 0, "Nothing to claim yet: rewards arrive as your referrals' markets end");
        set_owed_total(owed_total() - amount);
        Promise::new(who.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(Gas::from_tgas(5)).on_referral_paid(who, U128(amount)))
    }

    /// A claim that bounced (a deleted account, say) is owed again.
    #[private]
    pub fn on_referral_paid(&mut self, who: AccountId, amount: U128, #[callback_result] r: Result<(), PromiseError>) {
        if r.is_err() {
            let mut o = owed();
            let cur = o.get(&who).copied().unwrap_or(0);
            o.insert(who, cur + amount.0);
            o.flush();
            set_owed_total(owed_total() + amount.0);
        }
    }
}
