use super::*;
use near_sdk::test_utils::{accounts, VMContextBuilder};
use near_sdk::{testing_env, NearToken};

const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const DAY: u64 = 86_400_000_000_000;

fn admin() -> AccountId { accounts(0) }
fn brain() -> AccountId { accounts(1) }
fn arena() -> AccountId { accounts(2) }
fn alice() -> AccountId { accounts(3) }
fn bob() -> AccountId { accounts(4) }
fn wrap() -> AccountId { accounts(5) }

fn config() -> Config {
    Config {
        admin: admin(),
        brain: brain(),
        arena: arena(),
        wrap_token: wrap(),
        mint_fee: U128(NEAR / 10),
        min_food: U128(NEAR / 5),
        feed_fee_bps: 200,
        base_uri: "https://kibble.gg/pets".to_string(),
        testnet_tools: true,
    }
}

/// The contract's own account in tests: a .testnet one, as the demo tools only run there (5 Nov audit).
fn home() -> AccountId { "pets.kibble.testnet".parse().unwrap() }
/// The contract's account on mainnet, where the demo tools must stay off.
fn mainnet() -> AccountId { "pets.kibble.near".parse().unwrap() }

fn ctx(predecessor: AccountId, deposit: u128, ts: u64) -> VMContextBuilder {
    let mut b = VMContextBuilder::new();
    b.current_account_id(home())
        .signer_account_id(predecessor.clone())
        .predecessor_account_id(predecessor)
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .block_timestamp(ts)
        .random_seed([7u8; 32]);
    b
}

/// The fee a stud is listed at, as a breeder would quote it.
fn stud_fee(c: &Contract, stud: &TokenId) -> Option<U128> {
    c.studs(0, 100).into_iter().find(|s| &s.pet.id == stud).map(|s| s.fee)
}

fn setup() -> Contract {
    testing_env!(ctx(admin(), 1, DAY).build());
    Contract::new(config())
}

/// Storage for a new pet comes out of the mint fee, so the treasury holds a little less than the fee.
fn about_fee(treasury: u128, fees: u128) {
    assert!(treasury <= fees && treasury >= fees - NEAR * 2 / 100, "treasury {} vs fees {}", treasury, fees);
}
/// The demo clock skips at most three days per call.
fn skip_days(c: &mut Contract, id: &TokenId, days: u32) {
    let mut left = days;
    while left > 0 { let d = left.min(3); c.fast_forward(id.clone(), d, false); left -= d; }
}
/// Pile on XP in bounded calls: the brain grants at most 100 a day (60 per call here), so this moves a day forward per
/// 60, and leaves the clock on a fresh day.
fn grant(c: &mut Contract, id: &TokenId, total: u32) {
    let mut left = total;
    // each call is its own transaction, so the mocked gas meter starts fresh every time
    let (who, mut ts) = (env::predecessor_account_id(), env::block_timestamp());
    while left > 0 { let x = left.min(60); testing_env!(ctx(who.clone(), 0, ts).build()); c.add_xp(id.clone(), x); left -= x; ts += DAY; }
    testing_env!(ctx(who, 0, ts).build());
}

/// A receipt as the app sends it: sha256 (hex) of the enclave's signed text.
const RECEIPT: &str = "a96793c6bdb1a1fa3b22b9ca8023b4c5d657291a6b788c2d2d1585d3812c3a62";
/// A real enclave-style signature over "<SIG_MODEL>:<SIG_REQ>:<SIG_RESP>" (EIP-191, test key 0x11…11,
/// address SIG_ADDR), whose sha256 is RECEIPT; SIG_OTHER is the same text signed by test key 0x22…22.
const SIG_MODEL: &str = "Qwen/Qwen3-Test";
const SIG_REQ: &str = "6b5eacc80f13368f01e2107935c6adaccd58cda3a709cc2faebe29c016ab8962";
const SIG_RESP: &str = "79125cf4b8dd0c47e86a3efe460c702a114d36425f5007d93dba5e8d26374f7c";
const SIG: &str = "0xd3f3256fcf5c74e1978638d11d986d4075a72efbb56fc38c40dd6516ea06d54f36dcf0ac675d55486beb9835d574e7284705d636e20375fa6b2ccd7ad5cf2e381b";
const SIG_ADDR: &str = "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a";
const SIG_OTHER: &str = "0x20d8bf45e676bc3c6df053ef64f3f9de19042070c0074cdea5b5e905820000a4795a823c473e55c316b4db751d3dd60d211db0d6d9d9c8d829706f78b418156b1b";
const SIG_OTHER_ADDR: &str = "0x1563915e194d8cfba1943570603f7606a3115508";
/// A transaction hash, as the evidence's NEARFS transaction.
const TXH: &str = "6jSCyM3KsCeFxsrjQ2sPM9Gd3hCR5qni5PsosRFKq2Ms";
/// What a thought costs at level 1 (lib/pets.ts THOUGHT_TIERS: 0.0012 NEAR).
const L1: u128 = 1_200_000_000_000_000_000_000;
/// A 64-hex root, different for every `n`.
fn hex64(n: u8) -> String { format!("{:02x}", n).repeat(32) }
/// Every test thought carries the one signed text these constants hold, so before a charge that stands for a
/// new reply the receipt is made unspent again (5 Nov audit: on chain a receipt pays once; see the replay tests).
fn fresh_receipt() {
    let r = proof::receipt_bytes(RECEIPT);
    let mut book = proof::charged_receipts();
    for n in 0..64u32 {
        let id: TokenId = n.to_string();
        if let Some(v) = book.get(&id).cloned() {
            book.insert(id, v.into_iter().filter(|x| *x != r).collect());
        }
    }
    book.flush();
}
/// One thought by the brain at the pet's own tier price, as the app charges it.
fn think(c: &mut Contract, id: &TokenId) -> PetView {
    // each charge is its own transaction on chain (its own log budget)
    let (who, ts) = (env::predecessor_account_id(), env::block_timestamp());
    testing_env!(ctx(who, 0, ts).build());
    let price = thought_price(c.get_pet(id.clone()).unwrap().level);
    fresh_receipt();
    c.charge_inference(id.clone(), U128(price), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-test".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()))
}
/// A thought that commits a diary root (and a prompt root).
fn think_root(c: &mut Contract, id: &TokenId, memory: &str, prompt: Option<&str>) -> PetView {
    let price = thought_price(c.get_pet(id.clone()).unwrap().level);
    fresh_receipt();
    c.charge_inference(id.clone(), U128(price), Some(memory.into()), Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-test".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()))
}
/// Sunday 1 Nov 2026 10:00 UTC (2026-W44), in ns.
const W44_NS: u64 = 1_793_527_200_000_000_000;
/// Kibble Odds' get_market answer for a tournament market.
fn odds_market(week: &str, outcomes: &[&str], winner: Option<u8>, status: &str, close_at: u64) -> serde_json::Value {
    serde_json::json!({"id":"7","kind":{"kind":"tournament","week":week},"question":"Who wins?","outcomes":outcomes,"status":status,"winner":winner,"close_at":close_at.to_string()})
}
/// A tournament prize as it lands: the brain's `award`, then its callback with Odds naming `id` the
/// final winner of `week` (close_at in that week).
fn award_won(c: &mut Contract, id: &TokenId, amount: u128, week: &str, market_id: u64) -> PetView {
    let ts = env::block_timestamp();
    testing_env!(ctx(brain(), 0, ts).build());
    let _ = c.award(id.clone(), U128(amount), format!("tournament:{}", week), U64(market_id));
    testing_env!(ctx(env::current_account_id(), 0, ts).build());
    let close = if week.contains("2026-") { W44_NS } else { 3 * DAY };
    let r = c.on_award_checked(id.clone(), U128(amount), week.into(), U64(market_id), Ok(odds_market(week.rsplit('-').next().unwrap(), &[id.as_str()], Some(0), "resolved", close)));
    testing_env!(ctx(brain(), 0, ts).build());
    r
}
/// A sponsorship paid as it lands: the admin's `pay_sponsor`, then its callback with Odds naming `id`.
fn sponsor_paid(c: &mut Contract, week: &str, id: &TokenId, close: u64) -> PetView {
    let ts = env::block_timestamp();
    testing_env!(ctx(admin(), 1, ts).build());
    let _ = c.pay_sponsor(week.into(), id.clone(), U64(7));
    testing_env!(ctx(env::current_account_id(), 0, ts).build());
    c.on_sponsor_checked(week.into(), id.clone(), Ok(odds_market(week.rsplit('-').next().unwrap(), &[id.as_str()], Some(0), "resolved", close)))
}

fn mint_for(c: &mut Contract, who: AccountId, food: u128) -> TokenId {
    testing_env!(ctx(who, NEAR / 10 + food, DAY).build());
    c.mint(uniq("Biscuit"), None, None).id
}

#[test]
fn mint_rolls_traits_and_holds_food() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let pet = c.get_pet(id.clone()).unwrap();
    assert!(pet.name.starts_with("Biscuit "));
    assert_eq!(pet.balance.0, NEAR, "mint fee goes to treasury, food to the pet");
    assert_eq!(pet.kibble, 8);
    assert_eq!(pet.level, 1);
    assert_eq!(pet.mood, Mood::Content);
    about_fee(c.treasury_balance().0, NEAR / 10);
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, alice());
    let md = c.nft_token(id).unwrap().metadata.unwrap();
    assert!(md.media.unwrap().ends_with("-halo.webp"), "the seed rolls a halo, and the media shows it from birth");
}

#[test]
#[should_panic(expected = "Attach at least mint_fee + min_food")]
fn mint_needs_fee_and_food() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 10, DAY).build());
    c.mint(uniq("Biscuit"), None, None);
}

#[test]
fn feed_takes_fee_and_wakes_a_sleeping_pet() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // drain it to sleep
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    assert_eq!(c.get_pet(id.clone()).unwrap().mood, Mood::Asleep);
    // the demo tool set the money aside, it did not take it
    assert_eq!(c.pantry_of(id.clone()).0, NEAR / 5);
    about_fee(c.treasury_balance().0, NEAR / 10);
    // a stranger feeds 1 NEAR: the pantry comes back with it
    testing_env!(ctx(bob(), NEAR, DAY + 10).build());
    let v = c.feed(id.clone());
    assert_eq!(v.balance.0, NEAR * 98 / 100 - FEEDER_STORAGE + NEAR / 5);
    assert_eq!(v.mood, Mood::Content);
    assert_eq!(v.fed_by, 1);
    assert_eq!(c.pantry_of(id.clone()).0, 0);
    about_fee(c.treasury_balance().0, NEAR / 10 + NEAR * 2 / 100);
}

// ----------------------------------------------------------- audit of 22 Oct

#[test]
fn retiring_a_starved_pet_refunds_the_pantry_too() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    testing_env!(ctx(alice(), 1, DAY).build());
    let _ = c.retire(id.clone(), None);
    assert!(c.get_pet(id.clone()).is_none());
    assert_eq!(c.pantry_of(id).0, 0);
}

#[test]
fn linking_a_wallet_drops_market_approvals() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    assert!(c.nft_is_approved(id.clone(), arena(), None));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.link_owner(id.clone(), bob());
    assert!(!c.nft_is_approved(id.clone(), arena(), None), "a listing must not survive a change of owner");
    assert_eq!(c.nft_token(id).unwrap().owner_id, bob());
}

#[test]
fn adopting_from_the_shelter_drops_market_approvals() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    // the pet is drained and forgotten for two weeks
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(bob(), NEAR / 5, 20 * DAY).build());
    let v = c.adopt_abandoned(id.clone());
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, bob());
    assert!(!c.nft_is_approved(id.clone(), arena(), None));
    // the adopter's food is the bowl; the pantry went back to the previous owner, not to the adopter
    assert_eq!(v.balance.0, NEAR / 5 * 98 / 100 - FEEDER_STORAGE);
    assert_eq!(c.pantry_of(id).0, 0);
}

#[test]
#[should_panic(expected = "Pet is asleep")]
fn a_pet_with_everything_locked_cannot_think_for_free() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // a high-level pet may stake its whole bowl
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &id, 100_000);
    testing_env!(ctx(arena(), 0, DAY).build());
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 5), alice()));
    testing_env!(ctx(brain(), 0, DAY).build());
    think(&mut c, &id);
}

#[test]
fn unlocking_wakes_a_pet_that_has_money_again() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &id, 100_000);
    testing_env!(ctx(arena(), 0, DAY).build());
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 5), alice()));
    testing_env!(ctx(brain(), 0, DAY).build());
    c.set_mood(id.clone(), Mood::Asleep);
    testing_env!(ctx(arena(), 0, DAY).build());
    c.unlock(id.clone(), U128(NEAR / 5));
    assert_ne!(c.get_pet(id).unwrap().mood, Mood::Asleep, "the view derives the mood from the bowl again");
}

#[test]
fn paying_a_retired_pet_goes_to_the_treasury_instead_of_failing() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR / 5);
    let b = mint_for(&mut c, bob(), NEAR / 5);
    testing_env!(ctx(arena(), 0, DAY).build());
    assert!(c.lock_stake_for(a.clone(), U128(NEAR / 50), alice()));
    testing_env!(ctx(bob(), 1, DAY).build());
    let _ = c.retire(b.clone(), None);
    let before = c.treasury_balance().0;
    testing_env!(ctx(arena(), 0, DAY).build());
    c.pay_from_locked(a, U128(NEAR / 50), PayTo::Pet { pet_id: b, reason: "duel_win".into() });
    assert_eq!(c.treasury_balance().0, before + NEAR / 50);
}

#[test]
#[should_panic(expected = "feed_fee_bps")]
fn config_fees_are_bounded() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_config(Config { feed_fee_bps: 9_000, ..config() });
}

#[test]
fn brain_charges_within_cap_and_pet_sleeps_at_zero() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5); // 0.2 NEAR
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    let v = think_root(&mut c, &id, &hex64(0xab), None);
    assert_eq!(v.balance.0, NEAR / 5 - L1);
    assert_eq!(v.thoughts, 1);
    assert_eq!(v.memory_root, Some(hex64(0xab)));
    // cap at level 1 is 0.04 NEAR: 33 thoughts at 0.0012 fit, the 34th does not
    for _ in 0..32 {
        think(&mut c, &id);
    }
    let pol = c.get_policy(id.clone()).unwrap();
    assert_eq!(pol.daily_remaining.0, pol.daily_cap.0 - 33 * L1);
    // next day the counter resets
    testing_env!(ctx(brain(), 0, DAY * 2 + 1).build());
    let v = think(&mut c, &id);
    assert_eq!(v.daily_spent.0, L1);
}

#[test]
#[should_panic(expected = "Daily cap reached")]
fn thoughts_stop_at_the_daily_cap() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    // a thought's XP can lift the level (and the cap) during the day; the brain's 100 XP a day keeps it low
    for _ in 0..100 {
        testing_env!(ctx(brain(), 0, DAY + 1).build());
        think(&mut c, &id);
    }
}

#[test]
#[should_panic(expected = "Only the brain may call this")]
fn only_brain_can_charge() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), 0, DAY + 1).build());
    think(&mut c, &id);
}

#[test]
#[should_panic(expected = "A thought at level 1 costs 1200000000000000000000 yoctoNEAR")]
fn the_brain_cannot_name_its_own_price() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id, U128(daily_cap(1)), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-1".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
}

#[test]
fn pet_sleeps_when_charged_to_zero() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // 33 thoughts a day at 0.0012 until the 0.2 NEAR is gone: the last one takes what is left
    let mut day = 1;
    while c.get_pet(id.clone()).unwrap().balance.0 > 0 {
        testing_env!(ctx(brain(), 0, DAY * day + 1).build());
        for _ in 0..33 {
            if c.get_pet(id.clone()).unwrap().balance.0 == 0 { break; }
            think(&mut c, &id);
        }
        day += 1;
    }
    let v = c.get_pet(id.clone()).unwrap();
    assert_eq!(v.balance.0, 0);
    assert_eq!(v.mood, Mood::Asleep);
}

#[test]
#[should_panic(expected = "Pet is asleep")]
fn asleep_pets_cannot_be_charged() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think(&mut c, &id);
}

#[test]
fn transfer_moves_the_balance_and_memory_with_the_token() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think_root(&mut c, &id, &hex64(1), None);
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, bob());
    let v = c.get_pet(id.clone()).unwrap();
    assert_eq!(v.balance.0, NEAR - L1);
    assert_eq!(v.memory_root, Some(hex64(1)));
    assert_eq!(c.pets_of(bob()).len(), 1);
    assert_eq!(c.pets_of(alice()).len(), 0);
}

#[test]
fn arena_locks_stakes_within_cap_and_credits_winnings() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let rival = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(arena(), 0, DAY + 1).build());
    assert!(!c.lock_stake_for(id.clone(), U128(stake_cap(1) + 1), alice()), "over the stake cap");
    assert!(!c.lock_stake_for(id.clone(), U128(NEAR / 100), bob()), "bob does not own it");
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 100), alice()));
    let v = c.get_pet(id.clone()).unwrap();
    assert_eq!(v.locked.0, NEAR / 100);
    assert_eq!(v.balance.0, NEAR - NEAR / 100);
    // the duel is lost: the stake goes to the rival, minus a referee fee to the treasury
    testing_env!(ctx(arena(), 0, DAY + 3).build());
    let before = c.treasury_balance().0;
    c.pay_from_locked(id.clone(), U128(NEAR / 200), PayTo::Pet { pet_id: rival.clone(), reason: "duel_win".into() });
    c.pay_from_locked(id.clone(), U128(NEAR / 200), PayTo::Treasury);
    c.record(id.clone(), "duel_loss".into(), None);
    assert_eq!(c.treasury_balance().0, before + NEAR / 200);
    let r = c.get_pet(rival).unwrap();
    assert_eq!(r.balance.0, NEAR + NEAR / 200);
    assert_eq!(r.duel_wins, 1);
    assert_eq!(r.earned.0, NEAR / 200);
    // later it wins a job and is credited 0.1 NEAR by the arena
    testing_env!(ctx(arena(), NEAR / 10, DAY + 4).build());
    let v = c.credit(id.clone(), "job:42".into());
    assert_eq!(v.balance.0, NEAR - NEAR / 100 + NEAR / 10);
    assert_eq!(v.earned.0, NEAR / 10);
    assert_eq!(v.jobs_done, 1);
    assert_eq!(v.duel_losses, 1);
    assert_eq!(v.locked.0, 0);
}

#[test]
#[should_panic(expected = "Only the arena may call this")]
fn only_arena_can_credit() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), NEAR, DAY + 1).build());
    c.credit(id, "job".into());
}

#[test]
fn intents_deposit_credits_the_named_pet() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(wrap(), 0, DAY + 1).build());
    let r = c.ft_on_transfer(bob(), U128(NEAR), format!("{{\"pet_id\":\"{}\"}}", id));
    assert!(matches!(r, PromiseOrValue::Promise(_)), "unwraps the wNEAR, then keeps everything");
    let v = c.get_pet(id).unwrap();
    assert_eq!(v.balance.0, NEAR / 5 + NEAR * 98 / 100 - FEEDER_STORAGE);
}

#[test]
#[should_panic(expected = "Only wNEAR is accepted")]
fn other_tokens_are_rejected() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(bob(), 0, DAY + 1).build());
    let _ = c.ft_on_transfer(bob(), U128(NEAR), format!("{{\"pet_id\":\"{}\"}}", id));
}

#[test]
fn retire_burns_and_refunds() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 1).build());
    let _ = c.retire(id.clone(), None);
    assert!(c.get_pet(id.clone()).is_none());
    assert!(c.nft_token(id).is_none());
    assert_eq!(c.nft_total_supply().0, 0);
}

#[test]
#[should_panic(expected = "Only the owner can retire a pet")]
fn only_owner_can_retire() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), 1, DAY + 1).build());
    let _ = c.retire(id, None);
}

#[test]
fn neglect_makes_a_pet_sad_and_fast_forward_shows_it() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 10 + NEAR, DAY * 10).build());
    let id = c.mint(uniq("Biscuit"), None, None).id;
    testing_env!(ctx(admin(), 1, DAY * 10 + 1).build());
    let v = c.fast_forward(id.clone(), 3, false);
    assert_eq!(v.mood, Mood::Sad);
    let md = c.nft_token(id).unwrap().metadata.unwrap();
    assert!(md.media.unwrap().ends_with("-sad.webp"), "metadata media follows the mood");
}

#[test]
fn leaderboards_sort() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR * 3);
    let rich = c.leaderboard("richest".into(), Some(2));
    assert_eq!(rich[0].id, b);
    assert_eq!(rich[1].id, a);
}

#[test]
fn unlock_returns_a_stake_after_a_draw() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(arena(), 0, DAY + 1).build());
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 100), alice()));
    c.unlock(id.clone(), U128(NEAR / 100));
    let v = c.get_pet(id.clone()).unwrap();
    assert_eq!(v.locked.0, 0);
    assert_eq!(v.balance.0, NEAR);
    assert!(c.is_owner(id.clone(), alice()));
    assert!(!c.is_owner(id, bob()));
}

#[test]
fn xp_levels_up_and_raises_the_cap() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    // 40 + 60 + 80 = 180 to reach level 4, 70 left towards the 100 that level 5 needs
    grant(&mut c, &id, 200);
    let v = c.add_xp(id.clone(), 50);
    assert_eq!(v.level, 4);
    assert_eq!(v.xp, 70);
    assert_eq!(v.xp_to_next, 100);
    assert_eq!(c.get_policy(id).unwrap().daily_cap.0, daily_cap(4));
    assert!(daily_cap(4) > daily_cap(1));
}

#[test]
fn thinking_and_feeding_earn_xp() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, 1).build());
    let v = think(&mut c, &id);
    assert_eq!(v.xp, 3);
    testing_env!(ctx(bob(), NEAR / 10, 2).build());
    let v = c.feed(id);
    assert_eq!(v.xp, 11);
}

#[test]
fn fed_by_counts_people_not_feeds() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), NEAR / 10, 2).build());
    c.feed(id.clone());
    testing_env!(ctx(bob(), NEAR / 10, 3).build());
    let v = c.feed(id.clone());
    assert_eq!(v.fed_by, 1, "the same person twice is one feeder");
    testing_env!(ctx(alice(), NEAR / 10, 4).build());
    let v = c.feed(id);
    assert_eq!(v.fed_by, 2);
}

#[test]
fn an_abandoned_pet_can_be_adopted_from_the_shelter() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    // the brain's demo tool drains the bowl and winds the clock back two weeks
    testing_env!(ctx(brain(), 0, 20 * DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(bob(), 0, 20 * DAY).build());
    assert_eq!(c.shelter(None).len(), 1);
    assert!(c.get_pet(id.clone()).unwrap().abandoned);
    testing_env!(ctx(bob(), NEAR / 5, 20 * DAY).build());
    let v = c.adopt_abandoned(id.clone());
    assert!(c.is_owner(id.clone(), bob()));
    assert!(v.balance.0 > 0);
    assert!(c.shelter(None).is_empty());
}

#[test]
fn the_shelter_lists_only_pets_that_can_leave() {
    // v17: a pet held for an open Odds market is abandoned but can't change hands, so the shelter doesn't
    // show it until the hold passes
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, 20 * DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(admin(), 1, 20 * DAY).build());
    c.hold_for_market(id.clone(), U64(21 * DAY));
    testing_env!(ctx(bob(), 0, 20 * DAY).build());
    assert!(c.shelter(None).is_empty(), "held: not on the cots");
    assert!(c.get_pet(id.clone()).unwrap().abandoned, "but abandoned all the same");
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), NEAR / 5, 20 * DAY).build()); c.adopt_abandoned(id.clone()); }), "the adopt call refuses it too");
    testing_env!(ctx(bob(), 0, 22 * DAY).build());
    assert_eq!(c.shelter(None).len(), 1, "the hold passed: waiting again");
}

#[test]
fn a_guest_can_link_its_pet_to_a_wallet() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, 2).build());
    c.link_owner(id.clone(), bob());
    assert!(c.is_owner(id.clone(), bob()));
    assert!(!c.is_owner(id, alice()));
}

#[test]
#[should_panic(expected = "Only the owner")]
fn only_the_owner_can_link() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), 1, 2).build());
    c.link_owner(id, bob());
}

#[test]
#[should_panic(expected = "not in the shelter")]
fn a_cared_for_pet_is_not_in_the_shelter() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), NEAR / 5, 15 * DAY).build());
    c.adopt_abandoned(id);
}

#[test]
#[should_panic(expected = "Pet is in a duel or job")]
fn locked_pets_cannot_be_transferred() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(arena(), 0, DAY + 1).build());
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 100), alice()));
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    c.nft_transfer(bob(), id, None, None);
}


// ----------------------------------------------------------- adversarial pass of 22 Oct

#[test]
fn a_sold_pet_is_not_abandoned_the_moment_it_changes_hands() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // neglected for two weeks with an empty bowl, so it would be adoptable
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(alice(), 1, 20 * DAY).build());
    assert!(c.get_pet(id.clone()).unwrap().abandoned);
    // the owner hands it to bob (a sale or a link); bob's ownership is fresh activity
    c.link_owner(id.clone(), bob());
    testing_env!(ctx(bob(), 0, 20 * DAY + 1).build());
    assert!(!c.get_pet(id.clone()).unwrap().abandoned, "a change of owner counts as activity");
    let stolen = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), NEAR / 5, 20 * DAY + 2).build());
        c.adopt_abandoned(id.clone());
    }));
    assert!(stolen.is_err(), "the previous owner cannot take it back through the shelter");
}

#[test]
fn draining_a_pet_never_makes_it_adoptable() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, 10 * DAY).build());
    c.fast_forward(id.clone(), 0, true);
    // even after the demo clock skips, the drain itself was activity
    testing_env!(ctx(brain(), 0, 10 * DAY).build());
    skip_days(&mut c, &id, 3);
    assert!(!c.get_pet(id.clone()).unwrap().abandoned);
    assert_eq!(c.pantry_of(id).0, NEAR / 5);
}

#[test]
#[should_panic(expected = "At most three days")]
fn the_demo_clock_cannot_skip_two_weeks_at_once() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.fast_forward(id, 14, false);
}

#[test]
fn the_demo_clock_does_not_change_a_birthday() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let born = c.get_pet(id.clone()).unwrap().born_at;
    testing_env!(ctx(brain(), 0, DAY).build());
    c.fast_forward(id.clone(), 3, false);
    assert_eq!(c.get_pet(id).unwrap().born_at, born);
}

#[test]
#[should_panic(expected = "Feed at least")]
fn dust_feeds_are_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(bob(), 1, DAY).build());
    c.feed(id);
}

#[test]
fn small_feeds_do_not_farm_xp_or_feeder_counts() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let before = c.get_pet(id.clone()).unwrap();
    testing_env!(ctx(bob(), NEAR / 1000, DAY).build());
    let v = c.feed(id.clone());
    assert_eq!(v.xp, before.xp, "0.001 NEAR is food, not a meal");
    assert_eq!(v.fed_by, before.fed_by);
    testing_env!(ctx(bob(), NEAR / 100, DAY).build());
    let v = c.feed(id);
    assert_eq!(v.xp, before.xp + 8, "0.01 NEAR is a meal");
    assert_eq!(v.fed_by, before.fed_by + 1);
}

#[test]
fn xp_saturates_at_the_level_cap() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &id, 1_000_000);
    let v = c.get_pet(id.clone()).unwrap();
    assert_eq!(v.level, 50);
    assert!(v.xp <= Pet::xp_to_next(50));
    // feeding a capped pet still works
    testing_env!(ctx(bob(), NEAR / 100, DAY).build());
    c.feed(id);
}

#[test]
#[should_panic(expected = "At most 200 XP")]
fn the_brain_cannot_grant_a_level_in_one_call() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.add_xp(id, 100_000);
}

#[test]
#[should_panic(expected = "Name must be")]
fn names_are_plain_text() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 10 + NEAR / 5, DAY).build());
    c.mint("Bis\u{202e}cuit".into(), None, None);
}

#[test]
fn the_admin_can_release_a_stranded_lock_only_into_the_pets_own_bowl() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(arena(), 0, DAY).build());
    assert!(c.lock_stake_for(id.clone(), U128(NEAR / 50), alice()));
    testing_env!(ctx(admin(), 1, DAY).build());
    c.admin_release(id.clone(), U128(NEAR / 50));
    let v = c.get_pet(id).unwrap();
    assert_eq!(v.locked.0, 0);
    assert_eq!(v.balance.0, NEAR / 5);
}

#[test]
#[should_panic(expected = "That account cannot own a pet")]
fn a_pet_cannot_be_linked_into_the_arena() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.link_owner(id, arena());
}


#[test]
fn pets_are_readable_a_page_at_a_time_and_by_name() {
    let mut c = setup();
    for n in ["Biscuit", "Pickle", "Pudding"] {
        testing_env!(ctx(alice(), NEAR / 10 + NEAR / 5, DAY).build());
        c.mint(n.into(), None, None);
    }
    assert_eq!(c.pets_page(0, 2).len(), 2);
    assert_eq!(c.pets_page(2, 10).len(), 1);
    assert_eq!(c.pets_page(99, 10).len(), 0);
    let found = c.find_pets("pi".into(), 0, 100, 5);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].name, "Pickle");
    assert_eq!(c.find_pets("P".into(), 0, 100, 5).len(), 2);
}

// ------------------------------------------------------- prompts and wardrobe

#[test]
fn admin_writes_prompts_and_anyone_reads_them() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_prompts(vec![("shared".into(), "Be kind.".into()), ("grumpy".into(), "Personality: grumpy.".into())]);
    assert_eq!(c.get_prompt("grumpy".into()).as_deref(), Some("Personality: grumpy."));
    assert_eq!(c.prompts().len(), 2);
    c.set_prompts(vec![("grumpy".into(), "".into())]);
    assert!(c.get_prompt("grumpy".into()).is_none(), "an empty text removes the block");
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn only_the_admin_writes_prompts() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0, DAY).build());
    c.set_prompts(vec![("shared".into(), "x".into())]);
}

#[test]
fn a_thought_commits_the_prompt_root_too() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    // the prompt root is the request the enclave signed (checked against its signature since 4 Nov)
    let v = think_root(&mut c, &id, &hex64(1), Some(&hex64(2)));
    assert_eq!(v.prompt_root, Some(SIG_REQ.to_string()));
    assert_eq!(c.prompt_root_of(id.clone()), Some(SIG_REQ.to_string()));
    let v = think(&mut c, &id);
    assert_eq!(v.prompt_root, Some(SIG_REQ.to_string()));
}

