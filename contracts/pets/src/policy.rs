//! The spending policy: what a pet may spend per day and stake per duel, by level.
//! Everything is in yoctoNEAR. 1 NEAR = 1e24 yocto.

use crate::{Config, Pet};
use near_sdk::json_types::U128;
use near_sdk::near;

const MILLI_NEAR: u128 = 1_000_000_000_000_000_000_000;

/// Daily inference cap. Level 1 = 0.04 NEAR (about $0.20), +0.02 NEAR per level, capped at 1 NEAR.
pub fn daily_cap(level: u32) -> u128 {
    let milli = 40 + 20 * (level.saturating_sub(1) as u128);
    milli.min(1000) * MILLI_NEAR
}

/// Max stake per duel or job budget. Half the daily cap.
pub fn stake_cap(level: u32) -> u128 {
    daily_cap(level) / 2
}

#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PolicyView {
    pub pet_id_level: u32,
    pub daily_cap: U128,
    pub daily_spent: U128,
    pub daily_remaining: U128,
    pub stake_cap: U128,
    pub brain: near_sdk::AccountId,
    pub arena: near_sdk::AccountId,
    /// every way money can leave a pet's bowl (5 Nov scan: the list had fallen behind the contract)
    pub allowed_spends: Vec<String>,
    /// whether the owner can take the bowl's money out directly: never. They can retire the pet (the bowl
    /// back to them), and cash out a savings jar they asked for (`unsave`, paid about two days later)
    pub owner_can_withdraw: bool,
}

impl PolicyView {
    pub fn for_pet(pet: &Pet, config: &Config, now: u64) -> Self {
        let day = now / 86_400_000_000_000;
        let spent = if day == pet.day_index { pet.daily_spent } else { 0 };
        let cap = daily_cap(pet.level);
        PolicyView {
            pet_id_level: pet.level,
            daily_cap: U128(cap),
            daily_spent: U128(spent),
            daily_remaining: U128(cap.saturating_sub(spent)),
            stake_cap: U128(stake_cap(pet.level)),
            brain: config.brain.clone(),
            arena: config.arena.clone(),
            allowed_spends: ["inference", "duel_stake", "job", "looks", "savings_jar", "savings_cash_out", "gift_from_bowl", "standing_orders", "transfer_with_token", "retire"].iter().map(|s| s.to_string()).collect(),
            owner_can_withdraw: false,
        }
    }
}
