//! Kibble market (market.kibble.near): a pet market priced on the money inside each pet.
//!
//! A Kibble pet is an NEP-171 NFT in pets.kibble.near that holds NEAR: its bowl and its savings jar, its
//! *book value* (the app calls it "the kibble inside"). Owners list pets; anyone can make an offer on any pet,
//! listed or not, or a *stat offer* on any pet that matches ("a bot, level 8+, 10+ duel wins").
//!
//! - **Listing:** the owner calls `nft_approve(pet, market, {"price": ".."})` on the pets contract. The pet
//!   stays in the owner's wallet until it sells (and, approved, counts as listed there: no staking,
//!   shopping or pocket spending meanwhile).
//! - **Buying:** `buy(pet, approval_id, min_book)` with the price attached. Before the pet moves, the market
//!   reads it: if its book value is below `min_book` (what the buyer saw), the sale stops and the buyer is
//!   refunded. That is the *kibble guarantee*.
//! - **Offers:** `make_offer(pet, min_book, days)` / `make_stat_offer(criteria, min_book, days)` lock the
//!   attached NEAR here (plus a refundable storage deposit) until accepted, withdrawn or expired (then anyone
//!   can return it).
//! - **Accepting:** the owner calls `nft_approve(pet, market, {"accept": "<offer id>"})`. The market reads the
//!   pet, checks the offer's pet or stats and its `min_book`, moves the pet to the buyer, and pays the owner.
//! - **Fees:** 5% of the premium over book value, at least 1% of the price, to Kibble; 1% of the price fed into
//!   the pet's own bowl. The split is fixed when a sale starts; later config changes don't reach it.
//!
//! Safety (review of 30 Oct, contracts/market/REVIEW.md): every sale in flight has a record (`pending`), and
//! anyone can `recover` one that is stuck after two hours; callbacks read results by hand and never panic on
//! bad data; ids and criteria are bounded; offers carry a storage deposit; and after every state-growing call
//! the contract must still hold every yocto it owes plus its storage (`assert_solvent`).

use near_sdk::json_types::{U128, U64};
use near_sdk::serde::Deserialize;
use near_sdk::store::{IterableMap, IterableSet, LookupMap};
use near_sdk::{assert_one_yocto, env, ext_contract, log, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise, PromiseError, PromiseOrValue};

pub type PetId = String;

pub const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const MILLI: u128 = NEAR / 1000;
const BPS: u128 = 10_000;
const DAY: u64 = 86_400_000_000_000;
const HOUR: u64 = 3_600_000_000_000;
const ONE_YOCTO: NearToken = NearToken::from_yoctonear(1);
/// The pets contract refuses feeds under 0.001 NEAR: a smaller bowl share goes to the seller.
const MIN_FEED: u128 = MILLI;
/// Refundable deposit on each offer: pays its storage (an offer is under 1 KB once ids are bounded).
pub const OFFER_DEPOSIT: u128 = 10 * MILLI;
/// A sale still in flight after this long may be settled or unwound by anyone (`recover`).
const STUCK_AFTER: u64 = 2 * HOUR;
const MAX_LISTED: u32 = 2_000;
const MAX_PER_PET: usize = 50;
const MAX_STAT_OFFERS: u32 = 500;
const MAX_RESULT: usize = 65_536;
pub const SPECIES: [&str; 6] = ["cat", "pup", "frog", "owl", "bot", "blob"];

// each callback carries the gas of the calls it makes: checked → transfer + settled; settled → feed + fed + paid
const GAS_VIEW: Gas = Gas::from_tgas(10);
/// The least a `buy` attaches: the view, the transfer and the settle with room to spare.
const BUY_GAS: Gas = Gas::from_tgas(250);
const GAS_TRANSFER: Gas = Gas::from_tgas(20);
const GAS_FEED: Gas = Gas::from_tgas(20);
const GAS_SMALL: Gas = Gas::from_tgas(10);
const GAS_FED: Gas = Gas::from_tgas(20);
const GAS_SETTLED: Gas = Gas::from_tgas(75);
const GAS_CHECKED: Gas = Gas::from_tgas(115);

#[derive(BorshStorageKey)]
#[near]
enum Key {
    Listings,
    Offers,
    ByBuyer,
    ByPet,
    StatIds,
    Pending,
    Owed,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    /// Kibble's cut of the premium over book value (500 = 5%).
    pub premium_fee_bps: u16,
    /// The least Kibble takes, as a share of the price (100 = 1%).
    pub min_fee_bps: u16,
    /// The share of the price fed into the pet's own bowl (100 = 1%).
    pub bowl_bps: u16,
    /// The smallest price or offer, in yoctoNEAR.
    pub min_price: U128,
    /// Flat fee to post a stat offer.
    pub stat_offer_fee: U128,
    /// The longest an offer may run, in days.
    pub max_days: u32,
    /// How many open offers one account may hold.
    pub max_offers_per_buyer: u32,
}

