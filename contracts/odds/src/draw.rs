//! Upgrade 14: drawn riddles. A market no longer opens on one riddle the brain picked and kept secret
//! (which let whoever runs the brain ask the pinned model early and know the result). It opens on a
//! fingerprint of whole riddle pools, public in advance: a Merkle root per pool (`roots`, with each
//! pool's `sizes`) and, per slot (one for a riddle of the day, n − 1 matches for a Sunday), the pool it
//! draws from (`plan`). After trading closes anyone calls `draw_riddles`, which asks for the draw; the
//! callback `finish_riddle_draw`, a later receipt, takes NEAR's on-chain randomness from its own block and
//! fixes which riddle each slot gets (5 Nov: nothing batched with the ask can see the picks and revert them). Nobody, the brain included, can
//! know a slot's riddle while trading is open. Settling then reveals each riddle with its Merkle proof.
//!
//! Leaves are sha256(0x00 ‖ riddle3 preimage) and nodes sha256(0x01 ‖ left ‖ right), so a node can
//! never pass for a leaf. A level with an odd count carries its last node up unpaired.

use crate::referee::{self, RiddleReveal};
use crate::{Contract, ContractExt, Key, MarketKind, Status};
use near_sdk::json_types::U64;
use near_sdk::store::LookupMap;
use near_sdk::{env, log, near, require, Gas, Promise};

/// What `draw_riddles` must be given, far above its worst case, so no outcome can run out of gas.
pub const DRAW_GAS: Gas = Gas::from_tgas(100);
/// The gas `finish_riddle_draw` gets, fixed here so no caller can choose it (DRAW_GAS covers it and the ask).
pub const FINISH_GAS: Gas = Gas::from_tgas(70);
/// A draw asked but never finished (it can't run out of gas, but still) may be asked again after this.
pub const DRAW_RETRY_BLOCKS: u64 = 120;

/// Raw storage key of market `id`'s draw in flight (the block it was asked in), outside the contract
/// struct and every existing map, so the upgrade needs no state migration (as the lottery's PENDING_DRAW).
fn pending_key(id: u64) -> Vec<u8> {
    let mut k = b"riddle_draw_pending:".to_vec();
    k.extend_from_slice(&id.to_le_bytes());
    k
}

/// The block market `id`'s draw was asked in, if its callback hasn't run yet.
pub(crate) fn pending_of(id: u64) -> Option<u64> {
    env::storage_read(&pending_key(id)).map(|b| near_sdk::borsh::from_slice(&b).unwrap())
}

/// Whether market `id` has a draw asked within the last DRAW_RETRY_BLOCKS whose callback hasn't run (an
/// older one is taken as lost: it may be asked again, and no longer holds anything up).
pub(crate) fn drawing(id: u64) -> bool {
    pending_of(id).is_some_and(|at| env::block_height() < at + DRAW_RETRY_BLOCKS)
}

/// Nothing that depends on the draw runs while it is in flight, the ask's own block included.
pub(crate) fn assert_not_drawing(id: u64) {
    require!(!drawing(id), "The riddles are being drawn right now: try again in a moment");
}

/// At most three pools (easy, medium, hard) and 4096 riddles a pool (raised from 256 on 30 Oct, for a bank
/// that grows by about a hundred riddles a week; a proof is then at most 12 hashes).
pub const MAX_POOLS: usize = 3;
pub const MAX_POOL: u32 = 4096;

/// What a market commits to when it opens.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct RiddlePools {
    /// one Merkle root per pool, 64 lowercase hex
    pub roots: Vec<String>,
    /// how many riddles each pool holds
    pub sizes: Vec<u32>,
    /// per slot, the pool (index into `roots`) its riddle is drawn from
    pub plan: Vec<u8>,
}

/// A market's pools and, once drawn, the seed and each slot's riddle (its index in its pool).
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct RiddleDraw {
    pub pools: RiddlePools,
    /// the block's random seed at the draw, 64 hex
    pub seed: Option<String>,
    pub picks: Vec<u32>,
    pub drawn_at: Option<U64>,
}

pub fn check_pools(p: &RiddlePools, slots: usize) -> Result<(), String> {
    if p.roots.is_empty() || p.roots.len() > MAX_POOLS || p.roots.len() != p.sizes.len() {
        return Err("Pass one root and one size per riddle pool, three pools at most".into());
    }
    if !p.roots.iter().all(|r| referee::is_hex(r, 64) && *r == r.to_ascii_lowercase()) {
        return Err("Each pool root is 64 lowercase hex characters".into());
    }
    if !p.sizes.iter().all(|s| *s >= 1 && *s <= MAX_POOL) {
        return Err(format!("Each pool holds between 1 and {} riddles", MAX_POOL));
    }
    if p.plan.len() != slots || !p.plan.iter().all(|k| (*k as usize) < p.roots.len()) {
        return Err(format!("Pass one pool per slot ({} here)", slots));
    }
    Ok(())
}