#[test]
fn dressing_buys_from_the_bowl_once_and_shows_in_the_media() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    let v = c.set_outfit(id.clone(), vec!["scarf".into(), "specs".into()]);
    assert_eq!(v.balance.0, NEAR - 50_000_000_000_000_000_000_000, "scarf 0.02 + specs 0.03");
    assert_eq!(v.outfit, vec!["scarf", "specs"]);
    assert_eq!(v.wardrobe, vec!["scarf", "specs"]);
    about_fee(c.treasury_balance().0, NEAR / 10 + 50_000_000_000_000_000_000_000);
    let md = c.nft_token(id.clone()).unwrap().metadata.unwrap();
    assert!(md.media.unwrap().ends_with("-fed-specs.webp"), "the face shows before the neck");
    assert!(md.extra.unwrap().contains("\"outfit\":[\"scarf\",\"specs\"]"));
    // taking things off is free, and putting an owned thing back on is free
    let v = c.set_outfit(id.clone(), vec![]);
    assert!(v.outfit.is_empty());
    assert_eq!(v.balance.0, NEAR - 50_000_000_000_000_000_000_000);
    let v = c.set_outfit(id.clone(), vec!["specs".into()]);
    assert_eq!(v.balance.0, NEAR - 50_000_000_000_000_000_000_000);
    assert_eq!(v.outfit, vec!["specs"]);
    assert!(c.nft_token(id).unwrap().metadata.unwrap().media.unwrap().ends_with("-fed-specs.webp"));
}

#[test]
#[should_panic(expected = "One thing per slot")]
fn one_thing_round_the_neck() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_outfit(id, vec!["scarf".into(), "bow".into()]);
}

#[test]
#[should_panic(expected = "Not enough kibble")]
fn clothes_need_kibble() {
    testing_env!(ctx(admin(), 1, DAY).build());
    let mut c = Contract::new(Config { min_food: U128(NEAR / 100), ..config() });
    let id = mint_for(&mut c, alice(), NEAR / 100);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_outfit(id, vec!["beanie".into()]);
}

#[test]
#[should_panic(expected = "Only the owner can dress a pet")]
fn only_the_owner_dresses_a_pet() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), 1, DAY).build());
    c.set_outfit(id, vec!["beanie".into()]);
}

#[test]
fn an_owner_dresses_its_pet_and_retiring_clears_the_wardrobe() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    let v = c.set_outfit(id.clone(), vec!["beanie".into()]);
    assert_eq!(v.outfit, vec!["beanie"]);
    assert_eq!(c.wardrobe_of(id.clone()), vec!["beanie"]);
    testing_env!(ctx(alice(), 1, DAY).build());
    let _ = c.retire(id.clone(), None);
    assert!(c.wardrobe_of(id).is_empty());
}

#[test]
fn hungry_pets_keep_their_clothes_but_show_the_mood() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_outfit(id.clone(), vec!["beanie".into()]);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    let md = c.nft_token(id.clone()).unwrap().metadata.unwrap();
    assert!(md.media.unwrap().ends_with("-asleep.webp"));
    assert_eq!(c.get_pet(id).unwrap().outfit, vec!["beanie"]);
}

// ------------------------------------------------------------- breeding

/// Two pets of different owners, both at level 2, the first listed as a stud for `fee`.
fn breeders(c: &mut Contract, fee: u128) -> (TokenId, TokenId) {
    let a = mint_for(c, alice(), NEAR);
    let b = mint_for(c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(c, &a, 40);
    grant(c, &b, 40);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), Some(U128(fee)));
    (a, b)
}

#[test]
fn breeding_mints_a_child_and_pays_the_stud() {
    let mut c = setup();
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    assert_eq!(c.studs(0, 10).len(), 1);
    assert_eq!(c.get_pet(a.clone()).unwrap().stud_fee, Some(U128(fee)));
    let treasury_before = c.treasury_balance().0;
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1).build());
    let child = c.breed(a.clone(), b.clone(), uniq("Crumpet"), stud_fee(&c, &a));
    assert!(child.name.starts_with("Crumpet "));
    assert_eq!(child.balance.0, NEAR / 5, "the child's bowl is the deposit minus fee and mint fee");
    assert_eq!(child.parents, Some((a.clone(), b.clone())));
    assert_eq!(c.nft_token(child.id.clone()).unwrap().owner_id, bob(), "the proposer keeps the child");
    let stud = c.get_pet(a.clone()).unwrap();
    assert_eq!(stud.balance.0, NEAR + fee * 90 / 100, "the stud keeps 90% of the fee in its bowl");
    assert_eq!(stud.earned.0, fee * 90 / 100);
    assert_eq!(stud.children, 1);
    assert_eq!(stud.last_bred_at, DAY + 1);
    assert_eq!(c.get_pet(b.clone()).unwrap().children, 1);
    let fam = c.family_of(a.clone());
    assert_eq!(fam.children, vec![child.id.clone()]);
    assert_eq!(c.family_of(child.id.clone()).parents, Some((a.clone(), b.clone())));
    let gained = c.treasury_balance().0 - treasury_before;
    assert!(gained >= NEAR / 10 + fee * 5 / 100 - NEAR * 2 / 100 && gained <= NEAR / 10 + fee * 5 / 100, "mint fee and 5% of the stud fee, minus the child's storage: {}", gained);
    assert!(c.get_pet(a).unwrap().xp >= 20 && c.get_pet(b).unwrap().xp >= 20, "both parents gain XP");
}

#[test]
#[should_panic(expected = "still resting")]
fn parents_rest_two_days() {
    let mut c = setup();
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1).build());
    c.breed(a.clone(), b.clone(), uniq("One"), stud_fee(&c, &a));
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1 + 1 * DAY).build());
    { let f = stud_fee(&c, &a); c.breed(a, b, uniq("Two"), f) };
}

#[test]
fn parents_breed_again_after_two_days() {
    let mut c = setup();
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1).build());
    c.breed(a.clone(), b.clone(), uniq("One"), stud_fee(&c, &a));
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1 + 2 * DAY).build());
    let two = c.breed(a.clone(), b, uniq("Two"), stud_fee(&c, &a));
    assert_eq!(c.family_of(a).children.len(), 2);
    assert!(two.name.starts_with("Two "));
}

#[test]
#[should_panic(expected = "different owners")]
fn no_breeding_within_one_owner() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &a, 40);
    grant(&mut c, &b, 40);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), Some(U128(NEAR / 20)));
    testing_env!(ctx(alice(), NEAR, DAY).build());
    { let f = stud_fee(&c, &a); c.breed(a, b, uniq("Kid"), f) };
}

#[test]
#[should_panic(expected = "not open to breeding")]
fn the_stud_must_be_listed() {
    let mut c = setup();
    let (a, b) = breeders(&mut c, NEAR / 20);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), None);
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.breed(a, b, uniq("Kid"), Some(U128(NEAR / 20)));
}

#[test]
#[should_panic(expected = "Attach the stud fee")]
fn breeding_needs_the_whole_deposit() {
    let mut c = setup();
    let (a, b) = breeders(&mut c, NEAR / 20);
    testing_env!(ctx(bob(), NEAR / 4, DAY).build());
    { let f = stud_fee(&c, &a); c.breed(a, b, uniq("Kid"), f) };
}

#[test]
#[should_panic(expected = "level 2")]
fn breeding_starts_at_level_two() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &a, 40);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), Some(U128(NEAR / 20)));
    testing_env!(ctx(bob(), NEAR, DAY).build());
    { let f = stud_fee(&c, &a); c.breed(a, b, uniq("Kid"), f) };
}

#[test]
#[should_panic(expected = "The stud is asleep")]
fn a_sleeping_stud_refuses() {
    let mut c = setup();
    let (a, b) = breeders(&mut c, NEAR / 20);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(a.clone(), 0, true);
    testing_env!(ctx(bob(), NEAR, DAY).build());
    { let f = stud_fee(&c, &a); c.breed(a, b, uniq("Kid"), f) };
}

#[test]
fn a_sale_drops_the_stud_listing() {
    let mut c = setup();
    let (a, _b) = breeders(&mut c, NEAR / 20);
    assert_eq!(c.studs(0, 10).len(), 1);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.link_owner(a.clone(), bob());
    assert!(c.studs(0, 10).is_empty(), "the new owner decides");
    assert_eq!(c.get_pet(a).unwrap().stud_fee, None);
}

#[test]
fn children_inherit_the_way_the_rules_say() {
    let mut a = Pet::roll("A".into(), &[0u8; 32], NEAR, DAY);
    a.species = Species::Cat;
    a.palette = "ink".into();
    a.personality_id = "grumpy".into();
    a.rare_trait = Trait::Crown;
    let mut b = Pet::roll("B".into(), &[0u8; 32], NEAR, DAY);
    b.species = Species::Frog;
    b.palette = "mint".into();
    b.personality_id = "poet".into();
    b.rare_trait = Trait::None;
    let (mut cats, mut inks, mut fresh, mut traits, mut comets, mut crowns) = (0, 0, 0, 0, 0, 0);
    let n = 2000u32;
    for i in 0..n {
        // a spread of seeds, every byte different
        let mut seed = [0u8; 32];
        let mut x: u32 = i.wrapping_mul(2654435761) ^ 0x9e3779b9;
        for s in seed.iter_mut() { x ^= x << 13; x ^= x >> 17; x ^= x << 5; *s = (x >> 8) as u8; }
        let c = Pet::from_parents("C".into(), &seed, &a, &b, NEAR / 5, DAY);
        if c.species == Species::Cat { cats += 1; }
        if c.palette == "ink" { inks += 1; }
        if c.personality_id != "grumpy" && c.personality_id != "poet" { fresh += 1; }
        match c.rare_trait { Trait::None => {}, Trait::Comet => comets += 1, Trait::Crown => { traits += 1; crowns += 1; }, _ => traits += 1 }
    }
    let pct = |x: u32| x * 100 / n;
    assert!((40..=60).contains(&pct(cats)), "species about half: {}%", pct(cats));
    assert!((40..=60).contains(&pct(inks)), "palette about half: {}%", pct(inks));
    assert!((10..=25).contains(&pct(fresh)), "fresh personality about a fifth: {}%", pct(fresh));
    assert!((18..=32).contains(&pct(traits)), "one parent with a trait: about 25%: {}%", pct(traits));
    assert_eq!(traits, crowns, "an inherited trait is the parent's own");
    assert!(comets * 100 / n <= 3, "comets are rare: {}", comets);
    // a comet parent never passes it on
    a.rare_trait = Trait::Comet;
    for i in 0..500u32 {
        let seed = [i as u8; 32];
        let c = Pet::from_parents("C".into(), &seed, &a, &b, NEAR / 5, DAY);
        assert!(c.rare_trait != Trait::Comet || crate::pet::pick(&seed, 29, 3, 100) == 0, "a comet only ever comes from the birth roll");
        assert!(c.rare_trait == Trait::None || c.rare_trait == Trait::Comet || matches!(c.rare_trait, Trait::Crown | Trait::Halo | Trait::Shades | Trait::Sparkle));
    }
}

// --------------------------------------------------------------- prizes

#[test]
fn the_brain_awards_prizes_from_the_treasury_within_caps() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // several mint fees in the treasury
    for _ in 0..4 { mint_for(&mut c, bob(), NEAR / 5); }
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    let v = award_won(&mut c, &id, NEAR / 20, "W1", 1);
    assert_eq!(v.balance.0, NEAR / 5 + NEAR / 20);
    assert_eq!(v.earned.0, NEAR / 20);
    assert_eq!(c.treasury_balance().0, treasury - NEAR / 20);
    for m in 2..5 { award_won(&mut c, &id, NEAR / 20, "W1", m); }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { let mut c2 = std::mem::replace(&mut c, setup()); award_won(&mut c2, &id, 1, "W1", 5); c2 }));
    assert!(r.is_err(), "the fifth award of the day passes 0.2 NEAR");
}

#[test]
#[should_panic(expected = "At most 0.05 NEAR")]
fn a_prize_is_small() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    let _ = c.award(id, U128(NEAR / 10), "tournament:W1".into(), U64(1));
}

#[test]
#[should_panic(expected = "Only the brain")]
fn only_the_brain_awards() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), 0, DAY).build());
    let _ = c.award(id, U128(NEAR / 20), "tournament:W1".into(), U64(1));
}

#[test]
fn prizes_reset_with_the_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    for _ in 0..6 { mint_for(&mut c, bob(), NEAR / 5); }
    testing_env!(ctx(brain(), 0, DAY).build());
    for m in 1..5 { award_won(&mut c, &id, NEAR / 20, "W1", m); }
    testing_env!(ctx(brain(), 0, DAY * 2).build());
    let v = award_won(&mut c, &id, NEAR / 20, "W1", 5);
    assert_eq!(v.earned.0, NEAR / 4);
}

// ---------------------------------------------------------------- pocket

/// A USDC transfer on Base, as the app prepares it (viem `serializeTransaction` gave the hashes below).
fn usdc_tx(nonce: u64) -> PocketTx {
    PocketTx {
        chain_id: 8453,
        nonce,
        max_priority_fee_per_gas: U128(1_000_000),
        max_fee_per_gas: U128(12_000_000),
        gas_limit: near_sdk::json_types::U64(96_000),
        to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913".into(),
        value: U128(0),
        data: "0xa9059cbb000000000000000000000000111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000186a0".into(),
    }
}

fn sign(c: &mut Contract, who: AccountId, id: &TokenId, epoch: u32, tx: PocketTx) {
    testing_env!(ctx(who, 1, DAY).build());
    let _ = c.pocket_sign(id.clone(), epoch, tx);
}

fn panics<F: FnOnce(&mut Contract)>(c: &mut Contract, f: F) -> bool {
    let mut taken = std::mem::replace(c, setup());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut taken)));
    *c = taken;
    r.is_err()
}

#[test]
fn the_pocket_hashes_base_transactions_as_viem_does() {
    let c = setup();
    assert_eq!(c.pocket_hash(usdc_tx(3)), "0xb0f48506071c806fa8eaadb202e379347fd305bd64ebc7761ac12a2647542fa9");
    let eth = PocketTx {
        chain_id: 8453,
        nonce: 0,
        max_priority_fee_per_gas: U128(0),
        max_fee_per_gas: U128(2_000_000_000),
        gas_limit: near_sdk::json_types::U64(21_000),
        to: "0x2222222222222222222222222222222222222222".into(),
        value: U128(1_000_000_000_000_000),
        data: "0x".into(),
    };
    assert_eq!(c.pocket_hash(eth), "0xc4b9bce1400de199c3f92d6e8d8da68c9312babe64e410756efd1d190105025b");
}

#[test]
fn only_the_owner_asks_the_pocket_to_sign() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    assert_eq!(c.pocket_path_of(id.clone()), format!("pet-{}", id));
    let v = c.pocket_of(id.clone());
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below), (0, 1, 0));
    assert!(panics(&mut c, |c| sign(c, bob(), &id, 0, usdc_tx(1))), "a stranger cannot sign");
}

#[test]
#[should_panic(expected = "to must be a 20-byte address")]
fn the_pocket_signs_only_a_whole_transaction() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let mut tx = usdc_tx(0);
    tx.to = "0x0102".into();
    sign(&mut c, alice(), &id, 0, tx);
}

#[test]
#[should_panic(expected = "Base transactions only")]
fn the_pocket_signs_for_base_only() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let mut tx = usdc_tx(0);
    tx.chain_id = 1;
    sign(&mut c, alice(), &id, 0, tx);
}

#[test]
#[should_panic(expected = "ahead of the pocket")]
fn the_pocket_cannot_park_a_signature_ahead() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    sign(&mut c, alice(), &id, 0, usdc_tx(3));
}

#[test]
fn a_sale_turns_the_sellers_pocket_signatures_into_inherited_nonces() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    // the seller pre-signs two spends and keeps them
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    sign(&mut c, alice(), &id, 0, usdc_tx(1));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    let v = c.pocket_of(id.clone());
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below), (1, 2, 2), "both of alice's signatures sit below inherited_below");
    // the seller can ask for nothing more
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, usdc_tx(2))));
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 1, usdc_tx(2))));
    // the buyer can spend the inherited nonces itself (a cancel), which never moves the count back
    sign(&mut c, bob(), &id, 1, usdc_tx(0));
    sign(&mut c, bob(), &id, 1, usdc_tx(1));
    assert_eq!(c.pocket_of(id.clone()).next_nonce, 2);
    sign(&mut c, bob(), &id, 1, usdc_tx(2));
    let v = c.pocket_of(id);
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below), (1, 3, 2));
}

#[test]
#[should_panic(expected = "changed hands since this request was built")]
fn a_request_built_before_a_change_of_hands_is_refused_even_for_the_same_owner() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    testing_env!(ctx(bob(), 1, DAY).build());
    c.nft_transfer(alice(), id.clone(), None, None);
    assert_eq!(c.pocket_of(id.clone()).epoch, 2);
    // alice owns it again, but the request she built in epoch 0 is stale
    sign(&mut c, alice(), &id, 0, usdc_tx(1));
}

#[test]
fn every_change_of_hands_starts_a_new_pocket_epoch() {
    let mut c = setup();
    // market buy: the arena moves the pet with its approval
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    let approval = c.nft_token(id.clone()).unwrap().approved_account_ids.unwrap()[&arena()];
    testing_env!(ctx(arena(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), Some(approval), None);
    assert_eq!(c.pocket_of(id.clone()).epoch, 1);
    assert_eq!(c.pocket_of(id.clone()).inherited_below, 1);
    // link_owner
    testing_env!(ctx(bob(), 1, DAY).build());
    c.link_owner(id.clone(), alice());
    assert_eq!(c.pocket_of(id.clone()).epoch, 2);
    // retire: the record outlives the token
    testing_env!(ctx(alice(), 1, 20 * DAY).build());
    let _ = c.retire(id.clone(), Some(true));
    let v = c.pocket_of(id.clone());
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below), (3, 1, 1));
    assert!(panics(&mut c, |c| sign(c, bob(), &id, 4, usdc_tx(1))), "nobody signs for a retired pet");
}

#[test]
#[should_panic(expected = "off the market before spending")]
fn a_listed_pet_cannot_sign() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
}

#[test]
fn migrate_v11_keeps_every_pet_and_starts_pockets_at_epoch_zero() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let Contract { tokens, metadata, pets, config, next_id, treasury, feeders, pantry, pantry_total, prompts, prompt_roots, wardrobe, outfit, studs, parents, children, last_bred, awards_day, awards_today, pockets: _, savings: _, savings_book: _ } = c;
    let old = ContractV10 { tokens, metadata, pets, config, next_id, treasury, feeders, pantry, pantry_total, prompts, prompt_roots, wardrobe, outfit, studs, parents, children, last_bred, awards_day, awards_today };
    let treasury = old.treasury;
    near_sdk::env::state_write(&old);
    drop(old); // the collections write their entries out when dropped, as at the end of a v10 call
    let mut c = Contract::migrate_v11();
    assert_eq!(c.get_pet(id.clone()).unwrap().balance.0, NEAR);
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, alice());
    assert_eq!(c.treasury_balance().0, treasury);
    let v = c.pocket_of(id.clone());
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below), (0, 0, 0));
    sign(&mut c, alice(), &id, 0, usdc_tx(4));
    assert_eq!(c.pocket_of(id).next_nonce, 5, "the first v11 spend catches the count up with Base");
}

// ------------------------------------------------------------- audit of 22 Oct, pass three

#[test]
#[should_panic(expected = "The stud fee changed")]
fn breeding_refuses_a_fee_that_changed_since_the_quote() {
    let mut c = setup();
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    // the stud's owner raises the fee after the breeder saw 0.05
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), Some(U128(NEAR / 2)));
    testing_env!(ctx(bob(), NEAR, DAY + 1).build());
    c.breed(a, b, uniq("Kid"), Some(U128(fee)));
}

#[test]
fn retiring_a_child_cleans_its_family_records() {
    let mut c = setup();
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1).build());
    let child = c.breed(a.clone(), b.clone(), uniq("Kid"), Some(U128(fee)));
    testing_env!(ctx(bob(), 1, DAY + 2).build());
    let _ = c.retire(child.id.clone(), None);
    assert_eq!(c.family_of(a.clone()).children.len(), 0, "the parent's list no longer names the retired child");
    assert_eq!(c.get_pet(a).unwrap().children, 0);
    assert_eq!(c.family_of(child.id).parents, None);
}

#[test]
#[should_panic(expected = "Feed at least 0.001 NEAR")]
fn an_intents_feed_has_the_same_minimum_as_a_wallet_feed() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(wrap(), 0, DAY).build());
    let _ = c.ft_on_transfer(bob(), U128(1), format!("{{\"pet_id\":\"{}\"}}", id));
}

#[test]
#[should_panic(expected = "That account cannot own a pet")]
fn the_arena_cannot_be_minted_a_pet() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR, DAY).build());
    c.mint(uniq("Biscuit"), Some(arena()), None);
}

#[test]
#[should_panic(expected = "memory_root must be 64 lowercase hex characters")]
fn charge_inference_bounds_the_memory_root() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    think_root(&mut c, &id, &"x".repeat(65), None);
}

// ---------------------------------------------------------------- savings jar

fn owner_call(c: &mut Contract, who: AccountId) {
    let _ = c;
    testing_env!(ctx(who, 1, DAY).build());
}
/// Save through the public call, then let the pool's answer come back.
fn save_ok(c: &mut Contract, who: AccountId, id: &TokenId, amount: u128) {
    owner_call(c, who);
    let _ = c.save(id.clone(), U128(amount));
    c.finish_save(id, amount, true);
}

impl Contract {
    /// What `on_savings_counted` and the ticks after it do, every page at once and without the
    /// unstake promise: Some(amount to unstake) when a cycle is set, None when there is none.
    fn begin_cycle(&mut self, staked: u128) -> Option<u128> {
        self.start_count(staked);
        loop {
            if let Some(r) = self.count_step(None) {
                return r;
            }
        }
    }
    /// The pool's withdraw came back: pay every page of the plan (or the whole cycle planned before pages).
    fn finish_withdraw(&mut self, ok: bool) -> bool {
        let paying = read_run().map(|r| r.stage == Stage::Paying).unwrap_or(false);
        if !paying && !self.withdrawn(ok) {
            return false;
        }
        while read_run().map(|r| r.stage == Stage::Paying).unwrap_or(false) {
            self.pay_step(None);
        }
        true
    }
}

/// The cycle with each jar's part read from its plan, the way the cycle listed them before pages.
fn planned_cycle(c: &Contract) -> Cycle {
    let mut cy = c.savings_book().cycle.expect("a cycle");
    let n = c.savings_run().map(|r| r.planned).unwrap_or(0);
    let mut from = 0;
    while from < n {
        for e in c.savings_plan(from, 200) {
            cy.payouts.push((e.pet_id.clone(), e.gain, e.paid, e.asked));
            if let Some(to) = e.cash_to {
                cy.cash.push((e.pet_id, to, e.cash));
            }
        }
        from += 200;
    }
    cy
}

#[test]
fn saving_moves_bowl_to_fresh_principal() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, 2 * NEAR);
    let jar = c.savings_of(id.clone());
    assert_eq!(jar.principal.0, 2 * NEAR);
    assert_eq!(jar.fresh.0, 2 * NEAR);
    assert_eq!(c.get_pet(id.clone()).unwrap().balance.0, NEAR);
    assert_eq!(c.get_pet(id).unwrap().savings.0, 2 * NEAR);
    assert_eq!(c.savings_book().principal_total.0, 2 * NEAR);
}

#[test]
fn a_refused_deposit_goes_back_to_the_bowl() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    owner_call(&mut c, alice());
    let _ = c.save(id.clone(), U128(NEAR));
    assert!(c.savings_book().busy);
    c.finish_save(&id, NEAR, false);
    assert_eq!(c.get_pet(id.clone()).unwrap().balance.0, 3 * NEAR);
    assert_eq!(c.savings_of(id).principal.0, 0);
    assert!(!c.savings_book().busy);
}

#[test]
fn only_the_owner_saves_and_the_bowl_keeps_something() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), 1, DAY).build()); let _ = c.save(id.clone(), U128(NEAR)); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); let _ = c.save(id.clone(), U128(3 * NEAR)); }), "the whole bowl");
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); let _ = c.save(id.clone(), U128(NEAR / 100)); }), "below 0.1 NEAR");
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 0, DAY).build()); let _ = c.save(id.clone(), U128(NEAR)); }), "no yocto");
}

#[test]
fn nothing_else_starts_while_the_pool_is_answering() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    owner_call(&mut c, alice());
    let _ = c.save(id.clone(), U128(NEAR));
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); let _ = c.save(id.clone(), U128(NEAR)); }));
    match c.savings_tick(None) { PromiseOrValue::Value(v) => assert_eq!(v, "busy"), _ => panic!("ticked while busy") }
}

#[test]
fn yield_goes_to_matured_principal_only() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    let b = mint_for(&mut c, bob(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    // first cycle: everything is fresh, so the yield waits (and the fresh principal matures)
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    assert_eq!(c.begin_cycle(6 * NEAR + NEAR / 1000), None);
    assert_eq!(c.savings_of(a.clone()).fresh.0, 0);
    // bob saves now: fresh for the next count
    save_ok(&mut c, bob(), &b, 6 * NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(12).build());
    let gain = NEAR / 100;
    let amount = c.begin_cycle(12 * NEAR + gain).expect("a cycle");
    assert_eq!(amount, gain, "all of it to alice's matured principal");
    let cy = planned_cycle(&c);
    assert_eq!(cy.payouts, vec![(a.clone(), U128(gain), U128(0), U128(0))]);
    assert_eq!(cy.ready_epoch, 16);
    assert!(c.finish_unstake(true));
    // the pool pays out: alice's bowl gets the yield, bob's does not
    let before = c.get_pet(a.clone()).unwrap().balance.0;
    assert!(c.finish_withdraw(true));
    // Kibble keeps 10% of the yield (SAVINGS_FEE_BPS); the pet gets the rest
    let fee = gain * SAVINGS_FEE_BPS / 10_000;
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, before + gain - fee);
    assert_eq!(c.savings_of(a.clone()).earned.0, gain - fee);
    assert_eq!(c.savings_of(b.clone()).earned.0, 0);
    assert_eq!(c.savings_book().earned_total.0, gain - fee, "pets earned the yield less the jar's 10%");
    assert!(c.savings_book().cycle.is_none());
}

#[test]
fn yield_splits_in_proportion() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    let b = mint_for(&mut c, bob(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 3 * NEAR);
    save_ok(&mut c, bob(), &b, NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    c.begin_cycle(4 * NEAR); // matures both
    c.savings_book.cycle = None;
    let gain = 4 * NEAR / 1000;
    c.begin_cycle(4 * NEAR + gain).unwrap();
    let cy = planned_cycle(&c);
    let got = |id: &TokenId| cy.payouts.iter().find(|p| &p.0 == id).unwrap().1 .0;
    assert_eq!(got(&a), 3 * gain / 4);
    assert_eq!(got(&b), gain / 4);
}

#[test]
fn withdrawals_ride_the_next_cycle_back_to_the_bowl() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    let v = c.unsave(a.clone(), U128(2 * NEAR), None);
    assert_eq!((v.principal.0, v.withdrawing.0, v.fresh.0), (4 * NEAR, 2 * NEAR, 4 * NEAR));
    assert_eq!(c.savings_book().queued.0, 2 * NEAR);
    assert_eq!(c.savings_book().principal_total.0, 4 * NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    assert_eq!(c.begin_cycle(6 * NEAR), Some(2 * NEAR));
    assert_eq!(c.savings_book().queued.0, 0);
    // asking for more while the cycle runs waits for the next one
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    c.finish_unstake(true);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    c.finish_withdraw(true);
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl + 2 * NEAR);
    let jar = c.savings_of(a.clone());
    assert_eq!((jar.principal.0, jar.withdrawing.0), (3 * NEAR, NEAR));
    assert_eq!(c.savings_book().queued.0, NEAR);
}

#[test]
fn a_failed_unstake_is_retried_and_a_failed_withdraw_keeps_the_cycle() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    c.begin_cycle(6 * NEAR).unwrap();
    assert!(!c.finish_unstake(false));
    assert!(!c.savings_book().cycle.as_ref().unwrap().unstaked, "tick will try the unstake again");
    c.finish_unstake(true);
    assert!(!c.finish_withdraw(false));
    assert!(c.savings_book().cycle.is_some());
    assert_eq!(c.savings_of(a).withdrawing.0, NEAR);
}

#[test]
fn the_pools_rounding_never_asks_for_more_than_it_holds() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(6 * NEAR), None);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    // the pool says 2 yocto less than went in
    assert_eq!(c.begin_cycle(6 * NEAR - 2), Some(6 * NEAR - 2));
    c.finish_unstake(true);
    c.finish_withdraw(true);
    assert_eq!(c.savings_of(a.clone()).withdrawing.0, 0);
    assert_eq!(c.get_pet(a).unwrap().balance.0, 12 * NEAR - 2);
}

#[test]
fn a_sleeping_pet_wakes_when_its_savings_pay_out() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    c.begin_cycle(6 * NEAR);
    c.savings_book.cycle = None;
    c.begin_cycle(6 * NEAR + NEAR / 100).unwrap();
    c.finish_unstake(true);
    {
        let p = c.pets.get_mut(&a).unwrap();
        p.balance = 0;
        p.mood = Mood::Asleep;
    }
    c.finish_withdraw(true);
    let p = c.get_pet(a).unwrap();
    assert_eq!(p.balance.0, NEAR / 100 - NEAR / 100 * SAVINGS_FEE_BPS / 10_000, "the yield, less the jar's 10%");
    assert_ne!(p.mood, Mood::Asleep);
}

#[test]
fn a_pet_with_savings_cannot_be_retired_and_savings_sell_with_it() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); let _ = c.retire(a.clone(), None); }));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), a.clone(), None, None);
    assert_eq!(c.savings_of(a.clone()).principal.0, 6 * NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.unsave(a.clone(), U128(NEAR), None); }), "the old owner");
    testing_env!(ctx(bob(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
}

#[test]
fn the_pool_can_change_only_while_nothing_is_staked() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_savings_pool("other.poolv1.near".parse().unwrap());
    assert_eq!(c.savings_book().pool.as_str(), "other.poolv1.near");
    save_ok(&mut c, alice(), &a, NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 1, DAY).build()); c.set_savings_pool("x.poolv1.near".parse().unwrap()); }));
}

#[test]
fn split_survives_large_numbers() {
    let w = vec![("1".to_string(), 1_000_000 * NEAR), ("2".to_string(), 3_000_000 * NEAR)];
    let s = savings::split(40_000 * NEAR, &w);
    assert_eq!(s[0].1, 10_000 * NEAR);
    assert_eq!(s[1].1, 30_000 * NEAR);
}

#[test]
fn savings_can_go_to_the_owners_wallet() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    let v = c.unsave(a.clone(), U128(2 * NEAR), Some(true));
    assert_eq!((v.withdrawing.0, v.cash_out.0, v.cash_to.clone()), (2 * NEAR, 2 * NEAR, Some(alice())));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None); // a bowl withdrawal in the same cycle
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    assert_eq!(c.begin_cycle(6 * NEAR), Some(3 * NEAR));
    assert_eq!(planned_cycle(&c).cash, vec![(a.clone(), alice(), U128(2 * NEAR))]);
    c.finish_unstake(true);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    assert!(c.finish_withdraw(true));
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl + NEAR, "only the bowl's part lands in the bowl");
    let jar = c.savings_of(a.clone());
    assert_eq!((jar.principal.0, jar.withdrawing.0, jar.cash_out.0, jar.cash_to), (3 * NEAR, 0, 0, None));
}

