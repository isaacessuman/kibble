//! Kibble lottery (4 Nov 2026, Isaac): one pot a week, one pet drawn by NEAR's block randomness.
//!
//! - **A week** runs Monday 00:00 UTC to Saturday 18:00 UTC (`week_start`, `sales_close`). Anyone opens it
//!   (`open_week`): the contract reads every pet from the pets contract itself (`pets_page`, a page at a
//!   time) and fixes that list and the ticket price for the week before any ticket is sold.
//! - **Tickets** (`buy`): any number on any entered pet, at the week's price (1 NEAR unless the admin set
//!   another for the weeks after). Every NEAR paid goes into that week's pot.
//! - **The draw** (`draw`), by anyone, from the week's draw time (an hour after sales close unless the admin
//!   set another delay before the week opened), in two receipts: `draw` asks, and `finish_draw`, a callback
//!   in a later receipt, reads that receipt's `random_seed` and picks one entered pet, each with the same chance (`pick`: sha256(seed ‖ "lottery"), first 8 bytes big-endian,
//!   modulo the number of pets). Nobody, Kibble included, knows the seed while tickets are on sale.
//! - **The split**: 10% of the week's sales is Kibble's fee (`FEE_BPS`, fixed in code). The rest, plus any
//!   rollover, is shared equally per winning ticket (`pay`, sent to each winner; anyone may trigger it). No
//!   ticket on the drawn pet: the prize rolls into the next week's pot. Rounding dust rolls over too.
//! - **Refunds** (`refund`, 14 Dec): a buyer can hand back their own tickets in the current week for the full
//!   price until 12 hours before its draw (`REFUND_CUTOFF`). The rollover stays in the pot.
//! - **Nothing else moves money**: the only ways out are refunds of a buyer's own tickets (`refund`), winners'
//!   shares (`pay`), the fees owed (`withdraw_fees`, always to the treasury) and, from 14 Dec, the admin's
//!   `sweep_carry`, which sends a rollover to the treasury only while no ticket is sold for a pot holding it. Otherwise the admin can set only next weeks' price, the draw delay and the treasury.
//!
//! Audit of 4 Nov, folded in: `draw` refuses less than DRAW_GAS (an attacker attaching just enough gas for
//! the outcomes he likes could otherwise make the others run out and revert); the pets are read one small
//! page per `open_week` call, never chained, and a read that never came back can be restarted after
//! READ_TIMEOUT; every buy and payment must leave the balance covering storage and everything owed to
//! players, and fees keep RESERVE back for the storage tickets take; buyers are an indexed map, not one list.
//!
//! Forensic scan of 4 Nov, folded in: the pick used to happen inside `draw` itself, so one transaction could
//! batch `draw` then `claim` and, when `claim` panicked on a losing pick, revert the draw with it and try again
//! next block until it won. Now the seed is read in `finish_draw`, a separate receipt that nothing in the
//! asking transaction can see or undo, and `pay` refuses in the draw's own block. A winner's share also counts
//! as in flight until `on_paid` knows its transfer landed, so fees can't take a failed one's refund in between.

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
/// At least 0.1 NEAR: the 10% fee on a ticket (0.01 NEAR) then pays the storage a new buyer's records take
/// (about 0.003 NEAR) several times over.
const MIN_PRICE: u128 = ONE_NEAR / 10;
/// What fee withdrawals always leave behind, for the storage of payments and the draw.
pub const RESERVE: u128 = ONE_NEAR;
/// The records one call can add before NEAR counts them (the maps write when the call ends): allowed for
/// in `assert_backed`, so the check covers the call's own writes too.
const CALL_BYTES: u128 = 600;
const MAX_PRICE: u128 = 100 * ONE_NEAR;
const MAX_PER_BUY: u32 = 1_000;
/// Tickets can be handed back for their full price until this long before the week's draw (`refund`).
pub const REFUND_CUTOFF: u64 = 12 * 3_600 * NS;
/// Pets read per `open_week` call (one `pets_page` call each, never chained), and the most a week enters.
/// A pets view costs about 1 Tgas per pet: PAGE_GAS gives each page several times that.
pub const PAGE: u64 = 20;
const MAX_PETS: usize = 2_000;
const PAGE_GAS: Gas = Gas::from_tgas(100);
const PAGE_CALLBACK_GAS: Gas = Gas::from_tgas(30);
/// What `open_week` must be given: the page, its callback and its own work.
pub const OPEN_GAS: Gas = Gas::from_tgas(150);
/// What `draw` must be given, far above its worst case, so no outcome can run out of gas.
pub const DRAW_GAS: Gas = Gas::from_tgas(100);
/// The wait between the close of sales and the draw, unless the admin set another (`set_draw_delay`): an
/// hour, which the page counts down. A week fixes its draw time when it opens, and `draw` waits for it.
const DEFAULT_DRAW_DELAY: u64 = 3_600 * NS;
const MAX_DRAW_DELAY_MIN: u32 = 24 * 60;
/// A page read that hasn't come back after this can be asked again.
const READ_TIMEOUT: u64 = 10 * 60 * NS;
const PAY_CALLBACK_GAS: Gas = Gas::from_tgas(10);
/// The gas `finish_draw` gets, fixed here so no caller can choose it (DRAW_GAS covers it and `draw` itself).
const FINISH_GAS: Gas = Gas::from_tgas(60);
/// A draw asked but never finished (it can't run out of gas, but still) may be asked again after this.
const DRAW_RETRY_BLOCKS: u64 = 120;
/// Raw storage key for the draw in flight: (week, block asked), kept out of the contract struct so the
/// upgrade needs no state migration.
const PENDING_DRAW: &[u8] = b"pending_draw";
const IN_FLIGHT: &[u8] = b"in_flight";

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
    BuyerCount,
    BuyerAt,
    Paid,
    Sold,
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
    /// still reading the pets (no sale until done): the next page to read, and when the read in flight
    /// started (None: none in flight)
    pub opening: bool,
    pub cursor: u64,
    pub reading_since: Option<U64>,
    pub opened_at: U64,
    /// when it may be drawn: the close of sales plus the draw delay in force when it opened
    pub draw_at: U64,
    pub sales: U128,
    pub tickets: U64,
    pub drawn: Option<Drawn>,
}

