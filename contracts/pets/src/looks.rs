//! The looks shop (cosmetics only). Everything sold here changes how a pet looks or sounds, never
//! how it plays: no XP, no level, no stake or cap, nothing a riddle answer or an Odds market reads.
//!
//! - The admin keeps a catalogue of looks: outfits for a slot (head, neck, face), rooms, frames,
//!   voices, dyes, portraits, a season pass and its rewards, and the rename.
//! - The owner buys from their wallet (attach the exact price) or from the pet's bowl (attach 1
//!   yoctoNEAR; a guest attaches nothing, signing with its own key). Only the owner's own signature
//!   spends a bowl here: the brain's key can't buy or dress for anyone (28 Oct).
//! - Season pass rewards are granted by the brain, only to pets that hold that pass.
//! - Earned looks (a care streak, a rivalry won) are granted by the brain, no pass needed, and are
//!   never sold.
//! - Sunday sponsors put NEAR on a week's prize. It sits apart from the treasury until the admin
//!   pays it to that Sunday's champion as Kibble Odds finalized it, or the sponsor takes it back a
//!   week after an unpaid Sunday.
//!
//! All state lives in side maps keyed by `StorageKey`, so no migration is needed.

use crate::*;
use near_sdk::store::LookupMap;

const MAX_LOOKS: u32 = 200;
const MIN_SPONSOR: u128 = 1_000_000_000_000_000_000_000_000; // 1 NEAR
const SPONSOR_WINDOW: u64 = 60 * NANOS_PER_DAY;
const SPONSOR_REFUND_AFTER: u64 = 7 * NANOS_PER_DAY;
/// Kibble keeps 5% of a sponsorship when it is paid to the champion (26 Oct); a refund is whole.
const SPONSOR_FEE_BPS: u128 = 500;
pub const LOOK_KINDS: [&str; 10] = ["outfit", "room", "frame", "voice", "dye", "portrait", "pass", "reward", "rename", "earned"];
pub const LOOK_SLOTS: [&str; 7] = ["head", "neck", "face", "room", "frame", "voice", "dye"];

#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub kind: String,
    /// the slot it is worn in, for outfits, rooms, frames, voices, dyes and rewards that are worn
    pub slot: Option<String>,
    pub price: U128,
    /// on sale only before this time (ns), for a season's limited looks
    pub until: Option<U64>,
    /// only for pets that have won a Sunday tournament
    pub champions_only: bool,
    /// a reward: the pass a pet must hold to be granted it
    pub reward_of: Option<String>,
    pub name: String,
}

#[near(serializers = [borsh, json])]
#[derive(Clone, Debug)]
pub struct Sponsor {
    pub account: AccountId,
    pub name: String,
    pub amount: U128,
    pub sunday_at: U64,
    pub paid_to: Option<TokenId>,
    pub refunded: bool,
}

#[near(serializers = [json])]
pub struct LooksView {
    pub owned: Vec<String>,
    /// (slot, look) for everything worn from the shop
    pub worn: Vec<(String, String)>,
    pub titles: u32,
}

/// The catalogue by sku, and the list of skus for listing it. (Built per call: a plain map and a
/// stored list, so nothing depends on a collection's in-memory length surviving between calls.)
fn catalogue() -> LookupMap<String, Look> {
    LookupMap::new(StorageKey::LookShelf)
}
fn sku_index() -> Vec<String> {
    let m: LookupMap<u8, Vec<String>> = LookupMap::new(StorageKey::LookIndex);
    m.get(&0).cloned().unwrap_or_default()
}
fn set_sku_index(v: Vec<String>) {
    let mut m: LookupMap<u8, Vec<String>> = LookupMap::new(StorageKey::LookIndex);
    m.insert(0, v);
    m.flush();
}
fn owned_map() -> LookupMap<TokenId, Vec<String>> {
    LookupMap::new(StorageKey::LooksOwned)
}
fn worn_map() -> LookupMap<TokenId, Vec<(String, String)>> {
    LookupMap::new(StorageKey::LooksWorn)
}
fn titles_map() -> LookupMap<TokenId, u32> {
    LookupMap::new(StorageKey::Titles)
}
fn sponsors_map() -> LookupMap<String, Sponsor> {
    LookupMap::new(StorageKey::Sponsors)
}
fn pot_map() -> LookupMap<u8, u128> {
    LookupMap::new(StorageKey::SponsorPot)
}
/// NEAR held for Sunday sponsors, owed to future champions or back to the sponsors.
pub fn sponsor_pot() -> u128 {
    pot_map().get(&0).copied().unwrap_or(0)
}
fn set_pot(v: u128) {
    let mut p = pot_map();
    p.insert(0, v);
    p.flush();
}

