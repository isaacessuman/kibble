//! Kibble arena: escrow and settlement for riddle duels, jobs and fixed-price pet sales.
//!
//! Pet money never leaves the pets contract: duel stakes are locked and moved there by
//! ledger calls that only this contract may make. Job bounties and sale prices are paid
//! by people, so that NEAR is escrowed here and forwarded on settlement.

use near_sdk::json_types::U128;
use near_sdk::serde::Deserialize;
use near_sdk::store::{IterableMap, IterableSet, LookupMap};
use near_sdk::{
    env, ext_contract, log, near, require, AccountId, BorshStorageKey, Gas, NearToken,
    PanicOnDefault, Promise, PromiseError, PromiseOrValue,
};

pub type PetId = String;
pub type DuelId = u64;
pub type JobId = u64;

const GAS_PETS_CALL: Gas = Gas::from_tgas(20);
/// Callbacks that only write state. A callback that schedules more promises needs GAS_CALLBACK_CHAIN.
const GAS_CALLBACK: Gas = Gas::from_tgas(10);
const GAS_CALLBACK_CHAIN: Gas = Gas::from_tgas(40);
const DAY_NS: u64 = 86_400_000_000_000;
/// An open challenge nobody accepts expires after this long.
const CHALLENGE_TTL_NS: u64 = 2 * DAY_NS;
const ONE_YOCTO: NearToken = NearToken::from_yoctonear(1);
const BPS: u128 = 10_000;

#[derive(BorshStorageKey)]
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
}

/// A job may have at most this many applicants, so its record (paid for by the arena) stays small.
const MAX_APPLICANTS: usize = 20;
/// Open challenges a pet may have out at once, and waiting for it: the arena pays their storage.
const MAX_OPEN_BY_PET: usize = 3;
const MAX_OPEN_AT_PET: usize = 10;
/// Ended duels and jobs can be cleared by anyone after this long, giving their storage back
/// (their history stays in the events).
const PRUNE_AFTER_NS: u64 = 30 * 86_400_000_000_000;

