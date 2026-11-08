//! Kibble arena: escrow and settlement for riddle duels, jobs and fixed-price pet sales.
//!
//! Pet money never leaves the pets contract: duel stakes are locked and moved there by
//! ledger calls that only this contract may make. Job bounties and sale prices are paid
//! by people, so that NEAR is escrowed here and forwarded on settlement.

use near_sdk::borsh::{BorshDeserialize, BorshSerialize};
use near_sdk::json_types::{U128, U64};
use near_sdk::serde::Deserialize;
use near_sdk::store::{IterableMap, IterableSet, LookupMap};
use near_sdk::{
    env, ext_contract, log, near, require, AccountId, BorshStorageKey, Gas, IntoStorageKey, NearToken,
    PanicOnDefault, Promise, PromiseError, PromiseOrValue,
};

mod draw;
pub mod fight;
mod signed;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod testsig;

use signed::{RiddleReveal, SignedCall, Signer, ESTIMATE_ROUND, MAX_ROUNDS, ROLES, ROLE_JUDGE, ROLE_REFEREE};

pub type PetId = String;
pub type DuelId = u64;
pub type JobId = u64;

const GAS_PETS_CALL: Gas = Gas::from_tgas(20);
const GAS_PETS_VIEW: Gas = Gas::from_tgas(10);
/// Callbacks that only write state. A callback that schedules more promises needs GAS_CALLBACK_CHAIN.
const GAS_CALLBACK: Gas = Gas::from_tgas(10);
const GAS_CALLBACK_CHAIN: Gas = Gas::from_tgas(40);
/// What `draw_duel_riddle` must be given, far above its worst case, so no pick can run out of gas (5 Nov scan:
/// with just enough gas for the picks one likes, the others would revert and anyone could steer the riddle).
pub const DRAW_GAS: Gas = Gas::from_tgas(100);
/// The draw's own receipt (`finish_duel_draw`): a few reads, one pick, one write and an event, far below this.
const FINISH_GAS: Gas = Gas::from_tgas(60);
/// An asked draw whose `finish_duel_draw` never landed (it can't fail but for the room check) may be asked
/// again after this many blocks; until then a second ask is refused.
const DRAW_RETRY_BLOCKS: u64 = 120;
/// Once a riddle is drawn the result is as good as fixed (pets answer at temperature 0), so an owner may end the
/// duel as a draw only after this long without a settle, not the plain day (5 Nov scan).
const DRAWN_WAIT_NS: u64 = 3 * DAY_NS;
const DAY_NS: u64 = 86_400_000_000_000;
/// An open challenge nobody accepts expires after this long.
const CHALLENGE_TTL_NS: u64 = 2 * DAY_NS;
const ONE_YOCTO: NearToken = NearToken::from_yoctonear(1);
const BPS: u128 = 10_000;

#[derive(BorshStorageKey, Clone, Copy)]
#[near]
enum StorageKey {
    Duels,
    Jobs,
    Listings,
    ListingsV2,
    DuelsByPet,
    OpenIds,
    /// When a job was assigned / delivered and a duel accepted, in side maps so the stored
    /// structs keep their layout (no migration). Older records fall back to `created_at`.
    AssignedAt,
    DeliveredAt,
    AcceptedAt,
    // the audit of 26 Oct: more side maps, appended so every existing prefix keeps its byte
    /// Settlement legs that failed on the pets contract, by leg id, so anyone can retry them.
    OwedLegs,
    /// NEAR a failed transfer left behind, by account, withdrawn with `withdraw_owed`.
    OwedTo,
    /// Small counters (see the T_ constants).
    Totals,
    /// Duels and jobs whose money is moving: they can't be pruned until the callback lands.
    DuelsInFlight,
    JobsInFlight,
    /// Open (or still locking) challenges a pet has sent, and has waiting for it.
    OpenByPet,
    OpenAtPet,
    /// Fee in basis points fixed when the duel, job or listing was made.
    DuelFee,
    JobFee,
    ListingFee,
    /// When a duel or job reached its final state; pruning counts 30 days from here.
    DuelEndedAt,
    JobEndedAt,
    /// When a duel went into Locking or Accepting, so a stuck one can be found.
    BusySince,
    // the audit of 26 Oct, round 3: appended too
    /// Open challenges from one pet to one other pet, by "challenger>challenged".
    OpenPair,
    // the audit of 26 Oct, round 4: appended too
    /// When a duel ended (settled, drawn or cancelled), shown as `settled_at` by `get_duel`.
    SettledAt,
    // signed duels (verifiability, 28 Oct): appended too
    /// Per signer role: the version in force and a change waiting out its day.
    SignerSlots,
    /// Every signer ever registered, by version (never deleted: pinned duels read them).
    SignerVersions,
    /// The levels, signers and riddle commitment a signed duel was pinned to at accept.
    DuelPins,
    // drawn duel riddles (29 Oct): appended too
    /// The riddle pools: the version in force and a change waiting out its day (key 0).
    PoolSlot,
    /// Every pool set ever registered, by version (never deleted: pinned duels read them).
    PoolVersions,
    /// A drawn duel's pools, pool, and once drawn its seed, index and time.
    DuelDraws,
    /// The earliest time a duel's riddle may be drawn: its Odds market's close (`hold_duel_draw`).
    DrawHolds,
    /// The Odds contract whose duel markets hold draws (key 0).
    OddsAccount,
    // the duel judge (30 Oct): appended too
    /// The verdict rule a duel was pinned to at accept: 2 = the duel judge (seeded order, correctness
    /// only; both right, the seed decides). Absent: the duel referee picks the winner, as before.
    DuelRules,
    // sudden death (31 Oct): appended too
    /// A sudden-death duel's later round draws, by (duel, round 2 or 3): the same record as `DuelDraws`.
    DuelRounds,
    /// The pets' names read at accept (pet A, pet B), for the result's reason.
    DuelNames,
    // the judge panel, fair pairings, market freeze and auto-accept (31 Oct): appended too
    /// A duel's judge panel: the signer versions of judges 2 and 3 pinned with judge 1 (`DuelPin.referee`).
    DuelPanels,
    /// When the last accepted duels between two pets were accepted (at most PAIR_CAP), by "low|high" id.
    PairRecent,
    /// An owner's auto-accept rules for a pet, by pet id.
    AutoAccept,
    /// Marks a duel pinned at its Odds market's hold (before accept): a failed accept keeps those pins.
    DuelFrozen,
    // hired errands (2 Nov): appended too
    /// A feed_daily job's schedule and progress, by job id.
    FeedJobs,
    /// A feed_daily tip whose credit to the sitter failed after its day's feed landed, by job id.
    OwedTips,
    // personal duels (3 Nov): appended too
    /// The pets' personalities read at accept (pet A, pet B) for a personal duel (rule 4): each round's
    /// answer request names its pet's.
    DuelMinds,
    /// A signer version registered as answering in character (`set_signer_key`): 1 with `personal`, 2 with
    /// `moods` too (written as a bool `true` before 3 Nov's moods release, which reads back as 1).
    PersonalSigners,
    // two-step draws (5 Nov): appended too
    /// A riddle draw asked for and not yet made, by (duel, round 1, 2 or 3): the block it was asked in.
    /// `finish_duel_draw` picks in its own later receipt and clears it.
    DrawAsks,
    // combat duels (rule 6, 5 Nov): appended too
    /// A duel challenged as a combat duel (`create_duel` with `combat`): its pets fight (src/fight.rs).
    CombatDuels,
    /// A combat duel's two fighters, as the pets contract recorded them when the duel was pinned.
    DuelFights,
    /// A fight asked for and not yet fought, by duel: the block it was asked in (`fight_duel`).
    FightAsks,
    /// A fought duel's seed, 64 hex: with `DuelFights` it replays the whole fight (lib/fight.ts).
    FightSeeds,
}

/// Totals keys: NEAR owed to accounts, the next owed-leg id, the first duel the open counters count.
const T_OWED: u8 = 0;
const T_NEXT_LEG: u8 = 1;
const T_COUNTED_FROM: u8 = 2;
/// The first duel the arena-wide and per-pair open counters count, and the arena-wide count.
const T_PAIRS_FROM: u8 = 3;
const T_OPEN_ALL: u8 = 4;
/// Bounties held for jobs (open, assigned, delivered or refunding). Absent until the first job
/// write after the upgrade, which starts it from one scan of the jobs.
const T_ESCROW: u8 = 5;
/// Bytes kept free for the storage that open duels and jobs will still add after their room check
/// (indexes, accept, settlement text, stamps, failed legs), so that growth can never eat escrow.
const T_RESERVED: u8 = 6;
/// The first duel and the first job that hold a reservation (and the first duel the accepted
/// counter counts). Records made before the upgrade never reserved, so they never release.
const T_RESERVE_FROM: u8 = 7;
const T_JOB_RESERVE_FROM: u8 = 8;
/// Accepted duels waiting for a verdict (from T_RESERVE_FROM on).
const T_ACCEPTED: u8 = 9;
/// Sale prices attached to `buy` whose `on_sold` has not landed: owed to the seller or the buyer.
const T_SALES: u8 = 10;
/// The next signer version (signed duels).
const T_NEXT_SIGNER: u8 = 11;
/// The next riddle-pool version (drawn duels).
const T_NEXT_POOL: u8 = 12;
/// Auto-accept deposits held for owners (refundable): owed, so never spent on storage.
const T_AUTO_DEPOSITS: u8 = 13;
/// feed_daily tips that left escrow but whose credit failed (`retry_tip`): owed, so never spent.
const T_OWED_TIPS: u8 = 14;
/// 1 when the admin has opened combat duels (rule 6); until then `create_duel` refuses them (8 Nov scan: they were
/// open to anyone on chain while the app called them off until Q4).
const T_COMBAT_OPEN: u8 = 15;
/// The furthest ahead a betting market may hold a duel's draw: two days.
const MAX_HOLD_NS: u64 = 2 * 86_400 * 1_000_000_000;
/// At most this many duels between the same two pets are accepted in PAIR_WINDOW_NS (no farming).
const PAIR_CAP: usize = 3;
const PAIR_WINDOW_NS: u64 = 7 * DAY_NS;
/// What an auto-accept record holds back while it exists, refunded when it is cleared.
const AUTO_ACCEPT_DEPOSIT: u128 = 10_000_000_000_000_000_000_000; // 0.01 NEAR
/// An Odds market view read back by `hold_duel_draw` is bounded.
const MARKET_VIEW_MAX: usize = 32_768;
/// A change of signer waits this long in the open, so nobody can swap a judge just before a duel.
const SIGNER_LOCK_NS: u64 = DAY_NS;
/// A pet view read back at accept is bounded: a pet's JSON is far smaller.
const PET_VIEW_MAX: usize = 16_384;

/// A job may have at most this many applicants, so its record (paid for by the arena) stays small.
const MAX_APPLICANTS: usize = 20;
/// Open challenges a pet may have out at once, and waiting for it: the arena pays their storage.
const MAX_OPEN_BY_PET: usize = 3;
const MAX_OPEN_AT_PET: usize = 10;
/// Open challenges from one pet at one pet, so a few pets can't fill another's waiting slots alone.
const MAX_OPEN_PAIR: u32 = 2;
/// Open challenges in the whole arena.
const MAX_OPEN_ALL: u128 = 200;
/// Accepted duels waiting for a verdict in the whole arena: each one holds a storage reservation.
const MAX_ACCEPTED: u128 = 200;
/// The most storage one duel adds after `create_duel`'s room check, on the worst path: both pets'
/// index entries made fresh, the open-set entry, a 64-character opponent account, the accept and
/// end stamps, a 64-byte riddle hash, a referee and a 200-byte reason, and all three legs failing
/// into owed legs. Measured at 1,182 bytes by `r4_fixes::duel_reserve_covers_the_worst_path`
/// (741 of them by the settlement, 441 by the three owed legs); rounded up for slack.
const DUEL_RESERVE: u128 = 1_300;
/// The same for a job after `post_job`: the assign, delivery and end stamps, a 128-byte output
/// hash and the in-flight marker (measured at 328 bytes). Applicants are checked by `apply` itself.
const JOB_RESERVE: u128 = 400;
/// An open job nobody was assigned to can be closed by anyone after this long: the bounty goes
/// back to the poster and the arena stops paying for the record.
const OPEN_JOB_TTL_NS: u64 = 14 * DAY_NS;
/// The errand job kind: a sitter pet feeds a target pet once a day, from escrow (`run_feed`).
const FEED_KIND: &str = "feed_daily";
/// The pets contract's smallest feed (0.001 NEAR).
const MIN_FEED: u128 = 1_000_000_000_000_000_000_000;
const MAX_FEED_DAYS: u8 = 30;
/// A day's feed may run this long before 24 hours are up, so a clock that ticks a little early
/// does not slip a day.
const FEED_EARLY_NS: u64 = 5 * 60_000_000_000;
/// pets.feed (internal_feed and the metadata refresh).
const GAS_FEED: Gas = Gas::from_tgas(30);
/// on_feed_done: its own work (the day's bookkeeping and the feed_done event), then pets.credit
/// (GAS_PETS_CALL, 20) and on_tip_credited (GAS_CALLBACK, 10). 60 leaves it 30 Tgas of its own,
/// where the 40 of GAS_CALLBACK_CHAIN left 10 (audit 2 Nov: a callback that runs out of gas
/// leaves the job in flight for good, see `unstick_job`).
const GAS_FEED_DONE: Gas = Gas::from_tgas(60);
/// on_run_checked: its own work, then start_feed's two hops, GAS_FEED + GAS_FEED_DONE = 90.
const GAS_RUN_CHECKED: Gas = Gas::from_tgas(110);
/// What `run_feed` needs attached, by caller. The arithmetic (checked by a unit test):
/// - the brain: run_feed's own work + GAS_FEED (30) + GAS_FEED_DONE (60) = 90 + own ≤ 100;
/// - the sitter's owner: run_feed's own work + the is_owner view (GAS_PETS_CALL, 20)
///   + GAS_RUN_CHECKED (110) = 130 + own ≤ 150.
/// Every hop keeps at least GAS_HOP_OWN for itself after what it attaches.
#[allow(dead_code)]
const GAS_RUN_FEED_BRAIN: Gas = Gas::from_tgas(100);
#[allow(dead_code)]
const GAS_RUN_FEED_OWNER: Gas = Gas::from_tgas(150);
#[allow(dead_code)]
const GAS_HOP_OWN: Gas = Gas::from_tgas(10);
/// Fees for records made before the per-record snapshots (the rates in force until 26 Oct).
const OLD_REFEREE_BPS: u16 = 500;
const OLD_JOB_BPS: u16 = 500;
const OLD_SALE_BPS: u16 = 300;
/// What must be left over after storage and everything owed before the arena takes on more
/// storage (a duel, job, applicant or listing): 0.05 NEAR. Growth stops here, long before the
/// storage could eat escrow and block payouts.
const STORAGE_MARGIN: u128 = 50_000_000_000_000_000_000_000;
/// Ended duels and jobs can be cleared by anyone after this long, giving their storage back
/// (their history stays in the events).
const PRUNE_AFTER_NS: u64 = 30 * 86_400_000_000_000;

fn stamp(key: StorageKey, id: u64) {
    side_set(key, id, env::block_timestamp());
}
fn stamp_of(key: StorageKey, id: u64, fallback: u64) -> u64 {
    side_get(key, &id).unwrap_or(fallback)
}
fn unstamp(id: u64) {
    for key in [StorageKey::AssignedAt, StorageKey::DeliveredAt, StorageKey::JobEndedAt, StorageKey::JobFee, StorageKey::FeedJobs] {
        side_del(key, &id);
    }
}