/// Looks a pet wears from the shop, by slot.
pub fn worn_looks(pet_id: &TokenId) -> Vec<(String, String)> {
    worn_map().get(pet_id).cloned().unwrap_or_default()
}
/// The shop outfit a render shows in a slot, if any.
pub fn worn_outfit(pet_id: &TokenId, slot: &str) -> Option<String> {
    worn_looks(pet_id).into_iter().find(|(s, _)| s == slot).map(|(_, l)| l)
}
pub fn owned_looks(pet_id: &TokenId) -> Vec<String> {
    owned_map().get(pet_id).cloned().unwrap_or_default()
}
/// Count a Sunday title (called when the tournament prize is awarded).
pub fn add_title(pet_id: &TokenId) {
    let mut t = titles_map();
    let n = t.get(pet_id).copied().unwrap_or(0) + 1;
    t.insert(pet_id.clone(), n);
    t.flush();
}
/// Forget a retired pet's looks.
pub fn clear_looks(pet_id: &TokenId) {
    let mut o = owned_map();
    o.remove(pet_id);
    o.flush();
    let mut w = worn_map();
    w.remove(pet_id);
    w.flush();
}
/// Take off any shop outfit in these slots (a classic item went on there).
pub fn clear_worn_slots(pet_id: &TokenId, slots: &[&str]) {
    let mut w = worn_map();
    if let Some(list) = w.get(pet_id).cloned() {
        let kept: Vec<(String, String)> = list.into_iter().filter(|(s, _)| !slots.contains(&s.as_str())).collect();
        w.insert(pet_id.clone(), kept);
        w.flush();
    }
}

#[near]
impl Contract {
    // ------------------------------------------------------------ catalogue

