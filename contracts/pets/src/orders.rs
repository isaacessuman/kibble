//! Errands (v18): a pet's owner gives from its bowl to another pet, and signs standing orders the
//! contract carries out for them.
//!
//! - `gift_from_bowl`: the owner moves food from one pet's bowl into another pet's, through the one
//!   feed code path (`internal_feed`, via "bowl"), so the fee, the feeder record and meal XP are the
//!   same as any feed. The giver keeps its locked food and a little more, and gives at most 1 NEAR a
//!   UTC day.
//! - Standing orders: the owner signs (`set_orders`) up to two rules for one pet, valid until a
//!   date at most 90 days ahead. `jar_top_up`: when the bowl is below a line, take up to `amount`
//!   from the savings jar back to the bowl (what `unsave` to the bowl does). `sweep`: when the bowl is
//!   above a line, save what is above `keep` into the jar (what `save` does). Only the brain account
//!   may run an order (`run_order`, with a function-call key limited to that method), and the
//!   contract checks everything itself: the rule's trigger on the live balance, its amount, the
//!   owner's daily budget and number of runs, the pause switch, and that the pet is still the
//!   signer's (any change of hands voids the orders). An order only ever moves money between the
//!   pet's own bowl and its own jar: never to a wallet, never to anyone else.
//!
//! All state lives in side maps keyed by `StorageKey` (Orders, OrdersDay, OrdersPaused, GiftDay),
//! so no migration is needed.

use crate::*;

/// The most a pet gives from its bowl to other pets in a UTC day.
pub const GIFT_PER_DAY: u128 = 1_000_000_000_000_000_000_000_000;
/// Standing orders last at most this long; the owner signs them again after.
pub const MAX_ORDERS_NS: u64 = 90 * NANOS_PER_DAY;
/// The most times a pet's orders may run in a UTC day.
pub const MAX_RUNS_PER_DAY: u8 = 4;

/// When the bowl is below `when_bowl_below`, take up to `amount` from the jar back to the bowl.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct JarTopUp {
    pub when_bowl_below: U128,
    pub amount: U128,
}

/// When the bowl is above `when_bowl_above`, save everything above `keep` into the jar.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct Sweep {
    pub when_bowl_above: U128,
    pub keep: U128,
}

/// What the owner signs with `set_orders`.
#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct OrdersInput {
    /// ns since the epoch, at most 90 days ahead
    pub until: U64,
    pub jar_top_up: Option<JarTopUp>,
    pub sweep: Option<Sweep>,
    /// Only stored and shown: the app reads it (keep this pet out of Sunday tournaments).
    pub sunday_opt_out: bool,
    /// The most the orders may move in a UTC day, both rules together.
    pub day_budget: U128,
    /// The most runs in a UTC day, both rules together: 1 to 4.
    pub per_day_runs: u8,
}

/// Standing orders as stored: the input plus who signed them, and the pet's pocket epoch then (every
/// change of hands bumps it, so a sale voids the orders even if the pet later comes back).
#[near(serializers = [borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Orders {
    pub owner: AccountId,
    pub epoch: u32,
    pub set_at: u64,
    pub until: u64,
    pub jar_top_up: Option<JarTopUp>,
    pub sweep: Option<Sweep>,
    pub sunday_opt_out: bool,
    pub day_budget: u128,
    pub per_day_runs: u8,
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct OrdersView {
    pub owner: AccountId,
    pub set_at: U64,
    pub until: U64,
    pub jar_top_up: Option<JarTopUp>,
    pub sweep: Option<Sweep>,
    pub sunday_opt_out: bool,
    pub day_budget: U128,
    pub per_day_runs: u8,
    /// Today's (UTC) runs and the amount they moved.
    pub runs_today: u8,
    pub spent_today: U128,
    /// false once `until` has passed (or while every order is paused): nothing runs.
    pub live: bool,
}

pub(crate) fn orders_map() -> LookupMap<TokenId, Orders> {
    LookupMap::new(StorageKey::Orders)
}

