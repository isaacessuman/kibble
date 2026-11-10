//! Kibble pets contract.
//!
//! A pet is a NEP-171 NFT plus onchain state and a balance held by this contract in the pet's
//! name. The balance can only leave by: inference charges (by the brain account, within a daily
//! cap), duel stakes and job settlement (by the arena contract), looks the owner buys for it, a
//! gift the owner sends from it to another pet's bowl, transfer with the token, or retirement by
//! the owner. The owner may also move part of it into the pet's savings jar (staked, see
//! `savings.rs`), by hand or by standing orders they signed, from which it comes back to the same
//! bowl, or to the owner's own wallet when the owner asks (`PolicyView::allowed_spends` lists them).
//! Nothing else can move a pet's money.

use near_contract_standards::non_fungible_token::approval::NonFungibleTokenApproval;
use near_contract_standards::non_fungible_token::core::{
    ext_nft_receiver, ext_nft_resolver, NonFungibleTokenCore, NonFungibleTokenResolver,
};
use near_contract_standards::non_fungible_token::enumeration::NonFungibleTokenEnumeration;
use near_contract_standards::non_fungible_token::metadata::{
    NFTContractMetadata, NonFungibleTokenMetadataProvider, TokenMetadata, NFT_METADATA_SPEC,
};
use near_contract_standards::non_fungible_token::{NonFungibleToken, Token, TokenId};
use near_sdk::collections::LazyOption;
use near_sdk::json_types::{U128, U64};
use near_sdk::serde::Deserialize;
use near_sdk::serde_json;
use near_sdk::store::{IterableMap, LookupMap, LookupSet};
use near_sdk::{
    assert_one_yocto, env, log, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise,
    PromiseError, PromiseOrValue,
};
use std::collections::HashMap;

pub mod pet;
pub mod pocket;
pub mod savings;
pub mod policy;
pub mod looks;
pub mod proof;
pub mod orders;
pub use orders::{JarTopUp, Orders, OrdersInput, OrdersView, Sweep};
pub use pet::{item_bit, item_slugs, FamilyView, ItemView, Mood, Pet, PetView, Species, StudView, Trait, ITEMS};
pub use pocket::{PocketState, PocketTx, PocketView};
pub use savings::{Cycle, PlanEntry, PlanEntryView, Run, Savings, SavingsBook, SavingsBookView, SavingsRunView, SavingsView, Stage};
pub use policy::{daily_cap, stake_cap, PolicyView};
pub use proof::{thought_price, thought_tier, MemorySnap};

const NANOS_PER_DAY: u64 = 86_400_000_000_000;
/// The smallest feed: 0.001 NEAR. Dust feeds would be a free way to farm XP and storage.
const MIN_FEED: u128 = 1_000_000_000_000_000_000_000;
/// Storage of one feeder record ("pet:account" in a set, ~100 bytes at 1e19 yocto a byte)
const FEEDER_STORAGE: u128 = 1_000_000_000_000_000_000_000;
/// A thought earns XP only if it cost at least this (a thought costs 0.0008 NEAR)
const MIN_THOUGHT_XP: u128 = 500_000_000_000_000_000_000;
/// A meal that counts for XP and the feeder count: 0.01 NEAR.
const MEAL: u128 = 10_000_000_000_000_000_000_000;
/// Meals and duels that earn XP, per pet per UTC day. XP decides a pet's model and its place in the
/// Odds fields, so it must not be bought or farmed faster than a pet can live it.
const MEAL_XP_PER_DAY: u8 = 3;
/// The most XP the brain's key can grant one pet in a day (streak bonuses and race wins are far below
/// it), so a stolen key can't push a pet to a level whose spending cap empties its bowl.
const BRAIN_XP_PER_DAY: u32 = 100;
/// Jobs that earn XP per pet per day, like meals and duels.
const JOB_XP_PER_DAY: u8 = 3;
/// Food a sponsor put into a free guest pet stays with the pet this long: it can be eaten, never cashed out.
const SPONSORED_LOCK_NS: u64 = 30 * NANOS_PER_DAY;
const DUEL_XP_PER_DAY: u8 = 3;
/// The longest an Odds market may hold a pet (a season runs four weeks, plus settling).
const MAX_HOLD: u64 = 45 * NANOS_PER_DAY;
/// Holds less than this apart count as one stretch, for MAX_HOLD (round-4 audit P7).
const HOLD_REST: u64 = NANOS_PER_DAY;
/// Breeding: the lent pet keeps 90% of its stud fee, the treasury 10% (Isaac, 26 Oct revenue review).
const BREED_FEE_BPS: u128 = 1_000;
/// The savings jar: Kibble keeps 10% of the staking yield it earns for a pet (26 Oct).
pub(crate) const SAVINGS_FEE_BPS: u128 = 1_000;
/// Both parents rest this long after a birth.
const BREED_COOLDOWN: u64 = 2 * NANOS_PER_DAY;
const BREED_MIN_LEVEL: u32 = 2;
/// XP for each parent at a birth.
const XP_BREED: u32 = 20;
/// Prizes the house hands out from the treasury (tournaments): per award and per day.
const MAX_AWARD: u128 = 50_000_000_000_000_000_000_000; // 0.05 NEAR
const MAX_AWARDS_PER_DAY: u128 = 200_000_000_000_000_000_000_000; // 0.2 NEAR
/// The demo clock can skip at most this many days per call.
const MAX_SKIP_DAYS: u32 = 3;
const ONE_YOCTO: NearToken = NearToken::from_yoctonear(1);
/// NEAR Chain Signatures: the MPC contract that holds the key every pocket is derived from.
const SIGNER: &str = "v1.signer";
const GAS_FOR_SIGN: Gas = Gas::from_tgas(250);
const GAS_FOR_SIGN_CALLBACK: Gas = Gas::from_tgas(10);
const GAS_FOR_UNWRAP: Gas = Gas::from_tgas(10);
/// The hand-back callback after `nft_transfer_call`. near-contract-standards gives it 5 Tgas, enough for
/// its own bookkeeping but not for ours (dropping the stud listing, a new pocket epoch, the activity
/// stamp); a resolver that runs out of gas leaves the pet with the receiver, so it gets 30 (5 Nov audit).
pub(crate) const GAS_FOR_RESOLVE_TRANSFER: Gas = Gas::from_tgas(30);
/// What `nft_transfer_call` needs besides the resolver's share: its own work and a fair minimum for the
/// receiver's `nft_on_transfer` (which also gets whatever gas is left over).
const GAS_FOR_NFT_TRANSFER_CALL: Gas = Gas::from_tgas(30);

#[derive(BorshStorageKey)]
#[near]
enum StorageKey {
    NonFungibleToken,
    Metadata,
    TokenMetadata,
    Enumeration,
    Approval,
    Pets,
    Feeders,
    Pantry,
    Prompts,
    PromptRoots,
    Wardrobe,
    Outfit,
    Studs,
    Parents,
    Children,
    LastBred,
    Pockets,
    Savings,
    /// Yield earned by pets whose jar emptied and was removed, so the history outlives the jar.
    SavingsEarned,
    /// Per pet, the day index and how many meals and duels have earned XP that day (see `xp_slot`).
    XpDay,
    /// Per pet, when its open Kibble Odds market settles: until then it can't be retired or change hands.
    MarketHold,
    /// The looks shop (see `looks.rs`): the catalogue, what each pet owns and wears, Sunday
    /// titles, sponsorships by week and the NEAR held for sponsors.
    LookCatalogue,
    LooksOwned,
    LooksWorn,
    Titles,
    Sponsors,
    SponsorPot,
    /// The catalogue as a plain map plus a stored sku list (LookCatalogue's iterable map is retired:
    /// built per call it lost its length between calls, so listing came back empty).
    LookShelf,
    LookIndex,
    /// food a sponsor paid into a guest pet: (amount, until when it can't be cashed out)
    Sponsored,
    /// XP the brain granted a pet today: (day, xp)
    BrainXp,
    /// jobs that earned a pet XP today: (day, count)
    JobXpDay,
    /// each Telegram Stars gift's own lock: [(amount, until)]
    Gifts,
    /// ratings that earned a pet XP today: (day, count)
    RatedXpDay,
    /// The running total of every pet's bowl and lock (see `owed_shift`): one entry under key 0,
    /// (total, cursor, ready). Round-4 audit P1.
    OwedTotal,
    /// When a pet's current stretch of Odds holds began (see `hold_for_market`). Round-4 audit P7.
    HoldSince,
    /// Savings asked back since the last count that had matured: it stayed staked and earned
    /// until the next count, so it still takes its share there (see `unsave`). Round-4 audit P4.
    UnsavedMatured,
    /// Every pet's name, folded (see `name_key`), to its token: two pets never share a name, so a
    /// market, a duel or a leaderboard can't confuse them.
    Names,
    /// Per pet, the last diary snapshot published on NEARFS beside its memory root (see `proof.rs`).
    MemorySnaps,
    /// Odds markets whose tournament prize was paid: one award per market.
    AwardedMarkets,
    /// A config change waiting out its day (see `set_config`).
    ConfigNext,
    /// The paged savings cycle in progress (see `savings::Run`): one entry under key 0.
    SavingsRun,
    /// Its plan: each jar's part of the cycle, by position (see `savings::PlanEntry`).
    SavingsPlan,
    /// What each market's award paid (from v16): a market crowned with 0 (an XP-only Sunday) may be
    /// topped up once to a NEAR prize for the same champion (see `award`).
    AwardAmounts,
    /// v18, errands: each pet's standing orders (see `orders.rs`), what they ran today (day, runs,
    /// spent), and the global pause (one entry under key 0).
    Orders,
    OrdersDay,
    OrdersPaused,
    /// v18: what a pet gave from its bowl to other pets today (day, total), for the daily cap.
    GiftDay,
    /// 4 Nov: the enclave keys registered per model, and what the contract checked of each pet's last
    /// charged thought (see `proof::check_thought_signature`).
    EnclaveSigners,
    ThoughtChecks,
    /// 4 Nov, the attestation follow-up: each model's history of enclave keys (see `proof::EnclaveKey`).
    EnclaveKeys,
    /// 5 Nov audit: per pet, the receipts of its latest charged thoughts, so one signed reply pays once from
    /// a bowl (see `proof::charged_receipts`).
    ChargedReceipts,
    /// 5 Nov audit: per pet, one past the highest Base nonce ever sent to the signer, never rolled back
    /// (see `pocket_issued`). Beside `PocketState`, whose borsh layout stays as deployed.
    PocketIssued,
}

/// Per pet, one past the highest Base nonce ever sent to the signer (5 Nov audit). A separate map, so
/// `PocketState` keeps its deployed borsh layout; absent means no signature was asked since this landed,
/// and `next_nonce` alone covers what came before.
fn pocket_issued() -> LookupMap<TokenId, u64> {
    LookupMap::new(StorageKey::PocketIssued)
}

/// State layout before `feeders` existed (v2).
#[near(serializers = [borsh])]
pub struct ContractV2 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
}

/// State layout before `pantry` existed (v3).
#[near(serializers = [borsh])]
pub struct ContractV3 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
}

/// State layout before `pantry_total` existed (v4).
#[near(serializers = [borsh])]
pub struct ContractV4 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
    pantry: LookupMap<TokenId, u128>,
}

/// State layout before prompts and the wardrobe existed (v5).
#[near(serializers = [borsh])]
pub struct ContractV5 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
    pantry: LookupMap<TokenId, u128>,
    pantry_total: u128,
}

/// State layout before breeding existed (v6).
#[near(serializers = [borsh])]
pub struct ContractV6 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
    pantry: LookupMap<TokenId, u128>,
    pantry_total: u128,
    prompts: IterableMap<String, String>,
    prompt_roots: LookupMap<TokenId, String>,
    wardrobe: LookupMap<TokenId, u8>,
    outfit: LookupMap<TokenId, u8>,
}

/// State layout before treasury prizes existed (v7).
#[near(serializers = [borsh])]
pub struct ContractV7 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
    pantry: LookupMap<TokenId, u128>,
    pantry_total: u128,
    prompts: IterableMap<String, String>,
    prompt_roots: LookupMap<TokenId, String>,
    wardrobe: LookupMap<TokenId, u8>,
    outfit: LookupMap<TokenId, u8>,
    studs: IterableMap<TokenId, u128>,
    parents: LookupMap<TokenId, (TokenId, TokenId)>,
    children: LookupMap<TokenId, Vec<TokenId>>,
    last_bred: LookupMap<TokenId, u64>,
}

/// State layout from v8 through v10, before pocket epochs.
#[near(serializers = [borsh])]
pub struct ContractV10 {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    feeders: LookupSet<String>,
    pantry: LookupMap<TokenId, u128>,
    pantry_total: u128,
    prompts: IterableMap<String, String>,
    prompt_roots: LookupMap<TokenId, String>,
    wardrobe: LookupMap<TokenId, u8>,
    outfit: LookupMap<TokenId, u8>,
    studs: IterableMap<TokenId, u128>,
    parents: LookupMap<TokenId, (TokenId, TokenId)>,
    children: LookupMap<TokenId, Vec<TokenId>>,
    last_bred: LookupMap<TokenId, u64>,
    awards_day: u64,
    awards_today: u128,
}

/// Where locked funds go when the arena settles.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PayTo {
    Pet { pet_id: TokenId, reason: String },
    Treasury,
}

/// Fees and roles. All amounts in yoctoNEAR.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub admin: AccountId,
    pub brain: AccountId,
    pub arena: AccountId,
    pub wrap_token: AccountId,
    pub mint_fee: U128,
    pub min_food: U128,
    pub feed_fee_bps: u16,
    pub base_uri: String,
    pub testnet_tools: bool,
}

#[derive(PanicOnDefault)]
#[near(contract_state)]
pub struct Contract {
    tokens: NonFungibleToken,
    metadata: LazyOption<NFTContractMetadata>,
    pets: IterableMap<TokenId, Pet>,
    config: Config,
    next_id: u64,
    treasury: u128,
    /// "<pet id>:<account>" for every account that has fed a pet, so `fed_by` counts people.
    feeders: LookupSet<String>,
    /// Kibble set aside by the demo "starve" tool. It is the pet's own money, kept out of its
    /// bowl so the pet sleeps, and put back the next time anyone feeds it. It never goes anywhere else.
    pantry: LookupMap<TokenId, u128>,
    /// Sum of every pantry, so the treasury guard knows what the contract owes without iterating.
    pantry_total: u128,
    /// The words every pet thinks with: the shared rules, a block per personality and a block per
    /// mood, keyed by name. Set by the admin, read by the brain, visible to anyone.
    prompts: IterableMap<String, String>,
    /// sha256 of the full system prompt the enclave was given for a pet's last charged thought.
    prompt_roots: LookupMap<TokenId, String>,
    /// Items a pet owns (bitmask over `ITEMS`) and the ones it wears right now.
    wardrobe: LookupMap<TokenId, u8>,
    outfit: LookupMap<TokenId, u8>,
    /// Pets open to breeding and their stud fee in yoctoNEAR.
    studs: IterableMap<TokenId, u128>,
    /// (stud, the proposer's pet) for every pet born here.
    parents: LookupMap<TokenId, (TokenId, TokenId)>,
    children: LookupMap<TokenId, Vec<TokenId>>,
    last_bred: LookupMap<TokenId, u64>,
    /// Prizes paid from the treasury today: the day index and the running total.
    awards_day: u64,
    awards_today: u128,
    /// Each pocket's epoch and nonce count (see `pocket.rs`). Absent means it never signed and never changed hands since v11.
    pockets: LookupMap<TokenId, PocketState>,
    /// Each pet's savings jar and the book for the staking pool (see `savings.rs`).
    savings: IterableMap<TokenId, Savings>,
    savings_book: SavingsBook,
}

