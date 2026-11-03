//! Pet state, trait rolling, and the JSON view the apps read.

use near_contract_standards::non_fungible_token::TokenId;
use near_sdk::json_types::U128;
use near_sdk::near;
use near_sdk::serde_json;

const NANOS_PER_DAY: u64 = 86_400_000_000_000;
/// Three days without a visit and the pet is sad.
const NEGLECT_DAYS: u64 = 3;
/// Two weeks asleep and untouched, and a pet goes to the shelter.
pub const ABANDON_DAYS: u64 = 14;

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Species {
    Cat,
    Pup,
    Frog,
    Owl,
    Bot,
    Blob,
}

impl Species {
    pub fn slug(&self) -> &'static str {
        match self {
            Species::Cat => "cat",
            Species::Pup => "pup",
            Species::Frog => "frog",
            Species::Owl => "owl",
            Species::Bot => "bot",
            Species::Blob => "blob",
        }
    }
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Trait {
    None,
    Crown,
    Halo,
    Shades,
    Sparkle,
    /// A birth-only mark (1 in 100 at breeding). Never inherited.
    Comet,
}

impl Trait {
    pub fn slug(&self) -> Option<&'static str> {
        match self {
            Trait::None => None,
            Trait::Crown => Some("crown"),
            Trait::Halo => Some("halo"),
            Trait::Shades => Some("shades"),
            Trait::Sparkle => Some("sparkle"),
            Trait::Comet => Some("comet"),
        }
    }
    /// The traits a child can get from a parent: everything but the birth-only comet.
    pub fn heritable(&self) -> Option<Trait> {
        match self {
            Trait::None | Trait::Comet => None,
            t => Some(*t),
        }
    }
}

/// Mood is what the pet shows. `Content` is the fed state; `Hungry` is 1–2 kibble; `Sad` is
/// neglect; `Asleep` is an empty balance. Hunger is derived from balance in `view`, so only the
/// brain-set and system-set moods are stored.
#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mood {
    Content,
    Hungry,
    Sad,
    Asleep,
}

#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct Pet {
    pub name: String,
    pub species: Species,
    pub palette: String,
    pub personality_id: String,
    pub rare_trait: Trait,
    /// yoctoNEAR held by the contract in this pet's name
    pub balance: u128,
    /// yoctoNEAR locked in a duel or job by the arena
    pub locked: u128,
    pub earned: u128,
    pub level: u32,
    pub xp: u32,
    pub mood: Mood,
    pub born_at: u64,
    pub last_fed_at: u64,
    pub last_active_at: u64,
    pub woke_at: Option<u64>,
    pub thoughts: u64,
    pub fed_by: u32,
    pub jobs_done: u32,
    pub rating_sum: u32,
    pub ratings: u32,
    pub duel_wins: u32,
    pub duel_losses: u32,
    pub memory_root: Option<String>,
    pub daily_spent: u128,
    pub day_index: u64,
}

/// The wardrobe: a slug, the slot it takes (one thing per slot) and its price in yoctoNEAR.
/// Bits: beanie 1, scarf 2, bow 4, specs 8.
pub const ITEMS: [(&str, &str, u8, u128); 4] = [
    ("beanie", "head", 1, 20_000_000_000_000_000_000_000),
    ("scarf", "neck", 2, 20_000_000_000_000_000_000_000),
    ("bow", "neck", 4, 15_000_000_000_000_000_000_000),
    ("specs", "face", 8, 30_000_000_000_000_000_000_000),
];

pub fn item_bit(slug: &str) -> Option<u8> {
    ITEMS.iter().find(|i| i.0 == slug).map(|i| i.2)
}
/// Which items a mask names, in catalogue order.
pub fn item_slugs(mask: u8) -> Vec<String> {
    ITEMS.iter().filter(|i| mask & i.2 != 0).map(|i| i.0.to_string()).collect()
}
/// The one item a render shows when several are worn: the head first, then the face, then the neck.
pub fn shown_item(mask: u8) -> Option<&'static str> {
    for slug in ["beanie", "specs", "scarf", "bow"] {
        if let Some(bit) = item_bit(slug) {
            if mask & bit != 0 {
                return Some(slug);
            }
        }
    }
    None
}