/// Side maps, read and written straight to storage under the same keys a `LookupMap` uses
/// (prefix, then the borsh key), which keeps the contract small: no map type per key and value.
fn side_key<K: BorshSerialize>(key: StorageKey, k: &K) -> Vec<u8> {
    let mut v = key.into_storage_key();
    k.serialize(&mut v).expect("key");
    v
}
fn side_get<K: BorshSerialize, V: BorshDeserialize>(key: StorageKey, k: &K) -> Option<V> {
    env::storage_read(&side_key(key, k)).map(|b| V::try_from_slice(&b).expect("Bad side value"))
}
fn side_set<K: BorshSerialize, V: BorshSerialize>(key: StorageKey, k: K, v: V) {
    env::storage_write(&side_key(key, &k), &near_sdk::borsh::to_vec(&v).expect("value"));
}
fn side_del<K: BorshSerialize>(key: StorageKey, k: &K) {
    env::storage_remove(&side_key(key, k));
}
/// A signer by version (versions are never deleted).
fn signer_version(v: u32) -> Signer {
    side_get(StorageKey::SignerVersions, &v).expect("No such signer version")
}
fn signer_slot(role: u8) -> SignerSlot {
    side_get(StorageKey::SignerSlots, &role).unwrap_or_default()
}
/// The version in force for `role`: a pending change counts once its day is up.
fn active_version(role: u8) -> Option<u32> {
    let slot = signer_slot(role);
    match slot.pending {
        Some((v, at)) if env::block_timestamp() >= at => Some(v),
        _ => slot.current,
    }
}
fn pool_version(v: u32) -> draw::RiddlePools {
    side_get(StorageKey::PoolVersions, &v).expect("No such pool version")
}
/// The pool set in force: a pending change counts once its day is up.
fn active_pools() -> Option<u32> {
    let slot: SignerSlot = side_get(StorageKey::PoolSlot, &0u8).unwrap_or_default();
    match slot.pending {
        Some((v, at)) if env::block_timestamp() >= at => Some(v),
        _ => slot.current,
    }
}
fn winner_of(p: signed::Pick) -> Winner {
    match p {
        signed::Pick::A => Winner::A,
        signed::Pick::B => Winner::B,
        signed::Pick::Draw => Winner::Draw,
    }
}
/// What every signed call of a duel names: "<arena>:duel:<id>".
fn duel_label(duel_id: DuelId) -> String {
    format!("{}:duel:{}", env::current_account_id(), duel_id)
}
/// A pet's `get_pet` view (promise result `i`), if it came back.
fn pet_from(i: u64) -> Option<near_sdk::serde_json::Value> {
    if env::promise_results_count() <= i {
        return None;
    }
    let bytes = env::promise_result_checked(i, PET_VIEW_MAX).ok()?;
    near_sdk::serde_json::from_slice(&bytes).ok()
}
/// A pet's level from its `get_pet` view (promise result `i`), if it came back.
fn level_from(i: u64) -> Option<u32> {
    pet_from(i)?["level"].as_u64().and_then(|l| u32::try_from(l).ok())
}
/// A pet's name from its `get_pet` view, as a result's reason shows it: at most 32 bytes, no control
/// characters; "pet <id>" when it has none.
fn name_from(i: u64, id: &str) -> String {
    let n: String = pet_from(i).and_then(|v| v["name"].as_str().map(|s| s.chars().filter(|c| !c.is_control()).collect())).unwrap_or_default();
    let n = signed::byte_cut(n.trim(), 32).trim().to_string();
    if n.is_empty() { format!("pet {}", id) } else { n }
}
/// The verdict rules a duel can be pinned to (`DuelRules`; absent is rule 1, the duel referee).
const RULE_COIN: u8 = 2;
const RULE_SUDDEN_DEATH: u8 = 3;
/// Rule 4 (3 Nov, Isaac: same-size pets drew six duels of six): sudden death where each pet answers as
/// its personality (recorded at accept, named in every answer request) and both wrong plays another
/// round too, from an easier pool (`draw::path_pool`). Pinned when both pets' answer signers were
/// registered `personal`.
const RULE_PERSONAL: u8 = 4;
/// Rule 5 (3 Nov, Isaac: two pets of one size and one personality still answered alike): rule 4, and each
/// round's seed gives each pet a mood, never the same for both (`signed::moods_of`), named in its answer
/// request. Pinned when both pets' answer signers were registered with `moods`.
const RULE_MOODS: u8 = 5;
/// Rule 6 (5 Nov, Isaac: combat duels): no riddle and no signers. The pets fight (src/fight.rs) with
/// what the pets contract recorded for them when the duel was pinned, on a seed drawn on chain after
/// betting closes (`fight_duel`), and the fight's result settles the duel in the same receipt.
const RULE_COMBAT: u8 = 6;
/// Rule 7 (7 Nov, Isaac: 12 of 16 duels drew): rule 5, and three tied rounds go to an estimate round: each
/// pet answers its own number question from the fourth pool, and the smaller proportional error wins
/// (`signed::closer_of`). Pinned where rule 5 would be, when the pools pinned have the estimate pool.
const RULE_ESTIMATE: u8 = 7;
/// What `fight_duel` must be given: the fight, its event and the settlement's payouts.
pub const FIGHT_GAS: Gas = Gas::from_tgas(200);
/// The fight's own receipt (`finish_fight`): the fight itself is a few thousand integer steps; the payouts
/// it schedules take the rest.
const FIGHT_FINISH_GAS: Gas = Gas::from_tgas(150);
/// What a combat duel's challenge asks for (`create_duel`'s `combat`): the rule set (fight::OPEN, FLAT or
/// HANDICAP) and the challenger's stance.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct CombatTerms {
    pub rules: u8,
    pub stance: Option<String>,
}
/// A combat duel as challenged: its rule set and both owners' stances (pet B's from the accept).
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CombatSet {
    pub rules: u8,
    pub stance_a: String,
    pub stance_b: String,
}
/// A stance as the fight reads it: aggressive or defensive, anything else balanced.
fn stance_of(s: Option<&str>) -> String {
    match s {
        Some("aggressive") => "aggressive".into(),
        Some("defensive") => "defensive".into(),
        _ => "balanced".into(),
    }
}
fn combat_of(duel_id: DuelId) -> Option<CombatSet> {
    side_get(StorageKey::CombatDuels, &duel_id)
}
fn is_combat(duel_id: DuelId) -> bool {
    combat_of(duel_id).is_some()
}
/// A combat duel's fighters as they fight: as pinned, with the owners' stances.
fn fighters_of(duel_id: DuelId) -> Option<(fight::Fighter, fight::Fighter)> {
    let set = combat_of(duel_id)?;
    let (mut a, mut b): (fight::Fighter, fight::Fighter) = side_get(StorageKey::DuelFights, &duel_id)?;
    a.stance = set.stance_a;
    b.stance = set.stance_b;
    Some((a, b))
}
/// A pet as it fights, from its `get_pet` view (promise result `i`), if it came back with a level.
fn fighter_from(i: u64) -> Option<fight::Fighter> {
    let v = pet_from(i)?;
    let word = |k: &str, or: &str| -> String {
        let w = v[k].as_str().unwrap_or(or);
        if !w.is_empty() && w.len() <= 16 && w.bytes().all(|c| c.is_ascii_lowercase()) { w.to_string() } else { or.to_string() }
    };
    Some(fight::Fighter {
        level: u32::try_from(v["level"].as_u64()?).ok()?,
        species: word("species", "blob"),
        mind: word("personality_id", "none"),
        rare: word("rare_trait", "none"),
        mood: word("mood", "content"),
        stance: "balanced".into(),
    })
}
/// The terms a combat duel is fought on, as its Odds market seals them at the bell: sha256 of
/// "<arena>:duel:<id>:fight|r<rules>" and both fighters' level, species, personality, trait, mood and
/// stance, "|"-joined (lib/fight.ts fightTerms), 64 hex. It stands in for the riddle hash, so a market
/// settles only on the fighters and rules it was traded on.
fn fight_terms(duel_id: DuelId, rules: u8, f: &(fight::Fighter, fight::Fighter)) -> String {
    let one = |x: &fight::Fighter| format!("{}|{}|{}|{}|{}|{}", x.level, x.species, x.mind, x.rare, x.mood, x.stance);
    signed::hex(&env::sha256(format!("{}:fight|r{}|{}|{}", duel_label(duel_id), rules, one(&f.0), one(&f.1)).as_bytes()))
}
/// Whether a duel's rule plays more than one round (sudden death, rule 3, 4 or 5).
fn plays_rounds(rule: Option<u8>) -> bool {
    matches!(rule, Some(RULE_SUDDEN_DEATH) | Some(RULE_PERSONAL) | Some(RULE_MOODS) | Some(RULE_ESTIMATE))
}
/// Whether a duel's pets answer as their personalities and both wrong plays on (rule 4, 5 and 7).
fn is_personal(rule: Option<u8>) -> bool {
    matches!(rule, Some(RULE_PERSONAL) | Some(RULE_MOODS) | Some(RULE_ESTIMATE))
}
/// Whether each round's seed gives the pets moods (rule 5 and 7).
fn is_moody(rule: Option<u8>) -> bool {
    matches!(rule, Some(RULE_MOODS) | Some(RULE_ESTIMATE))
}
/// How a signer version answers: 0 plainly, 1 in character, 2 in character with moods.
fn signer_mind(v: u32) -> u8 {
    side_get::<u32, u8>(StorageKey::PersonalSigners, &v).unwrap_or(0)
}
/// A pet's personality from its `get_pet` view (promise result `i`), as a personal duel records it.
fn mind_from(i: u64) -> String {
    signed::mind_of(pet_from(i).as_ref().and_then(|v| v["personality_id"].as_str()))
}
/// `riddle` with `proof` must be the leaf drawn for `round` in that round's pinned pool.
fn check_drawn(d: &DuelDraw, round: u8, riddle: &RiddleReveal, proof: &[String]) {
    let index = d.index.unwrap_or_else(|| env::panic_str("Draw the duel's riddle first (draw_duel_riddle)"));
    let pools = pool_version(d.pools);
    let (root, size) = (&pools.roots[d.pool as usize], pools.sizes[d.pool as usize]);
    if !draw::verify(draw::leaf(riddle), index, size, proof, root) {
        env::panic_str(&if round > 1 { format!("Round {}: that is not riddle {} of the pool drawn for it", round, index) } else { format!("That is not riddle {} of the pool drawn for this duel", index) });
    }
}
/// The block a draw of `round` was asked in, if it is still waiting for `finish_duel_draw`.
fn draw_asked(duel_id: DuelId, round: u8) -> Option<u64> {
    side_get(StorageKey::DrawAsks, &(duel_id, round))
}
/// Is a draw of any of the duel's rounds asked for and (as far as anyone can tell) still on its way?
/// One older than DRAW_RETRY_BLOCKS never landed and holds nothing up.
fn draw_under_way(duel_id: DuelId) -> bool {
    (1..=ESTIMATE_ROUND).any(|r| draw_asked(duel_id, r).is_some_and(|at| env::block_height() < at + DRAW_RETRY_BLOCKS))
}
/// A drawn round's 32-byte seed.
fn seed_of(d: &DuelDraw) -> Vec<u8> {
    let h = d.seed.as_deref().unwrap_or_else(|| env::panic_str("Draw the duel's riddle first (draw_duel_riddle)"));
    (0..32).map(|i| u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap_or(0)).collect()
}
/// Drop a duel's pins (an accept that failed, unless they were frozen at its market's hold).
fn unpin(duel_id: DuelId) {
    for key in [StorageKey::DuelPins, StorageKey::DuelDraws, StorageKey::DuelRules, StorageKey::DuelNames, StorageKey::DuelPanels, StorageKey::DuelFrozen, StorageKey::DuelMinds, StorageKey::DuelFights] {
        side_del(key, &duel_id);
    }
}
/// Is `who` the owner per a raw `is_owner` result `i` ("true")?
fn true_at(i: u64) -> bool {
    env::promise_results_count() > i && env::promise_result_checked(i, 8).is_ok_and(|b| b == b"true")
}
/// A duel's draw for `round`: round 1 in `DuelDraws`, later rounds in `DuelRounds`.
fn round_draw(duel_id: DuelId, round: u8) -> Option<DuelDraw> {
    if round <= 1 {
        side_get(StorageKey::DuelDraws, &duel_id)
    } else {
        side_get(StorageKey::DuelRounds, &(duel_id, round))
    }
}
fn serde_json_event(event: &str, data: near_sdk::serde_json::Value) -> String {
    format!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":event,"data":data}))
}
fn total(t: u8) -> u128 {
    side_get(StorageKey::Totals, &t).unwrap_or(0)
}
fn set_total(t: u8, v: u128) {
    side_set(StorageKey::Totals, t, v);
}
fn in_flight(key: StorageKey, id: u64) -> bool {
    env::storage_has_key(&side_key(key, &id))
}
/// When a job's in-flight marker was set, for markers that carry a time (`stamp`, the feed paths);
/// None for the bool markers the other paths set.
fn in_flight_since(id: u64) -> Option<u64> {
    env::storage_read(&side_key(StorageKey::JobsInFlight, &id)).filter(|b| b.len() == 8).map(|b| u64::from_le_bytes(b.try_into().expect("8 bytes")))
}
/// A per-pet (or per-pair, see `pair`) open-challenge counter moved by one; a zero is deleted, not kept.
fn bump(key: StorageKey, k: &PetId, up: bool) {
    let n: u32 = side_get(key, k).unwrap_or(0);
    let n = if up { n + 1 } else { n.saturating_sub(1) };
    if n == 0 {
        side_del(key, k);
    } else {
        side_set(key, k, n);
    }
}
fn open_count(key: StorageKey, k: &PetId) -> u32 {
    side_get(key, k).unwrap_or(0)
}
/// The per-pair counters' key: challenger and challenged pet ids (digits only) joined.
fn pair(a: &PetId, b: &PetId) -> PetId {
    format!("{}>{}", a, b)
}
/// Two pets whichever challenged: "low|high" (by id as text).
fn either_pair(a: &PetId, b: &PetId) -> PetId {
    if a <= b { format!("{}|{}", a, b) } else { format!("{}|{}", b, a) }
}
/// Duels accepted between `a` and `b` in the last PAIR_WINDOW_NS.
fn pair_recent(a: &PetId, b: &PetId) -> Vec<u64> {
    let now = env::block_timestamp();
    side_get::<PetId, Vec<u64>>(StorageKey::PairRecent, &either_pair(a, b)).unwrap_or_default().into_iter().filter(|t| now.saturating_sub(*t) < PAIR_WINDOW_NS).collect()
}
fn pair_full(a: &PetId, b: &PetId) -> bool {
    pair_recent(a, b).len() >= PAIR_CAP
}
/// deliver, accept, reject and claim are for jobs that deliver work, not for errands.
fn not_feed(job: &Job) {
    require!(job.kind != FEED_KIND, "A feed_daily job runs day by day with run_feed: it is not delivered, accepted, rejected or claimed");
}
/// When an errand's next day may run (None: the first day, any time after assign).
fn next_feed_at(f: &FeedJob) -> Option<u64> {
    (f.last_at != 0).then(|| (f.last_at + DAY_NS).saturating_sub(FEED_EARLY_NS))
}
fn feed_view(job_id: JobId) -> Option<FeedJobView> {
    let f: FeedJob = side_get(StorageKey::FeedJobs, &job_id)?;
    Some(FeedJobView {
        target_pet: f.target_pet.clone(),
        per_feed: U128(f.per_feed),
        tip: U128(f.tip),
        days: f.days,
        fed: f.fed,
        last_at: (f.last_at != 0).then_some(U64(f.last_at)),
        next_at: if f.fed < f.days { next_feed_at(&f).map(U64) } else { None },
        owed_tip: side_get::<u64, OwedTip>(StorageKey::OwedTips, &job_id).map(|t| U128(t.pay)),
    })
}
/// A job's fee (the rate it was posted under; jobs from before the snapshot were posted at 5%) and pay.
fn job_split(job_id: JobId, bounty: u128) -> (u128, u128) {
    let bps = side_get::<u64, u16>(StorageKey::JobFee, &job_id).unwrap_or(OLD_JOB_BPS);
    let fee = bounty * bps as u128 / BPS;
    (fee, bounty - fee)
}
/// Everything a duel keeps beside its record, dropped with it.
fn clear_duel_sides(duel_id: DuelId) {
    for key in [StorageKey::AcceptedAt, StorageKey::DuelEndedAt, StorageKey::BusySince, StorageKey::DuelFee, StorageKey::SettledAt, StorageKey::DuelPins, StorageKey::DuelDraws, StorageKey::DrawHolds, StorageKey::DuelRules, StorageKey::DuelNames, StorageKey::DuelPanels, StorageKey::DuelFrozen, StorageKey::DuelMinds, StorageKey::CombatDuels, StorageKey::DuelFights, StorageKey::FightAsks, StorageKey::FightSeeds] {
        side_del(key, &duel_id);
    }
    for round in 2..=ESTIMATE_ROUND {
        side_del(StorageKey::DuelRounds, &(duel_id, round));
    }
    for round in 1..=ESTIMATE_ROUND {
        side_del(StorageKey::DrawAsks, &(duel_id, round));
    }
}
/// Does this duel (job) hold a storage reservation? Only those made after the upgrade do.
fn reserves(from: u8, id: u64) -> bool {
    let f = total(from);
    f != 0 && id as u128 >= f
}
/// The reservation of a duel or job that can grow no more (ended, or dropped) is given back, once.
fn release(from: u8, id: u64, bytes: u128) {
    if reserves(from, id) {
        set_total(T_RESERVED, total(T_RESERVED).saturating_sub(bytes));
    }
}
/// The accepted-duel counter moved by one, for duels it counts.
fn count_accepted(duel_id: DuelId, up: bool) {
    if reserves(T_RESERVE_FROM, duel_id) {
        let n = total(T_ACCEPTED);
        set_total(T_ACCEPTED, if up { n + 1 } else { n.saturating_sub(1) });
    }
}

/// A challenge stopped being open (locked failed, accepted, cancelled, expired, declined): both
/// counters go down, once. Duels from before the counters existed were never counted.
fn uncount(duel_id: DuelId, pet_a: &PetId, pet_b: &PetId) {
    let from = total(T_COUNTED_FROM);
    if from != 0 && duel_id as u128 >= from {
        bump(StorageKey::OpenByPet, pet_a, false);
        bump(StorageKey::OpenAtPet, pet_b, false);
    }
    let from = total(T_PAIRS_FROM);
    if from != 0 && duel_id as u128 >= from {
        bump(StorageKey::OpenPair, &pair(pet_a, pet_b), false);
        set_total(T_OPEN_ALL, total(T_OPEN_ALL).saturating_sub(1));
    }
}

/// State layout before listings became iterable (v1, no listings were ever made).
#[near(serializers = [borsh])]
pub struct ContractV1 {
    config: Config,
    duels: IterableMap<DuelId, Duel>,
    jobs: IterableMap<JobId, Job>,
    listings: LookupMap<PetId, Listing>,
    next_duel: DuelId,
    next_job: JobId,
    fees: u128,
}

/// State layout before the duel indexes (v2).
#[near(serializers = [borsh])]
pub struct ContractV2 {
    config: Config,
    duels: IterableMap<DuelId, Duel>,
    jobs: IterableMap<JobId, Job>,
    listings: IterableMap<PetId, Listing>,
    next_duel: DuelId,
    next_job: JobId,
    fees: u128,
}

// ----------------------------------------------------------------- pets contract

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PayTo {
    Pet { pet_id: PetId, reason: String },
    Treasury,
}

#[ext_contract(ext_pets)]
pub trait Pets {
    fn lock_stake_for(&mut self, pet_id: PetId, amount: U128, owner: AccountId) -> bool;
    fn unlock(&mut self, pet_id: PetId, amount: U128);
    fn pay_from_locked(&mut self, from_pet: PetId, amount: U128, to: PayTo);
    fn credit(&mut self, pet_id: PetId, reason: String);
    fn feed(&mut self, pet_id: PetId);
    fn record(&mut self, pet_id: PetId, event: String, rating: Option<u8>);
    fn is_owner(&self, pet_id: PetId, account_id: AccountId) -> bool;
    fn nft_transfer(
        &mut self,
        receiver_id: AccountId,
        token_id: PetId,
        approval_id: Option<u64>,
        memo: Option<String>,
    );
}

// ----------------------------------------------------------------------- types

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Config {
    pub admin: AccountId,
    pub pets: AccountId,
    pub brain: AccountId,
    /// Share of a duel pot that goes to the referee (pet or treasury).
    pub referee_fee_bps: u16,
    /// Share of a job bounty kept by the arena.
    pub job_fee_bps: u16,
    /// Share of a sale price kept by the arena.
    pub sale_fee_bps: u16,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DuelStatus {
    Open,
    Accepted,
    Settled,
    Cancelled,
    /// The challenger's stake is being locked on the pets contract; nothing else may happen yet.
    Locking,
    /// An opponent's stake is being locked; a second accept or a cancel must wait for the callback.
    Accepting,
}

/// Pet ids are the pets contract's token ids: small decimal integers. Anything else is refused
/// before it can take up storage the arena pays for.
fn assert_pet_id(id: &str) {
    require!(!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()), "Bad pet id");
}
fn assert_short(s: &str, max: usize, what: &str) {
    require!(s.len() <= max, format!("{} is too long", what));
}
/// The smallest stake or bounty: 0.01 NEAR, more than the storage a duel or job takes, so
/// spamming them costs the spammer more than it costs the arena.
const MIN_AMOUNT: u128 = 10_000_000_000_000_000_000_000;
/// Kept from every job posted, for its storage: about 1 KB a job, 0.01 NEAR covers it (audit 27 Oct).
/// The unit tests were written around bounties alone, so they run with no fee.
#[cfg(not(test))]
const JOB_POST_FEE: u128 = 10_000_000_000_000_000_000_000;
#[cfg(test)]
const JOB_POST_FEE: u128 = 0;

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Winner {
    A,
    B,
    Draw,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Duel {
    pub id: DuelId,
    pub pet_a: PetId,
    pub pet_b: PetId,
    pub owner_a: AccountId,
    pub owner_b: Option<AccountId>,
    pub stake: U128,
    pub status: DuelStatus,
    pub created_at: u64,
    pub riddle_hash: Option<String>,
    pub referee: Option<PetId>,
    pub winner: Option<Winner>,
    pub reason: Option<String>,
}

/// A duel as `get_duel` shows it: the stored record plus when it ended (duels ended after the
/// round-4 upgrade; null before that and while it is still live).
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct DuelView {
    #[serde(flatten)]
    pub duel: Duel,
    pub settled_at: Option<U64>,
}
impl std::ops::Deref for DuelView {
    type Target = Duel;
    fn deref(&self) -> &Duel {
        &self.duel
    }
}

/// What a signed duel was pinned to when it was accepted: both pets' levels (each picks its brain
/// size's pet-answer signer), the signer versions in force then, and the riddle commitment once made.
#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct DuelPin {
    pub level_a: u32,
    pub level_b: u32,
    pub signer_a: u32,
    pub signer_b: u32,
    pub referee: u32,
    pub riddle_hash: Option<String>,
}

/// A drawn duel: the pool set version pinned at accept, the pool its levels give (0 easy, 1 medium,
/// 2 hard), and once drawn the block's seed (64 hex), the riddle's index in the pool and when.
#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct DuelDraw {
    pub pools: u32,
    pub pool: u8,
    pub seed: Option<String>,
    pub index: Option<u32>,
    pub drawn_at: Option<u64>,
}

/// A duel's draw as the views show it.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct DuelDrawView {
    pub duel_id: U64,
    /// the pool set version pinned at accept
    pub pools_version: u32,
    /// 0 easy, 1 medium, 2 hard
    pub pool: u8,
    pub root: String,
    pub size: u32,
    pub seed: Option<String>,
    pub index: Option<u32>,
    pub drawn_at: Option<U64>,
    /// the earliest time it may be drawn: its Odds market's close, if one was registered
    pub not_before: Option<U64>,
    /// the round this riddle is for (1, or 2 and 3 in a sudden-death duel, and 4 a rule-7 duel's estimate question). A personal or moods duel's (rule 4, 5)
    /// later round has a seed and no index: its pool follows the rounds before it (`draw::path_pool`),
    /// so `pool`, `root` and `size` are then the duel's first pool's, not the round's
    pub round: u8,
}

/// The second judge's verdict on a round, and the third's when the two disagree (a duel with a judge
/// panel pinned); each on exactly the request judge 1 was given, with its own model and prompt.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct JudgePanel {
    pub verdict_2: SignedCall,
    pub verdict_3: Option<SignedCall>,
}

/// An owner's rules for accepting challenges to a pet without signing each one (`set_auto_accept`).
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct AutoAcceptRules {
    /// the largest stake accepted
    pub max_stake: U128,
    /// the largest level gap between the two pets accepted
    pub max_level_gap: u32,
    pub enabled: bool,
}

/// The rules as stored: who set them (the owner then; it must still own the pet) and the deposit held.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct AutoAccept {
    pub owner: AccountId,
    pub max_stake: U128,
    pub max_level_gap: u32,
    pub enabled: bool,
    pub deposit: U128,
}

/// A later round of a sudden-death duel at settlement: the round's drawn riddle with its Merkle proof,
/// both pets' signed answers to it and the judge's signed verdict, all naming "<label>:round:<r>".
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct DuelRound {
    pub riddle: RiddleReveal,
    pub riddle_proof: Vec<String>,
    pub answer_a: SignedCall,
    pub answer_b: SignedCall,
    pub verdict: SignedCall,
    /// with a judge panel pinned: judges 2 (and 3) on this round
    pub panel: Option<JudgePanel>,
}

/// A rule-7 duel's estimate round at settlement (signed::ESTIMATE_ROUND): the two questions its seed drew
/// from the estimate pool (`draw::estimate_picks`), each with its Merkle proof, and each pet's signed
/// answer to its own, naming "<label>:round:4". No judge: the contract reads each answer's number.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct EstimateRound {
    pub question_a: RiddleReveal,
    pub proof_a: Vec<String>,
    pub question_b: RiddleReveal,
    pub proof_b: Vec<String>,
    pub answer_a: SignedCall,
    pub answer_b: SignedCall,
}

/// The riddle pools in force and any change waiting out its day.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PoolsView {
    pub version: Option<u32>,
    pub active: Option<draw::RiddlePools>,
    pub pending_version: Option<u32>,
    pub pending: Option<draw::RiddlePools>,
    pub pending_at: Option<U64>,
}

/// A signer role's registered version and a change waiting out its day (version, when it counts).
#[near(serializers = [borsh])]
#[derive(Clone, Debug, Default)]
pub struct SignerSlot {
    pub current: Option<u32>,
    pub pending: Option<(u32, u64)>,
}

/// A registered signer and its version, for the views.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct SignerAt {
    pub version: u32,
    #[serde(flatten)]
    pub signer: Signer,
    /// a pet-answer signer registered as answering in character (`set_signer_key` with `personal`)
    pub personal: bool,
    /// and with each round's mood too (`moods`: rule 5)
    pub moods: bool,
}

/// One role's signer in force and any change still waiting out its day.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct RoleView {
    pub role: String,
    pub active: Option<SignerAt>,
    pub pending: Option<SignerAt>,
    pub pending_at: Option<U64>,
}

/// What a signed duel must be settled with (`duel_signers`).
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct DuelPinView {
    pub level_a: u32,
    pub level_b: u32,
    /// "pet_small", "pet_medium" or "pet_big"
    pub tier_a: String,
    pub tier_b: String,
    pub pet_a: SignerAt,
    pub pet_b: SignerAt,
    pub referee: SignerAt,
    /// the riddle commitment, once `commit_duel_riddle` made it
    pub riddle_hash: Option<String>,
    /// "<arena>:duel:<id>": what every signed call of this duel names
    pub label: String,
    /// 1: the duel referee picks the winner; 2: the duel judge (seeded order, correctness only, the
    /// seed decides between two right answers), whose signer is then `referee`; 3: the duel judge with
    /// sudden death (both right: another round, drawn on chain from the next harder pool, up to 3); 4:
    /// sudden death where each pet answers as its personality (`minds`) and both wrong plays on as well;
    /// 5: rule 4, each pet also in the mood its round's seed gives it (`signed::moods_of`)
    pub rule: u8,
    /// the pets' names read at accept (sudden-death duels), as the result's reason uses them
    pub names: Option<(String, String)>,
    /// rule 4: the pets' personalities read at accept, as each answer request names them
    pub minds: Option<(String, String)>,
    /// with a judge panel: judges 1, 2 and 3 (judge 1 is also `referee`); empty for one judge
    pub judges: Vec<SignerAt>,
    /// pinned before accept, at the hold of the duel's Odds market (levels and signers as betting opened)
    pub frozen: bool,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Open,
    Assigned,
    Delivered,
    Accepted,
    Refunded,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Job {
    pub id: JobId,
    pub poster: AccountId,
    pub kind: String,
    pub brief_hash: String,
    pub bounty: U128,
    pub status: JobStatus,
    pub applicants: Vec<PetId>,
    pub assigned: Option<PetId>,
    pub output_hash: Option<String>,
    pub revisions: u8,
    pub rating: Option<u8>,
    pub created_at: u64,
}

/// What `post_job` takes for a feed_daily job: feed `target_pet` `per_feed` once a day for `days`
/// days, paying the sitter `tip` a day.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct FeedArgs {
    pub target_pet: PetId,
    pub per_feed: U128,
    pub days: u8,
    pub tip: U128,
}

/// A feed_daily job's side record. `last_at` is 0 until the first day ran.
#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct FeedJob {
    pub target_pet: PetId,
    pub per_feed: u128,
    pub tip: u128,
    pub days: u8,
    pub fed: u8,
    pub last_at: u64,
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct FeedJobView {
    pub target_pet: PetId,
    pub per_feed: U128,
    pub tip: U128,
    pub days: u8,
    pub fed: u8,
    /// when the last day ran (null before the first)
    pub last_at: Option<U64>,
    /// the earliest the next day may run (null once every day ran, or before assign: any time after it)
    pub next_at: Option<U64>,
    /// a day's tip (after the fee) whose credit failed, waiting for `retry_tip`
    pub owed_tip: Option<U128>,
}