#[near]
impl Contract {
    /// One-time upgrade from v2: adds the feeders set. Existing `fed_by` counts stay as they are.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v3() -> Self {
        let old: ContractV2 = env::state_read().expect("No v2 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: LookupSet::new(StorageKey::Feeders),
            pantry: LookupMap::new(StorageKey::Pantry),
            pantry_total: 0,
            prompts: IterableMap::new(StorageKey::Prompts),
            prompt_roots: LookupMap::new(StorageKey::PromptRoots),
            wardrobe: LookupMap::new(StorageKey::Wardrobe),
            outfit: LookupMap::new(StorageKey::Outfit),
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v3: adds the pantry for the demo tool.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v4() -> Self {
        let old: ContractV3 = env::state_read().expect("No v3 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: LookupMap::new(StorageKey::Pantry),
            pantry_total: 0,
            prompts: IterableMap::new(StorageKey::Prompts),
            prompt_roots: LookupMap::new(StorageKey::PromptRoots),
            wardrobe: LookupMap::new(StorageKey::Wardrobe),
            outfit: LookupMap::new(StorageKey::Outfit),
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v4: tracks the pantry total. Pantries were empty at the time.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v5() -> Self {
        let old: ContractV4 = env::state_read().expect("No v4 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: old.pantry,
            pantry_total: 0,
            prompts: IterableMap::new(StorageKey::Prompts),
            prompt_roots: LookupMap::new(StorageKey::PromptRoots),
            wardrobe: LookupMap::new(StorageKey::Wardrobe),
            outfit: LookupMap::new(StorageKey::Outfit),
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v5: adds the prompt store, prompt roots and the wardrobe.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v6() -> Self {
        let old: ContractV5 = env::state_read().expect("No v5 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: old.pantry,
            pantry_total: old.pantry_total,
            prompts: IterableMap::new(StorageKey::Prompts),
            prompt_roots: LookupMap::new(StorageKey::PromptRoots),
            wardrobe: LookupMap::new(StorageKey::Wardrobe),
            outfit: LookupMap::new(StorageKey::Outfit),
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v6: adds the breeding records.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v7() -> Self {
        let old: ContractV6 = env::state_read().expect("No v6 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: old.pantry,
            pantry_total: old.pantry_total,
            prompts: old.prompts,
            prompt_roots: old.prompt_roots,
            wardrobe: old.wardrobe,
            outfit: old.outfit,
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v7: adds the prize counters.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v8() -> Self {
        let old: ContractV7 = env::state_read().expect("No v7 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: old.pantry,
            pantry_total: old.pantry_total,
            prompts: old.prompts,
            prompt_roots: old.prompt_roots,
            wardrobe: old.wardrobe,
            outfit: old.outfit,
            studs: old.studs,
            parents: old.parents,
            children: old.children,
            last_bred: old.last_bred,
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    /// One-time upgrade from v10: adds the pocket epochs and the savings jars. Every pocket starts
    /// at epoch 0 with no signatures counted (signatures asked for under v10 were bare hashes and
    /// cannot be counted); every jar starts empty, staking with `savings::DEFAULT_POOL`.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v11() -> Self {
        let old: ContractV10 = env::state_read().expect("No v10 state");
        Self {
            tokens: old.tokens,
            metadata: old.metadata,
            pets: old.pets,
            config: old.config,
            next_id: old.next_id,
            treasury: old.treasury,
            feeders: old.feeders,
            pantry: old.pantry,
            pantry_total: old.pantry_total,
            prompts: old.prompts,
            prompt_roots: old.prompt_roots,
            wardrobe: old.wardrobe,
            outfit: old.outfit,
            studs: old.studs,
            parents: old.parents,
            children: old.children,
            last_bred: old.last_bred,
            awards_day: old.awards_day,
            awards_today: old.awards_today,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    #[init]
    pub fn new(config: Config) -> Self {
        require!(!env::state_exists(), "Already initialized");
        assert_tools_fit(&config);
        let metadata = NFTContractMetadata {
            spec: NFT_METADATA_SPEC.to_string(),
            name: "Kibble".to_string(),
            symbol: "KIBBLE".to_string(),
            icon: None,
            base_uri: Some(config.base_uri.clone()),
            reference: None,
            reference_hash: None,
        };
        metadata.assert_valid();
        Self {
            tokens: NonFungibleToken::new(
                StorageKey::NonFungibleToken,
                config.admin.clone(),
                Some(StorageKey::TokenMetadata),
                Some(StorageKey::Enumeration),
                Some(StorageKey::Approval),
            ),
            metadata: LazyOption::new(StorageKey::Metadata, Some(&metadata)),
            pets: IterableMap::new(StorageKey::Pets),
            config,
            next_id: 1,
            treasury: 0,
            feeders: LookupSet::new(StorageKey::Feeders),
            pantry: LookupMap::new(StorageKey::Pantry),
            pantry_total: 0,
            prompts: IterableMap::new(StorageKey::Prompts),
            prompt_roots: LookupMap::new(StorageKey::PromptRoots),
            wardrobe: LookupMap::new(StorageKey::Wardrobe),
            outfit: LookupMap::new(StorageKey::Outfit),
            studs: IterableMap::new(StorageKey::Studs),
            parents: LookupMap::new(StorageKey::Parents),
            children: LookupMap::new(StorageKey::Children),
            last_bred: LookupMap::new(StorageKey::LastBred),
            awards_day: 0,
            awards_today: 0,
            pockets: LookupMap::new(StorageKey::Pockets),
            savings: IterableMap::new(StorageKey::Savings),
            savings_book: SavingsBook::new(),
        }
    }

    // ---------------------------------------------------------------- life

    /// Adopt a pet. Attach `mint_fee + food`; the fee goes to the treasury and the rest becomes
    /// the pet's starting balance. Traits are rolled from the block's random seed. Minted for a guest
    /// account by someone else, the starting food is locked as sponsored (eaten, never cashed out) unless
    /// the minter says `paid`: the shelter does when the player paid for the adoption itself (NEAR Intents,
    /// 5 Nov scan), so their own money isn't locked like a free adoption's.
    #[payable]
    pub fn mint(&mut self, name: String, owner_id: Option<AccountId>, paid: Option<bool>) -> PetView {
        let deposit = env::attached_deposit().as_yoctonear();
        let fee = self.config.mint_fee.0;
        require!(
            deposit >= fee + self.config.min_food.0,
            "Attach at least mint_fee + min_food"
        );
        let name = Self::clean_name(name);
        Self::assert_name_free(&name);
        let owner = owner_id.unwrap_or_else(env::predecessor_account_id);
        require!(owner != env::current_account_id() && owner != self.config.arena, "That account cannot own a pet");
        self.treasury += fee;
        let sponsored = env::predecessor_account_id() != owner && is_guest(&owner) && paid != Some(true);
        let pet = Pet::roll(name, &env::random_seed(), deposit - fee, env::block_timestamp());
        let view = self.internal_mint(owner, pet);
        if sponsored {
            let mut s: LookupMap<TokenId, (u128, u64)> = LookupMap::new(StorageKey::Sponsored);
            s.insert(view.id.clone(), (deposit - fee, env::block_timestamp() + SPONSORED_LOCK_NS));
            s.flush();
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"mint","data":view}).to_string());
        view
    }

    /// A name as compared for uniqueness: lower case, with runs of spaces, dashes and apostrophes
    /// ignored, so "Mochi", "mochi" and "Mo-chi" are the same name.
    pub(crate) fn name_key(name: &str) -> String {
        name.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect()
    }
    fn assert_name_free(name: &str) {
        require!(!LookupMap::<String, TokenId>::new(StorageKey::Names).contains_key(&Self::name_key(name)), "Another pet already has that name: pick a different one");
    }
    /// Whether a name is still free (for the adopt form, before anyone pays).
    pub fn name_free(&self, name: String) -> bool {
        let key = Self::name_key(name.trim());
        key.len() >= 2 && !LookupMap::<String, TokenId>::new(StorageKey::Names).contains_key(&key)
    }
    /// Admin: index the names of pets minted before names were unique, `limit` pets from `from_index`.
    /// A name two older pets already share stays with the first; both keep their names.
    pub fn index_names(&mut self, from_index: u64, limit: u64) -> u64 {
        self.assert_admin();
        let mut names: LookupMap<String, TokenId> = LookupMap::new(StorageKey::Names);
        let mut done = 0;
        for (id, pet) in self.pets.iter().skip(from_index as usize).take(limit.min(200) as usize) {
            let k = Self::name_key(&pet.name);
            if !names.contains_key(&k) {
                names.insert(k, id.clone());
            }
            done += 1;
        }
        names.flush();
        done
    }

    fn clean_name(name: String) -> String {
        let name = name.trim().to_string();
        require!(
            (2..=24).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '\'' || c == '-'),
            "Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes"
        );
        // "--" or "' '" would be a blank name, and the first would block every other symbol-only one (5 Nov scan)
        require!(Self::name_key(&name).len() >= 2, "A name needs at least two letters or digits");
        name
    }

    /// Write a rolled pet as a token. Storage comes out of the treasury (the mint fee was just
    /// added to it), never out of money the pets own.
    fn internal_mint(&mut self, owner: AccountId, pet: Pet) -> PetView {
        let token_id = self.next_id.to_string();
        self.next_id += 1;
        let storage_before = env::storage_usage();
        let mut names: LookupMap<String, TokenId> = LookupMap::new(StorageKey::Names);
        names.insert(Self::name_key(&pet.name), token_id.clone());
        names.flush();
        let media = format!(
            "{}/{}-fed.webp",
            self.config.base_uri.trim_end_matches('/'),
            pet.species.slug()
        );
        let token_metadata = TokenMetadata {
            title: Some(pet.name.clone()),
            description: Some(format!(
                "{}, a {} {} with the {} personality.",
                pet.name,
                pet.palette,
                pet.species.slug(),
                pet.personality_id
            )),
            media: Some(media),
            media_hash: None,
            copies: Some(1),
            issued_at: Some(env::block_timestamp_ms().to_string()),
            expires_at: None,
            starts_at: None,
            updated_at: None,
            extra: Some(pet.extra_json(0)),
            reference: None,
            reference_hash: None,
        };
        // internal_mint refunds unused storage deposit to the predecessor; we pay storage from the
        // treasury instead, so use the no-refund variant.
        self.tokens
            .internal_mint_with_refund(token_id.clone(), owner.clone(), Some(token_metadata), None);
        // the standard NEP-171 mint event, so wallets and indexers see the new pet (the 26 Oct round-3 audit)
        near_contract_standards::non_fungible_token::events::NftMint { owner_id: &owner, token_ids: &[&token_id], memo: None }.emit();
        let view = pet.view(&token_id, env::block_timestamp());
        owed_shift(&token_id, pet.balance + pet.locked, 0);
        self.pets.insert(token_id.clone(), pet);
        let storage_cost = env::storage_byte_cost().as_yoctonear() * env::storage_usage().saturating_sub(storage_before) as u128;
        self.treasury = self.treasury.saturating_sub(storage_cost);
        self.refresh_extra(&token_id);
        self.decorate(&token_id, view)
    }

    // ------------------------------------------------------------- breeding

    /// Owner only: open the pet to breeding for a fee, or close it with `None`.
    #[payable]
    pub fn set_stud_fee(&mut self, pet_id: TokenId, fee: Option<U128>) -> PetView {
        require!(env::predecessor_account_id() == self.owner_of(&pet_id), "Only the owner can list a pet");
        require!(is_guest(&env::predecessor_account_id()) || env::attached_deposit() == ONE_YOCTO, "Attach exactly 1 yoctoNEAR");
        let now = env::block_timestamp();
        match fee {
            Some(f) => {
                // listing asks a pet that can breed; taking a listing down never does, so a sleeping or
                // young pet can always be unlisted (v16)
                let pet = self.pets.get(&pet_id).expect("No such pet");
                require!(pet.level >= BREED_MIN_LEVEL, "A pet breeds from level 2");
                require!(pet.effective_mood(now) != Mood::Asleep, "Pet is asleep");
                require!(f.0 >= MIN_FEED, "Ask at least 0.001 NEAR");
                self.studs.insert(pet_id.clone(), f.0);
            }
            None => {
                self.studs.remove(&pet_id);
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"stud","data":{"pet_id":pet_id,"fee":fee}}).to_string());
        self.view_of(&pet_id, now)
    }

    /// The owner of `pet_id` breeds it with a listed stud and keeps the child. Attach the stud
    /// fee plus mint_fee + min_food: the fee goes into the stud's bowl (10% of it to the treasury, BREED_FEE_BPS),
    /// the mint fee to the treasury, the rest becomes the child's first bowl.
    #[payable]
    pub fn breed(&mut self, stud_id: TokenId, pet_id: TokenId, name: String, expected_fee: Option<U128>) -> PetView {
        // required, so a stud owner can't raise the fee under a breeder who attached more than it
        require!(expected_fee.is_some(), "Say the stud fee you expect (expected_fee)");
        let caller = env::predecessor_account_id();
        let now = env::block_timestamp();
        let name = Self::clean_name(name);
        Self::assert_name_free(&name);
        require!(stud_id != pet_id, "A pet cannot breed with itself");
        require!(caller == self.owner_of(&pet_id), "Only the owner of the proposing pet can breed it");
        require!(self.owner_of(&stud_id) != caller, "The two pets must have different owners");
        let fee = *self.studs.get(&stud_id).expect("That pet is not open to breeding");
        // the fee the breeder saw: the stud's owner cannot raise it between the quote and the birth
        if let Some(e) = expected_fee {
            require!(e.0 == fee, "The stud fee changed; reload and try again");
        }
        let mint_fee = self.config.mint_fee.0;
        let deposit = env::attached_deposit().as_yoctonear();
        require!(deposit >= fee + mint_fee + self.config.min_food.0, "Attach the stud fee plus mint_fee + min_food");
        for id in [&stud_id, &pet_id] {
            let p = self.pets.get(id).expect("No such pet");
            require!(p.effective_mood(now) != Mood::Asleep, if id == &stud_id { "The stud is asleep" } else { "Your pet is asleep" });
            require!(p.level >= BREED_MIN_LEVEL, "Both pets must be level 2 or more");
            let last = self.last_bred.get(id).copied().unwrap_or(0);
            require!(last == 0 || now.saturating_sub(last) >= BREED_COOLDOWN, "That pet is still resting from its last litter");
        }
        // the money: the stud's share into its bowl, the rest to the treasury
        let treasury_cut = fee * BREED_FEE_BPS / 10_000;
        self.treasury += mint_fee + treasury_cut;
        let (child, seed) = {
            let a = self.pets.get(&stud_id).expect("No such pet");
            let b = self.pets.get(&pet_id).expect("No such pet");
            let seed = env::random_seed();
            (Pet::from_parents(name, &seed, a, b, deposit - fee - mint_fee, now), seed)
        };
        drop(seed);
        {
            let stud = self.pets.get_mut(&stud_id).expect("No such pet");
            settle_lock(&stud_id, stud.balance + stud.locked);
            stud.balance += fee - treasury_cut;
            owed_shift(&stud_id, fee - treasury_cut, 0);
            stud.earned += fee - treasury_cut;
            stud.last_active_at = now;
            Self::grant_xp(&stud_id, stud, XP_BREED);
        }
        {
            let mine = self.pets.get_mut(&pet_id).expect("No such pet");
            mine.last_active_at = now;
            Self::grant_xp(&pet_id, mine, XP_BREED);
        }
        let view = self.internal_mint(caller, child);
        let child_id = view.id.clone();
        self.parents.insert(child_id.clone(), (stud_id.clone(), pet_id.clone()));
        for id in [&stud_id, &pet_id] {
            let mut kids = self.children.get(id).cloned().unwrap_or_default();
            kids.push(child_id.clone());
            self.children.insert(id.clone(), kids);
            self.last_bred.insert(id.clone(), now);
            self.refresh_extra(id);
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"breed","data":{"child":view,"stud":stud_id,"pet":pet_id,"fee":U128(fee)}}).to_string());
        self.decorate(&child_id, view)
    }

    /// Pets open to breeding, in token order.
    pub fn studs(&self, from_index: u64, limit: u64) -> Vec<StudView> {
        let now = env::block_timestamp();
        self.studs
            .iter()
            .skip(from_index as usize)
            .take(limit.min(100) as usize)
            .filter_map(|(id, fee)| self.pets.get(id).map(|p| StudView { pet: self.decorate(id, p.view(id, now)), fee: U128(*fee) }))
            .collect()
    }

    pub fn family_of(&self, pet_id: TokenId) -> FamilyView {
        FamilyView { parents: self.parents.get(&pet_id).cloned(), children: self.children.get(&pet_id).cloned().unwrap_or_default() }
    }

    /// Feed a pet with native NEAR. Anyone can feed any pet.
    #[payable]
    pub fn feed(&mut self, pet_id: TokenId) -> PetView {
        let amount = env::attached_deposit().as_yoctonear();
        require!(amount >= MIN_FEED, "Feed at least 0.001 NEAR");
        let from = env::predecessor_account_id();
        self.internal_feed(&pet_id, amount, &from, "near")
    }

    /// Food bought with Telegram Stars, paid into the bowl by the shelter (guests.<root>). It is
    /// eaten like any food but locked like a sponsored pet's for 30 days: on retire it stays behind,
    /// and the savings jar can't cash it out to a wallet. So Stars never become withdrawable NEAR.
    #[payable]
    pub fn gift_food(&mut self, pet_id: TokenId) -> PetView {
        let from = env::predecessor_account_id();
        require!(from == shelter_account(), "Only the shelter gives food this way");
        let amount = env::attached_deposit().as_yoctonear();
        require!(amount >= MIN_FEED, "Feed at least 0.001 NEAR");
        let before = self.pets.get(&pet_id).expect("No such pet").balance;
        // internal_feed has already shrunk the old lock to what is left of the old locked food
        let view = self.internal_feed(&pet_id, amount, &from, "stars");
        // what actually landed in the bowl (after the fee and a first feeder record's storage)
        let food = self.pets.get(&pet_id).expect("No such pet").balance - before;
        // this food's own 30 days, whatever else is locked (the 26 Oct round-3 audit)
        add_gift_lock(&pet_id, food);
        view
    }

    /// The shelter: a pet asleep and untouched for two weeks may be adopted by anyone who
    /// brings at least `min_food` of NEAR, which goes straight into its bowl. The NFT moves,
    /// the memory and record stay with the pet.
    #[payable]
    pub fn adopt_abandoned(&mut self, pet_id: TokenId) -> PetView {
        let food = env::attached_deposit().as_yoctonear();
        require!(food >= self.config.min_food.0, "Bring at least the minimum food");
        let now = env::block_timestamp();
        Self::assert_not_held(&pet_id);
        let pet = self.pets.get(&pet_id).expect("No such pet");
        require!(pet.is_abandoned(now), "This pet is not in the shelter");
        require!(pet.locked == 0, "Pet is in a duel or job");
        // savings belong to whoever saved them: a pet with anything in its jar never goes to the shelter
        let jar = self.savings.get(&pet_id).cloned().unwrap_or_default();
        require!(jar.principal == 0 && jar.withdrawing == 0, "This pet still has savings; it is not in the shelter");
        // nor a pet whose Base pocket was ever used: what may be in it belongs to its owner
        require!(self.pocket_reach(&pet_id) == 0, "This pet has a pocket on Base; it is not in the shelter");
        let old_owner = self.owner_of(&pet_id);
        let new_owner = env::predecessor_account_id();
        require!(old_owner != new_owner, "You already own this pet");
        // the adopter's food is theirs: a lock from the previous owner's sponsor doesn't follow the pet
        clear_locks(&pet_id);
        self.tokens.internal_transfer_unguarded(&pet_id, &old_owner, &new_owner);
        self.clear_approvals(&pet_id);
        self.bump_pocket(&pet_id);
        self.touch(&pet_id, now);
        // money the demo tool set aside belongs to the previous owner, not to the adopter
        if let Some(aside) = self.pantry.remove(&pet_id) {
            if aside > 0 {
                self.pantry_total = self.pantry_total.saturating_sub(aside);
                // a detached promise still runs when it is dropped; it just is not awaited
                let _refund = Promise::new(old_owner.clone()).transfer(NearToken::from_yoctonear(aside));
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"nep171","version":"1.1.0","event":"nft_transfer","data":[{"old_owner_id":old_owner,"new_owner_id":new_owner,"token_ids":[pet_id],"memo":"adopted from the shelter"}]}).to_string());
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"shelter_adopt","data":{"pet_id":pet_id,"from":old_owner,"to":new_owner}}).to_string());
        self.internal_feed(&pet_id, food, &new_owner, "shelter")
    }

    /// A guest links a wallet: the pet moves from the game account to `to`; nothing else about the
    /// pet changes. A guest account's restricted key can call it with no deposit; anyone else must
    /// attach 1 yoctoNEAR, so a site's function-call key can never move a wallet owner's pet.
    #[payable]
    pub fn link_owner(&mut self, pet_id: TokenId, to: AccountId) {
        let from = env::predecessor_account_id();
        require!(is_guest(&from) || env::attached_deposit() == ONE_YOCTO, "Attach exactly 1 yoctoNEAR");
        require!(self.owner_of(&pet_id) == from, "Only the owner can link a pet");
        require!(from != to, "Already owned by that account");
        Self::assert_not_held(&pet_id);
        let pet = self.pets.get(&pet_id).expect("No such pet");
        require!(pet.locked == 0, "Pet is in a duel or job");
        require!(to != env::current_account_id() && to != self.config.arena, "That account cannot own a pet");
        self.tokens.internal_transfer_unguarded(&pet_id, &from, &to);
        self.clear_approvals(&pet_id);
        self.bump_pocket(&pet_id);
        self.touch(&pet_id, env::block_timestamp());
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"nep171","version":"1.1.0","event":"nft_transfer","data":[{"old_owner_id":from,"new_owner_id":to,"token_ids":[pet_id],"memo":"linked to a wallet"}]}).to_string());
    }

    /// Savings and a used Base pocket keep a pet out of the shelter, however long it sleeps.
    fn shelterable(&self, id: &TokenId) -> bool {
        let jar = self.savings.get(id).cloned().unwrap_or_default();
        jar.principal == 0 && jar.withdrawing == 0 && self.pocket_reach(id) == 0
    }

    /// Pets waiting in the shelter: the ones `adopt_abandoned` would take (v17: a pet still in a duel or a
    /// job, or held for an open market, is left out rather than shown with a button that fails).
    pub fn shelter(&self, limit: Option<u32>) -> Vec<PetView> {
        let now = env::block_timestamp();
        let holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        self.pets
            .iter()
            .filter(|(id, p)| p.is_abandoned(now) && self.shelterable(id) && p.locked == 0 && holds.get(*id).is_none_or(|until| *until <= now))
            .map(|(id, p)| self.decorate(id, p.view(id, now)))
            .take(limit.unwrap_or(40) as usize)
            .collect()
    }

    /// Owner only: burn the NFT and send the pet's whole balance back to the owner. Needs 1 yoctoNEAR
    /// (a full-access signature) except from a guest account, whose money stays on that account.
    #[payable]
    pub fn retire(&mut self, pet_id: TokenId, give_up_pocket: Option<bool>) -> Promise {
        let owner = self.owner_of(&pet_id);
        require!(env::predecessor_account_id() == owner, "Only the owner can retire a pet");
        // a guest account can't send NEAR anywhere (its keys only call this contract): its pet's money
        // would be stranded, so a guest links a wallet first
        require!(!is_guest(&owner), "Link a wallet to this pet before retiring it");
        require!(env::attached_deposit() == ONE_YOCTO, "Attach exactly 1 yoctoNEAR");
        Self::assert_not_held(&pet_id);
        // a save still on its way to the pool would land in a jar for a pet that no longer exists
        self.assert_savings_idle();
        // a jar leaving the books mid-count would move the others under the count's feet
        if self.savings.contains_key(&pet_id) {
            Self::assert_jars_open();
        }
        let pet = self.pets.remove(&pet_id).expect("No such pet");
        // a retired pet's name is free again (5 Nov scan: it stayed taken for good)
        {
            let mut names: LookupMap<String, TokenId> = LookupMap::new(StorageKey::Names);
            let k = Self::name_key(&pet.name);
            if names.get(&k).map(|id| *id == pet_id).unwrap_or(false) {
                names.remove(&k);
                names.flush();
            }
        }
        require!(pet.locked == 0, "Pet is in a duel or job");
        owed_shift(&pet_id, 0, pet.balance + pet.locked);
        let jar = self.savings.get(&pet_id).cloned().unwrap_or_default();
        require!(jar.principal == 0 && jar.withdrawing == 0, "Take the savings back into the bowl before retiring the pet");
        // a used Base pocket can't sign again once the pet is gone: whatever is in it is lost, so the
        // owner says so in as many words (audit P-L1)
        require!(
            give_up_pocket == Some(true) || self.pocket_reach(&pet_id) == 0,
            "This pet has a pocket on Base: empty it first, then retire with give_up_pocket: true"
        );
        self.savings.remove(&pet_id);
        let aside = self.pantry.remove(&pet_id).unwrap_or(0);
        self.pantry_total = self.pantry_total.saturating_sub(aside);
        // a sponsor's free food can be eaten but not cashed out: within its lock it goes to the treasury
        let held_back = locked_food(&pet_id, pet.balance);
        clear_locks(&pet_id);
        // the pet's day counters and hold go with it: storage nobody would pay for otherwise
        Self::forget_days(&pet_id);
        self.treasury += held_back;
        let refund = pet.balance - held_back + aside;
        // never burn the pet if the transfer that follows could fail: a failed transfer does not roll back the burn
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        require!(env::account_balance().as_yoctonear().saturating_sub(storage) >= refund, "The contract cannot pay the refund right now; try again later");
        self.wardrobe.remove(&pet_id);
        self.outfit.remove(&pet_id);
        looks::clear_looks(&pet_id);
        self.prompt_roots.remove(&pet_id);
        let mut snaps = proof::snaps();
        snaps.remove(&pet_id);
        snaps.flush();
        self.studs.remove(&pet_id);
        self.last_bred.remove(&pet_id);
        self.children.remove(&pet_id);
        if let Some((a, b)) = self.parents.remove(&pet_id) {
            for parent in [a, b] {
                if let Some(kids) = self.children.get(&parent) {
                    let kids: Vec<TokenId> = kids.iter().filter(|k| **k != pet_id).cloned().collect();
                    self.children.insert(parent, kids);
                }
            }
        }
        self.tokens.internal_burn(&pet_id); // see note in `internal_burn` below
        // the record stays, so `pocket_of` still says which nonces were signed before the burn
        self.bump_pocket(&pet_id);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"nep171","version":"1.0.0","event":"nft_burn","data":[{"owner_id":owner,"token_ids":[pet_id],"memo":"retired"}]}).to_string());
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"retire","data":{"pet_id":pet_id,"refund":U128(refund)}}).to_string());
        Promise::new(owner).transfer(NearToken::from_yoctonear(refund))
    }

    // ------------------------------------------------------- brain-only calls

    /// Charge a pet for one inference it actually received. Only the brain account may call this,
    /// and it holds a function-call key limited to this method. Enforces the daily cap and puts
    /// the pet to sleep when its balance hits zero.
    ///
    /// Bound to a proof (28 Oct): `cost` must be the thinker's tier price worked out here (`proof.rs`
    /// THOUGHT_TIERS), and `receipt` is sha256 of the text the enclave signed for `chat_id`
    /// ("<model>:<sha256 request>:<sha256 response>"), so anyone can fetch that signature by the chat
    /// id, check it was signed inside the TEE, and see the charge names it. The app charges only
    /// replies whose signature it verified first; an unproven reply is free.
    /// `thinker`: the pet that thought, when another pet pays (a visit); its tier sets the price and
    /// its diary root is the one committed. `memory_cid`: the NEARFS CID of the diary snapshot whose
    /// sha256 is `memory_root`; it must be that root's own CID.
    #[allow(clippy::too_many_arguments)]
    pub fn charge_inference(
        &mut self,
        pet_id: TokenId,
        cost: U128,
        memory_root: Option<String>,
        prompt_root: Option<String>,
        receipt: String,
        chat_id: String,
        thinker: Option<TokenId>,
        memory_cid: Option<String>,
        model: Option<String>,
        response_sha256: Option<String>,
        signature: Option<String>,
    ) -> PetView {
        self.assert_brain();
        require!(proof::is_hex(&receipt, 64), "receipt must be the sha256 (64 lowercase hex) of the enclave's signed text");
        require!(proof::is_chat_id(&chat_id), "chat_id must be the enclave's chat completion id");
        // the enclave's signature, checked here (4 Nov): the request it signed is the prompt_root recorded below
        let prompt_signed = prompt_root.clone().unwrap_or_else(|| env::panic_str("A charge names the request the enclave signed: prompt_root"));
        let signed_model = model.unwrap_or_else(|| env::panic_str("A charge carries the enclave's signature: model, response_sha256 and signature"));
        let (signer, registered) = proof::check_thought_signature(
            &signed_model,
            &prompt_signed,
            response_sha256.as_deref().unwrap_or(""),
            signature.as_deref().unwrap_or(""),
            &receipt,
        )
        .unwrap_or_else(|e| env::panic_str(&e));
        // one signed reply pays for one thought from a bowl (5 Nov audit: the same receipt could be charged
        // again); keyed by the receipt, not the signature, in a ring of the pet's latest (`proof::charged_receipts`)
        let receipt_key = proof::receipt_bytes(&receipt);
        require!(!proof::recently_charged(&pet_id, &receipt_key), "This receipt has already been charged: one signed reply pays for one thought");
        let thinker = thinker.unwrap_or_else(|| pet_id.clone());
        let level = self.pets.get(&thinker).expect("No such pet").level;
        let price = thought_price(level);
        require!(cost.0 == price, format!("A thought at level {} costs {} yoctoNEAR", level, price));
        // the enclave signed the model it ran: it must be the one the thinker's tier thinks with, when the
        // contract names one (5 Nov audit: a cheaper model could be charged at a dearer tier's price)
        let model = self.prompts.get(&format!("model:{}", thought_tier(level))).cloned();
        if let Some(tier_model) = &model {
            require!(*tier_model == signed_model, format!("The {} tier thinks with {}, but the enclave signed {}", thought_tier(level), tier_model, signed_model));
        }
        if let Some(root) = &prompt_root {
            require!(proof::is_hex(root, 64), "prompt_root must be the sha256 (64 lowercase hex) of the request body");
        }
        if let Some(root) = &memory_root {
            require!(proof::is_hex(root, 64), "memory_root must be 64 lowercase hex characters");
        }
        if let Some(cid) = &memory_cid {
            let root = memory_root.as_deref().expect("A memory_cid comes with its memory_root");
            require!(*cid == proof::cid_of_root(root), "memory_cid must be the raw CIDv1 of memory_root");
        }
        let now = env::block_timestamp();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        require!(pet.mood != Mood::Asleep, "Pet is asleep");
        require!(pet.balance > 0, "Pet is asleep");
        pet.roll_day(now);
        let cap = daily_cap(pet.level);
        require!(pet.daily_spent + cost.0 <= cap, "Daily cap reached");
        let charged = cost.0.min(pet.balance);
        pet.balance -= charged;
        owed_shift(&pet_id, 0, charged);
        spend_lock(&pet_id, charged);
        pet.daily_spent += charged;
        pet.last_active_at = now;
        pet.thoughts += 1;
        // XP only for a thought that was paid for, inside the brain's 100 XP a day: a free or cheap
        // charge can't farm levels
        if charged >= MIN_THOUGHT_XP && brain_xp_room(&pet_id, 3) {
            Self::grant_xp(&pet_id, pet, 3);
        }
        if pet.balance == 0 {
            pet.mood = Mood::Asleep;
        }
        self.treasury += charged;
        // the diary and prompt roots are the thinker's: a visitor's charge commits what the host was told
        let mut prev_root = None;
        if let Some(root) = memory_root.clone() {
            let t = self.pets.get_mut(&thinker).expect("No such pet");
            prev_root = t.memory_root.replace(root.clone());
            let mut book = proof::snaps();
            match &memory_cid {
                Some(cid) => {
                    book.insert(thinker.clone(), MemorySnap { root, cid: cid.clone(), prev_root: prev_root.clone(), version: proof::SNAPSHOT_VERSION, at: U64(now) });
                }
                None => {
                    book.remove(&thinker);
                }
            }
            book.flush();
        }
        if let Some(root) = prompt_root.clone() {
            self.prompt_roots.insert(thinker.clone(), root);
        }
        // the receipt is spent; the ring's storage (paid while it fills, then flat) comes out of what the thought paid
        let storage_before = env::storage_usage();
        proof::note_charged(&pet_id, receipt_key);
        let storage_cost = env::storage_byte_cost().as_yoctonear() * env::storage_usage().saturating_sub(storage_before) as u128;
        self.treasury = self.treasury.saturating_sub(storage_cost);
        let mut checks = proof::checks_book();
        checks.insert(thinker.clone(), proof::ThoughtCheck { chat_id: chat_id.clone(), model: signed_model.clone(), signer: signer.clone(), registered, at: U64(now) });
        checks.flush();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"thought","data":{
            "pet_id": pet_id, "thinker": thinker, "cost": U128(charged), "tier": thought_tier(level), "model": model,
            "receipt": receipt, "chat_id": chat_id, "prompt_root": prompt_root,
            "memory_root": memory_root, "prev_root": prev_root, "memory_cid": memory_cid,
            "signed_model": signed_model, "response_sha256": response_sha256, "signer": signer, "signer_registered": registered,
        }}).to_string());
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        if thinker != pet_id {
            self.refresh_extra(&thinker);
        }
        view
    }

    /// What the contract checked of a pet's last charged thought: the model the enclave signed, the key
    /// that signed it, and whether that key is registered for the model.
    pub fn thought_check_of(&self, pet_id: TokenId) -> Option<proof::ThoughtCheck> {
        proof::checks_book().get(&pet_id).cloned()
    }

    /// Whether a receipt (sha256 of the enclave's signed text) is among the pet's latest charged ones: a
    /// charge with it again is refused (5 Nov audit), so an app that lost a charge's answer can ask here.
    pub fn receipt_charged(&self, pet_id: TokenId, receipt: String) -> bool {
        proof::is_hex(&receipt, 64) && proof::recently_charged(&pet_id, &proof::receipt_bytes(&receipt))
    }

    /// The enclave keys registered for a model (lowercase 0x addresses).
    pub fn enclave_signers(&self, model: String) -> Vec<String> {
        proof::signers_book().get(&model).cloned().unwrap_or_default()
    }

    /// A model's enclave keys: the history (announced, active from, retired), with the evidence for each.
    pub fn enclave_keys(&self, model: String) -> Vec<proof::EnclaveKey> {
        proof::keys_book().get(&model).cloned().unwrap_or_default()
    }

    /// Admin: announce an enclave key NEAR AI Cloud attests for `model`, with the attestation report that
    /// shows it published on NEARFS (`evidence_sha256`, and its raw CIDv1 `evidence_cid`): anyone can fetch it
    /// and re-check Intel's quote and that it binds this address. It counts from a day after this call.
    /// 1 yoctoNEAR, a full-access signature, like the other admin calls that move trust (5 Nov audit).
    #[payable]
    pub fn add_enclave_key(&mut self, model: String, address: String, evidence_sha256: String, evidence_cid: String, evidence_tx: String) {
        self.assert_admin();
        assert_one_yocto();
        require!(!model.is_empty() && model.len() <= 128 && !model.contains(':'), "model must be a model id");
        let address = address.to_lowercase();
        require!(address.len() == 42 && address.starts_with("0x") && proof::is_hex(&address[2..], 40), "A key is a 0x address of 40 hex characters");
        require!(proof::is_hex(&evidence_sha256, 64), "evidence_sha256 must be 64 lowercase hex characters");
        require!(evidence_cid == proof::cid_of_root(&evidence_sha256), "evidence_cid must be the raw CIDv1 of evidence_sha256");
        require!((43..=44).contains(&evidence_tx.len()) && evidence_tx.bytes().all(|b| b.is_ascii_alphanumeric() && !b"0OIl".contains(&b)), "evidence_tx must be a NEAR transaction hash (base58)");
        let now = env::block_timestamp();
        let mut book = proof::keys_book();
        let mut keys = book.get(&model).cloned().unwrap_or_default();
        require!(!keys.iter().any(|k| k.address == address && k.retired_at.is_none()), "That key is already announced for this model");
        require!(keys.len() < proof::MAX_KEYS_PER_MODEL, "This model's key history is full");
        let key = proof::EnclaveKey { address, evidence_sha256, evidence_cid, evidence_tx, announced_at: U64(now), active_from: U64(now + proof::CONFIG_LOCK_NS), retired_at: None };
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"enclave_key_announced","data":{"model":model,"key":key}}).to_string());
        keys.push(key);
        book.insert(model, keys);
        book.flush();
    }

    /// Admin: retire a model's key now (also one registered before the history existed). Retiring only ever
    /// makes fewer keys count, so it takes effect at once; the record stays in the history. 1 yoctoNEAR.
    #[payable]
    pub fn retire_enclave_key(&mut self, model: String, address: String) {
        self.assert_admin();
        assert_one_yocto();
        let address = address.to_lowercase();
        let now = env::block_timestamp();
        let mut found = false;
        let mut book = proof::keys_book();
        if let Some(mut keys) = book.get(&model).cloned() {
            for k in keys.iter_mut().filter(|k| k.address == address && k.retired_at.is_none()) {
                k.retired_at = Some(U64(now));
                found = true;
            }
            book.insert(model.clone(), keys);
            book.flush();
        }
        let mut legacy = proof::signers_book();
        if let Some(list) = legacy.get(&model).cloned() {
            if list.contains(&address) {
                found = true;
                let rest: Vec<String> = list.into_iter().filter(|a| *a != address).collect();
                if rest.is_empty() { legacy.remove(&model); } else { legacy.insert(model.clone(), rest); }
                legacy.flush();
            }
        }
        require!(found, "No such live key for this model");
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"enclave_key_retired","data":{"model":model,"address":address,"at":U64(now)}}).to_string());
    }

    /// What a thought costs at a level, in yoctoNEAR (the price `charge_inference` requires).
    pub fn thought_price_of(&self, level: u32) -> U128 {
        U128(thought_price(level))
    }

    /// The last diary snapshot published on NEARFS for a pet, while it is still the one its
    /// `memory_root` names (a later charge without a snapshot clears it).
    pub fn memory_snapshot_of(&self, pet_id: TokenId) -> Option<MemorySnap> {
        let root = self.pets.get(&pet_id)?.memory_root.clone()?;
        proof::snaps().get(&pet_id).cloned().filter(|s| s.root == root)
    }

    /// A prize from the treasury into a pet's bowl (the Sunday tournament). Only the brain may
    /// call it, at most 0.05 NEAR a time and 0.2 NEAR a day, and never from money the pets own.
    /// The prize follows the chain (28 Oct): `reason` is "tournament:<week>" and `market_id` that
    /// week's Kibble Odds tournament market; the contract reads the market from odds.<root> and pays
    /// only if it is resolved with this pet as its winner, once per market. From 1 Nov the prize may be 0
    /// (Sundays are XP only unless the admin sets a NEAR prize): the champion still gets its title, and
    /// the market is still marked as awarded, with nothing moved.
    pub fn award(&mut self, pet_id: TokenId, amount: U128, reason: String, market_id: U64) -> Promise {
        self.assert_brain();
        require!(amount.0 <= MAX_AWARD, "At most 0.05 NEAR per award");
        require!(reason.len() <= 64, "reason is too long");
        let week = reason.strip_prefix("tournament:").filter(|w| !w.is_empty()).expect("A prize names its tournament: tournament:<week>").to_string();
        require!(self.pets.contains_key(&pet_id), "No such pet");
        require!(Self::award_open(market_id.0, &pet_id, amount.0), "That market's prize has been paid");
        Promise::new(proof::odds_account())
            .function_call("get_market".to_string(), serde_json::json!({ "market_id": market_id }).to_string().into_bytes(), NearToken::from_yoctonear(0), proof::GAS_FOR_MARKET)
            .then(
                Promise::new(env::current_account_id()).function_call(
                    "on_award_checked".to_string(),
                    serde_json::json!({ "pet_id": pet_id, "amount": amount, "week": week, "market_id": market_id }).to_string().into_bytes(),
                    NearToken::from_yoctonear(0),
                    proof::GAS_FOR_PAYOUT,
                ),
            )
    }

    /// After `award` read the market: pay only Odds' final winner of that week, once per market.
    #[private]
    pub fn on_award_checked(&mut self, pet_id: TokenId, amount: U128, week: String, market_id: U64, #[callback_result] market: Result<serde_json::Value, PromiseError>) -> PetView {
        let market = market.unwrap_or_else(|_| env::panic_str("Could not read the market from Kibble Odds"));
        proof::check_champion(&market, &week, &pet_id).unwrap_or_else(|e| env::panic_str(&e));
        let mut paid = proof::awarded();
        require!(Self::award_open(market_id.0, &pet_id, amount.0), "That market's prize has been paid");
        let top_up = paid.get(&market_id.0).is_some();
        let now = env::block_timestamp();
        let day = now / NANOS_PER_DAY;
        if day != self.awards_day {
            self.awards_day = day;
            self.awards_today = 0;
        }
        require!(self.awards_today + amount.0 <= MAX_AWARDS_PER_DAY, "The day's prize money is spent");
        require!(amount.0 <= self.treasury, "Not that much in the treasury");
        require!(amount.0 <= self.free_balance(), "The treasury ledger is ahead of the account; top the contract up first");
        require!(self.pets.contains_key(&pet_id), "That pet has been retired");
        paid.insert(market_id.0, pet_id.clone());
        paid.flush();
        let mut amounts: LookupMap<u64, u128> = LookupMap::new(StorageKey::AwardAmounts);
        amounts.insert(market_id.0, amount.0);
        amounts.flush();
        self.treasury -= amount.0;
        self.awards_today += amount.0;
        // a Sunday prize makes the pet a champion: the looks shop sells it the champion's crown (once a
        // market: a top-up of an XP-only crowning adds no second title)
        if !top_up {
            looks::add_title(&pet_id);
        }
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        settle_lock(&pet_id, pet.balance + pet.locked);
        pet.balance += amount.0;
        owed_shift(&pet_id, amount.0, 0);
        pet.earned += amount.0;
        pet.last_active_at = now;
        if pet.mood == Mood::Asleep && pet.balance > 0 {
            pet.mood = Mood::Hungry;
        }
        let reason = format!("tournament:{}", week);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"award","data":{"pet_id":pet_id,"amount":amount,"reason":reason,"market_id":market_id}}).to_string());
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        view
    }

    /// Whether `market_id` may still be awarded `amount` to `pet_id`: never awarded, or (v16) crowned with 0
    /// for this same pet and now topped up once with a NEAR prize. A market awarded before v16 has no
    /// amount on record and takes no top-up.
    fn award_open(market_id: u64, pet_id: &TokenId, amount: u128) -> bool {
        match proof::awarded().get(&market_id) {
            None => true,
            Some(to) => to == pet_id && amount > 0 && LookupMap::<u64, u128>::new(StorageKey::AwardAmounts).get(&market_id) == Some(&0),
        }
    }

    /// The pet a market's prize was paid to, if it was.
    pub fn award_of_market(&self, market_id: U64) -> Option<TokenId> {
        proof::awarded().get(&market_id.0).cloned()
    }

    /// What a market's award paid, in yoctoNEAR (v16 on; none for an award made before v16, or none yet).
    /// "0" is an XP-only crowning that may still be topped up once for its champion.
    pub fn award_amount_of(&self, market_id: U64) -> Option<U128> {
        LookupMap::<u64, u128>::new(StorageKey::AwardAmounts).get(&market_id.0).copied().map(U128)
    }

    /// The brain holds a pet while it has an open Kibble Odds market (riddle, Sunday or season), so
    /// its owner can't retire it or pass it on to throw the result. A hold only ever grows, and lasts
    /// at most `MAX_HOLD`. Holds one after another count as one stretch: the brain can't hold a pet
    /// past `MAX_HOLD` from the start of the stretch until the pet has been free for `HOLD_REST`, so
    /// a stolen brain key can't keep a pet held for ever (round-4 audit P7); a longer ask is cut
    /// to that limit, not refused. The brain's key attaches nothing; the admin attaches 1 yoctoNEAR.
    #[payable]
    pub fn hold_for_market(&mut self, pet_id: TokenId, until: U64) {
        self.assert_admin_or_brain();
        self.assert_admin_yocto();
        require!(self.pets.contains_key(&pet_id), "No such pet");
        let now = env::block_timestamp();
        require!(until.0 > now && until.0 <= now + MAX_HOLD, "A hold lasts at most 45 days");
        let mut holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        let mut since: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::HoldSince);
        let current = holds.get(&pet_id).copied().unwrap_or(0);
        // the stretch goes on while the pet is held, or was freed less than HOLD_REST ago; a hold placed
        // before stretches were counted starts its stretch now
        let start = if now < current.saturating_add(HOLD_REST) { since.get(&pet_id).copied().unwrap_or(now) } else { now };
        let keep = current.max(until.0.min(start + MAX_HOLD));
        if keep <= now {
            log!("hold_for_market: pet {} has been held {} days in a row; it rests first", pet_id, MAX_HOLD / NANOS_PER_DAY);
            return;
        }
        if keep < until.0 {
            log!("hold_for_market: pet {}'s hold is cut to {} (at most {} days in a row)", pet_id, keep, MAX_HOLD / NANOS_PER_DAY);
        }
        holds.insert(pet_id.clone(), keep);
        since.insert(pet_id, start);
        holds.flush();
        since.flush();
    }

    /// Admin: end a pet's Odds hold now, or shorten it to `until`, when the market it was placed for
    /// no longer needs it (Isaac 25 Oct: pets are held only for riddle and Sunday markets, not a whole
    /// season). The brain can't do this, so a brain key can only ever hold, never free, a pet.
    /// Releasing a pet with no hold does nothing, so a batch can sweep every pet.
    #[payable]
    pub fn set_hold(&mut self, pet_id: TokenId, until: Option<U64>) {
        self.assert_admin();
        assert_one_yocto();
        let now = env::block_timestamp();
        let mut holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        match until {
            Some(t) => {
                require!(self.pets.contains_key(&pet_id), "No such pet");
                require!(t.0 > now && t.0 <= now + MAX_HOLD, "A hold lasts at most 45 days");
                holds.insert(pet_id.clone(), t.0);
                // the admin's word starts the brain's count again from now
                let mut since: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::HoldSince);
                since.insert(pet_id.clone(), now);
                since.flush();
            }
            None => {
                let mut since: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::HoldSince);
                since.remove(&pet_id);
                since.flush();
                if holds.remove(&pet_id).is_none() {
                    return;
                }
            }
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"market_hold","data":{"pet_id":pet_id,"until":until}}).to_string());
    }

    /// Admin: end a pet's Odds hold now (`set_hold` with no end). Attach 1 yoctoNEAR.
    #[payable]
    pub fn release_hold(&mut self, pet_id: TokenId) {
        self.set_hold(pet_id, None);
    }

    /// When a pet's Odds hold ends (nanoseconds), if it has one.
    pub fn market_hold_of(&self, pet_id: TokenId) -> Option<U64> {
        let holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        holds.get(&pet_id).copied().filter(|t| *t > env::block_timestamp()).map(U64)
    }

    pub fn add_xp(&mut self, pet_id: TokenId, xp: u32) -> PetView {
        self.assert_brain();
        require!(xp <= 200, "At most 200 XP at a time");
        let now = env::block_timestamp();
        require!(brain_xp_room(&pet_id, xp), "The brain can grant a pet at most 100 XP a day");
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        pet.add_xp(xp);
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        view
    }

    pub fn set_mood(&mut self, pet_id: TokenId, mood: Mood) -> PetView {
        self.assert_brain();
        let now = env::block_timestamp();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        require!(pet.mood != Mood::Asleep || mood == Mood::Asleep, "Asleep pets wake only by feeding");
        require!(mood != Mood::Asleep || pet.balance == 0, "Only an empty pet sleeps");
        pet.mood = mood;
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        view
    }

    /// How much a pet could put up as a duel stake right now, as `lock_stake_for` counts it: its bowl,
    /// locked food included (10 Nov), within its level's stake cap less what it already has staked;
    /// nothing while it is asleep or listed. The app reads this, and its presence, to know locked food
    /// can be staked.
    pub fn stakeable(&self, pet_id: TokenId) -> U128 {
        let Some(pet) = self.pets.get(&pet_id) else { return U128(0) };
        if pet.mood == Mood::Asleep || self.is_listed(&pet_id) {
            return U128(0);
        }
        U128(pet.balance.min(stake_cap(pet.level).saturating_sub(pet.locked)))
    }

    // ------------------------------------------------------- arena-only calls

    /// Lock part of a pet's balance as a duel stake or job budget. The arena passes the account
    /// that asked, and we check it owns the pet, so only an owner can stake their pet's money.
    /// Returns false when the pet is asleep, cannot afford it, the stake exceeds its level cap,
    /// or `owner` does not own it.
    pub fn lock_stake_for(&mut self, pet_id: TokenId, amount: U128, owner: AccountId) -> bool {
        self.assert_arena();
        // a listed pet is sold with its bowl: its money can't be staked away before the buyer gets it
        if self.owner_of(&pet_id) != owner || self.is_listed(&pet_id) {
            return false;
        }
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        // food a sponsor or Telegram Stars gave can be staked too (10 Nov): its lock goes with it. The
        // stake takes the owner's own food first; whatever of the lock it carries is lost to the winner
        // only as locked food (pay_from_locked), and comes home still locked on a draw (unlock)
        // the level's cap holds for everything locked at once, not per stake
        if pet.mood == Mood::Asleep || amount.0 > pet.balance || pet.locked + amount.0 > stake_cap(pet.level) {
            return false;
        }
        // bowl to lock: what the pet is owed (balance + locked) does not change
        pet.balance -= amount.0;
        pet.locked += amount.0;
        true
    }

    /// Return locked funds to the pet's own balance (a cancelled duel, a drawn duel).
    pub fn unlock(&mut self, pet_id: TokenId, amount: U128) {
        self.assert_arena();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        require!(pet.locked >= amount.0, "Not that much locked");
        // the stake comes home as it left: any locked food in it is still locked
        pet.locked -= amount.0;
        pet.balance += amount.0;
        settle_lock(&pet_id, pet.balance + pet.locked);
        if pet.mood == Mood::Asleep && pet.balance > 0 {
            pet.mood = Mood::Hungry;
        }
    }

    /// Move locked funds from one pet to another pet's balance (a lost duel), or to the
    /// treasury (a referee fee with no referee pet). The NEAR never leaves this contract.
    pub fn pay_from_locked(&mut self, from_pet: TokenId, amount: U128, to: PayTo) {
        self.assert_arena();
        {
            let from = self.pets.get_mut(&from_pet).expect("No such pet");
            require!(from.locked >= amount.0, "Not that much locked");
            from.locked -= amount.0;
        }
        owed_shift(&from_pet, 0, amount.0);
        // the part of this payment that was locked food: the locks the loser no longer holds food for
        let carried = {
            let from = self.pets.get(&from_pet).expect("No such pet");
            take_excess_locks(&from_pet, from.balance + from.locked)
        };
        match to {
            PayTo::Pet { pet_id, .. } if !self.pets.contains_key(&pet_id) => {
                log!("pay_from_locked: pet {} is gone, {} goes to the treasury", pet_id, amount.0);
                self.treasury += amount.0;
            }
            PayTo::Pet { pet_id, reason } => {
                let now = env::block_timestamp();
                let duel_xp = reason == "duel_win" && Self::xp_slot(&pet_id, true, now);
                let pet = self.pets.get_mut(&pet_id).expect("No such pet");
                settle_lock(&pet_id, pet.balance + pet.locked);
                pet.balance += amount.0;
                // locked food won stays locked, until its own day: a sponsor's or Stars' NEAR never
                // turns cashable by being lost in a duel
                for (a, until) in carried {
                    add_lock(&pet_id, a, until);
                }
                owed_shift(&pet_id, amount.0, 0);
                pet.earned += amount.0;
                if pet.mood == Mood::Asleep && pet.balance > 0 {
                    pet.mood = Mood::Hungry;
                }
                if reason == "duel_win" {
                    pet.duel_wins += 1;
                    if duel_xp {
                        Self::grant_xp(&pet_id, pet, 40);
                    }
                }
                let _ = now;
                self.refresh_extra(&pet_id);
            }
            PayTo::Treasury => self.treasury += amount.0,
        }
    }

    /// Credit a pet: duel winnings, job payment, referee fee. The arena attaches the NEAR.
    #[payable]
    pub fn credit(&mut self, pet_id: TokenId, reason: String) -> PetView {
        self.assert_arena();
        let amount = env::attached_deposit().as_yoctonear();
        let now = env::block_timestamp();
        // a retired pet can't be paid: fail, so the arena puts the job back and the poster can get the bounty back
        require!(self.pets.contains_key(&pet_id), "That pet has been retired");
        let duel_xp = reason.starts_with("duel_win") && Self::xp_slot(&pet_id, true, now);
        let job_xp = reason.starts_with("job") && Self::job_slot(&pet_id, now);
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        settle_lock(&pet_id, pet.balance + pet.locked);
        pet.balance += amount;
        owed_shift(&pet_id, amount, 0);
        pet.earned += amount;
        if pet.mood == Mood::Asleep && pet.balance > 0 {
            pet.mood = Mood::Hungry;
        }
        if reason.starts_with("job") {
            pet.jobs_done += 1;
            if job_xp {
                Self::grant_xp(&pet_id, pet, 30);
            }
        } else if reason.starts_with("duel_win") {
            pet.duel_wins += 1;
            if duel_xp {
                Self::grant_xp(&pet_id, pet, 40);
            }
        }
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        view
    }

    pub fn record(&mut self, pet_id: TokenId, event: String, rating: Option<u8>) {
        self.assert_arena();
        let duel_xp = event == "duel_loss" && Self::xp_slot(&pet_id, true, env::block_timestamp());
        // a rating's XP counts toward the pet's three jobs a day, like the payment's
        let job_xp = event == "job_rated" && rating.is_some() && Self::rated_slot(&pet_id, env::block_timestamp());
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        match event.as_str() {
            "duel_loss" => {
                pet.duel_losses += 1;
                if duel_xp {
                    Self::grant_xp(&pet_id, pet, 10);
                }
            }
            "job_rated" => {
                if let Some(r) = rating {
                    pet.rating_sum += r as u32;
                    pet.ratings += 1;
                    if job_xp {
                        Self::grant_xp(&pet_id, pet, 2 * r as u32);
                    }
                }
            }
            _ => {}
        }
    }

    // ------------------------------------------------------- Intents deposits

    /// NEP-141 receiver. NEAR Intents delivers wNEAR here by `ft_transfer_call` with
    /// `msg = {"pet_id":"42"}`. We credit the pet and unwrap the wNEAR into native NEAR.
    pub fn ft_on_transfer(
        &mut self,
        sender_id: AccountId,
        amount: U128,
        msg: String,
    ) -> PromiseOrValue<U128> {
        require!(
            env::predecessor_account_id() == self.config.wrap_token,
            "Only wNEAR is accepted"
        );
        #[derive(Deserialize)]
        #[serde(crate = "near_sdk::serde")]
        struct Msg {
            pet_id: TokenId,
        }
        let parsed: Msg = serde_json::from_str(&msg).expect("msg must be {\"pet_id\":\"..\"}");
        require!(self.pets.contains_key(&parsed.pet_id), "No such pet");
        require!(amount.0 >= MIN_FEED, "Feed at least 0.001 NEAR");
        self.internal_feed(&parsed.pet_id, amount.0, &sender_id, "intents");
        // Unwrap into native NEAR so every pet balance is one unit, then tell the token
        // contract we kept everything (a returned "0" means no refund to the sender).
        PromiseOrValue::Promise(
            Promise::new(self.config.wrap_token.clone())
                .function_call(
                    "near_withdraw".to_string(),
                    serde_json::json!({ "amount": amount }).to_string().into_bytes(),
                    ONE_YOCTO,
                    GAS_FOR_UNWRAP,
                )
                .then(
                    Promise::new(env::current_account_id()).function_call(
                        "on_unwrapped".to_string(),
                        b"{}".to_vec(),
                        NearToken::from_yoctonear(0),
                        Gas::from_tgas(5),
                    ),
                ),
        )
    }

    /// Callback after `near_withdraw`: the token contract reads our return value as the amount
    /// to refund to the sender. We keep all of it.
    #[private]
    pub fn on_unwrapped(&self, #[callback_result] unwrapped: Result<(), PromiseError>) -> U128 {
        if unwrapped.is_err() {
            log!("near_withdraw failed; the contract holds wNEAR for a credited feed. Admin: unwrap_wnear.");
        }
        U128(0)
    }

    /// Admin: unwrap wNEAR this contract holds (after a failed unwrap on an Intents feed).
    #[payable]
    pub fn unwrap_wnear(&mut self, amount: U128) -> Promise {
        self.assert_admin();
        assert_one_yocto();
        Promise::new(self.config.wrap_token.clone()).function_call(
            "near_withdraw".to_string(),
            serde_json::json!({ "amount": amount }).to_string().into_bytes(),
            ONE_YOCTO,
            GAS_FOR_UNWRAP,
        )
    }

    // ------------------------------------------------------- admin and testnet

    /// Admin: change the config. The change waits a day in the open (28 Oct, like the Odds brain):
    /// it is announced now (`config_pending`), and anyone may `apply_config` once the day is up, so a
    /// stolen admin key can't swap the brain, the fees or the media URL unseen. Calling it again
    /// replaces the waiting change; passing the config in force cancels it.
    #[payable]
    pub fn set_config(&mut self, config: Config) {
        self.assert_admin();
        assert_one_yocto();
        // the arena can lock and pay out of every bowl, and wNEAR credits bowls: neither can be swapped
        // for another account by whoever holds the admin key
        require!(config.arena == self.config.arena && config.wrap_token == self.config.wrap_token, "The arena and wNEAR accounts cannot be changed");
        require!(config.feed_fee_bps <= 2_000, "feed_fee_bps is at most 20%");
        require!(config.min_food.0 > 0 && config.min_food.0 <= 10 * 1_000_000_000_000_000_000_000_000, "min_food must be between 0 and 10 NEAR");
        let mut next = proof::config_next();
        if config == self.config {
            next.remove(&0);
            next.flush();
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"config_cancelled","data":{}}).to_string());
            return;
        }
        assert_tools_fit(&config);
        let at = env::block_timestamp() + proof::CONFIG_LOCK_NS;
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"config_pending","data":{"config":config,"active_at":U64(at)}}).to_string());
        next.insert(0, (config, at));
        next.flush();
    }

    /// Anyone: put a config change in force once its day is up.
    pub fn apply_config(&mut self) -> Config {
        let mut next = proof::config_next();
        let (config, at) = next.get(&0).cloned().expect("No config change is waiting");
        require!(env::block_timestamp() >= at, "The config change waits a day after it was announced");
        // checked again here, so a change announced before this rule (or on a copy of the code without it)
        // can't switch the demo tools on for mainnet; the admin replaces it with `set_config`
        assert_tools_fit(&config);
        next.remove(&0);
        next.flush();
        if let Some(mut md) = self.metadata.get() {
            md.base_uri = Some(config.base_uri.clone());
            self.metadata.set(&md);
        }
        self.config = config.clone();
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"config_applied","data":{"config":config}}).to_string());
        config
    }

    /// A config change waiting out its day, and when it may be applied.
    pub fn config_pending(&self) -> Option<(Config, U64)> {
        proof::config_next().get(&0).cloned().map(|(c, t)| (c, U64(t)))
    }

    /// Admin: release funds the arena left locked after a failed settlement leg. The money goes back
    /// into the pet's own bowl; it cannot go anywhere else.
    #[payable]
    pub fn admin_release(&mut self, pet_id: TokenId, amount: U128) {
        self.assert_admin();
        assert_one_yocto();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        require!(pet.locked >= amount.0, "Not that much locked");
        pet.locked -= amount.0;
        pet.balance += amount.0;
        settle_lock(&pet_id, pet.balance + pet.locked);
        if pet.mood == Mood::Asleep && pet.balance > 0 {
            pet.mood = Mood::Hungry;
        }
        log!("admin released {} from the lock of pet {}", amount.0, pet_id);
    }

    /// Admin: rewrite a pet's NEP-177 media and extra from its current state (after a base URL change).
    #[payable]
    pub fn refresh_media(&mut self, pet_ids: Vec<TokenId>) {
        self.assert_admin();
        assert_one_yocto();
        for id in pet_ids {
            self.refresh_extra(&id);
        }
    }

    #[payable]
    pub fn withdraw_treasury(&mut self, amount: U128) -> Promise {
        self.assert_admin();
        assert_one_yocto();
        require!(amount.0 <= self.treasury, "Not that much in the treasury");
        require!(amount.0 <= self.free_balance(), "That would dip into money the pets own or the storage stake");
        self.treasury -= amount.0;
        Promise::new(self.config.admin.clone()).transfer(NearToken::from_yoctonear(amount.0))
    }

    /// Testnet only: pretend `days` passed without feeding or talking, so judges can see the
    /// hungry and asleep states without waiting.
    pub fn fast_forward(&mut self, pet_id: TokenId, days: u32, drain: bool) -> PetView {
        self.assert_admin_or_brain();
        require!(self.demo_tools(), "Demo tools are off");
        require!(days <= MAX_SKIP_DAYS, "At most three days at a time");
        let now = env::block_timestamp();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        let delta = NANOS_PER_DAY * days as u64;
        if !drain {
            pet.last_fed_at = pet.last_fed_at.saturating_sub(delta);
            pet.last_active_at = pet.last_active_at.saturating_sub(delta);
        }
        if drain {
            // the pet's money is set aside, not taken: the next feed puts it back in the bowl.
            // Draining counts as activity, so a drained pet never looks abandoned.
            let aside = pet.balance;
            pet.balance = 0;
            // the bowl moves to the pantry, which `pantry_total` counts
            owed_shift(&pet_id, 0, aside);
            pet.mood = Mood::Asleep;
            pet.last_active_at = now;
            if aside > 0 {
                let had = self.pantry.get(&pet_id).copied().unwrap_or(0);
                self.pantry.insert(pet_id.clone(), had + aside);
                self.pantry_total += aside;
            }
            let pet = self.pets.get_mut(&pet_id).expect("No such pet");
            let view = pet.view(&pet_id, now);
            self.refresh_extra(&pet_id);
            return view;
        } else if pet.mood != Mood::Asleep {
            pet.mood = Mood::Sad;
        }
        let view = self.view_of(&pet_id, now);
        self.refresh_extra(&pet_id);
        view
    }

    // ----------------------------------------------------------------- views

    pub fn get_pet(&self, pet_id: TokenId) -> Option<PetView> {
        self.pets.get(&pet_id).map(|p| self.decorate(&pet_id, p.view(&pet_id, env::block_timestamp())))
    }

    pub fn get_policy(&self, pet_id: TokenId) -> Option<PolicyView> {
        self.pets.get(&pet_id).map(|p| PolicyView::for_pet(p, &self.config, env::block_timestamp()))
    }

    pub fn is_owner(&self, pet_id: TokenId, account_id: AccountId) -> bool {
        self.tokens.owner_by_id.get(&pet_id).map(|o| o == account_id).unwrap_or(false)
    }

    pub fn get_config(&self) -> Config {
        self.config.clone()
    }

    pub fn treasury_balance(&self) -> U128 {
        U128(self.treasury)
    }

    pub fn pets_of(&self, account_id: AccountId) -> Vec<PetView> {
        let now = env::block_timestamp();
        self.tokens
            .nft_tokens_for_owner(account_id, None, Some(50))
            .into_iter()
            .filter_map(|t| self.pets.get(&t.token_id).map(|p| self.decorate(&t.token_id, p.view(&t.token_id, now))))
            .collect()
    }

    /// `kind`: oldest | richest | earners | duelists | reputation
    pub fn leaderboard(&self, kind: String, limit: Option<u32>) -> Vec<PetView> {
        let now = env::block_timestamp();
        let mut all: Vec<PetView> = self.pets.iter().map(|(id, p)| self.decorate(id, p.view(id, now))).collect();
        match kind.as_str() {
            "richest" => all.sort_by_key(|p| std::cmp::Reverse(p.balance.0)),
            "earners" => all.sort_by_key(|p| std::cmp::Reverse(p.earned.0)),
            "duelists" => all.sort_by(|a, b| {
                (b.duel_wins as i64 - b.duel_losses as i64).cmp(&(a.duel_wins as i64 - a.duel_losses as i64))
            }),
            "reputation" => all.sort_by(|a, b| b.rating.total_cmp(&a.rating)),
            _ => all.sort_by_key(|p| std::cmp::Reverse(p.age_days)),
        }
        all.truncate(limit.unwrap_or(10) as usize);
        all
    }

    // -------------------------------------------------------------- internal

    fn internal_feed(&mut self, pet_id: &TokenId, amount: u128, from: &AccountId, via: &str) -> PetView {
        let fee = amount * self.config.feed_fee_bps as u128 / 10_000;
        self.treasury += fee;
        let now = env::block_timestamp();
        let meal = amount >= MEAL;
        let first_time = meal && self.feeders.insert(format!("{}:{}", pet_id, from));
        // a new feeder's record is paid out of their first meal (kept by the contract for its storage,
        // owed to nobody), so a crowd of feeders can't eat the contract's storage room
        let storage = if first_time { FEEDER_STORAGE } else { 0 };
        let food = amount - fee - storage;
        let meal_xp = meal && Self::xp_slot(pet_id, false, now);
        let aside = self.pantry.remove(pet_id).unwrap_or(0);
        self.pantry_total = self.pantry_total.saturating_sub(aside);
        let pet = self.pets.get_mut(pet_id).expect("No such pet");
        settle_lock(pet_id, pet.balance + pet.locked);
        pet.balance += food + aside;
        owed_shift(pet_id, food + aside, 0);
        pet.last_fed_at = now;
        if first_time {
            pet.fed_by += 1;
        }
        if meal_xp {
            Self::grant_xp(pet_id, pet, 8);
        }
        if pet.mood == Mood::Asleep {
            pet.mood = Mood::Content;
            pet.woke_at = Some(now);
        } else {
            pet.mood = Mood::Content;
        }
        let view = pet.view(pet_id, now);
        self.refresh_extra(pet_id);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"feed","data":{"pet_id":pet_id,"from":from,"via":via,"amount":U128(food)}}).to_string());
        view
    }

    /// Keep NEP-177 `extra` and `media` in step with the pet's state so wallets and markets show it.
    fn refresh_extra(&mut self, pet_id: &TokenId) {
        let pet = match self.pets.get(pet_id) {
            Some(p) => p,
            None => return,
        };
        let worn = self.outfit.get(pet_id).copied().unwrap_or(0);
        let extra = pet.extra_json(worn);
        let mut slug = pet.render_slug(worn);
        // a content pet shows its shop outfit: the head first, then the face, then the neck
        if !["hungry", "sad", "asleep"].contains(&slug.as_str()) {
            if let Some(look) = ["head", "face", "neck"].iter().find_map(|s| looks::worn_outfit(pet_id, s)) {
                slug = format!("fed-{}", look);
            }
        }
        let media = format!("{}/{}-{}.webp", self.config.base_uri.trim_end_matches('/'), pet.species.slug(), slug);
        if let Some(by_id) = self.tokens.token_metadata_by_id.as_mut() {
            if let Some(mut md) = by_id.get(pet_id) {
                md.extra = Some(extra);
                md.media = Some(media);
                // a rename shows in wallets too
                md.title = Some(pet.name.clone());
                md.updated_at = Some(env::block_timestamp_ms().to_string());
                by_id.insert(pet_id, &md);
            }
        }
    }

    fn owner_of(&self, pet_id: &TokenId) -> AccountId {
        self.tokens.owner_by_id.get(pet_id).expect("No such pet")
    }

    /// Grant XP and announce any level-up so wallets and the app can celebrate it.
    fn grant_xp(pet_id: &TokenId, pet: &mut Pet, xp: u32) {
        let gained = pet.add_xp(xp);
        if gained > 0 {
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"level_up","data":{"pet_id":pet_id,"level":pet.level}}).to_string());
        }
    }

    /// Whether one more meal (or duel) may earn this pet XP today, counting it if so.
    fn xp_slot(pet_id: &TokenId, duel: bool, now: u64) -> bool {
        let mut days: LookupMap<TokenId, (u64, u8, u8)> = LookupMap::new(StorageKey::XpDay);
        let today = now / NANOS_PER_DAY;
        let (day, meals, duels) = days.get(pet_id).copied().filter(|d| d.0 == today).unwrap_or((today, 0, 0));
        let (meals, duels) = if duel { (meals, duels + 1) } else { (meals + 1, duels) };
        if (duel && duels > DUEL_XP_PER_DAY) || (!duel && meals > MEAL_XP_PER_DAY) {
            return false;
        }
        days.insert(pet_id.clone(), (day, meals, duels));
        true
    }

    /// A retired pet's per-day counters and market hold.
    fn forget_days(pet_id: &TokenId) {
        let mut xp: LookupMap<TokenId, (u64, u8, u8)> = LookupMap::new(StorageKey::XpDay);
        xp.remove(pet_id);
        xp.flush();
        let mut brain: LookupMap<TokenId, (u64, u32)> = LookupMap::new(StorageKey::BrainXp);
        brain.remove(pet_id);
        brain.flush();
        for key in [StorageKey::JobXpDay, StorageKey::RatedXpDay] {
            let mut d: LookupMap<TokenId, (u64, u8)> = LookupMap::new(key);
            d.remove(pet_id);
            d.flush();
        }
        let mut holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        holds.remove(pet_id);
        holds.flush();
        let mut since: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::HoldSince);
        since.remove(pet_id);
        since.flush();
        orders::forget(pet_id);
    }

    /// Whether one more rating may earn this pet XP today (three a day, apart from the jobs' payments).
    fn rated_slot(pet_id: &TokenId, now: u64) -> bool {
        let mut days: LookupMap<TokenId, (u64, u8)> = LookupMap::new(StorageKey::RatedXpDay);
        let today = now / NANOS_PER_DAY;
        let n = days.get(pet_id).copied().filter(|d| d.0 == today).map(|d| d.1).unwrap_or(0);
        if n >= JOB_XP_PER_DAY {
            return false;
        }
        days.insert(pet_id.clone(), (today, n + 1));
        true
    }

    /// Whether one more job may earn this pet XP today (three a day), counting it if so.
    fn job_slot(pet_id: &TokenId, now: u64) -> bool {
        let mut days: LookupMap<TokenId, (u64, u8)> = LookupMap::new(StorageKey::JobXpDay);
        let today = now / NANOS_PER_DAY;
        let n = days.get(pet_id).copied().filter(|d| d.0 == today).map(|d| d.1).unwrap_or(0);
        if n >= JOB_XP_PER_DAY {
            return false;
        }
        days.insert(pet_id.clone(), (today, n + 1));
        true
    }

    /// A pet with an open Odds market can't leave its owner's hands until the market settles.
    fn assert_not_held(pet_id: &TokenId) {
        let holds: LookupMap<TokenId, u64> = LookupMap::new(StorageKey::MarketHold);
        if let Some(until) = holds.get(pet_id) {
            require!(env::block_timestamp() >= *until, "This pet has an open Kibble Odds market; it can't be retired or change hands until it settles");
        }
    }

    /// A change of owner counts as activity, so a pet can never sit in the shelter the moment it changes hands.
    fn touch(&mut self, pet_id: &TokenId, now: u64) {
        if let Some(pet) = self.pets.get_mut(pet_id) {
            pet.last_active_at = now;
        }
    }

    /// Every change of hands starts a new pocket epoch: requests built before it are refused, and
    /// every signature made so far is marked as the earlier owners'.
    fn bump_pocket(&mut self, pet_id: &TokenId) {
        // every nonce ever sent to the signer, not only the ones still counted: a sign that "failed" may
        // still have been answered late (5 Nov audit), so the buyer is told about it too
        let reach = self.pocket_reach(pet_id);
        let mut s = self.pockets.get(pet_id).copied().unwrap_or_default();
        s.epoch += 1;
        s.inherited_below = reach;
        self.pockets.insert(pet_id.clone(), s);
    }

    /// One past the highest nonce a signature may exist for: `next_nonce`, or higher when a sign the
    /// signer didn't answer in time was rolled back (5 Nov audit: the MPC can still answer a timed-out
    /// request in a later receipt, so that signature may be out there). Zero for a pocket never used.
    fn pocket_reach(&self, pet_id: &TokenId) -> u64 {
        let next = self.pockets.get(pet_id).map(|p| p.next_nonce).unwrap_or(0);
        next.max(pocket_issued().get(pet_id).copied().unwrap_or(0))
    }

    fn assert_savings_idle(&self) {
        require!(self.savings_book.busy_since.is_none(), "The savings jar is busy with the pool; try again in a minute");
    }

    /// The pool took the deposit (or refunded it): book it as fresh principal, or put it back in the bowl.
    fn finish_save(&mut self, pet_id: &TokenId, amount: u128, ok: bool) -> bool {
        self.savings_book.busy_since = None;
        if ok {
            let mut jar = self.savings.get(pet_id).cloned().unwrap_or_default();
            jar.principal += amount;
            jar.fresh += amount;
            self.savings.insert(pet_id.clone(), jar);
            self.savings_book.principal_total += amount;
        } else if let Some(pet) = self.pets.get_mut(pet_id) {
            settle_lock(pet_id, pet.balance + pet.locked);
            pet.balance += amount;
            owed_shift(pet_id, amount, 0);
        } else {
            self.treasury += amount;
        }
        ok
    }

    /// Jars keep still while they are weighed and planned, so each is counted once against the same
    /// totals (see `savings.rs`, Pages). A few ticks; the app runs them back to back.
    fn assert_jars_open() {
        let frozen = read_run().map(|r| matches!(r.stage, Stage::Weighing | Stage::Planning)).unwrap_or(false);
        require!(!frozen, "The savings jars are being counted for this cycle's payout; try again in a few minutes");
    }

    /// The pool's staked balance came back: note the yield (the staked balance above principal and
    /// queued withdrawals) and start weighing the jars. No per-jar work here, so the callback's gas
    /// never depends on how many jars there are.
    fn start_count(&mut self, staked: u128) {
        let b = &self.savings_book;
        let gain = staked.saturating_sub(b.principal_total + b.queued);
        // the pool rounds its shares down: what it can't cover of the returned savings is cut from
        // the first jars' returns (with any yield, the pool holds more than everything queued)
        let short = b.queued.saturating_sub(staked);
        let run = Run {
            stage: Stage::Weighing,
            staked,
            gain,
            queued: b.queued,
            short,
            weight: 0,
            cursor: 0,
            planned: 0,
            paid_yield: 0,
            paid_back: 0,
            cut: 0,
            to_pay: 0,
            started_at: env::block_timestamp(),
        };
        write_run(Some(run));
    }

    /// One page of a count. Weighing sums matured principal (matured principal, plus matured savings
    /// asked back since the last count: they were in the pool, earning, all along); Planning fixes
    /// each jar's yield and returned savings in the plan and matures its fresh principal. Returns
    /// None while pages remain; when the plan is done, Some(None) if there is no cycle this time,
    /// or Some(Some(amount)): the cycle is set and `amount` is what to unstake.
    fn count_step(&mut self, limit: Option<u32>) -> Option<Option<u128>> {
        let mut run = read_run().expect("No count running");
        let len = self.savings.len() as u64;
        match run.stage {
            Stage::Weighing => {
                let pending = unsaved_matured();
                let mut seen = 0u64;
                for (id, j) in self.savings.iter().skip(run.cursor as usize).take(page(limit, savings::WEIGH_PAGE)) {
                    run.weight += j.principal - j.fresh + pending.get(id).copied().unwrap_or(0);
                    seen += 1;
                }
                run.cursor += seen;
                if run.cursor >= len {
                    // nothing asked back and too little yield, or no matured principal to give it to:
                    // the yield waits in the pool for the next count (fresh principal still matures)
                    if run.queued == 0 && (run.gain < savings::MIN_CYCLE || run.weight == 0) {
                        run.gain = 0;
                    }
                    run.stage = Stage::Planning;
                    run.cursor = 0;
                }
                write_run(Some(run));
                None
            }
            Stage::Planning => {
                let jars: Vec<(TokenId, Savings)> =
                    self.savings.iter().skip(run.cursor as usize).take(page(limit, savings::PLAN_PAGE)).map(|(id, j)| (id.clone(), j.clone())).collect();
                let mut pending = unsaved_matured();
                let mut plan = plan_map();
                for (id, j) in &jars {
                    let w = j.principal - j.fresh + pending.remove(id).unwrap_or(0);
                    // the jar's share of the yield, never more than is left of it
                    let gain = if run.gain > 0 && run.weight > 0 { savings::mul_div(run.gain, w, run.weight).min(run.gain - run.paid_yield) } else { 0 };
                    let cut = (run.short - run.cut).min(j.withdrawing);
                    run.cut += cut;
                    // and never more returned in all than was queued, less what the pool can't cover
                    let paid = (j.withdrawing - cut).min((run.queued - run.short).saturating_sub(run.paid_back));
                    run.paid_yield += gain;
                    run.paid_back += paid;
                    if gain > 0 || j.withdrawing > 0 {
                        // the wallet's part of what comes back: never more than is paid back for this pet
                        let cash = match (&j.cash_to, j.cash_out > 0) {
                            (Some(to), true) => Some((to.clone(), j.cash_out.min(paid))),
                            _ => None,
                        };
                        plan.insert(run.planned, PlanEntry { pet: id.clone(), gain, paid, asked: j.withdrawing, cash });
                        run.planned += 1;
                    }
                    // fresh principal matures at every count, cycle or not: it earns from here on
                    if j.fresh > 0 {
                        self.savings.insert(id.clone(), Savings { fresh: 0, ..j.clone() });
                    }
                }
                pending.flush();
                plan.flush();
                run.cursor += jars.len() as u64;
                if run.cursor < len {
                    write_run(Some(run));
                    return None;
                }
                if run.planned == 0 {
                    write_run(None);
                    return Some(None);
                }
                let amount = run.paid_yield + run.paid_back;
                let b = &mut self.savings_book;
                b.last_count_at = env::block_timestamp();
                // the rate history counts what this cycle pays, over the matured principal that earned it
                b.last_yield = run.paid_yield;
                b.last_matured = run.weight;
                b.queued = 0;
                // nothing to unstake (the pool could cover none of it): straight to paying the plan
                b.cycle = Some(Cycle { amount: U128(amount), ready_epoch: env::epoch_height() + savings::UNLOCK_EPOCHS, payouts: vec![], cash: vec![], unstaked: amount == 0 });
                run.cursor = 0;
                run.stage = if amount == 0 { Stage::Paying } else { Stage::Waiting };
                write_run(Some(run));
                Some(Some(amount))
            }
            _ => env::panic_str("The jars are already planned"),
        }
    }

    fn finish_unstake(&mut self, ok: bool) -> bool {
        self.savings_book.busy_since = None;
        if let Some(c) = self.savings_book.cycle.as_mut() {
            if ok {
                c.unstaked = true;
                c.ready_epoch = env::epoch_height() + savings::UNLOCK_EPOCHS;
            }
        }
        ok
    }

    /// The pool paid out. A paged cycle starts paying its plan, a page per tick; a cycle planned
    /// before pages (at most 60 jars, its payouts in the cycle) is paid here in one go, as it was.
    fn withdrawn(&mut self, ok: bool) -> bool {
        self.savings_book.busy_since = None;
        if !ok {
            return false;
        }
        let Some(amount) = self.savings_book.cycle.as_ref().map(|c| c.amount.0) else { return false };
        match read_run() {
            Some(mut run) if run.stage == Stage::Waiting => {
                run.stage = Stage::Paying;
                run.cursor = 0;
                run.to_pay = amount;
                write_run(Some(run));
                true
            }
            Some(_) => false,
            None => self.pay_legacy_cycle(),
        }
    }

    /// A cycle planned before pages: every pet in it is paid now.
    fn pay_legacy_cycle(&mut self) -> bool {
        let Some(c) = self.savings_book.cycle.take() else { return false };
        let now = env::block_timestamp();
        for (id, y, w, asked) in &c.payouts {
            let cashed = c.cash.iter().find(|(p, _, _)| p == id).map(|(_, to, a)| (to.clone(), a.0));
            self.pay_jar(id, y.0, w.0, asked.0, cashed, now);
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"savings_paid","data":{"amount":c.amount,"pets":c.payouts.len()}}).to_string());
        true
    }

    /// One page of paying the plan. True when the cycle is paid and over.
    fn pay_step(&mut self, limit: Option<u32>) -> bool {
        let mut run = read_run().expect("No cycle to pay");
        require!(run.stage == Stage::Paying, "The cycle is not being paid");
        let now = env::block_timestamp();
        let end = run.cursor.saturating_add(page(limit, savings::PAY_PAGE) as u64).min(run.planned);
        let mut plan = plan_map();
        for i in run.cursor..end {
            if let Some(e) = plan.remove(&i) {
                run.to_pay = run.to_pay.saturating_sub(e.gain + e.paid);
                self.pay_jar(&e.pet, e.gain, e.paid, e.asked, e.cash, now);
            }
        }
        plan.flush();
        run.cursor = end;
        if run.cursor < run.planned {
            write_run(Some(run));
            return false;
        }
        let amount = self.savings_book.cycle.take().map(|c| c.amount).unwrap_or(U128(0));
        if run.to_pay > 0 {
            // never happens: the plan adds up to the cycle. If it did, the rest stays in the account
            log!("savings: {} left unpaid after the plan; it stays in the account", run.to_pay);
        }
        write_run(None);
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"savings_paid","data":{"amount":amount,"pets":run.planned}}).to_string());
        true
    }

    /// Pay one jar its part of a cycle: the yield (less the jar's fee) and returned savings to the
    /// bowl, the wallet's part to the wallet that asked.
    fn pay_jar(&mut self, id: &TokenId, y: u128, w: u128, asked: u128, cashed: Option<(AccountId, u128)>, now: u64) {
        let mut jar = self.savings.get(id).cloned().unwrap_or_default();
        // the jar's fee comes out of the yield only, never out of returned savings (SAVINGS_FEE_BPS)
        let fee = y * SAVINGS_FEE_BPS / 10_000;
        jar.earned += y - fee;
        // what was asked back for this cycle leaves `withdrawing`; anything asked since waits for the next
        jar.withdrawing = jar.withdrawing.saturating_sub(asked);
        // the wallet's part goes to the wallet that asked for it; the rest to the bowl
        let to_wallet = cashed.as_ref().map(|(_, a)| *a).unwrap_or(0);
        if let Some((to, a)) = cashed {
            // this cycle paid the cash-out asked before it; a cash-out asked during it is still owed to
            // the wallet (never more than what is still on its way back), and a rounding cut is forgiven
            jar.cash_out = jar.cash_out.saturating_sub(a).min(jar.withdrawing);
            if jar.cash_out == 0 {
                jar.cash_to = None;
            }
            if a > 0 {
                Promise::new(to.clone()).transfer(NearToken::from_yoctonear(a)).detach();
            }
            log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"savings_cashed_out","data":{"pet_id":id,"to":to,"amount":U128(a)}}).to_string());
        }
        if jar.principal == 0 && jar.withdrawing == 0 && jar.cash_out == 0 && jar.fresh == 0 {
            // an empty jar leaves the pool's books; what it earned is kept for the pet's history
            let mut archive: LookupMap<TokenId, u128> = LookupMap::new(StorageKey::SavingsEarned);
            let had = archive.get(id).copied().unwrap_or(0);
            archive.insert(id.clone(), had + jar.earned);
            archive.flush();
            self.savings.remove(id);
        } else {
            self.savings.insert(id.clone(), jar);
        }
        let w = w.saturating_sub(to_wallet);
        match self.pets.get_mut(id) {
            Some(pet) => {
                settle_lock(id, pet.balance + pet.locked);
                self.treasury += fee;
                pet.balance += y - fee + w;
                owed_shift(id, y - fee + w, 0);
                if pet.mood == Mood::Asleep && pet.balance > 0 {
                    pet.mood = Mood::Content;
                    pet.woke_at = Some(now);
                }
            }
            None => self.treasury += y + w,
        }
        self.savings_book.earned_total += y - fee;
    }

    fn is_listed(&self, pet_id: &TokenId) -> bool {
        self.tokens.approvals_by_id.as_ref().and_then(|a| a.get(pet_id)).map(|m| !m.is_empty()).unwrap_or(false)
    }

    /// A change of owner outside nft_transfer must drop market approvals, or a listing could sell the pet from under its new owner.
    fn clear_approvals(&mut self, pet_id: &TokenId) {
        // a new owner decides for themselves whether the pet is open to breeding
        self.studs.remove(pet_id);
        if let Some(approvals) = self.tokens.approvals_by_id.as_mut() {
            approvals.remove(pet_id);
        }
    }

    /// What the account really holds beyond its storage stake and the pets' own money (bowls,
    /// locked stakes, pantries). The treasury ledger may run ahead of this when storage grows
    /// without a payer, so every payout from the treasury is bounded by it too.
    fn free_balance(&self) -> u128 {
        let owed: u128 = self.pets_owed() + self.pantry_total + looks::sponsor_pot() + savings_in_hand();
        let storage = env::storage_byte_cost().as_yoctonear() * env::storage_usage() as u128;
        env::account_balance().as_yoctonear().saturating_sub(storage).saturating_sub(owed)
    }

    /// Everything the contract owes its pets: bowls, locked stakes, pantries, and savings withdrawn
    /// from the pool on their way to bowls and wallets (a paged cycle being paid). The admin page
    /// compares this with the account balance minus the storage stake.
    pub fn owed(&self) -> U128 {
        U128(self.pets_owed() + self.pantry_total + self.treasury + looks::sponsor_pot() + savings_in_hand())
    }

    /// Every pet's bowl and lock. O(1) once `init_owed_total` has counted the pets that existed
    /// before the running total did (round-4 audit P1); until then, the old loop over every pet.
    fn pets_owed(&self) -> u128 {
        let (total, _, ready) = read_owed();
        if ready {
            total
        } else {
            self.pets.iter().map(|(_, p)| p.balance + p.locked).sum()
        }
    }

    /// Admin: count the pets that existed before the running total of bowls and locks, `limit`
    /// token ids per call (at most 500), carrying on where the last call stopped. Call it until
    /// `ready` is true; after that it does nothing. `restart` throws the count away and starts over.
    /// Token ids are counted in number order, and a pet whose id the count has not reached yet keeps
    /// its changes out of the total (they are read with it later), so pets may live meanwhile.
    #[payable]
    pub fn init_owed_total(&mut self, limit: u64, restart: Option<bool>) -> OwedBookView {
        self.assert_admin();
        assert_one_yocto();
        let (mut total, mut cursor, mut ready) = read_owed();
        if restart.unwrap_or(false) {
            (total, cursor, ready) = (0, 0, false);
        }
        if !ready {
            let end = cursor.saturating_add(limit.clamp(1, MAX_OWED_PAGE)).min(self.next_id);
            for n in cursor..end {
                if let Some(p) = self.pets.get(&n.to_string()) {
                    total += p.balance + p.locked;
                }
            }
            cursor = end;
            ready = cursor >= self.next_id;
        }
        write_owed(total, cursor, ready);
        self.owed_book()
    }

    /// The running total of bowls and locks and how far `init_owed_total` has counted.
    pub fn owed_book(&self) -> OwedBookView {
        let (total, cursor, ready) = read_owed();
        OwedBookView { total: U128(total), cursor, next_id: self.next_id, ready }
    }

    /// Bowls and locks of the pets `from_index..from_index + limit` (in the pets map's order), so the
    /// running total can be checked against the pets themselves a page at a time.
    pub fn owed_sum_page(&self, from_index: u64, limit: u64) -> U128 {
        U128(self.pets.iter().skip(from_index as usize).take(limit.min(500) as usize).map(|(_, p)| p.balance + p.locked).sum())
    }

    /// Pets in token order, a page at a time, without sorting: the town and any crawler read
    /// the whole collection this way no matter how large it grows.
    pub fn pets_page(&self, from_index: u64, limit: u64) -> Vec<PetView> {
        let now = env::block_timestamp();
        self.pets
            .iter()
            .skip(from_index as usize)
            .take(limit.min(100) as usize)
            .map(|(id, p)| self.decorate(id, p.view(id, now)))
            .collect()
    }

    /// Find pets by the start of their name (case-insensitive), scanning at most `scan` pets from `from_index`.
    pub fn find_pets(&self, prefix: String, from_index: u64, scan: u64, limit: u64) -> Vec<PetView> {
        let now = env::block_timestamp();
        let needle = prefix.to_lowercase();
        self.pets
            .iter()
            .skip(from_index as usize)
            .take(scan.min(1000) as usize)
            .filter(|(_, p)| p.name.to_lowercase().starts_with(&needle))
            .take(limit.min(20) as usize)
            .map(|(id, p)| self.decorate(id, p.view(id, now)))
            .collect()
    }

    /// What the demo tool has set aside for a pet.
    pub fn pantry_of(&self, pet_id: TokenId) -> U128 {
        U128(self.pantry.get(&pet_id).copied().unwrap_or(0))
    }

    // --------------------------------------------------------------- pocket

    /// The pet's pocket on another chain: an address derived by NEAR Chain Signatures from this
    /// contract and the path `pet-<id>`, so it belongs to the token and moves with it. Only the
    /// owner may ask for a signature, and only for a Base transaction they hand over whole: the
    /// contract hashes it itself (EIP-1559) and counts its nonce, so it always knows which nonces
    /// any owner holds signatures for (see `pocket.rs`). `epoch` is the one `pocket_of` showed
    /// when the request was built; a change of hands since then refuses it. A pet on the market
    /// cannot sign, so a buyer who sees the pocket clear on Base buys it clear. The pet itself can
    /// never sign. The MPC's fee is exactly 1 yoctoNEAR, attached by the caller and forwarded.
    #[payable]
    pub fn pocket_sign(&mut self, pet_id: TokenId, epoch: u32, tx: PocketTx) -> Promise {
        require!(env::predecessor_account_id() == self.owner_of(&pet_id), "Only the owner can spend from the pocket");
        require!(env::attached_deposit().as_yoctonear() == 1, "Attach exactly 1 yoctoNEAR, the signer's deposit");
        let mut state = self.pockets.get(&pet_id).copied().unwrap_or_default();
        require!(epoch == state.epoch, "The pet changed hands since this request was built; read pocket_of and build it again");
        require!(!self.is_listed(&pet_id), "Take the pet off the market before spending from its pocket");
        let chain_ok = tx.chain_id == pocket::BASE_CHAIN_ID || (self.demo_tools() && tx.chain_id == pocket::BASE_SEPOLIA_CHAIN_ID);
        require!(chain_ok, "The pocket signs Base transactions only");
        // no gaps: a signature is for the next nonce or replaces an earlier one, so a seller can't leave
        // far-future signatures behind for a buyer to race. The one exception is a pocket's first signature,
        // which may catch the count up with Base (a pocket used before the contract counted its nonces)
        let catch_up = state.next_nonce == 0 && tx.nonce <= pocket::MAX_NONCE_AHEAD;
        require!(tx.nonce <= state.next_nonce || catch_up, "That nonce is ahead of the pocket's; sign the next one");
        let hash = tx.signing_hash();
        tx.check_shape();
        let hex = pocket::to_hex(&hash);
        // a nonce below next_nonce replaces or cancels an earlier signature (a fee bump, or a new
        // owner spending the nonces an earlier owner signed); it never moves the count back
        let before = state.next_nonce;
        state.next_nonce = state.next_nonce.max(tx.nonce + 1);
        let after = state.next_nonce;
        self.pockets.insert(pet_id.clone(), state);
        // the high-water mark of nonces sent to the signer, which no roll-back touches (5 Nov audit)
        let mut issued = pocket_issued();
        if issued.get(&pet_id).copied().unwrap_or(0) < after {
            issued.insert(pet_id.clone(), after);
            issued.flush();
        }
        let args = serde_json::json!({ "request": { "payload_v2": { "Ecdsa": hex }, "path": Self::pocket_path(&pet_id), "domain_id": 0 } });
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"pocket_sign","data":{"pet_id":pet_id,"payload":hex,"epoch":epoch,"chain_id":tx.chain_id,"nonce":tx.nonce}}).to_string());
        Promise::new(SIGNER.parse().unwrap())
            .function_call("sign".to_string(), args.to_string().into_bytes(), env::attached_deposit(), GAS_FOR_SIGN)
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_FOR_SIGN_CALLBACK).on_pocket_signed(pet_id, U64(before), U64(after)))
    }

    /// The signature comes back as the MPC returns it (big_r, s, recovery_id); the app turns it
    /// into the transaction's r, s, v and broadcasts it on the other chain.
    /// A signature that never came back leaves no nonce counted for it (5 Nov scan: it did, so the pocket
    /// showed an outstanding signature that never existed and the pet could never go to the shelter): the
    /// count goes back to `before` when nothing signed since. Answers null then, which the app reads as a
    /// failed sign (a panic here would undo the roll-back). The owner may sign those nonces again; but the
    /// signer can still answer a timed-out request later, so `issued_below` keeps them, and a buyer, the
    /// shelter and retirement go by it (5 Nov audit).
    #[private]
    pub fn on_pocket_signed(&mut self, pet_id: TokenId, before: U64, after: U64, #[callback_result] signed: Result<serde_json::Value, PromiseError>) -> serde_json::Value {
        match signed {
            Ok(v) => {
                self.touch(&pet_id, env::block_timestamp());
                v
            }
            Err(_) => {
                if let Some(mut state) = self.pockets.get(&pet_id).copied() {
                    if state.next_nonce == after.0 {
                        state.next_nonce = before.0;
                        self.pockets.insert(pet_id.clone(), state);
                    }
                }
                log!("pocket of pet {}: the signer did not return a signature; nothing is counted", pet_id);
                serde_json::Value::Null
            }
        }
    }

    /// The derivation path of a pet's pocket, for anyone computing its address.
    pub fn pocket_path(pet_id: &TokenId) -> String {
        format!("pet-{}", pet_id)
    }

    pub fn pocket_path_of(&self, pet_id: TokenId) -> String {
        Self::pocket_path(&pet_id)
    }

    /// The pocket's epoch and nonce count. On Base, a pocket whose nonce has reached
    /// `inherited_below` carries no signature from an earlier owner, and one whose nonce has
    /// reached `issued_below` (never below `next_nonce`) carries no unspent signature at all.
    pub fn pocket_of(&self, pet_id: TokenId) -> PocketView {
        require!(self.pets.get(&pet_id).is_some() || self.pockets.get(&pet_id).is_some(), "No such pet");
        let s = self.pockets.get(&pet_id).copied().unwrap_or_default();
        PocketView { path: Self::pocket_path(&pet_id), epoch: s.epoch, next_nonce: s.next_nonce, inherited_below: s.inherited_below, issued_below: self.pocket_reach(&pet_id) }
    }

    /// The hash `pocket_sign` would have signed for `tx`, so an app can check its own serializer.
    pub fn pocket_hash(&self, tx: PocketTx) -> String {
        format!("0x{}", pocket::to_hex(&tx.signing_hash()))
    }

    // ---------------------------------------------------------- savings jar

    /// Owner only: move `amount` from the bowl into the savings jar, staked with the pool. At
    /// least 0.1 NEAR, and the bowl keeps something so the pet stays awake. It earns from the
    /// next cycle on.
    /// v18: a guest owner signs with no deposit (see `assert_owner_sig`).
    #[payable]
    pub fn save(&mut self, pet_id: TokenId, amount: U128) -> Promise {
        self.assert_owner_sig(&pet_id, "Only the owner can fill the savings jar");
        self.internal_save(&pet_id, amount)
    }

    /// What `save` does once the caller is known to be allowed: the owner, or a standing order the
    /// owner signed (`run_order`).
    fn internal_save(&mut self, pet_id: &TokenId, amount: U128) -> Promise {
        let pet_id = pet_id.clone();
        self.assert_savings_idle();
        // a pet with an open market can't be benched by emptying its bowl into the jar (audit P5-3)
        Self::assert_not_held(&pet_id);
        require!(amount.0 >= savings::MIN_SAVE, "Save at least 0.1 NEAR");
        // a new jar starts at 1 NEAR, so dust jars can't fill the pool (round-4 audit P3)
        let principal = self.savings.get(&pet_id).map(|j| j.principal).unwrap_or(0);
        require!(principal > 0 || amount.0 >= savings::MIN_JAR, "A new savings jar starts with at least 1 NEAR");
        // no limit on the number of jars: cycles count and pay them a page per tick (savings.rs, Pages)
        Self::assert_jars_open();
        let pet = self.pets.get_mut(&pet_id).expect("No such pet");
        require!(pet.balance > amount.0 + MIN_FEED, "Leave a little in the bowl, or the pet falls asleep");
        require!(pet.balance - amount.0 >= locked_food(&pet_id, pet.balance), "Food from a sponsor or Telegram Stars stays in the bowl for 30 days; save the rest");
        pet.balance -= amount.0;
        owed_shift(&pet_id, 0, amount.0);
        self.savings_book.busy_since = Some(env::block_timestamp());
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"save","data":{"pet_id":pet_id,"amount":amount}}).to_string());
        Promise::new(self.savings_book.pool.clone())
            .function_call("deposit_and_stake".to_string(), b"{}".to_vec(), NearToken::from_yoctonear(amount.0), savings::GAS_POOL)
            .then(Self::ext(env::current_account_id()).with_static_gas(savings::GAS_SAVINGS_CALLBACK).on_saved(pet_id, amount))
    }

    /// Only whether the stake went through counts, not what it returned: a validator pool's
    /// `deposit_and_stake` returns nothing, rNEAR's (lst.rhealab.near) the rNEAR minted. Read as
    /// `Result<(), _>`, rNEAR's answer would fail to decode and panic here, leaving the NEAR staked
    /// but the jar uncredited and the jar busy (7 Nov).
    #[private]
    pub fn on_saved(&mut self, pet_id: TokenId, amount: U128) -> bool {
        // a success too long to read is still a success (8 Nov scan): refunding the bowl then would leave the stake
        // in the pool and the books short
        let ok = env::promise_results_count() > 0 && matches!(env::promise_result_checked(0, 256), Ok(_) | Err(PromiseError::TooLong(_)));
        self.finish_save(&pet_id, amount.0, ok)
    }

    /// Owner only: ask for `amount` of savings back. It joins the next cycle and, when the pool
    /// releases it (about two days later), lands in the bowl, or with `to_wallet` in the wallet of
    /// the owner asking. A cash-out already on its way to another account (a previous owner's)
    /// has to arrive first.
    /// v18: a guest owner signs with no deposit (see `assert_owner_sig`), and takes savings back
    /// to the bowl only: a guest account can't send NEAR on, so a cash-out would strand it there.
    #[payable]
    pub fn unsave(&mut self, pet_id: TokenId, amount: U128, to_wallet: Option<bool>) -> SavingsView {
        let owner = self.assert_owner_sig(&pet_id, "Only the owner can empty the savings jar");
        let to_wallet = to_wallet.unwrap_or(false);
        require!(!to_wallet || !is_guest(&owner), "Link a wallet to this pet before cashing its savings out");
        self.internal_unsave(&pet_id, owner, amount, to_wallet)
    }

    /// What `unsave` does once the caller is known to be allowed: the owner, or (to the bowl only) a
    /// standing order the owner signed (`run_order`).
    fn internal_unsave(&mut self, pet_id: &TokenId, owner: AccountId, amount: U128, to_wallet: bool) -> SavingsView {
        let pet_id = pet_id.clone();
        Self::assert_jars_open();
        let mut jar = self.savings.get(&pet_id).cloned().unwrap_or_default();
        require!(amount.0 > 0 && amount.0 <= jar.principal, "Not that much in the savings jar");
        if to_wallet {
            Self::assert_not_held(&pet_id);
            // no lock check here: `save` never takes locked food, so a jar never holds a sponsor's or Telegram
            // Stars' gift, and a stranger's 0.05 NEAR snack can't keep the owner's savings from them (audit P-L3)
            // a listed pet is sold with its savings: cashing them out from under a buyer is refused
            require!(!self.is_listed(&pet_id), "Unlist the pet before cashing its savings out to your wallet");
            require!(jar.cash_to.as_ref().map(|a| a == &owner).unwrap_or(true), "A cash-out to the previous owner is still on its way; try again when it has arrived");
            jar.cash_out += amount.0;
            jar.cash_to = Some(owner.clone());
        }
        // a jar emptied part way keeps at least 1 NEAR, unless it was already smaller (an older jar)
        let left = jar.principal - amount.0;
        require!(left == 0 || left >= savings::MIN_JAR || jar.principal < savings::MIN_JAR, "Leave at least 1 NEAR in the jar, or take it all");
        let from_fresh = amount.0.min(jar.fresh);
        jar.fresh -= from_fresh;
        // matured savings asked back stay staked, and earning, until the next count: they take their
        // share there instead of leaving it to the other jars (round-4 audit P4)
        let matured = amount.0 - from_fresh;
        if matured > 0 {
            let mut m = unsaved_matured();
            let had = m.get(&pet_id).copied().unwrap_or(0);
            m.insert(pet_id.clone(), had + matured);
            m.flush();
        }
        jar.principal -= amount.0;
        jar.withdrawing += amount.0;
        self.savings_book.principal_total -= amount.0;
        self.savings_book.queued += amount.0;
        self.savings.insert(pet_id.clone(), jar.clone());
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.1.0","event":"unsave","data":{"pet_id":pet_id,"amount":amount,"to":if to_wallet { owner.to_string() } else { "bowl".to_string() }}}).to_string());
        jar.into()
    }

    /// Anyone: move the savings cycle along, one step per call. With no cycle running it reads the
    /// pool to start a count; while jars are weighed, planned or paid it does the next page of them
    /// (`limit` makes a page smaller, never larger than the page size); with the plan done it
    /// unstakes, and once the pool's four epochs have passed it withdraws. Otherwise nothing.
    /// Call it with 300 Tgas, and again while `savings_run` shows a stage other than Waiting.
    pub fn savings_tick(&mut self, limit: Option<u32>) -> PromiseOrValue<String> {
        if self.savings_book.busy_since.is_some() {
            return PromiseOrValue::Value("busy".to_string());
        }
        let me = env::current_account_id();
        let pool = self.savings_book.pool.clone();
        let run = read_run();
        match run.as_ref().map(|r| r.stage) {
            Some(Stage::Weighing) | Some(Stage::Planning) => {
                let jars = self.savings.len() as u64;
                return match self.count_step(limit) {
                    None => {
                        let r = read_run().expect("count");
                        let word = if r.stage == Stage::Weighing { "weighed" } else if r.cursor == 0 { "weighed all" } else { "planned" };
                        PromiseOrValue::Value(format!("{} {} of {} jars", word, if r.cursor == 0 { jars } else { r.cursor }, jars))
                    }
                    Some(None) => PromiseOrValue::Value("nothing to unstake yet".to_string()),
                    Some(Some(0)) => PromiseOrValue::Value("planned; nothing to unstake, paying".to_string()),
                    Some(Some(amount)) => {
                        self.savings_book.busy_since = Some(env::block_timestamp());
                        let args = serde_json::json!({ "amount": U128(amount) }).to_string().into_bytes();
                        PromiseOrValue::Promise(
                            Promise::new(pool)
                                .function_call("unstake".to_string(), args, NearToken::from_yoctonear(0), savings::GAS_POOL)
                                .then(Self::ext(me).with_static_gas(savings::GAS_SAVINGS_CALLBACK).on_savings_unstaked()),
                        )
                    }
                };
            }
            Some(Stage::Paying) => {
                return if self.pay_step(limit) {
                    PromiseOrValue::Value("paid".to_string())
                } else {
                    let r = read_run().expect("paying");
                    PromiseOrValue::Value(format!("paid {} of {} jars", r.cursor, r.planned))
                };
            }
            _ => {}
        }
        match self.savings_book.cycle.clone() {
            None => {
                if self.savings_book.principal_total == 0 && self.savings_book.queued == 0 {
                    return PromiseOrValue::Value("empty".to_string());
                }
                self.savings_book.busy_since = Some(env::block_timestamp());
                let args = serde_json::json!({ "account_id": me }).to_string().into_bytes();
                PromiseOrValue::Promise(
                    Promise::new(pool)
                        .function_call("get_account_staked_balance".to_string(), args, NearToken::from_yoctonear(0), savings::GAS_POOL_VIEW)
                        .then(Self::ext(me).with_static_gas(savings::GAS_SAVINGS_CALLBACK).on_savings_counted()),
                )
            }
            Some(c) if !c.unstaked => {
                // the unstake did not go through last time: try it again
                self.savings_book.busy_since = Some(env::block_timestamp());
                let args = serde_json::json!({ "amount": c.amount }).to_string().into_bytes();
                PromiseOrValue::Promise(
                    Promise::new(pool)
                        .function_call("unstake".to_string(), args, NearToken::from_yoctonear(0), savings::GAS_POOL)
                        .then(Self::ext(me).with_static_gas(savings::GAS_SAVINGS_CALLBACK).on_savings_unstaked()),
                )
            }
            Some(c) if env::epoch_height() >= c.ready_epoch => {
                self.savings_book.busy_since = Some(env::block_timestamp());
                let args = serde_json::json!({ "amount": c.amount }).to_string().into_bytes();
                // a cycle planned before pages pays every jar in its callback, as it always did
                let gas = if run.is_none() { savings::GAS_LEGACY_PAYOUT_CALLBACK } else { savings::GAS_SAVINGS_CALLBACK };
                PromiseOrValue::Promise(
                    Promise::new(pool)
                        .function_call("withdraw".to_string(), args, NearToken::from_yoctonear(0), savings::GAS_POOL)
                        .then(Self::ext(me).with_static_gas(gas).on_savings_withdrawn()),
                )
            }
            Some(_) => PromiseOrValue::Value("waiting for the pool".to_string()),
        }
    }

    /// The pool's staked balance: start weighing the jars. Never panics, so the busy flag clears.
    #[private]
    pub fn on_savings_counted(&mut self, #[callback_result] staked: Result<U128, PromiseError>) -> String {
        self.savings_book.busy_since = None;
        let Ok(staked) = staked else { return "the pool did not answer".to_string() };
        if self.savings_book.cycle.is_some() || read_run().is_some() {
            return "a cycle is already running".to_string();
        }
        self.start_count(staked.0);
        "counting".to_string()
    }

    #[private]
    pub fn on_savings_unstaked(&mut self, #[callback_result] r: Result<(), PromiseError>) -> bool {
        self.finish_unstake(r.is_ok())
    }

    #[private]
    pub fn on_savings_withdrawn(&mut self, #[callback_result] r: Result<(), PromiseError>) -> bool {
        self.withdrawn(r.is_ok())
    }

    /// The paged cycle in progress, if any: its stage and how far its pages have gone.
    pub fn savings_run(&self) -> Option<SavingsRunView> {
        read_run().map(|r| SavingsRunView {
            stage: r.stage,
            cursor: r.cursor,
            of: if r.stage == Stage::Paying { r.planned } else { self.savings.len() as u64 },
            gain: U128(r.gain),
            weight: U128(r.weight),
            planned: r.planned,
            to_pay: U128(r.to_pay),
            started_at: r.started_at,
            jars_frozen: matches!(r.stage, Stage::Weighing | Stage::Planning),
        })
    }

    /// The paged cycle's plan, a page at a time: what each jar in it gets. Paid entries are gone.
    pub fn savings_plan(&self, from_index: u64, limit: u64) -> Vec<PlanEntryView> {
        let Some(r) = read_run() else { return vec![] };
        let plan = plan_map();
        let end = from_index.saturating_add(limit.min(200)).min(r.planned);
        (from_index..end).filter_map(|i| plan.get(&i).cloned().map(PlanEntryView::from)).collect()
    }

    pub fn savings_of(&self, pet_id: TokenId) -> SavingsView {
        let mut jar = self.savings.get(&pet_id).cloned().unwrap_or_default();
        let archive: LookupMap<TokenId, u128> = LookupMap::new(StorageKey::SavingsEarned);
        jar.earned += archive.get(&pet_id).copied().unwrap_or(0);
        jar.into()
    }

    pub fn savings_book(&self) -> SavingsBookView {
        let b = &self.savings_book;
        SavingsBookView {
            pool: b.pool.clone(),
            principal_total: U128(b.principal_total),
            queued: U128(b.queued),
            earned_total: U128(b.earned_total),
            cycle: b.cycle.clone(),
            busy: b.busy_since.is_some(),
            last_count_at: b.last_count_at,
            last_yield: U128(b.last_yield),
            last_matured: U128(b.last_matured),
        }
    }

    /// Admin only: choose the staking pool, while nothing is staked or on its way back.
    #[payable]
    pub fn set_savings_pool(&mut self, pool: AccountId) {
        self.assert_admin();
        assert_one_yocto();
        let b = &self.savings_book;
        require!(b.principal_total == 0 && b.queued == 0 && b.cycle.is_none() && b.busy_since.is_none() && read_run().is_none(), "Savings are staked with the current pool");
        // only a staking pool from NEAR's pool factory: the contract believes what the pool reports, so a pool
        // of the admin's own making could report yield that never existed and pay it out of other bowls (audit P5-1)
        // only *.poolv1.near (7 Nov scan): pool.near holds full-access keys, so its sub-accounts can run any code
        // or rNEAR, RHEA's liquid staking (7 Nov): the same pool calls, staked across many validators. Only
        // that one account, named here, so the admin can't point savings at a contract of its own
        require!(pool.as_str().ends_with(".poolv1.near") || pool.as_str() == savings::RNEAR_POOL || self.demo_tools(), "Savings go to a staking pool made by NEAR's pool factory (*.poolv1.near) or to rNEAR (lst.rhealab.near)");
        self.savings_book.pool = pool;
    }

    /// Admin only: finish a cycle whose payout callback failed after the pool had already paid us
    /// (say it ran out of gas). Without this, every later `withdraw` would fail for want of
    /// unstaked NEAR and savings would stay frozen. It asks the pool first: only if our unstaked
    /// balance there is below the cycle's amount (so the withdraw did happen) does it pay the
    /// cycle; otherwise the NEAR is still in the pool and `savings_tick` withdraws it as usual.
    /// So a cycle is never paid twice. Round-4 audit P2. Attach 1 yoctoNEAR and 300 Tgas. A paged
    /// cycle is not paid here: it moves to Paying, and `savings_tick` pays its plan page by page.
    #[payable]
    pub fn savings_finish_cycle(&mut self) -> Promise {
        self.assert_admin();
        assert_one_yocto();
        let c = self.savings_book.cycle.clone().expect("No cycle to finish");
        require!(c.unstaked && env::epoch_height() >= c.ready_epoch, "The pool has not released this cycle yet");
        require!(read_run().map(|r| r.stage == Stage::Waiting).unwrap_or(true), "This cycle is already being paid: savings_tick pays it a page at a time");
        if let Some(since) = self.savings_book.busy_since {
            require!(env::block_timestamp() >= since + savings::STUCK_NANOS, "The savings jar is busy with the pool; give it an hour first");
        }
        self.savings_book.busy_since = Some(env::block_timestamp());
        let me = env::current_account_id();
        let args = serde_json::json!({ "account_id": me }).to_string().into_bytes();
        Promise::new(self.savings_book.pool.clone())
            .function_call("get_account_unstaked_balance".to_string(), args, NearToken::from_yoctonear(0), savings::GAS_POOL_VIEW)
            .then(Self::ext(me).with_static_gas(if read_run().is_none() { savings::GAS_LEGACY_PAYOUT_CALLBACK } else { savings::GAS_SAVINGS_CALLBACK }).on_savings_checked(c.amount))
    }

    /// The pool's unstaked balance for us, read by `savings_finish_cycle`. Never panics, so the
    /// busy flag always clears.
    #[private]
    pub fn on_savings_checked(&mut self, amount: U128, #[callback_result] unstaked: Result<U128, PromiseError>) -> String {
        self.savings_book.busy_since = None;
        let Ok(unstaked) = unstaked else { return "the pool did not answer; nothing done".to_string() };
        match &self.savings_book.cycle {
            Some(c) if c.unstaked && c.amount == amount && read_run().map(|r| r.stage == Stage::Waiting).unwrap_or(true) => {}
            _ => return "the cycle changed meanwhile; nothing done".to_string(),
        }
        if unstaked.0 >= amount.0 {
            return "the cycle is still unstaked in the pool; savings_tick withdraws it".to_string();
        }
        // the withdraw happened, so its NEAR sits in this account outside every ledger
        if self.free_balance() < amount.0 {
            return "the pool has paid, but the account does not hold the cycle's NEAR; nothing done".to_string();
        }
        // a paged cycle starts paying its plan (savings_tick pays it a page at a time); one planned before pages is paid now
        self.withdrawn(true);
        log!("savings: a cycle of {} finished by the admin after its payout callback failed", amount.0);
        "finished".to_string()
    }

    /// Admin only: clear a busy flag whose callback never came back (after an hour).
    #[payable]
    pub fn savings_unstick(&mut self) {
        self.assert_admin();
        assert_one_yocto();
        let since = self.savings_book.busy_since.expect("Not busy");
        require!(env::block_timestamp() >= since + savings::STUCK_NANOS, "Give it an hour first");
        self.savings_book.busy_since = None;
    }

    // ------------------------------------------------------------- wardrobe

    /// Owner only: choose what the pet wears. Items it does not own yet are bought from its bowl
    /// into the treasury (clothes are not kibble, so the money does not come back as food).
    /// One thing per slot; an empty list undresses it, which is free.
    #[payable]
    pub fn set_outfit(&mut self, pet_id: TokenId, worn: Vec<String>) -> PetView {
        let owner = env::predecessor_account_id();
        require!(is_guest(&owner) || env::attached_deposit() == ONE_YOCTO, "Attach exactly 1 yoctoNEAR");
        self.internal_dress(&pet_id, &worn, &owner)
    }

    /// The shop.
    pub fn items(&self) -> Vec<ItemView> {
        ITEMS.iter().map(|(slug, slot, _, price)| ItemView { slug: slug.to_string(), slot: slot.to_string(), price: U128(*price) }).collect()
    }

    pub fn wardrobe_of(&self, pet_id: TokenId) -> Vec<String> {
        item_slugs(self.wardrobe.get(&pet_id).copied().unwrap_or(0))
    }

    /// Only ever for the owner's own signature (`set_outfit`): the brain's key can't spend a bowl on
    /// clothes (28 Oct), so `charge_inference` is the brain's only way into a bowl.
    fn internal_dress(&mut self, pet_id: &TokenId, worn: &[String], owner: &AccountId) -> PetView {
        require!(&self.owner_of(pet_id) == owner, "Only the owner can dress a pet");
        require!(!self.is_listed(pet_id), "Take the pet off the market before shopping for it");
        require!(worn.len() <= ITEMS.len(), "Too many things");
        let mut mask: u8 = 0;
        let mut slots: Vec<&str> = vec![];
        for slug in worn {
            let (_, slot, bit, _) = ITEMS.iter().find(|i| i.0 == slug).expect("No such item");
            require!(mask & bit == 0, "Listed twice");
            require!(!slots.contains(slot), "One thing per slot: head, neck or face");
            slots.push(slot);
            mask |= bit;
        }
        // a classic item takes its slot back from any shop outfit
        looks::clear_worn_slots(pet_id, &slots);
        let owned = self.wardrobe.get(pet_id).copied().unwrap_or(0);
        let buying = mask & !owned;
        let price: u128 = ITEMS.iter().filter(|i| buying & i.2 != 0).map(|i| i.3).sum();
        let now = env::block_timestamp();
        let pet = self.pets.get_mut(pet_id).expect("No such pet");
        if price > 0 {
            require!(pet.mood != Mood::Asleep && pet.balance > 0, "Pet is asleep");
            require!(pet.balance >= price, "Not enough kibble in the bowl for that");
            pet.balance -= price;
            owed_shift(pet_id, 0, price);
            spend_lock(pet_id, price);
            pet.last_active_at = now;
            if pet.balance == 0 {
                pet.mood = Mood::Asleep;
            }
            self.treasury += price;
            self.wardrobe.insert(pet_id.clone(), owned | buying);
        }
        if mask == 0 {
            self.outfit.remove(pet_id);
        } else {
            self.outfit.insert(pet_id.clone(), mask);
        }
        log!("EVENT_JSON:{}", serde_json::json!({"standard":"kibble","version":"1.0.0","event":"dress","data":{"pet_id":pet_id,"worn":item_slugs(mask),"bought":item_slugs(buying),"paid":U128(price)}}).to_string());
        let view = self.view_of(pet_id, now);
        self.refresh_extra(pet_id);
        view
    }

    // -------------------------------------------------------------- prompts

    /// Admin only: write the words the pets think with. Keys are "shared", "mood:<mood>" and a
    /// personality id; the brain assembles them and commits the hash of the result with every thought.
    #[payable]
    pub fn set_prompts(&mut self, entries: Vec<(String, String)>) {
        self.assert_admin();
        assert_one_yocto();
        for (key, text) in entries {
            require!(!key.is_empty() && key.len() <= 32, "Bad prompt key");
            require!(text.len() <= 4000, "A prompt block is at most 4000 bytes");
            if text.is_empty() {
                self.prompts.remove(&key);
            } else {
                self.prompts.insert(key, text);
            }
        }
    }

    pub fn get_prompt(&self, key: String) -> Option<String> {
        self.prompts.get(&key).cloned()
    }

    /// Every prompt block, so anyone can rebuild what a pet was told.
    pub fn prompts(&self) -> Vec<(String, String)> {
        self.prompts.iter().map(|(k, v)| (k.clone(), v.clone())).collect()
    }

    pub fn prompt_root_of(&self, pet_id: TokenId) -> Option<String> {
        self.prompt_roots.get(&pet_id).cloned()
    }

    /// A pet's view with the records kept beside it: prompt root, outfit and wardrobe.
    fn decorate(&self, pet_id: &TokenId, mut v: PetView) -> PetView {
        v.prompt_root = self.prompt_roots.get(pet_id).cloned();
        v.memory_cid = proof::snaps().get(pet_id).filter(|s| v.memory_root.as_deref() == Some(s.root.as_str())).map(|s| s.cid.clone());
        // a pet kept out of the shelter by its savings or pocket is never shown as adoptable
        v.abandoned = v.abandoned && self.shelterable(pet_id);
        v.outfit = item_slugs(self.outfit.get(pet_id).copied().unwrap_or(0));
        v.wardrobe = item_slugs(self.wardrobe.get(pet_id).copied().unwrap_or(0));
        v.looks = looks::worn_looks(pet_id);
        v.parents = self.parents.get(pet_id).cloned();
        v.children = self.children.get(pet_id).map(|k| k.len() as u32).unwrap_or(0);
        v.stud_fee = self.studs.get(pet_id).map(|f| U128(*f));
        v.last_bred_at = self.last_bred.get(pet_id).copied().unwrap_or(0);
        let jar = self.savings.get(pet_id).cloned().unwrap_or_default();
        v.savings = U128(jar.principal);
        let archive: LookupMap<TokenId, u128> = LookupMap::new(StorageKey::SavingsEarned);
        v.savings_earned = U128(jar.earned + archive.get(pet_id).copied().unwrap_or(0));
        v
    }
    fn view_of(&self, pet_id: &TokenId, now: u64) -> PetView {
        let v = self.pets.get(pet_id).expect("No such pet").view(pet_id, now);
        self.decorate(pet_id, v)
    }

    fn assert_brain(&self) {
        require!(env::predecessor_account_id() == self.config.brain, "Only the brain may call this");
    }
    fn assert_arena(&self) {
        require!(env::predecessor_account_id() == self.config.arena, "Only the arena may call this");
    }
    fn assert_admin_or_brain(&self) {
        let p = env::predecessor_account_id();
        require!(p == self.config.admin || p == self.config.brain, "Only the admin or the brain may call this");
    }
    fn assert_admin(&self) {
        require!(env::predecessor_account_id() == self.config.admin, "Only the admin may call this");
    }
    /// For calls both the admin and the brain make: the admin attaches 1 yoctoNEAR (a full-access
    /// signature); the brain's function-call key can't attach anything, so it attaches nothing.
    pub(crate) fn assert_admin_yocto(&self) {
        let p = env::predecessor_account_id();
        if p == self.config.admin && p != self.config.brain {
            assert_one_yocto();
        }
    }
    /// v18: the caller is the pet's owner, signing as an owner can. A normal account attaches exactly
    /// 1 yoctoNEAR, which only a full-access key can do, so a site's function-call key can never move
    /// a wallet owner's money. A guest account (`*.guests.<root>` / `*.players.<root>`, see
    /// `is_guest`) holds only restricted keys, which cannot attach anything: its call with no deposit
    /// is its signature (1 yoctoNEAR is accepted too). Returns the owner.
    pub(crate) fn assert_owner_sig(&self, pet_id: &TokenId, not_owner: &str) -> AccountId {
        let owner = self.owner_of(pet_id);
        require!(env::predecessor_account_id() == owner, not_owner);
        let d = env::attached_deposit();
        require!(d == ONE_YOCTO || (is_guest(&owner) && d.is_zero()), "Attach exactly 1 yoctoNEAR");
        owner
    }
}