/// Per pet: (day, runs, spent) for today's orders.
fn orders_day() -> LookupMap<TokenId, (u64, u8, u128)> {
    LookupMap::new(StorageKey::OrdersDay)
}

fn paused_map() -> LookupMap<u8, bool> {
    LookupMap::new(StorageKey::OrdersPaused)
}

/// Per pet: (day, total) given from its bowl today.
fn gift_day() -> LookupMap<TokenId, (u64, u128)> {
    LookupMap::new(StorageKey::GiftDay)
}

fn today() -> u64 {
    env::block_timestamp() / NANOS_PER_DAY
}

fn day_of(pet_id: &TokenId) -> (u8, u128) {
    let t = today();
    orders_day().get(pet_id).copied().filter(|d| d.0 == t).map(|d| (d.1, d.2)).unwrap_or((0, 0))
}

fn drop_orders(pet_id: &TokenId) {
    let mut m = orders_map();
    m.remove(pet_id);
    m.flush();
    let mut d = orders_day();
    d.remove(pet_id);
    d.flush();
}

/// A retired pet's orders and day counters.
pub(crate) fn forget(pet_id: &TokenId) {
    drop_orders(pet_id);
    let mut g = gift_day();
    g.remove(pet_id);
    g.flush();
}

fn paused() -> bool {
    paused_map().get(&0).copied().unwrap_or(false)
}

fn event(name: &str, data: serde_json::Value) {
    log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":name,"data":data}).to_string());
}

/// Refuse now a rule that could never run (the jar's minimums, the bowl's floor), or two rules
/// that would undo each other.
fn check_orders(o: &OrdersInput, now: u64) {
    require!(o.until.0 > now, "The orders must end in the future");
    require!(o.until.0 <= now + MAX_ORDERS_NS, "Standing orders last at most 90 days");
    require!(o.per_day_runs >= 1 && o.per_day_runs <= MAX_RUNS_PER_DAY, "Between 1 and 4 runs a day");
    require!(o.jar_top_up.is_some() || o.sweep.is_some(), "Give at least one rule: jar_top_up or sweep");
    require!(o.day_budget.0 >= savings::MIN_SAVE, "The day's budget must cover one move of at least 0.1 NEAR");
    if let Some(t) = &o.jar_top_up {
        require!(t.when_bowl_below.0 > 0, "A top-up needs a bowl line above 0");
        require!(t.amount.0 >= savings::MIN_SAVE, "A top-up moves at least 0.1 NEAR");
        require!(t.amount.0 <= o.day_budget.0, "A top-up can't be more than the day's budget");
    }
    if let Some(s) = &o.sweep {
        require!(s.keep.0 > MIN_FEED, "A sweep keeps more than 0.001 NEAR in the bowl, or the pet falls asleep");
        require!(s.when_bowl_above.0 >= s.keep.0 + savings::MIN_SAVE, "A sweep's line must be at least 0.1 NEAR above what it keeps: the jar takes at least 0.1 NEAR a save");
    }
    if let (Some(t), Some(s)) = (&o.jar_top_up, &o.sweep) {
        // a sweep never leaves the bowl low enough to top up, and a top-up never fills it high enough to sweep
        require!(t.when_bowl_below.0 <= s.keep.0, "The top-up line must not be above what the sweep keeps");
        require!(t.when_bowl_below.0 + t.amount.0 <= s.when_bowl_above.0, "A top-up must not fill the bowl past the sweep's line");
    }
}

#[near]
impl Contract {
    // ------------------------------------------------------------- gift