impl Default for Config {
    fn default() -> Self {
        Self { premium_fee_bps: 500, min_fee_bps: 100, bowl_bps: 100, min_price: U128(100 * MILLI), stat_offer_fee: U128(10 * MILLI), max_days: 30, max_offers_per_buyer: 20 }
    }
}

/// The fee rates a sale was started under.
#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fees {
    pub premium_fee_bps: u16,
    pub min_fee_bps: u16,
    pub bowl_bps: u16,
}

impl Config {
    fn fees(&self) -> Fees {
        Fees { premium_fee_bps: self.premium_fee_bps, min_fee_bps: self.min_fee_bps, bowl_bps: self.bowl_bps }
    }
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Listing {
    pub pet_id: PetId,
    pub seller: AccountId,
    pub price: U128,
    pub approval_id: u64,
    pub listed_at: U64,
}

/// What a stat offer asks for. Every field set must hold when the owner accepts.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Criteria {
    /// One of cat, pup, frog, owl, bot, blob.
    pub species: Option<String>,
    pub min_level: Option<u32>,
    pub min_wins: Option<u32>,
    pub min_age_days: Option<u64>,
    /// Some(true): must have a rare trait. Some(false): must not.
    pub rare_trait: Option<bool>,
}

impl Criteria {
    /// Whether it asks for anything at all (a criteria every pet meets is refused).
    fn names_something(&self) -> bool {
        self.species.is_some() || self.min_level.unwrap_or(0) > 1 || self.min_wins.unwrap_or(0) > 0 || self.min_age_days.unwrap_or(0) > 0 || self.rare_trait.is_some()
    }
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    /// One pet, by id.
    Pet(PetId),
    /// The first pet whose owner accepts and that matches.
    Match(Criteria),
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub id: U64,
    pub buyer: AccountId,
    pub amount: U128,
    /// Refunded with the offer; pays its storage meanwhile.
    pub deposit: U128,
    pub target: Target,
    /// The sale fails, and the buyer keeps their NEAR, if the pet's bowl + savings are below this.
    pub min_book: U128,
    pub created_at: U64,
    pub expires_at: U64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub enum Sale {
    Listing { listing: Listing, buyer: AccountId, min_book: U128 },
    Offer { offer: Offer },
}

/// A sale in flight: from the moment it starts until the pet has moved and everyone is paid, or it is undone.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Pending {
    pub sale: Sale,
    pub seller: AccountId,
    pub buyer: AccountId,
    pub price: U128,
    pub approval_id: u64,
    pub fees: Fees,
    /// Set once the pet has been read and passed: the transfer is under way.
    pub book: Option<U128>,
    pub started_at: U64,
}

/// The fields of the pets contract's PetView this market reads (the rest are ignored).
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PetFacts {
    pub id: PetId,
    pub species: String,
    pub rare_trait: String,
    pub balance: U128,
    #[serde(default)]
    pub savings: U128,
    pub level: u32,
    pub duel_wins: u32,
    pub age_days: u64,
    #[serde(default)]
    pub abandoned: bool,
}

impl PetFacts {
    /// Book value: the NEAR inside the pet (bowl + savings jar).
    pub fn book(&self) -> u128 {
        self.balance.0.saturating_add(self.savings.0)
    }
}

fn has_rare(p: &PetFacts) -> bool {
    !(p.rare_trait.is_empty() || p.rare_trait.eq_ignore_ascii_case("none"))
}

/// Why a pet does or doesn't fit an offer (None: it fits).
pub fn mismatch(c: &Criteria, p: &PetFacts) -> Option<String> {
    if let Some(s) = &c.species {
        if !s.eq_ignore_ascii_case(&p.species) {
            return Some(format!("wants a {}, this is a {}", s, p.species));
        }
    }
    if let Some(l) = c.min_level {
        if p.level < l {
            return Some(format!("wants level {}+, this pet is level {}", l, p.level));
        }
    }
    if let Some(w) = c.min_wins {
        if p.duel_wins < w {
            return Some(format!("wants {}+ duel wins, this pet has {}", w, p.duel_wins));
        }
    }
    if let Some(a) = c.min_age_days {
        if p.age_days < a {
            return Some(format!("wants {}+ days old, this pet is {}", a, p.age_days));
        }
    }
    match c.rare_trait {
        Some(true) if !has_rare(p) => return Some("wants a rare trait".into()),
        Some(false) if has_rare(p) => return Some("wants no rare trait".into()),
        _ => {}
    }
    None
}

/// The split of a sale: (Kibble's fee, the pet's bowl share, the seller's pay).
pub fn split(f: &Fees, price: u128, book: u128) -> (u128, u128, u128) {
    let premium = price.saturating_sub(book);
    let fee = (premium * f.premium_fee_bps as u128 / BPS).max(price * f.min_fee_bps as u128 / BPS);
    let bowl = price * f.bowl_bps as u128 / BPS;
    let bowl = if bowl >= MIN_FEED { bowl } else { 0 };
    let fee = fee.min(price - bowl);
    (fee, bowl, price - fee - bowl)
}