/// A job as `get_job` shows it: the stored record plus a feed_daily job's schedule.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct JobView {
    #[serde(flatten)]
    pub job: Job,
    pub feed: Option<FeedJobView>,
}
impl std::ops::Deref for JobView {
    type Target = Job;
    fn deref(&self) -> &Job {
        &self.job
    }
}

/// A feed_daily tip that failed to credit: what the sitter is still owed (and the fee booked with it).
/// Several failed days add up in one record.
#[near(serializers = [borsh])]
#[derive(Clone, Debug)]
pub struct OwedTip {
    pub pet: PetId,
    pub poster: AccountId,
    pub pay: u128,
    pub fee: u128,
    /// the last day's credit is among them: its credit counts the job done on the pet
    pub last: bool,
    /// when the first of them was owed
    pub since: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Listing {
    pub pet_id: PetId,
    pub seller: AccountId,
    pub price: U128,
    pub approval_id: u64,
    pub listed_at: u64,
}

#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct ListMsg {
    price: U128,
}

/// One money move of a settlement on the pets contract: `amount` out of `from_pet`'s locked stake,
/// back into its own bowl (`to` is None) or paid to `to`. Kept only when it failed, for `retry_leg`.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Leg {
    pub duel_id: DuelId,
    pub what: String,
    pub from_pet: PetId,
    pub amount: U128,
    pub to: Option<PayTo>,
}

/// A page of ended records old enough to prune, and where the next page starts (None at the end).
#[near(serializers = [json])]
pub struct Prunable {
    pub ids: Vec<u64>,
    pub next: Option<u32>,
}

// -------------------------------------------------------------------- contract

#[derive(PanicOnDefault)]
#[near(contract_state)]
pub struct Contract {
    config: Config,
    duels: IterableMap<DuelId, Duel>,
    jobs: IterableMap<JobId, Job>,
    listings: IterableMap<PetId, Listing>,
    next_duel: DuelId,
    next_job: JobId,
    /// Fees kept by the arena, in yoctoNEAR, withdrawable by the admin.
    fees: u128,
    /// Every duel a pet took part in, so a pet's history never scans the whole table.
    duels_by_pet: LookupMap<PetId, Vec<DuelId>>,
    /// Duels waiting for an opponent, so the arena page never scans the whole table.
    open_ids: IterableSet<DuelId>,
}

#[near]
impl Contract {
    #[init]
    pub fn new(config: Config) -> Self {
        require!(!env::state_exists(), "Already initialized");
        Self {
            config,
            duels: IterableMap::new(StorageKey::Duels),
            jobs: IterableMap::new(StorageKey::Jobs),
            listings: IterableMap::new(StorageKey::Listings),
            next_duel: 1,
            next_job: 1,
            fees: 0,
            duels_by_pet: LookupMap::new(StorageKey::DuelsByPet),
            open_ids: IterableSet::new(StorageKey::OpenIds),
        }
    }

    /// One-time upgrade from v1: the listings map becomes iterable so the market can list them.
    #[private]
    #[init(ignore_state)]
    pub fn migrate() -> Self {
        let old: ContractV1 = env::state_read().expect("No v1 state");
        Self {
            config: old.config,
            duels: old.duels,
            jobs: old.jobs,
            listings: IterableMap::new(StorageKey::ListingsV2),
            next_duel: old.next_duel,
            next_job: old.next_job,
            fees: old.fees,
            duels_by_pet: LookupMap::new(StorageKey::DuelsByPet),
            open_ids: IterableSet::new(StorageKey::OpenIds),
        }
    }