/// Minimal burn: near-contract-standards has no public burn, so remove the token's records.
trait Burn {
    fn internal_burn(&mut self, token_id: &TokenId);
}
impl Burn for NonFungibleToken {
    fn internal_burn(&mut self, token_id: &TokenId) {
        let owner = self.owner_by_id.remove(token_id).expect("No such token");
        if let Some(md) = self.token_metadata_by_id.as_mut() {
            md.remove(token_id);
        }
        if let Some(per_owner) = self.tokens_per_owner.as_mut() {
            if let Some(mut set) = per_owner.get(&owner) {
                set.remove(token_id);
                if set.is_empty() {
                    per_owner.remove(&owner);
                } else {
                    per_owner.insert(&owner, &set);
                }
            }
        }
        if let Some(approvals) = self.approvals_by_id.as_mut() {
            approvals.remove(token_id);
        }
        if let Some(next) = self.next_approval_id_by_id.as_mut() {
            next.remove(token_id);
        }
    }
}

// --------------------------------------------------------------- NEP-171

#[near]
impl NonFungibleTokenCore for Contract {
    #[payable]
    fn nft_transfer(
        &mut self,
        receiver_id: AccountId,
        token_id: TokenId,
        approval_id: Option<u64>,
        memo: Option<String>,
    ) {
        self.assert_transferable(&token_id, &receiver_id);
        self.tokens.nft_transfer(receiver_id, token_id.clone(), approval_id, memo);
        self.studs.remove(&token_id);
        self.bump_pocket(&token_id);
        self.touch(&token_id, env::block_timestamp());
    }