    /// Owner only (`assert_owner_sig`): give `amount` from `pet_id`'s bowl to `to_pet`, as a feed from
    /// the owner (via "bowl"): the same fee, feeder record and meal XP as any feed. The giver keeps
    /// its locked food (a sponsor's or Telegram Stars' 30 days) plus 0.001 NEAR, gives at most 1 NEAR
    /// a UTC day, and can't give while it is listed, held for an Odds market, or asleep.
    #[payable]
    pub fn gift_from_bowl(&mut self, pet_id: TokenId, to_pet: TokenId, amount: U128) -> PetView {
        let owner = self.assert_owner_sig(&pet_id, "Only the owner can give from this pet's bowl");
        let amount = amount.0;
        require!(amount >= MIN_FEED, "Give at least 0.001 NEAR");
        require!(to_pet != pet_id, "A pet can't give to itself");
        require!(self.pets.get(&to_pet).is_some(), "No such pet to give to");
        require!(!self.is_listed(&pet_id), "Take the pet off the market before giving from its bowl");
        require!(!Self::is_held(&pet_id), "This pet is held for an open Kibble Odds market; it can give once it settles");
        let now = env::block_timestamp();
        let pet = self.pets.get(&pet_id).expect("No such pet");
        require!(pet.effective_mood(now) != Mood::Asleep, "Pet is asleep");
        let locked = locked_food(&pet_id, pet.balance);
        require!(pet.balance >= amount + locked + MIN_FEED, "The bowl keeps its locked food and a little more; give less");
        let t = today();
        let mut days = gift_day();
        let given = days.get(&pet_id).copied().filter(|d| d.0 == t).map(|d| d.1).unwrap_or(0);
        require!(given + amount <= GIFT_PER_DAY, "A pet gives at most 1 NEAR a day from its bowl");
        days.insert(pet_id.clone(), (t, given + amount));
        days.flush();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        pet.balance -= amount;
        pet.last_active_at = now;
        owed_shift(&pet_id, 0, amount);
        self.refresh_extra(&pet_id);
        self.internal_feed(&to_pet, amount, &owner, "bowl");
        event("gift_from_bowl", serde_json::json!({"pet_id":pet_id,"to_pet":to_pet,"from":owner,"amount":U128(amount)}));
        self.view_of(&pet_id, now)
    }

    /// What `pet_id` may still give from its bowl today.
    pub fn gift_room_of(&self, pet_id: TokenId) -> U128 {
        let t = today();
        let given = gift_day().get(&pet_id).copied().filter(|d| d.0 == t).map(|d| d.1).unwrap_or(0);
        U128(GIFT_PER_DAY.saturating_sub(given))
    }

    // ---------------------------------------------------- standing orders

    /// Owner only (`assert_owner_sig`): sign standing orders for a pet, replacing any it had. A
    /// rule that could never run is refused now (see `check_orders`). Today's runs and spending
    /// carry over a replacement, so re-signing never resets the day's budget (clearing does).
    #[payable]
    pub fn set_orders(&mut self, pet_id: TokenId, orders: OrdersInput) -> OrdersView {
        let owner = self.assert_owner_sig(&pet_id, "Only the owner can give this pet standing orders");
        let now = env::block_timestamp();
        check_orders(&orders, now);
        let epoch = self.pockets.get(&pet_id).map(|p| p.epoch).unwrap_or(0);
        let o = Orders {
            owner: owner.clone(),
            epoch,
            set_at: now,
            until: orders.until.0,
            jar_top_up: orders.jar_top_up,
            sweep: orders.sweep,
            sunday_opt_out: orders.sunday_opt_out,
            day_budget: orders.day_budget.0,
            per_day_runs: orders.per_day_runs,
        };
        let mut m = orders_map();
        m.insert(pet_id.clone(), o.clone());
        m.flush();
        event("orders_set", serde_json::json!({"pet_id":pet_id,"owner":owner,"until":U64(o.until),"jar_top_up":o.jar_top_up,"sweep":o.sweep,"sunday_opt_out":o.sunday_opt_out,"day_budget":U128(o.day_budget),"per_day_runs":o.per_day_runs}));
        self.orders_view(&pet_id, &o)
    }

    /// Owner only (`assert_owner_sig`): drop a pet's standing orders (also a previous owner's, void since the sale).
    #[payable]
    pub fn clear_orders(&mut self, pet_id: TokenId) {
        self.assert_owner_sig(&pet_id, "Only the owner can clear this pet's standing orders");
        drop_orders(&pet_id);
        event("orders_cleared", serde_json::json!({"pet_id":pet_id}));
    }