fn stamp(key: StorageKey, id: u64) {
    let mut m: LookupMap<u64, u64> = LookupMap::new(key);
    m.insert(id, env::block_timestamp());
}
fn stamp_of(key: StorageKey, id: u64, fallback: u64) -> u64 {
    let m: LookupMap<u64, u64> = LookupMap::new(key);
    m.get(&id).copied().unwrap_or(fallback)
}
fn unstamp(id: u64) {
    for key in [StorageKey::AssignedAt, StorageKey::DeliveredAt] {
        let mut m: LookupMap<u64, u64> = LookupMap::new(key);
        m.remove(&id);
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
    /// when it locks the stake.
    pub fn create_duel(&mut self, pet_a: PetId, pet_b: PetId, stake: U128) -> Promise {
        assert_pet_id(&pet_a);
        assert_pet_id(&pet_b);
        require!(pet_a != pet_b, "A pet cannot duel itself");
        require!(stake.0 >= MIN_AMOUNT, "Stake at least 0.01 NEAR");
        let owner = env::predecessor_account_id();
        let open = |c: &Self, pet: &PetId, as_a: bool| c.duels_by_pet.get(pet).map(|l| l.iter().filter(|d| c.duels.get(d).is_some_and(|x| matches!(x.status, DuelStatus::Open | DuelStatus::Locking | DuelStatus::Accepting) && (if as_a { &x.pet_a == pet } else { &x.pet_b == pet }))).count()).unwrap_or(0);
        require!(open(self, &pet_a, true) < MAX_OPEN_BY_PET, "This pet already has three open challenges");
        require!(open(self, &pet_b, false) < MAX_OPEN_AT_PET, "That pet has too many challenges waiting");
        let id = self.next_duel;
        self.next_duel += 1;
        self.duels.insert(
            id,
            Duel {
                id,
                pet_a: pet_a.clone(),
                pet_b,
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
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .lock_stake_for(pet_a, stake, owner.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_stake_locked(id, false, owner))
    }

    /// The opponent's owner accepts; their stake is locked too.
    pub fn accept_duel(&mut self, duel_id: DuelId) -> Promise {
        let owner = env::predecessor_account_id();
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        require!(duel.owner_a != owner, "You cannot accept your own challenge");
        // ownership first, and only then the duel is held for this accept: a stranger's accept never
        // touches the duel, so nobody can keep a challenge busy by accepting it over and over
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .is_owner(duel.pet_b.clone(), owner.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_accept_checked(duel_id, owner))
    }

    #[private]
    pub fn on_accept_checked(&mut self, duel_id: DuelId, owner: AccountId, #[callback_result] is_owner: Result<bool, PromiseError>) -> PromiseOrValue<bool> {
        if !is_owner.unwrap_or(false) {
            log!("accept of duel {} refused: {} does not own the challenged pet", duel_id, owner);
            return PromiseOrValue::Value(false);
        }
        let Some(duel) = self.duels.get_mut(&duel_id) else { return PromiseOrValue::Value(false) };
        if duel.status != DuelStatus::Open {
            return PromiseOrValue::Value(false);
        }
        // one accept at a time: the status flips here, so a second accept or a cancel waits for the callback
        duel.status = DuelStatus::Accepting;
        duel.owner_b = Some(owner.clone());
        let (pet_b, stake) = (duel.pet_b.clone(), duel.stake);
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
            if ok {
                duel.status = DuelStatus::Accepted;
                duel.owner_b = Some(owner);
                stamp(StorageKey::AcceptedAt, duel_id);
                self.open_ids.remove(&duel_id);
                log!("duel {} accepted", duel_id);
            } else {
                duel.status = DuelStatus::Open;
                duel.owner_b = None;
                log!("duel {} accept failed: stake not locked", duel_id);
            }
        } else {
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
                self.duels.remove(&duel_id);
                log!("duel {} dropped: challenger stake not locked", duel_id);
            }
        }
        ok
    }

    #[private]
    pub fn on_cancel_unlocked(&mut self, duel_id: DuelId, #[callback_result] unlocked: Result<(), PromiseError>) {
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        if unlocked.is_ok() {
            let (a, b) = (duel.pet_a.clone(), duel.pet_b.clone());
            self.duels.remove(&duel_id);
            self.forget_duel(&a, &b, duel_id);
            log!("duel {} cancelled and cleared", duel_id);
        } else {
            // the stake is still locked, so the challenge is still live
            duel.status = DuelStatus::Open;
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

    /// Anyone may close a challenge nobody accepted within two days; the stake unlocks into the
    /// challenger pet's own bowl, so no money goes anywhere else. The hourly check calls this.
    pub fn expire_duel(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Open, "Duel is not open");
        require!(env::block_timestamp().saturating_sub(duel.created_at) >= CHALLENGE_TTL_NS, "The challenge is still fresh");
        log!("duel {} expired unaccepted", duel_id);
        self.close_open(duel_id)
    }

    fn close_open(&mut self, duel_id: DuelId) -> Promise {
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        duel.status = DuelStatus::Cancelled;
        self.open_ids.remove(&duel_id);
        let (pet_a, stake) = (duel.pet_a.clone(), duel.stake);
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
        let accepted_at = stamp_of(StorageKey::AcceptedAt, duel_id, duel.created_at);
        require!(env::block_timestamp().saturating_sub(accepted_at) >= DAY_NS, "Give the referee a day first");
        duel.status = DuelStatus::Settled;
        duel.winner = Some(Winner::Draw);
        duel.reason = Some("No verdict within a day; both stakes returned.".into());
        let (a, b, stake) = (duel.pet_a.clone(), duel.pet_b.clone(), duel.stake.0);
        let p = self.pets().unlock(a, U128(stake)).and(self.pets().unlock(b, U128(stake)));
        self.done(p)
    }

    /// Brain only: record the riddle, answers and verdict, and settle the pot.
    /// Winner takes both stakes minus the referee fee; a draw returns both stakes.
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
        let duel = self.duels.get_mut(&duel_id).expect("No such duel");
        require!(duel.status == DuelStatus::Accepted, "Duel is not accepted");
        duel.status = DuelStatus::Settled;
        duel.riddle_hash = Some(riddle_hash);
        duel.referee = referee.clone();
        duel.winner = Some(winner);
        duel.reason = Some(reason);
        let (a, b, stake) = (duel.pet_a.clone(), duel.pet_b.clone(), duel.stake.0);
        let fee_each = stake * self.config.referee_fee_bps as u128 / BPS;
        let referee_target = match &referee {
            Some(r) => PayTo::Pet { pet_id: r.clone(), reason: "referee".into() },
            None => PayTo::Treasury,
        };
        let (win, lose) = match winner {
            Winner::A => (a, b),
            Winner::B => (b, a),
            Winner::Draw => {
                let p = self.pets().unlock(a, U128(stake)).and(self.pets().unlock(b, U128(stake)));
                return PromiseOrValue::Promise(self.done(p));
            }
        };
        // Winner: own stake back; loser's stake minus the fee; fee to the referee.
        let p = self
            .pets()
            .unlock(win.clone(), U128(stake))
            .and(self.pets().pay_from_locked(
                lose.clone(),
                U128(stake - fee_each),
                PayTo::Pet { pet_id: win, reason: "duel_win".into() },
            ))
            .and(self.pets().pay_from_locked(lose.clone(), U128(fee_each), referee_target))
            .and(self.pets().record(lose, "duel_loss".into(), None));
        PromiseOrValue::Promise(self.done(p))
    }

    pub fn get_duel(&self, duel_id: DuelId) -> Option<Duel> {
        self.duels.get(&duel_id).cloned()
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
    #[payable]
    pub fn post_job(&mut self, kind: String, brief_hash: String) -> Job {
        let bounty = env::attached_deposit().as_yoctonear();
        require!(bounty >= MIN_AMOUNT, "Attach a bounty of at least 0.01 NEAR");
        require!(["naming", "summary", "writing"].contains(&kind.as_str()), "Unknown job kind");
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
        self.jobs.insert(id, job.clone());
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
        job.assigned = Some(pet_id);
        job.status = JobStatus::Assigned;
        stamp(StorageKey::AssignedAt, job_id);
    }

    /// Brain only: the assigned pet delivered. The text lives off-chain; its hash lives here.
    pub fn deliver(&mut self, job_id: JobId, output_hash: String) {
        self.assert_brain();
        assert_short(&output_hash, 128, "output_hash");
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        require!(job.status == JobStatus::Assigned, "Job is not assigned");
        job.output_hash = Some(output_hash);
        job.status = JobStatus::Delivered;
        stamp(StorageKey::DeliveredAt, job_id);
    }

    /// Poster accepts and rates. Bounty minus the arena fee is credited to the pet.
    pub fn accept(&mut self, job_id: JobId, rating: u8) -> Promise {
        require!((1..=5).contains(&rating), "Rating is 1 to 5");
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        require!(job.status == JobStatus::Delivered, "Nothing delivered yet");
        job.status = JobStatus::Accepted;
        job.rating = Some(rating);
        let pet = job.assigned.clone().expect("No pet assigned");
        let fee = job.bounty.0 * self.config.job_fee_bps as u128 / BPS;
        let pay = job.bounty.0 - fee;
        // the fee is booked, and the rating recorded, only once the pet has actually been paid
        self.pets()
            .with_attached_deposit(NearToken::from_yoctonear(pay))
            .credit(pet, format!("job:{}", job_id))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_credited(job_id, U128(fee), Some(rating)))
    }

    /// Poster rejects. The first rejection asks for one revision; the second refunds.
    pub fn reject(&mut self, job_id: JobId) -> Option<Promise> {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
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
        Promise::new(poster)
            .transfer(NearToken::from_yoctonear(bounty))
            .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_refunded(job_id, was))
    }

    #[private]
    pub fn on_refunded(&mut self, job_id: JobId, was: JobStatus, #[callback_result] sent: Result<(), PromiseError>) {
        if sent.is_ok() {
            self.jobs.remove(&job_id);
            unstamp(job_id);
            log!("job {} refunded and cleared", job_id);
        } else if let Some(job) = self.jobs.get_mut(&job_id) {
            job.status = was;
            log!("job {} refund failed; the bounty stays escrowed, try again", job_id);
        }
    }

    #[private]
    pub fn on_credited(&mut self, job_id: JobId, fee: U128, rating: Option<u8>, #[callback_result] credited: Result<near_sdk::serde_json::Value, PromiseError>) -> PromiseOrValue<()> {
        if credited.is_err() {
            // the attached pay came back to this account; put the job back so the poster can accept
            // again (or, if the pet was retired, reject twice for a refund)
            if let Some(job) = self.jobs.get_mut(&job_id) {
                job.status = JobStatus::Delivered;
            }
            log!("job {} payment failed; delivered again, accept to retry", job_id);
            return PromiseOrValue::Value(());
        }
        self.fees += fee.0;
        match (rating, self.jobs.get(&job_id).and_then(|j| j.assigned.clone())) {
            (Some(r), Some(pet)) => PromiseOrValue::Promise(self.pets().record(pet, "job_rated".into(), Some(r))),
            _ => PromiseOrValue::Value(()),
        }
    }

    /// Poster cancels an open job and gets the bounty back. An assigned job that nobody delivered
    /// for three days can be cancelled too, so a bounty is never stuck.
    pub fn cancel_job(&mut self, job_id: JobId) -> Promise {
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        require!(job.poster == env::predecessor_account_id(), "Not your job");
        let assigned_at = stamp_of(StorageKey::AssignedAt, job_id, job.created_at);
        let stale = job.status == JobStatus::Assigned && env::block_timestamp().saturating_sub(assigned_at) >= 3 * DAY_NS;
        require!(job.status == JobStatus::Open || stale, "Only open jobs, or jobs assigned three days ago and still not delivered, can be cancelled");
        self.refund(job_id)
    }

    /// The worker's owner may claim a delivered job the poster has ignored for a week: paid, unrated.
    pub fn claim_job(&mut self, job_id: JobId) -> Promise {
        let job = self.jobs.get(&job_id).expect("No such job");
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
        let job = self.jobs.get_mut(&job_id).expect("No such job");
        if job.status != JobStatus::Delivered {
            return PromiseOrValue::Value(false);
        }
        job.status = JobStatus::Accepted;
        let pet = job.assigned.clone().expect("No pet assigned");
        let fee = job.bounty.0 * self.config.job_fee_bps as u128 / BPS;
        let pay = job.bounty.0 - fee;
        PromiseOrValue::Promise(
            self.pets()
                .with_attached_deposit(NearToken::from_yoctonear(pay))
                .credit(pet, format!("job:{}", job_id))
                .then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK_CHAIN).on_credited(job_id, U128(fee), None)),
        )
    }

    pub fn get_job(&self, job_id: JobId) -> Option<Job> {
        self.jobs.get(&job_id).cloned()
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
    }

    pub fn unlist(&mut self, pet_id: PetId) {
        let listing = self.listings.get(&pet_id).expect("Not listed");
        require!(listing.seller == env::predecessor_account_id(), "Not your listing");
        self.listings.remove(&pet_id);
    }

    /// Buy a listed pet. Attach the price. The NFT moves first; the seller is paid only
    /// when the transfer succeeds, otherwise the buyer is refunded.
    #[payable]
    pub fn buy(&mut self, pet_id: PetId) -> Promise {
        let listing = self.listings.get(&pet_id).expect("Not listed").clone();
        let paid = env::attached_deposit().as_yoctonear();
        require!(paid == listing.price.0, "Attach exactly the price");
        let buyer = env::predecessor_account_id();
        require!(buyer != listing.seller, "You already own it");
        self.listings.remove(&pet_id);
        ext_pets::ext(self.config.pets.clone())
            .with_static_gas(GAS_PETS_CALL)
            .with_attached_deposit(ONE_YOCTO)
            .nft_transfer(buyer.clone(), pet_id.clone(), Some(listing.approval_id), Some("kibble market".into()))
            .then(
                Self::ext(env::current_account_id())
                    .with_static_gas(GAS_CALLBACK)
                    .on_sold(pet_id, listing.seller, buyer, U128(paid), listing.price),
            )
    }

    #[private]
    pub fn on_sold(
        &mut self,
        pet_id: PetId,
        seller: AccountId,
        buyer: AccountId,
        paid: U128,
        price: U128,
        #[callback_result] transferred: Result<(), PromiseError>,
    ) -> Promise {
        if transferred.is_err() {
            log!("sale of {} failed, refunding {}", pet_id, buyer);
            return Promise::new(buyer).transfer(NearToken::from_yoctonear(paid.0));
        }
        let fee = price.0 * self.config.sale_fee_bps as u128 / BPS;
        self.fees += fee;
        log!("sold {} to {} for {} (paid {})", pet_id, buyer, price.0, paid.0);
        Promise::new(seller).transfer(NearToken::from_yoctonear(price.0 - fee))
    }

    pub fn get_listing(&self, pet_id: PetId) -> Option<Listing> {
        self.listings.get(&pet_id).cloned()
    }

    pub fn listings(&self, limit: Option<u32>) -> Vec<Listing> {
        self.listings.iter().map(|(_, l)| l.clone()).take(limit.unwrap_or(40).min(100) as usize).collect()
    }

    // =================================================================== admin

    /// Everything the arena holds for others: escrowed bounties plus the fees. The admin page
    /// compares this with the account balance minus the storage stake.
    pub fn owed(&self) -> U128 {
        let escrow: u128 = self.jobs.iter().filter(|(_, j)| matches!(j.status, JobStatus::Open | JobStatus::Assigned | JobStatus::Delivered | JobStatus::Refunded)).map(|(_, j)| j.bounty.0).sum();
        U128(escrow + self.fees)
    }

    pub fn fees_balance(&self) -> U128 {
        U128(self.fees)
    }

    pub fn withdraw_fees(&mut self, amount: U128) -> Promise {
        self.assert_admin();
        require!(amount.0 <= self.fees, "Not that much in fees");
        self.fees -= amount.0;
        Promise::new(self.config.admin.clone()).transfer(NearToken::from_yoctonear(amount.0))
    }

    pub fn set_config(&mut self, config: Config) {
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

    /// Anyone: clear a duel that ended (settled or cancelled) more than 30 days ago, giving its storage
    /// back. Its history stays in the contract's events.
    pub fn prune_duel(&mut self, duel_id: DuelId) {
        let duel = self.duels.get(&duel_id).cloned().expect("No such duel");
        require!(matches!(duel.status, DuelStatus::Settled | DuelStatus::Cancelled), "Only an ended duel can be cleared");
        require!(env::block_timestamp() > duel.created_at + PRUNE_AFTER_NS, "Ended duels are cleared after 30 days");
        self.duels.remove(&duel_id);
        self.forget_duel(&duel.pet_a, &duel.pet_b, duel_id);
        let mut m: LookupMap<u64, u64> = LookupMap::new(StorageKey::AcceptedAt);
        m.remove(&duel_id);
    }

    /// Anyone: clear a job that ended (accepted or refunded) more than 30 days ago.
    pub fn prune_job(&mut self, job_id: JobId) {
        let job = self.jobs.get(&job_id).cloned().expect("No such job");
        require!(matches!(job.status, JobStatus::Accepted | JobStatus::Refunded), "Only an ended job can be cleared");
        require!(env::block_timestamp() > job.created_at + PRUNE_AFTER_NS, "Ended jobs are cleared after 30 days");
        self.jobs.remove(&job_id);
        unstamp(job_id);
    }

    /// NEAR forbids returning a joint (`.and`) promise; a trailing callback makes it returnable.
    fn done(&self, p: Promise) -> Promise {
        p.then(Self::ext(env::current_account_id()).with_static_gas(GAS_CALLBACK).on_done())
    }

    #[private]
    pub fn on_done(&mut self) {}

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