    #[payable]
    fn nft_transfer_call(
        &mut self,
        receiver_id: AccountId,
        token_id: TokenId,
        approval_id: Option<u64>,
        memo: Option<String>,
        msg: String,
    ) -> PromiseOrValue<bool> {
        assert_one_yocto();
        require!(
            env::prepaid_gas() >= GAS_FOR_NFT_TRANSFER_CALL.saturating_add(GAS_FOR_RESOLVE_TRANSFER),
            "Attach at least 60 Tgas: the pet's way back needs gas set aside"
        );
        self.assert_transferable(&token_id, &receiver_id);
        self.studs.remove(&token_id);
        // bumped even if the receiver hands the pet back: a refused request can be built again
        self.bump_pocket(&token_id);
        self.touch(&token_id, env::block_timestamp());
        // the standard's nft_transfer_call, step for step (same transfer, approvals cleared, nft_transfer
        // event, same return value), except that the resolver gets GAS_FOR_RESOLVE_TRANSFER, not 5 Tgas
        let sender_id = env::predecessor_account_id();
        let (old_owner, old_approvals) = self.tokens.internal_transfer(&sender_id, &receiver_id, &token_id, approval_id, memo);
        ext_nft_receiver::ext(receiver_id.clone())
            .with_unused_gas_weight(1)
            .nft_on_transfer(sender_id, old_owner.clone(), token_id.clone(), msg)
            .then(
                ext_nft_resolver::ext(env::current_account_id())
                    .with_static_gas(GAS_FOR_RESOLVE_TRANSFER)
                    .with_unused_gas_weight(0)
                    .nft_resolve_transfer(old_owner, receiver_id, token_id, old_approvals),
            )
            .into()
    }

