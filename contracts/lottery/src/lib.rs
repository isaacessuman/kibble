//! Kibble lottery (4 Nov 2026, Isaac): one pot a week, one pet drawn by NEAR's block randomness.
//!
//! - **A week** runs Monday 00:00 UTC to Saturday 18:00 UTC (`week_start`, `sales_close`). Anyone opens it
//!   (`open_week`): the contract reads every pet from the pets contract itself (`pets_page`, a page at a
//!   time) and fixes that list and the ticket price for the week before any ticket is sold.
//! - **Tickets** (`buy`): any number on any entered pet, at the week's price (1 NEAR unless the admin set
//!   another for the weeks after). Every NEAR paid goes into that week's pot.
//! - **The draw** (`draw`), by anyone, in any block after sales close: the block's `random_seed` picks one
//!   entered pet, each with the same chance (`pick`: sha256(seed ‖ "lottery"), first 8 bytes big-endian,
//!   modulo the number of pets). Nobody, Kibble included, knows the seed while tickets are on sale.
//! - **The split**: 10% of the week's sales is Kibble's fee (`FEE_BPS`, fixed in code). The rest, plus any
//!   rollover, is shared equally per winning ticket (`pay`, sent to each winner; anyone may trigger it). No
//!   ticket on the drawn pet: the prize rolls into the next week's pot. Rounding dust rolls over too.
//! - **Nothing else moves money**: the only ways out are winners' shares (`pay`) and the fees owed
//!   (`withdraw_fees`, always to the treasury). The admin can set next weeks' price and the treasury, nothing else.

use near_sdk::json_types::{U128, U64};
use near_sdk::store::LookupMap;
use near_sdk::{env, log, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise, PromiseError};

pub type WeekId = u64;
pub type PetId = String;

const NS: u64 = 1_000_000_000;
const DAY: u64 = 86_400 * NS;
pub const WEEK: u64 = 7 * DAY;
/// 1 Jan 1970 was a Thursday: three days on, a Monday-based week starts.
const MONDAY_SHIFT: u64 = 3 * DAY;
/// Sales close Saturday 18:00 UTC: 5 days and 18 hours after Monday 00:00.
const SALES_OPEN_FOR: u64 = 5 * DAY + 18 * 3_600 * NS;
/// Kibble's cut of each week's sales, in basis points: fixed in code, not a setting.
pub const FEE_BPS: u128 = 1_000;
const BPS: u128 = 10_000;
pub const ONE_NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const MIN_PRICE: u128 = ONE_NEAR / 100;
const MAX_PRICE: u128 = 100 * ONE_NEAR;
const MAX_PER_BUY: u32 = 1_000;
/// Pets read per `pets_page` call, and the most a week enters.
const PAGE: u64 = 100;
const MAX_PETS: usize = 2_000;
const PAGE_GAS: Gas = Gas::from_tgas(30);
const PAGE_CALLBACK_GAS: Gas = Gas::from_tgas(60);
const PAY_CALLBACK_GAS: Gas = Gas::from_tgas(10);

/// Monday 00:00 UTC of week `w`.
pub fn week_start(w: WeekId) -> u64 {
    (w * WEEK).saturating_sub(MONDAY_SHIFT)
}
/// When week `w`'s ticket sales close (Saturday 18:00 UTC).
pub fn sales_close(w: WeekId) -> u64 {
    week_start(w) + SALES_OPEN_FOR
}
/// The week a timestamp falls in.
pub fn week_of(ts: u64) -> WeekId {
    (ts + MONDAY_SHIFT) / WEEK
}
/// The drawn pet's index among `n` pets: sha256(seed ‖ "lottery"), first 8 bytes big-endian, mod n
/// (apps/web/lib/lottery-math.ts `lotteryPick`).
pub fn pick(seed: &[u8], n: usize) -> usize {
    let mut b = seed.to_vec();
    b.extend_from_slice(b"lottery");
    let h = env::sha256_array(&b);
    let x = u64::from_be_bytes(h[..8].try_into().unwrap());
    (x % n as u64) as usize
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}
fn event(name: &str, data: near_sdk::serde_json::Value) {
    log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-lottery","version":"1.0.0","event":name,"data":data}));
}

#[derive(BorshStorageKey)]
#[near]
enum Key {
    Weeks,
    Tickets,
    PetTickets,
    Buyers,
    Paid,
}