#[near(serializers = [json])]
pub struct WeekView {
    pub week: U64,
    pub opens_at: U64,
    pub closes_at: U64,
    /// the draw may be called from this time on (the close plus the week's draw delay)
    pub draw_at: U64,
    /// tickets can be handed back (`refund`) until this time
    pub refund_until: U64,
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
    /// the price and the draw delay (minutes after the close) weeks opened from now on take
    pub next_price: U128,
    pub next_draw_delay_min: u32,
    pub fee_bps: u16,
    /// the rollover the next draw takes in
    pub carry: U128,
    pub fees_owed: U128,
    /// what the contract owes players (undrawn sales, the rollover, unpaid shares), and the balance beyond
    /// that and its storage (fees take only what is beyond RESERVE of it)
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
    draw_delay: u64,
    carry: u128,
    fees_owed: u128,
    /// what the contract owes players: undrawn weeks' sales, the rollover, and unpaid winning shares
    held: u128,
    /// the undrawn weeks' sales: 10% of it is the fee to come, which already pays for the storage those
    /// tickets take (so each ticket's records are paid by its own fee, not by the reserve)
    undrawn_sales: u128,
    next_draw: WeekId,
    weeks: LookupMap<WeekId, Week>,
    /// (week, pet, buyer) → tickets
    tickets: LookupMap<(WeekId, PetId, AccountId), u64>,
    /// (week, pet) → tickets
    pet_tickets: LookupMap<(WeekId, PetId), u64>,
    /// (week, pet) → how many accounts hold tickets on it; (week, pet, i) → the i-th, by first ticket
    buyer_count: LookupMap<(WeekId, PetId), u64>,
    buyer_at: LookupMap<(WeekId, PetId, u64), AccountId>,
    /// (week, winner) → paid
    paid: LookupMap<(WeekId, AccountId), bool>,
    /// week → tickets sold, kept apart from the week (which holds every entrant) so draws read it cheaply
    sold: LookupMap<WeekId, u64>,
}