pub fn leaf(r: &RiddleReveal) -> [u8; 32] {
    let mut b = vec![0u8];
    b.extend_from_slice(referee::preimage_v3(r).as_bytes());
    env::sha256_array(&b)
}

fn node(l: &[u8; 32], r: &[u8; 32]) -> [u8; 32] {
    let mut b = Vec::with_capacity(65);
    b.push(1u8);
    b.extend_from_slice(l);
    b.extend_from_slice(r);
    env::sha256_array(&b)
}

fn unhex(s: &str) -> Option<[u8; 32]> {
    if !referee::is_hex(s, 64) {
        return None;
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}

/// The root of `leaves` (the same tree the app builds, lib/riddle-pool.ts).
pub fn root(leaves: &[[u8; 32]]) -> [u8; 32] {
    let mut level = leaves.to_vec();
    while level.len() > 1 {
        level = level.chunks(2).map(|c| if c.len() == 2 { node(&c[0], &c[1]) } else { c[0] }).collect();
    }
    level.first().copied().unwrap_or([0u8; 32])
}

/// Does `proof` (siblings bottom-up, 64 hex each) put `leaf` at `index` of a pool of `size` under `root`?
/// Every sibling must be used: a proof with extra or missing hashes fails.
pub fn verify(leaf: [u8; 32], index: u32, size: u32, proof: &[String], root_hex: &str) -> bool {
    if index >= size {
        return false;
    }
    let (mut h, mut i, mut n, mut k) = (leaf, index as u64, size as u64, 0usize);
    while n > 1 {
        let last_alone = i == n - 1 && n % 2 == 1;
        if !last_alone {
            let Some(s) = proof.get(k).and_then(|x| unhex(x)) else { return false };
            k += 1;
            h = if i % 2 == 0 { node(&h, &s) } else { node(&s, &h) };
        }
        i /= 2;
        n = n.div_ceil(2);
    }
    k == proof.len() && referee::hex(&h) == root_hex
}

/// Each slot's riddle from the seed: for slot k, hash (seed ‖ k ‖ j) for j = 0, 1, … until the index is
/// one its pool hasn't given an earlier slot (repeats only once a pool is used up).
pub fn picks(seed: &[u8], pools: &RiddlePools) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::with_capacity(pools.plan.len());
    for (k, pool) in pools.plan.iter().enumerate() {
        let size = pools.sizes[*pool as usize];
        let used: Vec<u32> = pools.plan.iter().zip(out.iter()).filter(|(p, _)| *p == pool).map(|(_, x)| *x).collect();
        let mut j: u32 = 0;
        loop {
            let mut b = seed.to_vec();
            b.extend_from_slice(&(k as u32).to_be_bytes());
            b.extend_from_slice(&j.to_be_bytes());
            let h = env::sha256_array(&b);
            let cand = (u64::from_be_bytes(h[..8].try_into().unwrap()) % size as u64) as u32;
            if !used.contains(&cand) || used.len() as u32 >= size {
                out.push(cand);
                break;
            }
            j += 1;
        }
    }
    out
}

/// The seats of a bracket of `n` from the seed: Fisher–Yates, each swap index from sha256(seed ‖ "seat" ‖ i).
pub fn shuffle(seed: &[u8], n: usize) -> Vec<u8> {
    let mut v: Vec<u8> = (0..n as u8).collect();
    for i in (1..n).rev() {
        let mut b = seed.to_vec();
        b.extend_from_slice(b"seat");
        b.extend_from_slice(&(i as u32).to_be_bytes());
        let h = env::sha256_array(&b);
        let j = (u64::from_be_bytes(h[..8].try_into().unwrap()) % (i as u64 + 1)) as usize;
        v.swap(i, j);
    }
    v
}

pub(crate) fn draw_of(id: u64) -> Option<RiddleDraw> {
    LookupMap::<u64, RiddleDraw>::new(Key::RiddleDraws).get(&id).cloned()
}

pub(crate) fn set_draw(id: u64, d: RiddleDraw) {
    let mut m: LookupMap<u64, RiddleDraw> = LookupMap::new(Key::RiddleDraws);
    m.insert(id, d);
    m.flush();
}