#[test]
fn a_previous_owners_cash_out_arrives_before_the_next_owner_can_cash_out() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(2 * NEAR), Some(true));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), a.clone(), None, None);
    // bob may take savings back to the bowl, but not to his wallet until alice's cash-out lands
    testing_env!(ctx(bob(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), 1, DAY).build()); c.unsave(a.clone(), U128(NEAR), Some(true)); }));
    testing_env!(ctx(bob(), 0, DAY).epoch_height(10).build());
    c.begin_cycle(6 * NEAR).unwrap();
    assert_eq!(planned_cycle(&c).cash, vec![(a.clone(), alice(), U128(2 * NEAR))], "alice asked; alice is paid");
    c.finish_unstake(true);
    c.finish_withdraw(true);
    testing_env!(ctx(bob(), 1, DAY).build());
    let v = c.unsave(a.clone(), U128(NEAR), Some(true));
    assert_eq!(v.cash_to, Some(bob()));
}

#[test]
fn a_function_call_key_cannot_move_or_retire_a_wallet_owners_pet() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 0, DAY).build()); c.link_owner(id.clone(), bob()); }), "no yocto, no link");
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 0, DAY).build()); let _ = c.retire(id.clone(), None); }), "no yocto, no retire");
}

#[test]
fn a_guest_account_links_without_a_deposit() {
    let mut c = setup();
    let guest: AccountId = format!("kid.guests.{}", root()).parse().unwrap();
    let id = mint_for(&mut c, guest.clone(), NEAR / 5);
    testing_env!(ctx(guest, 0, DAY).build());
    c.link_owner(id.clone(), bob());
    assert_eq!(c.nft_token(id).unwrap().owner_id, bob());
}

#[test]
fn a_pet_with_savings_never_goes_to_the_shelter() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(a.clone(), 0, true);
    skip_days(&mut c, &a, 15);
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), NEAR, 20 * DAY).build()); c.adopt_abandoned(a.clone()); }));
    assert_eq!(c.nft_token(a).unwrap().owner_id, alice());
}

#[test]
fn savings_cannot_be_cashed_out_from_under_a_listing() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(a.clone(), arena(), None);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.unsave(a.clone(), U128(NEAR), Some(true)); }));
    // back into the bowl is still fine: the money stays with the pet
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
}

#[test]
#[should_panic(expected = "pocket on Base")]
fn a_pet_whose_pocket_was_used_never_goes_to_the_shelter() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(bob(), NEAR / 5, 20 * DAY).build());
    c.adopt_abandoned(id);
}

#[test]
fn a_listed_pet_cannot_stake_or_shop() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    testing_env!(ctx(arena(), 0, DAY).build());
    assert!(!c.lock_stake_for(id.clone(), U128(NEAR / 100), alice()), "no stake from a listed pet");
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.set_outfit(id.clone(), vec!["beanie".into()]); }));
}

#[test]
fn a_pet_cannot_be_sent_into_a_contract_that_cannot_hand_it_on() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.nft_transfer(arena(), id.clone(), None, None); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.nft_transfer(home(), id.clone(), None, None); }));
}

#[test]
fn an_emptied_jar_is_cleared_and_its_earnings_kept() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    // the first count matures the savings; the second pays a little yield
    testing_env!(ctx(home(), 0, DAY).build());
    c.begin_cycle(6 * NEAR);
    c.savings_book.cycle = None;
    c.begin_cycle(6 * NEAR + NEAR / 10);
    c.finish_withdraw(true);
    // then everything is asked back and paid back: the jar is empty and cleared
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(6 * NEAR), None);
    testing_env!(ctx(home(), 0, DAY).build());
    c.begin_cycle(6 * NEAR);
    c.finish_withdraw(true);
    assert_eq!(c.savings_book().principal_total.0, 0);
    assert!(c.savings.get(&a).is_none(), "the empty jar is gone");
    let v = c.savings_of(a.clone());
    assert_eq!(v.principal.0, 0);
    assert!(v.earned.0 > 0, "the yield is remembered after the jar is gone");
}

#[test]
fn meals_earn_xp_three_times_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let start = c.get_pet(id.clone()).unwrap().xp;
    let mut xp = start;
    for _ in 0..6 {
        testing_env!(ctx(bob(), NEAR / 100, DAY + 1000).build());
        xp = c.feed(id.clone()).xp;
    }
    assert!(xp - start <= 24, "at most three meals a day earn XP, got {}", xp - start);
    // the food itself is never refused, and the next day earns again
    testing_env!(ctx(bob(), NEAR / 100, 2 * DAY + 1000).build());
    assert_eq!(c.feed(id).xp, xp + 8);
}

#[test]
fn duels_earn_xp_three_times_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let start = c.get_pet(id.clone()).unwrap().xp;
    for _ in 0..5 {
        testing_env!(ctx(arena(), 0, DAY + 1000).build());
        c.record(id.clone(), "duel_loss".into(), None);
    }
    let v = c.get_pet(id).unwrap();
    assert_eq!(v.duel_losses, 5, "every duel still counts on the record");
    assert_eq!(v.xp, start + 30, "only three duels a day earn XP");
}

fn held(c: &mut Contract) -> TokenId {
    let id = mint_for(c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.hold_for_market(id.clone(), U64(DAY + DAY / 2));
    id
}

#[test]
fn a_market_hold_only_grows_and_then_ends() {
    let mut c = setup();
    let id = held(&mut c);
    c.hold_for_market(id.clone(), U64(DAY + DAY / 4));
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(DAY + DAY / 2)));
    testing_env!(ctx(alice(), 1, 2 * DAY).build());
    assert_eq!(c.market_hold_of(id.clone()), None);
    let _ = c.retire(id, None);
}

#[test]
#[should_panic(expected = "open Kibble Odds market")]
fn a_held_pet_cannot_be_retired() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let _ = c.retire(id, None);
}

#[test]
#[should_panic(expected = "open Kibble Odds market")]
fn a_held_pet_cannot_change_hands() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.nft_transfer(bob(), id, None, None);
}

#[test]
#[should_panic(expected = "Only the admin or the brain")]
fn only_the_brain_holds_pets() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(alice(), 0, DAY).build());
    c.hold_for_market(id, U64(3 * DAY + 10 * 3_600_000_000_000));
}

#[test]
#[should_panic(expected = "A hold lasts at most 45 days")]
fn a_market_hold_is_bounded() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.hold_for_market(id, U64(DAY + 46 * DAY));
}

#[test]
fn the_admin_releases_a_hold_and_the_pet_can_change_hands() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(admin(), 1, DAY + 10).build());
    c.release_hold(id.clone());
    assert_eq!(c.market_hold_of(id.clone()), None);
    c.release_hold(id.clone()); // nothing to release: a no-op, not a panic
    testing_env!(ctx(alice(), 1, DAY + 20).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    assert_eq!(c.nft_token(id).unwrap().owner_id, bob());
}

#[test]
fn the_admin_can_shorten_a_hold() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(admin(), 1, DAY + 10).build());
    c.set_hold(id.clone(), Some(U64(DAY + DAY / 8)));
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(DAY + DAY / 8)));
    // the brain still only grows it from there
    testing_env!(ctx(brain(), 0, DAY + 20).build());
    c.hold_for_market(id.clone(), U64(DAY + DAY / 16));
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(DAY + DAY / 8)));
    testing_env!(ctx(alice(), 1, DAY + DAY / 8).build());
    c.nft_transfer(bob(), id, None, None);
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn the_brain_cannot_release_a_hold() {
    let mut c = setup();
    let id = held(&mut c);
    c.release_hold(id);
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn the_brain_cannot_shorten_a_hold() {
    let mut c = setup();
    let id = held(&mut c);
    c.set_hold(id, Some(U64(DAY + DAY / 8)));
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn an_owner_cannot_release_their_own_hold() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(alice(), 0, DAY + 10).build());
    c.release_hold(id);
}

#[test]
#[should_panic(expected = "A hold lasts at most 45 days")]
fn a_hold_the_admin_sets_is_bounded_too() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(admin(), 1, DAY + 10).build());
    c.set_hold(id, Some(U64(DAY + 46 * DAY)));
}

// ------------------------------------------------------------------ the looks shop

fn look(kind: &str, slot: Option<&str>, price: u128) -> looks::Look {
    looks::Look { kind: kind.into(), slot: slot.map(|s| s.into()), price: U128(price), until: None, champions_only: false, reward_of: None, name: kind.into() }
}
fn shop(c: &mut Contract) {
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_look("pumpkin".into(), looks::Look { until: Some(U64(3 * DAY)), ..look("outfit", Some("head"), NEAR / 25) });
    c.set_look("lawn".into(), look("room", Some("room"), NEAR * 3 / 100));
    c.set_look("crown".into(), looks::Look { champions_only: true, ..look("outfit", Some("head"), NEAR / 20) });
    c.set_look("rename".into(), look("rename", None, NEAR * 3 / 100));
    c.set_look("pass-s1".into(), look("pass", None, NEAR / 4));
    c.set_look("frost-room".into(), looks::Look { reward_of: Some("pass-s1".into()), ..look("reward", Some("room"), 0) });
}

#[test]
fn a_look_bought_from_the_bowl_is_worn_and_paid_to_the_treasury() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    let before = (c.get_pet(id.clone()).unwrap().balance.0, c.treasury);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let v = c.buy_look(id.clone(), "pumpkin".into(), None, None);
    assert_eq!(v.balance.0, before.0 - NEAR / 25);
    assert_eq!(c.treasury, before.1 + NEAR / 25);
    let l = c.looks_of(id.clone());
    assert_eq!(l.owned, vec!["pumpkin".to_string()]);
    assert_eq!(l.worn, vec![("head".to_string(), "pumpkin".to_string())]);
    assert_eq!(v.level, c.get_pet(id).unwrap().level, "looks never touch the level");
}

#[test]
fn a_look_whose_price_changed_since_the_owner_saw_it_is_refused() {
    // 7 Nov scan: set_look reprices at once; the owner's seen price guards the bowl
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { c.buy_look(id.clone(), "pumpkin".into(), None, Some(U128(NEAR / 100))); }));
    assert!(r.is_err(), "a price other than the catalogue's is refused");
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let v = c.buy_look(id.clone(), "pumpkin".into(), None, Some(U128(NEAR / 25)));
    assert_eq!(c.looks_of(id).owned, vec!["pumpkin".to_string()]);
    assert!(v.balance.0 < NEAR);
}

#[test]
fn a_look_bought_from_the_wallet_leaves_the_bowl_alone() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    let bowl = c.get_pet(id.clone()).unwrap().balance.0;
    testing_env!(ctx(alice(), NEAR * 3 / 100, DAY + 10).build());
    let v = c.buy_look(id.clone(), "lawn".into(), None, None);
    assert_eq!(v.balance.0, bowl);
    assert_eq!(c.looks_of(id).worn, vec![("room".to_string(), "lawn".to_string())]);
}

#[test]
#[should_panic(expected = "Already owned")]
fn a_look_is_bought_once() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.buy_look(id.clone(), "lawn".into(), None, None);
    c.buy_look(id, "lawn".into(), None, None);
}

#[test]
#[should_panic(expected = "left the shop")]
fn a_season_look_leaves_the_shop() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(alice(), 1, 4 * DAY).build());
    c.buy_look(id, "pumpkin".into(), None, None);
}

#[test]
#[should_panic(expected = "Only the owner")]
fn only_the_owner_shops() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(bob(), 1, DAY + 10).build());
    c.buy_look(id, "lawn".into(), None, None);
}

#[test]
#[should_panic(expected = "Only for Sunday champions")]
fn the_crown_needs_a_title() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.buy_look(id, "crown".into(), None, None);
}

#[test]
fn a_sunday_prize_makes_a_champion() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    for _ in 0..4 { mint_for(&mut c, bob(), NEAR / 5); }
    testing_env!(ctx(brain(), 0, DAY + 20).build());
    award_won(&mut c, &id, NEAR / 20, "2026-W44", 1);
    assert_eq!(c.looks_of(id.clone()).titles, 1);
    testing_env!(ctx(alice(), 1, DAY + 30).build());
    c.buy_look(id, "crown".into(), None, None);
}

#[test]
fn a_rename_changes_the_name_and_nothing_else() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    let before = c.get_pet(id.clone()).unwrap();
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let v = c.buy_look(id.clone(), "rename".into(), Some("Sir Biscuit".into()), None);
    assert_eq!(v.name, "Sir Biscuit");
    assert_eq!((v.level, v.xp, v.personality_id.clone()), (before.level, before.xp, before.personality_id));
    assert!(c.looks_of(id).owned.is_empty());
}

#[test]
fn a_classic_item_and_a_shop_outfit_share_a_slot() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.set_outfit(id.clone(), vec!["beanie".into()]);
    testing_env!(ctx(alice(), 1, DAY + 20).build());
    let v = c.buy_look(id.clone(), "pumpkin".into(), None, None);
    assert!(v.outfit.is_empty(), "the pumpkin replaced the beanie");
    testing_env!(ctx(alice(), 1, DAY + 30).build());
    c.set_outfit(id.clone(), vec!["beanie".into()]);
    assert!(c.looks_of(id.clone()).worn.is_empty(), "the beanie took the head back");
    testing_env!(ctx(alice(), 1, DAY + 40).build());
    c.equip_look(id.clone(), "head".into(), Some("pumpkin".into()));
    assert_eq!(c.looks_of(id).worn, vec![("head".to_string(), "pumpkin".to_string())]);
}

#[test]
fn pass_rewards_need_the_pass() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { let mut c2 = setup(); let id2 = mint_for(&mut c2, alice(), NEAR); shop(&mut c2); testing_env!(ctx(brain(), 0, DAY + 10).build()); c2.grant_look(id2, "frost-room".into()); }));
    assert!(r.is_err(), "no pass, no reward");
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.buy_look(id.clone(), "pass-s1".into(), None, None);
    testing_env!(ctx(brain(), 0, DAY + 20).build());
    c.grant_look(id.clone(), "frost-room".into());
    testing_env!(ctx(alice(), 1, DAY + 30).build());
    c.equip_look(id.clone(), "room".into(), Some("frost-room".into()));
    assert!(c.looks_of(id).owned.contains(&"frost-room".to_string()));
}

fn earned_shop(c: &mut Contract) {
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_look("streak-bandana".into(), look("earned", Some("neck"), 0));
    c.set_look("circle-pin".into(), look("earned", Some("frame"), 0));
}

#[test]
fn an_earned_look_is_granted_once_and_can_be_worn() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    earned_shop(&mut c);
    testing_env!(ctx(brain(), 0, DAY + 10).build());
    c.grant_earned(id.clone(), "streak-bandana".into(), "streak:7".into());
    c.grant_earned(id.clone(), "streak-bandana".into(), "streak:7".into());
    assert_eq!(c.looks_of(id.clone()).owned, vec!["streak-bandana".to_string()], "granting twice is a no-op");
    assert!(c.looks_of(id.clone()).worn.is_empty(), "granted, not put on");
    testing_env!(ctx(admin(), 1, DAY + 20).build());
    c.grant_earned(id.clone(), "circle-pin".into(), "circle:14".into());
    testing_env!(ctx(alice(), 1, DAY + 30).build());
    c.equip_look(id.clone(), "neck".into(), Some("streak-bandana".into()));
    c.equip_look(id.clone(), "frame".into(), Some("circle-pin".into()));
    assert_eq!(c.looks_of(id).worn, vec![("neck".to_string(), "streak-bandana".to_string()), ("frame".to_string(), "circle-pin".to_string())]);
}

#[test]
#[should_panic(expected = "Only the admin or the brain")]
fn only_the_admin_or_brain_grants_an_earned_look() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    earned_shop(&mut c);
    testing_env!(ctx(alice(), 0, DAY + 10).build());
    c.grant_earned(id, "streak-bandana".into(), "streak:7".into());
}

fn earned_and_minted() -> (Contract, TokenId) {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    earned_shop(&mut c);
    (c, id)
}

#[test]
#[should_panic(expected = "earned, not sold")]
fn an_earned_look_cannot_be_bought_from_the_bowl() {
    let (mut c, id) = earned_and_minted();
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    c.buy_look(id, "streak-bandana".into(), None, None);
}

#[test]
#[should_panic(expected = "Attach the price")]
fn an_earned_look_cannot_be_taken_for_its_zero_price() {
    let (mut c, id) = earned_and_minted();
    testing_env!(ctx(alice(), 0, DAY + 10).build());
    c.buy_look(id, "streak-bandana".into(), None, None);
}

#[test]
#[should_panic(expected = "Only the owner can shop for a pet")]
fn the_brain_cannot_buy_from_a_bowl() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(brain(), 1, DAY + 10).build());
    c.buy_look(id, "crown".into(), None, None);
}

#[test]
#[should_panic(expected = "Only earned looks")]
fn grant_earned_refuses_shop_looks() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    testing_env!(ctx(brain(), 0, DAY + 10).build());
    c.grant_earned(id, "pumpkin".into(), "streak:7".into());
}

#[test]
#[should_panic(expected = "left the shop")]
fn an_earned_look_out_of_season_is_not_granted() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_look("rivalry-ribbon".into(), looks::Look { until: Some(U64(2 * DAY)), ..look("earned", Some("head"), 0) });
    testing_env!(ctx(brain(), 0, 3 * DAY).build());
    c.grant_earned(id, "rivalry-ribbon".into(), "rivalry:2026-W44".into());
}

#[test]
#[should_panic(expected = "An earned look needs a slot")]
fn an_earned_look_needs_a_slot() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_look("streak-collar".into(), look("earned", None, 0));
}

#[test]
fn a_sponsorship_goes_to_the_champion() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let owed = c.owed().0;
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    assert_eq!(c.owed().0, owed + NEAR, "the pot is owed, not the treasury's");
    testing_env!(ctx(admin(), 1, 3 * DAY + 10 * 3_600_000_000_000 + 1).build());
    let treasury = c.treasury_balance().0;
    let before = c.get_pet(id.clone()).unwrap().balance.0;
    let v = sponsor_paid(&mut c, "1970-W01", &id, 3 * DAY);
    assert_eq!(v.balance.0, before + NEAR * 95 / 100, "the champion gets 95%");
    assert_eq!(c.treasury_balance().0, treasury + NEAR * 5 / 100, "Kibble keeps 5%");
    assert_eq!(c.owed().0, owed + NEAR, "now it's the champion's");
}

#[test]
#[should_panic(expected = "Wait a week")]
fn a_sponsor_waits_a_week_for_a_refund() {
    let mut c = setup();
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    // refund_sponsor needs 1 yoctoNEAR since the round-4 audit (P8), so the refusal is the week's
    testing_env!(ctx(bob(), 1, 3 * DAY).build());
    let _ = c.refund_sponsor("1970-W01".into());
}

#[test]
fn the_catalogue_lists_across_calls() {
    let mut c = setup();
    shop(&mut c);
    testing_env!(ctx(alice(), 0, DAY + 5).build());
    let skus: Vec<String> = c.looks().into_iter().map(|(k, _)| k).collect();
    assert_eq!(skus, vec!["pumpkin", "lawn", "crown", "rename", "pass-s1", "frost-room"]);
    testing_env!(ctx(admin(), 1, DAY + 6).build());
    c.set_look("lawn".into(), look("room", Some("room"), NEAR / 50));
    c.remove_look("crown".into());
    let after: Vec<(String, looks::Look)> = c.looks();
    assert_eq!(after.len(), 5, "an update doesn't add a row; a removal takes one away");
    assert_eq!(after.iter().find(|(k, _)| k == "lawn").unwrap().1.price.0, NEAR / 50);
}

// ------------------------------------------------------------ the 25 Oct audit

/// A guest account under the same root as the contract (as on mainnet: x.guests.kibble.near for pets.kibble.near).
fn root() -> String {
    let me = env::current_account_id();
    me.as_str().split_once('.').map(|(_, r)| r.to_string()).unwrap_or(me.to_string())
}
fn guest() -> AccountId { format!("ama.guests.{}", root()).parse().unwrap() }
fn sponsor() -> AccountId { format!("guests.{}", root()).parse().unwrap() }
fn sponsored_pet(c: &mut Contract) -> TokenId {
    testing_env!(ctx(sponsor(), NEAR / 10 + NEAR / 5, DAY).build());
    c.mint(uniq("Pip"), Some(guest()), None).id
}

#[test]
#[should_panic(expected = "at most 100 XP a day")]
fn the_brain_grants_at_most_100_xp_a_pet_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    c.add_xp(id.clone(), 80);
    c.add_xp(id, 21);
}

#[test]
#[should_panic(expected = "Link a wallet")]
fn a_guest_links_a_wallet_before_retiring() {
    let mut c = setup();
    let id = sponsored_pet(&mut c);
    testing_env!(ctx(guest(), 0, DAY + 1).build());
    let _ = c.retire(id, None);
}

#[test]
fn a_sponsors_free_food_is_not_cashed_out_by_link_then_retire() {
    let mut c = setup();
    let id = sponsored_pet(&mut c);
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(guest(), 0, DAY + 1).build());
    c.link_owner(id.clone(), alice());
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0, treasury + NEAR / 5, "the 0.2 NEAR of free food went back to the house");
}

#[test]
fn after_30_days_the_food_is_the_owners() {
    let mut c = setup();
    let id = sponsored_pet(&mut c);
    testing_env!(ctx(guest(), 0, DAY + 1).build());
    c.link_owner(id.clone(), alice());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, DAY + 31 * DAY).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0, treasury, "nothing held back after the lock");
}

#[test]
#[should_panic(expected = "Only the admin")]
fn the_brain_cannot_pay_a_sponsorship() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    testing_env!(ctx(brain(), 1, 4 * DAY).build());
    let _ = c.pay_sponsor("1970-W01".into(), id, U64(7));
}

#[test]
#[should_panic(expected = "sunday_at must be a Sunday")]
fn a_sponsorship_is_for_a_real_sunday() {
    let mut c = setup();
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("squat".into(), "Squatter".into(), U64(2 * DAY));
}

#[test]
fn the_stake_cap_counts_everything_locked() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    let cap = stake_cap(1);
    testing_env!(ctx(arena(), 0, DAY + 1).build());
    assert!(c.lock_stake_for(id.clone(), U128(cap), alice()));
    assert!(!c.lock_stake_for(id, U128(cap / 10), alice()), "a second stake can't go over the cap");
}

#[test]
fn jobs_earn_xp_three_times_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    for i in 0..4 {
        testing_env!(ctx(arena(), NEAR / 100, DAY + 1 + i).build());
        c.credit(id.clone(), "job".into());
    }
    let v = c.get_pet(id).unwrap();
    assert_eq!(v.jobs_done, 4);
    assert_eq!(v.level * 0 + total_xp(&v), 90, "three jobs of 30 XP, the fourth earns none");
}

fn total_xp(v: &PetView) -> u32 {
    // levels 1..n need 40, 60, 80, ...; xp is what is left towards the next
    (1..v.level).map(|l| 40 + 20 * (l - 1)).sum::<u32>() + v.xp
}

// ------------------------------------------------------------ Telegram Stars (the shelter delivers)

#[test]
fn stars_food_is_eaten_but_never_cashed_out() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let fee_bps = c.get_config().feed_fee_bps as u128;
    testing_env!(ctx(sponsor(), NEAR / 4, DAY + 1).build());
    c.gift_food(id.clone());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    let _ = c.retire(id, None);
    let food = NEAR / 4 - NEAR / 4 * fee_bps / 10_000 - FEEDER_STORAGE;
    assert_eq!(c.treasury_balance().0, treasury + food, "the Stars food stayed with the house");
}

#[test]
#[should_panic(expected = "Only the shelter")]
fn only_the_shelter_gives_stars_food() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), NEAR / 4, DAY + 1).build());
    c.gift_food(id);
}

#[test]
fn a_stars_look_skips_the_bowl_and_the_daily_cap() {
    let mut c = setup();
    shop(&mut c);
    let id = mint_for(&mut c, alice(), NEAR);
    let before = c.get_pet(id.clone()).unwrap().balance.0;
    let treasury = c.treasury_balance().0;
    // the pass costs more than a level 1 pet's whole daily cap
    testing_env!(ctx(sponsor(), NEAR / 4, DAY + 1).build());
    c.gift_look(id.clone(), "pass-s1".into(), None);
    assert!(c.looks_of(id.clone()).owned.contains(&"pass-s1".to_string()));
    assert_eq!(c.get_pet(id).unwrap().balance.0, before, "the bowl is untouched");
    assert_eq!(c.treasury_balance().0, treasury + NEAR / 4);
}

#[test]
#[should_panic(expected = "exactly the look's price")]
fn a_stars_look_needs_the_exact_price() {
    let mut c = setup();
    shop(&mut c);
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(sponsor(), NEAR / 5, DAY + 1).build());
    c.gift_look(id, "pass-s1".into(), None);
}

#[test]
#[should_panic(expected = "Only the shelter")]
fn only_the_shelter_gives_stars_looks() {
    let mut c = setup();
    shop(&mut c);
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), NEAR / 4, DAY + 1).build());
    c.gift_look(id, "pass-s1".into(), None);
}

// ------------------------------------------------------------ the 26 Oct audit (round 2)

fn eat_all(c: &mut Contract, id: &TokenId, start: u64) -> u64 {
    let mut ts = start;
    loop {
        let bal = c.get_pet(id.clone()).unwrap().balance.0;
        if bal == 0 {
            return ts;
        }
        testing_env!(ctx(brain(), 0, ts).build());
        let lvl = c.get_pet(id.clone()).unwrap().level;
        // a day's worth of thoughts, or until the bowl is empty
        for _ in 0..daily_cap(lvl) / thought_price(lvl) {
            let p = c.get_policy(id.clone()).unwrap();
            if c.get_pet(id.clone()).unwrap().balance.0 == 0 || p.daily_remaining.0 < thought_price(p.pet_id_level) { break; }
            // each thought is its own transaction (the mock chain caps the logs of one)
            testing_env!(ctx(brain(), 0, ts).build());
            think(c, id);
        }
        ts += DAY;
    }
}

#[test]
fn an_owners_own_food_is_never_held_back_once_the_gift_is_eaten() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(sponsor(), NEAR / 20, DAY + 1).build());
    c.gift_food(id.clone());
    let ts = eat_all(&mut c, &id, DAY + 2);
    testing_env!(ctx(alice(), NEAR, ts).build());
    c.feed(id.clone());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, ts + 1).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0, treasury, "nothing of alice's own food was held back");
}

#[test]
fn a_tiny_gift_barely_moves_an_older_lock() {
    let mut c = setup();
    let id = sponsored_pet(&mut c); // 0.2 NEAR locked until day 31
    testing_env!(ctx(guest(), 0, DAY + 1).build());
    c.link_owner(id.clone(), alice());
    testing_env!(ctx(sponsor(), NEAR / 1000, 30 * DAY).build());
    c.gift_food(id.clone());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, 32 * DAY).build());
    let _ = c.retire(id, None);
    // only the gift's own 0.001 (less the fee) is still locked; the sponsor's 0.2 unlocked on day 31
    assert!(c.treasury_balance().0 - treasury <= NEAR / 1000, "the 0.001 gift did not re-lock the sponsor food");
}

#[test]
fn an_adopter_keeps_their_own_food() {
    let mut c = setup();
    let id = sponsored_pet(&mut c);
    let ts = eat_all(&mut c, &id, DAY + 1);
    let t = ts + 14 * DAY;
    testing_env!(ctx(bob(), NEAR / 5, t).build());
    c.adopt_abandoned(id.clone());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(bob(), 1, t + 1).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0, treasury, "the previous owner's lock didn't take the adopter's food");
}

/// What of a pet's bowl is still locked, and its bowl.
fn bowl_lock(c: &Contract, id: &TokenId) -> (u128, u128) {
    let b = c.get_pet(id.clone()).unwrap().balance.0;
    (locked_food(id, b), b)
}

#[test]
fn a_sponsored_pet_can_stake_its_locked_food() {
    let mut c = setup();
    let a = sponsored_pet(&mut c); // all of its bowl is the sponsor's, locked
    let (locked, bowl) = bowl_lock(&c, &a);
    assert!(locked == bowl && bowl > 0);
    testing_env!(ctx(arena(), 0, DAY + 2).build());
    let s = stake_cap(1).min(bowl);
    assert!(!c.lock_stake_for(a.clone(), U128(bowl + 1), guest()), "no more than the bowl holds");
    assert_eq!(c.stakeable(a.clone()).0, s, "the view says the same");
    assert!(c.lock_stake_for(a.clone(), U128(s), guest()), "a sponsored pet can duel");
    assert_eq!(c.stakeable(a.clone()).0, stake_cap(1).saturating_sub(s).min(bowl - s));
    // what stayed in the bowl is still all locked
    let (locked, bowl) = bowl_lock(&c, &a);
    assert_eq!(locked, bowl);
}

#[test]
fn a_drawn_stake_comes_home_still_locked() {
    let mut c = setup();
    let a = sponsored_pet(&mut c);
    let (_, bowl) = bowl_lock(&c, &a);
    let s = stake_cap(1).min(bowl);
    testing_env!(ctx(arena(), 0, DAY + 2).build());
    assert!(c.lock_stake_for(a.clone(), U128(s), guest()));
    testing_env!(ctx(arena(), 0, DAY + 3).build());
    c.unlock(a.clone(), U128(s));
    let (locked, after) = bowl_lock(&c, &a);
    assert_eq!(after, bowl);
    assert_eq!(locked, bowl, "a draw or a cancel doesn't free the sponsor's food");
    // and retiring inside the 30 days still leaves it all behind
    testing_env!(ctx(guest(), 0, DAY + 4).build());
    c.link_owner(a.clone(), alice());
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, DAY + 5).build());
    let _ = c.retire(a, None);
    assert_eq!(c.treasury_balance().0, treasury + bowl);
}

#[test]
fn locked_food_lost_in_a_duel_arrives_locked_until_its_own_day() {
    let mut c = setup();
    let a = sponsored_pet(&mut c); // locked until day 31
    let b = mint_for(&mut c, alice(), NEAR);
    let (_, b_own) = bowl_lock(&c, &b);
    let (_, bowl) = bowl_lock(&c, &a);
    let s = stake_cap(1).min(bowl);
    let fee = s / 20;
    testing_env!(ctx(arena(), 0, DAY + 2).build());
    assert!(c.lock_stake_for(a.clone(), U128(s), guest()));
    testing_env!(ctx(arena(), 0, DAY + 3).build());
    c.pay_from_locked(a.clone(), U128(s - fee), PayTo::Pet { pet_id: b.clone(), reason: "duel_win".into() });
    c.pay_from_locked(a.clone(), U128(fee), PayTo::Treasury);
    // the winner has the loser's food, and it is locked; the winner's own food stays free
    let (locked, wb) = bowl_lock(&c, &b);
    assert_eq!(wb, b_own + s - fee);
    assert_eq!(locked, s - fee, "the won sponsor food is locked");
    // the loser's lock shrank with its bowl: what is left is still all locked
    let (la, ba) = bowl_lock(&c, &a);
    assert_eq!((la, ba), (bowl - s, bowl - s));
    // on day 31 the lock lifts for the winner too, as it would have for the loser
    testing_env!(ctx(alice(), 0, 31 * DAY + 1).build());
    assert_eq!(bowl_lock(&c, &b).0, 0);
}