const PALETTES: [&str; 6] = ["butterscotch", "mint", "lilac", "coral", "sky", "ink"];
const PERSONALITIES: [&str; 8] = ["grumpy", "hype", "anxious", "sage", "sleepy", "detective", "poet", "cheeky"];
/// Rarity weights from content/personalities.json, summing to 100.
pub(crate) const PERSONALITY_WEIGHTS: [u32; 8] = [16, 15, 14, 12, 12, 11, 10, 10];
/// Species are even; palettes mirror content/seed.json; Ink is the 5% rare palette.
pub(crate) const PALETTE_WEIGHTS: [u32; 6] = [24, 19, 19, 19, 14, 5];

impl Pet {
    pub fn roll(name: String, seed: &[u8], balance: u128, now: u64) -> Self {
        // each roll reads its own four bytes of the block's 32-byte seed, without bias (see `pick`): the odds
        // are exactly the weights written below (before 3 Nov one byte modulo 100 favoured the low end)
        let species = match pick(seed, 0, 4, 6) {
            0 => Species::Cat,
            1 => Species::Pup,
            2 => Species::Frog,
            3 => Species::Owl,
            4 => Species::Bot,
            _ => Species::Blob,
        };
        let palette = PALETTES[weighted(pick(seed, 4, 4, 100), &PALETTE_WEIGHTS)].to_string();
        let personality_id = PERSONALITIES[weighted(pick(seed, 8, 4, 100), &PERSONALITY_WEIGHTS)].to_string();
        let rare_trait = match pick(seed, 12, 4, 100) {
            0..=4 => Trait::Crown,
            5..=9 => Trait::Halo,
            10..=14 => Trait::Shades,
            15..=19 => Trait::Sparkle,
            _ => Trait::None,
        };
        Pet {
            name,
            species,
            palette,
            personality_id,
            rare_trait,
            balance,
            locked: 0,
            earned: 0,
            level: 1,
            xp: 0,
            mood: Mood::Content,
            born_at: now,
            last_fed_at: now,
            last_active_at: now,
            woke_at: None,
            thoughts: 0,
            fed_by: 0,
            jobs_done: 0,
            rating_sum: 0,
            ratings: 0,
            duel_wins: 0,
            duel_losses: 0,
            memory_root: None,
            daily_spent: 0,
            day_index: now / NANOS_PER_DAY,
        }
    }

    /// A child of two pets. Species and palette each come from one parent at random; the
    /// personality from one parent with a one-in-five fresh roll; a rare trait with 5% odds,
    /// 25% if one parent has one, 50% if both (then inherited); and a one-in-a-hundred comet
    /// that only happens at birth and is never passed on.
    pub fn from_parents(name: String, seed: &[u8], a: &Pet, b: &Pet, balance: u128, now: u64) -> Self {
        // bytes 0..16 belong to the fresh roll; the inheritance reads 16..32, each choice its own bytes
        let mut child = Pet::roll(name, seed, balance, now);
        child.species = if pick(seed, 16, 1, 2) == 0 { a.species } else { b.species };
        child.palette = if pick(seed, 17, 1, 2) == 0 { a.palette.clone() } else { b.palette.clone() };
        if pick(seed, 18, 4, 5) != 0 {
            child.personality_id = if pick(seed, 22, 1, 2) == 0 { a.personality_id.clone() } else { b.personality_id.clone() };
        }
        let (ta, tb) = (a.rare_trait.heritable(), b.rare_trait.heritable());
        let odds = match (ta, tb) {
            (Some(_), Some(_)) => 50,
            (Some(_), None) | (None, Some(_)) => 25,
            (None, None) => 5,
        };
        child.rare_trait = if pick(seed, 23, 4, 100) < odds {
            match (ta, tb) {
                (Some(x), Some(y)) => if pick(seed, 27, 1, 2) == 0 { x } else { y },
                (Some(x), None) | (None, Some(x)) => x,
                // neither parent has one: a fresh roll, the same odds per trait as at adoption
                (None, None) => match pick(seed, 28, 1, 4) { 0 => Trait::Crown, 1 => Trait::Halo, 2 => Trait::Shades, _ => Trait::Sparkle },
            }
        } else if pick(seed, 29, 3, 100) == 0 {
            Trait::Comet
        } else {
            Trait::None
        };
        child
    }

    /// Reset the daily spend counter when the day changes.
    pub fn roll_day(&mut self, now: u64) {
        let day = now / NANOS_PER_DAY;
        if day != self.day_index {
            self.day_index = day;
            self.daily_spent = 0;
        }
    }

    /// XP needed to leave this level: 40 at level 1, +20 per level (level 9 → 10 needs 220).
    pub fn xp_to_next(level: u32) -> u32 {
        40 + 20 * level.saturating_sub(1)
    }