/// How a week's draw came out.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Drawn {
    /// the draw block's random seed (hex) and height
    pub seed: String,
    pub block: U64,
    pub at: U64,
    /// the drawn pet's place in `entrants`, and its id
    pub index: u32,
    pub pet: PetId,
    pub winning_tickets: U64,
    /// Kibble's fee (10% of the week's sales), what came in from earlier weeks, and the prize shared
    pub fee: U128,
    pub carry_in: U128,
    pub prize: U128,
    /// each winning ticket's share; zero when nobody held the drawn pet (the prize rolled over)
    pub share: U128,
    /// what went on to the next week: the whole prize with no winner, else the rounding dust
    pub carry_out: U128,
}

/// One week.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Week {
    pub price: U128,
    /// every pet entered, in the pets contract's order, read when the week opened
    pub entrants: Vec<PetId>,
    /// still reading the pets (no sale until done)
    pub opening: bool,
    pub opened_at: U64,
    pub sales: U128,
    pub tickets: U64,
    pub drawn: Option<Drawn>,
}

#[near(serializers = [json])]
pub struct WeekView {
    pub week: U64,
    pub opens_at: U64,
    pub closes_at: U64,
    pub price: U128,
    pub opening: bool,
    pub sales: U128,
    pub tickets: U64,
    /// tickets on each entered pet, in `entrants` order
    pub entrants: Vec<(PetId, U64)>,
    /// the pot so far: sales less the fee, plus the rollover waiting (before the draw) or taken in (after)
    pub pot: U128,
    pub drawn: Option<Drawn>,
}

#[near(serializers = [json])]
pub struct ConfigView {
    pub admin: AccountId,
    pub pets: AccountId,
    pub treasury: AccountId,
    /// the price weeks opened from now on take
    pub next_price: U128,
    pub fee_bps: u16,
    /// the rollover the next draw takes in
    pub carry: U128,
    pub fees_owed: U128,
    /// what the contract owes players (undrawn sales, the rollover, unpaid shares), and the balance beyond
    /// that and its storage: never below zero while the books hold
    pub held: U128,
    pub spare: U128,
    /// the first week not yet drawn
    pub next_draw: U64,
    pub current_week: U64,
}

#[near(serializers = [json])]
pub struct PayoutView {
    pub tickets: U64,
    pub amount: U128,
    pub paid: bool,
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct Contract {
    admin: AccountId,
    pets: AccountId,
    treasury: AccountId,
    next_price: u128,
    carry: u128,
    fees_owed: u128,
    /// what the contract owes players: undrawn weeks' sales, the rollover, and unpaid winning shares
    held: u128,
    next_draw: WeekId,
    weeks: LookupMap<WeekId, Week>,
    /// (week, pet, buyer) → tickets
    tickets: LookupMap<(WeekId, PetId, AccountId), u64>,
    /// (week, pet) → tickets
    pet_tickets: LookupMap<(WeekId, PetId), u64>,
    /// (week, pet) → every buyer, in order of their first ticket
    buyers: LookupMap<(WeekId, PetId), Vec<AccountId>>,
    /// (week, winner) → paid
    paid: LookupMap<(WeekId, AccountId), bool>,
}

#[near]
impl Contract {
    #[init]
    pub fn new(admin: AccountId, pets: AccountId, treasury: AccountId, price: Option<U128>) -> Self {
        let price = price.map(|p| p.0).unwrap_or(ONE_NEAR);
        require!((MIN_PRICE..=MAX_PRICE).contains(&price), "The ticket price is 0.01 to 100 NEAR");
        Self {
            admin,
            pets,
            treasury,
            next_price: price,
            carry: 0,
            fees_owed: 0,
            held: 0,
            next_draw: week_of(env::block_timestamp()),
            weeks: LookupMap::new(Key::Weeks),
            tickets: LookupMap::new(Key::Tickets),
            pet_tickets: LookupMap::new(Key::PetTickets),
            buyers: LookupMap::new(Key::Buyers),
            paid: LookupMap::new(Key::Paid),
        }
    }

    // ------------------------------------------------------------------ the week