#[test]
fn a_stake_spends_the_owners_own_food_before_the_locked() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR / 5);
    let (_, own) = bowl_lock(&c, &a);
    testing_env!(ctx(sponsor(), NEAR / 2, DAY + 1).build());
    c.gift_food(a.clone());
    let b = mint_for(&mut c, bob(), NEAR);
    let (b_locked, _) = bowl_lock(&c, &b);
    assert_eq!(b_locked, 0);
    // a stake within alice's own food, lost: bob gets free NEAR, and all the Stars food stays with alice
    let s = stake_cap(1).min(own);
    testing_env!(ctx(arena(), 0, DAY + 2).build());
    let (before, _) = bowl_lock(&c, &a);
    assert!(c.lock_stake_for(a.clone(), U128(s), alice()));
    testing_env!(ctx(arena(), 0, DAY + 3).build());
    c.pay_from_locked(a.clone(), U128(s), PayTo::Pet { pet_id: b.clone(), reason: "duel_win".into() });
    assert_eq!(bowl_lock(&c, &b).0, 0, "alice's own food is won free");
    assert_eq!(bowl_lock(&c, &a).0, before, "the Stars food never left alice's bowl");
}

#[test]
#[should_panic(expected = "A thought at level 1 costs")]
fn a_free_charge_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id, U128(0), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-1".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
}

#[test]
#[should_panic(expected = "The week must be the one that Sunday is in")]
fn a_sponsorship_cannot_squat_another_weeks_name() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W09".into(), "Squatter".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
}

#[test]
fn iso_weeks_match_the_app() {
    // Sunday 1 Nov 2026 10:00 UTC is in 2026-W44; Sunday 3 Jan 2027 is in 2026-W53
    assert_eq!(iso_week_of(1_793_527_200), "2026-W44");
    assert_eq!(iso_week_of(1_798_970_400), "2026-W53");
}

// ------------------------------------------------------------ the 26 Oct audit (round 3)

#[test]
fn paid_thoughts_stay_inside_the_brains_100_xp_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let before = total_xp(&c.get_pet(id.clone()).unwrap());
    for i in 0..60u64 {
        testing_env!(ctx(brain(), 0, 2 * DAY + 1 + i).build());
        let lvl = c.get_pet(id.clone()).unwrap().level;
        if c.get_policy(id.clone()).unwrap().daily_spent.0 + thought_price(lvl) > daily_cap(lvl) {
            break;
        }
        think(&mut c, &id);
    }
    assert!(total_xp(&c.get_pet(id).unwrap()) - before <= BRAIN_XP_PER_DAY);
}

#[test]
fn locked_food_is_eaten_before_the_owners_own() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(sponsor(), NEAR / 4, DAY + 1).build());
    c.gift_food(id.clone());
    let stars = c.get_pet(id.clone()).unwrap().balance.0 - NEAR / 5;
    testing_env!(ctx(brain(), 0, DAY + 2).build());
    for _ in 0..30 { think(&mut c, &id); }
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(alice(), 1, DAY + 3).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0 - treasury, stars - 30 * L1, "only the Stars food not yet eaten is held back");
}

#[test]
fn each_gift_keeps_its_own_30_days() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(sponsor(), NEAR, DAY).build());
    c.gift_food(id.clone());
    let t_b = 30 * DAY;
    testing_env!(ctx(sponsor(), NEAR, t_b).build());
    c.gift_food(id.clone());
    let treasury = c.treasury_balance().0;
    // 16 days after B: A is free, B is still locked
    testing_env!(ctx(alice(), 1, t_b + 16 * DAY).build());
    let _ = c.retire(id, None);
    let held = c.treasury_balance().0 - treasury;
    assert!(held > NEAR * 9 / 10 && held < NEAR, "B's food stays locked for its own 30 days, A's doesn't: {}", held);
}

#[test]
fn a_mint_emits_the_nep171_event() {
    let mut c = setup();
    let _ = mint_for(&mut c, alice(), NEAR);
    assert!(near_sdk::test_utils::get_logs().iter().any(|l| l.contains("\"nep171\"") && l.contains("nft_mint")));
}

#[test]
fn a_rename_shows_in_the_token_title() {
    let mut c = setup();
    shop(&mut c);
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 1).build());
    c.buy_look(id.clone(), "rename".into(), Some("Mochi".into()), None);
    assert_eq!(c.nft_token(id).unwrap().metadata.unwrap().title.as_deref(), Some("Mochi"));
}

#[test]
fn ratings_have_their_own_three_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let before = total_xp(&c.get_pet(id.clone()).unwrap());
    for i in 0..3u64 {
        testing_env!(ctx(arena(), NEAR / 100, DAY + 10 + i * 2).build());
        c.credit(id.clone(), "job".into());
        testing_env!(ctx(arena(), 0, DAY + 11 + i * 2).build());
        c.record(id.clone(), "job_rated".into(), Some(5));
    }
    assert_eq!(total_xp(&c.get_pet(id).unwrap()) - before, 120, "3 paid and rated jobs: 3 x (30 + 10)");
}

#[test]
#[should_panic(expected = "Requires attached deposit of exactly 1 yoctoNEAR")]
fn the_admin_withdraws_the_treasury_with_one_yocto() {
    let mut c = setup();
    testing_env!(ctx(admin(), 0, DAY).build());
    let _ = c.withdraw_treasury(U128(1));
}

// ------------------------------------------------------- audit of 26 Oct, round 4

/// Every pet's balance + locked, the old way.
fn loop_owed(c: &Contract) -> u128 {
    c.pets.iter().map(|(_, p)| p.balance + p.locked).sum()
}
/// The same, for the pets `init_owed_total` has reached.
fn loop_owed_below(c: &Contract, cursor: u64) -> u128 {
    c.pets.iter().filter(|(id, _)| id.parse::<u64>().unwrap() < cursor).map(|(_, p)| p.balance + p.locked).sum()
}
fn at(who: AccountId, deposit: u128, ts: u64) {
    let mut b = ctx(who, deposit, ts);
    b.account_balance(NearToken::from_near(100_000)).epoch_height(ts / DAY * 10);
    testing_env!(b.build());
}
/// The running total is right: all of it once counted, the counted pets' part while counting.
fn assert_owed_book(c: &Contract, step: usize) {
    let b = c.owed_book();
    if b.ready {
        assert_eq!(b.total.0, loop_owed(c), "step {}: the running total drifted from the pets", step);
    } else {
        assert_eq!(b.total.0, loop_owed_below(c, b.cursor), "step {}: the partial count drifted (cursor {})", step, b.cursor);
    }
}

/// A small deterministic generator, so a failure replays.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

/// Round-4 P1: the running total of bowls and locks equals the loop over every pet after many random
/// operations of every kind that moves a pet's money, counted in pages while the pets live meanwhile.
#[test]
fn the_running_owed_total_matches_the_loop_after_random_operations() {
    random_owed_run(0x9E37_79B9_7F4A_7C15);
}
#[test]
fn the_running_owed_total_matches_the_loop_with_another_seed() {
    random_owed_run(0xDEAD_BEEF_1234_5678);
}
#[test]
fn the_running_owed_total_matches_the_loop_with_a_third_seed() {
    random_owed_run(42);
}

fn random_owed_run(seed: u64) {
    let mut rng = Rng(seed);
    let mut ts = DAY;
    at(admin(), 1, ts);
    let mut c = Contract::new(config());
    at(admin(), 1, ts);
    c.set_look("tophat".into(), look("outfit", Some("head"), NEAR / 100));
    let owners = [alice(), bob()];
    // pets that lived before the running total did: their changes stay out of it until counted
    let mut ids: Vec<TokenId> = vec![];
    for i in 0..8 {
        at(owners[i % 2].clone(), NEAR / 10 + NEAR / 5 + rng.below(3 * NEAR as u64 / 1_000_000) as u128 * 1_000_000, ts);
        ids.push(c.mint(uniq("Biscuit"), None, None).id);
    }
    let owner_of = |c: &Contract, id: &TokenId| c.tokens.owner_by_id.get(id).unwrap();
    let mut counting = true;
    let mut ran = [0u32; 17];
    for step in 0..900 {
        ts += 3_600_000_000_000; // an hour a step, so days and awards roll over
        // count a few token ids every so often, while everything else goes on
        if counting && step % 7 == 3 {
            at(admin(), 1, ts);
            let v = c.init_owed_total(2, None);
            counting = !v.ready;
            assert_owed_book(&c, step);
            continue;
        }
        if ids.is_empty() {
            at(alice(), NEAR, ts);
            ids.push(c.mint(uniq("Biscuit"), None, None).id);
            continue;
        }
        let id = ids[rng.below(ids.len() as u64) as usize].clone();
        let pet = c.pets.get(&id).unwrap().clone();
        let owner = owner_of(&c, &id);
        match rng.below(17) {
            0 => {
                at(owners[rng.below(2) as usize].clone(), NEAR / 10 + NEAR / 5 + rng.below(1000) as u128 * NEAR / 1000, ts);
                ids.push(c.mint(uniq("Biscuit"), None, None).id);
                ran[0] += 1;
            }
            1 => {
                at(bob(), MIN_FEED + rng.below(2000) as u128 * NEAR / 1000, ts);
                c.feed(id.clone()); ran[1] += 1;
            }
            2 => {
                let cost = thought_price(pet.level);
                if pet.mood != Mood::Asleep && pet.balance > 0 && pet.daily_spent + cost <= daily_cap(pet.level) {
                    at(brain(), 0, ts);
                    think(&mut c, &id); ran[2] += 1;
                }
            }
            3 => {
                let amount = NEAR / 100;
                let today = ts / DAY;
                let spent = if c.awards_day == today { c.awards_today } else { 0 };
                if spent + amount <= MAX_AWARDS_PER_DAY && amount <= c.treasury {
                    at(brain(), 0, ts);
                    let market = 1_000 + ran[3] as u64;
                    award_won(&mut c, &id, amount, "W1", market); ran[3] += 1;
                }
            }
            4 => {
                at(arena(), 0, ts);
                c.lock_stake_for(id.clone(), U128(rng.below(20) as u128 * NEAR / 1000), owner.clone()); ran[4] += 1;
            }
            5 => {
                if pet.locked > 0 {
                    at(arena(), 0, ts);
                    c.unlock(id.clone(), U128(pet.locked / 2 + 1)); ran[5] += 1;
                }
            }
            6 => {
                if pet.locked > 0 {
                    at(arena(), 0, ts);
                    let to = if rng.below(3) == 0 { PayTo::Treasury } else { PayTo::Pet { pet_id: ids[rng.below(ids.len() as u64) as usize].clone(), reason: "duel_win".into() } };
                    c.pay_from_locked(id.clone(), U128(pet.locked), to); ran[6] += 1;
                }
            }
            7 => {
                at(arena(), rng.below(50) as u128 * NEAR / 1000, ts);
                c.credit(id.clone(), if rng.below(2) == 0 { "job".into() } else { "duel_win".into() }); ran[7] += 1;
            }
            8 => {
                if pet.locked > 0 {
                    at(admin(), 1, ts);
                    c.admin_release(id.clone(), U128(pet.locked)); ran[8] += 1;
                }
            }
            9 => {
                at(admin(), 1, ts);
                c.fast_forward(id.clone(), 0, true); ran[9] += 1;
            }
            10 => {
                let amount = NEAR + rng.below(1000) as u128 * NEAR / 1000;
                let frozen = c.savings_run().map(|r| r.jars_frozen).unwrap_or(false);
                if c.savings_book.busy_since.is_none() && pet.balance > amount + MIN_FEED {
                    if frozen {
                        assert!(refused(&mut c, |c| { at(owner.clone(), 1, ts); let _ = c.save(id.clone(), U128(amount)); }));
                    } else {
                        at(owner.clone(), 1, ts);
                        let _ = c.save(id.clone(), U128(amount));
                        c.finish_save(&id, amount, rng.below(4) != 0); ran[10] += 1;
                    }
                }
            }
            11 => {
                let jar = c.savings.get(&id).cloned().unwrap_or_default();
                if jar.principal > 0 {
                    let amount = if rng.below(2) == 0 || jar.principal < 2 * NEAR { jar.principal } else { jar.principal - NEAR };
                    if c.savings_run().map(|r| r.jars_frozen).unwrap_or(false) {
                        assert!(refused(&mut c, |c| { at(owner.clone(), 1, ts); c.unsave(id.clone(), U128(amount), None); }));
                    } else {
                        at(owner.clone(), 1, ts);
                        c.unsave(id.clone(), U128(amount), None); ran[11] += 1;
                    }
                }
            }
            12 => {
                // the savings cycle a small page at a time, so every other change lands between its pages
                at(alice(), 0, ts);
                let limit = Some(1 + rng.below(3) as u32);
                match c.savings_run().map(|r| r.stage) {
                    Some(Stage::Weighing) | Some(Stage::Planning) => {
                        if let Some(Some(_)) = c.count_step(limit) {
                            c.finish_unstake(true);
                        }
                    }
                    Some(Stage::Waiting) => {
                        c.withdrawn(true);
                    }
                    Some(Stage::Paying) => {
                        c.pay_step(limit); ran[12] += 1;
                    }
                    None => {
                        // a count now and then, as the app's hourly tick would
                        if rng.below(3) == 0 && c.savings_book.cycle.is_none() && c.savings_book.busy_since.is_none() && c.savings_book.principal_total + c.savings_book.queued > 0 {
                            c.start_count(c.savings_book.principal_total + c.savings_book.queued + rng.below(100) as u128 * NEAR / 1000);
                        }
                    }
                }
            }
            13 => {
                let jar = c.savings.get(&id).cloned().unwrap_or_default();
                let frozen = c.savings_run().map(|r| r.jars_frozen).unwrap_or(false) && c.savings.contains_key(&id);
                if pet.locked == 0 && jar.principal == 0 && jar.withdrawing == 0 && c.savings_book.busy_since.is_none() && !frozen {
                    at(owner.clone(), 1, ts);
                    let _ = c.retire(id.clone(), None);
                    ids.retain(|x| x != &id); ran[13] += 1;
                }
            }
            14 => {
                let item = ITEMS[rng.below(ITEMS.len() as u64) as usize];
                if pet.mood != Mood::Asleep && pet.balance >= item.3 && c.approvals_empty(&id) {
                    at(owner.clone(), 1, ts);
                    c.set_outfit(id.clone(), vec![item.0.to_string()]); ran[14] += 1;
                }
            }
            15 => {
                if pet.mood != Mood::Asleep && pet.balance >= NEAR / 100 && !looks::owned_looks(&id).contains(&"tophat".to_string()) {
                    at(owner.clone(), 1, ts);
                    c.buy_look(id.clone(), "tophat".into(), None, None); ran[15] += 1;
                }
            }
            _ => {
                // a stranger's wNEAR through Intents
                at(wrap(), 0, ts);
                let _ = c.ft_on_transfer(bob(), U128(MIN_FEED * 3), format!("{{\"pet_id\":\"{}\"}}", id)); ran[16] += 1;
            }
        }
        assert_owed_book(&c, step);
    }
    // finish counting, then the total is the whole loop
    while !c.owed_book().ready {
        at(admin(), 1, ts);
        c.init_owed_total(3, None);
    }
    assert_eq!(c.owed_book().total.0, loop_owed(&c));
    assert!(c.owed_book().total.0 > 0);
    assert!(ran.iter().all(|n| *n > 0), "every kind of change ran: {:?}", ran);
}

impl Contract {
    fn approvals_empty(&self, id: &TokenId) -> bool {
        !self.is_listed(id)
    }
}

/// Round-4 P1: breeding, a sponsorship and a shelter adoption keep the running total too.
#[test]
fn breeding_sponsors_and_the_shelter_keep_the_running_total() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    assert!(c.init_owed_total(10, None).ready, "nothing to count yet");
    let fee = NEAR / 20;
    let (a, b) = breeders(&mut c, fee);
    testing_env!(ctx(bob(), fee + NEAR / 10 + NEAR / 5, DAY + 1).build());
    c.breed(a.clone(), b.clone(), uniq("Crumpet"), stud_fee(&c, &a));
    assert_eq!(c.owed_book().total.0, loop_owed(&c));
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    testing_env!(ctx(admin(), 1, 3 * DAY + 10 * 3_600_000_000_000 + 1).build());
    sponsor_paid(&mut c, "1970-W01", &b, 3 * DAY);
    assert_eq!(c.owed_book().total.0, loop_owed(&c));
    // a pet left asleep for two weeks goes to the shelter with its pantry
    let lonely = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(lonely.clone(), 0, true);
    c.pets.get_mut(&lonely).unwrap().last_active_at = 0;
    c.pets.get_mut(&lonely).unwrap().last_fed_at = 0;
    testing_env!(ctx(bob(), NEAR / 5, 30 * DAY).build());
    c.adopt_abandoned(lonely);
    assert_eq!(c.owed_book().total.0, loop_owed(&c));
}

/// Round-4 P1: once counted, `owed` and the treasury guard read the running total, not the pets.
#[test]
fn owed_reads_the_running_total_once_counted() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), 2 * NEAR);
    let before = c.owed().0;
    assert!(!c.owed_book().ready);
    testing_env!(ctx(admin(), 1, DAY).build());
    let v = c.init_owed_total(1, None);
    assert_eq!((v.cursor, v.ready, v.total.0), (1, false, 0), "token id 0 was never minted");
    let v = c.init_owed_total(1, None);
    assert_eq!((v.cursor, v.ready, v.total.0), (2, false, NEAR));
    // a change to an uncounted pet stays out; it is read when the count gets there
    testing_env!(ctx(alice(), NEAR, DAY).build());
    c.feed(b.clone());
    testing_env!(ctx(admin(), 1, DAY).build());
    let v = c.init_owed_total(500, None);
    assert!(v.ready);
    assert_eq!(v.total.0, loop_owed(&c));
    assert_eq!(c.owed().0, before + NEAR * 98 / 100 - FEEDER_STORAGE + NEAR * 2 / 100, "the feed's fee went to the treasury");
    // proof that the loop is no longer read: a change that skips the books shows in the loop only
    c.pets.get_mut(&a).unwrap().balance += 7;
    assert_eq!(c.owed().0 + 7, loop_owed(&c) + c.pantry_total + c.treasury + looks::sponsor_pot());
    // counting again does nothing; a restart counts from scratch
    assert_eq!(c.init_owed_total(500, None).total.0, v.total.0);
    let r = c.init_owed_total(500, Some(true));
    assert!(r.ready);
    assert_eq!(r.total.0, loop_owed(&c));
    assert_eq!(c.owed_sum_page(0, 100).0, loop_owed(&c));
}

#[test]
fn only_the_admin_counts_the_owed_total_with_one_yocto() {
    let mut c = setup();
    mint_for(&mut c, alice(), NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.init_owed_total(10, None); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.init_owed_total(10, None); }));
    testing_env!(ctx(admin(), 1, DAY).build());
    assert!(c.init_owed_total(10, None).ready);
}

/// A cycle that the pool has released, ready for its withdraw.
fn released_cycle(c: &mut Contract) -> (TokenId, u128) {
    let a = mint_for(c, alice(), 12 * NEAR);
    save_ok(c, alice(), &a, 6 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(2 * NEAR), None);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    let amount = c.begin_cycle(6 * NEAR).unwrap();
    c.finish_unstake(true);
    (a, amount)
}

/// Round-4 P2: the payout callback failed after the pool paid. The admin's finish asks the pool,
/// sees our unstaked balance is gone, and pays the cycle, once.
#[test]
fn the_admin_finishes_a_cycle_whose_payout_callback_failed() {
    let mut c = setup();
    let (a, amount) = released_cycle(&mut c);
    // the withdraw went through, its callback ran out of gas: busy stays set, the cycle stays
    c.savings_book.busy_since = Some(DAY);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    // too early for the admin: the callback may still come
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 1, DAY + 10); b.epoch_height(20); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
    let mut b = ctx(admin(), 1, DAY + savings::STUCK_NANOS);
    b.epoch_height(20).account_balance(NearToken::from_near(1_000));
    testing_env!(b.build());
    let _ = c.savings_finish_cycle();
    assert!(c.savings_book().busy);
    assert_eq!(c.on_savings_checked(U128(amount), Ok(U128(3))), "finished");
    assert!(!c.savings_book().busy);
    // a paged cycle now pays its plan, a page per tick; the admin can't start it paying again
    assert_eq!(c.savings_run().unwrap().stage, Stage::Paying);
    assert_eq!(c.owed().0, c.pets_owed() + c.pantry_total + c.treasury + amount, "the withdrawn NEAR is owed until paid");
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 1, DAY + savings::STUCK_NANOS); b.epoch_height(20); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
    match c.savings_tick(None) { PromiseOrValue::Value(v) => assert_eq!(v, "paid"), _ => panic!("paying needs no promise") }
    assert!(c.savings_book().cycle.is_none());
    assert!(c.savings_run().is_none());
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl + 2 * NEAR);
    assert_eq!(c.savings_of(a).withdrawing.0, 0);
    // nothing left to finish: it can't pay twice
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 1, DAY + savings::STUCK_NANOS); b.epoch_height(20); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
}

/// Round-4 P2: if the pool still holds the cycle unstaked, the finish does nothing and the tick withdraws it.
#[test]
fn the_admin_finish_does_nothing_while_the_pool_still_holds_the_cycle() {
    let mut c = setup();
    let (a, amount) = released_cycle(&mut c);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    let mut b = ctx(admin(), 1, DAY);
    b.epoch_height(20);
    testing_env!(b.build());
    let _ = c.savings_finish_cycle();
    assert!(c.on_savings_checked(U128(amount), Ok(U128(amount))).contains("still unstaked"));
    assert!(c.savings_book().cycle.is_some());
    assert!(!c.savings_book().busy);
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl);
    // the pool did not answer: nothing either
    let _ = c.savings_finish_cycle();
    assert!(c.on_savings_checked(U128(amount), Err(PromiseError::Failed)).contains("did not answer"));
    assert!(c.savings_book().cycle.is_some());
    // the regular tick still works from here
    assert!(matches!(c.savings_tick(None), PromiseOrValue::Promise(_)));
}

#[test]
fn the_admin_finish_waits_for_the_pool_and_is_admin_only() {
    let mut c = setup();
    let (_, _) = released_cycle(&mut c);
    // the pool has not released it yet
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 1, DAY); b.epoch_height(11); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
    assert!(panics(&mut c, |c| { let mut b = ctx(alice(), 1, DAY); b.epoch_height(20); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 0, DAY); b.epoch_height(20); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
}

/// Round-4 P3: a new jar starts at 1 NEAR; a jar is emptied all the way or keeps 1 NEAR.
#[test]
fn a_new_jar_starts_at_one_near() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); let _ = c.save(id.clone(), U128(NEAR / 2)); }), "half a NEAR can't open a jar");
    save_ok(&mut c, alice(), &id, NEAR);
    // a jar in use takes top-ups from 0.1 NEAR
    save_ok(&mut c, alice(), &id, NEAR / 10);
    assert_eq!(c.savings_of(id.clone()).principal.0, NEAR + NEAR / 10);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.unsave(id.clone(), U128(NEAR / 2), None); }), "0.6 NEAR left is a dust jar");
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(id.clone(), U128(NEAR / 10), None);
    c.unsave(id.clone(), U128(NEAR), None);
    assert_eq!(c.savings_of(id).principal.0, 0);
}

#[test]
fn a_jar_opened_under_the_old_minimum_keeps_working() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    // a 0.3 NEAR jar from before the round-4 minimum
    c.savings.insert(id.clone(), Savings { principal: 3 * NEAR / 10, ..Default::default() });
    c.savings_book.principal_total = 3 * NEAR / 10;
    save_ok(&mut c, alice(), &id, NEAR / 10);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(id.clone(), U128(NEAR / 10), None);
    c.unsave(id.clone(), U128(3 * NEAR / 10), None);
    assert_eq!(c.savings_of(id).principal.0, 0);
}

/// Round-4 P4: savings asked back keep their share of the yield they earned before the next count.
#[test]
fn unsaving_keeps_the_yield_earned_so_far() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    let b = mint_for(&mut c, bob(), 12 * NEAR);
    save_ok(&mut c, alice(), &a, 3 * NEAR);
    save_ok(&mut c, bob(), &b, NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    assert_eq!(c.begin_cycle(4 * NEAR), None, "both mature");
    // alice takes everything back before the next count: it stayed staked and earned until then
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(3 * NEAR), None);
    let gain = 4 * NEAR / 1000;
    testing_env!(ctx(alice(), 0, DAY).epoch_height(12).build());
    let amount = c.begin_cycle(4 * NEAR + gain).unwrap();
    assert_eq!(amount, 3 * NEAR + gain);
    let cy = planned_cycle(&c);
    let got = |id: &TokenId| cy.payouts.iter().find(|p| &p.0 == id).unwrap().1 .0;
    assert_eq!(got(&a), 3 * gain / 4, "alice's share stays hers");
    assert_eq!(got(&b), gain / 4);
    assert_eq!(c.savings_book().last_matured.0, 4 * NEAR);
    c.finish_unstake(true);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    c.finish_withdraw(true);
    let y = 3 * gain / 4;
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl + 3 * NEAR + y - y * SAVINGS_FEE_BPS / 10_000);
    // the weight is used once: the next count splits over principal only
    let m: LookupMap<TokenId, u128> = LookupMap::new(StorageKey::UnsavedMatured);
    assert!(m.get(&a).is_none());
}

#[test]
fn fresh_savings_asked_back_take_no_yield() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    let b = mint_for(&mut c, bob(), 12 * NEAR);
    save_ok(&mut c, bob(), &b, NEAR);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(10).build());
    c.begin_cycle(NEAR);
    save_ok(&mut c, alice(), &a, 2 * NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.unsave(a.clone(), U128(2 * NEAR), None);
    testing_env!(ctx(alice(), 0, DAY).epoch_height(12).build());
    let gain = NEAR / 1000;
    c.begin_cycle(3 * NEAR + gain).unwrap();
    let cy = planned_cycle(&c);
    assert_eq!(cy.payouts.iter().find(|p| p.0 == a).unwrap().1 .0, 0, "fresh savings had not started earning");
    assert_eq!(cy.payouts.iter().find(|p| p.0 == b).unwrap().1 .0, gain);
}

/// The pet comes back from `nft_transfer_call`: the receiver's resolution says "give it back".
fn resolve_returned(c: &mut Contract, id: &TokenId, returned: bool) -> bool {
    let b = ctx(home(), 0, DAY + 20);
    testing_env!(
        b.build(),
        near_sdk::test_vm_config(),
        near_sdk::RuntimeFeesConfig::test(),
        Default::default(),
        vec![near_sdk::PromiseResult::Successful(if returned { b"true".to_vec() } else { b"false".to_vec() })]
    );
    c.nft_resolve_transfer(alice(), bob(), id.clone(), None)
}

/// Round-4 P5: a pet handed back after nft_transfer_call starts a new pocket epoch and loses any stud
/// listing the receiver made.
#[test]
fn a_pet_handed_back_after_transfer_call_starts_a_new_pocket_epoch() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let _ = c.nft_transfer_call(bob(), id.clone(), None, None, "".into());
    let epoch = c.pocket_of(id.clone()).epoch;
    // while it held the pet, the receiver listed it at stud
    c.studs.insert(id.clone(), NEAR / 10);
    assert!(!resolve_returned(&mut c, &id, true));
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, alice());
    assert_eq!(c.pocket_of(id.clone()).epoch, epoch + 1);
    assert!(c.get_pet(id).unwrap().stud_fee.is_none());
}

#[test]
fn a_pet_kept_after_transfer_call_keeps_its_epoch() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let _ = c.nft_transfer_call(bob(), id.clone(), None, None, "".into());
    let epoch = c.pocket_of(id.clone()).epoch;
    assert!(resolve_returned(&mut c, &id, false));
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, bob());
    assert_eq!(c.pocket_of(id).epoch, epoch);
}

/// Round-4 P6: `release_hold` needs the 1 yoctoNEAR `set_hold` asks for (it is #[payable] now; a unit
/// test can't see the attribute, the ABI can).
#[test]
#[should_panic(expected = "Requires attached deposit of exactly 1 yoctoNEAR")]
fn releasing_a_hold_needs_one_yocto() {
    let mut c = setup();
    let id = held(&mut c);
    testing_env!(ctx(admin(), 0, DAY + 10).build());
    c.release_hold(id);
}

/// Round-4 P7: holds back to back count as one stretch of at most 45 days; a longer ask is cut.
#[test]
fn the_brain_cannot_hold_a_pet_past_45_days_in_a_row() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let start = DAY;
    testing_env!(ctx(brain(), 0, start).build());
    c.hold_for_market(id.clone(), U64(start + 30 * DAY));
    // 29 days on, the brain asks for 30 more: cut to 45 days from the start
    testing_env!(ctx(brain(), 0, start + 29 * DAY).build());
    c.hold_for_market(id.clone(), U64(start + 59 * DAY));
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(start + 45 * DAY)));
    // the hold ends; asked again within the day's rest, it is the same stretch: nothing is placed
    testing_env!(ctx(brain(), 0, start + 45 * DAY + 10).build());
    c.hold_for_market(id.clone(), U64(start + 50 * DAY));
    assert_eq!(c.market_hold_of(id.clone()), None);
    testing_env!(ctx(alice(), 1, start + 45 * DAY + 20).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    // after a day free, a new stretch may start
    testing_env!(ctx(brain(), 0, start + 46 * DAY + 20).build());
    c.hold_for_market(id.clone(), U64(start + 50 * DAY));
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(start + 50 * DAY)));
}

#[test]
fn short_holds_back_to_back_are_one_stretch() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let hour = 3_600_000_000_000;
    let mut t = DAY;
    // a two-day riddle hold, then the next one an hour after it ends: one stretch, cut at 45 days
    while t < DAY + 45 * DAY {
        testing_env!(ctx(brain(), 0, t).build());
        c.hold_for_market(id.clone(), U64(t + 2 * DAY));
        assert!(c.market_hold_of(id.clone()).unwrap().0 <= DAY + 45 * DAY);
        t += 2 * DAY + hour;
    }
    // the stretch is over: an hour later the pet is free, and a new ask within the day's rest is not placed
    testing_env!(ctx(brain(), 0, DAY + 45 * DAY + hour).build());
    assert_eq!(c.market_hold_of(id.clone()), None);
    c.hold_for_market(id.clone(), U64(DAY + 47 * DAY));
    assert_eq!(c.market_hold_of(id.clone()), None, "it rests a day first");
    testing_env!(ctx(alice(), 1, DAY + 45 * DAY + 2 * hour).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    // rested: a new stretch
    testing_env!(ctx(brain(), 0, DAY + 46 * DAY + 2 * hour).build());
    c.hold_for_market(id.clone(), U64(DAY + 48 * DAY));
    assert_eq!(c.market_hold_of(id), Some(U64(DAY + 48 * DAY)));
}

#[test]
fn the_admins_hold_starts_a_new_stretch() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.hold_for_market(id.clone(), U64(DAY + 40 * DAY));
    testing_env!(ctx(admin(), 1, DAY + 39 * DAY).build());
    c.set_hold(id.clone(), Some(U64(DAY + 41 * DAY)));
    testing_env!(ctx(brain(), 0, DAY + 40 * DAY).build());
    c.hold_for_market(id.clone(), U64(DAY + 60 * DAY));
    assert_eq!(c.market_hold_of(id), Some(U64(DAY + 60 * DAY)), "45 days from the admin's word");
}