#[near]
impl Contract {
    /// Deploy and init in one transaction from the account itself (`#[private]`: nobody else can init it).
    #[init]
    #[private]
    pub fn new(admin: AccountId, pets: AccountId, treasury: AccountId, price: Option<U128>) -> Self {
        let price = price.map(|p| p.0).unwrap_or(ONE_NEAR);
        require!((MIN_PRICE..=MAX_PRICE).contains(&price), "The ticket price is 0.1 to 100 NEAR");
        Self {
            admin,
            pets,
            treasury,
            next_price: price,
            draw_delay: DEFAULT_DRAW_DELAY,
            carry: 0,
            fees_owed: 0,
            held: 0,
            undrawn_sales: 0,
            next_draw: week_of(env::block_timestamp()),
            weeks: LookupMap::new(Key::Weeks),
            tickets: LookupMap::new(Key::Tickets),
            pet_tickets: LookupMap::new(Key::PetTickets),
            buyer_count: LookupMap::new(Key::BuyerCount),
            buyer_at: LookupMap::new(Key::BuyerAt),
            paid: LookupMap::new(Key::Paid),
            sold: LookupMap::new(Key::Sold),
        }
    }

    // ------------------------------------------------------------------ the week

    /// Anyone: open this week, or read its next page of pets. Each call reads one page of PAGE pets from the
    /// pets contract (attach OPEN_GAS); the week opens for tickets with the last page, its pets and price
    /// fixed. A read that never came back may be asked again after READ_TIMEOUT.
    pub fn open_week(&mut self) -> Promise {
        require!(env::prepaid_gas() >= OPEN_GAS, "Attach at least 150 Tgas");
        let now = env::block_timestamp();
        let w = week_of(now);
        require!(now < sales_close(w), "This week's sales have closed: the next week opens on Monday");
        let mut week = match self.weeks.get(&w).cloned() {
            None => Week { price: U128(self.next_price), entrants: vec![], opening: true, cursor: 0, reading_since: None, opened_at: U64(now), draw_at: U64(sales_close(w) + self.draw_delay), sales: U128(0), tickets: U64(0), drawn: None },
            Some(wk) => {
                require!(wk.opening, "This week is already open");
                if let Some(t) = wk.reading_since {
                    require!(now >= t.0 + READ_TIMEOUT, "The pets are being read right now: try again in a few minutes");
                }
                wk
            }
        };
        week.reading_since = Some(U64(now));
        let from = week.cursor;
        self.weeks.insert(w, week);
        Promise::new(self.pets.clone())
            .function_call("pets_page".to_string(), near_sdk::serde_json::to_vec(&near_sdk::serde_json::json!({"from_index": from, "limit": PAGE})).unwrap(), NearToken::from_yoctonear(0), PAGE_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(PAGE_CALLBACK_GAS).on_pets_page(w, from, U64(now)))
    }