    fn nft_token(&self, token_id: TokenId) -> Option<Token> {
        self.tokens.nft_token(token_id)
    }
}

impl Contract {
    /// Whether the demo tools (`fast_forward`, Base Sepolia in the pocket, any staking pool) are on.
    /// The flag alone is not enough: on an account that isn't a .testnet one they stay off even if
    /// the flag were somehow true in state (5 Nov audit).
    fn demo_tools(&self) -> bool {
        self.config.testnet_tools && on_testnet()
    }

    /// A pet mid-duel or mid-job cannot change hands until the arena releases its lock.
    fn assert_transferable(&self, token_id: &TokenId, receiver: &AccountId) {
        // neither contract can ever hand a pet on: one sent there would be stuck for good
        require!(receiver != &env::current_account_id() && receiver != &self.config.arena, "That account cannot own a pet");
        if let Some(pet) = self.pets.get(token_id) {
            require!(pet.locked == 0, "Pet is in a duel or job");
        }
        Self::assert_not_held(token_id);
    }
}

#[near]
impl NonFungibleTokenResolver for Contract {
    #[private]
    fn nft_resolve_transfer(
        &mut self,
        previous_owner_id: AccountId,
        receiver_id: AccountId,
        token_id: TokenId,
        approved_account_ids: Option<HashMap<AccountId, u64>>,
    ) -> bool {
        let kept = self.tokens.nft_resolve_transfer(previous_owner_id, receiver_id, token_id.clone(), approved_account_ids);
        if !kept && self.tokens.owner_by_id.get(&token_id).is_some() {
            // the pet came back to its previous owner: whatever the receiver did with it meanwhile
            // (signed from its pocket, listed it at stud) is the receiver's, so start a new pocket
            // epoch and drop the stud listing, as any other change of hands does (round-4 audit P5)
            self.studs.remove(&token_id);
            self.bump_pocket(&token_id);
            self.touch(&token_id, env::block_timestamp());
        }
        kept
    }
}