    /// One-time upgrade from v2: builds the per-pet and open-duel indexes from the existing duels.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v3() -> Self {
        let old: ContractV2 = env::state_read().expect("No v2 state");
        let mut duels_by_pet: LookupMap<PetId, Vec<DuelId>> = LookupMap::new(StorageKey::DuelsByPet);
        let mut open_ids: IterableSet<DuelId> = IterableSet::new(StorageKey::OpenIds);
        for (id, d) in old.duels.iter() {
            for pet in [&d.pet_a, &d.pet_b] {
                let mut list = duels_by_pet.get(pet).cloned().unwrap_or_default();
                list.push(*id);
                duels_by_pet.insert(pet.clone(), list);
            }
            if d.status == DuelStatus::Open {
                open_ids.insert(*id);
            }
        }
        Self {
            config: old.config,
            duels: old.duels,
            jobs: old.jobs,
            listings: old.listings,
            next_duel: old.next_duel,
            next_job: old.next_job,
            fees: old.fees,
            duels_by_pet,
            open_ids,
        }
    }

    // ================================================================== duels

    /// Challenge another pet. The caller must own `pet_a`; the pets contract checks that
    /// when it locks the stake. The challenged pet must exist: that is checked first, and
    /// only then is the challenger's stake locked. `combat` (5 Nov): a combat duel, rule 6, where the pets
    /// fight instead of answering a riddle (`fight_duel`), under `rules` (0 open, 1 flat, 2 handicap:
    /// src/fight.rs) with the challenger's `stance` (aggressive, balanced or defensive).
    pub fn create_duel(&mut self, pet_a: PetId, pet_b: PetId, stake: U128, combat: Option<CombatTerms>) -> Promise {
        if let Some(c) = &combat {
            require!(total(T_COMBAT_OPEN) == 1, "Combat duels open in Q4 2026; challenge to a riddle duel");
            require!(c.rules <= fight::HANDICAP, "rules is 0 (open), 1 (flat) or 2 (handicap)");
        }
        assert_pet_id(&pet_a);
        assert_pet_id(&pet_b);
        require!(pet_a != pet_b, "A pet cannot duel itself");
        require!(stake.0 >= MIN_AMOUNT, "Stake at least 0.01 NEAR");
        let owner = env::predecessor_account_id();
        // counters, moved here and not when the lock lands, so a batch of creates in one block is
        // counted too. Challenges made before the counters existed expire within two days.
        require!(open_count(StorageKey::OpenByPet, &pet_a) < MAX_OPEN_BY_PET as u32, "This pet already has three open challenges");
        require!(open_count(StorageKey::OpenAtPet, &pet_b) < MAX_OPEN_AT_PET as u32, "That pet has too many challenges waiting");
        require!(open_count(StorageKey::OpenPair, &pair(&pet_a, &pet_b)) < MAX_OPEN_PAIR, "This pet already has two challenges waiting for that pet");
        require!(total(T_OPEN_ALL) < MAX_OPEN_ALL, "The arena has too many open challenges; try later");
        require!(!pair_full(&pet_a, &pet_b), "These two pets have duelled three times this week; try again later");
        let id = self.next_duel;
        self.next_duel += 1;
        if total(T_COUNTED_FROM) == 0 {
            set_total(T_COUNTED_FROM, id as u128);
        }
        if total(T_PAIRS_FROM) == 0 {
            set_total(T_PAIRS_FROM, id as u128);
        }
        if total(T_RESERVE_FROM) == 0 {
            set_total(T_RESERVE_FROM, id as u128);
        }
        // room for everything this duel will still add, checked now with the record itself
        set_total(T_RESERVED, total(T_RESERVED) + DUEL_RESERVE);
        bump(StorageKey::OpenByPet, &pet_a, true);
        bump(StorageKey::OpenAtPet, &pet_b, true);
        bump(StorageKey::OpenPair, &pair(&pet_a, &pet_b), true);
        set_total(T_OPEN_ALL, total(T_OPEN_ALL) + 1);
        side_set(StorageKey::DuelFee, id, self.config.referee_fee_bps);
        if let Some(c) = combat {
            side_set(StorageKey::CombatDuels, id, CombatSet { rules: c.rules, stance_a: stance_of(c.stance.as_deref()), stance_b: stance_of(None) });
        }
        stamp(StorageKey::BusySince, id);
        self.duels.insert(
            id,
            Duel {
                id,
                pet_a,
                pet_b: pet_b.clone(),
                owner_a: owner.clone(),
                owner_b: None,
                stake,
                status: DuelStatus::Locking,
                created_at: env::block_timestamp(),
                riddle_hash: None,
                referee: None,
                winner: None,
                reason: None,
            },
        );
        self.assert_room();
        // its token, read raw by the callback ("null" when there is no such pet), and whether the challenger
        // owns it too (one owner can't duel itself for the XP and the record)
        self.pets_view("nft_token", format!("{{\"token_id\":\"{}\"}}", pet_b))
            .and(self.pets_view("is_owner", format!("{{\"pet_id\":\"{}\",\"account_id\":\"{}\"}}", pet_b, owner)))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_target_checked(id, owner))
    }

    /// The challenged pet exists: lock the challenger's stake. It doesn't (or the check failed):
    /// drop the challenge, as when a lock fails. Nothing was locked yet, so nothing is unlocked.
    #[private]
    pub fn on_target_checked(&mut self, #[serializer(borsh)] duel_id: DuelId, #[serializer(borsh)] owner: AccountId) -> PromiseOrValue<bool> {
        // read raw and bounded: a pet's token is long, a missing one is "null"
        let exists = match env::promise_result_checked(0, 8) {
            Ok(b) => b != b"null",
            Err(PromiseError::TooLong(_)) => true,
            Err(_) => false,
        };
        let Some(duel) = self.duels.get(&duel_id) else { return PromiseOrValue::Value(false) };
        if duel.status != DuelStatus::Locking {
            return PromiseOrValue::Value(false);
        }
        let (a, b, stake) = (duel.pet_a.clone(), duel.pet_b.clone(), duel.stake);
        // result 1: the challenger owns the challenged pet too (absent for a create sent before this upgrade)
        let same_owner = env::promise_results_count() > 1 && true_at(1);
        if !exists || same_owner {
            self.duels.remove(&duel_id);
            uncount(duel_id, &a, &b);
            clear_duel_sides(duel_id);
            release(T_RESERVE_FROM, duel_id, DUEL_RESERVE);
            log!("duel {} dropped: {}", duel_id, if same_owner { format!("{} owns both pets", owner) } else { format!("pet {} does not exist", b) });
            return PromiseOrValue::Value(false);
        }
        PromiseOrValue::Promise(
            ext_pets::ext(self.config.pets.clone())
                .with_static_gas(GAS_PETS_CALL)
                .lock_stake_for(a, stake, owner.clone())
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_stake_locked(duel_id, false, owner)),
        )
    }

    /// The opponent's owner accepts; their stake is locked too. Refused when the same account owns both
    /// pets, and when the two pets already had PAIR_CAP duels accepted in the last 7 days.
    /// `stance` (a combat duel): pet B's stance, aggressive, balanced or defensive (default balanced).
    pub fn accept_duel(&mut self, duel_id: DuelId, stance: Option<String>) -> Promise {
        self.start_accept(duel_id, env::predecessor_account_id(), false, stance)
    }

    /// Anyone (the site's runner): accept a challenge on behalf of the challenged pet's owner, under the
    /// rules that owner set with `set_auto_accept`: enabled, the stake at most `max_stake`, the two pets'
    /// levels at most `max_level_gap` apart, not the same owner, the pair cap. The stake locks exactly as
    /// for `accept_duel`, and only if the rules' owner still owns the pet. Give it 120 Tgas.
    pub fn auto_accept(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get(&duel_id).expect("No such duel");
        let rules: AutoAccept = side_get(StorageKey::AutoAccept, &duel.pet_b).unwrap_or_else(|| env::panic_str("That pet has no auto-accept rules"));
        require!(rules.enabled, "That pet's auto-accept is off");
        require!(duel.stake.0 <= rules.max_stake.0, "The stake is above that pet's auto-accept limit");
        // a combat challenger picks the matchup against public stats: never taken on an owner's behalf (8 Nov scan)
        require!(!is_combat(duel_id), "Auto-accept takes riddle duels only");
        self.start_accept(duel_id, rules.owner, true, None)
    }

    fn start_accept(&mut self, duel_id: DuelId, owner: AccountId, auto: bool, stance: Option<String>) -> Promise {
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        require!(duel.owner_a != owner, "You cannot accept your own challenge");
        // a challenge past its two days is expired even if nobody has called expire_duel yet
        require!(env::block_timestamp().saturating_sub(duel.created_at) < CHALLENGE_TTL_NS, "This challenge has expired");
        require!(total(T_ACCEPTED) < MAX_ACCEPTED, "The arena has too many duels waiting for a verdict; try later");
        require!(!pair_full(&duel.pet_a, &duel.pet_b), "These two pets have duelled three times this week; try again later");
        // ownership first, and only then the duel is held for this accept: a stranger's accept never
        // touches the duel, so nobody can keep a challenge busy by accepting it over and over. In one step:
        // the acceptor owns pet B (0), does not own pet A too (1), and both pets' views (2, 3) for the levels
        // that pin the signers (it fits the 100 Tgas the app attaches: 4 × 10 + 45 and this call itself)
        let owns = |id: &PetId| self.pets_view("is_owner", format!("{{\"pet_id\":\"{}\",\"account_id\":\"{}\"}}", id, owner));
        let pet = |id: &PetId| self.pets_view("get_pet", format!("{{\"pet_id\":\"{}\"}}", id));
        owns(&duel.pet_b)
            .and(owns(&duel.pet_a))
            .and(pet(&duel.pet_a))
            .and(pet(&duel.pet_b))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN.saturating_add(Gas::from_tgas(5))).on_accept_checked(duel_id, owner, Some(auto), stance.map(|s| stance_of(Some(&s)))))
    }

    /// Results: 0 the acceptor owns pet B, 1 the acceptor owns pet A (refused), 2 and 3 both pets'
    /// `get_pet` views, whose levels pin the duel's signers (`pin_duel`) and check auto-accept rules.
    /// (An accept sent before this upgrade has results 0 owner, 1 and 2 the pets.)
    #[private]
    pub fn on_accept_checked(&mut self, duel_id: DuelId, owner: AccountId, auto: Option<bool>, stance: Option<String>, #[callback_result] is_owner: Result<bool, PromiseError>) -> PromiseOrValue<bool> {
        let old = env::promise_results_count() == 3;
        let (pa, pb) = if old { (1, 2) } else { (2, 3) };
        if !is_owner.unwrap_or(false) {
            log!("accept of duel {} refused: {} does not own the challenged pet", duel_id, owner);
            return PromiseOrValue::Value(false);
        }
        if !old && true_at(1) {
            log!("accept of duel {} refused: {} owns both pets", duel_id, owner);
            return PromiseOrValue::Value(false);
        }
        let Some(duel) = self.duels.get(&duel_id).cloned() else { return PromiseOrValue::Value(false) };
        if duel.status != DuelStatus::Open {
            return PromiseOrValue::Value(false);
        }
        if total(T_ACCEPTED) >= MAX_ACCEPTED {
            log!("accept of duel {} refused: too many duels waiting for a verdict", duel_id);
            return PromiseOrValue::Value(false);
        }
        if pair_full(&duel.pet_a, &duel.pet_b) {
            log!("accept of duel {} refused: the pair duelled three times this week", duel_id);
            return PromiseOrValue::Value(false);
        }
        let levels = (level_from(pa), level_from(pb));
        if auto == Some(true) {
            let ok = side_get::<PetId, AutoAccept>(StorageKey::AutoAccept, &duel.pet_b).is_some_and(|r| {
                r.enabled && r.owner == owner && duel.stake.0 <= r.max_stake.0 && matches!(levels, (Some(a), Some(b)) if a.abs_diff(b) <= r.max_level_gap)
            });
            if !ok {
                log!("auto-accept of duel {} refused: outside the pet's rules", duel_id);
                return PromiseOrValue::Value(false);
            }
        }
        // pins frozen at the duel's market hold stand: levels and signers (or fighters) as betting opened
        let frozen = side_get::<u64, bool>(StorageKey::DuelFrozen, &duel_id).is_some();
        if let Some(mut set) = combat_of(duel_id) {
            // the acceptor's stance is theirs to choose, even on fighters frozen when betting opened
            set.stance_b = stance_of(stance.as_deref());
            side_set(StorageKey::CombatDuels, duel_id, set);
            if !frozen {
                if let Err(why) = self.pin_fight(duel_id, pa, pb, &duel) {
                    log!("accept of duel {} refused: {}", duel_id, why);
                    return PromiseOrValue::Value(false);
                }
            }
        } else if self.signed_on() && !frozen {
            let (Some(level_a), Some(level_b)) = levels else {
                log!("accept of duel {} refused: a pet's level could not be read", duel_id);
                return PromiseOrValue::Value(false);
            };
            if let Err(why) = self.pin_duel(duel_id, level_a, level_b, (name_from(pa, &duel.pet_a), name_from(pb, &duel.pet_b)), (mind_from(pa), mind_from(pb))) {
                log!("accept of duel {} refused: {}", duel_id, why);
                return PromiseOrValue::Value(false);
            }
        }
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        // counted from here (as the open counters are at create), so accepts in one block all count
        count_accepted(duel_id, true);
        // one accept at a time: the status flips here, so a second accept or a cancel waits for the callback
        duel.status = DuelStatus::Accepting;
        duel.owner_b = Some(owner.clone());
        let (pet_b, stake) = (duel.pet_b.clone(), duel.stake);
        stamp(StorageKey::BusySince, duel_id);
        PromiseOrValue::Promise(
            ext_pets::ext(self.config.pets.clone())
                .with_static_gas(GAS_PETS_CALL)
                .lock_stake_for(pet_b, stake, owner.clone())
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_stake_locked(duel_id, true, owner)),
        )
    }

    #[private]
    pub fn on_stake_locked(
        &mut self,
        duel_id: DuelId,
        accepting: bool,
        owner: AccountId,
        #[callback_result] locked: Result<bool, PromiseError>,
    ) -> bool {
        let ok = locked.unwrap_or(false);
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        if accepting {
            require!(duel.status == DuelStatus::Accepting, "Duel is not being accepted");
            side_del(StorageKey::BusySince, &duel_id);
            if ok {
                duel.status = DuelStatus::Accepted;
                duel.owner_b = Some(owner);
                stamp(StorageKey::AcceptedAt, duel_id);
                // the pair's accepted duels this week (no farming: PAIR_CAP in PAIR_WINDOW_NS)
                let mut recent = pair_recent(&duel.pet_a, &duel.pet_b);
                recent.push(env::block_timestamp());
                let keep = recent.len().saturating_sub(PAIR_CAP);
                side_set(StorageKey::PairRecent, either_pair(&duel.pet_a, &duel.pet_b), recent.split_off(keep));
                self.open_ids.remove(&duel_id);
                uncount(duel_id, &duel.pet_a, &duel.pet_b);
                log!("duel {} accepted", duel_id);
            } else {
                // still open, so it still counts against both pets' caps
                duel.status = DuelStatus::Open;
                duel.owner_b = None;
                count_accepted(duel_id, false);
                // pins frozen at the market's hold stay: the next accept takes them as they are
                if side_get::<u64, bool>(StorageKey::DuelFrozen, &duel_id).is_none() {
                    unpin(duel_id);
                }
                log!("duel {} accept failed: stake not locked", duel_id);
            }
        } else {
            side_del(StorageKey::BusySince, &duel_id);
            require!(duel.status == DuelStatus::Locking, "Duel is not being created");
            if ok {
                duel.status = DuelStatus::Open;
                let (a, b) = (duel.pet_a.clone(), duel.pet_b.clone());
                // indexed only now the stake is locked: a challenge that fails leaves nothing behind
                for pet in [a, b] {
                    let mut list = self.duels_by_pet.get(&pet).cloned().unwrap_or_default();
                    list.push(duel_id);
                    self.duels_by_pet.insert(pet, list);
                }
                self.open_ids.insert(duel_id);
                log!("duel {} open", duel_id);
            } else {
                // nothing was locked and nothing happened: free the storage instead of keeping a dead record
                uncount(duel_id, &duel.pet_a, &duel.pet_b);
                self.duels.remove(&duel_id);
                // everything a freeze may have written while it was locking (pins, draws, holds…), not the fee alone
                clear_duel_sides(duel_id);
                release(T_RESERVE_FROM, duel_id, DUEL_RESERVE);
                log!("duel {} dropped: challenger stake not locked", duel_id);
            }
        }
        ok
    }

    #[private]
    pub fn on_cancel_unlocked(&mut self, duel_id: DuelId, #[callback_result] unlocked: Result<(), PromiseError>) {
        side_del(StorageKey::DuelsInFlight, &duel_id);
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        if unlocked.is_ok() {
            let (a, b) = (duel.pet_a.clone(), duel.pet_b.clone());
            self.duels.remove(&duel_id);
            self.forget_duel(&a, &b, duel_id);
            uncount(duel_id, &a, &b);
            clear_duel_sides(duel_id);
            release(T_RESERVE_FROM, duel_id, DUEL_RESERVE);
            log!("duel {} cancelled and cleared", duel_id);
        } else {
            // the stake is still locked, so the challenge is still live (and still counted)
            duel.status = DuelStatus::Open;
            side_del(StorageKey::SettledAt, &duel_id);
            self.open_ids.insert(duel_id);
            log!("duel {} cancel failed: stake still locked, duel stays open", duel_id);
        }
    }

    /// Challenger withdraws an open challenge; their stake unlocks.
    pub fn cancel_duel(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        require!(duel.owner_a == env::predecessor_account_id(), "Not your duel");
        self.close_open(duel_id)
    }

    /// The challenged pet's owner turns down an open challenge at it; the challenger's stake
    /// unlocks, as on a cancel. Ownership is checked on the pets contract first, as for an accept.
    pub fn decline_duel(&mut self, duel_id: DuelId) -> Promise {
        let owner = env::predecessor_account_id();
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .is_owner(duel.pet_b.clone(), owner.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_decline_checked(duel_id, owner))
    }

    #[private]
    pub fn on_decline_checked(&mut self, duel_id: DuelId, owner: AccountId, #[callback_result] is_owner: Result<bool, PromiseError>) -> PromiseOrValue<bool> {
        if !is_owner.unwrap_or(false) {
            log!("decline of duel {} refused: {} does not own the challenged pet", duel_id, owner);
            return PromiseOrValue::Value(false);
        }
        if self.duels.get(&duel_id).map(|d| d.status) != Some(DuelStatus::Open) {
            return PromiseOrValue::Value(false);
        }
        log!("duel {} declined by {}", duel_id, owner);
        PromiseOrValue::Promise(self.close_open(duel_id))
    }

    /// Anyone may close a challenge nobody accepted within two days; the stake unlocks into the
    /// challenger pet's own bowl, so no money goes anywhere else. The hourly check calls this.
    pub fn expire_duel(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        require!(env::block_timestamp().saturating_sub(duel.created_at) >= CHALLENGE_TTL_NS, "The challenge is still fresh");
        log!("duel {} expired unaccepted", duel_id);
        self.close_open(duel_id)
    }

    /// Admin: a duel whose lock callback never came back sits in Locking or Accepting for good.
    /// After a day it is put to rest. Only a stake the arena saw locked is unlocked: in Accepting
    /// that is the challenger's (a duel is Open only once its lock came back true); the opponent's
    /// lock never reported, and in Locking neither did the challenger's, so those are left alone.
    /// The pets contract keeps one locked total per pet, so unlocking a stake it never locked here
    /// would free another duel's. The status gate (Locking/Accepting only, and it leaves them at
    /// once) means a duel is unstuck at most once, and a late callback finds the wrong status.
    #[payable]
    pub fn unstick_duel(&mut self, duel_id: DuelId) -> PromiseOrValue<bool> {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        require!(matches!(duel.status, DuelStatus::Locking | DuelStatus::Accepting), "Duel is not stuck");
        let since = stamp_of(StorageKey::BusySince, duel_id, duel.created_at);
        require!(env::block_timestamp().saturating_sub(since) >= DAY_NS, "Give the callback a day first");
        side_del(StorageKey::BusySince, &duel_id);
        if duel.status == DuelStatus::Locking {
            // never indexed (that happens when the lock lands), so only the record and its counters go
            let (a, b) = (duel.pet_a.clone(), duel.pet_b.clone());
            self.duels.remove(&duel_id);
            uncount(duel_id, &a, &b);
            clear_duel_sides(duel_id);
            release(T_RESERVE_FROM, duel_id, DUEL_RESERVE);
            log!("duel {} unstuck from locking: dropped, nothing unlocked", duel_id);
            return PromiseOrValue::Value(false);
        }
        duel.owner_b = None;
        count_accepted(duel_id, false);
        log!("duel {} unstuck from accepting: the challenger's stake unlocks", duel_id);
        PromiseOrValue::Promise(self.close_open(duel_id))
    }

    fn close_open(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        duel.status = DuelStatus::Cancelled;
        self.open_ids.remove(&duel_id);
        let (pet_a, stake) = (duel.pet_a.clone(), duel.stake);
        side_set(StorageKey::DuelsInFlight, duel_id, true);
        stamp(StorageKey::SettledAt, duel_id);
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .unlock(pet_a, stake)
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_cancel_unlocked(duel_id))
    }

    /// Either owner may call a draw on a duel the brain never settled, after a day: both stakes come back.
    pub fn cancel_accepted(&mut self, duel_id: DuelId) -> Promise {
        let caller = env::predecessor_account_id();
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Accepted, "Duel is not accepted");
        require!(duel.owner_a == caller || duel.owner_b.as_ref() == Some(&caller), "Not your duel");
        require!(!draw_under_way(duel_id), "Its riddle is being drawn right now: try again in a few blocks");
        // the clock runs from the accept, the betting close it waited for, and the last riddle drawn: a loser who
        // has seen the drawn riddle can't end the duel as a draw while the settle is merely slow
        let mut since = stamp_of(StorageKey::AcceptedAt, duel_id, duel.created_at);
        if let Some(hold) = side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id) {
            since = since.max(hold);
        }
        let mut drawn = false;
        // every round, the estimate round (4) too: its draw restarts the clock like any other (7 Nov scan)
        for round in 1..=ESTIMATE_ROUND {
            if let Some(t) = round_draw(duel_id, round).and_then(|d| d.drawn_at) {
                since = since.max(t);
                drawn = true;
            }
        }
        let wait = if drawn { DRAWN_WAIT_NS } else { DAY_NS };
        require!(env::block_timestamp().saturating_sub(since) >= wait, if drawn { "Its riddle is drawn: give the referee three days first" } else { "Give the referee a day first" });
        duel.status = DuelStatus::Settled;
        duel.winner = Some(Winner::Draw);
        duel.reason = Some("No verdict within a day; both stakes returned.".into());
        let (a, b, stake) = (duel.pet_a.clone(), duel.pet_b.clone(), duel.stake);
        let legs = vec![
            Leg { duel_id, what: "draw: stake back".into(), from_pet: a, amount: stake, to: None },
            Leg { duel_id, what: "draw: stake back".into(), from_pet: b, amount: stake, to: None },
        ];
        self.pay_legs(duel_id, legs, None)
    }

    /// Brain only, for duels accepted before signed duels (no pin): record the riddle hash and the
    /// verdict, and settle the pot. Winner takes both stakes minus the referee fee; a draw returns both
    /// stakes. A signed duel refuses this: it settles only with `settle_duel_signed`.
    pub fn settle_duel(
        &mut self,
        duel_id: DuelId,
        riddle_hash: String,
        referee: Option<PetId>,
        winner: Winner,
        reason: String,
    ) -> PromiseOrValue<bool> {
        self.assert_brain();
        assert_short(&riddle_hash, 64, "riddle_hash");
        assert_short(&reason, 200, "reason");
        if let Some(r) = &referee {
            assert_pet_id(r);
        }
        require!(side_get::<u64, DuelPin>(StorageKey::DuelPins, &duel_id).is_none(), "This duel is signed: it settles only with settle_duel_signed");
        require!(!is_combat(duel_id), "This is a combat duel: it settles only by its fight (fight_duel)");
        self.settle(duel_id, riddle_hash, referee, winner, reason)
    }

    /// Brain, on a signed duel after it was accepted and before it runs: commit its riddle, as the
    /// sha256 of its salted, length-prefixed preimage (`signed::preimage_v3`, lib/odds.ts riddleSeal3),
    /// 64 hex. Once per duel: the riddle can't be swapped after the answers are in.
    pub fn commit_duel_riddle(&mut self, duel_id: DuelId, riddle_hash: String) {
        self.assert_brain();
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Accepted, "Duel is not accepted");
        let mut pin: DuelPin = side_get(StorageKey::DuelPins, &duel_id).expect("This duel is not signed: it settles with settle_duel");
        require!(side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id).is_none(), "This duel's riddle is drawn on chain: call draw_duel_riddle");
        require!(pin.riddle_hash.is_none(), "This duel's riddle is already committed");
        require!(signed::is_hex(&riddle_hash, 64), "riddle_hash is 64 hex characters");
        let hash = riddle_hash.to_ascii_lowercase();
        pin.riddle_hash = Some(hash.clone());
        side_set(StorageKey::DuelPins, duel_id, pin);
        self.assert_room();
        log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":"duel_riddle_committed","data":{"duel_id":duel_id,"riddle_hash":hash}}));
    }

    /// Brain: settle a signed duel on proofs alone. `riddle` is the committed riddle revealed (with its
    /// salt); `answer_a` and `answer_b` are each pet's answer, signed by its brain size's pet-answer
    /// enclave pinned at accept, to exactly that riddle for this duel and that pet; `verdict` is the
    /// pinned duel referee's signed judgment of exactly those two answers. The referee's pick is the
    /// result (a draw returns both stakes, as always) and its reason is recorded. Give it 300 Tgas.
    /// A drawn duel (pools registered at accept) passes `riddle_proof`: the riddle's Merkle proof at the
    /// drawn index of its pinned pool; the riddle hash recorded is then the riddle's seal.
    /// A sudden-death duel (rule 3) passes round 1 the same way and, when both pets were right in it,
    /// rounds 2 and 3 in `sudden_death` (each drawn on chain first, its calls naming
    /// "<label>:round:<r>"): exactly the rounds the rule plays, no more, no fewer. The riddle hash
    /// recorded is round 1's, the one an Odds market sealed.
    /// With a judge panel pinned (`duel_signers.judges`), every round carries two judges' verdicts in
    /// `verdict` and `panel.verdict_2`, any two of the three in any order (a verdict's judge is the one whose
    /// model it asked), and the third's in `panel.verdict_3` when those two differ on either pet (or always:
    /// three verdicts are taken); the round takes the agreeing flags, or each pet's majority of the three.
    #[allow(clippy::too_many_arguments)]
    pub fn settle_duel_signed(
        &mut self,
        duel_id: DuelId,
        riddle: RiddleReveal,
        answer_a: SignedCall,
        answer_b: SignedCall,
        verdict: SignedCall,
        riddle_proof: Option<Vec<String>>,
        sudden_death: Option<Vec<DuelRound>>,
        panel: Option<JudgePanel>,
        estimate: Option<EstimateRound>,
    ) -> PromiseOrValue<bool> {
        self.assert_brain();
        let duel = self.duels.get(&duel_id).cloned().expect("No such duel");
        require!(duel.status == DuelStatus::Accepted, "Duel is not accepted");
        let pin: DuelPin = side_get(StorageKey::DuelPins, &duel_id).expect("This duel is not signed: it settles with settle_duel");
        require!(!draw_under_way(duel_id), "Its riddle is being drawn right now: settle once the draw shows");
        let rule = side_get::<u64, u8>(StorageKey::DuelRules, &duel_id);
        let more = sudden_death.unwrap_or_default();
        require!(more.is_empty() || plays_rounds(rule), "Only a sudden-death duel plays more rounds");
        require!(panel.is_none() || plays_rounds(rule), "This duel has one judge: pass no panel");
        require!(estimate.is_none() || rule == Some(RULE_ESTIMATE), "Only a rule-7 duel plays an estimate round");
        let committed = match side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id) {
            Some(d) => {
                check_drawn(&d, 1, &riddle, &riddle_proof.unwrap_or_default());
                signed::seal(&riddle)
            }
            None => {
                let committed = pin.riddle_hash.clone().unwrap_or_else(|| env::panic_str("Commit the duel's riddle first (commit_duel_riddle)"));
                require!(signed::seal(&riddle) == committed, "That is not the riddle committed for this duel");
                committed
            }
        };
        let (sa, sb, sr) = (signer_version(pin.signer_a), signer_version(pin.signer_b), signer_version(pin.referee));
        let label = duel_label(duel_id);
        if plays_rounds(rule) {
            // rule 4 and 5: each pet is asked as the personality recorded at accept, and both wrong plays
            // on; rule 5: and in the mood each round's seed gives it
            let personal = is_personal(rule);
            let moody = is_moody(rule);
            let minds: Option<(String, String)> = if personal { side_get(StorageKey::DuelMinds, &duel_id) } else { None };
            let (mind_a, mind_b) = minds.as_ref().map_or((None, None), |(a, b)| (Some(a.as_str()), Some(b.as_str())));
            let judges = side_get::<u64, (u32, u32)>(StorageKey::DuelPanels, &duel_id).map(|(j2, j3)| (signer_version(j2), signer_version(j3)));
            let names: (String, String) = side_get(StorageKey::DuelNames, &duel_id).unwrap_or_else(|| (format!("pet {}", duel.pet_a), format!("pet {}", duel.pet_b)));
            let mut rounds = vec![DuelRound { riddle, riddle_proof: vec![], answer_a, answer_b, verdict, panel }];
            rounds.extend(more);
            require!(rounds.len() <= MAX_ROUNDS as usize, "A duel plays at most 3 rounds");
            let (mut flags, mut logs, mut why) = (vec![], vec![], String::new());
            // each round played: its pool and index (rule 4's later rounds follow the rounds before them)
            let mut played: Vec<(u8, u32)> = vec![];
            for (i, round) in rounds.iter().enumerate() {
                let r = i as u8 + 1;
                let mut d = round_draw(duel_id, r).filter(|d| d.seed.is_some()).unwrap_or_else(|| env::panic_str(&format!("Draw round {} first (draw_duel_riddle with round {})", r, r)));
                if personal && r > 1 {
                    // the pool the tied rounds lead to (one harder after both right, one easier after both
                    // wrong), and that pool's riddle from this round's seed, never one an earlier round asked
                    let pool = draw::path_pool(played[0].0, &flags);
                    let taken: Vec<u32> = played.iter().filter(|x| x.0 == pool).map(|x| x.1).collect();
                    d.pool = pool;
                    d.index = Some(draw::pick_fresh(&seed_of(&d), pool_version(d.pools).sizes[pool as usize], &taken));
                }
                // round 1's riddle was checked above, against the same draw
                if r > 1 {
                    check_drawn(&d, r, &round.riddle, &round.riddle_proof);
                }
                played.push((d.pool, d.index.unwrap_or_default()));
                let at = |e: String| -> ! { env::panic_str(&if r > 1 { format!("Round {}: {}", r, e) } else { e }) };
                let lr = signed::round_label(&label, r);
                let moods = moody.then(|| signed::moods_of(&seed_of(&d)));
                let (ans_a, ca) = signed::check_answer_in(&sa, &round.answer_a, &lr, moods.map(|m| m.0), mind_a, &duel.pet_a, &round.riddle.text).unwrap_or_else(|e| at(format!("Pet A: {}", e)));
                let (ans_b, cb) = signed::check_answer_in(&sb, &round.answer_b, &lr, moods.map(|m| m.1), mind_b, &duel.pet_b, &round.riddle.text).unwrap_or_else(|e| at(format!("Pet B: {}", e)));
                // each round's own seed sets its reading order
                let b_first = signed::seed_bit(&seed_of(&d), "order");
                let ((p1, r1), (p2, r2)) = if b_first { ((&duel.pet_b, &ans_b), (&duel.pet_a, &ans_a)) } else { ((&duel.pet_a, &ans_a), (&duel.pet_b, &ans_b)) };
                // each judge's flags, in pet order (a, b), with its reason and its call's log
                let judge = |who: &Signer, call: &SignedCall, n: u8| {
                    let (c1, c2, said, cv) = signed::check_judge(who, call, &lr, &round.riddle, p1, r1, p2, r2).unwrap_or_else(|e| at(if n == 1 { format!("Judge: {}", e) } else { format!("Judge {}: {}", n, e) }));
                    (if b_first { (c2, c1) } else { (c1, c2) }, said, cv.log())
                };
                // (seat, flags, reason, log) of each judge that ruled
                let mut ruled = vec![];
                match (&judges, &round.panel) {
                    (Some((j2, j3)), Some(p)) => {
                        // any two of the three judges (1 Nov): each verdict's seat is the judge whose model it asked
                        let seats = [&sr, j2, j3];
                        let mut calls = vec![&round.verdict, &p.verdict_2];
                        calls.extend(p.verdict_3.as_ref());
                        for call in calls {
                            let model = signed::request_model(call).unwrap_or_else(|| at("A judge's request is not JSON, or names no model".into()));
                            let seat = seats.iter().position(|j| j.model == model).unwrap_or_else(|| at("A verdict is from a model that is not one of this duel's judges".into()));
                            if ruled.iter().any(|x: &(usize, (bool, bool), String, near_sdk::serde_json::Value)| x.0 == seat + 1) {
                                at("Each judge rules once".into());
                            }
                            let (f, said, log) = judge(seats[seat], call, seat as u8 + 1);
                            ruled.push((seat + 1, f, said, log));
                        }
                    }
                    (Some(_), None) => at("This duel is ruled by a judge panel: pass a second judge's verdict".into()),
                    (None, Some(_)) => at("This duel has one judge: pass no panel".into()),
                    (None, None) => {
                        let (f, said, log) = judge(&sr, &round.verdict, 1);
                        ruled.push((1, f, said, log));
                    }
                }
                let (correct_a, correct_b) = signed::panel_flags(&ruled.iter().map(|x| x.1).collect::<Vec<_>>()).unwrap_or_else(|e| at(e));
                flags.push((correct_a, correct_b));
                // the reason of the first judge whose ruling stands
                // with the pets' own names for the judge's "pet 1" / "pet 2", in this round's reading order
                why = signed::name_replies(&ruled.iter().find(|x| x.1 == (correct_a, correct_b)).map(|x| x.2.clone()).unwrap_or_else(|| ruled[0].2.clone()), b_first, (&names.0, &names.1));
                let panel_log: Vec<_> = ruled.iter().map(|x| near_sdk::serde_json::json!({"judge":x.0,"correct_a":x.1 .0,"correct_b":x.1 .1,"verdict":x.3})).collect();
                logs.push(near_sdk::serde_json::json!({"round":r,"riddle_id":round.riddle.id,"riddle_hash":signed::seal(&round.riddle),"pool":d.pool,"index":d.index,"moods":moods,"order":if b_first { "b_first" } else { "a_first" },
                    "correct_a":correct_a,"correct_b":correct_b,"answer_a":ca.log(),"answer_b":cb.log(),"verdict":ruled[0].3,"judges":panel_log}));
                // a round after the deciding one is refused unchecked (no gas spent on its signatures)
                if signed::decide_round_as(correct_a, correct_b, personal).is_some() && i + 1 < rounds.len() {
                    env::panic_str(&format!("Round {} decided the duel: pass no later rounds", r));
                }
            }
            let (pick, by, decided_in) = signed::decide_rounds_as(&flags, personal).unwrap_or_else(|e| env::panic_str(&e));
            // rule 7: three tied rounds go to the estimate round, each pet on its own question
            let tied = pick == signed::Pick::Draw && decided_in == MAX_ROUNDS;
            if rule == Some(RULE_ESTIMATE) && tied {
                let e = estimate.unwrap_or_else(|| env::panic_str("Tied in all 3 rounds: play the estimate round (draw_duel_riddle with round 4) and pass it as `estimate`"));
                let r = ESTIMATE_ROUND;
                let at = |x: String| -> ! { env::panic_str(&format!("Estimate round: {}", x)) };
                let d = round_draw(duel_id, r).filter(|d| d.seed.is_some()).unwrap_or_else(|| at("draw it first (draw_duel_riddle with round 4)".into()));
                let seed = seed_of(&d);
                // each pet's own question, both from the round's seed
                let (ia, ib) = draw::estimate_picks(&seed, pool_version(d.pools).sizes[d.pool as usize]);
                check_drawn(&DuelDraw { index: Some(ia), ..d.clone() }, r, &e.question_a, &e.proof_a);
                check_drawn(&DuelDraw { index: Some(ib), ..d.clone() }, r, &e.question_b, &e.proof_b);
                let lr = signed::round_label(&label, r);
                let moods = signed::moods_of(&seed);
                let (ans_a, ca) = signed::check_answer_in(&sa, &e.answer_a, &lr, Some(moods.0), mind_a, &duel.pet_a, &e.question_a.text).unwrap_or_else(|x| at(format!("Pet A: {}", x)));
                let (ans_b, cb) = signed::check_answer_in(&sb, &e.answer_b, &lr, Some(moods.1), mind_b, &duel.pet_b, &e.question_b.text).unwrap_or_else(|x| at(format!("Pet B: {}", x)));
                let truth = |q: &RiddleReveal| signed::guess_of(&q.answer).unwrap_or_else(|| at(format!("question {}'s answer is not a number", q.id)));
                let (ta, tb) = (truth(&e.question_a), truth(&e.question_b));
                let (ga, gb) = (signed::guess_of(&ans_a), signed::guess_of(&ans_b));
                let (won, how) = signed::closer_of((ta, ga), (tb, gb));
                let winner = winner_of(won);
                let q = |x: &RiddleReveal, i: u32, t: u128, g: Option<u128>, c: &signed::Checked| near_sdk::serde_json::json!({"question_id":x.id,"question_hash":signed::seal(x),"index":i,"truth":U128(t),"guess":g.map(U128),"answer":c.log()});
                log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":"duel_settled_signed","data":{
                    "duel_id":duel_id,"winner":winner,"riddle_id":rounds[0].riddle.id,"riddle_hash":committed,"level_a":pin.level_a,"level_b":pin.level_b,
                    "rule":rule,"minds":minds,"decided_by":"estimate","decided_in":r,"rounds":logs,
                    "estimate":{"moods":moods,"by":how,"a":q(&e.question_a, ia, ta, ga, &ca),"b":q(&e.question_b, ib, tb, gb, &cb)}}}));
                let line = signed::estimate_line(won, how, (&names.0, &names.1), (ta, ga), (tb, gb));
                return self.settle(duel_id, committed, None, winner, signed::byte_cut(&line, 200));
            }
            require!(estimate.is_none(), "The rounds decided the duel: pass no estimate round");
            let winner = winner_of(pick);
            log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":"duel_settled_signed","data":{
                "duel_id":duel_id,"winner":winner,"riddle_id":rounds[0].riddle.id,"riddle_hash":committed,"level_a":pin.level_a,"level_b":pin.level_b,
                "rule":rule,"minds":minds,"decided_by":by.name(),"decided_in":decided_in,"rounds":logs}}));
            let line = signed::rounds_line_as(pick, by, decided_in, (&names.0, &names.1), personal);
            return self.settle(duel_id, committed, None, winner, signed::byte_cut(&format!("{} {}", line, why), 200));
        }
        let (ans_a, ca) = signed::check_answer(&sa, &answer_a, &label, &duel.pet_a, &riddle.text).unwrap_or_else(|e| env::panic_str(&format!("Pet A: {}", e)));
        let (ans_b, cb) = signed::check_answer(&sb, &answer_b, &label, &duel.pet_b, &riddle.text).unwrap_or_else(|e| env::panic_str(&format!("Pet B: {}", e)));
        let (winner, reason) = if rule == Some(RULE_COIN) {
            // the duel judge, coin-toss rule (duels accepted before sudden death): the seed sets the
            // reading order and breaks a tie (the riddle check above already required the draw)
            let seed = side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id).map(|d| seed_of(&d)).unwrap_or_else(|| env::panic_str("Draw the duel's riddle first (draw_duel_riddle)"));
            let b_first = signed::seed_bit(&seed, "order");
            let tie_to_b = signed::seed_bit(&seed, "tie");
            let ((p1, r1), (p2, r2)) = if b_first { ((&duel.pet_b, &ans_b), (&duel.pet_a, &ans_a)) } else { ((&duel.pet_a, &ans_a), (&duel.pet_b, &ans_b)) };
            let (c1, c2, why, cv) = signed::check_judge(&sr, &verdict, &label, &riddle, p1, r1, p2, r2).unwrap_or_else(|e| env::panic_str(&format!("Judge: {}", e)));
            let (correct_a, correct_b) = if b_first { (c2, c1) } else { (c1, c2) };
            let (pick, by) = signed::decide(correct_a, correct_b, tie_to_b);
            let winner = winner_of(pick);
            log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":"duel_settled_signed","data":{
                "duel_id":duel_id,"winner":winner,"riddle_id":riddle.id,"riddle_hash":committed,"level_a":pin.level_a,"level_b":pin.level_b,
                "rule":2,"order":if b_first { "b_first" } else { "a_first" },"correct_a":correct_a,"correct_b":correct_b,
                "tiebreak":(by == signed::Decided::Tiebreak).then_some(if tie_to_b { "b" } else { "a" }),"decided_by":by.name(),
                "answer_a":ca.log(),"answer_b":cb.log(),"verdict":cv.log()}}));
            let said = match by {
                signed::Decided::OnlyCorrect => format!("Only pet {} was right.", if pick == signed::Pick::A { &duel.pet_a } else { &duel.pet_b }),
                signed::Decided::Tiebreak => format!("Both right; the draw picked pet {}.", if pick == signed::Pick::A { &duel.pet_a } else { &duel.pet_b }),
                _ => "Neither was right; stakes back.".to_string(),
            };
            (winner, format!("{} {}", said, why))
        } else {
            let (pick, reason, cv) = signed::check_match(&sr, &verdict, &label, &duel.pet_a, &duel.pet_b, &riddle, &ans_a, &ans_b).unwrap_or_else(|e| env::panic_str(&format!("Referee: {}", e)));
            let winner = winner_of(pick);
            log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-arena","version":"1.0.0","event":"duel_settled_signed","data":{
                "duel_id":duel_id,"winner":winner,"riddle_id":riddle.id,"riddle_hash":committed,"level_a":pin.level_a,"level_b":pin.level_b,
                "answer_a":ca.log(),"answer_b":cb.log(),"verdict":cv.log()}}));
            (winner, reason)
        };
        self.settle(duel_id, committed, None, winner, signed::byte_cut(&reason, 200))
    }

    fn settle(&mut self, duel_id: DuelId, riddle_hash: String, referee: Option<PetId>, winner: Winner, reason: String) -> PromiseOrValue<bool> {
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Accepted, "Duel is not accepted");
        duel.status = DuelStatus::Settled;
        duel.riddle_hash = Some(riddle_hash);
        duel.referee = referee.clone();
        duel.winner = Some(winner);
        duel.reason = Some(reason);
        let (a, b, stake) = (duel.pet_a.clone(), duel.pet_b.clone(), duel.stake.0);
        // the fee the duel was made under; duels from before the snapshot were made at 5%
        let bps = side_get::<u64, u16>(StorageKey::DuelFee, &duel_id).unwrap_or(OLD_REFEREE_BPS);
        let fee_each = stake * bps as u128 / BPS;
        let referee_target = match &referee {
            Some(r) => PayTo::Pet { pet_id: r.clone(), reason: "referee".into() },
            None => PayTo::Treasury,
        };
        let (win, lose) = match winner {
            Winner::A => (a, b),
            Winner::B => (b, a),
            Winner::Draw => {
                let legs = vec![
                    Leg { duel_id, what: "draw: stake back".into(), from_pet: a, amount: U128(stake), to: None },
                    Leg { duel_id, what: "draw: stake back".into(), from_pet: b, amount: U128(stake), to: None },
                ];
                return PromiseOrValue::Promise(self.pay_legs(duel_id, legs, None));
            }
        };
        // Winner: own stake back; loser's stake minus the fee; fee to the referee.
        let legs = vec![
            Leg { duel_id, what: "winner: stake back".into(), from_pet: win.clone(), amount: U128(stake), to: None },
            Leg {
                duel_id,
                what: "winner: the loser's stake".into(),
                from_pet: lose.clone(),
                amount: U128(stake - fee_each),
                to: Some(PayTo::Pet { pet_id: win, reason: "duel_win".into() }),
            },
            Leg { duel_id, what: "referee fee".into(), from_pet: lose.clone(), amount: U128(fee_each), to: Some(referee_target) },
        ];
        let record = self.pets().record(lose, "duel_loss".into(), None);
        PromiseOrValue::Promise(self.pay_legs(duel_id, legs, Some(record)))
    }

    /// Every leg runs at once; one callback reads each leg's result and keeps the failed ones as
    /// owed legs anyone can retry. The duel counts as in flight (not prunable) until then.
    fn pay_legs(&mut self, duel_id: DuelId, legs: Vec<Leg>, extra: Option<Promise>) -> Promise {
        side_set(StorageKey::DuelsInFlight, duel_id, true);
        stamp(StorageKey::DuelEndedAt, duel_id);
        stamp(StorageKey::SettledAt, duel_id);
        // settle_duel and cancel_accepted both come here, once, as the duel leaves Accepted
        count_accepted(duel_id, false);
        let mut p = self.leg(&legs[0]);
        for l in &legs[1..] {
            p = p.and(self.leg(l));
        }
        if let Some(x) = extra {
            p = p.and(x);
        }
        p.then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_legs(duel_id, legs))
    }

    fn leg(&self, l: &Leg) -> Promise {
        match &l.to {
            None => self.pets().unlock(l.from_pet.clone(), l.amount),
            Some(to) => self.pets().pay_from_locked(l.from_pet.clone(), l.amount, to.clone()),
        }
    }

    /// Borsh arguments, here and in on_leg_retried: no JSON parser for legs in the contract.
    #[private]
    pub fn on_legs(&mut self, #[serializer(borsh)] duel_id: DuelId, #[serializer(borsh)] legs: Vec<Leg>) {
        side_del(StorageKey::DuelsInFlight, &duel_id);
        let n = env::promise_results_count();
        for (i, l) in legs.into_iter().enumerate() {
            let failed = (i as u64) < n && matches!(env::promise_result_checked(i as u64, 64), Err(PromiseError::Failed));
            if failed {
                self.owe_leg(None, l);
            }
        }
        // the duel can grow no more (its failed legs are written above): its reservation goes
        release(T_RESERVE_FROM, duel_id, DUEL_RESERVE);
    }

    fn owe_leg(&mut self, id: Option<u64>, l: Leg) {
        let id = id.unwrap_or_else(|| {
            let id = total(T_NEXT_LEG).max(1);
            set_total(T_NEXT_LEG, id + 1);
            id as u64
        });
        log!("duel {} leg {} failed ({}, {} from pet {}); retry_leg({}) re-issues it", l.duel_id, id, l.what, l.amount.0, l.from_pet, id);
        side_set(StorageKey::OwedLegs, id, l);
    }

    /// Anyone: re-issue a settlement leg that failed. The leg leaves the owed list before it is sent
    /// and comes back only if it fails again, so a leg can succeed at most once.
    pub fn retry_leg(&mut self, leg_id: u64) -> Promise {
        let l: Leg = side_get(StorageKey::OwedLegs, &leg_id).expect("No such owed leg");
        side_del(StorageKey::OwedLegs, &leg_id);
        self.leg(&l).then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_leg_retried(leg_id, l))
    }

    #[private]
    pub fn on_leg_retried(&mut self, #[serializer(borsh)] leg_id: u64, #[serializer(borsh)] leg: Leg, #[callback_result] done: Result<(), PromiseError>) -> bool {
        if done.is_err() {
            self.owe_leg(Some(leg_id), leg);
            return false;
        }
        log!("duel {} leg {} paid on retry", leg.duel_id, leg_id);
        true
    }

    pub fn owed_leg(&self, leg_id: u64) -> Option<Leg> {
        side_get(StorageKey::OwedLegs, &leg_id)
    }

    /// Owed legs with ids from `from_id`, scanning at most `limit` ids (legs are kept by id).
    pub fn owed_legs(&self, from_id: Option<u64>, limit: Option<u32>) -> Vec<(u64, Leg)> {
        let end = total(T_NEXT_LEG) as u64;
        let from = from_id.unwrap_or(1).max(1);
        let to = end.min(from + limit.unwrap_or(50).min(200) as u64);
        (from..to).filter_map(|id| side_get(StorageKey::OwedLegs, &id).map(|l| (id, l))).collect()
    }

    pub fn get_duel(&self, duel_id: DuelId) -> Option<DuelView> {
        // a drawn duel's result is fixed once its riddle is drawn (both pets answer at temperature 0), so it
        // counts as settled from the draw: an Odds market that closed after it voids, as for any duel
        // settled before its close
        let drawn = side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id).and_then(|d| d.drawn_at);
        self.duels.get(&duel_id).map(|d| DuelView { duel: d.clone(), settled_at: side_get::<u64, u64>(StorageKey::SettledAt, &duel_id).map(|t| U64(drawn.map_or(t, |x| x.min(t)))) })
    }

    /// Bytes held back for open duels and jobs, accepted duels waiting for a verdict, and sale
    /// prices in flight (for the admin page).
    pub fn get_reserves(&self) -> (U64, U64, U128) {
        (U64(total(T_RESERVED) as u64), U64(total(T_ACCEPTED) as u64), U128(total(T_SALES)))
    }

    pub fn open_duels(&self, limit: Option<u32>) -> Vec<Duel> {
        self.open_ids
            .iter()
            .filter_map(|id| self.duels.get(id).cloned())
            .filter(|d| d.status == DuelStatus::Open)
            .take(limit.unwrap_or(20).min(100) as usize)
            .collect()
    }

    pub fn duels_for_pet(&self, pet_id: PetId, limit: Option<u32>) -> Vec<Duel> {
        self.duels_by_pet
            .get(&pet_id)
            .map(|ids| ids.iter().rev().filter_map(|id| self.duels.get(id).cloned()).take(limit.unwrap_or(20).min(100) as usize).collect())
            .unwrap_or_default()
    }

    // =================================================================== jobs

    /// Post a job with the bounty attached. Escrowed here until accepted or refunded.
    /// Attach the bounty plus `JOB_POST_FEE`: the fee stays with the arena to pay for the job's own
    /// storage, so posting (even posting and cancelling) can never fill the arena's room for duels,
    /// jobs and listings; the bounty itself still comes back in full on a refund (audit 27 Oct).
    ///
    /// A "feed_daily" job (an errand) also takes `feed`: the sitter pet assigned to it feeds
    /// `target_pet` `per_feed` once a day for `days` days (`run_feed`) and is tipped `tip` a day.
    /// Attach exactly (per_feed + tip) × days plus `JOB_POST_FEE`; that bounty is the escrow.
    #[payable]
    pub fn post_job(&mut self, kind: String, brief_hash: String, feed: Option<FeedArgs>) -> Job {
        let attached = env::attached_deposit().as_yoctonear();
        let bounty = if kind == FEED_KIND {
            let f = feed.as_ref().unwrap_or_else(|| env::panic_str("A feed_daily job takes feed: { target_pet, per_feed, days, tip }"));
            assert_pet_id(&f.target_pet);
            require!((1..=MAX_FEED_DAYS).contains(&f.days), "days is 1 to 30");
            require!(f.per_feed.0 >= MIN_FEED, "per_feed is at least 0.001 NEAR");
            let bounty = f.per_feed.0.checked_add(f.tip.0).and_then(|d| d.checked_mul(f.days as u128)).unwrap_or_else(|| env::panic_str("Too much"));
            // the same floor as any job: a day's errand can't buy a job done (and its XP) for 0.001 NEAR (audit 2 Nov)
            require!(bounty >= MIN_AMOUNT, "An errand is at least 0.01 NEAR all told: (per_feed + tip) × days");
            require!(bounty.checked_add(JOB_POST_FEE) == Some(attached), "Attach exactly (per_feed + tip) × days, plus 0.01 NEAR for the job's storage");
            bounty
        } else {
            require!(feed.is_none(), "Only a feed_daily job takes feed");
            require!(attached >= MIN_AMOUNT + JOB_POST_FEE, "Attach a bounty of at least 0.01 NEAR, plus 0.01 NEAR for the job's storage");
            require!(["naming", "summary", "writing"].contains(&kind.as_str()), "Unknown job kind");
            attached - JOB_POST_FEE
        };
        assert_short(&brief_hash, 128, "brief_hash");
        let id = self.next_job;
        self.next_job += 1;
        let job = Job {
            id,
            poster: env::predecessor_account_id(),
            kind,
            brief_hash,
            bounty: U128(bounty),
            status: JobStatus::Open,
            applicants: vec![],
            assigned: None,
            output_hash: None,
            revisions: 0,
            rating: None,
            created_at: env::block_timestamp(),
        };
        self.shift_escrow(bounty, 0);
        self.jobs.insert(id, job.clone());
        side_set(StorageKey::JobFee, id, self.config.job_fee_bps);
        if let Some(f) = feed {
            side_set(StorageKey::FeedJobs, id, FeedJob { target_pet: f.target_pet, per_feed: f.per_feed.0, tip: f.tip.0, days: f.days, fed: 0, last_at: 0 });
        }
        if total(T_JOB_RESERVE_FROM) == 0 {
            set_total(T_JOB_RESERVE_FROM, id as u128);
        }
        set_total(T_RESERVED, total(T_RESERVED) + JOB_RESERVE);
        self.assert_room();
        job
    }

    /// A pet's owner applies. Ownership is checked on the pets contract.
    pub fn apply(&mut self, job_id: JobId, pet_id: PetId) -> Promise {
        assert_pet_id(&pet_id);
        let job = self.jobs.get(&job_id).expect("No such job");
        require!(job.status == JobStatus::Open, "Job is not open");
        require!(!job.applicants.contains(&pet_id), "Already applied");
        require!(job.applicants.len() < MAX_APPLICANTS, "This job has enough applicants");
        // the applicant's owner is the caller (checked next): a poster's own pet can't take the job,
        // or the job board becomes an XP and fee mill
        require!(job.poster != env::predecessor_account_id(), "You can't hire your own pet");
        if let Some(f) = side_get::<u64, FeedJob>(StorageKey::FeedJobs, &job_id) {
            require!(f.target_pet != pet_id, "A pet can't be hired to feed itself");
        }
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .is_owner(pet_id.clone(), env::predecessor_account_id())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_apply_checked(job_id, pet_id))
    }

    #[private]
    pub fn on_apply_checked(
        &mut self,
        job_id: JobId,
        pet_id: PetId,
        #[callback_result] is_owner: Result<bool, PromiseError>,
    ) -> bool {
        let ok = is_owner.unwrap_or(false);
        if ok {
            let job = self.jobs.get_mut(&job_id).expect("No such job");
            if job.status == JobStatus::Open && !job.applicants.contains(&pet_id) && job.applicants.len() < MAX_APPLICANTS {
                job.applicants.push(pet_id);
                self.assert_room();
            }
        }
        ok
    }

    /// Poster drops an applicant, so nobody can block a job by filling its list.
    pub fn remove_applicant(&mut self, job_id: JobId, pet_id: PetId) {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        require!(job.status == JobStatus::Open, "Job is not open");
        job.applicants.retain(|p| p != &pet_id);
    }

    /// Poster picks an applicant.
    pub fn assign(&mut self, job_id: JobId, pet_id: PetId) {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        require!(job.status == JobStatus::Open, "Job is not open");
        require!(job.applicants.contains(&pet_id), "That pet did not apply");
        // an errand fed with no sitter: today's feed must land first, or its tip would go to the new sitter
        require!(!in_flight(StorageKey::JobsInFlight, job_id), "Today's feed is still on its way; assign in a moment");
        job.assigned = Some(pet_id);
        job.status = JobStatus::Assigned;
        stamp(StorageKey::AssignedAt, job_id);
    }

    /// Brain only: the assigned pet delivered. The text lives off-chain; its hash lives here.
    pub fn deliver(&mut self, job_id: JobId, output_hash: String) {
        self.assert_brain();
        assert_short(&output_hash, 128, "output_hash");
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        not_feed(job);
        require!(job.status == JobStatus::Assigned, "Job is not assigned");
        job.output_hash = Some(output_hash);
        job.status = JobStatus::Delivered;
        stamp(StorageKey::DeliveredAt, job_id);
    }

    /// Poster accepts and rates. Bounty minus the arena fee is credited to the pet.
    pub fn accept(&mut self, job_id: JobId, rating: u8) -> Promise {
        require!((1..=5).contains(&rating), "Rating is 1 to 5");
        let job = self.jobs.get(&job_id).expect("No such job");
        not_feed(job);
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        require!(job.status == JobStatus::Delivered, "Nothing delivered yet");
        // the bounty leaves escrow as it leaves with the credit; a failed credit puts it back
        self.shift_escrow(0, job.bounty.0);
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        job.status = JobStatus::Accepted;
        job.rating = Some(rating);
        let pet = job.assigned.clone().expect("No pet assigned");
        let (fee, pay) = job_split(job_id, job.bounty.0);
        require!(self.solvent(pay, 0), "The arena would not cover what it owes after this payment");
        side_set(StorageKey::JobsInFlight, job_id, true);
        // the fee is booked, and the rating recorded, only once the pet has actually been paid
        self.pets()
            .with_attached_deposit(NearToken::from_yoctonear(pay))
            .credit(pet, format!("job:{}", job_id))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_credited(job_id, U128(fee), Some(rating)))
    }

    /// Poster rejects. The first rejection asks for one revision; the second refunds.
    pub fn reject(&mut self, job_id: JobId) -> Option<Promise> {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        not_feed(job);
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        require!(job.status == JobStatus::Delivered, "Nothing delivered yet");
        if job.revisions == 0 {
            job.revisions = 1;
            job.status = JobStatus::Assigned;
            job.output_hash = None;
            stamp(StorageKey::AssignedAt, job_id);
            None
        } else {
            Some(self.refund(job_id))
        }
    }

    /// Mark the job refunded before any NEAR leaves, so a second cancel or reject in the same
    /// block finds it already refunding and is refused. A failed transfer puts the old status back.
    fn refund(&mut self, job_id: JobId) -> Promise {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        let was = job.status;
        job.status = JobStatus::Refunded;
        let (poster, bounty) = (job.poster.clone(), job.bounty.0);
        // a Refunded job's bounty still counts as owed, and this transfer is what pays it off
        require!(self.solvent(bounty, bounty), "The arena would not cover what it owes after this refund");
        side_set(StorageKey::JobsInFlight, job_id, true);
        Promise::new(poster)
            .transfer(NearToken::from_yoctonear(bounty))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_refunded(job_id, was))
    }

    #[private]
    pub fn on_refunded(&mut self, job_id: JobId, was: JobStatus, #[callback_result] sent: Result<(), PromiseError>) {
        side_del(StorageKey::JobsInFlight, &job_id);
        if sent.is_ok() {
            if let Some(job) = self.jobs.get(&job_id) {
                self.shift_escrow(0, job.bounty.0);
            }
            self.jobs.remove(&job_id);
            unstamp(job_id);
            release(T_JOB_RESERVE_FROM, job_id, JOB_RESERVE);
            log!("job {} refunded and cleared", job_id);
        } else if let Some(job) = self.jobs.get_mut(&job_id) {
            job.status = was;
            log!("job {} refund failed; the bounty stays escrowed, try again", job_id);
        }
    }

    #[private]
    pub fn on_credited(&mut self, job_id: JobId, fee: U128, rating: Option<u8>, #[callback_result] credited: Result<near_sdk::serde_json::Value, PromiseError>) -> PromiseOrValue<()> {
        side_del(StorageKey::JobsInFlight, &job_id);
        if credited.is_err() {
            // the attached pay came back to this account; put the job back so the poster can accept
            // again (or, if the pet was retired, reject twice for a refund)
            if let Some(bounty) = self.jobs.get(&job_id).map(|j| j.bounty.0) {
                self.shift_escrow(bounty, 0);
                self.jobs.get_mut(&job_id).expect("No such job").status = JobStatus::Delivered;
            }
            log!("job {} payment failed; delivered again, accept to retry", job_id);
            return PromiseOrValue::Value(());
        }
        self.fees += fee.0;
        stamp(StorageKey::JobEndedAt, job_id);
        // paid: an accepted job is final and grows no more
        release(T_JOB_RESERVE_FROM, job_id, JOB_RESERVE);
        match (rating, self.jobs.get(&job_id).and_then(|j| j.assigned.clone())) {
            (Some(r), Some(pet)) => PromiseOrValue::Promise(self.pets().record(pet, "job_rated".into(), Some(r))),
            _ => PromiseOrValue::Value(()),
        }
    }

    /// Poster cancels an open job and gets the bounty back. An assigned job that nobody delivered
    /// for three days can be cancelled too, so a bounty is never stuck. Anyone may close an open
    /// job (no worker assigned) after 14 days: the bounty goes back to the poster all the same.
    ///
    /// A feed_daily job's poster may cancel it any time while it runs (open or assigned, not while a
    /// day's feed or tip is moving): the days not yet fed come back, (per_feed + tip) × (days − fed).
    pub fn cancel_job(&mut self, job_id: JobId) -> Promise {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        if job.kind == FEED_KIND && job.poster == env::predecessor_account_id() {
            require!(matches!(job.status, JobStatus::Open | JobStatus::Assigned), "This errand has ended");
            require!(!in_flight(StorageKey::JobsInFlight, job_id), "Today's feed is still on its way; cancel in a moment");
            log!("errand {} cancelled; {} comes back to the poster", job_id, job.bounty.0);
            return self.refund(job_id);
        }
        if job.poster != env::predecessor_account_id() {
            // an errand fed with no sitter is running, not stale, however long it stays open
            let never_fed = job.kind != FEED_KIND || side_get::<u64, FeedJob>(StorageKey::FeedJobs, &job_id).is_some_and(|f| f.fed == 0);
            let stale = job.status == JobStatus::Open && never_fed && env::block_timestamp().saturating_sub(job.created_at) >= OPEN_JOB_TTL_NS;
            require!(stale, "Not your job (anyone may close an open job after 14 days)");
            log!("job {} closed after 14 days open; the bounty goes back to the poster", job_id);
            return self.refund(job_id);
        }
        let assigned_at = stamp_of(StorageKey::AssignedAt, job_id, job.created_at);
        let stale = job.status == JobStatus::Assigned && env::block_timestamp().saturating_sub(assigned_at) >= 3 * DAY_NS;
        require!(job.status == JobStatus::Open || stale, "Only open jobs, or jobs assigned three days ago and still not delivered, can be cancelled");
        self.refund(job_id)
    }

    /// The worker's owner may claim a delivered job the poster has ignored for a week: paid, unrated.
    pub fn claim_job(&mut self, job_id: JobId) -> Promise {
        let job = self.jobs.get(&job_id).expect("No such job");
        not_feed(job);
        require!(job.status == JobStatus::Delivered, "Nothing delivered yet");
        let delivered_at = stamp_of(StorageKey::DeliveredAt, job_id, job.created_at);
        require!(env::block_timestamp().saturating_sub(delivered_at) >= 7 * DAY_NS, "Give the poster a week after delivery first");
        let pet = job.assigned.clone().expect("No pet assigned");
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .is_owner(pet, env::predecessor_account_id())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_claim_checked(job_id))
    }

    #[private]
    pub fn on_claim_checked(&mut self, job_id: JobId, #[callback_result] is_owner: Result<bool, PromiseError>) -> PromiseOrValue<bool> {
        if !is_owner.unwrap_or(false) {
            log!("claim of job {} refused: not the worker's owner", job_id);
            return PromiseOrValue::Value(false);
        }
        let job = self.jobs.get(&job_id).expect("No such job");
        if job.status != JobStatus::Delivered {
            return PromiseOrValue::Value(false);
        }
        let pet = job.assigned.clone().expect("No pet assigned");
        let bounty = job.bounty.0;
        let (fee, pay) = job_split(job_id, bounty);
        // the job is still delivered here, so its bounty is still in what is owed: this payment
        // pays it off (as in accept, where the status changes first)
        if !self.solvent(pay, bounty) {
            log!("claim of job {} refused: the arena would not cover what it owes", job_id);
            return PromiseOrValue::Value(false);
        }
        self.shift_escrow(0, bounty);
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        job.status = JobStatus::Accepted;
        side_set(StorageKey::JobsInFlight, job_id, true);
        PromiseOrValue::Promise(
            self.pets()
                .with_attached_deposit(NearToken::from_yoctonear(pay))
                .credit(pet, format!("job:{}", job_id))
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_credited(job_id, U128(fee), None)),
        )
    }

    /// A job, with a feed_daily job's schedule and progress under `feed`.
    pub fn get_job(&self, job_id: JobId) -> Option<JobView> {
        self.jobs.get(&job_id).map(|j| JobView { job: j.clone(), feed: feed_view(job_id) })
    }

    // ---------------------------------------------------------------- errands

    /// The sitter pet's owner, or the brain (the town clock): run the next day of an assigned
    /// feed_daily job. The arena feeds `target_pet` `per_feed` from escrow (pets.feed), and once
    /// that lands credits the sitter the day's tip (less the job fee). The first day may run any time
    /// after assign, each later one 24 hours (less 5 minutes) after the last.
    ///
    /// Ordering and failures: the feed goes first. If it fails, its NEAR comes back, nothing moves and
    /// the day can be run again. Once it lands the day counts; then the tip is credited, and a credit
    /// that fails is kept as owed to the sitter (`retry_tip`), never lost. The last day ends the job
    /// (accepted, unrated) and its credit counts the job done on the sitter. 150 Tgas (100 for the brain).
    ///
    /// An errand needs no sitter (2 Nov: "sponsor a pet's meals"). While it is open, with no sitter
    /// assigned, the brain and the poster may run its days (100 Tgas, no owner check): the feed goes
    /// as above, and the day's tip goes back to the poster with it instead of to a sitter (no fee,
    /// no job done for anyone). The first day may run any time after the post. A sitter assigned
    /// later takes the tips from then on. The last day ends the job accepted, as with a sitter.
    pub fn run_feed(&mut self, job_id: JobId) -> Promise {
        if let Some(why) = self.feed_unready(job_id) {
            env::panic_str(&why);
        }
        if env::predecessor_account_id() == self.config.brain {
            return self.start_feed(job_id);
        }
        let job = self.jobs.get(&job_id).expect("No such job");
        let Some(sitter) = job.assigned.clone() else {
            require!(job.poster == env::predecessor_account_id(), "Only the poster (or the brain) feeds an errand that has no sitter");
            return self.start_feed(job_id);
        };
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .is_owner(sitter, env::predecessor_account_id())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_RUN_CHECKED).on_run_checked(job_id))
    }

    #[private]
    pub fn on_run_checked(&mut self, job_id: JobId, #[callback_result] is_owner: Result<bool, PromiseError>) -> PromiseOrValue<bool> {
        if !is_owner.unwrap_or(false) {
            log!("run_feed of job {} refused: not the sitter's owner", job_id);
            return PromiseOrValue::Value(false);
        }
        if let Some(why) = self.feed_unready(job_id) {
            log!("run_feed of job {} refused: {}", job_id, why);
            return PromiseOrValue::Value(false);
        }
        PromiseOrValue::Promise(self.start_feed(job_id))
    }

    /// Why the next day of this errand can't run now (None: it can).
    fn feed_unready(&self, job_id: JobId) -> Option<String> {
        let Some(job) = self.jobs.get(&job_id) else { return Some("No such job".into()) };
        let Some(f) = side_get::<u64, FeedJob>(StorageKey::FeedJobs, &job_id) else { return Some("Not a feed_daily job".into()) };
        if !matches!(job.status, JobStatus::Open | JobStatus::Assigned) || f.fed >= f.days {
            return Some("This errand has ended".into());
        }
        if in_flight(StorageKey::JobsInFlight, job_id) {
            return Some("Today's feed is already on its way".into());
        }
        if let Some(at) = next_feed_at(&f) {
            if env::block_timestamp() < at {
                return Some(format!("Too early: one feed a day, the next from {}", at));
            }
        }
        // the feed leaves with per_feed, which escrow holds for it
        (!self.solvent(f.per_feed, f.per_feed)).then(|| "The arena would not cover what it owes after this feed".into())
    }

    /// The feed's NEAR leaves escrow as it leaves with the feed; a failed feed puts it back.
    fn start_feed(&mut self, job_id: JobId) -> Promise {
        let f: FeedJob = side_get(StorageKey::FeedJobs, &job_id).expect("Not a feed_daily job");
        self.shift_escrow(0, f.per_feed);
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        job.bounty = U128(job.bounty.0 - f.per_feed);
        // the marker carries the time it was set, so `unstick_job` can tell a day has passed
        stamp(StorageKey::JobsInFlight, job_id);
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_FEED)
            .with_attached_deposit(NearToken::from_yoctonear(f.per_feed))
            .feed(f.target_pet)
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_FEED_DONE).on_feed_done(job_id))
    }

    /// The feed's result is read raw: only a failure counts (a pet view too long to read means it fed).
    #[private]
    pub fn on_feed_done(&mut self, job_id: JobId) -> PromiseOrValue<bool> {
        // only the callback of a feed this contract sent finds the job in flight
        if !in_flight(StorageKey::JobsInFlight, job_id) {
            return PromiseOrValue::Value(false);
        }
        side_del(StorageKey::JobsInFlight, &job_id);
        let fed = env::promise_results_count() > 0 && !matches!(env::promise_result_checked(0, 16), Err(PromiseError::Failed));
        // the job can't have gone while the feed was in flight: cancel waits for it
        let (Some(mut f), Some(job)) = (side_get::<u64, FeedJob>(StorageKey::FeedJobs, &job_id), self.jobs.get(&job_id)) else {
            return PromiseOrValue::Value(false);
        };
        if !fed {
            self.shift_escrow(f.per_feed, 0);
            let job = self.jobs.get_mut(&job_id).expect("No such job");
            job.bounty = U128(job.bounty.0 + f.per_feed);
            log!("errand {} day {} feed failed; nothing moved, run_feed again", job_id, f.fed + 1);
            return PromiseOrValue::Value(false);
        }
        let (sitter, poster) = (job.assigned.clone(), job.poster.clone());
        f.fed += 1;
        f.last_at = env::block_timestamp();
        let last = f.fed >= f.days;
        side_set(StorageKey::FeedJobs, job_id, f.clone());
        // the day's tip leaves escrow with its credit (or into the owed tips, if that fails)
        self.shift_escrow(0, f.tip);
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        job.bounty = U128(job.bounty.0.saturating_sub(f.tip));
        if last {
            job.status = JobStatus::Accepted;
            stamp(StorageKey::JobEndedAt, job_id);
        }
        log!("{}", serde_json_event("feed_done", near_sdk::serde_json::json!({"job_id":U64(job_id),"n":f.fed,"target_pet":f.target_pet,"sitter":sitter})));
        let Some(sitter) = sitter else {
            // no sitter: the day's tip goes back to the poster (no fee), and the last day just ends it
            if last {
                release(T_JOB_RESERVE_FROM, job_id, JOB_RESERVE);
            }
            if f.tip > 0 {
                log!("errand {} day {} fed with no sitter; the day's tip ({}) goes back to the poster", job_id, f.fed, f.tip);
            }
            return match self.send(poster, f.tip) {
                PromiseOrValue::Promise(p) => PromiseOrValue::Promise(p),
                PromiseOrValue::Value(()) => PromiseOrValue::Value(true),
            };
        };
        let (fee, pay) = job_split(job_id, f.tip);
        if !last && f.tip == 0 {
            return PromiseOrValue::Value(true);
        }
        // the last day always credits (0 with no tip): that credit counts the job done on the sitter
        self.credit_tip(job_id, OwedTip { pet: sitter, poster, pay, fee, last, since: env::block_timestamp() }, true)
    }

    /// `first`: the day's own credit, not a retry (the last day's first outcome gives the job's
    /// storage reservation back, once).
    fn credit_tip(&mut self, job_id: JobId, t: OwedTip, first: bool) -> PromiseOrValue<bool> {
        if !self.solvent(t.pay, 0) {
            log!("errand {} tip held as owed: the arena would not cover what it owes", job_id);
            self.owe_tip(job_id, t, first);
            return PromiseOrValue::Value(true);
        }
        stamp(StorageKey::JobsInFlight, job_id);
        // only the last day's reason starts with "job": the pets contract counts one job done per errand
        let reason = if t.last { format!("job:feed:{}", job_id) } else { format!("errand:feed:{}", job_id) };
        PromiseOrValue::Promise(
            self.pets()
                .with_attached_deposit(NearToken::from_yoctonear(t.pay))
                .credit(t.pet.clone(), reason)
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_tip_credited(job_id, t, first)),
        )
    }

    #[private]
    pub fn on_tip_credited(&mut self, #[serializer(borsh)] job_id: JobId, #[serializer(borsh)] t: OwedTip, #[serializer(borsh)] first: bool) -> bool {
        if !in_flight(StorageKey::JobsInFlight, job_id) {
            return false;
        }
        side_del(StorageKey::JobsInFlight, &job_id);
        let ok = env::promise_results_count() > 0 && !matches!(env::promise_result_checked(0, 16), Err(PromiseError::Failed));
        if !ok {
            log!("errand {} tip credit failed; it is owed, retry_tip({}) re-issues it", job_id, job_id);
            self.owe_tip(job_id, t, first);
            return false;
        }
        self.fees += t.fee;
        if t.last && first {
            // the errand can grow no more
            release(T_JOB_RESERVE_FROM, job_id, JOB_RESERVE);
        }
        true
    }

    /// A tip that left escrow but was not credited stays owed (counted, so never spent), by job.
    fn owe_tip(&mut self, job_id: JobId, t: OwedTip, first: bool) {
        set_total(T_OWED_TIPS, total(T_OWED_TIPS) + t.pay + t.fee);
        if t.last && first {
            release(T_JOB_RESERVE_FROM, job_id, JOB_RESERVE);
        }
        let t = match side_get::<u64, OwedTip>(StorageKey::OwedTips, &job_id) {
            Some(o) => OwedTip { pay: o.pay + t.pay, fee: o.fee + t.fee, last: o.last || t.last, since: o.since.min(t.since), ..t },
            None => t,
        };
        side_set(StorageKey::OwedTips, job_id, t);
    }

    /// Anyone: credit the sitter an errand's tips whose credit failed. The tips leave the owed list
    /// before they are sent and come back only if the credit fails again. Tips still owed 30 days
    /// on (the sitter retired, say) the poster may take back instead.
    pub fn retry_tip(&mut self, job_id: JobId) -> PromiseOrValue<bool> {
        let t: OwedTip = side_get(StorageKey::OwedTips, &job_id).expect("No tip is owed for that job");
        require!(!in_flight(StorageKey::JobsInFlight, job_id), "This job's payment is still moving");
        side_del(StorageKey::OwedTips, &job_id);
        set_total(T_OWED_TIPS, total(T_OWED_TIPS).saturating_sub(t.pay + t.fee));
        if env::predecessor_account_id() == t.poster && env::block_timestamp() >= t.since + PRUNE_AFTER_NS {
            log!("errand {} tips owed for 30 days go back to the poster", job_id);
            match self.send(t.poster, t.pay + t.fee) {
                PromiseOrValue::Promise(p) => PromiseOrValue::Promise(p),
                PromiseOrValue::Value(()) => PromiseOrValue::Value(true),
            }
        } else {
            self.credit_tip(job_id, t, false)
        }
    }

    /// Admin, with 1 yoctoNEAR: an errand whose feed or tip callback never came back (it ran out of
    /// gas, say) sits assigned and in flight for good: run_feed, cancel_job, retry_tip and prune_job
    /// all wait for it, and the poster's escrow with them. After a day, this clears the in-flight
    /// marker and nothing else. The day that was on its way does not count (`fed` is unchanged) and
    /// no balance moves: its feed already left escrow with the promise, and whether the pets contract
    /// took it or sent it back, the arena's own books are what they are. The poster may then cancel
    /// for the days left, or the day may be run again. A callback that lands late finds the job not
    /// in flight and does nothing (`on_feed_done`, `on_tip_credited`).
    #[payable]
    pub fn unstick_job(&mut self, job_id: JobId) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        let job = self.jobs.get(&job_id).expect("No such job");
        require!(job.kind == FEED_KIND && matches!(job.status, JobStatus::Open | JobStatus::Assigned), "Only a running errand can be stuck");
        require!(in_flight(StorageKey::JobsInFlight, job_id), "Nothing of this job's is moving");
        let f: FeedJob = side_get(StorageKey::FeedJobs, &job_id).expect("Not a feed_daily job");
        // a marker set before this release holds a bool: the day then counts from the last thing known
        let since = in_flight_since(job_id).unwrap_or_else(|| stamp_of(StorageKey::AssignedAt, job_id, job.created_at).max(f.last_at));
        require!(env::block_timestamp().saturating_sub(since) >= DAY_NS, "Give the callback a day first");
        side_del(StorageKey::JobsInFlight, &job_id);
        log!("{}", serde_json_event("job_unstuck", near_sdk::serde_json::json!({"job_id":U64(job_id),"since":U64(since),"fed":f.fed})));
    }

    /// Open or assigned feed_daily jobs whose next day may run at `now` (nanoseconds; default the
    /// block's time) and is not already on its way: the town clock calls `run_feed` for each. An open
    /// errand runs with no sitter (its tips go back to the poster day by day).
    pub fn feed_jobs_due(&self, now: Option<U64>) -> Vec<JobId> {
        let now = now.map_or(env::block_timestamp(), |n| n.0);
        self.jobs
            .iter()
            .filter(|(id, j)| matches!(j.status, JobStatus::Open | JobStatus::Assigned) && j.kind == FEED_KIND && !in_flight(StorageKey::JobsInFlight, **id))
            .filter(|(id, _)| side_get::<u64, FeedJob>(StorageKey::FeedJobs, *id).is_some_and(|f| f.fed < f.days && next_feed_at(&f).is_none_or(|at| now >= at)))
            .map(|(id, _)| *id)
            .collect()
    }

    pub fn jobs_by_status(&self, status: JobStatus, limit: Option<u32>) -> Vec<Job> {
        let limit = limit.unwrap_or(20).min(100);
        self.jobs
            .iter()
            .filter(|(_, j)| j.status == status)
            .map(|(_, j)| j.clone())
            .rev()
            .take(limit as usize)
            .collect()
    }

    // ================================================================== market

    /// NEP-178 approval receiver: the owner calls `nft_approve(pet_id, arena, {"price":".."})`
    /// on the pets contract, which calls this. That is the listing.
    pub fn nft_on_approve(&mut self, token_id: PetId, owner_id: AccountId, approval_id: u64, msg: String) {
        require!(env::predecessor_account_id() == self.config.pets, "Only the pets contract");
        let parsed: ListMsg = near_sdk::serde_json::from_str(&msg).expect("msg must be {\"price\":\"..\"}");
        require!(parsed.price.0 > 0, "Price must be positive");
        side_set(StorageKey::ListingFee, token_id.clone(), self.config.sale_fee_bps);
        self.listings.insert(
            token_id.clone(),
            Listing {
                pet_id: token_id,
                seller: owner_id,
                price: parsed.price,
                approval_id,
                listed_at: env::block_timestamp(),
            },
        );
        self.assert_room();
    }

    /// The seller takes a listing down. Anyone else may ask for it to be dropped when the pets
    /// contract no longer backs it: a transfer clears the pet's approvals, and a revoke or a newer
    /// approval changes them, so one check covers a seller who no longer owns the pet and an
    /// approval that is gone. (One method for both keeps the contract small.)
    pub fn unlist(&mut self, pet_id: PetId) -> Option<Promise> {
        let listing = self.listings.get(&pet_id).expect("Not listed");
        if listing.seller == env::predecessor_account_id() {
            self.listings.remove(&pet_id);
            side_del(StorageKey::ListingFee, &pet_id);
            return None;
        }
        let approval_id = listing.approval_id;
        Some(
            self.pets_view("nft_is_approved", format!("{{\"token_id\":\"{}\",\"approved_account_id\":\"{}\",\"approval_id\":{}}}", pet_id, env::current_account_id(), approval_id))
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_delist_checked(pet_id, approval_id)),
        )
    }

    #[private]
    pub fn on_delist_checked(&mut self, #[serializer(borsh)] pet_id: PetId, #[serializer(borsh)] approval_id: u64) -> bool {
        // a clear "no", or a view that failed (the pets contract panics on a pet that was retired or
        // burned), removes it, and only the listing that was checked (not one made since). A listing
        // dropped by mistake costs nothing: the NFT never left the seller, who can list it again.
        // Borsh arguments and a raw read, here and in on_target_checked, keep the contract small.
        let gone = match env::promise_result_checked(0, 8) {
            Ok(b) => b == b"false",
            Err(e) => matches!(e, PromiseError::Failed),
        };
        if !gone || self.listings.get(&pet_id).map(|l| l.approval_id) != Some(approval_id) {
            return false;
        }
        self.listings.remove(&pet_id);
        side_del(StorageKey::ListingFee, &pet_id);
        log!("listing of {} dropped: the arena's approval is gone", pet_id);
        true
    }

    /// Buy a listed pet. Attach the price. The NFT moves first; the seller is paid only
    /// when the transfer succeeds, otherwise the buyer is refunded.
    /// `approval_id` is the listing the buyer saw (audit 27 Oct): a listing re-made since, at the same
    /// price, after the seller emptied the pet's jar or pocket in between, is refused.
    #[payable]
    pub fn buy(&mut self, pet_id: PetId, approval_id: Option<u64>) -> Promise {
        let listing = self.listings.get(&pet_id).expect("Not listed").clone();
        require!(approval_id == Some(listing.approval_id), "The listing changed since you looked: check it and buy again");
        let paid = env::attached_deposit().as_yoctonear();
        require!(paid == listing.price.0, "Attach exactly the price");
        let buyer = env::predecessor_account_id();
        require!(buyer != listing.seller, "You already own it");
        self.listings.remove(&pet_id);
        // the fee the pet was listed under rides along with the sale; older listings pay 3%
        let fee_bps = side_get::<PetId, u16>(StorageKey::ListingFee, &pet_id);
        side_del(StorageKey::ListingFee, &pet_id);
        // the price is owed (to the seller, or back to the buyer) until on_sold lands
        set_total(T_SALES, total(T_SALES) + paid);
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .with_attached_deposit(ONE_YOCTO)
            .nft_transfer(buyer.clone(), pet_id.clone(), Some(listing.approval_id), Some("kibble market".into()))
            .then(
                Self::ext(env::current_account_id())
                    .with_static_gas(GAS_CALLBACK_CHAIN)
                    .on_sold(pet_id, listing.seller, buyer, U128(paid), listing.price, fee_bps, Some(true)),
            )
    }

    /// The buyer's refund or the seller's pay goes out with its own check: a transfer that fails
    /// is kept as owed to that account (`withdraw_owed`), never lost.
    #[private]
    pub fn on_sold(
        &mut self,
        pet_id: PetId,
        seller: AccountId,
        buyer: AccountId,
        paid: U128,
        price: U128,
        fee_bps: Option<u16>,
        // set by buy from the round-4 upgrade on: the price was added to the sales in flight
        counted: Option<bool>,
        #[callback_result] transferred: Result<(), PromiseError>,
    ) -> PromiseOrValue<()> {
        if counted == Some(true) {
            set_total(T_SALES, total(T_SALES).saturating_sub(paid.0));
        }
        if transferred.is_err() {
            log!("sale of {} failed, refunding {}", pet_id, buyer);
            return self.send(buyer, paid.0);
        }
        let fee = price.0 * fee_bps.unwrap_or(OLD_SALE_BPS) as u128 / BPS;
        self.fees += fee;
        log!("sold {} to {} for {} (paid {})", pet_id, buyer, price.0, paid.0);
        self.send(seller, price.0 - fee)
    }

    pub fn get_listing(&self, pet_id: PetId) -> Option<Listing> {
        self.listings.get(&pet_id).cloned()
    }

    pub fn listings(&self, limit: Option<u32>) -> Vec<Listing> {
        self.listings.iter().map(|(_, l)| l.clone()).take(limit.unwrap_or(40).min(100) as usize).collect()
    }

    // ================================================================== payouts

    /// Send NEAR from a callback. If the arena could not cover what it owes afterwards, or the
    /// transfer fails, the amount is kept as owed to `to` instead (a callback must not panic, or
    /// the money would be stranded with no record).
    fn send(&mut self, to: AccountId, amount: u128) -> PromiseOrValue<()> {
        if amount == 0 {
            return PromiseOrValue::Value(());
        }
        if !self.solvent(amount, 0) {
            log!("{} to {} held as owed: the arena would not cover what it owes", amount, to);
            self.owe(&to, amount);
            return PromiseOrValue::Value(());
        }
        PromiseOrValue::Promise(self.transfer(to, amount))
    }

    fn transfer(&self, to: AccountId, amount: u128) -> Promise {
        Promise::new(to.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_paid(to, U128(amount)))
    }

    #[private]
    pub fn on_paid(&mut self, to: AccountId, amount: U128, #[callback_result] sent: Result<(), PromiseError>) -> bool {
        if sent.is_err() {
            log!("transfer of {} to {} failed; it is owed, withdraw_owed takes it", amount.0, to);
            self.owe(&to, amount.0);
            return false;
        }
        true
    }

    fn owe(&mut self, to: &AccountId, amount: u128) {
        let had: u128 = side_get(StorageKey::OwedTo, to).unwrap_or(0);
        side_set(StorageKey::OwedTo, to.clone(), had + amount);
        set_total(T_OWED, total(T_OWED) + amount);
    }

    /// Take NEAR a failed transfer left owed to the caller.
    pub fn withdraw_owed(&mut self) -> Promise {
        let who = env::predecessor_account_id();
        let amount: u128 = side_get(StorageKey::OwedTo, &who).unwrap_or(0);
        require!(amount > 0, "Nothing is owed to you");
        side_del(StorageKey::OwedTo, &who);
        set_total(T_OWED, total(T_OWED).saturating_sub(amount));
        require!(self.solvent(amount, 0), "The arena would not cover what it owes after this payment");
        self.transfer(who, amount)
    }

    pub fn owed_to(&self, account_id: AccountId) -> U128 {
        U128(side_get(StorageKey::OwedTo, &account_id).unwrap_or(0))
    }

    /// Escrowed bounties, fees, NEAR owed to accounts and sale prices in flight.
    fn owed_now(&self) -> u128 {
        self.escrow() + self.fees + total(T_OWED) + total(T_SALES) + total(T_AUTO_DEPOSITS) + total(T_OWED_TIPS)
    }

    /// Bounties held for open, assigned, delivered and refunding jobs: the running total, or before
    /// its first write, one scan of the jobs (`shift_escrow` writes it, so that scan happens once).
    fn escrow(&self) -> u128 {
        side_get(StorageKey::Totals, &T_ESCROW).unwrap_or_else(|| {
            self.jobs.iter().filter(|(_, j)| matches!(j.status, JobStatus::Open | JobStatus::Assigned | JobStatus::Delivered | JobStatus::Refunded)).map(|(_, j)| j.bounty.0).sum()
        })
    }

    /// Called before the job's status changes, so a first scan sees the jobs as they were.
    fn shift_escrow(&self, up: u128, down: u128) {
        set_total(T_ESCROW, (self.escrow() + up).saturating_sub(down));
    }

    /// Refuse an action that grows storage unless the balance still covers the storage (measured
    /// after the write), the storage open duels and jobs may still add, everything owed and the
    /// margin. The panic undoes the write.
    fn assert_room(&mut self) {
        self.duels.flush();
        self.jobs.flush();
        self.listings.flush();
        let storage = (env::storage_usage() as u128 + total(T_RESERVED)) * env::storage_byte_cost().as_yoctonear();
        let need = storage.saturating_add(self.owed_now()).saturating_add(STORAGE_MARGIN);
        require!(env::account_balance().as_yoctonear() >= need, "The arena is out of storage room; try later");
    }

    /// `assert_room` without the panic, for a callback that must refuse instead.
    fn has_room(&mut self) -> bool {
        self.duels.flush();
        self.jobs.flush();
        self.listings.flush();
        let storage = (env::storage_usage() as u128 + total(T_RESERVED)) * env::storage_byte_cost().as_yoctonear();
        env::account_balance().as_yoctonear() >= storage.saturating_add(self.owed_now()).saturating_add(STORAGE_MARGIN)
    }

    /// Would the balance after sending `amount` still cover the storage stake and everything owed?
    /// `released` is the part of what is owed that this very transfer pays off.
    fn solvent(&self, amount: u128, released: u128) -> bool {
        let storage = env::storage_usage() as u128 * env::storage_byte_cost().as_yoctonear();
        let need = amount.saturating_add(storage).saturating_add(self.owed_now().saturating_sub(released));
        env::account_balance().as_yoctonear() >= need
    }

    // ============================================================ signed duels

    /// Signed duels are on once the duel referee is registered: from then on every accepted duel is
    /// pinned and settles only on signed proofs.
    fn signed_on(&self) -> bool {
        active_version(ROLE_REFEREE).is_some()
    }

    /// At accept (or, for a duel with an Odds market, at the market's hold): pin both pets' levels and
    /// names and the signers in force now. Fails (and the accept is refused, nothing locked) when a brain
    /// size has no signer, or the arena has no storage room for the pin.
    fn pin_duel(&mut self, duel_id: DuelId, level_a: u32, level_b: u32, names: (String, String), minds: (String, String)) -> Result<(), &'static str> {
        let (Some(signer_a), Some(signer_b), Some(referee)) = (active_version(signed::tier_of(level_a)), active_version(signed::tier_of(level_b)), active_version(ROLE_REFEREE)) else {
            return Err("no pet-answer signer is registered for that brain size");
        };
        // with riddle pools registered the riddle is drawn on chain, from the pools in force now
        let pools = active_pools();
        // and with the duel judge registered too, the judge decides it (rule 3, sudden death; rule 2, the
        // coin toss, is only for duels accepted before 31 Oct): its order and rounds need the draws' seeds
        let judge = pools.and(active_version(ROLE_JUDGE));
        // the judge panel: judges 2 and 3 registered on two more models, all three different
        let panel = judge.and_then(|j1| {
            let (j2, j3) = (active_version(signed::ROLE_JUDGE_2)?, active_version(signed::ROLE_JUDGE_3)?);
            let (m1, m2, m3) = (signer_version(j1).model, signer_version(j2).model, signer_version(j3).model);
            (m1 != m2 && m1 != m3 && m2 != m3).then_some((j2, j3))
        });
        side_set(StorageKey::DuelPins, duel_id, DuelPin { level_a, level_b, signer_a, signer_b, referee: judge.unwrap_or(referee), riddle_hash: None });
        if let Some(pools) = pools {
            side_set(StorageKey::DuelDraws, duel_id, DuelDraw { pools, pool: draw::pool_for(level_a, level_b), seed: None, index: None, drawn_at: None });
        }
        if judge.is_some() {
            // both answer signers registered as answering in character: rule 4, the pets' personalities kept;
            // both with moods: rule 5
            let mind = signer_mind(signer_a).min(signer_mind(signer_b));
            let personal = mind >= 1;
            // with moods and the estimate pool in the pools pinned: rule 7, three tied rounds go to an estimate
            let estimates = pools.is_some_and(|v| pool_version(v).roots.len() > draw::ESTIMATE_POOL);
            side_set(StorageKey::DuelRules, duel_id, match mind { 0 => RULE_SUDDEN_DEATH, 1 => RULE_PERSONAL, _ if estimates => RULE_ESTIMATE, _ => RULE_MOODS });
            side_set(StorageKey::DuelNames, duel_id, names);
            if personal {
                side_set(StorageKey::DuelMinds, duel_id, minds);
            } else {
                side_del(StorageKey::DuelMinds, &duel_id);
            }
        }
        if let Some(p) = panel {
            side_set(StorageKey::DuelPanels, duel_id, p);
        }
        if !self.has_room() {
            unpin(duel_id);
            return Err("the arena is out of storage room");
        }
        Ok(())
    }

    /// Admin: register the enclave for `role`, after checking NEAR AI Cloud's attestation report for its
    /// model: "pet_small", "pet_medium", "pet_big" (the model pets of that brain size answer duel riddles
    /// with, L1-4, L5-9, L10+) or "duel_referee". `address` is the enclave's signing key (0x…), `model`
    /// the model name, `prompt_sha256` the sha256 of its fixed prompt (lib/signed-rules.ts). The first
    /// registration of a role counts at once; a change waits a day in the open. A duel keeps the signers
    /// in force when it was accepted. Registering "duel_referee" turns signed duels on. `personal` (a
    /// pet-answer role): its prompt answers in character (PET_DUEL_PROMPT), so a duel whose two answer
    /// signers are both personal is pinned to rule 4. `moods` (implies `personal`): its prompt also takes
    /// the pet's mood this round (PET_MOOD_PROMPT); two such signers pin rule 5. 1 yoctoNEAR.
    #[payable]
    pub fn set_signer_key(&mut self, role: String, address: String, model: String, prompt_sha256: String, personal: Option<bool>, moods: Option<bool>) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        let r = signed::role_of(&role).unwrap_or_else(|| env::panic_str("role is pet_small, pet_medium, pet_big, duel_referee, duel_judge, duel_judge_2 or duel_judge_3"));
        let address = address.to_ascii_lowercase();
        require!(address.starts_with("0x") && signed::is_hex(&address[2..], 40), "address is 0x and 40 hex characters");
        require!(!model.is_empty() && model.len() <= 100, "Bad model name");
        require!(signed::is_hex(&prompt_sha256, 64), "prompt_sha256 is 64 hex characters");
        let v = total(T_NEXT_SIGNER).max(1) as u32;
        set_total(T_NEXT_SIGNER, v as u128 + 1);
        side_set(StorageKey::SignerVersions, v, Signer { address: address.clone(), model, prompt_sha256: prompt_sha256.to_ascii_lowercase() });
        let moods = moods.unwrap_or(false);
        let personal = personal.unwrap_or(false) || moods;
        require!(!personal || r <= signed::ROLE_BIG, "Only a pet-answer role (pet_small, pet_medium, pet_big) answers in character");
        if personal {
            side_set(StorageKey::PersonalSigners, v, if moods { 2u8 } else { 1u8 });
        }
        let mut slot = signer_slot(r);
        let event = if slot.current.is_none() && slot.pending.is_none() {
            slot.current = Some(v);
            serde_json_event("signer_set", near_sdk::serde_json::json!({"role":role,"version":v,"address":address,"personal":personal,"moods":moods}))
        } else {
            // a change whose day is up is the one in force: it becomes current before the next one waits
            slot.current = active_version(r);
            let at = env::block_timestamp() + SIGNER_LOCK_NS;
            slot.pending = Some((v, at));
            serde_json_event("signer_pending", near_sdk::serde_json::json!({"role":role,"version":v,"address":address,"personal":personal,"moods":moods,"active_at":U64(at)}))
        };
        side_set(StorageKey::SignerSlots, r, slot);
        self.assert_room();
        log!("{}", event);
    }

    /// Every signer role: the enclave in force and any change waiting out its day.
    pub fn signers(&self) -> Vec<RoleView> {
        let at = |v: u32| SignerAt { version: v, signer: signer_version(v), personal: signer_mind(v) >= 1, moods: signer_mind(v) >= 2 };
        ROLES
            .iter()
            .enumerate()
            .map(|(i, name)| {
                let slot = signer_slot(i as u8);
                let waiting = slot.pending.filter(|(_, t)| *t > env::block_timestamp());
                RoleView { role: name.to_string(), active: active_version(i as u8).map(at), pending: waiting.map(|(v, _)| at(v)), pending_at: waiting.map(|(_, t)| U64(t)) }
            })
            .collect()
    }

    /// A signed duel's pins (None: the duel settles the old way, with `settle_duel`): the levels and
    /// signers fixed at accept, the riddle commitment once made, and the label its calls must name.
    pub fn duel_signers(&self, duel_id: DuelId) -> Option<DuelPinView> {
        let pin: DuelPin = side_get(StorageKey::DuelPins, &duel_id)?;
        let at = |v: u32| SignerAt { version: v, signer: signer_version(v), personal: signer_mind(v) >= 1, moods: signer_mind(v) >= 2 };
        let tier = |l: u32| ROLES[signed::tier_of(l) as usize].to_string();
        Some(DuelPinView {
            level_a: pin.level_a,
            level_b: pin.level_b,
            tier_a: tier(pin.level_a),
            tier_b: tier(pin.level_b),
            pet_a: at(pin.signer_a),
            pet_b: at(pin.signer_b),
            referee: at(pin.referee),
            riddle_hash: pin.riddle_hash,
            label: duel_label(duel_id),
            rule: side_get::<u64, u8>(StorageKey::DuelRules, &duel_id).unwrap_or(1),
            names: side_get(StorageKey::DuelNames, &duel_id),
            minds: side_get(StorageKey::DuelMinds, &duel_id),
            judges: side_get::<u64, (u32, u32)>(StorageKey::DuelPanels, &duel_id).map(|(j2, j3)| vec![at(pin.referee), at(j2), at(j3)]).unwrap_or_default(),
            frozen: side_get::<u64, bool>(StorageKey::DuelFrozen, &duel_id).is_some(),
        })
    }

    // ---------------------------------------------------------- drawn riddles

    /// Admin: register the three riddle pools (easy, medium, hard) by Merkle root and size, the trees of
    /// lib/riddle-pool-math.ts over content/riddles.json (salt ""), published at /api/arena/riddle-pool.
    /// The first registration counts at once; a change waits a day in the open. A duel accepted while
    /// pools are in force draws its riddle from them (`draw_duel_riddle`). 1 yoctoNEAR.
    #[payable]
    pub fn set_riddle_pools(&mut self, pools: draw::RiddlePools) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        draw::check_pools(&pools).unwrap_or_else(|e| env::panic_str(e));
        let v = total(T_NEXT_POOL).max(1) as u32;
        set_total(T_NEXT_POOL, v as u128 + 1);
        side_set(StorageKey::PoolVersions, v, pools.clone());
        let mut slot: SignerSlot = side_get(StorageKey::PoolSlot, &0u8).unwrap_or_default();
        let event = if slot.current.is_none() && slot.pending.is_none() {
            slot.current = Some(v);
            serde_json_event("riddle_pools_set", near_sdk::serde_json::json!({"version":v,"roots":pools.roots,"sizes":pools.sizes}))
        } else {
            slot.current = active_pools();
            let at = env::block_timestamp() + SIGNER_LOCK_NS;
            slot.pending = Some((v, at));
            serde_json_event("riddle_pools_pending", near_sdk::serde_json::json!({"version":v,"roots":pools.roots,"sizes":pools.sizes,"active_at":U64(at)}))
        };
        side_set(StorageKey::PoolSlot, 0u8, slot);
        self.assert_room();
        log!("{}", event);
    }

    /// Brain or admin: propose new riddle pools (the server registers each week's bank). Unlike
    /// `set_riddle_pools`, a proposal never counts at once: it is announced and waits a day in the open,
    /// even when no pools are in force yet. A newer proposal replaces one still waiting (whose version no
    /// duel can have pinned, so it is dropped). Duels keep the pools pinned at their accept.
    pub fn propose_riddle_pools(&mut self, pools: draw::RiddlePools) {
        let who = env::predecessor_account_id();
        require!(who == self.config.brain || who == self.config.admin, "Only the brain or the admin may propose riddle pools");
        draw::check_pools(&pools).unwrap_or_else(|e| env::panic_str(e));
        let mut slot: SignerSlot = side_get(StorageKey::PoolSlot, &0u8).unwrap_or_default();
        // a waiting proposal whose day is up is in force: it becomes current; one still waiting is replaced
        let now = env::block_timestamp();
        if let Some((old, at)) = slot.pending {
            if now < at {
                side_del(StorageKey::PoolVersions, &old);
            }
        }
        slot.current = active_pools();
        let v = total(T_NEXT_POOL).max(1) as u32;
        set_total(T_NEXT_POOL, v as u128 + 1);
        side_set(StorageKey::PoolVersions, v, pools.clone());
        let at = now + SIGNER_LOCK_NS;
        slot.pending = Some((v, at));
        side_set(StorageKey::PoolSlot, 0u8, slot);
        self.assert_room();
        log!("{}", serde_json_event("riddle_pools_pending", near_sdk::serde_json::json!({"version":v,"roots":pools.roots,"sizes":pools.sizes,"active_at":U64(at),"by":who})));
    }

    /// The riddle pools in force and any change waiting out its day.
    /// One registered pool set by version (a duel pins its version: `duel_draw`'s `pools_version`), e.g.
    /// to find the pool a personal duel's later round follows to (rule 4, `draw::path_pool`).
    pub fn pool_set(&self, version: u32) -> Option<draw::RiddlePools> {
        side_get(StorageKey::PoolVersions, &version)
    }

    pub fn riddle_pools(&self) -> PoolsView {
        let slot: SignerSlot = side_get(StorageKey::PoolSlot, &0u8).unwrap_or_default();
        let waiting = slot.pending.filter(|(_, t)| *t > env::block_timestamp());
        let version = active_pools();
        PoolsView {
            version,
            active: version.map(pool_version),
            pending_version: waiting.map(|(v, _)| v),
            pending: waiting.map(|(v, _)| pool_version(v)),
            pending_at: waiting.map(|(_, t)| U64(t)),
        }
    }

    /// A combat duel's pin (at accept, or at its Odds market's hold): both pets as they fight, read from
    /// their `get_pet` views (promise results `ia`, `ib`), their names, and rule 6. Fails (and the accept
    /// is refused, nothing locked) when a view did not come back or the arena has no room.
    fn pin_fight(&mut self, duel_id: DuelId, ia: u64, ib: u64, duel: &Duel) -> Result<(fight::Fighter, fight::Fighter), &'static str> {
        let (Some(a), Some(b)) = (fighter_from(ia), fighter_from(ib)) else {
            return Err("a pet could not be read");
        };
        side_set(StorageKey::DuelFights, duel_id, (a.clone(), b.clone()));
        side_set(StorageKey::DuelRules, duel_id, RULE_COMBAT);
        side_set(StorageKey::DuelNames, duel_id, (name_from(ia, &duel.pet_a), name_from(ib, &duel.pet_b)));
        if !self.has_room() {
            unpin(duel_id);
            return Err("the arena is out of storage room");
        }
        Ok((a, b))
    }

    /// Anyone, in a block after a combat duel was accepted (and not before its Odds market closes, if one
    /// was registered with `hold_duel_draw`): ask for the fight. It is fought in `finish_fight`, a later
    /// receipt, on that receipt's randomness, so nothing batched with this call can see the seed (and revert
    /// to try again), and the result settles the duel there and then. Attach at least 200 Tgas. A second
    /// ask while one is on its way is refused (for DRAW_RETRY_BLOCKS).
    pub fn fight_duel(&mut self, duel_id: DuelId) -> Promise {
        require!(env::prepaid_gas() >= FIGHT_GAS, "Attach at least 200 Tgas");
        self.fightable(duel_id).unwrap_or_else(|e| env::panic_str(&e));
        if let Some(at) = side_get::<u64, u64>(StorageKey::FightAsks, &duel_id) {
            require!(env::block_height() >= at + DRAW_RETRY_BLOCKS, "This fight is being fought right now");
        }
        side_set(StorageKey::FightAsks, duel_id, env::block_height());
        self.assert_room();
        Self::ext(env::current_account_id()).with_static_gas(FIGHT_FINISH_GAS).finish_fight(duel_id)
    }

    /// The fight itself, in its own receipt (never the ask's block): this receipt's seed decides every roll.
    /// Everything the ask checked is checked again; a fight that can no longer be fought (the duel ended,
    /// an Odds market now holds it) is dropped. Settles the duel: the winner takes the pot as in any duel,
    /// with the fight's terms hash where a riddle duel has its riddle hash.
    #[private]
    pub fn finish_fight(&mut self, duel_id: DuelId) -> PromiseOrValue<bool> {
        let asked = side_get::<u64, u64>(StorageKey::FightAsks, &duel_id).unwrap_or_else(|| env::panic_str("No fight asked for that duel"));
        require!(env::block_height() > asked, "The fight is fought in a block after it was asked");
        side_del(StorageKey::FightAsks, &duel_id);
        let fighters = match self.fightable(duel_id) {
            Ok(f) => f,
            Err(e) => {
                log!("fight of duel {} dropped: {}", duel_id, e);
                return PromiseOrValue::Value(false);
            }
        };
        let seed = env::random_seed();
        let rules = combat_of(duel_id).map_or(fight::OPEN, |c| c.rules);
        let bout = fight::fight(&fighters.0, &fighters.1, &seed, rules);
        let seed_hex = signed::hex(&seed);
        side_set(StorageKey::FightSeeds, duel_id, seed_hex.clone());
        let (na, nb) = side_get::<u64, (String, String)>(StorageKey::DuelNames, &duel_id).unwrap_or_else(|| ("pet A".into(), "pet B".into()));
        let (w, l) = if bout.winner == 0 { (&na, &nb) } else { (&nb, &na) };
        let how = if bout.knockout { format!("knocked out {} in {} turns", l, bout.turns) } else { format!("outlasted {} over {} turns", l, bout.turns) };
        let reason = signed::byte_cut(&format!("{} {} (fight {})", w, how, &bout.digest), 200);
        log!("{}", serde_json_event("duel_fought", near_sdk::serde_json::json!({
            "duel_id":duel_id,"seed":seed_hex,"winner":if bout.winner == 0 { "a" } else { "b" },"knockout":bout.knockout,
            "turns":bout.turns,"digest":bout.digest,"rules":rules,"fighters":[fighters.0, fighters.1],
        })));
        let terms = fight_terms(duel_id, rules, &fighters);
        self.settle(duel_id, terms, None, if bout.winner == 0 { Winner::A } else { Winner::B }, reason)
    }

    /// Can the combat duel be fought now? Its fighters if so.
    fn fightable(&self, duel_id: DuelId) -> Result<(fight::Fighter, fight::Fighter), String> {
        let duel = self.duels.get(&duel_id).ok_or("No such duel")?;
        if !is_combat(duel_id) {
            return Err("Not a combat duel".into());
        }
        if duel.status != DuelStatus::Accepted {
            return Err("Duel is not accepted".into());
        }
        let fighters = fighters_of(duel_id).ok_or("This duel's fighters were not pinned")?;
        let now = env::block_timestamp();
        if side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).is_some_and(|t| now < t) {
            return Err("This duel has an Odds market: it is fought only after betting closes".into());
        }
        // a later block than the accept: the accepting transaction can't know the seed it is fought with
        if now <= stamp_of(StorageKey::AcceptedAt, duel_id, duel.created_at) {
            return Err("Fight in a block after the accept".into());
        }
        Ok(fighters)
    }

    /// A combat duel's fighters as pinned (pet A, pet B), its terms hash (what its Odds market seals), and
    /// once fought its seed: with lib/fight.ts these replay the whole fight. None for any other duel.
    pub fn duel_fight(&self, duel_id: DuelId) -> Option<near_sdk::serde_json::Value> {
        if !is_combat(duel_id) {
            return None;
        }
        let set = combat_of(duel_id)?;
        let fighters = fighters_of(duel_id);
        Some(near_sdk::serde_json::json!({
            "combat": true,
            "rules": set.rules,
            "stances": [set.stance_a, set.stance_b],
            "fighters": fighters.as_ref().map(|f| [f.0.clone(), f.1.clone()]),
            "terms": fighters.as_ref().map(|f| fight_terms(duel_id, set.rules, f)),
            "seed": side_get::<u64, String>(StorageKey::FightSeeds, &duel_id),
            "asked_at": side_get::<u64, u64>(StorageKey::FightAsks, &duel_id).map(U64),
            "not_before": side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).map(U64),
        }))
    }

    /// Anyone, once per duel and round, in a block after it was accepted (and not before its Odds market
    /// closes, if one was registered with `hold_duel_draw`): ask for a pinned duel's riddle to be drawn.
    /// The riddle is picked in `finish_duel_draw`, a later receipt, with that receipt's randomness, so nothing
    /// batched with this call can see the pick (and revert it to try again); read it back with
    /// `duel_round_draws`. A second ask while one is on its way is refused (for DRAW_RETRY_BLOCKS).
    /// `round` (default 1): a sudden-death duel (rule 3) draws round 2 and 3 the same way, each after the
    /// round before was drawn, from the next harder pool (`draw::round_pool`), never a riddle an earlier round
    /// drew. A personal or moods duel (rule 4, 5) draws only the later round's seed: its pool follows the tied
    /// rounds before it (`draw::path_pool`, ruled after this draw), so its index is worked out from the seed at
    /// settlement (its view and event show no pool or index). Drawing a round the duel turns out not to need
    /// changes nothing: settlement takes only the rounds the rule plays.
    pub fn draw_duel_riddle(&mut self, duel_id: DuelId, round: Option<u8>) -> Promise {
        require!(env::prepaid_gas() >= DRAW_GAS, "Attach at least 100 Tgas");
        let round = round.unwrap_or(1);
        self.drawable(duel_id, round).unwrap_or_else(|e| env::panic_str(&e));
        if let Some(at) = draw_asked(duel_id, round) {
            require!(env::block_height() >= at + DRAW_RETRY_BLOCKS, "This riddle is being drawn right now");
        }
        side_set(StorageKey::DrawAsks, (duel_id, round), env::block_height());
        self.assert_room();
        Self::ext(env::current_account_id()).with_static_gas(FINISH_GAS).finish_duel_draw(duel_id, round)
    }

    /// The draw itself, in its own receipt (never the ask's block): this receipt's seed picks the riddle.
    /// Everything the ask checked is checked again; a draw that can no longer be made (the duel ended, an
    /// Odds market now holds it) is dropped and returns None, else the riddle's index in the round's pool
    /// (0 for a personal duel's later round, drawn as a seed alone).
    #[private]
    pub fn finish_duel_draw(&mut self, duel_id: DuelId, round: u8) -> Option<u32> {
        let asked = draw_asked(duel_id, round).unwrap_or_else(|| env::panic_str("No draw asked for that duel and round"));
        require!(env::block_height() > asked, "The draw is made in a block after it was asked");
        side_del(StorageKey::DrawAsks, &(duel_id, round));
        let first = match self.drawable(duel_id, round) {
            Ok(first) => first,
            Err(e) => {
                log!("draw of duel {} round {} dropped: {}", duel_id, round, e);
                return None;
            }
        };
        let now = env::block_timestamp();
        let pools = pool_version(first.pools);
        let seed = env::random_seed();
        let d = if round == 1 {
            let mut d = first;
            d.index = Some(draw::pick(&seed, pools.sizes[d.pool as usize]));
            d.seed = Some(signed::hex(&seed));
            d.drawn_at = Some(now);
            side_set(StorageKey::DuelDraws, duel_id, d.clone());
            d
        } else {
            let rule = side_get::<u64, u8>(StorageKey::DuelRules, &duel_id);
            let d = if round == ESTIMATE_ROUND {
                // the estimate round: one question from the estimate pool, by this seed
                let pool = draw::ESTIMATE_POOL as u8;
                // the index shown is pet A's question; pet B's follows from the seed (draw::estimate_picks)
                DuelDraw { pools: first.pools, pool, seed: Some(signed::hex(&seed)), index: Some(draw::estimate_picks(&seed, pools.sizes[pool as usize]).0), drawn_at: Some(now) }
            } else if is_personal(rule) {
                // rule 4: the round's pool follows how the rounds before it were tied, which the judges rule
                // after this draw, so only the seed is drawn; settlement works out the riddle (draw::path_pool)
                DuelDraw { pools: first.pools, pool: first.pool, seed: Some(signed::hex(&seed)), index: None, drawn_at: Some(now) }
            } else {
                let pool = draw::round_pool(first.pool, round);
                let taken: Vec<u32> = (1..round).filter_map(|r| round_draw(duel_id, r)).filter(|d| d.pool == pool).filter_map(|d| d.index).collect();
                let index = draw::pick_fresh(&seed, pools.sizes[pool as usize], &taken);
                DuelDraw { pools: first.pools, pool, seed: Some(signed::hex(&seed)), index: Some(index), drawn_at: Some(now) }
            };
            side_set(StorageKey::DuelRounds, (duel_id, round), d.clone());
            d
        };
        self.assert_room();
        let index = d.index.unwrap_or_default();
        log!("{}", serde_json_event("duel_riddle_drawn", near_sdk::serde_json::json!({"duel_id":duel_id,"round":round,"pools_version":d.pools,"pool":d.index.map(|_| d.pool),"seed":d.seed,"index":d.index})));
        Some(index)
    }

    /// Can `round` of the duel be drawn now? Its round-1 record (pinned pools and pool) if so.
    fn drawable(&self, duel_id: DuelId, round: u8) -> Result<DuelDraw, String> {
        if !(1..=ESTIMATE_ROUND).contains(&round) {
            return Err("round is 1, 2 or 3 (or 4, a rule-7 duel's estimate)".into());
        }
        let duel = self.duels.get(&duel_id).ok_or("No such duel")?;
        if duel.status != DuelStatus::Accepted {
            return Err("Duel is not accepted".into());
        }
        let first: DuelDraw = side_get(StorageKey::DuelDraws, &duel_id).ok_or("This duel doesn't draw its riddle")?;
        let now = env::block_timestamp();
        if side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).is_some_and(|t| now < t) {
            return Err("This duel has an Odds market: its riddle is drawn only after betting closes".into());
        }
        if round == 1 {
            if first.seed.is_some() {
                return Err("Already drawn".into());
            }
            // a later block than the accept: the accepting transaction can't know the seed it is drawn with
            if now <= stamp_of(StorageKey::AcceptedAt, duel_id, duel.created_at) {
                return Err("Draw in a block after the accept".into());
            }
        } else {
            let rule = side_get::<u64, u8>(StorageKey::DuelRules, &duel_id);
            if !plays_rounds(rule) {
                return Err("Only a sudden-death duel plays more rounds".into());
            }
            if round == ESTIMATE_ROUND && rule != Some(RULE_ESTIMATE) {
                return Err("Only a rule-7 duel plays an estimate round".into());
            }
            if round_draw(duel_id, round).is_some() {
                return Err("Already drawn".into());
            }
            let before = round_draw(duel_id, round - 1).and_then(|d| d.drawn_at).ok_or_else(|| format!("Draw round {} first", round - 1))?;
            // a later block than the round before, so that draw's transaction can't know this seed either
            if now <= before {
                return Err("Draw in a block after the round before".into());
            }
        }
        Ok(first)
    }

    /// The block a draw of `round` (default 1) was asked in, while it waits for its own receipt.
    pub fn duel_draw_asked(&self, duel_id: DuelId, round: Option<u8>) -> Option<U64> {
        draw_asked(duel_id, round.unwrap_or(1)).map(U64)
    }

    /// Anyone, before a duel's riddle is drawn: hold the draw until the close of Odds market `market_id`
    /// on this duel. The market is read from the Odds contract, so only a real market on this very duel
    /// holds it, and only until its close. (A draw nobody held still can't help a trader: the duel then
    /// counts as settled at the draw, and a market closing after it voids.)
    /// A signed duel held before its accept (a featured duel: its market opens first) is pinned here, at the
    /// first hold: both pets' levels and names and the signers in force now, so a level-up or a signer
    /// change after betting opened can't change who answers. Give it 80 Tgas.
    pub fn hold_duel_draw(&mut self, duel_id: DuelId, market_id: U64) -> Promise {
        let odds: AccountId = side_get(StorageKey::OddsAccount, &0u8).expect("No Odds contract is registered");
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(matches!(duel.status, DuelStatus::Locking | DuelStatus::Open | DuelStatus::Accepting | DuelStatus::Accepted), "The duel has ended");
        require!(side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id).is_none_or(|d| d.seed.is_none()), "Already drawn");
        let pet = |id: &PetId| self.pets_view("get_pet", format!("{{\"pet_id\":\"{}\"}}", id));
        Promise::new(odds)
            .function_call("get_market".to_string(), format!("{{\"market_id\":\"{}\"}}", market_id.0).into_bytes(), NearToken::from_yoctonear(0), GAS_PETS_VIEW)
            .and(pet(&duel.pet_a))
            .and(pet(&duel.pet_b))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK.saturating_add(Gas::from_tgas(5))).on_market_seen(duel_id))
    }

    #[private]
    pub fn on_market_seen(&mut self, duel_id: DuelId) -> Option<U64> {
        let m: near_sdk::serde_json::Value = env::promise_result_checked(0, MARKET_VIEW_MAX).ok().and_then(|b| near_sdk::serde_json::from_slice(&b).ok())?;
        if m["kind"]["kind"].as_str() != Some("duel") || m["kind"]["duel_id"].as_u64() != Some(duel_id) {
            log!("hold of duel {} refused: that market is not on this duel", duel_id);
            return None;
        }
        let close = m["close_at"].as_str().and_then(|t| t.parse::<u64>().ok()).or_else(|| m["close_at"].as_u64())?;
        // a hold reaches at most two days ahead (8 Nov scan): an Odds market may close up to 120 days out, and a
        // hold to its close would freeze an accepted duel's stakes that long. Duel markets close at their bell
        if close > env::block_timestamp().saturating_add(MAX_HOLD_NS) {
            log!("hold of duel {} refused: its market closes more than two days from now", duel_id);
            return None;
        }
        if self.duels.get(&duel_id).is_none() || side_get::<u64, DuelDraw>(StorageKey::DuelDraws, &duel_id).is_some_and(|d| d.seed.is_some()) {
            return None;
        }
        let until = side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).unwrap_or(0).max(close);
        side_set(StorageKey::DrawHolds, duel_id, until);
        if !self.has_room() {
            side_del(StorageKey::DrawHolds, &duel_id);
            log!("hold of duel {} refused: the arena is out of storage room", duel_id);
            return None;
        }
        // the freeze: a signed duel not yet accepted (nor pinned) is pinned now, as betting opened. A pet
        // view that didn't come back holds the draw anyway; the accept then pins (and the app's market
        // flow accepts only once the hold shows)
        let duel = self.duels.get(&duel_id).cloned()?;
        let frozen = side_get::<u64, bool>(StorageKey::DuelFrozen, &duel_id).is_some();
        let before_accept = matches!(duel.status, DuelStatus::Locking | DuelStatus::Open);
        if is_combat(duel_id) && !frozen && before_accept && env::promise_results_count() >= 3 {
            match self.pin_fight(duel_id, 1, 2, &duel) {
                Ok(f) => {
                    side_set(StorageKey::DuelFrozen, duel_id, true);
                    log!("{}", serde_json_event("duel_frozen", near_sdk::serde_json::json!({"duel_id":duel_id,"level_a":f.0.level,"level_b":f.1.level,"fighters":[f.0, f.1]})));
                }
                Err(why) => log!("duel {} not frozen at its hold: {}", duel_id, why),
            }
        } else if self.signed_on() && !frozen && before_accept && env::promise_results_count() >= 3 {
            if let (Some(la), Some(lb)) = (level_from(1), level_from(2)) {
                match self.pin_duel(duel_id, la, lb, (name_from(1, &duel.pet_a), name_from(2, &duel.pet_b)), (mind_from(1), mind_from(2))) {
                    Ok(()) => {
                        side_set(StorageKey::DuelFrozen, duel_id, true);
                        log!("{}", serde_json_event("duel_frozen", near_sdk::serde_json::json!({"duel_id":duel_id,"level_a":la,"level_b":lb})));
                    }
                    Err(why) => log!("duel {} not frozen at its hold: {}", duel_id, why),
                }
            }
        }
        log!("{}", serde_json_event("duel_draw_held", near_sdk::serde_json::json!({"duel_id":duel_id,"until":U64(until)})));
        Some(U64(until))
    }

    /// Admin: the Odds contract whose duel markets may hold draws. It can only delay a draw, never
    /// bring one forward. 1 yoctoNEAR.
    #[payable]
    pub fn set_odds_contract(&mut self, account_id: AccountId) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        side_set(StorageKey::OddsAccount, 0u8, account_id);
        self.assert_room();
    }

    // ---------------------------------------------------------- auto-accept (31 Oct)

    /// The pet's owner: set rules for accepting challenges to `pet_id` without signing each one (anyone
    /// may then call `auto_accept` on a challenge that fits). The first set holds a refundable 0.01 NEAR
    /// deposit for the record's storage (attach exactly that; an update by the same owner attaches
    /// nothing). A new owner's set refunds the old owner's deposit. Ownership is checked on the pets contract.
    #[payable]
    pub fn set_auto_accept(&mut self, pet_id: PetId, rules: AutoAcceptRules) -> Promise {
        assert_pet_id(&pet_id);
        let caller = env::predecessor_account_id();
        let attached = env::attached_deposit().as_yoctonear();
        let mine = side_get::<PetId, AutoAccept>(StorageKey::AutoAccept, &pet_id).is_some_and(|r| r.owner == caller);
        require!(attached == if mine { 0 } else { AUTO_ACCEPT_DEPOSIT }, if mine { "Attach nothing to change your rules" } else { "Attach 0.01 NEAR (refunded when the rules are cleared)" });
        // held as owed from now, so it is never counted as free while the check is in flight
        set_total(T_AUTO_DEPOSITS, total(T_AUTO_DEPOSITS) + attached);
        self.pets_view("is_owner", format!("{{\"pet_id\":\"{}\",\"account_id\":\"{}\"}}", pet_id, caller))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_auto_owner(pet_id, caller, rules, U128(attached)))
    }

    #[private]
    pub fn on_auto_owner(&mut self, pet_id: PetId, owner: AccountId, rules: AutoAcceptRules, deposit: U128) -> bool {
        if !true_at(0) {
            log!("auto-accept for pet {} refused: {} does not own it", pet_id, owner);
            set_total(T_AUTO_DEPOSITS, total(T_AUTO_DEPOSITS).saturating_sub(deposit.0));
            if deposit.0 > 0 {
                let _ = self.send(owner, deposit.0);
            }
            return false;
        }
        let old: Option<AutoAccept> = side_get(StorageKey::AutoAccept, &pet_id);
        let held = match &old {
            Some(r) if r.owner == owner => r.deposit.0 + deposit.0,
            Some(r) => {
                // the pet changed hands: the old owner's deposit goes back to them
                set_total(T_AUTO_DEPOSITS, total(T_AUTO_DEPOSITS).saturating_sub(r.deposit.0));
                let _ = self.send(r.owner.clone(), r.deposit.0);
                deposit.0
            }
            None => deposit.0,
        };
        side_set(StorageKey::AutoAccept, pet_id.clone(), AutoAccept { owner: owner.clone(), max_stake: rules.max_stake, max_level_gap: rules.max_level_gap, enabled: rules.enabled, deposit: U128(held) });
        if !self.has_room() {
            match old {
                Some(r) if r.owner == owner => side_set(StorageKey::AutoAccept, pet_id.clone(), r),
                _ => side_del(StorageKey::AutoAccept, &pet_id),
            }
            set_total(T_AUTO_DEPOSITS, total(T_AUTO_DEPOSITS).saturating_sub(deposit.0));
            if deposit.0 > 0 {
                let _ = self.send(owner, deposit.0);
            }
            log!("auto-accept for pet {} refused: the arena is out of storage room", pet_id);
            return false;
        }
        log!("{}", serde_json_event("auto_accept_set", near_sdk::serde_json::json!({"pet_id":pet_id,"owner":owner,"max_stake":rules.max_stake,"max_level_gap":rules.max_level_gap,"enabled":rules.enabled})));
        true
    }

    /// The owner who set a pet's auto-accept rules: clear them and take the deposit back.
    pub fn clear_auto_accept(&mut self, pet_id: PetId) -> PromiseOrValue<()> {
        let r: AutoAccept = side_get(StorageKey::AutoAccept, &pet_id).expect("That pet has no auto-accept rules");
        require!(r.owner == env::predecessor_account_id(), "Only the owner who set the rules clears them");
        side_del(StorageKey::AutoAccept, &pet_id);
        set_total(T_AUTO_DEPOSITS, total(T_AUTO_DEPOSITS).saturating_sub(r.deposit.0));
        log!("{}", serde_json_event("auto_accept_cleared", near_sdk::serde_json::json!({"pet_id":pet_id})));
        self.send(r.owner, r.deposit.0)
    }

    /// A pet's auto-accept rules, if any (the owner who set them must still own the pet for them to work).
    pub fn auto_accept_of(&self, pet_id: PetId) -> Option<AutoAccept> {
        side_get(StorageKey::AutoAccept, &pet_id)
    }

    /// How many duels between two pets were accepted in the last 7 days (at most 3 are).
    pub fn pair_duels(&self, pet_a: PetId, pet_b: PetId) -> u32 {
        pair_recent(&pet_a, &pet_b).len() as u32
    }

    /// The earliest time a duel's riddle may be drawn, if an Odds market holds it (`hold_duel_draw`).
    pub fn draw_hold(&self, duel_id: DuelId) -> Option<U64> {
        side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).map(U64)
    }

    pub fn odds_contract(&self) -> Option<AccountId> {
        side_get(StorageKey::OddsAccount, &0u8)
    }

    /// A duel's riddle draw: its pinned pool, and once drawn the seed and index (None: not a drawn duel).
    pub fn duel_draw(&self, duel_id: DuelId) -> Option<DuelDrawView> {
        self.round_view(duel_id, 1)
    }

    /// Every round's draw of a duel, in order: round 1 (as `duel_draw`), then rounds 2 and 3 of a
    /// sudden-death duel once drawn.
    pub fn duel_round_draws(&self, duel_id: DuelId) -> Vec<DuelDrawView> {
        (1..=ESTIMATE_ROUND).map_while(|r| self.round_view(duel_id, r)).collect()
    }

    fn round_view(&self, duel_id: DuelId, round: u8) -> Option<DuelDrawView> {
        let d: DuelDraw = round_draw(duel_id, round)?;
        let pools = pool_version(d.pools);
        Some(DuelDrawView {
            duel_id: U64(duel_id),
            pools_version: d.pools,
            pool: d.pool,
            root: pools.roots[d.pool as usize].clone(),
            size: pools.sizes[d.pool as usize],
            seed: d.seed,
            index: d.index,
            drawn_at: d.drawn_at.map(U64),
            not_before: side_get::<u64, u64>(StorageKey::DrawHolds, &duel_id).map(U64),
            round,
        })
    }

    /// The draws of the latest duels: scans the `limit` (≤ 50) newest duel ids.
    pub fn recent_duel_draws(&self, limit: Option<u32>) -> Vec<DuelDrawView> {
        let n = limit.unwrap_or(20).min(50) as u64;
        let end = self.next_duel;
        (end.saturating_sub(n)..end).rev().filter_map(|id| self.duel_draw(id)).collect()
    }

    /// The brain-size signer role for a level: "pet_small" (L1-4), "pet_medium" (L5-9), "pet_big" (L10+).
    pub fn tier_for_level(&self, level: u32) -> String {
        ROLES[signed::tier_of(level) as usize].to_string()
    }

    // =================================================================== admin

    /// Everything the arena holds for others: escrowed bounties, the fees and NEAR owed after a
    /// failed transfer. The admin page compares this with the account balance minus the storage stake.
    pub fn owed(&self) -> U128 {
        U128(self.owed_now())
    }

    pub fn fees_balance(&self) -> U128 {
        U128(self.fees)
    }

    #[payable]
    pub fn withdraw_fees(&mut self, amount: U128) -> Promise {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        require!(amount.0 <= self.fees, "Not that much in fees");
        self.fees -= amount.0;
        require!(self.solvent(amount.0, 0), "The arena would not cover what it owes after this payment");
        self.transfer(self.config.admin.clone(), amount.0)
    }

    /// Admin only: open or close combat duels (rule 6). Closed, `create_duel` refuses a combat challenge; duels
    /// already made fight as before. Attach 1 yoctoNEAR.
    #[payable]
    pub fn set_combat_open(&mut self, open: bool) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        set_total(T_COMBAT_OPEN, open as u128);
    }
    pub fn combat_open(&self) -> bool {
        total(T_COMBAT_OPEN) == 1
    }

    #[payable]
    pub fn set_config(&mut self, config: Config) {
        near_sdk::assert_one_yocto();
        self.assert_admin();
        require!(config.referee_fee_bps <= 5_000 && config.job_fee_bps <= 5_000 && config.sale_fee_bps <= 5_000, "Fees are in basis points, at most 50%");
        // the pets contract holds every stake and pays every bounty: it can't be swapped for another account
        require!(config.pets == self.config.pets, "The pets contract cannot be changed");
        self.config = config;
    }

    pub fn get_config(&self) -> Config {
        self.config.clone()
    }

    fn forget_duel(&mut self, a: &PetId, b: &PetId, duel_id: DuelId) {
        for pet in [a, b] {
            if let Some(mut list) = self.duels_by_pet.get(pet).cloned() {
                list.retain(|d| *d != duel_id);
                // an empty list is deleted, not kept: every byte here is the arena's storage
                if list.is_empty() {
                    self.duels_by_pet.remove(pet);
                } else {
                    self.duels_by_pet.insert(pet.clone(), list);
                }
            }
        }
        self.open_ids.remove(&duel_id);
    }

    /// Why a duel can't be pruned yet, if it can't: it must have ended, its money must have
    /// landed, and 30 days must have passed since it ended (older records: since it was made).
    fn duel_unprunable(&self, duel_id: DuelId, duel: &Duel) -> Option<&'static str> {
        if !matches!(duel.status, DuelStatus::Settled | DuelStatus::Cancelled) {
            return Some("Only an ended duel can be cleared");
        }
        if in_flight(StorageKey::DuelsInFlight, duel_id) {
            return Some("This duel's stakes are still moving");
        }
        let ended = stamp_of(StorageKey::DuelEndedAt, duel_id, duel.created_at);
        (env::block_timestamp() <= ended + PRUNE_AFTER_NS).then_some("Ended duels are cleared 30 days after they end")
    }

    fn job_unprunable(&self, job_id: JobId, job: &Job) -> Option<&'static str> {
        if !matches!(job.status, JobStatus::Accepted | JobStatus::Refunded) {
            return Some("Only an ended job can be cleared");
        }
        if in_flight(StorageKey::JobsInFlight, job_id) {
            return Some("This job's payment is still moving");
        }
        if in_flight(StorageKey::OwedTips, job_id) {
            return Some("This errand's tips are still owed: retry_tip first");
        }
        let ended = stamp_of(StorageKey::JobEndedAt, job_id, job.created_at);
        (env::block_timestamp() <= ended + PRUNE_AFTER_NS).then_some("Ended jobs are cleared 30 days after they end")
    }

    /// Anyone: clear a duel that ended (settled or cancelled) more than 30 days ago, giving its storage
    /// back. Its history stays in the contract's events.
    pub fn prune_duel(&mut self, duel_id: DuelId) {
        let duel = self.duels.get(&duel_id).cloned().expect("No such duel");
        if let Some(why) = self.duel_unprunable(duel_id, &duel) {
            env::panic_str(why);
        }
        self.duels.remove(&duel_id);
        self.forget_duel(&duel.pet_a, &duel.pet_b, duel_id);
        clear_duel_sides(duel_id);
    }

    /// Anyone: clear a job that ended (accepted or refunded) more than 30 days ago.
    pub fn prune_job(&mut self, job_id: JobId) {
        let job = self.jobs.get(&job_id).cloned().expect("No such job");
        if let Some(why) = self.job_unprunable(job_id, &job) {
            env::panic_str(why);
        }
        // a refunding job's bounty counts as held; an old one whose refund never came back goes with it
        if job.status == JobStatus::Refunded {
            self.shift_escrow(0, job.bounty.0);
        }
        self.jobs.remove(&job_id);
        unstamp(job_id);
    }

    /// Duels that `prune_duel` would clear now, among `limit` records from position `from_index`.
    pub fn prunable_duels(&self, from_index: Option<u32>, limit: Option<u32>) -> Prunable {
        let (from, n) = (from_index.unwrap_or(0), limit.unwrap_or(100).min(200));
        let ids = self.duels.iter().skip(from as usize).take(n as usize).filter(|(id, d)| self.duel_unprunable(**id, d).is_none()).map(|(id, _)| *id).collect();
        Prunable { ids, next: (from + n < self.duels.len()).then_some(from + n) }
    }

    /// Jobs that `prune_job` would clear now, among `limit` records from position `from_index`.
    pub fn prunable_jobs(&self, from_index: Option<u32>, limit: Option<u32>) -> Prunable {
        let (from, n) = (from_index.unwrap_or(0), limit.unwrap_or(100).min(200));
        let ids = self.jobs.iter().skip(from as usize).take(n as usize).filter(|(id, j)| self.job_unprunable(**id, j).is_none()).map(|(id, _)| *id).collect();
        Prunable { ids, next: (from + n < self.jobs.len()).then_some(from + n) }
    }

    /// Kept for callbacks scheduled before the upgrade (settlements used to end here).
    #[private]
    pub fn on_done(&mut self) {}

    /// A view on the pets contract with its JSON written by hand (pet ids are digits and account ids
    /// never hold a quote), which saves a serializer per call in the contract.
    fn pets_view(&self, method: &'static str, args: String) -> Promise {
        Promise::new(self.config.pets.clone()).function_call(method, args.into_bytes(), NearToken::from_yoctonear(0), GAS_PETS_VIEW)
    }

    fn pets(&self) -> ext_pets::PetsExt {
        ext_pets::ext(self.config.pets.clone()).with_static_gas(GAS_PETS_CALL)
    }

    fn assert_brain(&self) {
        require!(env::predecessor_account_id() == self.config.brain, "Only the brain may call this");
    }
    fn assert_admin(&self) {
        require!(env::predecessor_account_id() == self.config.admin, "Only the admin may call this");
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod panel_real;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod feed_tests;