/// A pet id as the pets contract mints them: 1 to 20 decimal digits.
pub fn valid_pet_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
}

/// Whether the last promise succeeded (a success with a long result is still a success).
fn promise_ok() -> bool {
    matches!(env::promise_result_checked(0, 0), Ok(_) | Err(PromiseError::TooLong(_)))
}

/// The pet the pets contract returned, or None if the call failed or its answer can't be read.
fn pet_result() -> Option<PetFacts> {
    let bytes = env::promise_result_checked(0, MAX_RESULT).ok()?;
    near_sdk::serde_json::from_slice::<Option<PetFacts>>(&bytes).ok().flatten()
}

#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct ApproveMsg {
    price: Option<U128>,
    accept: Option<U64>,
}

#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct TokenOwner {
    owner_id: AccountId,
}

#[ext_contract(ext_pets)]
#[allow(dead_code)]
trait Pets {
    fn get_pet(&self, pet_id: PetId);
    fn nft_token(&self, token_id: PetId);
    fn nft_transfer(&mut self, receiver_id: AccountId, token_id: PetId, approval_id: Option<u64>, memo: Option<String>);
    fn nft_is_approved(&self, token_id: PetId, approved_account_id: AccountId, approval_id: Option<u64>);
    fn feed(&mut self, pet_id: PetId);
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct Contract {
    pub owner: AccountId,
    pub pets: AccountId,
    pub config: Config,
    listings: IterableMap<PetId, Listing>,
    offers: IterableMap<u64, Offer>,
    by_buyer: LookupMap<AccountId, Vec<u64>>,
    by_pet: LookupMap<PetId, Vec<u64>>,
    stat_ids: IterableSet<u64>,
    pending: LookupMap<PetId, Pending>,
    owed: LookupMap<AccountId, u128>,
    next_offer: u64,
    /// Every yoctoNEAR owed to others: open offers (not their deposits), sales in flight, payments in flight, owed.
    pub escrow: u128,
    /// Kibble's fees, withdrawable by the owner.
    pub fees: u128,
    pub sales: u64,
    pub volume: u128,
}

#[near]
impl Contract {
    #[init]
    pub fn new(owner: AccountId, pets: AccountId) -> Self {
        Self {
            owner,
            pets,
            config: Config::default(),
            listings: IterableMap::new(Key::Listings),
            offers: IterableMap::new(Key::Offers),
            by_buyer: LookupMap::new(Key::ByBuyer),
            by_pet: LookupMap::new(Key::ByPet),
            stat_ids: IterableSet::new(Key::StatIds),
            pending: LookupMap::new(Key::Pending),
            owed: LookupMap::new(Key::Owed),
            next_offer: 1,
            escrow: 0,
            fees: 0,
            sales: 0,
            volume: 0,
        }
    }

    // ============================================================== listings and acceptance

    /// NEP-178 receiver: a listing (`{"price": ".."}`) or the acceptance of an offer (`{"accept": "<id>"}`).
    /// Send it with plenty of gas (the app attaches 300 TGas): an acceptance reads the pet and moves it.
    pub fn nft_on_approve(&mut self, token_id: PetId, owner_id: AccountId, approval_id: u64, msg: String) -> PromiseOrValue<()> {
        require!(env::predecessor_account_id() == self.pets, "Only the pets contract");
        require!(valid_pet_id(&token_id), "Not a Kibble pet id");
        let m: ApproveMsg = near_sdk::serde_json::from_str(&msg).unwrap_or_else(|_| env::panic_str("msg must be {\"price\":\"..\"} or {\"accept\":\"<offer id>\"}"));
        require!(!self.pending.contains_key(&token_id), "A sale of this pet is already settling");
        if let Some(id) = m.accept {
            return PromiseOrValue::Promise(self.start_accept(token_id, owner_id, approval_id, id.0));
        }
        let price = m.price.unwrap_or_else(|| env::panic_str("msg must name a price or an offer to accept"));
        require!(price.0 >= self.config.min_price.0, "Price is below the market's minimum");
        require!(self.listings.len() < MAX_LISTED || self.listings.contains_key(&token_id), "The market is full; try again later");
        self.listings.insert(token_id.clone(), Listing { pet_id: token_id.clone(), seller: owner_id.clone(), price, approval_id, listed_at: U64(env::block_timestamp()) });
        emit("list", near_sdk::serde_json::json!({ "pet_id": token_id, "seller": owner_id, "price": price, "approval_id": approval_id }));
        self.assert_solvent();
        PromiseOrValue::Value(())
    }

    /// The seller takes a listing down (the approval stays on the pet until they revoke it).
    pub fn unlist(&mut self, pet_id: PetId) {
        let l = self.listings.get(&pet_id).expect("Not listed").clone();
        require!(l.seller == env::predecessor_account_id(), "Only the seller");
        self.listings.remove(&pet_id);
        emit("unlist", near_sdk::serde_json::json!({ "pet_id": pet_id }));
    }