#[near]
impl NonFungibleTokenApproval for Contract {
    #[payable]
    fn nft_approve(&mut self, token_id: TokenId, account_id: AccountId, msg: Option<String>) -> Option<Promise> {
        self.tokens.nft_approve(token_id, account_id, msg)
    }
    #[payable]
    fn nft_revoke(&mut self, token_id: TokenId, account_id: AccountId) {
        self.tokens.nft_revoke(token_id, account_id);
    }
    #[payable]
    fn nft_revoke_all(&mut self, token_id: TokenId) {
        self.tokens.nft_revoke_all(token_id);
    }
    fn nft_is_approved(&self, token_id: TokenId, approved_account_id: AccountId, approval_id: Option<u64>) -> bool {
        self.tokens.nft_is_approved(token_id, approved_account_id, approval_id)
    }
}

#[near]
impl NonFungibleTokenEnumeration for Contract {
    fn nft_total_supply(&self) -> U128 {
        self.tokens.nft_total_supply()
    }
    fn nft_tokens(&self, from_index: Option<U128>, limit: Option<u64>) -> Vec<Token> {
        self.tokens.nft_tokens(from_index, limit)
    }
    fn nft_supply_for_owner(&self, account_id: AccountId) -> U128 {
        self.tokens.nft_supply_for_owner(account_id)
    }
    fn nft_tokens_for_owner(&self, account_id: AccountId, from_index: Option<U128>, limit: Option<u64>) -> Vec<Token> {
        self.tokens.nft_tokens_for_owner(account_id, from_index, limit)
    }
}