    /// Anyone: open this week. Reads every pet from the pets contract, a page at a time, and fixes them
    /// and the ticket price for the week; tickets sell once it is done.
    pub fn open_week(&mut self) -> Promise {
        let w = week_of(env::block_timestamp());
        require!(env::block_timestamp() < sales_close(w), "This week's sales have closed: the next week opens on Monday");
        require!(!self.weeks.contains_key(&w), "This week is already open");
        self.weeks.insert(w, Week { price: U128(self.next_price), entrants: vec![], opening: true, opened_at: U64(env::block_timestamp()), sales: U128(0), tickets: U64(0), drawn: None });
        self.read_page(w, 0)
    }

    fn read_page(&self, w: WeekId, from: u64) -> Promise {
        Promise::new(self.pets.clone())
            .function_call("pets_page".to_string(), near_sdk::serde_json::to_vec(&near_sdk::serde_json::json!({"from_index": from, "limit": PAGE})).unwrap(), NearToken::from_yoctonear(0), PAGE_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(PAGE_CALLBACK_GAS).on_pets_page(w, from))
    }

    #[private]
    pub fn on_pets_page(&mut self, w: WeekId, from: u64, #[callback_result] page: Result<Vec<near_sdk::serde_json::Value>, PromiseError>) -> Option<Promise> {
        let mut week = self.weeks.get(&w).cloned()?;
        let Ok(page) = page else {
            // the pets couldn't be read: drop the half-open week, so anyone can open it again
            self.weeks.remove(&w);
            log!("week {} not opened: the pets contract didn't answer", w);
            return None;
        };
        let n = page.len() as u64;
        week.entrants.extend(page.iter().filter_map(|p| p["id"].as_str().map(|s| s.to_string())));
        week.entrants.truncate(MAX_PETS);
        if n == PAGE && week.entrants.len() < MAX_PETS {
            self.weeks.insert(w, week);
            return Some(self.read_page(w, from + PAGE));
        }
        if week.entrants.is_empty() {
            self.weeks.remove(&w);
            log!("week {} not opened: no pets", w);
            return None;
        }
        week.opening = false;
        event("week_opened", near_sdk::serde_json::json!({"week":w,"price":week.price,"entrants":week.entrants,"closes_at":U64(sales_close(w))}));
        self.weeks.insert(w, week);
        None
    }

    /// Buy `count` tickets on `pet_id` for this week: attach exactly `count` × the week's price.
    #[payable]
    pub fn buy(&mut self, pet_id: PetId, count: u32) {
        let now = env::block_timestamp();
        let w = week_of(now);
        require!(now < sales_close(w), "Ticket sales have closed for this week: the draw is next");
        let mut week = self.weeks.get(&w).cloned().unwrap_or_else(|| env::panic_str("This week isn't open yet: call open_week"));
        require!(!week.opening, "This week is still reading the pets: try again in a moment");
        require!((1..=MAX_PER_BUY).contains(&count), "Buy 1 to 1000 tickets at a time");
        require!(week.entrants.contains(&pet_id), "That pet isn't in this week's lottery");
        let cost = week.price.0 * count as u128;
        require!(env::attached_deposit().as_yoctonear() == cost, format!("Attach exactly {} yoctoNEAR ({} tickets at the week's price)", cost, count));
        let buyer = env::predecessor_account_id();
        let key = (w, pet_id.clone(), buyer.clone());
        let had = self.tickets.get(&key).copied().unwrap_or(0);
        if had == 0 {
            let bk = (w, pet_id.clone());
            let mut list = self.buyers.get(&bk).cloned().unwrap_or_default();
            list.push(buyer.clone());
            self.buyers.insert(bk, list);
        }
        self.tickets.insert(key, had + count as u64);
        let pk = (w, pet_id.clone());
        let on_pet = self.pet_tickets.get(&pk).copied().unwrap_or(0) + count as u64;
        self.pet_tickets.insert(pk, on_pet);
        week.sales = U128(week.sales.0 + cost);
        self.held += cost;
        week.tickets = U64(week.tickets.0 + count as u64);
        event("tickets_bought", near_sdk::serde_json::json!({"week":w,"pet":pet_id,"buyer":buyer,"count":count,"paid":U128(cost),"on_pet":U64(on_pet),"pot":U128(week.sales.0 - week.sales.0 * FEE_BPS / BPS + self.carry)}));
        self.weeks.insert(w, week);
    }