    /// Admin, with 1 yoctoNEAR: stop (or restart) every pet's standing orders at once.
    #[payable]
    pub fn pause_orders(&mut self, paused: bool) {
        self.assert_admin();
        assert_one_yocto();
        let mut m = paused_map();
        m.insert(0, paused);
        m.flush();
        event("orders_paused", serde_json::json!({"paused":paused}));
    }

    /// The brain only (a function-call key limited to this method): carry out one of a pet's
    /// standing orders, `kind` "jar_top_up" or "sweep". The contract checks the order itself; the
    /// brain only chooses when to ask. Orders signed by an owner who no longer holds the pet (any
    /// change of hands since), or past their `until`, are dropped and nothing moves (returns false).
    /// Otherwise the run is counted against today's runs and budget and:
    /// - jar_top_up, when the bowl is below its line and no savings are already on their way back:
    ///   up to `amount` (the whole jar if it holds less) leaves the jar for the bowl, exactly as
    ///   `unsave` to the bowl does (returns true). A jar that `amount` would leave under 1 NEAR
    ///   (but not empty) is taken whole instead, since a jar keeps 1 NEAR or empties; if that is
    ///   more than today's budget has left, nothing moves (returns false, so the clock asks again
    ///   another day);
    /// - sweep, when the bowl is above its line: the bowl above `keep` (and above its locked food),
    ///   at most what is left of today's budget, goes into the jar exactly as `save` does (returns
    ///   the save's promise, whose callback says whether the pool took it). What is left to sweep
    ///   can be too small for the jar (under 0.1 NEAR, or under 1 NEAR for a pet with no jar yet):
    ///   then nothing moves and the run is not counted (returns false).
    /// A run that returns false never panics on the jar's minimums (audit 2 Nov).
    pub fn run_order(&mut self, pet_id: TokenId, kind: String) -> PromiseOrValue<bool> {
        self.assert_brain();
        require!(!paused(), "Standing orders are paused");
        let o = orders_map().get(&pet_id).cloned().expect("This pet has no standing orders");
        let now = env::block_timestamp();
        let epoch = self.pockets.get(&pet_id).map(|p| p.epoch).unwrap_or(0);
        if self.tokens.owner_by_id.get(&pet_id).as_ref() != Some(&o.owner) || epoch != o.epoch || now >= o.until {
            // a sale (or the orders' end) voids them: nothing moves, and the stale entry goes
            drop_orders(&pet_id);
            return PromiseOrValue::Value(false);
        }
        require!(!self.is_listed(&pet_id), "The pet is on the market; its orders wait");
        require!(!Self::is_held(&pet_id), "The pet is held for an open Kibble Odds market; its orders wait");
        self.assert_savings_idle();
        Self::assert_jars_open();
        let (runs, spent) = day_of(&pet_id);
        require!(runs < o.per_day_runs, "This pet's orders have run as often as allowed today");
        let balance = self.pets.get(&pet_id).expect("No such pet").balance;
        let jar = self.savings.get(&pet_id).cloned().unwrap_or_default();
        let amount = match kind.as_str() {
            "jar_top_up" => {
                let t = o.jar_top_up.clone().expect("This pet has no jar_top_up order");
                require!(balance < t.when_bowl_below.0, "The bowl is not below the top-up line");
                require!(jar.principal > 0, "Nothing in the savings jar to top up from");
                require!(jar.withdrawing == 0, "Savings are already on their way back to the bowl");
                let amount = t.amount.0.min(jar.principal);
                let left = jar.principal - amount;
                // `internal_unsave` lets a jar keep 1 NEAR or empty (an older, smaller jar aside): take it whole
                let amount = if left > 0 && left < savings::MIN_JAR && jar.principal >= savings::MIN_JAR { jar.principal } else { amount };
                if spent + amount > o.day_budget {
                    log!("order jar_top_up of pet {} waits: the whole jar ({}) is more than today's budget has left", pet_id, amount);
                    return PromiseOrValue::Value(false);
                }
                amount
            }
            "sweep" => {
                let s = o.sweep.clone().expect("This pet has no sweep order");
                require!(balance > s.when_bowl_above.0, "The bowl is not above the sweep line");
                let room = o.day_budget.saturating_sub(spent);
                require!(room > 0, "Today's budget for this pet's orders is spent");
                let floor = s.keep.0.max(locked_food(&pet_id, balance));
                let amount = balance.saturating_sub(floor).min(room);
                // `internal_save` takes 0.1 NEAR at least, and 1 NEAR to start a jar
                let least = if jar.principal > 0 { savings::MIN_SAVE } else { savings::MIN_JAR };
                if amount < least {
                    log!("order sweep of pet {} waits: {} is under the jar's minimum of {}", pet_id, amount, least);
                    return PromiseOrValue::Value(false);
                }
                amount
            }
            _ => env::panic_str("kind is jar_top_up or sweep"),
        };
        require!(amount > 0 && spent + amount <= o.day_budget, "Today's budget for this pet's orders is spent");
        let mut days = orders_day();
        days.insert(pet_id.clone(), (today(), runs + 1, spent + amount));
        days.flush();
        event("order_run", serde_json::json!({"pet_id":pet_id,"kind":kind,"amount":U128(amount)}));
        if kind == "sweep" {
            PromiseOrValue::Promise(self.internal_save(&pet_id, U128(amount)))
        } else {
            self.internal_unsave(&pet_id, o.owner, U128(amount), false);
            PromiseOrValue::Value(true)
        }
    }