    /// Anyone may clear a listing the pets contract no longer backs (the pet was sold or the approval revoked).
    pub fn prune_listing(&mut self, pet_id: PetId) -> Promise {
        let l = self.listings.get(&pet_id).expect("Not listed").clone();
        ext_pets::ext(self.pets.clone())
            .with_static_gas(GAS_VIEW)
            .nft_is_approved(pet_id.clone(), env::current_account_id(), Some(l.approval_id))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_SMALL).on_prune_checked(pet_id, l.approval_id))
    }

    #[private]
    pub fn on_prune_checked(&mut self, pet_id: PetId, approval_id: u64) -> bool {
        // a clear "no" or a failed view (a retired pet) drops it; only the listing that was checked
        let gone = match env::promise_result_checked(0, 8) {
            Ok(b) => b == b"false",
            Err(_) => true,
        };
        if gone && self.listings.get(&pet_id).map(|l| l.approval_id) == Some(approval_id) {
            self.listings.remove(&pet_id);
            emit("unlist", near_sdk::serde_json::json!({ "pet_id": pet_id, "pruned": true }));
            return true;
        }
        false
    }

    /// Buy a listed pet. Attach exactly the price. `approval_id` is the listing you saw, and `min_book` the
    /// book value you saw: if the pet holds less when the sale settles, it stops and you are refunded.
    #[payable]
    pub fn buy(&mut self, pet_id: PetId, approval_id: u64, min_book: U128) -> Promise {
        // enough gas for the settle after the transfer (7 Nov scan): a buy with just the fixed budgets could leave
        // `on_settled` short, and a buyer who then moved the pet could have `recover` undo a sale that happened
        require!(env::prepaid_gas() >= BUY_GAS, "Attach at least 250 Tgas");
        let l = self.listings.get(&pet_id).expect("Not listed").clone();
        require!(l.approval_id == approval_id, "The listing changed since you looked: check it and buy again");
        let paid = env::attached_deposit().as_yoctonear();
        require!(paid == l.price.0, "Attach exactly the price");
        let buyer = env::predecessor_account_id();
        require!(buyer != l.seller, "You already own it");
        require!(!self.pending.contains_key(&pet_id), "A sale of this pet is already settling");
        self.listings.remove(&pet_id);
        self.escrow += paid;
        let p = Pending {
            sale: Sale::Listing { listing: l.clone(), buyer: buyer.clone(), min_book },
            seller: l.seller,
            buyer,
            price: l.price,
            approval_id,
            fees: self.config.fees(),
            book: None,
            started_at: U64(env::block_timestamp()),
        };
        self.pending.insert(pet_id.clone(), p);
        self.assert_solvent();
        self.read_pet(&pet_id).then(Self::ext(env::current_account_id()).with_static_gas(GAS_CHECKED).on_checked(pet_id))
    }

    // ============================================================== offers

    /// Offer NEAR for one pet, listed or not. Attach the offer plus `OFFER_DEPOSIT` (0.01 NEAR, returned with
    /// the offer). It is locked here until the owner accepts, you withdraw it, or it expires. The sale fails
    /// safely if the pet's book value is below `min_book`.
    #[payable]
    pub fn make_offer(&mut self, pet_id: PetId, min_book: Option<U128>, days: Option<u32>) -> U64 {
        require!(valid_pet_id(&pet_id), "Not a Kibble pet id");
        let n = self.by_pet.get(&pet_id).map(|v| v.len()).unwrap_or(0);
        require!(n < MAX_PER_PET, "This pet has too many open offers; try again later");
        let deposit = env::attached_deposit().as_yoctonear();
        require!(deposit > OFFER_DEPOSIT, "Attach the offer plus the 0.01 NEAR deposit");
        self.open_offer(Target::Pet(pet_id), deposit - OFFER_DEPOSIT, min_book, days)
    }

    /// Offer NEAR for the first pet that matches `criteria` and whose owner accepts. Attach the offer plus
    /// `OFFER_DEPOSIT` plus the stat-offer fee. Checked on chain when they accept.
    #[payable]
    pub fn make_stat_offer(&mut self, criteria: Criteria, min_book: Option<U128>, days: Option<u32>) -> U64 {
        require!(criteria.names_something(), "Name at least one stat");
        if let Some(s) = &criteria.species {
            require!(SPECIES.iter().any(|k| k.eq_ignore_ascii_case(s)), "Species must be cat, pup, frog, owl, bot or blob");
        }
        require!(criteria.min_level.unwrap_or(0) <= 1000 && criteria.min_wins.unwrap_or(0) <= 1_000_000 && criteria.min_age_days.unwrap_or(0) <= 100_000, "Stats out of range");
        require!(self.stat_ids.len() < MAX_STAT_OFFERS, "The wanted board is full; try again later");
        let fee = self.config.stat_offer_fee.0;
        let deposit = env::attached_deposit().as_yoctonear();
        require!(deposit > fee + OFFER_DEPOSIT, "Attach the offer plus the deposit and the stat-offer fee");
        self.fees += fee;
        let criteria = Criteria { species: criteria.species.map(|s| s.to_ascii_lowercase()), ..criteria };
        self.open_offer(Target::Match(criteria), deposit - fee - OFFER_DEPOSIT, min_book, days)
    }

    fn open_offer(&mut self, target: Target, amount: u128, min_book: Option<U128>, days: Option<u32>) -> U64 {
        require!(amount >= self.config.min_price.0, "The offer is below the market's minimum");
        let days = days.unwrap_or(7);
        require!(days >= 1 && days <= self.config.max_days, "An offer runs 1 to max_days days");
        let buyer = env::predecessor_account_id();
        let mine = self.by_buyer.get(&buyer).map(|v| v.len()).unwrap_or(0) as u32;
        require!(mine < self.config.max_offers_per_buyer, "You have too many open offers; withdraw one first");
        let id = self.next_offer;
        self.next_offer += 1;
        let now = env::block_timestamp();
        let o = Offer { id: U64(id), buyer, amount: U128(amount), deposit: U128(OFFER_DEPOSIT), target, min_book: min_book.unwrap_or(U128(0)), created_at: U64(now), expires_at: U64(now + days as u64 * DAY) };
        emit("offer", near_sdk::serde_json::json!({ "offer": &o }));
        self.board_insert(o);
        self.escrow += amount;
        self.assert_solvent();
        U64(id)
    }

    /// Take your offer back, any time before it is accepted.
    pub fn withdraw_offer(&mut self, offer_id: U64) -> PromiseOrValue<()> {
        let o = self.offers.get(&offer_id.0).expect("No such offer").clone();
        require!(o.buyer == env::predecessor_account_id(), "Only the buyer");
        self.close_offer(o, "withdrawn")
    }

    /// Anyone may return an expired offer to its buyer.
    pub fn expire_offer(&mut self, offer_id: U64) -> PromiseOrValue<()> {
        let o = self.offers.get(&offer_id.0).expect("No such offer").clone();
        require!(env::block_timestamp() >= o.expires_at.0, "Not expired yet");
        self.close_offer(o, "expired")
    }

    fn close_offer(&mut self, o: Offer, why: &str) -> PromiseOrValue<()> {
        self.board_remove(&o);
        self.escrow = self.escrow.saturating_sub(o.amount.0);
        emit("offer_closed", near_sdk::serde_json::json!({ "id": o.id, "why": why }));
        // the deposit came in with the offer and paid its storage, now freed
        self.pay(o.buyer, o.amount.0 + o.deposit.0)
    }

    fn start_accept(&mut self, pet_id: PetId, owner: AccountId, approval_id: u64, offer_id: u64) -> Promise {
        let o = self.offers.get(&offer_id).unwrap_or_else(|| env::panic_str("No such offer")).clone();
        require!(env::block_timestamp() < o.expires_at.0, "That offer has expired");
        require!(o.buyer != owner, "You can't accept your own offer");
        if let Target::Pet(p) = &o.target {
            require!(*p == pet_id, "That offer is for another pet");
        }
        // off the board while it settles, so it can't be withdrawn or accepted twice; a listing of this pet
        // is superseded (its approval id is replaced by this one)
        self.board_remove(&o);
        self.listings.remove(&pet_id);
        let p = Pending { sale: Sale::Offer { offer: o.clone() }, seller: owner, buyer: o.buyer.clone(), price: o.amount, approval_id, fees: self.config.fees(), book: None, started_at: U64(env::block_timestamp()) };
        self.pending.insert(pet_id.clone(), p);
        self.assert_solvent();
        self.read_pet(&pet_id).then(Self::ext(env::current_account_id()).with_static_gas(GAS_CHECKED).on_checked(pet_id))
    }

    // ============================================================== settlement

    /// After reading the pet: refuse (refund the buyer, or put the offer back) or move the pet.
    #[private]
    pub fn on_checked(&mut self, pet_id: PetId) -> PromiseOrValue<()> {
        let Some(mut p) = self.pending.get(&pet_id).cloned() else { return PromiseOrValue::Value(()) };
        let pet = pet_result();
        let refusal = match (&pet, &p.sale) {
            (None, _) => Some("the pet could not be read".to_string()),
            (Some(f), _) if f.abandoned => Some("the pet was given up to the shelter".to_string()),
            (Some(f), Sale::Listing { min_book, .. }) if f.book() < min_book.0 => Some(format!("its book value fell to {}, below the {} the buyer saw", f.book(), min_book.0)),
            (Some(f), Sale::Offer { offer }) if f.book() < offer.min_book.0 => Some(format!("its book value {} is below the offer's {}", f.book(), offer.min_book.0)),
            (Some(f), Sale::Offer { offer: Offer { target: Target::Match(c), .. } }) => mismatch(c, f),
            _ => None,
        };
        if let Some(why) = refusal {
            log!("sale of {} stopped: {}", pet_id, why);
            self.pending.remove(&pet_id);
            return self.unwind(&pet_id, p);
        }
        p.book = Some(U128(pet.map(|f| f.book()).unwrap_or(0)));
        let (buyer, approval_id) = (p.buyer.clone(), p.approval_id);
        self.pending.insert(pet_id.clone(), p);
        PromiseOrValue::Promise(
            ext_pets::ext(self.pets.clone())
                .with_attached_deposit(ONE_YOCTO)
                .with_static_gas(GAS_TRANSFER)
                .nft_transfer(buyer, pet_id.clone(), Some(approval_id), Some("kibble market".into()))
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_SETTLED).on_settled(pet_id)),
        )
    }

    /// After the pet's transfer: settle, or undo if it didn't move.
    #[private]
    pub fn on_settled(&mut self, pet_id: PetId) -> PromiseOrValue<()> {
        let Some(p) = self.pending.remove(&pet_id) else { return PromiseOrValue::Value(()) };
        if promise_ok() {
            self.settle(&pet_id, p)
        } else {
            log!("transfer of {} failed", pet_id);
            self.unwind(&pet_id, p)
        }
    }

    /// A sale stuck in flight for two hours (a callback that ran out of gas, a pets upgrade it couldn't read):
    /// anyone may finish it. The market asks the pets contract who owns the pet: the buyer means it moved, so
    /// the seller is paid; anyone else means it didn't, so the buyer is refunded or the offer goes back.
    pub fn recover(&mut self, pet_id: PetId) -> Promise {
        let p = self.pending.get(&pet_id).expect("No sale of this pet is in flight").clone();
        require!(env::block_timestamp() >= p.started_at.0 + STUCK_AFTER, "Give it two hours to finish by itself");
        ext_pets::ext(self.pets.clone())
            .with_static_gas(GAS_VIEW)
            .nft_token(pet_id.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_SETTLED).on_recover_checked(pet_id))
    }

    #[private]
    pub fn on_recover_checked(&mut self, pet_id: PetId) -> PromiseOrValue<()> {
        let owner = env::promise_result_checked(0, MAX_RESULT).ok().and_then(|b| near_sdk::serde_json::from_slice::<Option<TokenOwner>>(&b).ok());
        let Some(owner) = owner else {
            log!("recover {}: the pets contract couldn't be read; try again later", pet_id);
            return PromiseOrValue::Value(());
        };
        let Some(p) = self.pending.remove(&pet_id) else { return PromiseOrValue::Value(()) };
        match owner {
            Some(t) if t.owner_id == p.buyer => {
                log!("recover {}: the buyer has it, settling", pet_id);
                self.settle(&pet_id, p)
            }
            _ => {
                log!("recover {}: it didn't move, undoing", pet_id);
                self.unwind(&pet_id, p)
            }
        }
    }

    /// The pet moved: pay the seller, feed the pet its share, keep the fee (all at the rates the sale started under).
    fn settle(&mut self, pet_id: &PetId, p: Pending) -> PromiseOrValue<()> {
        let book = p.book.map(|b| b.0).unwrap_or(0);
        let (fee, bowl, to_seller) = split(&p.fees, p.price.0, book);
        self.listings.remove(pet_id);
        self.escrow = self.escrow.saturating_sub(p.price.0);
        self.fees += fee;
        self.sales += 1;
        self.volume += p.price.0;
        let offer_id = match &p.sale {
            Sale::Offer { offer } => Some(offer.id),
            _ => None,
        };
        emit("sale", near_sdk::serde_json::json!({ "pet_id": pet_id, "seller": &p.seller, "buyer": &p.buyer, "price": p.price, "book": U128(book), "fee": U128(fee), "to_bowl": U128(bowl), "offer": offer_id }));
        // an accepted offer's storage deposit goes back to its buyer
        if let Sale::Offer { offer } = &p.sale {
            let _ = self.pay(offer.buyer.clone(), offer.deposit.0);
        }
        if bowl > 0 {
            self.escrow += bowl;
            // its own receipt, beside the seller's pay; a failed feed pays the seller instead (on_fed)
            let _ = ext_pets::ext(self.pets.clone())
                .with_attached_deposit(NearToken::from_yoctonear(bowl))
                .with_static_gas(GAS_FEED)
                .feed(pet_id.clone())
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_FED).on_fed(p.seller.clone(), U128(bowl)));
        }
        self.pay(p.seller, to_seller)
    }

    /// The pet didn't move: refund a buyer, or put an offer back on the board (returned if it has expired).
    fn unwind(&mut self, pet_id: &PetId, p: Pending) -> PromiseOrValue<()> {
        match p.sale {
            Sale::Listing { listing, buyer, .. } => {
                // the listing stands, unless the seller has listed again since
                if !self.listings.contains_key(pet_id) {
                    self.listings.insert(pet_id.clone(), listing);
                }
                self.escrow = self.escrow.saturating_sub(p.price.0);
                self.pay(buyer, p.price.0)
            }
            Sale::Offer { offer } => {
                let full = matches!(offer.target, Target::Pet(_)) && self.by_pet.get(pet_id).map(|v| v.len() >= MAX_PER_PET).unwrap_or(false);
                self.board_insert(offer.clone());
                if env::block_timestamp() >= offer.expires_at.0 || full {
                    return self.close_offer(offer, "expired while settling");
                }
                PromiseOrValue::Value(())
            }
        }
    }

    /// The pet's share landed in its bowl; if the feed failed, it goes to the seller instead.
    #[private]
    pub fn on_fed(&mut self, seller: AccountId, amount: U128) -> PromiseOrValue<()> {
        self.escrow = self.escrow.saturating_sub(amount.0);
        if promise_ok() {
            return PromiseOrValue::Value(());
        }
        self.pay(seller, amount.0)
    }

    // ============================================================== payments

    /// Send NEAR; a transfer that fails is kept as owed (`withdraw_owed`), never lost.
    fn pay(&mut self, to: AccountId, amount: u128) -> PromiseOrValue<()> {
        if amount == 0 {
            return PromiseOrValue::Value(());
        }
        self.escrow += amount;
        PromiseOrValue::Promise(
            Promise::new(to.clone())
                .transfer(NearToken::from_yoctonear(amount))
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_SMALL).on_paid(to, U128(amount))),
        )
    }

    #[private]
    pub fn on_paid(&mut self, to: AccountId, amount: U128) {
        if promise_ok() {
            self.escrow = self.escrow.saturating_sub(amount.0);
        } else {
            log!("payment of {} to {} kept as owed", amount.0, to);
            let was = self.owed.get(&to).copied().unwrap_or(0);
            self.owed.insert(to, was + amount.0);
        }
    }

    /// Collect a payment that failed earlier.
    pub fn withdraw_owed(&mut self) -> PromiseOrValue<()> {
        let who = env::predecessor_account_id();
        let amount = self.owed.remove(&who).unwrap_or(0);
        require!(amount > 0, "Nothing owed to you");
        self.escrow = self.escrow.saturating_sub(amount);
        self.pay(who, amount)
    }

    // ============================================================== admin

    /// The owner takes Kibble's fees; never from money owed to others or the contract's storage. Attach 1 yocto.
    #[payable]
    pub fn withdraw_fees(&mut self, amount: U128) -> Promise {
        assert_one_yocto();
        self.assert_owner();
        require!(amount.0 <= self.fees, "More than the fees earned");
        // after it leaves, the rest must still cover what's owed and the storage
        let storage = env::storage_usage() as u128 * env::storage_byte_cost().as_yoctonear();
        require!(env::account_balance().as_yoctonear().saturating_sub(amount.0) >= self.escrow + storage, "That would dip into money held for others or the storage");
        self.fees -= amount.0;
        Promise::new(self.owner.clone())
            .transfer(NearToken::from_yoctonear(amount.0))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_SMALL).on_fees_sent(amount))
    }

    #[private]
    pub fn on_fees_sent(&mut self, amount: U128) {
        if !promise_ok() {
            self.fees += amount.0;
        }
    }

    /// The owner sets the fees and limits, within hard bounds: Kibble's cut is at most 10% of the premium and 3%
    /// of the price, the pet's bowl share at most 5%. Sales already in flight keep the rates they started with.
    #[payable]
    pub fn set_config(&mut self, config: Config) {
        assert_one_yocto();
        self.assert_owner();
        require!(config.premium_fee_bps <= 1000 && config.min_fee_bps <= 300 && config.bowl_bps <= 500, "Fees above the hard caps");
        require!(config.max_days >= 1 && config.max_days <= 90, "max_days must be 1 to 90");
        require!(config.min_price.0 >= MIN_FEED && config.min_price.0 <= 1000 * NEAR, "min_price out of range");
        require!(config.stat_offer_fee.0 <= NEAR, "stat_offer_fee must be at most 1 NEAR");
        require!(config.max_offers_per_buyer >= 1 && config.max_offers_per_buyer <= 100, "max_offers_per_buyer must be 1 to 100");
        self.config = config;
        emit("config", near_sdk::serde_json::json!({ "config": &self.config }));
    }

    fn assert_owner(&self) {
        require!(env::predecessor_account_id() == self.owner, "Only the owner");
    }

    /// The contract must hold everything it owes others plus its storage, after any call that adds state.
    fn assert_solvent(&self) {
        let storage = env::storage_usage() as u128 * env::storage_byte_cost().as_yoctonear();
        require!(env::account_balance().as_yoctonear() >= self.escrow + storage, "The market can't cover its storage right now; try again later");
    }

    // ============================================================== the board

    fn board_insert(&mut self, o: Offer) {
        let id = o.id.0;
        let mut mine = self.by_buyer.get(&o.buyer).cloned().unwrap_or_default();
        mine.push(id);
        self.by_buyer.insert(o.buyer.clone(), mine);
        match &o.target {
            Target::Pet(p) => {
                let mut v = self.by_pet.get(p).cloned().unwrap_or_default();
                v.push(id);
                self.by_pet.insert(p.clone(), v);
            }
            Target::Match(_) => {
                self.stat_ids.insert(id);
            }
        }
        self.offers.insert(id, o);
    }

    fn board_remove(&mut self, o: &Offer) {
        let id = o.id.0;
        self.offers.remove(&id);
        if let Some(mut v) = self.by_buyer.get(&o.buyer).cloned() {
            v.retain(|x| *x != id);
            if v.is_empty() {
                self.by_buyer.remove(&o.buyer);
            } else {
                self.by_buyer.insert(o.buyer.clone(), v);
            }
        }
        match &o.target {
            Target::Pet(p) => {
                if let Some(mut v) = self.by_pet.get(p).cloned() {
                    v.retain(|x| *x != id);
                    if v.is_empty() {
                        self.by_pet.remove(p);
                    } else {
                        self.by_pet.insert(p.clone(), v);
                    }
                }
            }
            Target::Match(_) => {
                self.stat_ids.remove(&id);
            }
        }
    }

    // ============================================================== views

    pub fn get_listing(&self, pet_id: PetId) -> Option<Listing> {
        self.listings.get(&pet_id).cloned()
    }

    pub fn listings(&self, from_index: Option<u32>, limit: Option<u32>) -> Vec<Listing> {
        self.listings.values().skip(from_index.unwrap_or(0) as usize).take(limit.unwrap_or(50).min(200) as usize).cloned().collect()
    }

    pub fn get_offer(&self, offer_id: U64) -> Option<Offer> {
        self.offers.get(&offer_id.0).cloned()
    }

    /// One pet's open offers (at most 50).
    pub fn offers_for(&self, pet_id: PetId) -> Vec<Offer> {
        self.by_pet.get(&pet_id).map(|v| v.iter().filter_map(|id| self.offers.get(id).cloned()).collect()).unwrap_or_default()
    }

    /// One account's open offers (at most `max_offers_per_buyer`).
    pub fn offers_by(&self, buyer: AccountId) -> Vec<Offer> {
        self.by_buyer.get(&buyer).map(|v| v.iter().filter_map(|id| self.offers.get(id).cloned()).collect()).unwrap_or_default()
    }

    /// Every open offer, a page at a time, oldest first.
    pub fn offers(&self, from_index: Option<u32>, limit: Option<u32>) -> Vec<Offer> {
        self.offers.values().skip(from_index.unwrap_or(0) as usize).take(limit.unwrap_or(50).min(200) as usize).cloned().collect()
    }

    /// Stat offers (wanted ads), a page at a time.
    pub fn stat_offers(&self, from_index: Option<u32>, limit: Option<u32>) -> Vec<Offer> {
        self.stat_ids.iter().skip(from_index.unwrap_or(0) as usize).take(limit.unwrap_or(50).min(200) as usize).filter_map(|id| self.offers.get(id).cloned()).collect()
    }

    pub fn pending_sale(&self, pet_id: PetId) -> Option<Pending> {
        self.pending.get(&pet_id).cloned()
    }

    pub fn owed_to(&self, account_id: AccountId) -> U128 {
        U128(self.owed.get(&account_id).copied().unwrap_or(0))
    }

    /// The split a sale at `price` of a pet holding `book` would make now: (fee, to the pet's bowl, to the seller).
    pub fn quote(&self, price: U128, book: U128) -> (U128, U128, U128) {
        let (f, b, s) = split(&self.config.fees(), price.0, book.0);
        (U128(f), U128(b), U128(s))
    }

    pub fn stats(&self) -> near_sdk::serde_json::Value {
        near_sdk::serde_json::json!({
            "listings": self.listings.len(), "offers": self.offers.len(), "stat_offers": self.stat_ids.len(), "sales": self.sales,
            "volume": U128(self.volume), "fees": U128(self.fees), "escrow": U128(self.escrow),
            "balance": U128(env::account_balance().as_yoctonear()), "offer_deposit": U128(OFFER_DEPOSIT), "config": &self.config,
        })
    }

    // ============================================================== helpers

    fn read_pet(&self, pet_id: &PetId) -> Promise {
        ext_pets::ext(self.pets.clone()).with_static_gas(GAS_VIEW).get_pet(pet_id.clone())
    }
}

fn emit(event: &str, data: near_sdk::serde_json::Value) {
    log!("EVENT_JSON:{}", near_sdk::serde_json::json!({ "standard": "kibble-market", "version": "1.0.0", "event": event, "data": data }));
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod attack_tests;