/// Round-4 P8: admin calls need 1 yoctoNEAR; the brain's key still calls with nothing.
#[test]
fn admin_calls_need_one_yocto_and_the_brain_needs_none() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    earned_shop(&mut c);
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.set_prompts(vec![("shared".into(), "x".into())]); }), "set_prompts");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.refresh_media(vec![id.clone()]); }), "refresh_media");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.hold_for_market(id.clone(), U64(2 * DAY)); }), "hold_for_market");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.grant_earned(id.clone(), "streak-bandana".into(), "streak:7".into()); }), "grant_earned");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.grant_look(id.clone(), "streak-bandana".into()); }), "grant_look");
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_prompts(vec![("shared".into(), "x".into())]);
    c.refresh_media(vec![id.clone()]);
    c.hold_for_market(id.clone(), U64(2 * DAY));
    c.grant_earned(id.clone(), "streak-bandana".into(), "streak:7".into());
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    c.hold_for_market(id.clone(), U64(3 * DAY));
    c.grant_earned(id.clone(), "circle-pin".into(), "circle:14".into());
    assert_eq!(c.market_hold_of(id.clone()), Some(U64(3 * DAY)));
    assert_eq!(c.looks_of(id).owned.len(), 2);
}

#[test]
#[should_panic(expected = "Requires attached deposit of exactly 1 yoctoNEAR")]
fn a_sponsor_refund_needs_one_yocto() {
    let mut c = setup();
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    testing_env!(ctx(bob(), 0, 30 * DAY).build());
    let _ = c.refund_sponsor("1970-W01".into());
}

#[test]
fn a_sponsor_takes_an_unpaid_sunday_back_with_one_yocto() {
    let mut c = setup();
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    let owed = c.owed().0;
    testing_env!(ctx(bob(), 1, 30 * DAY).build());
    let _ = c.refund_sponsor("1970-W01".into());
    assert_eq!(c.owed().0, owed - NEAR);
}

/// A fresh pet name per mint (names are unique on chain), keeping the readable stem.
fn uniq(stem: &str) -> String {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let mut k = N.fetch_add(1, Ordering::Relaxed);
    let mut s = String::new();
    loop { s.insert(0, (b'a' + (k % 26) as u8) as char); k /= 26; if k == 0 { break; } }
    format!("{} {}", stem, s)
}

#[test]
fn two_pets_never_share_a_name() {
    let mut c = setup();
    testing_env!(ctx(accounts(1), NEAR / 10 + NEAR, DAY).build());
    c.mint("Mochi".into(), None, None);
    assert!(!c.name_free("mo-chi".into()) && !c.name_free(" MOCHI ".into()) && c.name_free("Mochi Two".into()));
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { testing_env!(ctx(accounts(2), NEAR / 10 + NEAR, DAY).build()); c.mint("mochi".into(), None, None); }));
    assert!(r.is_err(), "a second Mochi is refused, whatever the case or dashes");
}

#[test]
fn a_rename_cannot_take_another_pets_name_and_frees_the_old_one() {
    let mut c = setup();
    shop(&mut c);
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    let a_name = c.get_pet(a.clone()).unwrap().name;
    testing_env!(ctx(bob(), 1, DAY + 1).build());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { let _ = c.buy_look(b.clone(), "rename".into(), Some(a_name.to_uppercase()), None); }));
    assert!(r.is_err(), "bob can't rename his pet to alice's pet's name");
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    c.buy_look(a.clone(), "rename".into(), Some("Sir Waffle".into()), None);
    assert!(c.name_free(a_name) && !c.name_free("sir-waffle".into()), "the old name is free again, the new one taken");
}

// ---------------------------------------------------------------- audit, 27 Oct 2026

fn with_data(to: &str, data: &str, value: u128) -> PocketTx {
    let mut tx = usdc_tx(0);
    tx.to = to.into();
    tx.data = data.into();
    tx.value = U128(value);
    tx
}

#[test]
fn the_pocket_never_signs_an_approval() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let usdc = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
    let spender = "0000000000000000000000002222222222222222222222222222222222222222";
    let max = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    let zero = "0000000000000000000000000000000000000000000000000000000000000000";
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data(usdc, &format!("0x095ea7b3{}{}", spender, max), 0))), "approve(max) refused");
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data(usdc, &format!("0x39509351{}{}", spender, max), 0))), "increaseAllowance refused");
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data("0x000000000022d473030f116ddee9f6b43ac78ba3", "0x87517c45", 0))), "Permit2 refused");
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data("0x1111111111111111111111111111111111111111", &usdc_tx(0).data, 0))), "a transfer of another token refused");
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data(usdc, &usdc_tx(0).data, 5))), "a token call carries no ETH");
    // what stays allowed: a USDC transfer, a plain ETH send, and cancelling an allowance
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    let mut eth = with_data("0x2222222222222222222222222222222222222222", "0x", 1_000);
    eth.nonce = 1;
    sign(&mut c, alice(), &id, 0, eth);
    let mut revoke = with_data(usdc, &format!("0x095ea7b3{}{}", spender, zero), 0);
    revoke.nonce = 2;
    sign(&mut c, alice(), &id, 0, revoke);
    assert_eq!(c.pocket_of(id).next_nonce, 3);
}

/// Red-team C #20: ERC-721 approve(address,uint256) shares the selector, and there the zero word is
/// token id 0. approve(spender, 0) is signed only on the chain's USDC.
#[test]
fn the_pocket_cancels_allowances_on_usdc_only() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    let spender = "0000000000000000000000002222222222222222222222222222222222222222";
    let zero = "0000000000000000000000000000000000000000000000000000000000000000";
    let nft = "0x1111111111111111111111111111111111111111";
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data(nft, &format!("0x095ea7b3{}{}", spender, zero), 0))), "approve(spender, 0) on another contract is refused");
    // Base Sepolia's USDC is not USDC on Base mainnet
    assert!(panics(&mut c, |c| sign(c, alice(), &id, 0, with_data(pocket::USDC_BASE_SEPOLIA, &format!("0x095ea7b3{}{}", spender, zero), 0))), "the other chain's USDC is refused");
    assert_eq!(c.pocket_of(id.clone()).next_nonce, 0);
    // on USDC, in any case
    sign(&mut c, alice(), &id, 0, with_data("0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913", &format!("0x095ea7b3{}{}", spender, zero), 0));
    assert_eq!(c.pocket_of(id).next_nonce, 1);
}

#[test]
#[should_panic(expected = "pocket on Base")]
fn a_pet_with_a_used_pocket_is_not_retired_without_its_owner_giving_the_pocket_up() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(alice(), 1, DAY).build());
    let _ = c.retire(id.clone(), None);
}

#[test]
fn a_pet_with_a_used_pocket_retires_when_its_owner_gives_the_pocket_up() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(alice(), 1, DAY).build());
    let _ = c.retire(id.clone(), Some(true));
    assert!(c.nft_token(id).is_none());
}

// ------------------------------------------------- 28 Oct: the brain's word made checkable

#[test]
fn a_charge_carries_the_enclaves_receipt_and_the_tiers_model() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    // the tier's model is the one the enclave signed (a charge with another is refused since 5 Nov)
    c.set_prompts(vec![("model:small".into(), SIG_MODEL.into())]);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think_root(&mut c, &id, &hex64(3), Some(&hex64(4)));
    let logs = near_sdk::test_utils::get_logs();
    let thought = logs.iter().find(|l| l.contains("\"event\":\"thought\"")).expect("a thought event");
    assert!(thought.contains(RECEIPT) && thought.contains("chatcmpl-test"), "the receipt and the chat id are in the event");
    assert!(thought.contains("\"model\":\"Qwen/Qwen3-Test\"") && thought.contains("\"tier\":\"small\""));
    assert!(thought.contains(SIG_REQ), "the prompt root (the request body's hash) is in the event");
    assert!(thought.contains(SIG_ADDR) && thought.contains(SIG_RESP), "and the key that signed, and the reply's hash");
}

#[test]
#[should_panic(expected = "receipt must be the sha256")]
fn a_charge_without_a_receipt_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id, U128(L1), None, Some(SIG_REQ.into()), "not-a-receipt".into(), "chatcmpl-1".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
}

#[test]
#[should_panic(expected = "chat_id must be")]
fn a_charge_names_a_real_chat_id() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id, U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "has spaces".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
}

#[test]
fn the_price_follows_the_thinkers_tier() {
    assert_eq!(thought_price(1), L1);
    assert_eq!(thought_price(4), L1);
    assert_eq!(thought_price(5), 1_800_000_000_000_000_000_000);
    assert_eq!(thought_price(10), 3_000_000_000_000_000_000_000);
    assert_eq!(thought_price(40), 3_000_000_000_000_000_000_000);
    assert_eq!((thought_tier(1), thought_tier(5), thought_tier(12)), ("small", "medium", "large"));
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &id, 2_000);
    let lvl = c.get_pet(id.clone()).unwrap().level;
    assert!(lvl >= 5);
    let before = c.get_pet(id.clone()).unwrap().balance.0;
    let v = think(&mut c, &id);
    assert_eq!(before - v.balance.0, thought_price(lvl));
    assert_eq!(c.thought_price_of(lvl).0, thought_price(lvl));
}

#[test]
fn a_visit_is_priced_by_the_host_and_commits_the_hosts_diary() {
    let mut c = setup();
    let host = mint_for(&mut c, alice(), NEAR);
    let visitor = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    grant(&mut c, &host, 2_000);
    let price = thought_price(c.get_pet(host.clone()).unwrap().level);
    let host_before = c.get_pet(host.clone()).unwrap().balance.0;
    fresh_receipt();
    let v = c.charge_inference(visitor.clone(), U128(price), Some(hex64(9)), Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-v".into(), Some(host.clone()), None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    assert_eq!(v.balance.0, NEAR - price, "the visitor pays the host's tier");
    assert_eq!(v.memory_root, None, "the payer's own diary is untouched");
    let h = c.get_pet(host.clone()).unwrap();
    assert_eq!(h.balance.0, host_before);
    assert_eq!(h.memory_root, Some(hex64(9)), "the host's diary root is committed");
    assert_eq!(h.prompt_root, Some(SIG_REQ.to_string()));
}

#[test]
fn the_nearfs_cid_is_built_from_the_memory_root() {
    // sha256("kibble") and its raw CIDv1, as `ipfs add --cid-version 1 --raw-leaves` names it
    assert_eq!(proof::cid_of_root("6f275596f834c93e96f909ad632034c19a8af6e3eb06c682d7fd2bd8c446f428"), "bafkreidpe5kzn6buze7jn6ijvvrsangbtkfpny7la3difv75fpmmirxufa");
}

#[test]
fn a_snapshot_is_recorded_beside_its_root_with_the_root_before_it() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think_root(&mut c, &id, &hex64(1), None);
    let cid = proof::cid_of_root(&hex64(2));
    fresh_receipt();
    let v = c.charge_inference(id.clone(), U128(L1), Some(hex64(2)), Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-2".into(), None, Some(cid.clone()), Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    assert_eq!(v.memory_cid, Some(cid.clone()));
    let snap = c.memory_snapshot_of(id.clone()).unwrap();
    assert_eq!((snap.root.as_str(), snap.cid.as_str(), snap.prev_root.clone(), snap.version), (hex64(2).as_str(), cid.as_str(), Some(hex64(1)), 2));
    let thought = near_sdk::test_utils::get_logs().into_iter().rev().find(|l| l.contains("\"event\":\"thought\"")).unwrap();
    assert!(thought.contains(&format!("\"prev_root\":\"{}\"", hex64(1))) && thought.contains(&cid), "the hash chain is in the event");
    // a later root with no snapshot: the old snapshot no longer describes the pet
    think_root(&mut c, &id, &hex64(3), None);
    assert!(c.memory_snapshot_of(id.clone()).is_none());
    assert_eq!(c.get_pet(id).unwrap().memory_cid, None);
}

#[test]
#[should_panic(expected = "memory_cid must be the raw CIDv1 of memory_root")]
fn a_snapshot_cid_must_name_the_root() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id, U128(L1), Some(hex64(2)), Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-2".into(), None, Some(proof::cid_of_root(&hex64(3))), Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
}

#[test]
fn the_brain_has_no_way_into_a_bowl_but_thoughts() {
    // the only brain-callable method that takes from a bowl is charge_inference: buy_look_for,
    // equip_look_for and dress_for are gone, and the owner's own methods check the signer
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    shop(&mut c);
    for attempt in 0..3 {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut c2 = std::mem::replace(&mut c, setup());
            testing_env!(ctx(brain(), 1, DAY + 10).build());
            match attempt {
                0 => { c2.buy_look(id.clone(), "crown".into(), None, None); }
                1 => { c2.set_outfit(id.clone(), vec!["beanie".into()]); }
                _ => { c2.equip_look(id.clone(), "head".into(), None); }
            }
            c2
        }));
        assert!(r.is_err(), "attempt {} must be refused", attempt);
    }
}

fn champion_check(market: serde_json::Value, week: &str, pet: &str) -> Result<(), String> {
    proof::check_champion(&market, week, pet)
}

#[test]
fn a_prize_follows_only_the_final_result_on_odds() {
    assert!(champion_check(odds_market("W44", &["3", "5"], Some(1), "resolved", W44_NS), "2026-W44", "5").is_ok());
    assert!(champion_check(odds_market("2026-W44", &["3", "5"], Some(1), "resolved", W44_NS), "2026-W44", "5").is_ok());
    assert_eq!(champion_check(odds_market("W44", &["3", "5"], Some(0), "resolved", W44_NS), "2026-W44", "5").unwrap_err(), "Kibble Odds says pet 3 won that week, not pet 5");
    assert!(champion_check(odds_market("W44", &["3", "5"], None, "open", W44_NS), "2026-W44", "5").unwrap_err().contains("not final"));
    assert!(champion_check(odds_market("W44", &["3", "5"], None, "void", W44_NS), "2026-W44", "5").is_err());
    assert!(champion_check(odds_market("W43", &["3", "5"], Some(1), "resolved", W44_NS), "2026-W44", "5").unwrap_err().contains("another week"));
    assert!(champion_check(odds_market("W44", &["3", "5"], Some(1), "resolved", W44_NS + 400 * DAY), "2026-W44", "5").unwrap_err().contains("another week"), "a W44 of another year");
    let duel = serde_json::json!({"kind":{"kind":"duel","duel_id":4},"outcomes":["3","5"],"status":"resolved","winner":1,"close_at":"0"});
    assert!(champion_check(duel, "2026-W44", "5").unwrap_err().contains("not a Sunday"));
    assert!(champion_check(serde_json::Value::Null, "2026-W44", "5").is_err());
}

#[test]
#[should_panic(expected = "Kibble Odds says pet")]
fn a_prize_for_the_wrong_pet_is_refused_in_the_callback() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, W44_NS).build());
    let _ = c.award(b.clone(), U128(NEAR / 20), "tournament:2026-W44".into(), U64(9));
    testing_env!(ctx(env::current_account_id(), 0, W44_NS).build());
    c.on_award_checked(b, U128(NEAR / 20), "2026-W44".into(), U64(9), Ok(odds_market("W44", &[a.as_str(), "99"], Some(0), "resolved", W44_NS)));
}

#[test]
#[should_panic(expected = "That market's prize has been paid")]
fn a_market_pays_its_prize_once() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    for _ in 0..4 { mint_for(&mut c, bob(), NEAR / 5); }
    testing_env!(ctx(brain(), 0, DAY).build());
    award_won(&mut c, &id, NEAR / 20, "W1", 3);
    assert_eq!(c.award_of_market(U64(3)), Some(id.clone()));
    let _ = c.award(id, U128(NEAR / 20), "tournament:W1".into(), U64(3));
}

#[test]
#[should_panic(expected = "A prize names its tournament")]
fn a_prize_must_name_its_tournament() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    let _ = c.award(id, U128(NEAR / 20), "race".into(), U64(1));
}

#[test]
#[should_panic(expected = "Kibble Odds says pet")]
fn a_sponsorship_goes_only_to_the_odds_champion() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(bob(), NEAR, DAY).build());
    c.sponsor_sunday("1970-W01".into(), "NEAR Lagos".into(), U64(3 * DAY + 10 * 3_600_000_000_000));
    testing_env!(ctx(admin(), 1, 4 * DAY).build());
    let _ = c.pay_sponsor("1970-W01".into(), b.clone(), U64(7));
    testing_env!(ctx(env::current_account_id(), 0, 4 * DAY).build());
    c.on_sponsor_checked("1970-W01".into(), b, Ok(odds_market("W01", &[a.as_str()], Some(0), "resolved", 3 * DAY)));
}

#[test]
fn the_odds_contract_is_beside_this_one() {
    let mut b = VMContextBuilder::new();
    b.current_account_id("pets.kibble.near".parse().unwrap());
    testing_env!(b.build());
    assert_eq!(proof::odds_account().as_str(), "odds.kibble.near");
}

#[test]
fn a_config_change_waits_a_day_in_the_open() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let new_brain = bob();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_config(Config { brain: new_brain.clone(), feed_fee_bps: 500, base_uri: "https://new.example/pets".into(), ..config() });
    assert_eq!(c.get_config().brain, brain(), "nothing changes yet");
    let (pending, at) = c.config_pending().unwrap();
    assert_eq!((pending.brain.clone(), at.0), (new_brain.clone(), 2 * DAY));
    // the old brain still thinks meanwhile
    testing_env!(ctx(brain(), 0, DAY + 10).build());
    think(&mut c, &id);
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut c2 = std::mem::replace(&mut c, setup());
        testing_env!(ctx(alice(), 0, 2 * DAY - 1).build());
        c2.apply_config();
        c2
    }));
    assert!(early.is_err(), "not before the day is up");
}

#[test]
fn anyone_applies_a_config_change_after_its_day() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_config(Config { brain: bob(), base_uri: "https://new.example/pets".into(), ..config() });
    testing_env!(ctx(alice(), 0, 2 * DAY).build());
    let applied = c.apply_config();
    assert_eq!(applied.brain, bob());
    assert_eq!(c.get_config().brain, bob());
    assert_eq!(c.nft_metadata().base_uri.as_deref(), Some("https://new.example/pets"));
    assert!(c.config_pending().is_none());
}

#[test]
fn naming_the_config_in_force_cancels_a_waiting_change() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_config(Config { brain: bob(), ..config() });
    c.set_config(config());
    assert!(c.config_pending().is_none());
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn only_the_admin_proposes_a_config() {
    let mut c = setup();
    testing_env!(ctx(brain(), 1, DAY).build());
    c.set_config(Config { brain: bob(), ..config() });
}

// ------------------------------------------- savings in pages (30 Oct: no more 60-jar cap)

/// The staking pool as this contract sees it: staked, unstaked, and what a withdraw brought back
/// that is not yet in a bowl, the treasury or a wallet.
#[derive(Default, Debug)]
struct Pool {
    staked: u128,
    unstaked: u128,
    cash: u128,
    /// paid to wallets so far
    wallets: u128,
    /// cycles paid
    paid: u32,
}

const FROZEN: &str = "being counted";

/// The call is refused because the jars are being counted (and changed nothing before it was).
fn refused<F: FnOnce(&mut Contract)>(c: &mut Contract, f: F) -> bool {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(c))) {
        Err(e) => e.downcast_ref::<String>().map(|s| s.contains(FROZEN)).unwrap_or(false),
        Ok(_) => false,
    }
}

fn jar_owner(n: usize) -> AccountId {
    format!("saver{}.near", n).parse().unwrap()
}

/// Bowls, locks, pantries and the treasury: the ledgers a payout lands in.
fn ledgers(c: &Contract) -> u128 {
    loop_owed(c) + c.pantry_total + c.treasury
}

/// One `savings_tick` with the pool answering its promise at once, the way the chain would. The
/// pool reports `less` yocto below what it really holds (its share rounding). Checks every page of
/// a payout against its plan: what left the withdrawn NEAR is exactly what the plan's entries in
/// that page say, to bowls and the treasury or to wallets. Returns what the contract said.
fn tick_with(c: &mut Contract, pool: &mut Pool, limit: Option<u32>, less: u128, ts: u64, epoch: u64) -> String {
    let mut b = ctx(alice(), 0, ts);
    b.account_balance(NearToken::from_near(1_000_000)).epoch_height(epoch);
    testing_env!(b.build());
    let run = c.savings_run();
    // a page of payout: what it should move, read from the plan before it runs
    let mut expect = None;
    if let Some(r) = run.as_ref().filter(|r| r.stage == Stage::Paying) {
        let n = limit.unwrap_or(savings::PAY_PAGE).clamp(1, savings::PAY_PAGE) as u64;
        let page = c.savings_plan(r.cursor, n);
        let total: u128 = page.iter().map(|e| e.gain.0 + e.paid.0).sum();
        let wallet: u128 = page.iter().map(|e| e.cash.0).sum();
        expect = Some((total, wallet, ledgers(c)));
    }
    let before_cycle = c.savings_book().cycle;
    let out = c.savings_tick(limit);
    match out {
        PromiseOrValue::Value(v) => {
            if let Some((total, wallet, before)) = expect.filter(|_| v.starts_with("paid")) {
                assert_eq!(ledgers(c), before + total - wallet, "a page moved exactly its plan into bowls and the treasury");
                assert!(pool.cash >= total, "never pays out more than the pool gave back");
                pool.cash -= total;
                pool.wallets += wallet;
                if v == "paid" {
                    pool.paid += 1;
                    assert_eq!(pool.cash, 0, "a paid cycle leaves nothing withdrawn and unpaid");
                } else {
                    assert_eq!(c.savings_run().unwrap().to_pay.0, pool.cash, "the contract owes what it holds of the cycle");
                }
            }
            v
        }
        PromiseOrValue::Promise(_) => {
            let cycle = c.savings_book().cycle;
            match (run.map(|r| r.stage), before_cycle) {
                // the count reads the pool
                (None, None) => {
                    let said = c.on_savings_counted(Ok(U128(pool.staked.saturating_sub(less))));
                    assert_eq!(said, "counting");
                    "count".into()
                }
                // the plan is done (or an unstake is retried): unstake
                (Some(Stage::Weighing), _) | (Some(Stage::Planning), _) | (_, Some(Cycle { unstaked: false, .. })) => {
                    let amount = cycle.expect("a cycle to unstake").amount.0;
                    assert!(amount <= pool.staked, "never unstakes more than the pool holds: {} > {}", amount, pool.staked);
                    pool.staked -= amount;
                    pool.unstaked += amount;
                    assert!(c.on_savings_unstaked(Ok(())));
                    "unstake".into()
                }
                // released: withdraw
                _ => {
                    let amount = cycle.expect("a cycle to withdraw").amount.0;
                    assert!(amount <= pool.unstaked, "never withdraws more than the pool released");
                    pool.unstaked -= amount;
                    pool.cash += amount;
                    let legacy = c.savings_run().is_none();
                    assert!(c.on_savings_withdrawn(Ok(())));
                    if legacy {
                        // a cycle planned before pages is paid in its callback
                        pool.cash = 0;
                        pool.paid += 1;
                    } else {
                        assert_eq!(c.savings_run().unwrap().to_pay.0, amount);
                    }
                    "withdraw".into()
                }
            }
        }
    }
}

/// The savings book is covered: the pool and the withdrawn NEAR hold at least every jar's principal,
/// everything asked back, and what the running cycle still has to pay.
fn assert_covered(c: &Contract, pool: &Pool, step: usize) {
    let b = c.savings_book();
    let owed_cycle = match (b.cycle.as_ref(), c.savings_run()) {
        (None, _) => 0,
        (Some(_), Some(r)) if r.stage == Stage::Paying => r.to_pay.0,
        (Some(cy), _) => cy.amount.0,
    };
    assert!(
        pool.staked + pool.unstaked + pool.cash >= b.principal_total.0 + b.queued.0 + owed_cycle,
        "step {}: savings owe more than the pool and the account hold ({} + {} + {} < {} + {} + {})",
        step, pool.staked, pool.unstaked, pool.cash, b.principal_total.0, b.queued.0, owed_cycle
    );
    let jars: u128 = c.savings.iter().map(|(_, j)| j.principal).sum();
    assert_eq!(jars, b.principal_total.0, "step {}: the book's principal is the jars' principal", step);
    if let Some(r) = c.savings_run().filter(|r| r.stage == Stage::Paying) {
        assert_eq!(r.to_pay.0, pool.cash, "step {}: the contract owes exactly what it holds of the cycle", step);
        assert_eq!(c.owed().0, c.pets_owed() + c.pantry_total + c.treasury + looks::sponsor_pot() + pool.cash, "step {}: owed counts the cycle in hand", step);
    }
}

/// Run the whole cycle from where it is to paid, `limit` jars a page. Returns the ticks it took.
fn run_cycle(c: &mut Contract, pool: &mut Pool, limit: Option<u32>, ts: u64, epoch: &mut u64) -> u32 {
    let paid = pool.paid;
    let mut ticks = 0;
    while pool.paid == paid {
        let v = tick_with(c, pool, limit, 0, ts, *epoch);
        ticks += 1;
        if v == "waiting for the pool" {
            *epoch += savings::UNLOCK_EPOCHS;
        }
        if v == "nothing to unstake yet" || v == "empty" {
            break;
        }
        assert!(ticks < 10_000, "the cycle never finished");
    }
    ticks
}

/// `n` pets, each with a jar of 1 to 7 NEAR (and a few yocto, so every share rounds), every jar
/// matured by a first count. Owners are `jar_owner(i)`.
fn many_jars(n: usize, pool: &mut Pool) -> (Contract, Vec<TokenId>) {
    let mut c = setup();
    let mut ids = vec![];
    for i in 0..n {
        let amount = (1 + (i % 7) as u128) * NEAR + i as u128 * 1_000_003;
        let id = mint_for(&mut c, jar_owner(i), amount + NEAR);
        save_ok(&mut c, jar_owner(i), &id, amount);
        pool.staked += amount;
        ids.push(id);
    }
    // the first count matures every jar; nothing to pay yet
    let mut epoch = 10;
    run_cycle(&mut c, pool, None, DAY, &mut epoch);
    assert!(c.savings_book().cycle.is_none());
    assert!(c.savings.iter().all(|(_, j)| j.fresh == 0));
    (c, ids)
}

/// Several hundred jars are weighed, planned and paid over many pages, each with its exact share.
#[test]
fn four_hundred_jars_are_paid_over_pages_with_exact_amounts() {
    let mut pool = Pool::default();
    let (mut c, ids) = many_jars(400, &mut pool);
    // some ask savings back: every 5th a NEAR to the bowl, every 11th all of it to the wallet
    for (i, id) in ids.iter().enumerate() {
        if i % 11 == 0 {
            testing_env!(ctx(jar_owner(i), 1, DAY).build());
            let p = c.savings_of(id.clone()).principal;
            c.unsave(id.clone(), p, Some(true));
        } else if i % 5 == 0 {
            // a NEAR back to the bowl, or all of a 1 NEAR jar
            testing_env!(ctx(jar_owner(i), 1, DAY).build());
            let p = c.savings_of(id.clone()).principal.0;
            c.unsave(id.clone(), U128(if i % 7 == 0 { p } else { NEAR }), None);
        }
    }
    let gain = 3 * NEAR + 777;
    pool.staked += gain;
    // what each jar should get, worked out here the plain way
    let jars: Vec<(TokenId, Savings)> = ids.iter().map(|id| (id.clone(), c.savings.get(id).cloned().unwrap())).collect();
    let pending: LookupMap<TokenId, u128> = LookupMap::new(StorageKey::UnsavedMatured);
    let weights: Vec<(TokenId, u128)> = jars.iter().map(|(id, j)| (id.clone(), j.principal - j.fresh + pending.get(id).copied().unwrap_or(0))).collect();
    let weight: u128 = weights.iter().map(|(_, w)| *w).sum();
    let shares = savings::split(gain, &weights);
    let share = |id: &TokenId| shares.iter().find(|(i, _)| i == id).map(|(_, a)| *a).unwrap_or(0);
    let bowls: Vec<u128> = ids.iter().map(|id| c.get_pet(id.clone()).unwrap().balance.0).collect();
    let treasury = c.treasury;

    let mut epoch = 20;
    let ts = 2 * DAY;
    // count: the pool's balance, then weighing and planning a page per tick
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "count");
    let mut ticks = 0;
    loop {
        let v = tick_with(&mut c, &mut pool, None, 0, ts, epoch);
        ticks += 1;
        if v == "unstake" {
            break;
        }
        assert!(v.contains("of 400 jars"), "{}", v);
    }
    // pages of WEIGH_PAGE to weigh, then of PLAN_PAGE to plan (the last one unstakes)
    assert_eq!(ticks, 400u32.div_ceil(savings::WEIGH_PAGE) + 400u32.div_ceil(savings::PLAN_PAGE));
    let run = c.savings_run().unwrap();
    assert_eq!(run.stage, Stage::Waiting);
    assert_eq!(run.weight.0, weight);
    assert_eq!(run.planned, 400, "every jar earns, so every jar is in the plan");
    let cy = planned_cycle(&c);
    assert!(cy.payouts.iter().all(|(id, y, _, _)| y.0 == share(id)), "every share is the plain split");
    let paid_yield: u128 = shares.iter().map(|(_, a)| *a).sum();
    let asked: u128 = jars.iter().map(|(_, j)| j.withdrawing).sum();
    assert_eq!(cy.amount.0, paid_yield + asked, "the cycle unstakes the yield and everything asked back");
    assert_eq!(c.savings_book().last_matured.0, weight);
    assert_eq!(c.savings_book().queued.0, 0);
    // the pool releases it four epochs later
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "waiting for the pool");
    epoch += savings::UNLOCK_EPOCHS;
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "withdraw");
    let mut pages = 0;
    loop {
        let v = tick_with(&mut c, &mut pool, None, 0, ts, epoch);
        pages += 1;
        if v == "paid" {
            break;
        }
    }
    assert_eq!(pages, 400u32.div_ceil(savings::PAY_PAGE));
    assert!(c.savings_book().cycle.is_none() && c.savings_run().is_none());
    assert_eq!(c.savings_plan(0, 200).len(), 0, "the plan is gone once paid");
    // every pet, exactly
    let mut fees = 0;
    for (i, id) in ids.iter().enumerate() {
        let (_, j) = &jars[i];
        let y = share(id);
        let fee = y * SAVINGS_FEE_BPS / 10_000;
        fees += fee;
        let to_bowl = if i % 11 == 0 { 0 } else { j.withdrawing };
        assert_eq!(c.get_pet(id.clone()).unwrap().balance.0, bowls[i] + y - fee + to_bowl, "pet {}", i);
        let after = c.savings_of(id.clone());
        assert_eq!((after.withdrawing.0, after.cash_out.0), (0, 0), "pet {}", i);
        assert_eq!(after.earned.0, y - fee, "pet {}", i);
        if i % 11 == 0 {
            assert!(!c.savings.contains_key(id), "an emptied jar leaves the books");
        }
    }
    assert_eq!(c.treasury, treasury + fees);
    let wallets: u128 = ids.iter().enumerate().filter(|(i, _)| i % 11 == 0).map(|(i, _)| jars[i].1.withdrawing).sum();
    assert_eq!(pool.wallets, wallets, "the wallets' part went to wallets");
    assert_eq!(pool.cash, 0);
    assert_covered(&c, &pool, 0);
}