    /// Add XP and level up as far as it goes. Returns how many levels were gained.
    pub fn add_xp(&mut self, xp: u32) -> u32 {
        self.xp = self.xp.saturating_add(xp);
        let mut gained = 0;
        while self.xp >= Self::xp_to_next(self.level) && self.level < 50 {
            self.xp -= Self::xp_to_next(self.level);
            self.level += 1;
            gained += 1;
        }
        // at the cap the bar stays full rather than counting forever
        if self.level >= 50 {
            self.xp = self.xp.min(Self::xp_to_next(50));
        }
        gained
    }

    /// Nobody has fed or talked to the pet for this long, and its bowl is empty: it may be
    /// adopted from the shelter by anyone who brings food.
    pub fn is_abandoned(&self, now: u64) -> bool {
        let last = self.last_fed_at.max(self.last_active_at);
        self.balance == 0 && now.saturating_sub(last) >= ABANDON_DAYS * NANOS_PER_DAY
    }

    /// Kibble pieces shown on the bar: a full bar of 8 is 0.25 NEAR (about $1.25), so each
    /// piece is 1/32 NEAR. Capped at 8; extra balance is a reserve the bar does not show.
    pub fn kibble(&self) -> u8 {
        const PIECE: u128 = 1_000_000_000_000_000_000_000_000 / 32;
        (self.balance / PIECE).min(8) as u8
    }

    /// The mood the apps should show right now.
    pub fn effective_mood(&self, now: u64) -> Mood {
        if self.mood == Mood::Asleep || self.balance == 0 {
            return Mood::Asleep;
        }
        if now.saturating_sub(self.last_active_at) >= NEGLECT_DAYS * NANOS_PER_DAY || self.mood == Mood::Sad {
            return Mood::Sad;
        }
        if self.kibble() < 3 {
            return Mood::Hungry;
        }
        Mood::Content
    }

    /// Which render file to show: the dressed render when fed and wearing something, else the
    /// trait render when fed, else the mood render.
    pub fn render_slug(&self, worn: u8) -> String {
        let now = self.last_active_at.max(self.last_fed_at);
        match self.effective_mood(now) {
            Mood::Content => match shown_item(worn) {
                Some(item) => format!("fed-{}", item),
                None => self.rare_trait.slug().unwrap_or("fed").to_string(),
            },
            Mood::Hungry => "hungry".into(),
            Mood::Sad => "sad".into(),
            Mood::Asleep => "asleep".into(),
        }
    }

    pub fn extra_json(&self, worn: u8) -> String {
        serde_json::json!({
            "outfit": item_slugs(worn),
            "species": self.species.slug(),
            "palette": self.palette,
            "personality": self.personality_id,
            "trait": self.rare_trait.slug(),
            "level": self.level,
            "mood": self.effective_mood(self.last_active_at.max(self.last_fed_at)),
            "balance": U128(self.balance),
        })
        .to_string()
    }

    pub fn view(&self, id: &TokenId, now: u64) -> PetView {
        PetView {
            id: id.clone(),
            name: self.name.clone(),
            species: self.species,
            palette: self.palette.clone(),
            personality_id: self.personality_id.clone(),
            rare_trait: self.rare_trait,
            balance: U128(self.balance),
            locked: U128(self.locked),
            earned: U128(self.earned),
            kibble: self.kibble(),
            level: self.level,
            xp: self.xp,
            xp_to_next: Self::xp_to_next(self.level),
            abandoned: self.is_abandoned(now),
            mood: self.effective_mood(now),
            age_days: now.saturating_sub(self.born_at) / NANOS_PER_DAY,
            born_at: self.born_at,
            last_fed_at: self.last_fed_at,
            last_active_at: self.last_active_at,
            thoughts: self.thoughts,
            fed_by: self.fed_by,
            jobs_done: self.jobs_done,
            rating: if self.ratings == 0 { 0.0 } else { self.rating_sum as f32 / self.ratings as f32 },
            duel_wins: self.duel_wins,
            duel_losses: self.duel_losses,
            memory_root: self.memory_root.clone(),
            daily_spent: U128(self.daily_spent),
            prompt_root: None,
            memory_cid: None,
            outfit: vec![],
            wardrobe: vec![],
            parents: None,
            children: 0,
            stud_fee: None,
            last_bred_at: 0,
            savings: U128(0),
            savings_earned: U128(0),
            looks: vec![],
        }
    }
}