    /// One page of pets came back. A result for a read that is no longer the one in flight (restarted after
    /// the timeout) is ignored; a failed read just frees the week to be read again.
    #[private]
    pub fn on_pets_page(&mut self, w: WeekId, from: u64, started: U64, #[callback_result] page: Result<Vec<near_sdk::serde_json::Value>, PromiseError>) {
        let Some(mut week) = self.weeks.get(&w).cloned() else { return };
        if !week.opening || week.cursor != from || week.reading_since != Some(started) {
            return;
        }
        week.reading_since = None;
        let Ok(page) = page else {
            log!("week {}: the pets contract didn't answer; open_week reads the page again", w);
            self.weeks.insert(w, week);
            return;
        };
        let n = page.len() as u64;
        for id in page.iter().filter_map(|p| p["id"].as_str()) {
            // a pet the pets contract moved while pages were read could show twice: it enters once
            if week.entrants.len() < MAX_PETS && !week.entrants.iter().any(|e| e == id) {
                week.entrants.push(id.to_string());
            }
        }
        week.cursor = from + n;
        if n == PAGE && week.entrants.len() < MAX_PETS {
            self.weeks.insert(w, week);
            return;
        }
        if week.entrants.is_empty() {
            self.weeks.remove(&w);
            log!("week {} not opened: no pets", w);
            return;
        }
        week.opening = false;
        event("week_opened", near_sdk::serde_json::json!({"week":w,"price":week.price,"pets":week.entrants.len(),"closes_at":U64(sales_close(w)),"draw_at":week.draw_at}));
        self.weeks.insert(w, week);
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
            let i = self.buyer_count.get(&bk).copied().unwrap_or(0);
            self.buyer_at.insert((w, pet_id.clone(), i), buyer.clone());
            self.buyer_count.insert(bk, i + 1);
        }
        self.tickets.insert(key, had + count as u64);
        let pk = (w, pet_id.clone());
        let on_pet = self.pet_tickets.get(&pk).copied().unwrap_or(0) + count as u64;
        self.pet_tickets.insert(pk, on_pet);
        week.sales = U128(week.sales.0 + cost);
        self.held += cost;
        self.undrawn_sales += cost;
        week.tickets = U64(week.tickets.0 + count as u64);
        self.sold.insert(w, week.tickets.0);
        let pot = week.sales.0 - week.sales.0 * FEE_BPS / BPS + if self.takes_carry(w) { self.carry } else { 0 };
        event("tickets_bought", near_sdk::serde_json::json!({"week":w,"pet":pet_id,"buyer":buyer,"count":count,"paid":U128(cost),"on_pet":U64(on_pet),"pot":U128(pot)}));
        self.weeks.insert(w, week);
        self.assert_backed(0);
    }

    /// A buyer (Isaac, 14 Dec): hand back `count` of your own tickets on `pet_id` in this week, for the full
    /// price you paid, until REFUND_CUTOFF before the week's draw. No fee is taken (the fee is only counted at
    /// the draw). The rollover is nobody's ticket and stays in the pot.
    pub fn refund(&mut self, pet_id: PetId, count: u32) -> Promise {
        let now = env::block_timestamp();
        let w = week_of(now);
        let mut week = self.weeks.get(&w).cloned().unwrap_or_else(|| env::panic_str("No tickets this week"));
        require!(week.drawn.is_none() && now.saturating_add(REFUND_CUTOFF) < week.draw_at.0, "Refunds close 12 hours before the draw");
        let buyer = env::predecessor_account_id();
        let key = (w, pet_id.clone(), buyer.clone());
        let had = self.tickets.get(&key).copied().unwrap_or(0);
        require!(count >= 1 && count as u64 <= had, "You don't hold that many tickets on that pet this week");
        let amount = week.price.0 * count as u128;
        let left = had - count as u64;
        if left == 0 {
            // the buyer's place in `buyers` stays (an index can't close a gap); `buyers` shows it with 0
            self.tickets.remove(&key);
        } else {
            self.tickets.insert(key, left);
        }
        let pk = (w, pet_id.clone());
        let on_pet = self.pet_tickets.get(&pk).copied().unwrap_or(0) - count as u64;
        self.pet_tickets.insert(pk, on_pet);
        week.sales = U128(week.sales.0 - amount);
        week.tickets = U64(week.tickets.0 - count as u64);
        self.sold.insert(w, week.tickets.0);
        self.held -= amount;
        self.undrawn_sales -= amount;
        self.weeks.insert(w, week);
        self.assert_backed(amount);
        // in flight until `on_refunded` knows it landed, so fees can't take a bounced refund in between
        self.set_in_flight(self.in_flight() + amount);
        event("tickets_refunded", near_sdk::serde_json::json!({"week":w,"pet":pet_id,"buyer":buyer,"count":count,"refund":U128(amount),"on_pet":U64(on_pet)}));
        Promise::new(buyer.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(PAY_CALLBACK_GAS).on_refunded(w, pet_id, buyer, count, U128(amount)))
    }

    #[private]
    pub fn on_refunded(&mut self, w: WeekId, pet_id: PetId, buyer: AccountId, count: u32, amount: U128, #[callback_result] r: Result<(), PromiseError>) -> bool {
        self.set_in_flight(self.in_flight().saturating_sub(amount.0));
        if r.is_ok() {
            return true;
        }
        // the transfer bounced (the account is gone?): the tickets come back, as they were
        let key = (w, pet_id.clone(), buyer.clone());
        self.tickets.insert(key.clone(), self.tickets.get(&key).copied().unwrap_or(0) + count as u64);
        let pk = (w, pet_id.clone());
        self.pet_tickets.insert(pk.clone(), self.pet_tickets.get(&pk).copied().unwrap_or(0) + count as u64);
        if let Some(mut week) = self.weeks.get(&w).cloned() {
            week.sales = U128(week.sales.0 + amount.0);
            week.tickets = U64(week.tickets.0 + count as u64);
            self.sold.insert(w, week.tickets.0);
            self.weeks.insert(w, week);
        }
        self.held += amount.0;
        self.undrawn_sales += amount.0;
        log!("refunding {} for week {} failed; the tickets are back", buyer, w);
        false
    }

    /// Anyone, in any block after week `w`'s sales close: ask for its draw. The pet is picked in
    /// `finish_draw`, a later receipt, with that receipt's randomness, so nothing batched with this call can
    /// see the pick (and revert it). Weeks are drawn in order; weeks before it that sold nothing are passed over.
    pub fn draw(&mut self, week: U64) -> Promise {
        // first, before anything depends on the seed: no outcome may be able to run out of gas
        require!(env::prepaid_gas() >= DRAW_GAS, "Attach at least 100 Tgas");
        let w = week.0;
        let now = env::block_timestamp();
        require!(w >= self.next_draw, "That week has been drawn");
        require!(now >= sales_close(w), "Ticket sales are still open for that week");
        for earlier in self.next_draw..w {
            require!(self.sold.get(&earlier).copied().unwrap_or(0) == 0, format!("Draw week {} first", earlier));
        }
        let wk = self.weeks.get(&w).unwrap_or_else(|| env::panic_str("Nothing was sold that week: there is nothing to draw"));
        require!(wk.tickets.0 > 0, "Nothing was sold that week: there is nothing to draw");
        require!(now >= wk.draw_at.0, "Not yet: the draw time fixed for that week hasn't come");
        if let Some((pw, at)) = self.pending_draw() {
            require!(!(pw == w && env::block_height() < at + DRAW_RETRY_BLOCKS), "That week is being drawn right now");
        }
        env::storage_write(PENDING_DRAW, &near_sdk::borsh::to_vec(&(w, env::block_height())).unwrap());
        Self::ext(env::current_account_id()).with_static_gas(FINISH_GAS).finish_draw(w)
    }

    /// The draw itself, in its own receipt: this receipt's seed picks the pet.
    #[private]
    pub fn finish_draw(&mut self, w: WeekId) -> Drawn {
        require!(self.pending_draw().map(|p| p.0) == Some(w), "No draw asked for that week");
        env::storage_remove(PENDING_DRAW);
        require!(w >= self.next_draw, "That week has been drawn");
        let now = env::block_timestamp();
        let mut wk = self.weeks.get(&w).cloned().unwrap_or_else(|| env::panic_str("Nothing was sold that week: there is nothing to draw"));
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
        self.undrawn_sales -= wk.sales.0;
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
        require!(env::block_height() > d.block.0, "Payments start the block after the draw");
        require!(t > 0 && d.share.0 > 0, "No winning tickets for that account");
        require!(!self.paid.contains_key(&(w, account.clone())), "Already paid");
        self.paid.insert((w, account.clone()), true);
        let amount = d.share.0 * t as u128;
        self.held -= amount;
        self.assert_backed(amount);
        // until `on_paid` runs the share counts as in flight: a failed transfer's refund comes back in its own
        // receipt, maybe before `on_paid`, and fees must not take it in between
        self.set_in_flight(self.in_flight() + amount);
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
            self.set_in_flight(self.in_flight().saturating_sub(amount.0));
            log!("paying {} for week {} failed; it can be paid again", account, w);
            return false;
        }
        self.set_in_flight(self.in_flight().saturating_sub(amount.0));
        event("paid", near_sdk::serde_json::json!({"week":w,"account":account,"amount":amount}));
        true
    }

    /// Anyone: send the fees owed to the treasury, as far as the balance allows after the contract's own
    /// storage and everything it owes players (the storage tickets take is paid from the fees).
    pub fn withdraw_fees(&mut self) -> Promise {
        let free = self.spare().saturating_sub(RESERVE);
        let amount = self.fees_owed.min(free);
        require!(amount > 0, "No fees owed, or none free after storage, the reserve and what players are owed");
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
        require!((MIN_PRICE..=MAX_PRICE).contains(&price.0), "The ticket price is 0.1 to 100 NEAR");
        self.next_price = price.0;
        event("price_set", near_sdk::serde_json::json!({"next_price":price}));
    }

    /// Admin: how long after the close of sales the draw waits, in minutes (0 to 24 hours), for weeks
    /// opened from now on (a week keeps the draw time it opened with).
    #[payable]
    pub fn set_draw_delay(&mut self, minutes: u32) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        require!(minutes <= MAX_DRAW_DELAY_MIN, "The draw delay is 0 to 1440 minutes");
        self.draw_delay = minutes as u64 * 60 * NS;
        event("draw_delay_set", near_sdk::serde_json::json!({"minutes":minutes}));
    }

    /// Admin (Isaac, 14 Dec): send the rollover waiting to the treasury, but only while no ticket is sold in
    /// any week that would take it (every undrawn week up to this one sold none), so no buyer ever paid
    /// for a pot that included it.
    #[payable]
    pub fn sweep_carry(&mut self) -> Promise {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        let amount = self.carry;
        require!(amount > 0, "There is no rollover to sweep");
        let now = week_of(env::block_timestamp());
        require!((self.next_draw..=now).all(|w| self.sold.get(&w).copied().unwrap_or(0) == 0), "Tickets are on sale for a pot that includes the rollover: it can't be swept now");
        self.carry = 0;
        self.held -= amount;
        self.assert_backed(amount);
        self.set_in_flight(self.in_flight() + amount);
        event("carry_swept", near_sdk::serde_json::json!({"to":self.treasury,"amount":U128(amount)}));
        Promise::new(self.treasury.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(PAY_CALLBACK_GAS).on_carry_swept(U128(amount)))
    }

    #[private]
    pub fn on_carry_swept(&mut self, amount: U128, #[callback_result] r: Result<(), PromiseError>) -> bool {
        self.set_in_flight(self.in_flight().saturating_sub(amount.0));
        if r.is_err() {
            // the transfer bounced: the rollover goes back in the pot
            self.carry += amount.0;
            self.held += amount.0;
            return false;
        }
        true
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
    fn pending_draw(&self) -> Option<(WeekId, u64)> {
        env::storage_read(PENDING_DRAW).map(|b| near_sdk::borsh::from_slice(&b).unwrap())
    }

    fn takes_carry(&self, w: WeekId) -> bool {
        w >= self.next_draw && (self.next_draw..w).all(|e| self.sold.get(&e).copied().unwrap_or(0) == 0)
    }

    /// After a write, with `out` about to leave: the balance still covers storage (this call's own records
    /// included) and everything owed to players. The undrawn weeks' fee share, still inside `held`, may pay
    /// for storage: it is Kibble's, and each ticket's fee pays its own records several times over.
    fn assert_backed(&self, out: u128) {
        let byte = env::storage_byte_cost().as_yoctonear();
        let storage = byte * (env::storage_usage() as u128 + CALL_BYTES);
        let owed = self.held - self.undrawn_sales * FEE_BPS / BPS;
        require!(env::account_balance().as_yoctonear() >= storage + owed + out, "The lottery needs a storage top-up first: what it owes players must stay covered");
    }

    /// The balance beyond the contract's storage and what it owes players.
    fn spare(&self) -> u128 {
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        env::account_balance().as_yoctonear().saturating_sub(storage).saturating_sub(self.held).saturating_sub(self.in_flight())
    }

    /// Winners' shares sent but not yet known to have landed (raw storage, like PENDING_DRAW).
    fn in_flight(&self) -> u128 {
        env::storage_read(IN_FLIGHT).map(|b| near_sdk::borsh::from_slice(&b).unwrap()).unwrap_or(0)
    }
    fn set_in_flight(&self, v: u128) {
        env::storage_write(IN_FLIGHT, &near_sdk::borsh::to_vec(&v).unwrap());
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
            next_draw_delay_min: (self.draw_delay / (60 * NS)) as u32,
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
        Some(WeekView { week, opens_at: U64(week_start(w)), closes_at: U64(sales_close(w)), draw_at: wk.draw_at, refund_until: U64(wk.draw_at.0.saturating_sub(REFUND_CUTOFF)), price: wk.price, opening: wk.opening, sales: wk.sales, tickets: wk.tickets, entrants, pot: U128(pot), drawn: wk.drawn.clone() })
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
        let n = self.buyer_count.get(&(w, pet_id.clone())).copied().unwrap_or(0);
        (from_index..n.min(from_index + limit.min(200)))
            .filter_map(|i| self.buyer_at.get(&(w, pet_id.clone(), i)).cloned())
            .map(|a| { let t = self.tickets.get(&(w, pet_id.clone(), a.clone())).copied().unwrap_or(0); (a, U64(t)) })
            .collect()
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