    /// Anyone, in any block after week `w`'s sales close: draw its pet with this block's randomness.
    /// Weeks are drawn in order; weeks before it that sold nothing are passed over on the way.
    pub fn draw(&mut self, week: U64) -> Drawn {
        let w = week.0;
        let now = env::block_timestamp();
        require!(w >= self.next_draw, "That week has been drawn");
        require!(now >= sales_close(w), "Ticket sales are still open for that week");
        for earlier in self.next_draw..w {
            let sold = self.weeks.get(&earlier).map(|x| x.tickets.0).unwrap_or(0);
            require!(sold == 0, format!("Draw week {} first", earlier));
        }
        let mut wk = self.weeks.get(&w).cloned().unwrap_or_else(|| env::panic_str("Nothing was sold that week: there is nothing to draw"));
        require!(wk.tickets.0 > 0, "Nothing was sold that week: there is nothing to draw");
        let seed = env::random_seed();
        let index = pick(&seed, wk.entrants.len());
        let pet = wk.entrants[index].clone();
        let winning = self.pet_tickets.get(&(w, pet.clone())).copied().unwrap_or(0);
        let fee = wk.sales.0 * FEE_BPS / BPS;
        let carry_in = self.carry;
        let prize = wk.sales.0 - fee + carry_in;
        let (share, carry_out) = if winning == 0 { (0, prize) } else { let s = prize / winning as u128; (s, prize - s * winning as u128) };
        self.fees_owed += fee;
        self.held -= fee;
        self.carry = carry_out;
        self.next_draw = w + 1;
        let d = Drawn { seed: hex(&seed), block: U64(env::block_height()), at: U64(now), index: index as u32, pet, winning_tickets: U64(winning), fee: U128(fee), carry_in: U128(carry_in), prize: U128(prize), share: U128(share), carry_out: U128(carry_out) };
        event("drawn", near_sdk::serde_json::json!({"week":w,"draw":d,"entrants":wk.entrants.len()}));
        wk.drawn = Some(d.clone());
        self.weeks.insert(w, wk);
        d
    }

    // ------------------------------------------------------------------ paying out

    /// Anyone: send `account` its share of week `w` (its tickets on the drawn pet × the share). Paid once.
    pub fn pay(&mut self, week: U64, account: AccountId) -> Promise {
        let w = week.0;
        let d = self.weeks.get(&w).and_then(|x| x.drawn.clone()).unwrap_or_else(|| env::panic_str("That week hasn't been drawn"));
        let t = self.tickets.get(&(w, d.pet.clone(), account.clone())).copied().unwrap_or(0);
        require!(t > 0 && d.share.0 > 0, "No winning tickets for that account");
        require!(!self.paid.contains_key(&(w, account.clone())), "Already paid");
        self.paid.insert((w, account.clone()), true);
        let amount = d.share.0 * t as u128;
        self.held -= amount;
        Promise::new(account.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(PAY_CALLBACK_GAS).on_paid(w, account, U128(amount)))
    }

    /// A winner: collect your own share of week `w`.
    pub fn claim(&mut self, week: U64) -> Promise {
        self.pay(week, env::predecessor_account_id())
    }

    #[private]
    pub fn on_paid(&mut self, w: WeekId, account: AccountId, amount: U128, #[callback_result] r: Result<(), PromiseError>) -> bool {
        if r.is_err() {
            // the transfer failed (the account is gone?): the share stays owed and can be paid again
            self.paid.remove(&(w, account.clone()));
            self.held += amount.0;
            log!("paying {} for week {} failed; it can be paid again", account, w);
            return false;
        }
        event("paid", near_sdk::serde_json::json!({"week":w,"account":account,"amount":amount}));
        true
    }

    /// Anyone: send the fees owed to the treasury, as far as the balance allows after the contract's own
    /// storage and everything it owes players (the storage tickets take is paid from the fees).
    pub fn withdraw_fees(&mut self) -> Promise {
        let free = self.spare();
        let amount = self.fees_owed.min(free);
        require!(amount > 0, "No fees owed, or none free after storage and what players are owed");
        self.fees_owed -= amount;
        Promise::new(self.treasury.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(PAY_CALLBACK_GAS).on_fees_sent(U128(amount)))
    }

    #[private]
    pub fn on_fees_sent(&mut self, amount: U128, #[callback_result] r: Result<(), PromiseError>) -> bool {
        if r.is_err() {
            self.fees_owed += amount.0;
            return false;
        }
        event("fees_sent", near_sdk::serde_json::json!({"to":self.treasury,"amount":amount}));
        true
    }

    // ------------------------------------------------------------------ admin

