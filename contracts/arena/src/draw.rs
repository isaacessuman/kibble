//! Drawn duel riddles (29 Oct): Kibble no longer picks a duel's riddle. The admin registers three public
//! riddle pools (easy, medium, hard: a Merkle root and a size each, with a one-day lock); a signed duel
//! pins the pools in force at accept and the pool its pets' average level gives; after accept, anyone
//! calls `draw_duel_riddle`, which takes the block's randomness and fixes the riddle's index. Settling
//! reveals that riddle with its Merkle proof.
//!
//! The tree is the odds contract's (contracts/odds/src/draw.rs, upgrade 14) and the app's
//! (lib/riddle-pool-math.ts): leaves sha256(0x00 ‖ riddle3 preimage), nodes sha256(0x01 ‖ left ‖ right),
//! a level with an odd count carries its last node up unpaired. The pick is `draw::picks` for one slot.

use crate::signed::{self, RiddleReveal};
use near_sdk::env;
use near_sdk::near;

/// Easy, medium and hard (and the estimate pool, ESTIMATE_POOL); at most 4096 riddles a pool (30 Oct: the bank grows by about 100 a week). A
/// proof is then at most 12 hashes, and a draw is one hash whatever the size.
pub const POOLS: usize = 3;
pub const MAX_POOL: u32 = 4096;

/// The pools as registered.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct RiddlePools {
    /// one Merkle root per pool (easy, medium, hard), 64 lowercase hex
    pub roots: Vec<String>,
    /// how many riddles each pool holds
    pub sizes: Vec<u32>,
}

/// The estimate pool (7 Nov): a fourth pool, of questions with a number for an answer, that a rule-7 duel
/// plays after three tied rounds (signed::ESTIMATE_ROUND). A pool set may have it or not.
pub const ESTIMATE_POOL: usize = 3;

/// The estimate round's two questions from its seed: pet A's `pick(seed)`, pet B's from sha256(seed ‖ "b"),
/// never A's while the pool has another (lib/estimate.ts estimatePicks).
pub fn estimate_picks(seed: &[u8], size: u32) -> (u32, u32) {
    let a = pick(seed, size);
    let mut s = seed.to_vec();
    s.extend_from_slice(b"b");
    (a, pick_fresh(&env::sha256_array(&s), size, &[a]))
}

pub fn check_pools(p: &RiddlePools) -> Result<(), &'static str> {
    let n = p.roots.len();
    if !(n == POOLS || n == POOLS + 1) || p.sizes.len() != n {
        return Err("Pass three pools (easy, medium, hard), and a fourth for estimates if any: one root and one size each");
    }
    if !p.roots.iter().all(|r| signed::is_hex(r, 64) && *r == r.to_ascii_lowercase()) {
        return Err("Each pool root is 64 lowercase hex characters");
    }
    if !p.sizes.iter().all(|s| *s >= 1 && *s <= MAX_POOL) {
        return Err("Each pool holds between 1 and 4096 riddles");
    }
    Ok(())
}

/// The pool a duel draws from: the pets' average level, rounded half up (lib/arena.ts duelRiddle's
/// difficulty: hard from 10, medium from 4).
pub fn pool_for(level_a: u32, level_b: u32) -> u8 {
    let avg = (level_a as u64 + level_b as u64).div_ceil(2);
    if avg >= 10 {
        2
    } else if avg >= 4 {
        1
    } else {
        0
    }
}

pub fn leaf(r: &RiddleReveal) -> [u8; 32] {
    let mut b = vec![0u8];
    b.extend_from_slice(signed::preimage_v3(r).as_bytes());
    env::sha256_array(&b)
}

fn node(l: &[u8; 32], r: &[u8; 32]) -> [u8; 32] {
    let mut b = Vec::with_capacity(65);
    b.push(1u8);
    b.extend_from_slice(l);
    b.extend_from_slice(r);
    env::sha256_array(&b)
}