/// Without a cap anyone can open a jar: a thousand of them is just more pages.
#[test]
fn there_is_no_jar_limit() {
    let mut pool = Pool::default();
    let (mut c, _) = many_jars(1_000, &mut pool);
    assert_eq!(c.savings.len(), 1_000);
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, NEAR);
    assert_eq!(c.savings.len(), 1_001);
    pool.staked += NEAR + NEAR / 10;
    let mut epoch = 30;
    let ticks = run_cycle(&mut c, &mut pool, None, 3 * DAY, &mut epoch);
    // count, weigh 1001 jars, plan them (the last page unstakes), wait, withdraw, then pay the
    // 1000 matured ones (the newest jar is fresh: it earns from the next count)
    assert_eq!(ticks, 1 + 1001u32.div_ceil(savings::WEIGH_PAGE) + 1001u32.div_ceil(savings::PLAN_PAGE) + 1 + 1 + 1000u32.div_ceil(savings::PAY_PAGE));
    assert_covered(&c, &pool, 0);
}

/// While jars are weighed and planned they keep still; from the plan on they change freely, and a
/// change never moves what the cycle pays any jar, nor pays a jar twice or skips one.
#[test]
fn jar_changes_mid_cycle_are_refused_while_counting_and_wait_for_the_next_cycle_after() {
    let mut pool = Pool::default();
    let (mut c, ids) = many_jars(120, &mut pool);
    let newcomer = mint_for(&mut c, alice(), 5 * NEAR);
    let bare = mint_for(&mut c, bob(), NEAR);
    pool.staked += NEAR / 2;
    let mut epoch = 40;
    let ts = 3 * DAY;
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "count");
    // weighing: every change to a jar waits
    assert!(tick_with(&mut c, &mut pool, Some(30), 0, ts, epoch).starts_with("weighed 30"));
    let frozen = |c: &mut Contract, who: AccountId, f: &dyn Fn(&mut Contract)| -> bool {
        refused(c, |c| {
            testing_env!(ctx(who.clone(), 1, 3 * DAY).build());
            f(c)
        })
    };
    // jar 6 holds 7 NEAR, jar 1 holds 2
    let (a, b0) = (ids[6].clone(), ids[1].clone());
    assert!(frozen(&mut c, jar_owner(6), &|c| { c.unsave(a.clone(), U128(NEAR), None); }), "unsave waits");
    assert!(frozen(&mut c, jar_owner(1), &|c| { c.unsave(b0.clone(), U128(NEAR), Some(true)); }), "a cash-out waits");
    assert!(frozen(&mut c, alice(), &|c| { let _ = c.save(newcomer.clone(), U128(2 * NEAR)); }), "a new jar waits");
    assert!(frozen(&mut c, jar_owner(6), &|c| { let _ = c.save(a.clone(), U128(NEAR / 2)); }), "a top-up waits");
    let x = ids[2].clone();
    assert!(frozen(&mut c, jar_owner(2), &|c| { let _ = c.retire(x.clone(), None); }), "a pet with a jar waits to retire");
    // a pet without a jar retires as ever
    testing_env!(ctx(bob(), 1, 3 * DAY).build());
    let _ = c.retire(bare.clone(), None);
    assert!(c.get_pet(bare.clone()).is_none());
    // planning: still frozen, a page at a time
    while c.savings_run().unwrap().stage == Stage::Weighing {
        tick_with(&mut c, &mut pool, Some(37), 0, ts, epoch);
    }
    tick_with(&mut c, &mut pool, Some(7), 0, ts, epoch);
    assert_eq!(c.savings_run().unwrap().stage, Stage::Planning);
    assert!(frozen(&mut c, jar_owner(6), &|c| { c.unsave(a.clone(), U128(NEAR), None); }));
    let mut v = String::new();
    while v != "unstake" {
        v = tick_with(&mut c, &mut pool, Some(9), 0, ts, epoch);
    }
    let plan = planned_cycle(&c);
    let part = |id: &TokenId| plan.payouts.iter().find(|p| &p.0 == id).map(|p| (p.1 .0, p.2 .0)).unwrap();
    // waiting for the pool: jars change freely now
    let bowl_a = c.get_pet(a.clone()).unwrap().balance.0;
    testing_env!(ctx(jar_owner(6), 1, 3 * DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    save_ok(&mut c, alice(), &newcomer, 2 * NEAR);
    pool.staked += 2 * NEAR;
    testing_env!(ctx(jar_owner(3), 1, 3 * DAY).build());
    c.nft_transfer(bob(), ids[3].clone(), None, None);
    epoch += savings::UNLOCK_EPOCHS;
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "withdraw");
    // one page paid, then more changes: to a paid jar and to one still waiting for its page
    assert!(tick_with(&mut c, &mut pool, Some(10), 0, ts, epoch).starts_with("paid 10 of"));
    let late = ids[100].clone();
    let bowl_late = c.get_pet(late.clone()).unwrap().balance.0;
    testing_env!(ctx(jar_owner(100), 1, 3 * DAY).build());
    c.unsave(late.clone(), U128(NEAR), Some(true));
    testing_env!(ctx(jar_owner(6), 1, 3 * DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    let mut v = String::new();
    while v != "paid" {
        v = tick_with(&mut c, &mut pool, Some(13), 0, ts, epoch);
    }
    // each got its plan, once: the yield (less the fee) into the bowl; asks made after the plan wait
    let (ya, _) = part(&a);
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl_a + ya - ya * SAVINGS_FEE_BPS / 10_000);
    assert_eq!(c.savings_of(a.clone()).withdrawing.0, 2 * NEAR, "both later asks ride the next cycle");
    let (yl, _) = part(&late);
    assert_eq!(c.get_pet(late.clone()).unwrap().balance.0, bowl_late + yl - yl * SAVINGS_FEE_BPS / 10_000);
    let jl = c.savings_of(late.clone());
    assert_eq!((jl.withdrawing.0, jl.cash_out.0), (NEAR, NEAR), "the cash-out asked mid-payout is still owed");
    assert!(plan.payouts.iter().all(|p| p.0 != newcomer), "a jar opened after the plan is not in this cycle");
    assert_eq!(c.savings_of(newcomer.clone()).fresh.0, 2 * NEAR);
    assert_covered(&c, &pool, 0);
    // the next cycle pays the later asks, once
    pool.staked += NEAR / 3;
    let wallets = pool.wallets;
    run_cycle(&mut c, &mut pool, Some(17), 4 * DAY, &mut epoch);
    assert_eq!(c.savings_of(a.clone()).withdrawing.0, 0);
    let jl = c.savings_of(late.clone());
    assert_eq!((jl.withdrawing.0, jl.cash_out.0, jl.cash_to), (0, 0, None));
    assert_eq!(pool.wallets, wallets + NEAR, "the cash-out reached the wallet");
    assert_covered(&c, &pool, 1);
}

/// A page that fails (it reverts on chain) is just tried again, smaller if need be; a withdraw that
/// fails is retried; a payout callback that never came is finished by the admin, and paid once.
#[test]
fn a_failed_page_or_a_lost_callback_recovers_and_pays_once() {
    let mut pool = Pool::default();
    let (mut c, ids) = many_jars(90, &mut pool);
    for (i, id) in ids.iter().enumerate().filter(|(i, _)| i % 3 == 0 && i % 7 != 0) {
        testing_env!(ctx(jar_owner(i), 1, DAY).build());
        c.unsave(id.clone(), U128(NEAR / 2), None);
    }
    pool.staked += NEAR;
    let mut epoch = 50;
    let ts = 5 * DAY;
    // the pool does not answer the count: nothing starts, nothing is stuck
    testing_env!(ctx(alice(), 0, ts).epoch_height(epoch).build());
    assert!(matches!(c.savings_tick(None), PromiseOrValue::Promise(_)));
    assert_eq!(c.on_savings_counted(Err(PromiseError::Failed)), "the pool did not answer");
    assert!(c.savings_run().is_none() && !c.savings_book().busy);
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "count");
    // a page that runs out of gas reverts: the state is as before it, and a smaller page goes on.
    // Pages of any size from 1 up give the same plan.
    assert!(tick_with(&mut c, &mut pool, Some(0), 0, ts, epoch).starts_with("weighed 1 of"), "a page is at least one jar");
    assert!(tick_with(&mut c, &mut pool, Some(u32::MAX), 0, ts, epoch).starts_with("weighed all"), "and at most a page");
    let mut v = String::new();
    let mut n = 1;
    while v != "unstake" {
        v = tick_with(&mut c, &mut pool, Some(n), 0, ts, epoch);
        n = n % 11 + 1;
    }
    // the unstake fails: the tick tries it again
    let amount = c.savings_book().cycle.unwrap().amount.0;
    pool.staked += amount;
    pool.unstaked -= amount;
    c.savings_book.cycle.as_mut().unwrap().unstaked = false;
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "unstake");
    epoch += savings::UNLOCK_EPOCHS;
    // the withdraw fails: the cycle waits and the tick withdraws again
    testing_env!(ctx(alice(), 0, ts).epoch_height(epoch).build());
    assert!(matches!(c.savings_tick(None), PromiseOrValue::Promise(_)));
    assert!(!c.on_savings_withdrawn(Err(PromiseError::Failed)));
    assert_eq!(c.savings_run().unwrap().stage, Stage::Waiting);
    // now the withdraw goes through but its callback never comes back: busy stays set
    testing_env!(ctx(alice(), 0, ts).epoch_height(epoch).build());
    assert!(matches!(c.savings_tick(None), PromiseOrValue::Promise(_)));
    pool.unstaked -= amount;
    pool.cash += amount;
    assert!(c.savings_book().busy);
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, ts, epoch), "busy");
    // an hour on, the admin finishes it: the pool no longer holds it, so the plan starts paying
    let late = ts + savings::STUCK_NANOS;
    let mut b = ctx(admin(), 1, late);
    b.epoch_height(epoch).account_balance(NearToken::from_near(1_000_000));
    testing_env!(b.build());
    let _ = c.savings_finish_cycle();
    assert_eq!(c.on_savings_checked(U128(amount), Ok(U128(pool.unstaked))), "finished");
    assert_eq!(c.savings_run().unwrap().stage, Stage::Paying);
    assert_eq!(c.savings_run().unwrap().to_pay.0, amount);
    // the admin can't start it paying a second time, and the tick never withdraws it again
    assert!(panics(&mut c, |c| { let mut b = ctx(admin(), 1, late); b.epoch_height(epoch); testing_env!(b.build()); let _ = c.savings_finish_cycle(); }));
    let bowls = ledgers(&c);
    let mut v = String::new();
    while v != "paid" {
        v = tick_with(&mut c, &mut pool, Some(25), 0, late, epoch);
        assert!(v.starts_with("paid"), "{}", v);
    }
    assert_eq!(ledgers(&c), bowls + amount, "the cycle reached the bowls and the treasury once");
    assert!(ids.iter().all(|id| c.savings_of(id.clone()).withdrawing.0 == 0));
    assert_covered(&c, &pool, 0);
}

/// A cycle planned before pages (its payouts listed in the cycle, at most 60 jars) still finishes
/// under this code, paid in its callback as before; a count that was in flight at the upgrade
/// carries on in pages.
#[test]
fn a_cycle_planned_before_pages_finishes_under_the_new_code() {
    let mut pool = Pool::default();
    let (mut c, ids) = many_jars(60, &mut pool);
    testing_env!(ctx(jar_owner(4), 1, DAY).build());
    c.unsave(ids[4].clone(), U128(NEAR), Some(true));
    // what the old code left in state: a cycle with its payouts, already unstaked
    let gain = NEAR / 10;
    let paid_yield: u128 = {
        let w: Vec<(TokenId, u128)> = ids.iter().map(|id| (id.clone(), c.savings.get(id).unwrap().principal + if id == &ids[4] { NEAR } else { 0 })).collect();
        let shares = savings::split(gain, &w);
        c.savings_book.cycle = Some(Cycle {
            amount: U128(shares.iter().map(|(_, a)| *a).sum::<u128>() + NEAR),
            ready_epoch: 14,
            payouts: shares.iter().map(|(id, a)| (id.clone(), U128(*a), U128(if id == &ids[4] { NEAR } else { 0 }), U128(if id == &ids[4] { NEAR } else { 0 }))).collect(),
            cash: vec![(ids[4].clone(), jar_owner(4), U128(NEAR))],
            unstaked: true,
        });
        shares.iter().map(|(_, a)| *a).sum()
    };
    let amount = paid_yield + NEAR;
    pool.staked = pool.staked + gain - amount;
    pool.unstaked += amount;
    c.savings_book.queued = 0;
    let mut pending = unsaved_matured();
    pending.remove(&ids[4]);
    pending.flush();
    let bowl = c.get_pet(ids[0].clone()).unwrap().balance.0;
    let mut epoch = 20;
    // the jars are not frozen by an old cycle
    testing_env!(ctx(jar_owner(1), 1, DAY).build());
    c.unsave(ids[1].clone(), U128(NEAR), None);
    assert_eq!(tick_with(&mut c, &mut pool, None, 0, 2 * DAY, epoch), "withdraw");
    assert!(c.savings_book().cycle.is_none());
    assert!(c.savings_book.earned_total > 0);
    assert!(c.get_pet(ids[0].clone()).unwrap().balance.0 > bowl);
    let j4 = c.savings_of(ids[4].clone());
    assert_eq!((j4.withdrawing.0, j4.cash_out.0), (0, 0));
    // the next cycle is paged, and pays the ask made under the old cycle
    pool.staked += NEAR / 10;
    run_cycle(&mut c, &mut pool, None, 3 * DAY, &mut epoch);
    assert_eq!(c.savings_of(ids[1].clone()).withdrawing.0, 0);
    assert_covered(&c, &pool, 0);
    // a count in flight at the upgrade: its callback starts weighing
    pool.staked += NEAR / 10;
    c.savings_book.busy_since = Some(3 * DAY);
    assert_eq!(c.on_savings_counted(Ok(U128(pool.staked))), "counting");
    assert_eq!(c.savings_run().unwrap().stage, Stage::Weighing);
    epoch += 1;
    run_cycle(&mut c, &mut pool, None, 3 * DAY, &mut epoch);
    assert_covered(&c, &pool, 1);
}

/// Random savings with many jars: saves, asks back to bowls and wallets, sales, retirements, pool
/// rewards and rounding, and the cycle's ticks in pages of random sizes, all interleaved. After
/// every step the savings are covered, and during a payout the contract owes exactly what it holds.
fn random_savings_run(seed: u64, pets: usize, steps: usize) {
    let mut rng = Rng(seed);
    let mut pool = Pool::default();
    let mut c = setup();
    let mut ids: Vec<(TokenId, usize)> = vec![];
    for i in 0..pets {
        ids.push((mint_for(&mut c, jar_owner(i), 2 * NEAR + rng.below(8_000) as u128 * NEAR / 1000), i));
    }
    let mut ts = DAY;
    let mut epoch = 10u64;
    let mut ran = [0u32; 7];
    let world = ledgers(&c);
    let mut rewards = 0u128;
    let mut refunds = 0u128;
    let mut blocked = 0u32;
    for step in 0..steps {
        ts += 600_000_000_000; // ten minutes a step
        if step % 30 == 0 {
            epoch += 1;
        }
        let (id, o) = ids[rng.below(ids.len() as u64) as usize].clone();
        let owner = c.tokens.owner_by_id.get(&id).unwrap();
        let frozen = c.savings_run().map(|r| r.jars_frozen).unwrap_or(false);
        let busy = c.savings_book.busy_since.is_some();
        match rng.below(9) {
            0 | 1 => {
                let Some(pet) = c.pets.get(&id).cloned() else { continue };
                let jar = c.savings.get(&id).cloned().unwrap_or_default();
                let amount = if jar.principal > 0 { NEAR / 10 + rng.below(2_000) as u128 * NEAR / 1000 } else { NEAR + rng.below(2_000) as u128 * NEAR / 1000 };
                if !busy && pet.balance > amount + MIN_FEED {
                    if frozen {
                        assert!(refused(&mut c, |c| { at(owner.clone(), 1, ts); let _ = c.save(id.clone(), U128(amount)); }));
                        blocked += 1;
                    } else {
                        at(owner.clone(), 1, ts);
                        let _ = c.save(id.clone(), U128(amount));
                        let ok = rng.below(5) != 0;
                        c.finish_save(&id, amount, ok);
                        if ok {
                            pool.staked += amount;
                        }
                        ran[0] += 1;
                    }
                }
            }
            2 | 3 => {
                let jar = c.savings.get(&id).cloned().unwrap_or_default();
                if jar.principal > 0 {
                    let amount = if rng.below(2) == 0 || jar.principal < 2 * NEAR { jar.principal } else { jar.principal - NEAR };
                    let wallet = rng.below(3) == 0 && jar.cash_to.as_ref().map(|t| t == &owner).unwrap_or(true);
                    if frozen {
                        assert!(refused(&mut c, |c| { at(owner.clone(), 1, ts); c.unsave(id.clone(), U128(amount), Some(wallet)); }));
                        blocked += 1;
                    } else {
                        at(owner.clone(), 1, ts);
                        c.unsave(id.clone(), U128(amount), Some(wallet));
                        ran[1] += 1;
                    }
                }
            }
            4 => {
                // a sale: savings go with the pet
                let to = if rng.below(2) == 0 { jar_owner(o + 1_000) } else { jar_owner(o) };
                if to != owner {
                    at(owner.clone(), 1, ts);
                    c.nft_transfer(to, id.clone(), None, None);
                    ran[2] += 1;
                }
            }
            5 => {
                // the pool earns
                let r = rng.below(50) as u128 * NEAR / 10_000;
                pool.staked += r;
                rewards += r;
                ran[3] += 1;
            }
            6 => {
                let jar = c.savings.get(&id).cloned().unwrap_or_default();
                let Some(pet) = c.pets.get(&id).cloned() else { continue };
                if pet.locked == 0 && jar.principal == 0 && jar.withdrawing == 0 && !busy && !(frozen && c.savings.contains_key(&id)) {
                    let before = ledgers(&c);
                    at(owner.clone(), 1, ts);
                    let _ = c.retire(id.clone(), None);
                    refunds += before - ledgers(&c);
                    ids.retain(|x| x.0 != id);
                    ran[4] += 1;
                    if ids.is_empty() {
                        break;
                    }
                }
            }
            _ => {
                // the app's tick, pages of random size, the pool sometimes rounding a few yocto down
                let limit = if rng.below(3) == 0 { None } else { Some(1 + rng.below(60) as u32) };
                let less = if rng.below(4) == 0 { rng.below(5) as u128 } else { 0 };
                let v = tick_with(&mut c, &mut pool, limit, less, ts, epoch);
                if v == "waiting for the pool" && rng.below(2) == 0 {
                    epoch += 1;
                }
                ran[5] += 1;
                if v.starts_with("paid") {
                    ran[6] += 1;
                }
            }
        }
        assert_covered(&c, &pool, step);
        // nothing is made or lost: what the ledgers, the pool and the wallets hold is what came in
        assert_eq!(ledgers(&c) + pool.staked + pool.unstaked + pool.cash + pool.wallets + refunds, world + rewards, "step {}: NEAR appeared or vanished", step);
    }
    // the cycle under way runs out, and the next ones return everything still asked back
    for _ in 0..3 {
        pool.staked += NEAR / 100;
        run_cycle(&mut c, &mut pool, Some(23), ts, &mut epoch);
    }
    assert!(c.savings_run().is_none() && c.savings_book().cycle.is_none());
    assert!(c.savings.iter().all(|(_, j)| j.withdrawing == 0 && j.cash_out == 0 && j.fresh == 0), "every ask was paid");
    assert_eq!(c.savings_book().queued.0, 0);
    assert_covered(&c, &pool, steps);
    assert_eq!(ledgers(&c) + pool.staked + pool.unstaked + pool.cash + pool.wallets + refunds, world + rewards + 3 * (NEAR / 100));
    assert_eq!(c.owed().0, c.pets_owed() + c.pantry_total + c.treasury + looks::sponsor_pot(), "nothing in hand once paid");
    assert!(pool.paid >= 3, "cycles ran: {}", pool.paid);
    assert!(ran.iter().all(|n| *n > 0), "every kind of step ran: {:?}", ran);
    assert!(blocked > 0, "some jar changes met a count in progress");
}

#[test]
fn random_savings_with_three_hundred_jars_stay_covered() {
    random_savings_run(0x5EED_0001, 300, 4_000);
}

#[test]
fn random_savings_with_another_seed_stay_covered() {
    random_savings_run(0xC0FF_EE00_1234, 150, 4_000);
}

#[test]
fn an_xp_only_sunday_still_crowns_its_champion_with_nothing_moved() {
    // 1 Nov: Sundays are XP only unless the admin sets a NEAR prize; award(0) gives the title and marks
    // the market awarded, and moves nothing
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    let before = c.get_pet(id.clone()).unwrap();
    let treasury = c.treasury;
    let after = award_won(&mut c, &id, 0, "W1", 5);
    assert_eq!(after.balance.0, before.balance.0, "nothing paid into the bowl");
    assert_eq!(c.treasury, treasury, "nothing taken from the treasury");
    assert_eq!(c.looks_of(id.clone()).titles, 1, "the champion's title");
    assert_eq!(c.award_of_market(U64(5)), Some(id.clone()), "and once per market");
}

#[test]
fn an_xp_only_crowning_can_be_topped_up_once_to_a_near_prize() {
    // v16: a market crowned with 0 may later pay its champion a NEAR prize, once, with no second title;
    // a market that paid NEAR, or another pet, never can
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    let other = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    award_won(&mut c, &id, 0, "W1", 5);
    assert_eq!(c.looks_of(id.clone()).titles, 1);
    assert_eq!(c.award_amount_of(U64(5)), Some(U128(0)), "an XP-only crowning, open to one top-up");
    assert_eq!(c.award_amount_of(U64(99)), None);
    let before = c.get_pet(id.clone()).unwrap().balance.0;
    let treasury = c.treasury;
    let after = award_won(&mut c, &id, NEAR / 50, "W1", 5);
    assert_eq!(after.balance.0, before + NEAR / 50, "the prize lands in the champion's bowl");
    assert_eq!(c.treasury, treasury - NEAR / 50);
    assert_eq!(c.looks_of(id.clone()).titles, 1, "still one title for one Sunday");
    assert_eq!(c.award_amount_of(U64(5)), Some(U128(NEAR / 50)), "the top-up is on record");
    assert!(panics(&mut c, |c| { award_won(c, &id, NEAR / 50, "W1", 5); }), "only once");
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY).build()); let _ = c.award(other.clone(), U128(NEAR / 50), "tournament:W1".into(), U64(5)); }), "only its champion");
    // a market that paid NEAR the first time is final
    award_won(&mut c, &id, NEAR / 100, "W2", 6);
    assert!(panics(&mut c, |c| { award_won(c, &id, NEAR / 100, "W2", 6); }), "a NEAR prize is paid once");
    // and a zero after a zero is no top-up
    award_won(&mut c, &id, 0, "W3", 7);
    assert!(panics(&mut c, |c| { award_won(c, &id, 0, "W3", 7); }), "a second 0 changes nothing");
}

#[test]
fn a_sleeping_or_young_pet_can_always_be_unlisted() {
    // v16: taking a listing down skips the breeding checks, so a stud that fell asleep leaves the rack
    let mut c = setup();
    let (a, _b) = breeders(&mut c, NEAR / 20);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(a.clone(), 0, true);
    testing_env!(ctx(alice(), 1, DAY).build());
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.set_stud_fee(a.clone(), Some(U128(NEAR / 10))); }), "listing still asks an awake pet");
    testing_env!(ctx(alice(), 1, DAY).build());
    c.set_stud_fee(a.clone(), None);
    assert_eq!(stud_fee(&c, &a), None, "off the rack");
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), 1, DAY).build()); c.set_stud_fee(a.clone(), None); }), "only its owner");
}

/// The NFT track's own case (1 Nov): a pet is sold in the middle of a savings payout, after the payout's
/// first page and before its own. Its yield and the savings it asked back land in its bowl, which the buyer
/// now owns; the seller gets nothing of it and can't touch the jar any more. Only a cash-out the seller
/// asked for before the payout was planned reaches the seller's wallet: that NEAR had already left the pet.
#[test]
fn a_pet_sold_in_the_middle_of_a_payout_pays_its_buyer() {
    let mut pool = Pool::default();
    let (mut c, ids) = many_jars(90, &mut pool);
    let buyer: AccountId = "buyer.near".parse().unwrap();
    // before the payout is planned: pet A asks 1 NEAR of savings back to its bowl; pet B asks 1 NEAR
    // back to its owner's wallet (a cash-out, the seller's by right)
    let (ia, ib) = (85usize, 86usize);
    let (a, b) = (ids[ia].clone(), ids[ib].clone());
    testing_env!(ctx(jar_owner(ia), 1, DAY).build());
    c.unsave(a.clone(), U128(NEAR), None);
    testing_env!(ctx(jar_owner(ib), 1, DAY).build());
    c.unsave(b.clone(), U128(NEAR), Some(true));
    let gain = 2 * NEAR + 333;
    pool.staked += gain;

    // count, weigh, plan, unstake, wait out the pool, withdraw: the payout is ready to pay in pages
    let mut epoch = 50;
    let ts = 2 * DAY;
    loop {
        let v = tick_with(&mut c, &mut pool, None, 0, ts, epoch);
        if v == "waiting for the pool" { epoch += savings::UNLOCK_EPOCHS; }
        if c.savings_run().is_some_and(|r| r.stage == Stage::Paying) { break; }
    }
    // where A and B sit in the plan: both after the first page of PAY_PAGE jars
    let plan: Vec<_> = (0..90u64).step_by(200).flat_map(|f| c.savings_plan(f, 200)).collect();
    let at = |id: &TokenId| plan.iter().position(|e| &e.pet_id == id).expect("in the plan") as u32;
    assert!(at(&a) >= savings::PAY_PAGE && at(&b) >= savings::PAY_PAGE, "both are paid on a later page");
    let (ea, eb) = (plan[at(&a) as usize].clone(), plan[at(&b) as usize].clone());
    assert_eq!(eb.cash_to.as_ref(), Some(&jar_owner(ib)), "B's cash-out was planned to its owner then");

    // page 1 is paid
    assert!(tick_with(&mut c, &mut pool, None, 0, ts, epoch).starts_with("paid"));
    assert_eq!(c.savings_run().map(|r| r.stage), Some(Stage::Paying), "the payout is still going");
    let bowl_a = c.get_pet(a.clone()).unwrap().balance.0;
    let wallets_before = pool.wallets;

    // A and B are sold now, in the middle of the payout
    for (i, id) in [(ia, &a), (ib, &b)] {
        testing_env!(ctx(jar_owner(i), 1, ts).build());
        c.nft_transfer(buyer.clone(), id.clone(), None, None);
        assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, buyer);
    }
    // the sellers can't touch the jars they sold
    for (i, id) in [(ia, &a), (ib, &b)] {
        let seller = jar_owner(i);
        // refused at its first check, the owner's, before anything changes
        let tried = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(seller.clone(), 1, ts).build());
            c.unsave(id.clone(), U128(NEAR / 10), Some(true));
        }));
        assert!(tried.is_err(), "the seller of {} can't cash out its jar", id);
    }

    // the rest of the payout
    loop {
        let v = tick_with(&mut c, &mut pool, None, 0, ts, epoch);
        if v == "paid" { break; }
        assert!(v.starts_with("paid"), "{}", v);
    }
    // A: its yield (less the jar fee) and the savings it asked back are in the bowl the buyer owns
    let fee = ea.gain.0 * SAVINGS_FEE_BPS / 10_000;
    assert!(ea.gain.0 > 0, "A earned yield this cycle");
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl_a + ea.gain.0 - fee + ea.paid.0, "A's payout went to its bowl, now the buyer's");
    assert_eq!(c.savings_of(a.clone()).earned.0, ea.gain.0 - fee);
    // B: its yield also went to its bowl (the buyer's); only the pre-plan cash-out reached a wallet, the seller's
    assert_eq!(pool.wallets - wallets_before, eb.cash.0, "the only NEAR to a wallet is B's cash-out, asked before the sale");
    assert!(eb.gain.0 > 0 && c.savings_of(b.clone()).earned.0 == eb.gain.0 - eb.gain.0 * SAVINGS_FEE_BPS / 10_000, "B's yield stayed with the pet");
    // and the buyer controls both jars now
    testing_env!(ctx(buyer.clone(), 1, ts).build());
    let left = c.savings_of(a.clone()).principal;
    let v = c.unsave(a.clone(), left, None);
    assert_eq!(v.withdrawing, left);
    assert_covered(&c, &pool, 0);
}

/// A plain `nft_transfer` (a private sale, no market) leaves the seller nothing to come back through:
/// no NEP-178 approval (so no marketplace can move the pet for them), no stud listing earning them fees,
/// and every owner-only method answers only to the buyer from that block on.
#[test]
fn a_plain_transfer_drops_approvals_and_the_stud_listing() {
    let mut c = setup();
    let (a, _b) = breeders(&mut c, NEAR / 20);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(a.clone(), arena(), None);
    assert!(c.nft_is_approved(a.clone(), arena(), None));
    assert_eq!(c.studs(0, 10).len(), 1);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), a.clone(), None, None);
    assert_eq!(c.nft_token(a.clone()).unwrap().owner_id, bob());
    assert!(!c.nft_is_approved(a.clone(), arena(), None), "no approval survives a plain transfer");
    assert!(c.studs(0, 10).is_empty(), "nor the stud listing");
    assert_eq!(c.get_pet(a.clone()).unwrap().stud_fee, None);
    // the seller is a stranger now: an owner-only call is refused
    let tried = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 1, DAY).build());
        c.nft_transfer(alice(), a.clone(), None, None);
    }));
    assert!(tried.is_err(), "the seller can't move the pet back");
}

/// The pets side of a payment after a sale: the arena's `credit` (a duel win, a job bounty) lands in the
/// bowl of the token it names, so the buyer's bowl once the pet has changed hands.
#[test]
fn a_payment_after_a_sale_lands_in_the_buyers_bowl() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    let before = c.get_pet(id.clone()).unwrap().balance.0;
    testing_env!(ctx(arena(), NEAR / 4, DAY).build());
    let v = c.credit(id.clone(), "job:1".into());
    assert_eq!(v.balance.0, before + NEAR / 4);
    assert_eq!(c.nft_token(id).unwrap().owner_id, bob(), "the bowl it landed in is the buyer's");
}

// ------------------------------------------------------------ v18: errands