    /// Admin only: add or change a look. Prices are in yoctoNEAR.
    #[payable]
    pub fn set_look(&mut self, sku: String, look: Look) {
        self.assert_admin();
        assert_one_yocto();
        require!((2..=32).contains(&sku.len()) && sku.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'), "sku: 2 to 32 lowercase letters, digits or dashes");
        require!(LOOK_KINDS.contains(&look.kind.as_str()), "Unknown kind");
        require!(look.name.len() <= 48, "Name is too long");
        let worn_kinds = ["outfit", "room", "frame", "voice", "dye"];
        if worn_kinds.contains(&look.kind.as_str()) {
            let slot = look.slot.as_deref().unwrap_or("");
            require!(LOOK_SLOTS.contains(&slot), "This kind needs a slot");
            if look.kind == "outfit" {
                require!(["head", "neck", "face"].contains(&slot), "Outfits go on the head, neck or face");
            } else {
                require!(slot == look.kind, "Rooms, frames, voices and dyes go in their own slot");
            }
        }
        if look.kind == "earned" {
            let slot = look.slot.as_deref().unwrap_or("");
            require!(LOOK_SLOTS.contains(&slot), "An earned look needs a slot");
        }
        if look.kind == "reward" {
            let pass = look.reward_of.clone().expect("A reward names its pass");
            require!(catalogue().get(&pass).map(|p| p.kind == "pass").unwrap_or(false), "No such pass");
        }
        // the classic wardrobe keeps its own names
        require!(item_bit(&sku).is_none(), "That name belongs to the classic wardrobe");
        let mut c = catalogue();
        let mut index = sku_index();
        if !index.contains(&sku) {
            require!((index.len() as u32) < MAX_LOOKS, "The catalogue is full");
            index.push(sku.clone());
            set_sku_index(index);
        }
        c.insert(sku, look);
        c.flush();
    }

    /// Admin only: take a look off sale. Pets that own it keep it.
    #[payable]
    pub fn remove_look(&mut self, sku: String) {
        self.assert_admin();
        assert_one_yocto();
        let mut c = catalogue();
        c.remove(&sku);
        c.flush();
        set_sku_index(sku_index().into_iter().filter(|s| s != &sku).collect());
    }

    pub fn looks(&self) -> Vec<(String, Look)> {
        let c = catalogue();
        sku_index().into_iter().filter_map(|k| c.get(&k).cloned().map(|v| (k, v))).collect()
    }

    pub fn looks_of(&self, pet_id: TokenId) -> LooksView {
        LooksView { owned: owned_looks(&pet_id), worn: worn_looks(&pet_id), titles: titles_map().get(&pet_id).copied().unwrap_or(0) }
    }

    // ------------------------------------------------------------ buying

    /// The owner buys a look. Attach the exact price to pay from the wallet; attach 1 yoctoNEAR
    /// (nothing, from a guest account) to pay from the pet's bowl. `arg` is the new name for a rename.
    /// `expected_price`: the price the owner saw; from the bowl, a look whose price changed since is refused
    /// (7 Nov scan: `set_look` reprices at once, so a leaked admin key could empty a bowl on the next buy).
    #[payable]
    pub fn buy_look(&mut self, pet_id: TokenId, sku: String, arg: Option<String>, expected_price: Option<U128>) -> PetView {
        let owner = env::predecessor_account_id();
        let deposit = env::attached_deposit().as_yoctonear();
        let price = catalogue().get(&sku).map(|l| l.price.0).expect("No such look");
        let from_bowl = if price > 1 && deposit == price {
            false
        } else {
            require!(deposit == 1 || (is_guest(&owner) && deposit == 0), "Attach the price to pay from your wallet, or 1 yoctoNEAR to pay from the bowl");
            true
        };
        if let Some(seen) = expected_price {
            require!(seen.0 == price, "This look's price changed since you saw it; look again before buying");
        }
        self.internal_buy_look(&pet_id, &sku, arg, &owner, from_bowl)
    }

    /// A look bought with Telegram Stars: the shelter (guests.<root>) attaches the exact price after
    /// the app has checked the buyer owns the pet. Paid from the shelter, so no bowl and no daily cap.
    #[payable]
    pub fn gift_look(&mut self, pet_id: TokenId, sku: String, arg: Option<String>) -> PetView {
        require!(env::predecessor_account_id() == shelter_account(), "Only the shelter gives looks this way");
        let price = catalogue().get(&sku).map(|l| l.price.0).expect("No such look");
        require!(price > 0 && env::attached_deposit().as_yoctonear() == price, "Attach exactly the look's price");
        let owner = self.owner_of(&pet_id);
        self.internal_buy_look(&pet_id, &sku, arg, &owner, false)
    }

    /// Wear an owned look in its slot, or take the slot off with `sku: None`. Free.
    #[payable]
    pub fn equip_look(&mut self, pet_id: TokenId, slot: String, sku: Option<String>) -> PetView {
        let owner = env::predecessor_account_id();
        require!(is_guest(&owner) || env::attached_deposit() == ONE_YOCTO, "Attach exactly 1 yoctoNEAR");
        self.internal_equip(&pet_id, &slot, sku, &owner)
    }

    /// A season pass reward, granted by the brain once the pet has played the Sundays it needs.
    /// Only ever a reward of a pass the pet holds.
    /// The brain's key attaches nothing; the admin attaches 1 yoctoNEAR.
    #[payable]
    pub fn grant_look(&mut self, pet_id: TokenId, sku: String) {
        self.assert_admin_or_brain();
        self.assert_admin_yocto();
        require!(self.pets.contains_key(&pet_id), "No such pet");
        let look = catalogue().get(&sku).cloned().expect("No such look");
        require!(look.kind == "reward", "Only pass rewards are granted");
        let pass = look.reward_of.clone().expect("A reward names its pass");
        let mut owned = owned_looks(&pet_id);
        require!(owned.contains(&pass), "The pet doesn't hold that pass");
        if !owned.contains(&sku) {
            owned.push(sku);
            let mut o = owned_map();
            o.insert(pet_id, owned);
            o.flush();
        }
    }

    /// An earned look (a 7-day streak's bandana, a rivalry's ribbon), granted by the brain when the
    /// pet earns it; no pass needed, and never sold. Granting one the pet already owns does nothing.
    /// It is worn through `equip_look` like any other.
    /// The brain's key attaches nothing; the admin attaches 1 yoctoNEAR.
    #[payable]
    pub fn grant_earned(&mut self, pet_id: TokenId, sku: String, reason: String) {
        self.assert_admin_or_brain();
        self.assert_admin_yocto();
        require!(self.pets.contains_key(&pet_id), "No such pet");
        require!(reason.len() <= 64, "Reason is too long");
        let look = catalogue().get(&sku).cloned().expect("No such look");
        require!(look.kind == "earned", "Only earned looks are granted this way");
        if let Some(until) = look.until {
            require!(env::block_timestamp() < until.0, "That look has left the shop");
        }
        let mut owned = owned_looks(&pet_id);
        if owned.contains(&sku) {
            return;
        }
        owned.push(sku.clone());
        let mut o = owned_map();
        o.insert(pet_id.clone(), owned);
        o.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"look_earned","data":{"pet_id":pet_id,"sku":sku,"reason":reason}}).to_string());
    }

    // ------------------------------------------------------------ Sunday sponsors

    /// Put at least 1 NEAR on a Sunday's prize. One sponsor a week; the money waits apart from the
    /// treasury until it is paid to the champion.
    #[payable]
    pub fn sponsor_sunday(&mut self, week: String, name: String, sunday_at: U64) -> Sponsor {
        let amount = env::attached_deposit().as_yoctonear();
        require!(amount >= MIN_SPONSOR, "A Sunday is sponsored with at least 1 NEAR");
        require!((5..=12).contains(&week.len()) && week.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'), "Week like 2026-W44");
        require!((2..=32).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || " '-.&".contains(c)), "Name: 2 to 32 letters, digits, spaces and ' - . &");
        let now = env::block_timestamp();
        require!(sunday_at.0 > now && sunday_at.0 <= now + SPONSOR_WINDOW, "That Sunday is in the past or too far ahead");
        // a real Sunday at 10:00 UTC (the tournament's start), so nobody can park a sponsorship on a made-up date
        let secs = sunday_at.0 / 1_000_000_000;
        require!(secs % 86_400 == 36_000 && (secs / 86_400 + 4) % 7 == 0, "sunday_at must be a Sunday at 10:00 UTC");
        // the week's name is that Sunday's, so nobody can hold another week's name with a nearer Sunday
        require!(week == iso_week_of(secs), "The week must be the one that Sunday is in");
        let mut s = sponsors_map();
        // a week whose sponsor took the money back can be sponsored again
        require!(s.get(&week).is_none_or(|x| x.refunded), "That Sunday already has a sponsor");
        let sponsor = Sponsor { account: env::predecessor_account_id(), name, amount: U128(amount), sunday_at, paid_to: None, refunded: false };
        s.insert(week.clone(), sponsor.clone());
        s.flush();
        set_pot(sponsor_pot() + amount);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"sponsor","data":{"week":week,"amount":U128(amount)}}).to_string());
        sponsor
    }

    pub fn sponsor_of(&self, week: String) -> Option<Sponsor> {
        sponsors_map().get(&week).cloned()
    }

    /// The admin pays a week's sponsorship into its champion's bowl, after that Sunday. Admin only
    /// (not the server's brain key): a sponsor's money is too much to leave to a hot key. And only to
    /// the champion Kibble Odds finalized (28 Oct): `market_id` is that week's tournament market, read
    /// from odds.<root>; the payout goes through only if it is resolved with this pet as its winner.
    #[payable]
    pub fn pay_sponsor(&mut self, week: String, pet_id: TokenId, market_id: U64) -> Promise {
        self.assert_admin();
        assert_one_yocto();
        let sp = sponsors_map().get(&week).cloned().expect("No sponsor that week");
        require!(sp.paid_to.is_none() && !sp.refunded, "Already settled");
        require!(env::block_timestamp() >= sp.sunday_at.0, "Not Sunday yet");
        require!(self.pets.contains_key(&pet_id), "No such pet");
        Promise::new(crate::proof::odds_account())
            .function_call("get_market".to_string(), serde_json::json!({ "market_id": market_id }).to_string().into_bytes(), NearToken::from_yoctonear(0), crate::proof::GAS_FOR_MARKET)
            .then(
                Promise::new(env::current_account_id()).function_call(
                    "on_sponsor_checked".to_string(),
                    serde_json::json!({ "week": week, "pet_id": pet_id }).to_string().into_bytes(),
                    NearToken::from_yoctonear(0),
                    crate::proof::GAS_FOR_PAYOUT,
                ),
            )
    }

    /// After `pay_sponsor` read the market: pay the sponsorship only to Odds' final winner of that week.
    #[private]
    pub fn on_sponsor_checked(&mut self, week: String, pet_id: TokenId, #[callback_result] market: Result<serde_json::Value, PromiseError>) -> PetView {
        let market = market.unwrap_or_else(|_| env::panic_str("Could not read the market from Kibble Odds"));
        crate::proof::check_champion(&market, &week, &pet_id).unwrap_or_else(|e| env::panic_str(&e));
        let mut s = sponsors_map();
        let mut sp = s.get(&week).cloned().expect("No sponsor that week");
        require!(sp.paid_to.is_none() && !sp.refunded, "Already settled");
        require!(self.pets.contains_key(&pet_id), "That pet has been retired");
        let now = env::block_timestamp();
        let fee = sp.amount.0 * SPONSOR_FEE_BPS / 10_000;
        {
            let pet = self.pets.get_mut(&pet_id).expect("No such pet");
            settle_lock(&pet_id, pet.balance + pet.locked);
            pet.balance += sp.amount.0 - fee;
            owed_shift(&pet_id, sp.amount.0 - fee, 0);
            pet.earned += sp.amount.0 - fee;
            if pet.mood == Mood::Asleep && pet.balance > 0 {
                pet.mood = Mood::Hungry;
            }
        }
        self.treasury += fee;
        set_pot(sponsor_pot().saturating_sub(sp.amount.0));
        sp.paid_to = Some(pet_id.clone());
        s.insert(week.clone(), sp);
        s.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"sponsor_paid","data":{"week":week,"pet_id":pet_id}}).to_string());
        self.view_of(&pet_id, now)
    }

    /// The sponsor takes the money back if nobody was paid within a week after that Sunday.
    /// Attach 1 yoctoNEAR (a full-access signature), so a site's function-call key can't call it.
    #[payable]
    pub fn refund_sponsor(&mut self, week: String) -> Promise {
        assert_one_yocto();
        let mut s = sponsors_map();
        let mut sp = s.get(&week).cloned().expect("No sponsor that week");
        require!(env::predecessor_account_id() == sp.account, "Only the sponsor");
        require!(sp.paid_to.is_none() && !sp.refunded, "Already settled");
        require!(env::block_timestamp() > sp.sunday_at.0 + SPONSOR_REFUND_AFTER, "Wait a week after that Sunday");
        sp.refunded = true;
        let amount = sp.amount.0;
        s.insert(week, sp.clone());
        s.flush();
        set_pot(sponsor_pot().saturating_sub(amount));
        Promise::new(sp.account).transfer(NearToken::from_yoctonear(amount))
    }
}