/// A number in 0..n from `len` bytes of the seed starting at `at`, without modulo bias: the first byte below
/// the largest multiple of n that fits in a byte is used (below 200 for n = 100, 252 for 6, 255 for 5), so every
/// value is equally likely. If every byte is above it (for n = 100 and four bytes, about twice in a thousand), the
/// bytes are read as one number, whose own bias is under n in 2^(8·len). Bytes past the seed's end read as 0.
pub(crate) fn pick(seed: &[u8], at: usize, len: usize, n: u32) -> u32 {
    let byte = |i: usize| seed.get(i).copied().unwrap_or(0) as u32;
    let limit = 256 - 256 % n;
    for i in at..at + len {
        if byte(i) < limit {
            return byte(i) % n;
        }
    }
    let mut x: u64 = 0;
    for i in at..at + len {
        x = (x << 8) | byte(i) as u64;
    }
    (x % n as u64) as u32
}

fn weighted(roll: u32, weights: &[u32]) -> usize {
    let mut acc = 0;
    for (i, w) in weights.iter().enumerate() {
        acc += w;
        if roll < acc {
            return i;
        }
    }
    weights.len() - 1
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PetView {
    pub id: TokenId,
    pub name: String,
    pub species: Species,
    pub palette: String,
    pub personality_id: String,
    pub rare_trait: Trait,
    pub balance: U128,
    pub locked: U128,
    pub earned: U128,
    pub kibble: u8,
    pub level: u32,
    pub xp: u32,
    pub xp_to_next: u32,
    pub abandoned: bool,
    pub mood: Mood,
    pub age_days: u64,
    pub born_at: u64,
    pub last_fed_at: u64,
    pub last_active_at: u64,
    pub thoughts: u64,
    pub fed_by: u32,
    pub jobs_done: u32,
    pub rating: f32,
    pub duel_wins: u32,
    pub duel_losses: u32,
    pub memory_root: Option<String>,
    pub daily_spent: U128,
    /// sha256 of the system prompt the enclave was given for the last charged thought
    pub prompt_root: Option<String>,
    /// The NEARFS address (raw CIDv1, sha256) of the diary snapshot `memory_root` is the hash of, when
    /// the brain published one with the charge (see `proof.rs`); fetch it at ipfs.web4.near.page/ipfs/<cid>.
    pub memory_cid: Option<String>,
    /// what the pet wears and what it owns, as item slugs
    pub outfit: Vec<String>,
    pub wardrobe: Vec<String>,
    /// breeding: who it was born to, how many it has had, its stud fee while listed, the last birth
    pub parents: Option<(TokenId, TokenId)>,
    pub children: u32,
    pub stud_fee: Option<U128>,
    pub last_bred_at: u64,
    /// NEAR in its savings jar (staked, earning) and the yield paid into its bowl so far
    pub savings: U128,
    pub savings_earned: U128,
    /// what it wears from the looks shop, as (slot, look): outfits, room, frame, voice, dye
    pub looks: Vec<(String, String)>,
}

/// A pet open to breeding and its fee.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct StudView {
    pub pet: PetView,
    pub fee: U128,
}

/// A pet's family: parents and children by id.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct FamilyView {
    pub parents: Option<(TokenId, TokenId)>,
    pub children: Vec<TokenId>,
}

/// One thing in the shop.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct ItemView {
    pub slug: String,
    pub slot: String,
    pub price: U128,
}

impl PetView {
    /// A placeholder view for a pet that has been retired, returned where a callback still expects one.
    pub fn gone(id: &TokenId) -> PetView {
        PetView {
            id: id.clone(), name: "(retired)".into(), species: Species::Blob, palette: "ink".into(), personality_id: "sleepy".into(), rare_trait: Trait::None,
            balance: U128(0), locked: U128(0), earned: U128(0), kibble: 0, level: 0, xp: 0, xp_to_next: 0, abandoned: false, mood: Mood::Asleep,
            age_days: 0, born_at: 0, last_fed_at: 0, last_active_at: 0, thoughts: 0, fed_by: 0, jobs_done: 0, rating: 0.0, duel_wins: 0, duel_losses: 0, memory_root: None, daily_spent: U128(0),
            prompt_root: None, memory_cid: None, outfit: vec![], wardrobe: vec![], parents: None, children: 0, stud_fee: None, last_bred_at: 0, savings: U128(0), savings_earned: U128(0), looks: vec![],
        }
    }
}