    /// Admin: the ticket price for weeks opened from now on (a week keeps the price it opened with).
    #[payable]
    pub fn set_price(&mut self, price: U128) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        require!((MIN_PRICE..=MAX_PRICE).contains(&price.0), "The ticket price is 0.01 to 100 NEAR");
        self.next_price = price.0;
        event("price_set", near_sdk::serde_json::json!({"next_price":price}));
    }

    /// Admin: where the fees go.
    #[payable]
    pub fn set_treasury(&mut self, treasury: AccountId) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        event("treasury_set", near_sdk::serde_json::json!({"treasury":treasury}));
        self.treasury = treasury;
    }

    /// Whether week `w`'s draw takes in the rollover now waiting: every week before it that sold any
    /// ticket has been drawn.
    fn takes_carry(&self, w: WeekId) -> bool {
        w >= self.next_draw && (self.next_draw..w).all(|e| self.weeks.get(&e).map(|x| x.tickets.0).unwrap_or(0) == 0)
    }

    /// The balance beyond the contract's storage and what it owes players.
    fn spare(&self) -> u128 {
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        env::account_balance().as_yoctonear().saturating_sub(storage).saturating_sub(self.held)
    }

    fn assert_admin(&self) {
        require!(env::predecessor_account_id() == self.admin, "Only the admin");
    }

    // ------------------------------------------------------------------ views

    pub fn config(&self) -> ConfigView {
        ConfigView {
            admin: self.admin.clone(),
            pets: self.pets.clone(),
            treasury: self.treasury.clone(),
            next_price: U128(self.next_price),
            fee_bps: FEE_BPS as u16,
            carry: U128(self.carry),
            fees_owed: U128(self.fees_owed),
            held: U128(self.held),
            spare: U128(self.spare()),
            next_draw: U64(self.next_draw),
            current_week: U64(week_of(env::block_timestamp())),
        }
    }

    pub fn week(&self, week: U64) -> Option<WeekView> {
        let w = week.0;
        let wk = self.weeks.get(&w)?;
        let entrants = wk.entrants.iter().map(|p| (p.clone(), U64(self.pet_tickets.get(&(w, p.clone())).copied().unwrap_or(0)))).collect();
        let net = wk.sales.0 - wk.sales.0 * FEE_BPS / BPS;
        let pot = match &wk.drawn {
            Some(d) => d.prize.0,
            // before the draw: the rollover waiting is this week's when no week before it is still to draw
            None => net + if self.takes_carry(w) { self.carry } else { 0 },
        };
        Some(WeekView { week, opens_at: U64(week_start(w)), closes_at: U64(sales_close(w)), price: wk.price, opening: wk.opening, sales: wk.sales, tickets: wk.tickets, entrants, pot: U128(pot), drawn: wk.drawn.clone() })
    }

    /// An account's tickets in week `w`, per pet it holds any on.
    pub fn tickets_of(&self, week: U64, account: AccountId) -> Vec<(PetId, U64)> {
        let w = week.0;
        let Some(wk) = self.weeks.get(&w) else { return vec![] };
        wk.entrants.iter().filter_map(|p| self.tickets.get(&(w, p.clone(), account.clone())).map(|t| (p.clone(), U64(*t)))).collect()
    }

    /// The accounts holding tickets on `pet_id` in week `w`, a page at a time.
    pub fn buyers(&self, week: U64, pet_id: PetId, from_index: u64, limit: u64) -> Vec<(AccountId, U64)> {
        let w = week.0;
        self.buyers
            .get(&(w, pet_id.clone()))
            .map(|l| l.iter().skip(from_index as usize).take(limit.min(200) as usize).map(|a| (a.clone(), U64(self.tickets.get(&(w, pet_id.clone(), a.clone())).copied().unwrap_or(0)))).collect())
            .unwrap_or_default()
    }

    /// What `account` won in week `w`, and whether it has been paid.
    pub fn payout(&self, week: U64, account: AccountId) -> Option<PayoutView> {
        let w = week.0;
        let d = self.weeks.get(&w)?.drawn.clone()?;
        let t = self.tickets.get(&(w, d.pet.clone(), account.clone())).copied().unwrap_or(0);
        Some(PayoutView { tickets: U64(t), amount: U128(d.share.0 * t as u128), paid: self.paid.contains_key(&(w, account)) })
    }
}

#[cfg(test)]
mod tests;