/// The riddle revealed for `slot` of market `id` is the one the draw gave it, from the committed pool.
pub(crate) fn check_drawn(id: u64, slot: usize, riddle: &RiddleReveal, proof: &[String]) -> Result<(), String> {
    let d = draw_of(id).ok_or("This market wasn't opened on a riddle pool")?;
    if d.seed.is_none() {
        if pending_of(id).is_some() {
            return Err("The riddles are being drawn right now: try again in a moment".into());
        }
        return Err("The riddles haven't been drawn yet: call draw_riddles after the close".into());
    }
    // never in the draw's own block (as the lottery's `pay`): block timestamps strictly increase
    if d.drawn_at.is_some_and(|t| env::block_timestamp() <= t.0) {
        return Err("The riddles were drawn in this block: settle from the next one".into());
    }
    let pool = *d.pools.plan.get(slot).ok_or("No such slot")? as usize;
    let index = d.picks[slot];
    if !verify(leaf(riddle), index, d.pools.sizes[pool], proof, &d.pools.roots[pool]) {
        return Err(format!("That is not riddle {} of the committed pool for this slot", index));
    }
    Ok(())
}

#[near]
impl Contract {
    /// Anyone, once trading has closed: ask for the draw of a market opened on riddle pools (upgrade 14).
    /// The riddles are picked in `finish_riddle_draw`, a later receipt, from that receipt's on-chain
    /// randomness, so nothing batched with this call can see the picks (and revert them). Once per market;
    /// asked again only if a draw asked DRAW_RETRY_BLOCKS ago never finished. Read the picks with
    /// `riddle_draw_of` (the promise resolves to them too).
    pub fn draw_riddles(&mut self, market_id: U64) -> Promise {
        // first (5 Nov scan): the callback's gas is fixed, and this floor covers it and the ask
        require!(env::prepaid_gas() >= DRAW_GAS, "Attach at least 100 Tgas");
        let m = self.markets.get(&market_id.0).expect("No such market");
        require!(m.status == Status::Open, "Already ended");
        require!(env::block_timestamp() >= m.close_at, "The riddles are drawn only after trading closes");
        require!(matches!(m.kind, MarketKind::Riddle { .. } | MarketKind::Tournament { .. }), "Only riddle and Sunday markets draw riddles");
        let d = draw_of(market_id.0).expect("This market wasn't opened on a riddle pool");
        require!(d.seed.is_none(), "Already drawn");
        require!(!drawing(market_id.0), "The riddles are being drawn right now");
        env::storage_write(&pending_key(market_id.0), &near_sdk::borsh::to_vec(&env::block_height()).unwrap());
        Self::ext(env::current_account_id()).with_static_gas(FINISH_GAS).finish_riddle_draw(market_id)
    }

    /// The draw itself, in its own receipt: this receipt's seed picks each slot's riddle (and a Sunday's
    /// seats). Returns each slot's pick.
    #[private]
    pub fn finish_riddle_draw(&mut self, market_id: U64) -> Vec<u32> {
        require!(pending_of(market_id.0).is_some(), "No draw asked for that market");
        env::storage_remove(&pending_key(market_id.0));
        let m = self.markets.get(&market_id.0).cloned().expect("No such market");
        let mut d = draw_of(market_id.0).expect("This market wasn't opened on a riddle pool");
        // a draw asked twice (the first long late) finishes once; a market ended meanwhile is not drawn.
        // Neither panics, so the pending record goes either way
        if d.seed.is_some() || m.status != Status::Open {
            log!("riddle draw for market {} not needed (drawn or ended)", market_id.0);
            return d.picks;
        }
        let seed = env::random_seed();
        d.picks = picks(&seed, &d.pools);
        d.seed = Some(referee::hex(&seed));
        d.drawn_at = Some(U64(env::block_timestamp()));
        set_draw(market_id.0, d.clone());
        // a Sunday opened without a seat order gets one from the same randomness (verifiability, 28 Oct):
        // seats decide a lot (the first of a pair takes a drawn match), so nobody, the brain included,
        // chooses them or knows them while trading is open
        if matches!(m.kind, MarketKind::Tournament { .. }) {
            let mut orders: LookupMap<u64, Vec<u8>> = LookupMap::new(Key::BracketOrder);
            if !orders.contains_key(&market_id.0) {
                let order = shuffle(&seed, m.outcomes.len());
                log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"bracket_seated","data":{"id":market_id,"order":order}}));
                orders.insert(market_id.0, order);
                orders.flush();
            }
        }
        log!("EVENT_JSON:{}", near_sdk::serde_json::json!({"standard":"kibble-odds","version":"1.0.0","event":"riddles_drawn","data":{"id":market_id,"seed":d.seed,"picks":d.picks}}));
        d.picks
    }

    /// A market's riddle pools, and once drawn its seed and picks (upgrade 14).
    pub fn riddle_draw_of(&self, market_id: U64) -> Option<RiddleDraw> {
        draw_of(market_id.0)
    }
}