fn ord(top: Option<(u128, u128)>, sweep: Option<(u128, u128)>, budget: u128, runs: u8, until: u64) -> OrdersInput {
    OrdersInput {
        until: U64(until),
        jar_top_up: top.map(|(below, amount)| JarTopUp { when_bowl_below: U128(below), amount: U128(amount) }),
        sweep: sweep.map(|(above, keep)| Sweep { when_bowl_above: U128(above), keep: U128(keep) }),
        sunday_opt_out: false,
        day_budget: U128(budget),
        per_day_runs: runs,
    }
}
/// A sweep above 2 NEAR keeping 1, 10 NEAR a day, 4 runs, for 30 days from DAY.
fn sweep_orders() -> OrdersInput { ord(None, Some((2 * NEAR, NEAR)), 10 * NEAR, 4, 31 * DAY) }
/// A top-up of 1 NEAR when the bowl is below 2.5 NEAR, 5 NEAR a day, 4 runs, for 30 days from DAY.
fn top_up_orders() -> OrdersInput { ord(Some((5 * NEAR / 2, NEAR)), None, 5 * NEAR, 4, 31 * DAY) }
fn sign_orders(c: &mut Contract, who: AccountId, deposit: u128, id: &TokenId, o: OrdersInput) -> OrdersView {
    testing_env!(ctx(who, deposit, DAY).build());
    c.set_orders(id.clone(), o)
}
/// The brain runs an order at `ts`: Some(ran) for a top-up or a void, None for a sweep's save promise.
fn run(c: &mut Contract, id: &TokenId, kind: &str, ts: u64) -> Option<bool> {
    testing_env!(ctx(brain(), 0, ts).build());
    match c.run_order(id.clone(), kind.into()) {
        PromiseOrValue::Value(v) => Some(v),
        PromiseOrValue::Promise(_) => None,
    }
}
fn bowl(c: &Contract, id: &TokenId) -> u128 { c.get_pet(id.clone()).unwrap().balance.0 }
fn guest_pet(c: &mut Contract, food: u128) -> TokenId { mint_for(c, guest(), food) }

// --- assert_owner_sig on save and unsave

#[test]
fn v18_a_guest_saves_and_unsaves_with_no_deposit() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(guest(), 0, DAY).build());
    let _ = c.save(id.clone(), U128(NEAR));
    c.finish_save(&id, NEAR, true);
    assert_eq!(c.savings_of(id.clone()).principal.0, NEAR);
    testing_env!(ctx(guest(), 0, DAY).build());
    let jar = c.unsave(id.clone(), U128(NEAR), None);
    assert_eq!(jar.withdrawing.0, NEAR);
    assert_eq!(jar.cash_out.0, 0, "back to the bowl");
}

#[test]
fn v18_a_guest_may_also_attach_one_yocto() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(guest(), 1, DAY).build());
    let _ = c.save(id.clone(), U128(NEAR));
}

#[test]
#[should_panic(expected = "Link a wallet to this pet before cashing its savings out")]
fn v18_a_guest_cannot_cash_savings_out_to_its_account() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(guest(), 0, DAY).build());
    let _ = c.save(id.clone(), U128(NEAR));
    c.finish_save(&id, NEAR, true);
    testing_env!(ctx(guest(), 0, DAY).build());
    c.unsave(id, U128(NEAR), Some(true));
}

#[test]
#[should_panic(expected = "Only the owner can fill the savings jar")]
fn v18_a_stranger_cannot_save_a_guests_pet_with_no_deposit() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(bob(), 0, DAY).build());
    let _ = c.save(id, U128(NEAR));
}

#[test]
#[should_panic(expected = "Only the owner can empty the savings jar")]
fn v18_a_stranger_cannot_unsave_a_guests_pet() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(guest(), 0, DAY).build());
    let _ = c.save(id.clone(), U128(NEAR));
    c.finish_save(&id, NEAR, true);
    testing_env!(ctx(bob(), 0, DAY).build());
    c.unsave(id, U128(NEAR), None);
}

#[test]
#[should_panic(expected = "Only the owner can fill the savings jar")]
fn v18_another_guest_cannot_save_a_guests_pet() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    let other: AccountId = format!("kofi.players.{}", root()).parse().unwrap();
    testing_env!(ctx(other, 0, DAY).build());
    let _ = c.save(id, U128(NEAR));
}

#[test]
#[should_panic(expected = "Attach exactly 1 yoctoNEAR")]
fn v18_a_wallet_owner_still_attaches_one_yocto_to_unsave() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, NEAR);
    testing_env!(ctx(alice(), 0, DAY).build());
    c.unsave(id, U128(NEAR), None);
}

#[test]
#[should_panic(expected = "Attach exactly 1 yoctoNEAR")]
fn v18_two_yocto_is_not_a_signature() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    testing_env!(ctx(alice(), 2, DAY).build());
    let _ = c.save(id, U128(NEAR));
}

#[test]
#[should_panic(expected = "Attach exactly 1 yoctoNEAR")]
fn v18_a_guest_attaching_more_than_one_yocto_is_refused() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    testing_env!(ctx(guest(), NEAR, DAY).build());
    let _ = c.save(id, U128(NEAR));
}

// --- gift_from_bowl

#[test]
fn v18_a_gift_goes_through_the_feed_with_its_fee() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 3 * NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    let (treasury, owed) = (c.treasury_balance().0, c.owed().0);
    testing_env!(ctx(alice(), 1, DAY).build());
    let v = c.gift_from_bowl(a.clone(), b.clone(), U128(NEAR / 2));
    let logs = near_sdk::test_utils::get_logs();
    assert_eq!(v.balance.0, 3 * NEAR - NEAR / 2, "the giver's view, less the gift");
    // 2% fee, and a first meal pays for the feeder record (0.001 NEAR)
    assert_eq!(bowl(&c, &b), NEAR + NEAR / 2 - NEAR / 100 - NEAR / 1000);
    assert_eq!(c.treasury_balance().0, treasury + NEAR / 100);
    assert_eq!(c.owed().0, owed - NEAR / 1000, "only the feeder record's storage leaves what is owed");
    assert_eq!(c.get_pet(b).unwrap().fed_by, 1, "alice counts as a feeder of bob's pet");
    assert!(logs.iter().any(|l| l.contains("\"event\":\"feed\"") && l.contains("\"via\":\"bowl\"") && l.contains(alice().as_str())));
    assert!(logs.iter().any(|l| l.contains("\"event\":\"gift_from_bowl\"")));
}

#[test]
fn v18_a_guest_gives_with_no_deposit() {
    let mut c = setup();
    let a = guest_pet(&mut c, NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(guest(), 0, DAY).build());
    c.gift_from_bowl(a.clone(), b, U128(NEAR / 10));
    assert_eq!(bowl(&c, &a), NEAR - NEAR / 10);
}

#[test]
#[should_panic(expected = "Only the owner can give from this pet's bowl")]
fn v18_a_stranger_cannot_give_from_a_guests_bowl() {
    let mut c = setup();
    let a = guest_pet(&mut c, NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(bob(), 0, DAY).build());
    c.gift_from_bowl(a, b, U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "Attach exactly 1 yoctoNEAR")]
fn v18_a_wallet_owner_attaches_one_yocto_to_give() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), 0, DAY).build());
    c.gift_from_bowl(a, b, U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "Give at least 0.001 NEAR")]
fn v18_no_dust_gifts() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, b, U128(MIN_FEED - 1));
}

#[test]
#[should_panic(expected = "A pet can't give to itself")]
fn v18_a_pet_cannot_give_to_itself() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a.clone(), a, U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "No such pet to give to")]
fn v18_a_gift_needs_a_pet_to_receive_it() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, "999".into(), U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "Take the pet off the market before giving from its bowl")]
fn v18_a_listed_pet_cannot_give() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(a.clone(), arena(), None);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, b, U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "held for an open Kibble Odds market")]
fn v18_a_held_pet_cannot_give() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY).build());
    c.hold_for_market(a.clone(), U64(3 * DAY));
    testing_env!(ctx(alice(), 1, DAY + 1).build());
    c.gift_from_bowl(a, b, U128(NEAR / 10));
}

#[test]
#[should_panic(expected = "Pet is asleep")]
fn v18_a_sleeping_pet_cannot_give() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(a.clone(), 0, true);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, b, U128(NEAR / 10));
}

#[test]
fn v18_a_gift_never_takes_locked_food() {
    let mut c = setup();
    let a = sponsored_pet(&mut c); // 0.2 NEAR from the sponsor, locked 30 days
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), NEAR / 2, DAY).build());
    c.feed(a.clone());
    let room = bowl(&c, &a) - NEAR / 5 - MIN_FEED;
    assert!(panics(&mut c, |c| { testing_env!(ctx(guest(), 0, DAY).build()); c.gift_from_bowl(a.clone(), b.clone(), U128(room + 1)); }));
    testing_env!(ctx(guest(), 0, DAY).build());
    c.gift_from_bowl(a.clone(), b, U128(room));
    assert_eq!(bowl(&c, &a), NEAR / 5 + MIN_FEED, "the locked food and a little more stay");
}

#[test]
#[should_panic(expected = "The bowl keeps its locked food and a little more")]
fn v18_a_gift_leaves_a_little_in_the_bowl() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, b, U128(NEAR));
}

#[test]
fn v18_a_pet_gives_at_most_one_near_a_day() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 5 * NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a.clone(), b.clone(), U128(6 * NEAR / 10));
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a.clone(), b.clone(), U128(4 * NEAR / 10));
    assert_eq!(c.gift_room_of(a.clone()).0, 0);
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY + 1).build()); c.gift_from_bowl(a.clone(), b.clone(), U128(MIN_FEED)); }), "the cap holds");
    testing_env!(ctx(alice(), 1, 2 * DAY).build());
    assert_eq!(c.gift_room_of(a.clone()).0, NEAR, "a new UTC day, a new 1 NEAR");
    c.gift_from_bowl(a.clone(), b, U128(NEAR));
    assert_eq!(bowl(&c, &a), 3 * NEAR);
}

#[test]
fn v18_a_gift_wakes_a_sleeping_pet() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.fast_forward(b.clone(), 0, true);
    testing_env!(ctx(alice(), 1, DAY).build());
    c.gift_from_bowl(a, b.clone(), U128(NEAR / 10));
    assert_eq!(c.get_pet(b).unwrap().mood, Mood::Content);
}

// --- set_orders

#[test]
fn v18_orders_store_their_signer_and_sunday_opt_out_round_trips() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    let mut o = sweep_orders();
    o.sunday_opt_out = true;
    let v = sign_orders(&mut c, alice(), 1, &id, o);
    assert_eq!(v.owner, alice());
    assert!(v.sunday_opt_out && v.live);
    assert_eq!((v.runs_today, v.spent_today.0), (0, 0));
    assert!(c.orders_of(id.clone()).unwrap().sunday_opt_out);
    let mut o = sweep_orders();
    o.sunday_opt_out = false;
    sign_orders(&mut c, alice(), 1, &id, o);
    assert!(!c.orders_of(id).unwrap().sunday_opt_out);
}

#[test]
fn v18_a_guest_signs_orders_with_no_deposit() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    let v = sign_orders(&mut c, guest(), 0, &id, sweep_orders());
    assert_eq!(v.owner, guest());
}

#[test]
#[should_panic(expected = "Only the owner can give this pet standing orders")]
fn v18_a_stranger_cannot_sign_a_guests_orders() {
    let mut c = setup();
    let id = guest_pet(&mut c, 3 * NEAR);
    sign_orders(&mut c, bob(), 0, &id, sweep_orders());
}

#[test]
#[should_panic(expected = "Attach exactly 1 yoctoNEAR")]
fn v18_a_wallet_owner_signs_orders_with_one_yocto() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 0, &id, sweep_orders());
}

#[test]
fn v18_orders_last_at_most_90_days_and_end_in_the_future() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    let at = |until: u64| ord(None, Some((2 * NEAR, NEAR)), 10 * NEAR, 4, until);
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, at(DAY)); }), "now is not the future");
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, at(91 * DAY + 1)); }), "past 90 days");
    sign_orders(&mut c, alice(), 1, &id, at(91 * DAY));
}

#[test]
fn v18_one_to_four_runs_a_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    let runs = |n: u8| ord(None, Some((2 * NEAR, NEAR)), 10 * NEAR, n, 31 * DAY);
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, runs(0)); }));
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, runs(5)); }));
    sign_orders(&mut c, alice(), 1, &id, runs(4));
}

#[test]
#[should_panic(expected = "Give at least one rule")]
fn v18_orders_need_a_rule() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, None, 10 * NEAR, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "The day's budget must cover one move of at least 0.1 NEAR")]
fn v18_a_budget_below_one_save_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), NEAR / 20, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "A top-up moves at least 0.1 NEAR")]
fn v18_a_dust_top_up_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(Some((NEAR, NEAR / 20)), None, NEAR, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "A top-up can't be more than the day's budget")]
fn v18_a_top_up_over_the_budget_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(Some((NEAR, 2 * NEAR)), None, NEAR, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "A top-up needs a bowl line above 0")]
fn v18_a_top_up_with_no_line_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(Some((0, NEAR)), None, NEAR, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "the jar takes at least 0.1 NEAR a save")]
fn v18_a_sweep_below_min_save_is_refused_when_signed() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((NEAR + NEAR / 20, NEAR)), 10 * NEAR, 4, 31 * DAY));
}

#[test]
#[should_panic(expected = "A sweep keeps more than 0.001 NEAR in the bowl")]
fn v18_a_sweep_that_empties_the_bowl_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((NEAR, MIN_FEED)), 10 * NEAR, 4, 31 * DAY));
}

#[test]
fn v18_rules_that_undo_each_other_are_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    // the top-up line above what the sweep keeps: sweep, top up, sweep...
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, ord(Some((2 * NEAR, NEAR)), Some((3 * NEAR, NEAR)), 10 * NEAR, 4, 31 * DAY)); }));
    // a top-up that fills the bowl past the sweep line
    assert!(panics(&mut c, |c| { sign_orders(c, alice(), 1, &id, ord(Some((NEAR, 2 * NEAR)), Some((2 * NEAR, NEAR)), 10 * NEAR, 4, 31 * DAY)); }));
    let v = sign_orders(&mut c, alice(), 1, &id, ord(Some((NEAR, NEAR)), Some((2 * NEAR, NEAR)), 10 * NEAR, 4, 31 * DAY));
    assert!(v.jar_top_up.is_some() && v.sweep.is_some());
}

#[test]
fn v18_the_owner_clears_orders_and_a_stranger_cannot() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    assert!(panics(&mut c, |c| { testing_env!(ctx(bob(), 1, DAY).build()); c.clear_orders(id.clone()); }));
    assert!(c.orders_of(id.clone()).is_some());
    testing_env!(ctx(alice(), 1, DAY).build());
    c.clear_orders(id.clone());
    assert!(c.orders_of(id.clone()).is_none());
    assert!(panics(&mut c, |c| { run(c, &id, "sweep", DAY); }), "nothing left to run");
}

// --- run_order

#[test]
fn v18_a_sweep_saves_the_bowl_above_keep() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), None, "the save's promise");
    assert!(near_sdk::test_utils::get_logs().iter().any(|l| l.contains("\"event\":\"order_run\"") && l.contains("\"kind\":\"sweep\"") && l.contains(&(4 * NEAR).to_string())));
    c.finish_save(&id, 4 * NEAR, true);
    assert_eq!(bowl(&c, &id), NEAR);
    assert_eq!(c.savings_of(id.clone()).principal.0, 4 * NEAR);
    let v = c.orders_of(id).unwrap();
    assert_eq!((v.runs_today, v.spent_today.0), (1, 4 * NEAR));
}

#[test]
fn v18_a_sweep_is_cut_to_what_is_left_of_the_budget() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 10 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), 3 * NEAR / 2, 4, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    c.finish_save(&id, 3 * NEAR / 2, true);
    assert_eq!(bowl(&c, &id), 10 * NEAR - 3 * NEAR / 2);
    assert!(panics(&mut c, |c| { run(c, &id, "sweep", DAY + 2); }), "today's budget is spent");
    testing_env!(ctx(brain(), 0, 2 * DAY).build());
    let _ = c.run_order(id.clone(), "sweep".into());
    c.finish_save(&id, 3 * NEAR / 2, true);
    assert_eq!(c.savings_of(id.clone()).principal.0, 3 * NEAR, "a new UTC day, a new budget");
    assert_eq!(c.orders_of(id).unwrap().runs_today, 1);
}

#[test]
#[should_panic(expected = "Today's budget for this pet's orders is spent")]
fn v18_a_spent_budget_stops_the_sweep() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 10 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), NEAR, 4, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    c.finish_save(&id, NEAR, true);
    run(&mut c, &id, "sweep", DAY + 2);
}

#[test]
fn v18_runs_a_day_reset_with_the_utc_day() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 10 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), 20 * NEAR, 1, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    c.finish_save(&id, 9 * NEAR, true);
    testing_env!(ctx(bob(), 3 * NEAR, DAY + 2).build());
    c.feed(id.clone());
    assert!(panics(&mut c, |c| { run(c, &id, "sweep", DAY + 3); }), "one run a day");
    assert_eq!(run(&mut c, &id, "sweep", 2 * DAY), None, "the next day runs again");
}

#[test]
fn v18_a_sweep_too_small_to_start_a_jar_waits_without_a_panic() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 16 * NEAR / 10);
    // 0.6 NEAR above keep, but a new jar starts at 1 NEAR: nothing moves, nothing counts, no panic
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((12 * NEAR / 10, NEAR)), 10 * NEAR, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), Some(false));
    assert_eq!(bowl(&c, &id), 16 * NEAR / 10);
    assert_eq!(c.savings_of(id.clone()).principal.0, 0);
    assert_eq!(c.orders_of(id.clone()).unwrap().runs_today, 0);
    // once the bowl holds enough, the same order sweeps
    testing_env!(ctx(bob(), NEAR, DAY + 2).build());
    c.feed(id.clone());
    assert_eq!(run(&mut c, &id, "sweep", DAY + 3), None, "the save's promise");
}

#[test]
fn v18_a_sweep_too_small_for_a_jar_it_has_waits_without_a_panic() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 4 * NEAR);
    save_ok(&mut c, alice(), &id, NEAR);
    // above 2 keep 1, with 2.05 NEAR a day: the first sweep takes the 2 NEAR above keep
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), 2 * NEAR + NEAR / 20, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), None);
    c.finish_save(&id, 2 * NEAR, true);
    assert_eq!(bowl(&c, &id), NEAR);
    // the bowl fills past the line again, but the budget has 0.05 NEAR left: under the 0.1 a save takes
    testing_env!(ctx(bob(), 3 * NEAR / 2, DAY + 2).build());
    c.feed(id.clone());
    assert!(bowl(&c, &id) > 2 * NEAR);
    assert_eq!(run(&mut c, &id, "sweep", DAY + 3), Some(false));
    let v = c.orders_of(id.clone()).unwrap();
    assert_eq!((v.runs_today, v.spent_today.0), (1, 2 * NEAR), "the empty run is not counted");
    assert_eq!(c.savings_of(id).principal.0, 3 * NEAR, "nothing moved");
}

#[test]
#[should_panic(expected = "Today's budget for this pet's orders is spent")]
fn v18_a_budget_spent_to_the_yocto_still_says_so() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 10 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), NEAR, 4, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    c.finish_save(&id, NEAR, true);
    run(&mut c, &id, "sweep", DAY + 2);
}

#[test]
fn v18_a_sweep_cut_by_locked_food_under_the_jar_minimum_waits_without_a_panic() {
    let mut c = setup();
    let id = sponsored_pet(&mut c); // 0.2 NEAR locked, no jar
    testing_env!(ctx(alice(), NEAR / 20, DAY).build());
    c.feed(id.clone());
    let b = bowl(&c, &id);
    assert!(b > NEAR / 5 && b - locked_food(&id, b) < savings::MIN_JAR, "bowl {}", b);
    // above 0.102 keep 0.002: the bowl is over the line, but only the 0.049 above the lock is free
    sign_orders(&mut c, guest(), 0, &id, ord(None, Some((NEAR / 10 + 2 * MIN_FEED, 2 * MIN_FEED)), 10 * NEAR, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), Some(false));
    assert_eq!(bowl(&c, &id), b, "nothing moved");
    assert_eq!(c.orders_of(id).unwrap().runs_today, 0);
}

#[test]
#[should_panic(expected = "The bowl is not above the sweep line")]
fn v18_a_sweep_waits_for_its_line() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 2 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    run(&mut c, &id, "sweep", DAY + 1);
}

#[test]
fn v18_a_sweep_never_takes_locked_food() {
    let mut c = setup();
    let id = sponsored_pet(&mut c); // 0.2 NEAR locked
    testing_env!(ctx(alice(), 3 * NEAR, DAY).build());
    c.feed(id.clone());
    let balance = bowl(&c, &id);
    // keep 0.1, but 0.2 is locked: the sweep stops at 0.2
    sign_orders(&mut c, guest(), 0, &id, ord(None, Some((NEAR / 5, NEAR / 10)), 10 * NEAR, 4, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    assert_eq!(bowl(&c, &id), NEAR / 5);
    c.finish_save(&id, balance - NEAR / 5, true);
}

#[test]
fn v18_a_top_up_brings_savings_back_to_the_bowl() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    save_ok(&mut c, alice(), &id, 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, top_up_orders());
    assert_eq!(run(&mut c, &id, "jar_top_up", DAY + 1), Some(true));
    assert!(near_sdk::test_utils::get_logs().iter().any(|l| l.contains("\"event\":\"order_run\"") && l.contains("jar_top_up")));
    let jar = c.savings_of(id.clone());
    assert_eq!((jar.principal.0, jar.withdrawing.0, jar.cash_out.0), (2 * NEAR, NEAR, 0), "to the bowl, never a wallet");
    assert!(jar.cash_to.is_none());
}

#[test]
fn v18_a_top_up_takes_a_small_jar_whole() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, 3 * NEAR / 2);
    sign_orders(&mut c, alice(), 1, &id, ord(Some((2 * NEAR, 2 * NEAR)), None, 5 * NEAR, 4, 31 * DAY));
    run(&mut c, &id, "jar_top_up", DAY + 1);
    let jar = c.savings_of(id);
    assert_eq!((jar.principal.0, jar.withdrawing.0), (0, 3 * NEAR / 2));
}

#[test]
fn v18_a_top_up_that_would_leave_a_jar_under_one_near_takes_it_whole() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, 3 * NEAR / 2);
    // 1 NEAR of a 1.5 NEAR jar would leave 0.5, which a jar can't keep: the whole 1.5 comes back
    sign_orders(&mut c, alice(), 1, &id, ord(Some((2 * NEAR, NEAR)), None, 5 * NEAR, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "jar_top_up", DAY + 1), Some(true));
    let jar = c.savings_of(id.clone());
    assert_eq!((jar.principal.0, jar.withdrawing.0), (0, 3 * NEAR / 2));
    let v = c.orders_of(id).unwrap();
    assert_eq!((v.runs_today, v.spent_today.0), (1, 3 * NEAR / 2), "the whole jar counts against the budget");
}

#[test]
fn v18_a_top_up_of_the_whole_jar_over_the_budget_waits_without_a_panic() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, 3 * NEAR / 2);
    // the whole 1.5 NEAR jar is over the 1.2 NEAR budget: nothing moves, nothing counts, no panic
    sign_orders(&mut c, alice(), 1, &id, ord(Some((2 * NEAR, NEAR)), None, 12 * NEAR / 10, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "jar_top_up", DAY + 1), Some(false));
    let jar = c.savings_of(id.clone());
    assert_eq!((jar.principal.0, jar.withdrawing.0), (3 * NEAR / 2, 0));
    let v = c.orders_of(id.clone()).unwrap();
    assert_eq!((v.runs_today, v.spent_today.0), (0, 0), "a run that moved nothing is not counted");
    assert!(c.orders_of(id).is_some(), "the orders stay");
}

#[test]
fn v18_a_top_up_leaving_exactly_one_near_takes_only_its_amount() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, 2 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(Some((2 * NEAR, NEAR)), None, 5 * NEAR, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "jar_top_up", DAY + 1), Some(true));
    let jar = c.savings_of(id);
    assert_eq!((jar.principal.0, jar.withdrawing.0), (NEAR, NEAR));
}

#[test]
fn v18_a_top_up_from_an_older_small_jar_takes_its_amount() {
    // a jar already under 1 NEAR (made before the minimum) may shrink further, as `unsave` allows
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 3 * NEAR);
    save_ok(&mut c, alice(), &id, NEAR);
    let mut jar = c.savings.get(&id).cloned().unwrap();
    jar.principal = NEAR / 2;
    c.savings.insert(id.clone(), jar);
    c.savings_book.principal_total -= NEAR / 2;
    sign_orders(&mut c, alice(), 1, &id, ord(Some((5 * NEAR / 2, NEAR / 5)), None, 5 * NEAR, 4, 31 * DAY));
    assert_eq!(run(&mut c, &id, "jar_top_up", DAY + 1), Some(true));
    let jar = c.savings_of(id);
    assert_eq!((jar.principal.0, jar.withdrawing.0), (3 * NEAR / 10, NEAR / 5));
}

#[test]
#[should_panic(expected = "The bowl is not below the top-up line")]
fn v18_a_top_up_waits_for_its_line() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 7 * NEAR);
    save_ok(&mut c, alice(), &id, 3 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, top_up_orders());
    run(&mut c, &id, "jar_top_up", DAY + 1);
}

#[test]
#[should_panic(expected = "Savings are already on their way back to the bowl")]
fn v18_one_top_up_at_a_time() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 6 * NEAR);
    save_ok(&mut c, alice(), &id, 4 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, top_up_orders());
    run(&mut c, &id, "jar_top_up", DAY + 1);
    run(&mut c, &id, "jar_top_up", DAY + 2);
}

#[test]
#[should_panic(expected = "Nothing in the savings jar to top up from")]
fn v18_a_top_up_needs_savings() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    sign_orders(&mut c, alice(), 1, &id, top_up_orders());
    run(&mut c, &id, "jar_top_up", DAY + 1);
}

#[test]
fn v18_only_the_brain_runs_orders() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    for who in [alice(), admin(), bob()] {
        assert!(panics(&mut c, |c| { testing_env!(ctx(who.clone(), 1, DAY + 1).build()); let _ = c.run_order(id.clone(), "sweep".into()); }), "{} is not the brain", who);
    }
    assert_eq!(bowl(&c, &id), 5 * NEAR);
}

#[test]
#[should_panic(expected = "kind is jar_top_up or sweep")]
fn v18_an_unknown_kind_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    run(&mut c, &id, "to_wallet", DAY + 1);
}

#[test]
#[should_panic(expected = "This pet has no jar_top_up order")]
fn v18_only_the_signed_rule_runs() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    run(&mut c, &id, "jar_top_up", DAY + 1);
}

#[test]
fn v18_pausing_stops_every_order() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).build()); c.pause_orders(true); }), "the admin only");
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY).build()); c.pause_orders(true); }), "not the brain either");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.pause_orders(true); }), "with 1 yocto");
    testing_env!(ctx(admin(), 1, DAY).build());
    c.pause_orders(true);
    assert!(c.orders_paused());
    assert!(!c.orders_of(id.clone()).unwrap().live);
    assert!(panics(&mut c, |c| { run(c, &id, "sweep", DAY + 1); }), "paused");
    testing_env!(ctx(admin(), 1, DAY).build());
    c.pause_orders(false);
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), None);
}

#[test]
#[should_panic(expected = "Standing orders are paused")]
fn v18_a_paused_order_says_so() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(admin(), 1, DAY).build());
    c.pause_orders(true);
    run(&mut c, &id, "sweep", DAY + 1);
}

#[test]
fn v18_a_change_of_hands_voids_the_orders() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    assert!(c.orders_of(id.clone()).is_none(), "bob doesn't see alice's orders as his");
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), Some(false), "void: nothing moves");
    assert_eq!(bowl(&c, &id), 5 * NEAR);
    assert!(orders::orders_map().get(&id).is_none(), "and the stale entry is gone");
}

#[test]
fn v18_a_pet_sold_and_bought_back_keeps_no_old_orders() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    testing_env!(ctx(bob(), 1, DAY).build());
    c.nft_transfer(alice(), id.clone(), None, None);
    assert!(c.orders_of(id.clone()).is_none());
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), Some(false));
    assert_eq!(bowl(&c, &id), 5 * NEAR);
}

#[test]
fn v18_the_new_owner_signs_their_own_orders() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    let v = sign_orders(&mut c, bob(), 1, &id, sweep_orders());
    assert_eq!(v.owner, bob());
    assert_eq!(run(&mut c, &id, "sweep", DAY + 1), None);
}

#[test]
fn v18_expired_orders_are_dropped_and_move_nothing() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(alice(), 0, 31 * DAY).build());
    assert!(!c.orders_of(id.clone()).unwrap().live);
    assert_eq!(run(&mut c, &id, "sweep", 31 * DAY), Some(false));
    assert_eq!(bowl(&c, &id), 5 * NEAR);
    assert!(c.orders_of(id).is_none());
}

#[test]
#[should_panic(expected = "The pet is on the market; its orders wait")]
fn v18_a_listed_pets_orders_wait() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(alice(), NEAR / 100, DAY).build());
    c.nft_approve(id.clone(), arena(), None);
    run(&mut c, &id, "sweep", DAY + 1);
}

#[test]
#[should_panic(expected = "The pet is held for an open Kibble Odds market; its orders wait")]
fn v18_a_held_pets_orders_wait() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    testing_env!(ctx(brain(), 0, DAY).build());
    c.hold_for_market(id.clone(), U64(3 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
}

#[test]
#[should_panic(expected = "The savings jar is busy with the pool")]
fn v18_orders_wait_while_the_jar_is_busy() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, sweep_orders());
    run(&mut c, &id, "sweep", DAY + 1);
    run(&mut c, &id, "sweep", DAY + 2);
}

#[test]
fn v18_orders_page_lists_current_orders_only() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 5 * NEAR);
    let b = mint_for(&mut c, alice(), 5 * NEAR);
    let d = mint_for(&mut c, bob(), 5 * NEAR);
    sign_orders(&mut c, alice(), 1, &a, sweep_orders());
    sign_orders(&mut c, alice(), 1, &b, sweep_orders());
    sign_orders(&mut c, bob(), 1, &d, top_up_orders());
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), b.clone(), None, None);
    let page = c.orders_page(0, 100);
    let ids: Vec<TokenId> = page.iter().map(|(id, _)| id.clone()).collect();
    assert_eq!(ids, vec![a.clone(), d.clone()], "b's orders went void with the sale");
    assert_eq!(page[1].1.owner, bob());
    assert_eq!(c.orders_page(a.parse::<u64>().unwrap() + 1, 100).len(), 1);
    assert!(c.orders_page(0, 0).is_empty());
}

#[test]
fn v18_resigning_keeps_the_days_count() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), 10 * NEAR);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), 2 * NEAR, 1, 31 * DAY));
    run(&mut c, &id, "sweep", DAY + 1);
    c.finish_save(&id, 2 * NEAR, true);
    sign_orders(&mut c, alice(), 1, &id, ord(None, Some((2 * NEAR, NEAR)), 2 * NEAR, 1, 31 * DAY));
    let v = c.orders_of(id.clone()).unwrap();
    assert_eq!((v.runs_today, v.spent_today.0), (1, 2 * NEAR));
    assert!(panics(&mut c, |c| { run(c, &id, "sweep", DAY + 2); }));
}

#[test]
fn v18_retiring_a_pet_forgets_its_orders() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    sign_orders(&mut c, alice(), 1, &id, top_up_orders());
    testing_env!(ctx(alice(), 1, DAY).build());
    let _ = c.retire(id.clone(), None);
    assert!(orders::orders_map().get(&id).is_none());
}