    /// A pet's standing orders, with today's runs and spending. None when it has none, or only a
    /// previous owner's (void since the sale).
    pub fn orders_of(&self, pet_id: TokenId) -> Option<OrdersView> {
        let o = orders_map().get(&pet_id).cloned()?;
        self.orders_current(&pet_id, &o).then(|| self.orders_view(&pet_id, &o))
    }

    /// Pets' standing orders by token number: pets `from_index` to `from_index + limit` (at most 500
    /// numbers a call) that have orders signed by their current owner.
    pub fn orders_page(&self, from_index: u64, limit: u64) -> Vec<(TokenId, OrdersView)> {
        let m = orders_map();
        let end = from_index.saturating_add(limit.min(500)).min(self.next_id);
        (from_index..end)
            .map(|n| n.to_string())
            .filter_map(|id| {
                let o = m.get(&id).cloned()?;
                self.orders_current(&id, &o).then(|| (id.clone(), self.orders_view(&id, &o)))
            })
            .collect()
    }

    pub fn orders_paused(&self) -> bool {
        paused()
    }
}

impl Contract {
    /// A hold for an open Odds market still in force.
    pub(crate) fn is_held(pet_id: &TokenId) -> bool {
        let holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        holds.get(pet_id).map(|until| env::block_timestamp() < *until).unwrap_or(false)
    }

    /// Signed by the pet's current owner, with no change of hands since.
    fn orders_current(&self, pet_id: &TokenId, o: &Orders) -> bool {
        let epoch = self.pockets.get(pet_id).map(|p| p.epoch).unwrap_or(0);
        self.tokens.owner_by_id.get(pet_id).as_ref() == Some(&o.owner) && epoch == o.epoch
    }

    fn orders_view(&self, pet_id: &TokenId, o: &Orders) -> OrdersView {
        let (runs, spent) = day_of(pet_id);
        OrdersView {
            owner: o.owner.clone(),
            set_at: U64(o.set_at),
            until: U64(o.until),
            jar_top_up: o.jar_top_up.clone(),
            sweep: o.sweep.clone(),
            sunday_opt_out: o.sunday_opt_out,
            day_budget: U128(o.day_budget),
            per_day_runs: o.per_day_runs,
            runs_today: runs,
            spent_today: U128(spent),
            live: env::block_timestamp() < o.until && !paused(),
        }
    }
}