impl Contract {
    fn internal_buy_look(&mut self, pet_id: &TokenId, sku: &str, arg: Option<String>, owner: &AccountId, from_bowl: bool) -> PetView {
        require!(&self.owner_of(pet_id) == owner, "Only the owner can shop for a pet");
        require!(!self.is_listed(pet_id), "Take the pet off the market before shopping for it");
        let look = catalogue().get(sku).cloned().expect("No such look");
        require!(look.kind != "reward", "Rewards come with the season pass");
        require!(look.kind != "earned", "That look is earned, not sold");
        let now = env::block_timestamp();
        if let Some(until) = look.until {
            require!(now < until.0, "That look has left the shop");
        }
        if look.champions_only {
            require!(titles_map().get(pet_id).copied().unwrap_or(0) > 0, "Only for Sunday champions");
        }
        let price = look.price.0;
        let mut owned = owned_looks(pet_id);
        if look.kind != "rename" {
            require!(!owned.contains(&sku.to_string()), "Already owned");
        }
        let new_name = if look.kind == "rename" {
            // the same rule as a new pet's name: trimmed, and at least two letters or digits
            let name = Self::clean_name(arg.expect("A rename needs the new name"));
            // unique like a new pet's name; a pet may change only the case or dashes of its own
            let key = Self::name_key(&name);
            let held = LookupMap::<String, TokenId>::new(StorageKey::Names).get(&key).cloned();
            require!(held.is_none() || held.as_deref() == Some(pet_id.as_str()), "Another pet already has that name: pick a different one");
            Some(name)
        } else {
            None
        };
        {
            let pet = self.pets.get_mut(pet_id).expect("No such pet");
            if from_bowl && price > 0 {
                require!(pet.mood != Mood::Asleep && pet.balance > 0, "Pet is asleep");
                require!(pet.balance >= price, "Not enough kibble in the bowl for that");
                pet.balance -= price;
                owed_shift(pet_id, 0, price);
                spend_lock(pet_id, price);
            }
            if let Some(name) = new_name {
                let mut names: LookupMap<String, TokenId> = LookupMap::new(StorageKey::Names);
                let old = Self::name_key(&pet.name);
                if names.get(&old).map(|id| id == pet_id).unwrap_or(false) {
                    names.remove(&old);
                }
                names.insert(Self::name_key(&name), pet_id.clone());
                names.flush();
                pet.name = name;
            }
        }
        self.treasury += price;
        if look.kind != "rename" {
            owned.push(sku.to_string());
            let mut o = owned_map();
            o.insert(pet_id.clone(), owned);
            o.flush();
            if let Some(slot) = look.slot.clone() {
                self.wear(pet_id, &slot, Some(sku.to_string()));
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"look_bought","data":{"pet_id":pet_id,"sku":sku,"price":U128(price),"from_bowl":from_bowl}}).to_string());
        self.refresh_extra(pet_id);
        self.view_of(pet_id, now)
    }

    fn internal_equip(&mut self, pet_id: &TokenId, slot: &str, sku: Option<String>, owner: &AccountId) -> PetView {
        require!(&self.owner_of(pet_id) == owner, "Only the owner can dress a pet");
        require!(LOOK_SLOTS.contains(&slot), "No such slot");
        if let Some(s) = &sku {
            require!(owned_looks(pet_id).contains(s), "Buy it first");
            let look = catalogue().get(s).cloned();
            // a look taken off sale can still be worn; its slot then comes from the slot asked for
            if let Some(l) = look {
                require!(l.slot.as_deref() == Some(slot), "That look goes in another slot");
            }
        }
        self.wear(pet_id, slot, sku);
        self.refresh_extra(pet_id);
        self.view_of(pet_id, env::block_timestamp())
    }

    /// Put a look in a slot (or clear it). A shop outfit replaces a classic item in the same slot.
    fn wear(&mut self, pet_id: &TokenId, slot: &str, sku: Option<String>) {
        let mut w = worn_map();
        let mut list: Vec<(String, String)> = w.get(pet_id).cloned().unwrap_or_default().into_iter().filter(|(s, _)| s != slot).collect();
        if let Some(s) = sku {
            list.push((slot.to_string(), s));
            if ["head", "neck", "face"].contains(&slot) {
                let mask = self.outfit.get(pet_id).copied().unwrap_or(0);
                let keep = ITEMS.iter().filter(|i| i.1 != slot && mask & i.2 != 0).fold(0u8, |m, i| m | i.2);
                self.outfit.insert(pet_id.clone(), keep);
            }
        }
        w.insert(pet_id.clone(), list);
        w.flush();
    }
}