// --------------------------------------------------------------- fair birth rolls (3 Nov)

/// The exact chance of each value `pick` returns from a `len`-byte window: a uniform share from the windows
/// where some byte is accepted, plus the windows where every byte is rejected, counted by running `pick`
/// itself on every one of them.
fn pick_odds(len: usize, n: u32) -> Vec<f64> {
    use crate::pet::pick;
    let limit = 256 - 256 % n;
    let rej = 256 - limit;
    let total = 256f64.powi(len as i32);
    let accepted = total - (rej as f64).powi(len as i32);
    let mut fallback = vec![0u64; n as usize];
    let mut w = vec![limit as u8; len];
    if rej > 0 {
        loop {
            fallback[pick(&w, 0, len, n) as usize] += 1;
            // the next window with every byte in limit..=255
            let mut i = len;
            loop {
                if i == 0 { break; }
                i -= 1;
                if w[i] == 255 { w[i] = limit as u8; } else { w[i] += 1; break; }
                if i == 0 { i = usize::MAX; break; }
            }
            if i == usize::MAX { break; }
        }
    }
    (0..n as usize).map(|k| (accepted / n as f64 + fallback[k] as f64) / total).collect()
}

#[test]
fn pick_is_uniform_and_the_accepted_part_is_exact() {
    use crate::pet::pick;
    // every two-byte window, run through pick: the counts are exactly the formula's
    for n in [100u32, 6, 5, 2, 4] {
        let mut got = vec![0u32; n as usize];
        for a in 0..=255u8 { for b in 0..=255u8 { got[pick(&[a, b], 0, 2, n) as usize] += 1; } }
        let want = pick_odds(2, n);
        for k in 0..n as usize { assert!((got[k] as f64 / 65536.0 - want[k]).abs() < 1e-12, "n={n} k={k}"); }
    }
    // the windows the contract uses: four bytes for 100, 6 and 5, three for the comet
    for (len, n, tol) in [(4usize, 100u32, 1e-9), (4, 6, 1e-9), (4, 5, 1e-9), (3, 100, 1e-7)] {
        for (k, p) in pick_odds(len, n).iter().enumerate() {
            assert!((p - 1.0 / n as f64).abs() < tol, "len={len} n={n} k={k}: {p}");
        }
    }
}

#[test]
fn birth_odds_are_the_written_weights() {
    use crate::pet::{PALETTE_WEIGHTS, PERSONALITY_WEIGHTS};
    let p = pick_odds(4, 100);
    let band = |weights: &[u32]| { let mut acc = 0usize; weights.iter().map(|w| { let s: f64 = p[acc..acc + *w as usize].iter().sum(); acc += *w as usize; s }).collect::<Vec<_>>() };
    for (got, w) in band(&PALETTE_WEIGHTS).iter().zip(PALETTE_WEIGHTS.iter()) { assert!((got - *w as f64 / 100.0).abs() < 1e-8, "palette {got} vs {w}%"); }
    for (got, w) in band(&PERSONALITY_WEIGHTS).iter().zip(PERSONALITY_WEIGHTS.iter()) { assert!((got - *w as f64 / 100.0).abs() < 1e-8, "personality {got} vs {w}%"); }
    let trait_any: f64 = p[0..20].iter().sum();
    assert!((trait_any - 0.20).abs() < 1e-8, "one pet in five has a trait: {trait_any}");
    // and across real-looking seeds, the counts land where the weights say
    let (mut ink, mut traits, n) = (0u32, 0u32, 40_000u32);
    for i in 0..n {
        let mut seed = [0u8; 32];
        let mut x: u32 = i.wrapping_mul(2654435761) ^ 0x9e3779b9;
        for s in seed.iter_mut() { x ^= x << 13; x ^= x >> 17; x ^= x << 5; *s = (x >> 8) as u8; }
        let pet = Pet::roll("P".into(), &seed, NEAR, DAY);
        if pet.palette == "ink" { ink += 1; }
        if pet.rare_trait != Trait::None { traits += 1; }
    }
    let pct = |x: u32| x as f64 * 100.0 / n as f64;
    assert!((4.4..=5.6).contains(&pct(ink)), "ink about 5%: {}", pct(ink));
    assert!((19.0..=21.0).contains(&pct(traits)), "traits about 20%: {}", pct(traits));
}

// ---------------------------------------------------------------- 5 Nov forensic scan

#[test]
fn a_paid_adoption_for_a_guest_is_not_locked_as_sponsored() {
    // NEAR Intents: the player paid, so linking a wallet and retiring refunds their food, not the house
    let mut c = setup();
    testing_env!(ctx(sponsor(), NEAR / 10 + NEAR / 5, DAY).build());
    let id = c.mint(uniq("Pip"), Some(guest()), Some(true)).id;
    let treasury = c.treasury_balance().0;
    testing_env!(ctx(guest(), 0, DAY + 1).build());
    c.link_owner(id.clone(), alice());
    testing_env!(ctx(alice(), 1, DAY + 2).build());
    let _ = c.retire(id, None);
    assert_eq!(c.treasury_balance().0, treasury, "nothing of the player's own food went to the house");
}

#[test]
fn a_name_needs_two_letters_or_digits_and_a_retired_pets_name_is_free_again() {
    let mut c = setup();
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), NEAR / 10 + NEAR, DAY).build()); c.mint("--".into(), None, None); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), NEAR / 10 + NEAR, DAY).build()); c.mint("' '".into(), None, None); }));
    testing_env!(ctx(alice(), NEAR / 10 + NEAR, DAY).build());
    let id = c.mint("Waffle".into(), None, None).id;
    assert!(!c.name_free("waffle".into()));
    testing_env!(ctx(alice(), 1, DAY + 1).build());
    let _ = c.retire(id, None);
    assert!(c.name_free("waffle".into()), "retired: the name is free");
}

#[test]
fn a_signature_that_never_came_back_counts_no_nonce() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    assert_eq!(c.pocket_of(id.clone()).next_nonce, 1);
    testing_env!(ctx(home(), 0, DAY).build());
    let v = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    assert!(v.is_null());
    assert_eq!(c.pocket_of(id.clone()).next_nonce, 0, "rolled back");
    // a later signature since: the failed one's roll-back leaves the count alone
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    sign(&mut c, alice(), &id, 0, usdc_tx(1));
    let _ = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    assert_eq!(c.pocket_of(id).next_nonce, 2);
}


// ---------------------------------------------------------------- 4 Nov: the enclave's signature on chain

#[test]
fn a_thought_is_charged_only_with_the_enclaves_signature_and_its_key_is_recorded() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    // no signature, a tampered reply hash, another request, or a signature that doesn't recover: refused
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY + 1).build()); c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s".into(), None, None, None, None, None); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY + 1).build()); c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s".into(), None, None, Some(SIG_MODEL.into()), Some(hex64(7)), Some(SIG.into())); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY + 1).build()); c.charge_inference(id.clone(), U128(L1), None, Some(hex64(8)), RECEIPT.into(), "chatcmpl-s".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into())); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY + 1).build()); c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(format!("0x{}", "00".repeat(65)))); }));
    // a good one, by a key nobody registered: charged, recorded as not registered
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    fresh_receipt();
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    let chk = c.thought_check_of(id.clone()).unwrap();
    assert_eq!((chk.signer.as_str(), chk.registered, chk.model.as_str()), (SIG_ADDR, false, SIG_MODEL));
    // only the admin announces a key, with its published evidence; it counts a day later, until it is retired
    let ev = hex64(5);
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY + 2).build()); c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.into(), hex64(5), proof::cid_of_root(&hex64(5)), TXH.into()); }));
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 1, DAY + 2).build()); c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.into(), hex64(5), proof::cid_of_root(&hex64(6)), TXH.into()); }), "the CID must be the evidence's");
    testing_env!(ctx(admin(), 1, DAY + 2).build());
    c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.to_uppercase().replace("0X", "0x"), ev.clone(), proof::cid_of_root(&ev), TXH.into());
    let keys = c.enclave_keys(SIG_MODEL.into());
    assert_eq!((keys.len(), keys[0].address.as_str(), keys[0].active_from.0), (1, SIG_ADDR, DAY + 2 + proof::CONFIG_LOCK_NS));
    // announced but not yet in force: still not registered
    testing_env!(ctx(brain(), 0, DAY + 3).build());
    fresh_receipt();
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s2".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    assert!(!c.thought_check_of(id.clone()).unwrap().registered, "a key counts only a day after it is announced");
    testing_env!(ctx(brain(), 0, DAY * 2 + 2).build());
    fresh_receipt();
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s3".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    assert!(c.thought_check_of(id.clone()).unwrap().registered);
    // another key is not
    testing_env!(ctx(brain(), 0, DAY * 2 + 3).build());
    fresh_receipt();
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s4".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG_OTHER.into()));
    assert_eq!((c.thought_check_of(id.clone()).unwrap().signer.as_str(), c.thought_check_of(id.clone()).unwrap().registered), (SIG_OTHER_ADDR, false));
    // retired: it stops counting at once, and stays in the history
    testing_env!(ctx(admin(), 1, DAY * 2 + 4).build());
    c.retire_enclave_key(SIG_MODEL.into(), SIG_ADDR.into());
    testing_env!(ctx(brain(), 0, DAY * 2 + 5).build());
    fresh_receipt();
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), "chatcmpl-s5".into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(SIG.into()));
    assert!(!c.thought_check_of(id.clone()).unwrap().registered);
    assert_eq!(c.enclave_keys(SIG_MODEL.into())[0].retired_at, Some(U64(DAY * 2 + 4)));
    // and it can be announced again, waiting its day once more
    testing_env!(ctx(admin(), 1, DAY * 2 + 6).build());
    c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.into(), ev.clone(), proof::cid_of_root(&ev), TXH.into());
    assert_eq!(c.enclave_keys(SIG_MODEL.into()).len(), 2);
}

// ---------------------------------------------------------------- 5 Nov audit: replay, tier model, pocket mark, key yocto

/// The other signature ecrecover takes for the same text: s -> n - s, v flipped.
fn high_s_twin(sig: &str) -> String {
    const N: [u8; 32] = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41];
    let h = sig.strip_prefix("0x").unwrap();
    let mut b: Vec<u8> = (0..h.len()).step_by(2).map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap()).collect();
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let d = N[i] as i16 - b[32 + i] as i16 - borrow;
        borrow = if d < 0 { 1 } else { 0 };
        b[32 + i] = (d + if d < 0 { 256 } else { 0 }) as u8;
    }
    b[64] = if b[64] == 27 { 28 } else { 27 };
    format!("0x{}", proof::hex(&b))
}

fn charge_again(c: &mut Contract, id: &TokenId, sig: &str, chat: &str) {
    testing_env!(ctx(brain(), 0, DAY + 2).build());
    c.charge_inference(id.clone(), U128(L1), None, Some(SIG_REQ.into()), RECEIPT.into(), chat.into(), None, None, Some(SIG_MODEL.into()), Some(SIG_RESP.into()), Some(sig.into()));
}

#[test]
fn a_receipt_pays_once_from_a_bowl_and_its_storage_comes_from_the_charge() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    assert!(!c.receipt_charged(id.clone(), RECEIPT.into()));
    let before = c.treasury_balance().0;
    let used = env::storage_usage();
    think(&mut c, &id);
    assert!(c.receipt_charged(id.clone(), RECEIPT.into()));
    assert!(!c.receipt_charged(id.clone(), hex64(1)) && !c.receipt_charged(id.clone(), "nope".into()));
    let grew = (env::storage_usage() - used) as u128;
    assert!(grew >= 32, "the ring holds the receipt");
    assert!(c.treasury_balance().0 - before <= L1 - 32 * env::storage_byte_cost().as_yoctonear(), "the ring's storage comes out of the charge");
    // the same receipt again to the same pet, or with the high-s twin, or recovered to another key: refused
    let bowl = c.get_pet(id.clone()).unwrap().balance.0;
    let twin = high_s_twin(SIG);
    assert_eq!(proof::eth_signer(format!("{}:{}:{}", SIG_MODEL, SIG_REQ, SIG_RESP).as_bytes(), &twin).as_deref(), Some(SIG_ADDR), "ecrecover takes the twin too");
    assert!(panics(&mut c, |c| charge_again(c, &id, SIG, "chatcmpl-again")));
    assert!(panics(&mut c, |c| charge_again(c, &id, &twin, "chatcmpl-twin")));
    assert!(panics(&mut c, |c| charge_again(c, &id, SIG_OTHER, "chatcmpl-other-key")));
    assert_eq!(bowl, c.get_pet(id.clone()).unwrap().balance.0);
    assert_eq!(c.get_pet(id).unwrap().thoughts, 1);
}

#[test]
fn the_ring_keeps_a_pets_latest_receipts_and_is_paid_once() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think(&mut c, &id);
    // fill the ring with other receipts: the oldest falls out once there are more than RECENT_RECEIPTS
    for n in 0..proof::RECENT_RECEIPTS as u32 {
        let mut r = [0u8; 32];
        r[..4].copy_from_slice(&n.to_le_bytes());
        r[31] = 0xee;
        proof::note_charged(&id, r);
    }
    assert!(!c.receipt_charged(id.clone(), RECEIPT.into()), "the oldest receipt has left the ring");
    let full = env::storage_usage();
    let mut r = [0xabu8; 32];
    r[0] = 1;
    proof::note_charged(&id, r);
    assert_eq!(env::storage_usage(), full, "a full ring costs nothing more");
}

#[test]
fn a_receipt_on_another_pet_is_a_known_limit_of_the_ring() {
    // the ring is per bowl (Isaac's pick B, 5 Nov): copying a reply onto another pet needs the brain's key, is
    // bounded by the daily caps, and is as open as a reply the brain signs itself (recorded as unregistered)
    let mut c = setup();
    let a = mint_for(&mut c, alice(), NEAR);
    let b = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think(&mut c, &a);
    charge_again(&mut c, &b, SIG, "chatcmpl-b");
    assert_eq!(c.get_pet(b).unwrap().thoughts, 1);
}

#[test]
#[should_panic(expected = "The small tier thinks with Qwen/Qwen3.8-27B, but the enclave signed Qwen/Qwen3-Test")]
fn a_thought_signed_by_another_model_than_its_tiers_is_refused() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_prompts(vec![("model:small".into(), "Qwen/Qwen3.8-27B".into())]);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    think(&mut c, &id);
}

#[test]
fn the_signed_model_is_checked_against_the_thinkers_own_tier() {
    let mut c = setup();
    let small = mint_for(&mut c, alice(), NEAR);
    let big = mint_for(&mut c, bob(), NEAR);
    testing_env!(ctx(brain(), 0, DAY + 1).build());
    grant(&mut c, &big, 300);
    assert_eq!(c.get_pet(big.clone()).unwrap().level, 5);
    // no model named for a tier: any model the enclave signed is charged, as before
    think(&mut c, &big);
    let ts = env::block_timestamp();
    testing_env!(ctx(admin(), 1, ts).build());
    c.set_prompts(vec![("model:small".into(), SIG_MODEL.into()), ("model:medium".into(), "Qwen/Qwen3.6-35B-A3B-FP8".into())]);
    testing_env!(ctx(brain(), 0, ts + 1).build());
    think(&mut c, &small);
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, ts + 1).build()); think(c, &big); }), "the medium tier's model is not the one signed");
    testing_env!(ctx(admin(), 1, ts + 2).build());
    c.set_prompts(vec![("model:medium".into(), SIG_MODEL.into())]);
    testing_env!(ctx(brain(), 0, ts + 3).build());
    think(&mut c, &big);
    assert_eq!(c.get_pet(big).unwrap().thoughts, 2);
}

#[test]
fn a_rolled_back_signature_still_counts_for_the_buyer() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(home(), 0, DAY).build());
    let _ = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    let v = c.pocket_of(id.clone());
    assert_eq!((v.next_nonce, v.issued_below), (0, 1), "the count goes back, the mark of what the signer was sent does not");
    // the owner may sign nonce 0 again; a second failure leaves the mark where it was
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(home(), 0, DAY).build());
    let _ = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    assert_eq!(c.pocket_of(id.clone()).issued_below, 1);
    // sold: the buyer is told nonce 0 may carry the seller's signature, though next_nonce says 0
    testing_env!(ctx(alice(), 1, DAY).build());
    c.nft_transfer(bob(), id.clone(), None, None);
    let v = c.pocket_of(id.clone());
    assert_eq!((v.epoch, v.next_nonce, v.inherited_below, v.issued_below), (1, 0, 1, 1));
    // and a signature that came back counts in both, as before
    sign(&mut c, bob(), &id, 1, usdc_tx(0));
    sign(&mut c, bob(), &id, 1, usdc_tx(1));
    let v = c.pocket_of(id);
    assert_eq!((v.next_nonce, v.inherited_below, v.issued_below), (2, 1, 2));
}

#[test]
#[should_panic(expected = "This pet has a pocket on Base; it is not in the shelter")]
fn a_rolled_back_signature_keeps_the_pet_out_of_the_shelter() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(home(), 0, DAY).build());
    let _ = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    testing_env!(ctx(brain(), 0, 20 * DAY).build());
    c.fast_forward(id.clone(), 0, true);
    skip_days(&mut c, &id, 15);
    testing_env!(ctx(bob(), 0, 20 * DAY).build());
    assert!(!c.get_pet(id.clone()).unwrap().abandoned, "not shown as abandoned");
    assert!(c.shelter(None).is_empty(), "its pocket may hold a signature the signer answered late");
    testing_env!(ctx(bob(), NEAR / 5, 20 * DAY).build());
    c.adopt_abandoned(id);
}

#[test]
#[should_panic(expected = "This pet has a pocket on Base")]
fn a_rolled_back_signature_still_asks_retirement_to_give_up_the_pocket() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR / 5);
    sign(&mut c, alice(), &id, 0, usdc_tx(0));
    testing_env!(ctx(home(), 0, DAY).build());
    let _ = c.on_pocket_signed(id.clone(), U64(0), U64(1), Err(PromiseError::Failed));
    testing_env!(ctx(alice(), 1, DAY + 1).build());
    let _ = c.retire(id, None);
}

#[test]
fn announcing_or_retiring_an_enclave_key_takes_one_yocto() {
    let mut c = setup();
    let ev = hex64(5);
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).build()); c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.into(), ev.clone(), proof::cid_of_root(&ev), TXH.into()); }));
    assert!(c.enclave_keys(SIG_MODEL.into()).is_empty());
    testing_env!(ctx(admin(), 1, DAY).build());
    c.add_enclave_key(SIG_MODEL.into(), SIG_ADDR.into(), ev.clone(), proof::cid_of_root(&ev), TXH.into());
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY + 1).build()); c.retire_enclave_key(SIG_MODEL.into(), SIG_ADDR.into()); }));
    assert!(c.enclave_keys(SIG_MODEL.into())[0].retired_at.is_none());
    testing_env!(ctx(admin(), 1, DAY + 1).build());
    c.retire_enclave_key(SIG_MODEL.into(), SIG_ADDR.into());
    assert!(c.enclave_keys(SIG_MODEL.into())[0].retired_at.is_some());
}

// ---------------------------------------------------------------- 5 Nov audit: demo tools stay on testnet

/// A contract on the mainnet account, demo tools off, as pets.kibble.near runs.
fn mainnet_setup() -> Contract {
    testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build());
    Contract::new(Config { testnet_tools: false, ..config() })
}

#[test]
#[should_panic(expected = "Demo tools are for testnet only")]
fn a_mainnet_contract_cannot_start_with_demo_tools() {
    testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build());
    Contract::new(config());
}

#[test]
#[should_panic(expected = "Demo tools are for testnet only")]
fn the_admin_cannot_announce_demo_tools_on_mainnet() {
    let mut c = mainnet_setup();
    testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build());
    c.set_config(config());
}

/// A change announced before the rule (or slipped into the waiting slot some other way) is checked again
/// when anyone applies it, so it can't switch the tools on after its day.
#[test]
fn a_waiting_change_with_demo_tools_cannot_be_applied_on_mainnet() {
    let mut c = mainnet_setup();
    let mut next = proof::config_next();
    next.insert(0, (config(), 2 * DAY));
    next.flush();
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 0, 3 * DAY).current_account_id(mainnet()).build()); c.apply_config(); }));
    assert!(!c.get_config().testnet_tools);
    // the admin replaces it with a change that keeps them off, and that one applies
    testing_env!(ctx(admin(), 1, 3 * DAY).current_account_id(mainnet()).build());
    c.set_config(Config { testnet_tools: false, feed_fee_bps: 500, ..config() });
    testing_env!(ctx(alice(), 0, 4 * DAY).current_account_id(mainnet()).build());
    assert_eq!(c.apply_config().feed_fee_bps, 500);
    assert!(!c.get_config().testnet_tools);
}

/// Belt and braces: even with the flag true in state, the tools refuse on an account that isn't .testnet.
#[test]
fn the_demo_tools_refuse_on_mainnet_even_with_the_flag_on() {
    let mut c = mainnet_setup();
    c.config.testnet_tools = true;
    let id = mint_for(&mut c, alice(), NEAR);
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 0, DAY).current_account_id(mainnet()).build()); c.fast_forward(id.clone(), 3, false); }), "no skipping time");
    assert!(panics(&mut c, |c| { testing_env!(ctx(brain(), 0, DAY).current_account_id(mainnet()).build()); c.fast_forward(id.clone(), 0, true); }), "no draining a bowl");
    assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build()); c.set_savings_pool("mine.testnet".parse().unwrap()); }), "no pool of the admin's own making");
    let sepolia = PocketTx { chain_id: pocket::BASE_SEPOLIA_CHAIN_ID, ..usdc_tx(0) };
    assert!(panics(&mut c, |c| { testing_env!(ctx(alice(), 1, DAY).current_account_id(mainnet()).build()); let _ = c.pocket_sign(id.clone(), 0, sepolia.clone()); }), "no Base Sepolia");
    assert_eq!(c.get_pet(id).unwrap().balance.0, NEAR, "the bowl is untouched");
}

#[test]
#[should_panic(expected = "Demo tools are off")]
fn fast_forward_names_why_it_refuses_on_mainnet() {
    let mut c = mainnet_setup();
    c.config.testnet_tools = true;
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(admin(), 0, DAY).current_account_id(mainnet()).build());
    c.fast_forward(id, 1, false);
}

#[test]
#[should_panic(expected = "Savings go to a staking pool made by NEAR's pool factory")]
fn any_pool_stays_refused_on_mainnet_even_with_the_flag_on() {
    let mut c = mainnet_setup();
    c.config.testnet_tools = true;
    testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build());
    c.set_savings_pool("mine.testnet".parse().unwrap());
}

#[test]
#[should_panic(expected = "The pocket signs Base transactions only")]
fn base_sepolia_stays_refused_on_mainnet_even_with_the_flag_on() {
    let mut c = mainnet_setup();
    c.config.testnet_tools = true;
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY).current_account_id(mainnet()).build());
    let _ = c.pocket_sign(id, 0, PocketTx { chain_id: pocket::BASE_SEPOLIA_CHAIN_ID, ..usdc_tx(0) });
}

/// On a .testnet account nothing changes: the tools can be announced, applied and used.
#[test]
fn on_testnet_the_demo_tools_still_switch_on_and_work() {
    testing_env!(ctx(admin(), 1, DAY).build());
    let mut c = Contract::new(Config { testnet_tools: false, ..config() });
    c.set_config(config());
    testing_env!(ctx(alice(), 0, 2 * DAY).build());
    assert!(c.apply_config().testnet_tools);
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(admin(), 0, DAY).build());
    let v = c.fast_forward(id.clone(), 0, true);
    assert_eq!(v.balance.0, 0);
    assert_eq!(c.pantry_of(id).0, NEAR);
    testing_env!(ctx(admin(), 1, DAY).build());
    c.set_savings_pool("mine.testnet".parse().unwrap());
}

// ---------------------------------------------------------------- 5 Nov audit: the resolver's gas

/// The receiver hands the pet back: it comes home to its old owner with that owner's approvals, none
/// of the receiver's, no stud listing, and a pocket epoch past the one the receiver could sign with.
#[test]
fn a_pet_handed_back_through_transfer_call_comes_home_clean() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), NEAR / 100, DAY + 1).build());
    c.nft_approve(id.clone(), arena(), None);
    let before = c.nft_token(id.clone()).unwrap().approved_account_ids.unwrap();
    let e0 = c.pocket_of(id.clone()).epoch;
    testing_env!(ctx(alice(), 1, DAY + 10).build());
    let _ = c.nft_transfer_call(bob(), id.clone(), None, None, "".into());
    assert_eq!(c.nft_token(id.clone()).unwrap().owner_id, bob());
    assert!(c.nft_token(id.clone()).unwrap().approved_account_ids.unwrap().is_empty(), "the transfer clears approvals");
    assert_eq!(c.pocket_of(id.clone()).epoch, e0 + 1);
    // while it held the pet, the receiver approved a market of its own and listed it at stud
    testing_env!(ctx(bob(), NEAR / 100, DAY + 11).build());
    c.nft_approve(id.clone(), wrap(), None);
    c.studs.insert(id.clone(), NEAR / 10);
    testing_env!(
        ctx(home(), 0, DAY + 20).build(),
        near_sdk::test_vm_config(),
        near_sdk::RuntimeFeesConfig::test(),
        Default::default(),
        vec![near_sdk::PromiseResult::Successful(b"true".to_vec())]
    );
    assert!(!c.nft_resolve_transfer(alice(), bob(), id.clone(), Some(before.clone())), "false: the receiver did not keep it");
    let t = c.nft_token(id.clone()).unwrap();
    assert_eq!(t.owner_id, alice());
    assert_eq!(t.approved_account_ids.unwrap(), before, "the old owner's approvals are back, the receiver's gone");
    assert!(stud_fee(&c, &id).is_none(), "the receiver's stud listing is dropped");
    assert_eq!(c.pocket_of(id.clone()).epoch, e0 + 2, "a new epoch again on the way back");
    assert!(c.nft_tokens_for_owner(bob(), None, None).is_empty());
}

/// The resolver is scheduled with GAS_FOR_RESOLVE_TRANSFER (30 Tgas), not the standard's 5, and gets
/// none of the leftover gas; the receiver's call gets the rest.
#[test]
fn transfer_call_gives_the_resolver_thirty_tgas() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 10).prepaid_gas(Gas::from_tgas(100)).build());
    let _ = c.nft_transfer_call(bob(), id.clone(), None, None, "".into());
    let calls: Vec<(AccountId, String, Gas, u64)> = near_sdk::test_utils::get_created_receipts()
        .into_iter()
        .flat_map(|r| {
            let to = r.receiver_id.clone();
            r.actions.into_iter().filter_map(move |a| match a {
                near_sdk::mock::MockAction::FunctionCallWeight { method_name, prepaid_gas, gas_weight, .. } => {
                    Some((to.clone(), String::from_utf8(method_name).unwrap(), prepaid_gas, gas_weight.0))
                }
                _ => None,
            })
        })
        .collect();
    let on = calls.iter().find(|c| c.1 == "nft_on_transfer").expect("the receiver is called");
    assert_eq!((&on.0, on.3), (&bob(), 1), "the receiver gets the leftover gas");
    let back = calls.iter().find(|c| c.1 == "nft_resolve_transfer").expect("the resolver is scheduled");
    assert_eq!(back.0, home());
    assert!(back.2 >= Gas::from_tgas(30), "resolver gas {:?}", back.2);
    assert_eq!(back.3, 0, "and no share of the leftover");
}

#[test]
#[should_panic(expected = "Attach at least 60 Tgas")]
fn transfer_call_wants_gas_for_the_way_back() {
    let mut c = setup();
    let id = mint_for(&mut c, alice(), NEAR);
    testing_env!(ctx(alice(), 1, DAY + 10).prepaid_gas(Gas::from_tgas(50)).build());
    let _ = c.nft_transfer_call(bob(), id, None, None, "".into());
}

/// rNEAR (7 Nov): the admin may move savings to RHEA's liquid staking, that one account only, on mainnet too.
#[test]
fn savings_may_move_to_rnear_and_no_lookalike() {
    let mut c = mainnet_setup();
    testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build());
    c.set_savings_pool(savings::RNEAR_POOL.parse().unwrap());
    assert_eq!(c.savings_book().pool.as_str(), "lst.rhealab.near");
    for fake in ["lst.rhealab.near.evil.near", "xlst.rhealab.near", "evil.lst.rhealab.near", "lst.rhealab.testnet"] {
        assert!(panics(&mut c, |c| { testing_env!(ctx(admin(), 1, DAY).current_account_id(mainnet()).build()); c.set_savings_pool(fake.parse().unwrap()); }), "{fake}");
    }
}

/// The save's answer, as the pool sends it: a validator pool returns nothing, rNEAR the rNEAR it minted
/// (a JSON string). Both credit the jar; a failed stake gives the bowl its NEAR back.
fn saved_with(c: &mut Contract, id: &TokenId, amount: u128, answer: near_sdk::PromiseResult) -> bool {
    testing_env!(ctx(home(), 0, DAY).build(), near_sdk::test_vm_config(), near_sdk::RuntimeFeesConfig::test(), Default::default(), vec![answer]);
    c.on_saved(id.clone(), U128(amount))
}

#[test]
fn a_save_is_credited_whatever_the_pool_returns() {
    let mut c = setup();
    let a = mint_for(&mut c, alice(), 12 * NEAR);
    let bowl = c.get_pet(a.clone()).unwrap().balance.0;
    owner_call(&mut c, alice());
    let _ = c.save(a.clone(), U128(2 * NEAR));
    assert!(saved_with(&mut c, &a, 2 * NEAR, near_sdk::PromiseResult::Successful(b"\"1871950000000000000000000\"".to_vec())), "rNEAR's answer");
    assert_eq!(c.savings_of(a.clone()).principal.0, 2 * NEAR);
    assert!(c.savings_book_busy().is_none(), "not left busy");
    owner_call(&mut c, alice());
    let _ = c.save(a.clone(), U128(NEAR));
    assert!(saved_with(&mut c, &a, NEAR, near_sdk::PromiseResult::Successful(vec![])), "a validator pool's answer");
    assert_eq!(c.savings_of(a.clone()).principal.0, 3 * NEAR);
    owner_call(&mut c, alice());
    let _ = c.save(a.clone(), U128(NEAR));
    assert!(saved_with(&mut c, &a, NEAR, near_sdk::PromiseResult::Successful(vec![b'1'; 300])), "an answer too long to read is still a success");
    assert_eq!(c.savings_of(a.clone()).principal.0, 4 * NEAR);
    owner_call(&mut c, alice());
    let _ = c.save(a.clone(), U128(NEAR));
    assert!(!saved_with(&mut c, &a, NEAR, near_sdk::PromiseResult::Failed), "a failed stake");
    assert_eq!(c.savings_of(a.clone()).principal.0, 4 * NEAR);
    assert_eq!(c.get_pet(a.clone()).unwrap().balance.0, bowl - 4 * NEAR, "the failed NEAR is back in the bowl");
    assert!(c.savings_book_busy().is_none());
}

impl Contract {
    fn savings_book_busy(&self) -> Option<u64> { self.savings_book.busy_since }
}