fn unhex32(s: &str) -> Option<[u8; 32]> {
    if !signed::is_hex(s, 64) {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}

/// Does `proof` (siblings bottom-up, 64 hex each) put `leaf` at `index` of a pool of `size` under
/// `root_hex`? Every sibling must be used.
pub fn verify(leaf: [u8; 32], index: u32, size: u32, proof: &[String], root_hex: &str) -> bool {
    if index >= size {
        return false;
    }
    let (mut h, mut i, mut n, mut k) = (leaf, index as u64, size as u64, 0usize);
    while n > 1 {
        let last_alone = i == n - 1 && n % 2 == 1;
        if !last_alone {
            let Some(s) = proof.get(k).and_then(|x| unhex32(x)) else { return false };
            k += 1;
            h = if i % 2 == 0 { node(&h, &s) } else { node(&s, &h) };
        }
        i /= 2;
        n = n.div_ceil(2);
    }
    k == proof.len() && signed::hex(&h) == root_hex
}

/// The index a seed gives in a pool of `size`: `draw::picks` for a single slot (k = 0, j = 0).
pub fn pick(seed: &[u8], size: u32) -> u32 {
    let mut b = seed.to_vec();
    b.extend_from_slice(&0u32.to_be_bytes());
    b.extend_from_slice(&0u32.to_be_bytes());
    let h = env::sha256_array(&b);
    (u64::from_be_bytes(h[..8].try_into().unwrap()) % size as u64) as u32
}

/// The pool round `round` of a sudden-death duel draws from: the duel's pool for round 1, one harder each
/// round after, hard at most (lib/duel-pools.ts roundPool).
pub fn round_pool(pool: u8, round: u8) -> u8 {
    (pool as u32 + round.saturating_sub(1) as u32).min(POOLS as u32 - 1) as u8
}

/// The pool a later round of a personal duel (rule 4) draws from, after the tied rounds before it: one
/// harder after both pets were right, one easier after both were wrong, within easy to hard
/// (lib/duel-pools.ts pathPool). The rounds' own draws can't know this (the judges rule after), so the
/// round's seed is drawn alone and its riddle is worked out from the seed at settlement.
pub fn path_pool(pool: u8, ties: &[(bool, bool)]) -> u8 {
    ties.iter().fold(pool, |p, (a, _)| if *a { (p + 1).min(POOLS as u8 - 1) } else { p.saturating_sub(1) })
}

/// The index a later round's seed gives: `pick`, stepped past (index + 1, mod size) any index an earlier
/// round drew from the same pool, so a duel never asks one riddle twice while the pool has another
/// (lib/duel-pools.ts roundPick).
pub fn pick_fresh(seed: &[u8], size: u32, taken: &[u32]) -> u32 {
    let mut i = pick(seed, size);
    if (taken.len() as u32) < size {
        while taken.contains(&i) {
            i = (i + 1) % size;
        }
    }
    i
}

/// The root of `leaves` (tests: the same tree the app builds).
#[cfg(test)]
pub fn root(leaves: &[[u8; 32]]) -> [u8; 32] {
    let mut level = leaves.to_vec();
    while level.len() > 1 {
        level = level.chunks(2).map(|c| if c.len() == 2 { node(&c[0], &c[1]) } else { c[0] }).collect();
    }
    level.first().copied().unwrap_or([0u8; 32])
}

/// A proof for `index` (tests).
#[cfg(test)]
pub fn proof(leaves: &[[u8; 32]], index: usize) -> Vec<String> {
    let (mut level, mut i, mut out) = (leaves.to_vec(), index, vec![]);
    while level.len() > 1 {
        if !(i == level.len() - 1 && level.len() % 2 == 1) {
            out.push(signed::hex(&level[i ^ 1]));
        }
        level = level.chunks(2).map(|c| if c.len() == 2 { node(&c[0], &c[1]) } else { c[0] }).collect();
        i /= 2;
    }
    out
}