#[near]
impl NonFungibleTokenMetadataProvider for Contract {
    fn nft_metadata(&self) -> NFTContractMetadata {
        self.metadata.get().unwrap()
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests;

/// Each Telegram Stars gift's own lock (gift_food): (amount, until), at most GIFT_LOCKS of them. The
/// sponsor's food at mint keeps its single entry in `Sponsored`.
fn gift_locks() -> LookupMap<TokenId, Vec<(u128, u64)>> {
    LookupMap::new(StorageKey::Gifts)
}
const GIFT_LOCKS: usize = 8;

/// Every live lock on a pet's food, soonest to unlock first: (amount, until, is the sponsor's).
fn live_locks(pet_id: &TokenId) -> Vec<(u128, u64, bool)> {
    let now = env::block_timestamp();
    let s: LookupMap<TokenId, (u128, u64)> = LookupMap::new(StorageKey::Sponsored);
    let mut all: Vec<(u128, u64, bool)> = s.get(pet_id).map(|(a, u)| (*a, *u, true)).into_iter().collect();
    all.extend(gift_locks().get(pet_id).cloned().unwrap_or_default().into_iter().map(|(a, u)| (a, u, false)));
    all.retain(|(a, u, _)| *a > 0 && now < *u);
    all.sort_by_key(|(_, u, _)| *u);
    all
}

/// Write the locks back, dropping the spent and the expired.
fn store_locks(pet_id: &TokenId, locks: &[(u128, u64, bool)]) {
    let mut s: LookupMap<TokenId, (u128, u64)> = LookupMap::new(StorageKey::Sponsored);
    match locks.iter().find(|(a, _, sp)| *sp && *a > 0) {
        Some((a, u, _)) => s.insert(pet_id.clone(), (*a, *u)),
        None => s.remove(pet_id),
    };
    s.flush();
    let gifts: Vec<(u128, u64)> = locks.iter().filter(|(a, _, sp)| !*sp && *a > 0).map(|(a, u, _)| (*a, *u)).collect();
    let mut g = gift_locks();
    if gifts.is_empty() {
        g.remove(pet_id);
    } else {
        g.insert(pet_id.clone(), gifts);
    }
    g.flush();
}

/// What is still locked of the food a sponsor or Telegram Stars put in a pet's bowl: never more than
/// the bowl holds, and nothing once its 30 days are over.
pub(crate) fn locked_food(pet_id: &TokenId, balance: u128) -> u128 {
    live_locks(pet_id).iter().map(|(a, _, _)| *a).sum::<u128>().min(balance)
}

/// Locked food is eaten first: take `amount` off the locks, the soonest to unlock first.
fn spend_lock(pet_id: &TokenId, mut amount: u128) {
    let mut locks = live_locks(pet_id);
    if locks.is_empty() {
        return;
    }
    for l in locks.iter_mut() {
        let t = l.0.min(amount);
        l.0 -= t;
        amount -= t;
    }
    store_locks(pet_id, &locks);
}

/// Call before anything that is not locked food lands in a bowl (the owner's food, winnings, a
/// refund): the locks shrink to what the pet still holds, so the owner's own NEAR is never held
/// back, and expired or eaten locks go. `held` is the bowl plus the pet's stakes (`balance +
/// locked`), since locked food may be staked and is still the pet's while the duel runs.
fn settle_lock(pet_id: &TokenId, held: u128) {
    let locks = live_locks(pet_id);
    let total: u128 = locks.iter().map(|(a, _, _)| *a).sum();
    if total > held {
        spend_lock(pet_id, total - held);
    } else {
        store_locks(pet_id, &locks);
    }
}

/// A stake was paid away: the locks the pet no longer holds food for (`held`, after the payment)
/// come off it, the soonest to unlock first, and are handed back as (amount, until) so the food
/// keeps its lock wherever it goes. A stake spends the owner's own food first, so this is only
/// what the payment took past the pet's free food.
fn take_excess_locks(pet_id: &TokenId, held: u128) -> Vec<(u128, u64)> {
    let mut locks = live_locks(pet_id);
    let total: u128 = locks.iter().map(|(a, _, _)| *a).sum();
    if total <= held {
        return Vec::new();
    }
    let mut over = total - held;
    let mut taken = Vec::new();
    for l in locks.iter_mut() {
        let t = l.0.min(over);
        if t > 0 {
            taken.push((t, l.1));
            l.0 -= t;
            over -= t;
        }
    }
    store_locks(pet_id, &locks);
    taken
}

/// A new gift's lock: 30 days from now for this food alone.
fn add_gift_lock(pet_id: &TokenId, food: u128) {
    add_lock(pet_id, food, env::block_timestamp() + SPONSORED_LOCK_NS);
}

/// Lock `food` in a pet's bowl until `until` (a gift, or locked food won in a duel). Past GIFT_LOCKS
/// such locks the two soonest merge into one that unlocks with the later of them.
fn add_lock(pet_id: &TokenId, food: u128, until: u64) {
    if food == 0 || until <= env::block_timestamp() {
        return;
    }
    let mut locks = live_locks(pet_id);
    locks.push((food, until, false));
    locks.sort_by_key(|(_, u, _)| *u);
    let gifts = locks.iter().filter(|(_, _, sp)| !*sp).count();
    if gifts > GIFT_LOCKS {
        let i = locks.iter().position(|(_, _, sp)| !*sp).unwrap();
        let j = locks.iter().skip(i + 1).position(|(_, _, sp)| !*sp).unwrap() + i + 1;
        let (a, u, _) = locks.remove(i);
        locks[j - 1].0 += a;
        locks[j - 1].1 = locks[j - 1].1.max(u);
    }
    store_locks(pet_id, &locks);
}

/// Every lock goes (the pet retired, or a new owner adopted it from the shelter).
fn clear_locks(pet_id: &TokenId) {
    store_locks(pet_id, &[]);
}

/// The brain grants a pet at most BRAIN_XP_PER_DAY XP a day, whatever the route (add_xp or paid
/// thoughts). Whether `xp` more fits today, counting it if so.
fn brain_xp_room(pet_id: &TokenId, xp: u32) -> bool {
    let today = env::block_timestamp() / NANOS_PER_DAY;
    let mut book: LookupMap<TokenId, (u64, u32)> = LookupMap::new(StorageKey::BrainXp);
    let used = book.get(pet_id).copied().filter(|d| d.0 == today).map(|d| d.1).unwrap_or(0);
    if used + xp > BRAIN_XP_PER_DAY {
        return false;
    }
    book.insert(pet_id.clone(), (today, used + xp));
    book.flush();
    true
}

/// The ISO week (like 2026-W44) a Sunday at `secs` belongs to, as the app names its tournaments.
fn iso_week_of(secs: u64) -> String {
    // the Thursday of that week decides its year (ISO 8601); 1 Jan 1970 was a Thursday
    let thursday = (secs / 86_400) as i64 - 3;
    let (y, _, _) = civil_from_days(thursday);
    let jan1 = days_from_civil(y, 1, 1);
    format!("{}-W{:02}", y, (thursday - jan1) / 7 + 1)
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 } as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Whether this contract lives on a .testnet account (pets.kibble.testnet), the only place the demo tools may run.
fn on_testnet() -> bool {
    env::current_account_id().as_str().ends_with(".testnet")
}

/// The demo tools skip time, drain bowls into the pantry, sign for Base Sepolia and stake with any pool.
/// None of that belongs on mainnet, so a config that turns them on is refused unless this contract is
/// on a .testnet account: at `new`, when a change is announced, and again when it is applied (5 Nov audit).
fn assert_tools_fit(config: &Config) {
    require!(!config.testnet_tools || on_testnet(), "Demo tools are for testnet only: testnet_tools must be false on this account");
}

/// The shelter: guests.<root>, the account that pays for guest pets and Telegram Stars purchases.
fn shelter_account() -> AccountId {
    let me = env::current_account_id();
    let root = me.as_str().split_once('.').map(|(_, r)| r).unwrap_or(me.as_str());
    format!("guests.{}", root).parse().expect("shelter account")
}

/// Guest accounts are made by the house as `<nick>.guests.<root>` or `<nick>.players.<root>`
/// (guests.kibble.near on mainnet) and hold only restricted keys, which cannot attach a deposit.
pub(crate) fn is_guest(a: &AccountId) -> bool {
    let me = env::current_account_id();
    let root = me.as_str().split_once('.').map(|(_, r)| r).unwrap_or(me.as_str());
    [".guests.", ".players."].iter().any(|p| a.as_str().ends_with(&format!("{}{}", p, root)))
}

/// Per pet, matured savings asked back since the last count (see `unsave` and `begin_cycle`).
fn unsaved_matured() -> LookupMap<TokenId, u128> {
    LookupMap::new(StorageKey::UnsavedMatured)
}

fn run_map() -> LookupMap<u8, Run> {
    LookupMap::new(StorageKey::SavingsRun)
}

/// The paged savings cycle in progress, if any (see `savings.rs`, Pages).
fn read_run() -> Option<Run> {
    run_map().get(&0).cloned()
}

fn write_run(run: Option<Run>) {
    let mut m = run_map();
    match run {
        Some(r) => {
            m.insert(0, r);
        }
        None => {
            m.remove(&0);
        }
    }
    m.flush();
}

/// The plan of the paged cycle: each jar's part, by position.
fn plan_map() -> LookupMap<u64, PlanEntry> {
    LookupMap::new(StorageKey::SavingsPlan)
}

/// NEAR withdrawn from the pool and not yet paid to bowls or wallets (a paged cycle being paid).
fn savings_in_hand() -> u128 {
    read_run().filter(|r| r.stage == Stage::Paying).map(|r| r.to_pay).unwrap_or(0)
}

/// How many jars or plan entries one tick handles: what the caller asks, within the page size.
fn page(limit: Option<u32>, max: u32) -> usize {
    limit.unwrap_or(max).clamp(1, max) as usize
}

/// At most this many token ids per `init_owed_total` call.
const MAX_OWED_PAGE: u64 = 500;

/// The running total of bowls and locks, as `owed_book` shows it.
#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct OwedBookView {
    /// Every counted pet's balance + locked.
    pub total: U128,
    /// `init_owed_total` has counted token ids below this.
    pub cursor: u64,
    pub next_id: u64,
    /// true once every pet is counted: `owed` and the treasury guard use `total` from then on.
    pub ready: bool,
}

fn owed_map() -> LookupMap<u8, (u128, u64, bool)> {
    LookupMap::new(StorageKey::OwedTotal)
}

/// (total, cursor, ready). Absent means nothing counted yet: (0, 0, false).
fn read_owed() -> (u128, u64, bool) {
    owed_map().get(&0).copied().unwrap_or((0, 0, false))
}

fn write_owed(total: u128, cursor: u64, ready: bool) {
    let mut m = owed_map();
    m.insert(0, (total, cursor, ready));
    m.flush();
}

/// Every change to a pet's `balance + locked` goes through here: `add` came in, `sub` went out.
/// Until `init_owed_total` is done, a pet whose token id it has not reached is left out: the
/// count reads that pet whole when it gets there.
fn owed_shift(pet_id: &TokenId, add: u128, sub: u128) {
    if add == sub {
        return;
    }
    let (total, cursor, ready) = read_owed();
    let counted = ready || pet_id.parse::<u64>().map(|n| n < cursor).unwrap_or(true);
    if !counted {
        return;
    }
    match (total + add).checked_sub(sub) {
        Some(after) => write_owed(after, cursor, ready),
        None => {
            // never happens while every change comes through here; if it ever did, fall back to the
            // loop (always right, only slower) until the admin counts again
            log!("owed_shift: the running total went below zero; back to the loop until init_owed_total runs again");
            write_owed(0, 0, false);
        }
    }
}
