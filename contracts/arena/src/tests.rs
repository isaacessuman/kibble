use super::*;
use near_sdk::test_utils::{accounts, VMContextBuilder};
use near_sdk::testing_env;

const NEAR: u128 = 1_000_000_000_000_000_000_000_000;

fn admin() -> AccountId { accounts(0) }
fn pets() -> AccountId { accounts(1) }
fn brain() -> AccountId { accounts(2) }
fn alice() -> AccountId { accounts(3) }
fn bob() -> AccountId { accounts(4) }
fn arena_acct() -> AccountId { accounts(5) }

fn config() -> Config {
    Config { admin: admin(), pets: pets(), brain: brain(), referee_fee_bps: 500, job_fee_bps: 500, sale_fee_bps: 300 }
}

fn ctx(predecessor: AccountId, deposit: u128) -> VMContextBuilder {
    let mut b = VMContextBuilder::new();
    b.current_account_id(arena_acct())
        .signer_account_id(predecessor.clone())
        .predecessor_account_id(predecessor)
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .block_timestamp(1_000);
    b
}

/// accept_duel, then the ownership check coming back true, as the caller and time that were set
fn accept(c: &mut Contract, id: DuelId) {
    let (who, ts) = (env::predecessor_account_id(), env::block_timestamp());
    let _ = c.accept_duel(id, None);
    testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
    let _ = c.on_accept_checked(id, who.clone(), None, None, Ok(true));
    testing_env!(ctx(who, 0).block_timestamp(ts).build());
}

fn setup() -> Contract {
    testing_env!(ctx(admin(), 0).build());
    Contract::new(config())
}

// ----------------------------------------------------------------- duels

#[test]
fn duel_lifecycle_open_accept_settle() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    let d = c.get_duel(1).unwrap();
    assert_eq!(d.status, DuelStatus::Locking, "nothing can happen until the stake is locked");
    assert_eq!(d.owner_a, alice());
    // the pets contract locked the challenger's stake
    testing_env!(ctx(arena_acct(), 0).signer_account_id(alice()).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Open);
    assert_eq!(c.open_duels(None).len(), 1);
    // bob accepts and his stake locks
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, 1);
    testing_env!(ctx(arena_acct(), 0).signer_account_id(bob()).build());
    assert!(c.on_stake_locked(1, true, bob(), Ok(true)));
    let d = c.get_duel(1).unwrap();
    assert_eq!(d.status, DuelStatus::Accepted);
    assert_eq!(d.owner_b, Some(bob()));
    assert_eq!(c.open_duels(None).len(), 0);
    // the brain settles: A wins, referee pet 9
    testing_env!(ctx(brain(), 0).build());
    let r = c.settle_duel(1, "riddlehash".into(), Some("9".into()), Winner::A, "A named the candle".into());
    assert!(matches!(r, PromiseOrValue::Promise(_)));
    let d = c.get_duel(1).unwrap();
    assert_eq!(d.status, DuelStatus::Settled);
    assert_eq!(d.winner, Some(Winner::A));
    assert_eq!(d.referee.as_deref(), Some("9"));
    assert_eq!(c.duels_for_pet("1".into(), None).len(), 1);
}

#[test]
fn duel_is_cancelled_when_the_challenger_cannot_stake() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
    assert!(c.get_duel(1).is_none(), "a challenge that never locked leaves no record behind");
    assert!(c.duels_for_pet("1".into(), None).is_empty());
    // a failed promise counts as not locked too
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(!c.on_stake_locked(2, false, alice(), Err(PromiseError::Failed)));
    assert!(c.get_duel(2).is_none());
}

#[test]
#[should_panic(expected = "You cannot accept your own challenge")]
fn cannot_accept_own_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    accept(&mut c, 1);
}

#[test]
#[should_panic(expected = "Only the brain may call this")]
fn only_brain_settles() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_stake_locked(1, false, alice(), Ok(true));
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, 1);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_stake_locked(1, true, bob(), Ok(true));
    testing_env!(ctx(alice(), 0).build());
    let _ = c.settle_duel(1, "h".into(), None, Winner::A, "x".into());
}

#[test]
#[should_panic(expected = "Duel is not accepted")]
fn cannot_settle_an_open_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(brain(), 0).build());
    let _ = c.settle_duel(1, "h".into(), None, Winner::A, "x".into());
}

#[test]
fn challenger_can_cancel_an_open_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_duel(1);
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Cancelled);
}

#[test]
fn anyone_can_expire_a_challenge_nobody_accepted_in_two_days() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * DAY_NS).build());
    let _ = c.expire_duel(1);
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Cancelled);
    assert_eq!(c.open_duels(None).len(), 0);
}

#[test]
#[should_panic(expected = "The challenge is still fresh")]
fn a_fresh_challenge_cannot_be_expired() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * DAY_NS - 1).build());
    let _ = c.expire_duel(1);
}

#[test]
#[should_panic(expected = "Duel is not open")]
fn an_accepted_duel_cannot_be_expired() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, 1);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, true, bob(), Ok(true)));
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 3 * DAY_NS).build());
    let _ = c.expire_duel(1);
}

// ------------------------------------------------------------------ jobs

#[test]
fn job_lifecycle_post_apply_assign_deliver_accept() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    let job = c.post_job("naming".into(), "briefhash".into(), None);
    assert_eq!(job.status, JobStatus::Open);
    assert_eq!(job.bounty.0, NEAR / 4);
    // bob's pet 7 applies; ownership confirmed by the pets contract
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(1, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(1, "7".into(), Ok(true)));
    assert!(!c.on_apply_checked(1, "8".into(), Ok(false)), "a pet bob does not own is not added");
    assert_eq!(c.get_job(1).unwrap().applicants, vec!["7".to_string()]);
    // alice assigns, the brain delivers, alice accepts with a 5
    testing_env!(ctx(alice(), 0).build());
    c.assign(1, "7".into());
    assert_eq!(c.get_job(1).unwrap().status, JobStatus::Assigned);
    testing_env!(ctx(brain(), 0).build());
    c.deliver(1, "outhash".into());
    assert_eq!(c.get_job(1).unwrap().status, JobStatus::Delivered);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.accept(1, 5);
    let j = c.get_job(1).unwrap();
    assert_eq!(j.status, JobStatus::Accepted);
    assert_eq!(j.rating, Some(5));
    // the 5% fee is booked once the pets contract confirms the payment
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_credited(1, U128(NEAR / 4 * 500 / 10_000), Some(5), Ok(near_sdk::serde_json::json!({})));
    assert_eq!(c.fees_balance().0, NEAR / 4 * 500 / 10_000, "5% job fee kept");
    assert_eq!(c.jobs_by_status(JobStatus::Accepted, None).len(), 1);
}

#[test]
fn reject_allows_one_revision_then_refunds() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    c.post_job("writing".into(), "b".into(), None);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_apply_checked(1, "7".into(), Ok(true));
    testing_env!(ctx(alice(), 0).build());
    c.assign(1, "7".into());
    testing_env!(ctx(brain(), 0).build());
    c.deliver(1, "v1".into());
    testing_env!(ctx(alice(), 0).build());
    assert!(c.reject(1).is_none(), "first rejection asks for a revision");
    let j = c.get_job(1).unwrap();
    assert_eq!(j.status, JobStatus::Assigned);
    assert_eq!(j.revisions, 1);
    testing_env!(ctx(brain(), 0).build());
    c.deliver(1, "v2".into());
    testing_env!(ctx(alice(), 0).build());
    assert!(c.reject(1).is_some(), "second rejection refunds the poster");
    // the job is marked refunding at once, then cleared once the transfer is confirmed
    assert_eq!(c.get_job(1).unwrap().status, JobStatus::Refunded);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_refunded(1, JobStatus::Delivered, Ok(()));
    assert!(c.get_job(1).is_none());
}

#[test]
#[should_panic(expected = "Not your job")]
fn only_poster_assigns() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    c.post_job("summary".into(), "b".into(), None);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_apply_checked(1, "7".into(), Ok(true));
    testing_env!(ctx(bob(), 0).build());
    c.assign(1, "7".into());
}

#[test]
#[should_panic(expected = "Unknown job kind")]
fn job_kinds_are_fixed() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    c.post_job("hacking".into(), "b".into(), None);
}

// ---------------------------------------------------------------- market

#[test]
fn listing_via_approval_then_buy_pays_seller_minus_fee() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"2000000000000000000000000\"}".into());
    let l = c.get_listing("1".into()).unwrap();
    assert_eq!(l.seller, alice());
    assert_eq!(l.price.0, 2 * NEAR);
    assert_eq!(l.approval_id, 3);
    testing_env!(ctx(bob(), 2 * NEAR).build());
    let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
    assert!(c.get_listing("1".into()).is_none(), "listing is consumed on buy");
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_sold("1".into(), alice(), bob(), U128(2 * NEAR), U128(2 * NEAR), Some(300), Some(true), Ok(()));
    assert_eq!(c.fees_balance().0, 2 * NEAR * 300 / 10_000, "3% sale fee kept");
}

#[test]
fn failed_transfer_refunds_the_buyer_and_keeps_no_fee() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR).build());
    let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), None, Some(true), Err(PromiseError::Failed));
    assert_eq!(c.fees_balance().0, 0);
}

#[test]
#[should_panic(expected = "Only the pets contract")]
fn only_pets_contract_can_list() {
    let mut c = setup();
    testing_env!(ctx(bob(), 0).build());
    c.nft_on_approve("1".into(), bob(), 1, "{\"price\":\"1\"}".into());
}

#[test]
#[should_panic(expected = "Attach exactly the price")]
fn buy_needs_the_price() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR / 2).build());
    let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
}

#[test]
#[should_panic(expected = "The listing changed since you looked")]
fn a_buy_for_a_listing_made_again_since_is_refused() {
    // audit 27 Oct: the seller revokes, empties the pet, and lists it again at the same price while
    // the buyer's purchase is in flight; the buy names the listing it saw and is refused
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    c.nft_on_approve("1".into(), alice(), 4, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR).build());
    let _ = c.buy("1".into(), Some(3));
}

#[test]
#[should_panic(expected = "The listing changed since you looked")]
fn a_buy_must_name_the_listing() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR).build());
    let _ = c.buy("1".into(), None);
}

#[test]
fn seller_can_unlist() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(alice(), 0).build());
    c.unlist("1".into());
    assert!(c.get_listing("1".into()).is_none());
}


// ----------------------------------------------------------- audit of 22 Oct: duel races and storage

fn open_duel(c: &mut Contract) -> DuelId {
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    1
}

#[test]
#[should_panic(expected = "Duel is not open")]
fn cannot_cancel_while_the_stake_is_still_locking() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    // the lock callback has not arrived; cancelling now would unlock money that was never locked
    let _ = c.cancel_duel(1);
}

#[test]
#[should_panic(expected = "Duel is not open")]
fn cannot_accept_twice() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Accepting);
    accept(&mut c, id);
}

#[test]
#[should_panic(expected = "Duel is not open")]
fn cannot_cancel_while_an_accept_is_pending() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_duel(id);
}

#[test]
fn a_failed_accept_reopens_the_duel_without_an_opponent() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(!c.on_stake_locked(id, true, bob(), Ok(false)));
    let d = c.get_duel(id).unwrap();
    assert_eq!(d.status, DuelStatus::Open);
    assert_eq!(d.owner_b, None);
    assert_eq!(c.open_duels(None).len(), 1);
}

#[test]
fn the_accept_callback_records_the_caller_not_the_signer() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    // a relayer signed the transaction; the owner is whoever called accept_duel
    testing_env!(ctx(arena_acct(), 0).signer_account_id(admin()).build());
    assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
    assert_eq!(c.get_duel(id).unwrap().owner_b, Some(bob()));
}

#[test]
#[should_panic(expected = "Bad pet id")]
fn duels_refuse_pet_ids_that_are_not_token_ids() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("x".repeat(5000), "2".into(), U128(NEAR / 100), None);
}

#[test]
#[should_panic(expected = "Stake at least")]
fn duels_need_a_real_stake() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(1), None);
}

#[test]
fn an_assigned_job_nobody_delivered_can_be_cancelled_after_three_days() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(job.id, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    c.assign(job.id, "7".into());
    // too early
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 86_400_000_000_000).build());
        let _ = c.cancel_job(job.id);
    }));
    assert!(early.is_err(), "one day is too early");
    testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 3 * 86_400_000_000_000).build());
    let _ = c.cancel_job(job.id);
    // a failed refund keeps the escrow and the job; a confirmed one clears it
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_refunded(job.id, JobStatus::Assigned, Err(PromiseError::Failed));
    assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Assigned);
    c.on_refunded(job.id, JobStatus::Assigned, Ok(()));
    assert!(c.get_job(job.id).is_none());
}

#[test]
#[should_panic(expected = "basis points")]
fn fees_are_bounded() {
    let mut c = setup();
    testing_env!(ctx(admin(), 1).build());
    c.set_config(Config { referee_fee_bps: 20_000, ..config() });
}


// ----------------------------------------------------------- adversarial pass of 22 Oct

#[test]
fn a_cancelled_duel_is_cleared_once_the_stake_is_back() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_duel(id);
    assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Cancelled);
    assert!(c.open_duels(None).is_empty());
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_cancel_unlocked(id, Err(PromiseError::Failed));
    assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open, "the stake is still locked, so the challenge stands");
    assert_eq!(c.open_duels(None).len(), 1);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_duel(id);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_cancel_unlocked(id, Ok(()));
    assert!(c.get_duel(id).is_none());
    assert!(c.duels_for_pet("1".into(), None).is_empty());
}

#[test]
fn either_owner_can_draw_a_duel_the_referee_forgot_after_a_day() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 3_600_000_000_000).build());
        let _ = c.cancel_accepted(id);
    }));
    assert!(early.is_err(), "an hour is too early");
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 86_400_000_000_000).build());
    let _ = c.cancel_accepted(id);
    let d = c.get_duel(id).unwrap();
    assert_eq!(d.status, DuelStatus::Settled);
    assert_eq!(d.winner, Some(Winner::Draw));
}

#[test]
#[should_panic(expected = "Not your duel")]
fn a_stranger_cannot_draw_someone_elses_duel() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
    testing_env!(ctx(admin(), 0).block_timestamp(1_000 + 2 * 86_400_000_000_000).build());
    let _ = c.cancel_accepted(id);
}

fn delivered_job(c: &mut Contract) -> JobId {
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(job.id, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    c.assign(job.id, "7".into());
    testing_env!(ctx(brain(), 0).build());
    c.deliver(job.id, "out".into());
    job.id
}

#[test]
fn a_failed_payment_puts_the_job_back_to_delivered_and_returns_the_fee() {
    let mut c = setup();
    let id = delivered_job(&mut c);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.accept(id, 5);
    assert_eq!(c.get_job(id).unwrap().status, JobStatus::Accepted);
    // the fee is booked only once the pet is paid
    assert_eq!(c.fees_balance().0, 0);
    let fee = NEAR / 20 * 500 / 10_000;
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_credited(id, U128(fee), Some(5), Err(PromiseError::Failed));
    assert_eq!(c.get_job(id).unwrap().status, JobStatus::Delivered);
    assert_eq!(c.fees_balance().0, 0);
    // accepted again, and this time the payment lands: the fee is booked and the rating recorded
    testing_env!(ctx(alice(), 0).build());
    let _ = c.accept(id, 5);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(matches!(c.on_credited(id, U128(fee), Some(5), Ok(near_sdk::serde_json::json!({}))), PromiseOrValue::Promise(_)));
    assert_eq!(c.fees_balance().0, fee);
}

#[test]
fn a_poster_can_drop_an_applicant() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(job.id, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    c.remove_applicant(job.id, "7".into());
    assert!(c.get_job(job.id).unwrap().applicants.is_empty());
}

#[test]
fn the_worker_can_claim_an_ignored_job_after_a_week() {
    let mut c = setup();
    let id = delivered_job(&mut c);
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * 86_400_000_000_000).build());
        let _ = c.claim_job(id);
    }));
    assert!(early.is_err(), "two days is too early");
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 8 * 86_400_000_000_000).build());
    let _ = c.claim_job(id);
    testing_env!(ctx(arena_acct(), 0).build());
    // not the owner: nothing happens
    assert!(matches!(c.on_claim_checked(id, Ok(false)), PromiseOrValue::Value(false)));
    assert_eq!(c.get_job(id).unwrap().status, JobStatus::Delivered);
    // the owner: paid, unrated
    assert!(matches!(c.on_claim_checked(id, Ok(true)), PromiseOrValue::Promise(_)));
    let j = c.get_job(id).unwrap();
    assert_eq!(j.status, JobStatus::Accepted);
    assert_eq!(j.rating, None);
    let _ = c.on_credited(id, U128(NEAR / 20 * 500 / 10_000), None, Ok(near_sdk::serde_json::json!({})));
    assert!(c.fees_balance().0 > 0);
}

#[test]
fn open_duels_and_pet_history_come_from_the_indexes() {
    let mut c = setup();
    let id = open_duel(&mut c);
    assert_eq!(c.open_duels(None).iter().map(|d| d.id).collect::<Vec<_>>(), vec![id]);
    assert_eq!(c.duels_for_pet("2".into(), None).len(), 1);
    assert!(c.duels_for_pet("999".into(), None).is_empty());
    testing_env!(ctx(bob(), 0).build());
    accept(&mut c, id);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
    assert!(c.open_duels(None).is_empty(), "an accepted duel leaves the open index");
    assert_eq!(c.duels_for_pet("1".into(), None).len(), 1, "but stays in the pet's history");
}

#[test]
#[should_panic(expected = "Attach exactly the price")]
fn overpaying_for_a_pet_is_refused_rather_than_stranded() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR + 1).build());
    let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
}

#[test]
fn a_second_cancel_in_the_same_block_is_refused() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_job(job.id);
    assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Refunded);
    assert_eq!(c.owed().0, NEAR / 20, "the bounty still counts as owed while the transfer is in flight");
    let again = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_job(job.id);
    }));
    assert!(again.is_err(), "a refunding job cannot be refunded twice");
    // a failed transfer puts it back to open, so the poster can try again
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_refunded(job.id, JobStatus::Open, Err(PromiseError::Failed));
    assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Open);
}

#[test]
fn a_second_refunding_reject_is_refused() {
    let mut c = setup();
    let id = delivered_job(&mut c);
    testing_env!(ctx(alice(), 0).build());
    assert!(c.reject(id).is_none());
    testing_env!(ctx(brain(), 0).build());
    c.deliver(id, "v2".into());
    testing_env!(ctx(alice(), 0).build());
    assert!(c.reject(id).is_some());
    let again = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.reject(id);
    }));
    assert!(again.is_err());
}

#[test]
fn the_claim_week_counts_from_delivery_not_posting() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(job.id, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    c.assign(job.id, "7".into());
    // delivered on day 6: the poster still gets a full week
    testing_env!(ctx(brain(), 0).block_timestamp(1_000 + 6 * DAY_NS).build());
    c.deliver(job.id, "out".into());
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 8 * DAY_NS).build());
        let _ = c.claim_job(job.id);
    }));
    assert!(early.is_err(), "two days after delivery is too early");
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 13 * DAY_NS + 1).build());
    let _ = c.claim_job(job.id);
}

#[test]
fn the_stale_assignment_clock_counts_from_assignment() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into(), None);
    testing_env!(ctx(bob(), 0).build());
    let _ = c.apply(job.id, "7".into());
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
    // assigned on day 5: cancelling on day 6 would rob a worker who just started
    testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 5 * DAY_NS).build());
    c.assign(job.id, "7".into());
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 6 * DAY_NS).build());
        let _ = c.cancel_job(job.id);
    }));
    assert!(early.is_err());
    testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 8 * DAY_NS).build());
    let _ = c.cancel_job(job.id);
}

#[test]
fn the_draw_clock_counts_from_acceptance() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    // accepted after 36 hours: a draw 2 days after creation is only 12 hours after acceptance
    testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 36 * 3_600_000_000_000).build());
    accept(&mut c, 1);
    testing_env!(ctx(arena_acct(), 0).block_timestamp(1_000 + 36 * 3_600_000_000_000).build());
    assert!(c.on_stake_locked(1, true, bob(), Ok(true)));
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 2 * DAY_NS).build());
        let _ = c.cancel_accepted(1);
    }));
    assert!(early.is_err());
    testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 3 * DAY_NS).build());
    let _ = c.cancel_accepted(1);
}

#[test]
#[should_panic(expected = "at least 0.01 NEAR")]
fn a_bounty_below_the_floor_is_refused() {
    let _c = setup();
    let mut c = _c;
    testing_env!(ctx(alice(), NEAR / 1000).build());
    let _ = c.post_job("naming".into(), "h".into(), None);
}

#[test]
fn a_strangers_accept_never_holds_the_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    // a stranger accepts: the duel stays open while ownership is checked, and stays open after the "no"
    testing_env!(ctx(accounts(1), 0).build());
    let _ = c.accept_duel(1, None);
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Open);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(matches!(c.on_accept_checked(1, accounts(1), None, None, Ok(false)), PromiseOrValue::Value(false)));
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Open);
    assert_eq!(c.get_duel(1).unwrap().owner_b, None);
    // the real owner gets through
    assert!(matches!(c.on_accept_checked(1, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Accepting);
}

// ------------------------------------------------------------- the 25 Oct audit

#[test]
fn a_challenge_that_never_locked_leaves_no_index_behind() {
    let mut c = setup();
    let before = env::storage_usage();
    for i in 0..5u64 {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("99999991".into(), "99999992".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(i + 1, false, alice(), Ok(false)));
    }
    assert!(c.duels_by_pet.get(&"99999991".to_string()).is_none() && c.duels_by_pet.get(&"99999992".to_string()).is_none());
    c.duels_by_pet.flush();
    c.duels.flush();
    assert!(env::storage_usage() <= before + 16, "nothing left behind but the id counter: {} -> {}", before, env::storage_usage());
}

#[test]
#[should_panic(expected = "three open challenges")]
fn a_pet_has_at_most_three_open_challenges() {
    let mut c = setup();
    for i in 0..4u64 {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), format!("{}", i + 2), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(i + 1, false, alice(), Ok(true)));
    }
}

#[test]
fn a_cancelled_duel_is_cleared_at_once() {
    let mut c = setup();
    let id = open_duel(&mut c);
    testing_env!(ctx(alice(), 0).build());
    let _ = c.cancel_duel(id);
    testing_env!(ctx(arena_acct(), 0).build());
    c.on_cancel_unlocked(id, Ok(()));
    // a cancel clears it at once (a settled one can be cleared by anyone after 30 days: prune_duel)
    assert!(c.get_duel(id).is_none());
}

#[test]
#[should_panic(expected = "can't hire your own pet")]
fn a_poster_cannot_hire_their_own_pet() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    c.post_job("naming".into(), "briefhash".into(), None);
    let _ = c.apply(1, "7".into());
}

// ------------------------------------------------------------- the 26 Oct audit (A3, A5-A9)
// The proofs of the findings, turned round: each now shows the fix holds.

mod audit_fixes {
    use super::*;
    use near_sdk::mock::MockAction;
    use near_sdk::test_utils::get_created_receipts;
    use near_sdk::{PromiseResult, RuntimeFeesConfig};

    /// The calls this receipt made: (receiver, method, args as text, deposit, raw args).
    fn calls() -> Vec<(String, String, String, u128, Vec<u8>)> {
        get_created_receipts()
            .into_iter()
            .flat_map(|r| {
                let to = r.receiver_id.to_string();
                r.actions.into_iter().filter_map(move |a| match a {
                    MockAction::FunctionCallWeight { method_name, args, attached_deposit, .. } => {
                        Some((to.clone(), String::from_utf8(method_name).unwrap(), String::from_utf8_lossy(&args).into_owned(), attached_deposit.as_yoctonear(), args))
                    }
                    MockAction::Transfer { deposit, .. } => Some((to.clone(), "transfer".into(), String::new(), deposit.as_yoctonear(), vec![])),
                    _ => None,
                })
            })
            .collect()
    }
    fn method(name: &str) -> Vec<(String, String, String, u128, Vec<u8>)> {
        calls().into_iter().filter(|c| c.1 == name).collect()
    }
    /// The arena running a callback that sees these promise results.
    fn callback(ts: u64, results: Vec<PromiseResult>) {
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
    }
    fn ok() -> PromiseResult {
        PromiseResult::Successful(vec![])
    }

    /// An accepted duel between pets 1 (alice) and 2 (bob), accepted at `ts`.
    fn accepted_duel(c: &mut Contract, ts: u64) -> DuelId {
        let id = open_duel(c);
        testing_env!(ctx(bob(), 0).block_timestamp(ts).build());
        accept(c, id);
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        id
    }

    fn settle_a_wins(c: &mut Contract, id: DuelId, ts: u64) -> Vec<Leg> {
        testing_env!(ctx(brain(), 0).block_timestamp(ts).build());
        let _ = c.settle_duel(id, "h".into(), None, Winner::A, "won".into());
        let cb = method("on_legs");
        assert_eq!(cb.len(), 1, "one callback reads every leg");
        let (_, legs): (DuelId, Vec<Leg>) = near_sdk::borsh::from_slice(&cb[0].4).unwrap();
        legs
    }

    // ---- A6: open-challenge caps hold for creates that land before their callbacks

    #[test]
    fn batched_creates_are_refused_past_the_cap() {
        let mut c = setup();
        testing_env!(ctx(alice(), 0).build());
        // three different targets: two at the same pet is the per-pair cap (round 3, A13)
        for t in ["2", "4", "5"] {
            let _ = c.create_duel("1".into(), t.into(), U128(NEAR / 100), None);
        }
        let fourth = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        }));
        assert!(fourth.is_err(), "the fourth create in the same block is refused, before any lock landed");
        // ten challengers at one pet, then the eleventh is refused
        for i in 0..10 {
            // a fresh transaction each (one call's gas can't schedule fourteen creates' checks)
            testing_env!(ctx(alice(), 0).build());
            let _ = c.create_duel(format!("{}", 100 + i), "3".into(), U128(NEAR / 100), None);
        }
        let eleventh = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.create_duel("200".into(), "3".into(), U128(NEAR / 100), None);
        }));
        assert!(eleventh.is_err(), "pet 3 has ten challenges waiting");
    }

    #[test]
    fn every_way_a_challenge_ends_gives_its_slot_back() {
        let mut c = setup();
        let count = || (open_count(StorageKey::OpenByPet, &"1".to_string()), open_count(StorageKey::OpenAtPet, &"2".to_string()));
        // lock failure
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        assert_eq!(count(), (1, 1), "counted from create_duel, while still locking");
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
        assert_eq!(count(), (0, 0));
        // cancel: the slot comes back only once the stake is unlocked
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(2, false, alice(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(2);
        assert_eq!(count(), (1, 1));
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(2, Err(PromiseError::Failed));
        assert_eq!(count(), (1, 1), "a failed unlock leaves it open, still counted");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(2);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(2, Ok(()));
        assert_eq!(count(), (0, 0));
        // accept (a failed accept keeps it counted)
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(3, false, alice(), Ok(true)));
        testing_env!(ctx(bob(), 0).build());
        accept(&mut c, 3);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(3, true, bob(), Ok(false)));
        assert_eq!(count(), (1, 1));
        testing_env!(ctx(bob(), 0).build());
        accept(&mut c, 3);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(3, true, bob(), Ok(true)));
        assert_eq!(count(), (0, 0));
        // expire
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(4, false, alice(), Ok(true)));
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * DAY_NS).build());
        let _ = c.expire_duel(4);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(4, Ok(()));
        assert_eq!(count(), (0, 0));
        // decline
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(5, false, alice(), Ok(true)));
        assert!(matches!(c.on_decline_checked(5, bob(), Ok(true)), PromiseOrValue::Promise(_)));
        c.on_cancel_unlocked(5, Ok(()));
        assert_eq!(count(), (0, 0));
        assert!(c.duels_by_pet.get(&"1".to_string()).map(|l| l.len()).unwrap_or(0) == 1, "only the accepted duel stays in the history");
    }

    // ---- A5: nothing is pruned while its money is moving

    #[test]
    fn prune_waits_for_an_inflight_credit() {
        let mut c = setup();
        let id = delivered_job(&mut c);
        let t = 1_000 + 31 * DAY_NS;
        testing_env!(ctx(alice(), 0).block_timestamp(t).build());
        let _ = c.accept(id, 5);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(t).build());
            c.prune_job(id);
        }));
        assert!(r.is_err(), "the credit is still in flight");
        assert!(c.prunable_jobs(None, None).ids.is_empty());
        // the credit fails (the worker retired): the job is back to delivered, bounty owed again
        testing_env!(ctx(arena_acct(), 0).block_timestamp(t).build());
        let _ = c.on_credited(id, U128(NEAR / 20 * 500 / 10_000), Some(5), Err(PromiseError::Failed));
        assert_eq!(c.get_job(id).unwrap().status, JobStatus::Delivered);
        assert_eq!(c.owed().0, NEAR / 20);
    }

    #[test]
    fn prune_waits_for_an_inflight_refund() {
        let mut c = setup();
        testing_env!(ctx(alice(), NEAR / 20).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        let t = 1_000 + 31 * DAY_NS;
        testing_env!(ctx(alice(), 0).block_timestamp(t).build());
        let _ = c.cancel_job(job.id);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(t).build());
            c.prune_job(job.id);
        }));
        assert!(r.is_err());
        testing_env!(ctx(arena_acct(), 0).block_timestamp(t).build());
        c.on_refunded(job.id, JobStatus::Open, Err(PromiseError::Failed));
        assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Open, "the failed refund can be tried again");
    }

    #[test]
    fn prune_waits_for_an_inflight_cancel() {
        let mut c = setup();
        let id = open_duel(&mut c);
        // a pre-upgrade cancelled record would be prunable by age; while its unlock is moving it is not
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + 31 * DAY_NS).build());
        let _ = c.cancel_duel(id);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 31 * DAY_NS).build());
            c.prune_duel(id);
        }));
        assert!(r.is_err());
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Err(PromiseError::Failed));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
    }

    // ---- A8: late accepts, and the prune clock

    #[test]
    #[should_panic(expected = "This challenge has expired")]
    fn an_expired_challenge_cannot_be_accepted() {
        let mut c = setup();
        let id = open_duel(&mut c);
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * DAY_NS).build());
        let _ = c.accept_duel(id, None);
    }

    #[test]
    fn a_settled_duel_is_kept_30_days_after_it_settles() {
        let mut c = setup();
        // accepted (within its two days) and settled on day 31 of its life
        let id = accepted_duel(&mut c, 1_000 + DAY_NS);
        let t = 1_000 + 31 * DAY_NS;
        let _ = settle_a_wins(&mut c, id, t);
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(t + 1).build());
            c.prune_duel(id);
        }));
        assert!(early.is_err(), "in flight");
        callback(t, vec![ok(), ok(), ok(), ok()]);
        c.on_legs(id, vec![]);
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(t + 29 * DAY_NS).build());
            c.prune_duel(id);
        }));
        assert!(early.is_err(), "29 days after settling is too early, however old the duel");
        testing_env!(ctx(bob(), 0).block_timestamp(t + 30 * DAY_NS + 1).build());
        assert_eq!(c.prunable_duels(None, None).ids, vec![id]);
        c.prune_duel(id);
        assert!(c.get_duel(id).is_none());
        assert!(c.prunable_duels(None, None).ids.is_empty());
    }

    #[test]
    fn a_job_is_kept_30_days_after_it_is_paid() {
        let mut c = setup();
        let id = delivered_job(&mut c);
        let t = 1_000 + 40 * DAY_NS;
        testing_env!(ctx(alice(), 0).block_timestamp(t).build());
        let _ = c.accept(id, 4);
        testing_env!(ctx(arena_acct(), 0).block_timestamp(t).build());
        let _ = c.on_credited(id, U128(NEAR / 20 * 500 / 10_000), Some(4), Ok(near_sdk::serde_json::json!({})));
        testing_env!(ctx(bob(), 0).block_timestamp(t + DAY_NS).build());
        assert!(c.prunable_jobs(None, None).ids.is_empty(), "paid a day ago");
        testing_env!(ctx(bob(), 0).block_timestamp(t + 30 * DAY_NS + 1).build());
        assert_eq!(c.prunable_jobs(None, None).ids, vec![id]);
        c.prune_job(id);
        assert!(c.get_job(id).is_none());
    }

    #[test]
    #[should_panic(expected = "Duel is not accepted")]
    fn no_double_settlement_after_cancel_accepted() {
        let mut c = setup();
        let id = accepted_duel(&mut c, 1_000);
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.cancel_accepted(id);
        testing_env!(ctx(brain(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.settle_duel(id, "h".into(), None, Winner::B, "late".into());
    }

    // ---- A7: fees fixed at creation

    #[test]
    fn a_job_pays_the_fee_it_was_posted_under() {
        let mut c = setup();
        let id = delivered_job(&mut c); // 0.05 NEAR at 5%
        testing_env!(ctx(admin(), 1).build());
        c.set_config(Config { job_fee_bps: 5_000, ..config() });
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(id, 5);
        let credit = method("credit");
        assert_eq!(credit.len(), 1);
        assert_eq!(credit[0].3, NEAR / 20 - NEAR / 20 * 500 / 10_000, "95% of the bounty, not 50%");
    }

    #[test]
    fn a_duel_pays_the_fee_it_was_made_under() {
        let mut c = setup();
        let id = accepted_duel(&mut c, 1_000);
        testing_env!(ctx(admin(), 1).build());
        c.set_config(Config { referee_fee_bps: 5_000, ..config() });
        let legs = settle_a_wins(&mut c, id, 1_000);
        let fee = NEAR / 100 * 500 / 10_000;
        assert_eq!(legs[1].amount.0, NEAR / 100 - fee);
        assert_eq!(legs[2].amount.0, fee);
    }

    #[test]
    fn a_sale_pays_the_fee_it_was_listed_under() {
        let mut c = setup();
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(admin(), 1).build());
        c.set_config(Config { sale_fee_bps: 5_000, ..config() });
        testing_env!(ctx(bob(), NEAR).build());
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
        let cb = method("on_sold");
        assert!(cb[0].2.contains("\"fee_bps\":300"), "the 3% listed under rides with the sale: {}", cb[0].2);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        assert_eq!(c.fees_balance().0, NEAR * 300 / 10_000);
        assert_eq!(method("transfer")[0].3, NEAR - NEAR * 300 / 10_000);
    }

    // ---- A3: failed payout legs are kept and can be retried, once

    #[test]
    fn a_failed_settlement_leg_is_owed_and_retried_at_most_once() {
        let mut c = setup();
        let id = accepted_duel(&mut c, 1_000);
        let legs = settle_a_wins(&mut c, id, 1_000);
        assert_eq!(legs.len(), 3);
        // the winner's prize leg fails on the pets contract; the rest land
        callback(1_000, vec![ok(), PromiseResult::Failed, ok(), ok()]);
        c.on_legs(id, legs.clone());
        let owed = c.owed_legs(None, None);
        assert_eq!(owed.len(), 1);
        let (leg_id, leg) = owed[0].clone();
        assert_eq!(leg.duel_id, id);
        assert_eq!(leg.from_pet, "2");
        assert_eq!(leg.amount.0, NEAR / 100 - NEAR / 100 * 500 / 10_000);
        assert!(matches!(&leg.to, Some(PayTo::Pet { pet_id, .. }) if pet_id == "1"));
        // anyone retries it: the leg leaves the list while it is sent, so a second retry is refused
        testing_env!(ctx(accounts(1), 0).build());
        let _ = c.retry_leg(leg_id);
        assert_eq!(method("pay_from_locked").len(), 1);
        assert!(c.owed_leg(leg_id).is_none());
        let twice = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).build());
            let _ = c.retry_leg(leg_id);
        }));
        assert!(twice.is_err(), "No such owed leg");
        // it fails again: back on the list; then it lands and is gone for good
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_leg_retried(leg_id, leg.clone(), Err(PromiseError::Failed)));
        assert!(c.owed_leg(leg_id).is_some());
        testing_env!(ctx(bob(), 0).build());
        let _ = c.retry_leg(leg_id);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_leg_retried(leg_id, leg, Ok(())));
        assert!(c.owed_legs(None, None).is_empty());
    }

    #[test]
    fn a_failed_draw_leg_is_owed_too() {
        let mut c = setup();
        let id = accepted_duel(&mut c, 1_000);
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(method("unlock").len(), 2);
        let legs: Vec<Leg> = vec![
            Leg { duel_id: id, what: "draw: stake back".into(), from_pet: "1".into(), amount: U128(NEAR / 100), to: None },
            Leg { duel_id: id, what: "draw: stake back".into(), from_pet: "2".into(), amount: U128(NEAR / 100), to: None },
        ];
        callback(1_000 + DAY_NS, vec![PromiseResult::Failed, ok()]);
        c.on_legs(id, legs);
        let owed = c.owed_legs(None, None);
        assert_eq!(owed.len(), 1);
        assert_eq!(owed[0].1.from_pet, "1");
        assert!(owed[0].1.to.is_none(), "an unlock back into pet 1's own bowl");
    }

    #[test]
    fn a_failed_seller_payment_is_owed_and_withdrawable() {
        let mut c = setup();
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(bob(), NEAR).build());
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "1").map(|l| l.approval_id); c.buy("1".into(), a) };
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        assert_eq!(method("on_paid").len(), 1, "the seller's pay is checked");
        let pay = NEAR - NEAR * 300 / 10_000;
        assert!(!c.on_paid(alice(), U128(pay), Err(PromiseError::Failed)));
        assert_eq!(c.owed_to(alice()).0, pay);
        assert_eq!(c.owed().0, pay + NEAR * 300 / 10_000, "owed() counts it, with the fee");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.withdraw_owed();
        assert_eq!(method("transfer")[0].3, pay);
        assert_eq!(c.owed_to(alice()).0, 0);
        assert_eq!(c.owed().0, NEAR * 300 / 10_000);
        let again = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(alice(), 0).build());
            let _ = c.withdraw_owed();
        }));
        assert!(again.is_err(), "nothing is owed any more");
    }

    #[test]
    fn a_failed_buyer_refund_is_owed() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), None, Some(true), Err(PromiseError::Failed));
        assert_eq!(method("transfer")[0].3, NEAR);
        assert!(!c.on_paid(bob(), U128(NEAR), Err(PromiseError::Failed)));
        assert_eq!(c.owed_to(bob()).0, NEAR);
    }

    #[test]
    fn a_failed_fee_withdrawal_is_owed_to_the_admin() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        let fee = NEAR * 300 / 10_000;
        testing_env!(ctx(admin(), 1).build());
        let _ = c.withdraw_fees(U128(fee));
        assert_eq!(c.fees_balance().0, 0);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_paid(admin(), U128(fee), Err(PromiseError::Failed));
        assert_eq!(c.owed_to(admin()).0, fee);
    }

    // ---- solvency: no transfer leaves the arena short of its storage and what it owes

    #[test]
    #[should_panic(expected = "would not cover what it owes")]
    fn a_fee_withdrawal_that_would_leave_the_arena_short_is_refused() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        // the balance only just covers the storage stake
        let storage = env::storage_usage() as u128 * env::storage_byte_cost().as_yoctonear();
        testing_env!(ctx(admin(), 1).account_balance(NearToken::from_yoctonear(storage + NEAR / 1000)).build());
        let _ = c.withdraw_fees(U128(NEAR * 300 / 10_000));
    }

    #[test]
    fn a_payout_the_arena_cannot_cover_is_held_as_owed_not_lost() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).account_balance(NearToken::from_yoctonear(1)).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        assert!(method("transfer").is_empty(), "no transfer when the arena is short");
        assert_eq!(c.owed_to(alice()).0, NEAR - NEAR * 300 / 10_000);
    }

    #[test]
    #[should_panic(expected = "would not cover what it owes")]
    fn a_refund_that_would_leave_the_arena_short_is_refused() {
        let mut c = setup();
        testing_env!(ctx(alice(), NEAR / 20).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        testing_env!(ctx(alice(), 0).account_balance(NearToken::from_yoctonear(NEAR / 20)).build());
        let _ = c.cancel_job(job.id);
    }

    // ---- A9: stuck duels and declines

    #[test]
    fn a_duel_stuck_locking_is_dropped_without_unlocking_anything() {
        let mut c = setup();
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(admin(), 1).block_timestamp(1_000 + DAY_NS - 1).build());
            let _ = c.unstick_duel(1);
        }));
        assert!(early.is_err(), "give the callback a day");
        let stranger = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 1).block_timestamp(1_000 + DAY_NS).build());
            let _ = c.unstick_duel(1);
        }));
        assert!(stranger.is_err(), "admin only");
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + DAY_NS).build());
        assert!(matches!(c.unstick_duel(1), PromiseOrValue::Value(false)));
        assert!(method("unlock").is_empty(), "the challenger's lock never reported, so nothing is unlocked");
        assert!(c.get_duel(1).is_none());
        assert_eq!(open_count(StorageKey::OpenByPet, &"1".to_string()), 0);
    }

    #[test]
    fn a_duel_stuck_accepting_unlocks_only_the_challengers_stake() {
        let mut c = setup();
        let id = open_duel(&mut c);
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + DAY_NS).build());
        accept(&mut c, id);
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Accepting);
        // the day counts from the accept, not from the challenge
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(admin(), 1).block_timestamp(1_000 + 2 * DAY_NS - 1).build());
            let _ = c.unstick_duel(id);
        }));
        assert!(early.is_err());
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + 2 * DAY_NS).build());
        let _ = c.unstick_duel(id);
        let unlocks = method("unlock");
        assert_eq!(unlocks.len(), 1);
        assert!(unlocks[0].2.contains("\"pet_id\":\"1\""), "pet 1's stake only: {}", unlocks[0].2);
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.status, DuelStatus::Cancelled);
        assert_eq!(d.owner_b, None);
        // a second unstick, a late accept callback or a cancel all find the wrong status
        let again = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(admin(), 1).block_timestamp(1_000 + 2 * DAY_NS).build());
            let _ = c.unstick_duel(id);
        }));
        assert!(again.is_err());
        let late = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(arena_acct(), 0).build());
            c.on_stake_locked(id, true, bob(), Ok(true));
        }));
        assert!(late.is_err());
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Ok(()));
        assert!(c.get_duel(id).is_none());
    }

    #[test]
    #[should_panic(expected = "Duel is not stuck")]
    fn an_open_duel_is_not_stuck() {
        let mut c = setup();
        let id = open_duel(&mut c);
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + 5 * DAY_NS).build());
        let _ = c.unstick_duel(id);
    }

    #[test]
    fn the_challenged_owner_can_decline() {
        let mut c = setup();
        let id = open_duel(&mut c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.decline_duel(id);
        assert_eq!(method("is_owner").len(), 1, "ownership is checked on the pets contract");
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open, "nothing changes until it answers");
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(matches!(c.on_decline_checked(id, accounts(1), Ok(false)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open, "a stranger can't decline");
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(matches!(c.on_decline_checked(id, bob(), Ok(true)), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Cancelled);
        assert!(method("unlock")[0].2.contains("\"pet_id\":\"1\""));
        c.on_cancel_unlocked(id, Ok(()));
        assert!(c.get_duel(id).is_none());
        assert!(c.open_duels(None).is_empty());
    }
}

// ------------------------------------------------------------- the 26 Oct audit, round 3 (A10-A13, A15)
// The round-3 proofs, turned round: each now shows the fix holds.

mod r3 {
    use super::*;
    use near_sdk::mock::MockAction;
    use near_sdk::test_utils::get_created_receipts;
    use near_sdk::{PromiseResult, RuntimeFeesConfig};

    // live numbers read from RPC (arena.kibble.near, block 221624878)
    const LIVE_BALANCE: u128 = 3_503_872_505_836_507_799_999_999;
    const LIVE_STORAGE: u64 = 347_250;
    const BYTE: u128 = 10_000_000_000_000_000_000;

    fn live(pred: AccountId, ts: u64, storage: u64) -> VMContextBuilder {
        let mut b = ctx(pred, 0);
        b.block_timestamp(ts).account_balance(NearToken::from_yoctonear(LIVE_BALANCE)).storage_usage(storage);
        b
    }
    /// The methods this receipt called on other contracts.
    fn methods() -> Vec<(String, String)> {
        get_created_receipts()
            .into_iter()
            .flat_map(|r| {
                let args = r.actions.iter().filter_map(|a| match a {
                    MockAction::FunctionCallWeight { method_name, args, .. } => Some((String::from_utf8(method_name.clone()).unwrap(), String::from_utf8_lossy(args).into_owned())),
                    _ => None,
                });
                args.collect::<Vec<_>>()
            })
            .collect()
    }
    fn called(name: &str) -> bool {
        methods().iter().any(|m| m.0 == name)
    }
    /// The arena running a callback that sees this one promise result.
    fn callback_with(result: PromiseResult) {
        testing_env!(ctx(arena_acct(), 0).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), vec![result]);
    }
    fn counts(a: &str, b: &str) -> (u32, u32, u32, u128) {
        let (a, b) = (a.to_string(), b.to_string());
        (open_count(StorageKey::OpenByPet, &a), open_count(StorageKey::OpenAtPet, &b), open_count(StorageKey::OpenPair, &pair(&a, &b)), total(T_OPEN_ALL))
    }
    /// The bounties owed by status, the way owed() used to add them up.
    fn scan(c: &Contract) -> u128 {
        c.jobs.iter().filter(|(_, j)| matches!(j.status, JobStatus::Open | JobStatus::Assigned | JobStatus::Delivered | JobStatus::Refunded)).map(|(_, j)| j.bounty.0).sum()
    }

    // ---- A11: claim_job no longer counts the bounty twice

    /// Live job 2: 0.02 NEAR, delivered. The worker's claim now goes through, as the poster's accept does.
    #[test]
    fn r3_claim_job_pays_on_live_numbers() {
        let mut c = setup();
        testing_env!(ctx(alice(), 2 * NEAR / 100).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        c.assign(job.id, "7".into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        let ts = 1_000 + 8 * DAY_NS;
        assert_eq!(c.owed().0, 2 * NEAR / 100);
        assert!(LIVE_BALANCE > LIVE_STORAGE as u128 * BYTE + c.owed().0, "the arena is solvent");
        testing_env!(live(arena_acct(), ts, LIVE_STORAGE).build());
        assert!(matches!(c.on_claim_checked(job.id, Ok(true)), PromiseOrValue::Promise(_)), "claim pays");
        assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Accepted);
        assert_eq!(c.owed().0, 0, "the bounty left escrow with the credit");
    }

    // ---- A10 (a): a challenge at a pet that does not exist is dropped before any stake locks

    #[test]
    fn r3_a_challenge_at_a_pet_that_does_not_exist_leaves_nothing() {
        let mut c = setup();
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "99999999999".into(), U128(NEAR / 100), None);
        assert!(called("nft_token") && !called("lock_stake_for"), "the target is checked first, nothing is locked yet");
        assert_eq!(counts("1", "99999999999"), (1, 1, 1, 1));
        callback_with(PromiseResult::Successful(b"null".to_vec()));
        assert!(matches!(c.on_target_checked(1, alice()), PromiseOrValue::Value(false)));
        assert!(!called("lock_stake_for"));
        assert!(c.get_duel(1).is_none());
        assert_eq!(counts("1", "99999999999"), (0, 0, 0, 0));
        assert!(c.duels_by_pet.get(&"99999999999".to_string()).is_none());
        assert!(!in_flight(StorageKey::DuelFee, 1) && !in_flight(StorageKey::BusySince, 1), "no side record left behind");
        // a failed check drops it too
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "99999999999".into(), U128(NEAR / 100), None);
        callback_with(PromiseResult::Failed);
        assert!(matches!(c.on_target_checked(2, alice()), PromiseOrValue::Value(false)));
        assert!(c.get_duel(2).is_none());
        // a real pet: the challenger's stake is locked next, and the duel opens as before
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        callback_with(PromiseResult::Successful(br#"{"token_id":"2","owner_id":"bob.near","metadata":{}}"#.to_vec()));
        assert!(matches!(c.on_target_checked(3, alice()), PromiseOrValue::Promise(_)));
        let lock = methods().into_iter().find(|m| m.0 == "lock_stake_for").expect("lock");
        assert!(lock.1.contains("\"pet_id\":\"1\""), "{}", lock.1);
        assert_eq!(c.get_duel(3).unwrap().status, DuelStatus::Locking);
        assert!(c.on_stake_locked(3, false, alice(), Ok(true)));
        assert_eq!(c.get_duel(3).unwrap().status, DuelStatus::Open);
        // a late check for a duel that was unstuck meanwhile does nothing
        callback_with(PromiseResult::Successful(b"null".to_vec()));
        assert!(matches!(c.on_target_checked(3, alice()), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(3).unwrap().status, DuelStatus::Open);
    }

    // ---- A10 (b): the whole arena has at most 200 open challenges

    #[test]
    fn r3_open_challenges_are_capped_arena_wide() {
        let mut c = setup();
        let _ = open_duel(&mut c);
        assert_eq!(total(T_OPEN_ALL), 1);
        set_total(T_OPEN_ALL, MAX_OPEN_ALL);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).build());
            let _ = c.create_duel("8".into(), "9".into(), U128(NEAR / 100), None);
        }));
        assert!(r.is_err(), "the 201st is refused");
        // a challenge ending gives the slot back
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(1);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(1, Ok(()));
        assert_eq!(total(T_OPEN_ALL), MAX_OPEN_ALL - 1);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.create_duel("8".into(), "9".into(), U128(NEAR / 100), None);
    }

    // ---- A10 (c): growth stops at the storage reserve, so payouts never freeze

    /// On the live numbers (0.011 NEAR spare, under the 0.05 NEAR margin) nothing can grow the arena's
    /// storage any more, and the delivered job is still paid.
    #[test]
    fn r3_live_numbers_refuse_growth_and_still_pay() {
        let mut c = setup();
        testing_env!(ctx(alice(), 2 * NEAR / 100).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        c.assign(job.id, "7".into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        let refused = |r: std::thread::Result<()>| r.err().and_then(|e| e.downcast_ref::<String>().cloned()).unwrap_or_default().contains("out of storage room");
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(arena_acct(), 1_000, LIVE_STORAGE).build());
            let _ = c.create_duel("50".into(), "51".into(), U128(NEAR / 100), None);
        }))), "a challenge is refused");
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(bob(), 1_000, LIVE_STORAGE).attached_deposit(NearToken::from_yoctonear(NEAR / 100)).build());
            let _ = c.post_job("naming".into(), "h".into(), None);
        }))), "a job is refused");
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(pets(), 1_000, LIVE_STORAGE).build());
            c.nft_on_approve("4".into(), alice(), 2, "{\"price\":\"1500000000000000000000000\"}".into());
        }))), "a listing is refused");
        // the chain reverts each refused write; the poster's accept of the delivered job still pays
        testing_env!(live(alice(), 1_000, LIVE_STORAGE).build());
        let _ = c.accept(job.id, 5);
        assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Accepted);
        // an applicant is refused too (a fresh contract: the mock keeps a refused write)
        let mut c = setup();
        testing_env!(ctx(alice(), 2 * NEAR / 100).build());
        let open = c.post_job("naming".into(), "h".into(), None);
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(arena_acct(), 1_000, LIVE_STORAGE).build());
            c.on_apply_checked(open.id, "7".into(), Ok(true));
        }))), "an applicant is refused");
    }

    /// With some room, challenges are taken until the margin is reached and then refused; at that
    /// point the job payout and a refund still go through.
    #[test]
    fn r3_growth_stops_at_the_margin_before_payouts_are_blocked() {
        let mut c = setup();
        testing_env!(ctx(alice(), 2 * NEAR / 100).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        c.assign(job.id, "7".into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        testing_env!(ctx(alice(), NEAR / 100).build());
        let refundable = c.post_job("summary".into(), "h".into(), None);
        c.jobs.flush();
        // 3,000 bytes of room above storage, what is owed and the margin
        let balance = LIVE_STORAGE as u128 * BYTE + c.owed().0 + STORAGE_MARGIN + 3_000 * BYTE;
        testing_env!(ctx(arena_acct(), 0).account_balance(NearToken::from_yoctonear(balance)).storage_usage(LIVE_STORAGE).build());
        let (mut made, mut last_good) = (0, env::storage_usage());
        for i in 0..50u64 {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _ = c.create_duel(format!("{}", 100 + i), format!("{}", 200 + i), U128(NEAR / 100), None);
                assert!(c.on_stake_locked(c.next_duel - 1, false, arena_acct(), Ok(true)));
                c.duels.flush();
                c.open_ids.flush();
                c.duels_by_pet.flush();
            }));
            if r.is_err() {
                break;
            }
            made += 1;
            last_good = env::storage_usage();
        }
        println!("{} challenges fit in 3,000 bytes of room; then refused", made);
        assert!(made >= 1 && made < 50, "growth stops");
        let spare = balance as i128 - last_good as i128 * BYTE as i128 - c.owed().0 as i128;
        assert!(spare > 0, "storage never ate into what is owed");
        // the chain reverts the refused create: payouts run on the storage before it
        testing_env!(ctx(alice(), 0).account_balance(NearToken::from_yoctonear(balance)).storage_usage(last_good).build());
        let _ = c.accept(job.id, 5);
        assert_eq!(c.get_job(job.id).unwrap().status, JobStatus::Accepted);
        let _ = c.cancel_job(refundable.id);
        assert_eq!(c.get_job(refundable.id).unwrap().status, JobStatus::Refunded);
    }

    // ---- A12: owed() keeps a running total instead of reading every job

    #[test]
    fn r3_owed_gas_is_flat_in_the_number_of_jobs() {
        let mut c = setup();
        let mut gas = vec![];
        for n in [10u64, 400] {
            while c.next_job <= n {
                testing_env!(ctx(alice(), NEAR / 100).build());
                c.post_job("naming".into(), "8535d15ad3349bd734951cee104bba9750365330059ef8a5a1d57275abc16461".into(), None);
            }
            c.jobs.flush();
            env::state_write(&c);
            testing_env!(ctx(alice(), 0).prepaid_gas(Gas::from_tgas(300)).build());
            let fresh: Contract = env::state_read().unwrap();
            let g0 = env::used_gas().as_gas();
            assert_eq!(fresh.owed().0, n as u128 * NEAR / 100);
            gas.push(env::used_gas().as_gas() - g0);
            println!("{} jobs: owed() host gas {:.3} TGas", n, gas.last().unwrap().clone() as f64 / 1e12);
        }
        assert!(gas[1] <= gas[0] + 100_000_000_000, "400 jobs cost what 10 do");
    }

    /// The live contract has no running total yet: the first job write starts it from one scan,
    /// and from then on it follows every move a status-by-status scan would see.
    #[test]
    fn r3_escrow_starts_from_one_scan_and_follows_every_move() {
        let mut c = setup();
        let id = delivered_job(&mut c); // 0.05
        testing_env!(ctx(alice(), NEAR / 10).build());
        let open = c.post_job("writing".into(), "h".into(), None).id;
        // as on the live contract before the upgrade: no total stored
        env::storage_remove(&side_key(StorageKey::Totals, &T_ESCROW));
        assert_eq!(c.owed().0, scan(&c), "read from a scan until the first write");
        let check = |c: &Contract| {
            assert!(side_get::<u8, u128>(StorageKey::Totals, &T_ESCROW).is_some(), "stored after the first write");
            assert_eq!(c.escrow(), scan(c));
        };
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(id, 5);
        check(&c);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_credited(id, U128(0), Some(5), Err(PromiseError::Failed));
        check(&c);
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(id, 5);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_credited(id, U128(NEAR / 20 * 500 / 10_000), Some(5), Ok(near_sdk::serde_json::json!({})));
        check(&c);
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_job(open);
        check(&c);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_refunded(open, JobStatus::Open, Err(PromiseError::Failed));
        check(&c);
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_job(open);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_refunded(open, JobStatus::Open, Ok(()));
        check(&c);
        assert_eq!(c.escrow(), 0);
        assert_eq!(c.owed().0, c.fees_balance().0);
    }

    // ---- A13: one pet can hold at most two of another pet's waiting slots

    #[test]
    fn r3_two_open_challenges_per_pair() {
        let mut c = setup();
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        assert_eq!(counts("1", "2"), (2, 2, 2, 2));
        let third = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(alice(), 0).build());
            let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        }));
        assert!(third.is_err(), "a third at the same pet is refused");
        // another target is fine; a dropped challenge gives the pair slot back
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "4".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
        assert_eq!(counts("1", "2"), (2, 1, 1, 2));
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
    }

    // ---- A15: stale listings, and the fee withdrawal's yocto

    #[test]
    fn r3_anyone_can_drop_a_listing_the_pets_contract_no_longer_backs() {
        let mut c = setup();
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(bob(), 0).build());
        assert!(c.unlist("1".into()).is_some(), "a stranger's unlist asks the pets contract");
        let check = methods().into_iter().find(|m| m.0 == "nft_is_approved").expect("checked on the pets contract");
        assert!(check.1.contains("\"approval_id\":3"), "{}", check.1);
        assert!(c.get_listing("1".into()).is_some(), "nothing changes until it answers");
        callback_with(PromiseResult::Successful(b"true".to_vec()));
        assert!(!c.on_delist_checked("1".into(), 3), "still approved: kept");
        // (a failed view now drops it: see r4_fixes::a_listing_of_a_retired_pet_can_be_dropped_by_anyone)
        assert!(c.get_listing("1".into()).is_some());
        // relisted meanwhile under a new approval: a stale "no" for the old one leaves it
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("1".into(), alice(), 4, "{\"price\":\"1000000000000000000000000\"}".into());
        callback_with(PromiseResult::Successful(b"false".to_vec()));
        assert!(!c.on_delist_checked("1".into(), 3));
        assert!(c.get_listing("1".into()).is_some());
        // the pet was transferred (approvals cleared): gone, with its fee snapshot
        assert!(c.on_delist_checked("1".into(), 4));
        assert!(c.get_listing("1".into()).is_none());
        assert!(side_get::<PetId, u16>(StorageKey::ListingFee, &"1".to_string()).is_none());
        // the seller's own unlist is immediate, as before
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("1".into(), alice(), 5, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(alice(), 0).build());
        assert!(c.unlist("1".into()).is_none());
        assert!(c.get_listing("1".into()).is_none());
    }

    #[test]
    #[should_panic(expected = "exactly 1 yoctoNEAR")]
    fn r3_withdraw_fees_needs_one_yocto() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Some(300), Some(true), Ok(()));
        testing_env!(ctx(admin(), 0).build());
        let _ = c.withdraw_fees(U128(NEAR * 300 / 10_000));
    }

    /// For the record: what one ordinary duel keeps for 30 days after it settles.
    #[test]
    fn r3_storage_of_a_settled_duel() {
        let mut c = setup();
        testing_env!(ctx(arena_acct(), 0).build());
        let s0 = env::storage_usage();
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        assert!(c.on_stake_locked(1, false, arena_acct(), Ok(true)));
        let _ = c.on_accept_checked(1, bob(), None, None, Ok(true));
        assert!(c.on_stake_locked(1, true, bob(), Ok(true)));
        c.config.brain = arena_acct();
        let _ = c.settle_duel(1, "a".repeat(64), None, Winner::A, "x".repeat(180));
        c.on_legs(1, vec![]);
        c.duels.flush();
        c.open_ids.flush();
        c.duels_by_pet.flush();
        let s1 = env::storage_usage();
        println!("settled duel kept for 30 days: {} bytes = {:.5} NEAR", s1 - s0, (s1 - s0) as f64 / 1e5);
    }
}

// ============================================ audit round 4 fixes (F1a–F5a, F7a, A3 support)
mod r4_fixes {
    use super::*;
    use near_sdk::mock::MockAction;
    use near_sdk::test_utils::get_created_receipts;
    use near_sdk::{PromiseResult, RuntimeFeesConfig};

    const BYTE: u128 = 10_000_000_000_000_000_000;

    fn today() -> Config {
        Config { referee_fee_bps: 1000, job_fee_bps: 1000, sale_fee_bps: 500, ..config() }
    }
    /// A context that keeps the storage counter and balance (testing_env! resets them otherwise).
    fn at(pred: AccountId, deposit: u128, ts: u64, balance: u128, su: u64) -> near_sdk::VMContext {
        ctx(pred, deposit).block_timestamp(ts).account_balance(NearToken::from_yoctonear(balance)).storage_usage(su).build()
    }
    fn flush(c: &mut Contract) -> u64 {
        c.duels.flush();
        c.jobs.flush();
        c.listings.flush();
        c.open_ids.flush();
        c.duels_by_pet.flush();
        env::storage_usage()
    }
    fn calls(name: &str) -> Vec<(u128, Vec<u8>, String)> {
        get_created_receipts()
            .into_iter()
            .flat_map(|r| r.actions.into_iter())
            .filter_map(|a| match a {
                MockAction::FunctionCallWeight { method_name, args, attached_deposit, .. } if method_name == name.as_bytes() => {
                    Some((attached_deposit.as_yoctonear(), args.clone(), String::from_utf8_lossy(&args).into_owned()))
                }
                MockAction::Transfer { deposit, .. } if name == "transfer" => Some((deposit.as_yoctonear(), vec![], String::new())),
                _ => None,
            })
            .collect()
    }
    /// The arena running a callback that sees these promise results, keeping storage and balance.
    fn callback(ts: u64, balance: u128, su: u64, results: Vec<PromiseResult>) {
        testing_env!(at(arena_acct(), 0, ts, balance, su), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
    }
    fn delivered(c: &mut Contract, poster: AccountId, bounty: u128, pet: &str) -> JobId {
        testing_env!(ctx(poster.clone(), bounty).build());
        let job = c.post_job("naming".into(), "h".into(), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, pet.into(), Ok(true)));
        testing_env!(ctx(poster, 0).build());
        c.assign(job.id, pet.into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        job.id
    }
    fn accepted(c: &mut Contract, a: &str, b: &str, ts: u64) -> DuelId {
        testing_env!(ctx(alice(), 0).block_timestamp(ts).build());
        let _ = c.create_duel(a.into(), b.into(), U128(NEAR / 100), None);
        let id = c.next_duel - 1;
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        id
    }
    /// An open challenge from `a` (alice's) at `b`, with its real id.
    fn open_one(c: &mut Contract, a: &str, b: &str) -> DuelId {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel(a.into(), b.into(), U128(NEAR / 100), None);
        let id = c.next_duel - 1;
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        id
    }
    fn spare(c: &Contract, balance: u128, su: u64) -> i128 {
        balance as i128 - (su as u128 * BYTE) as i128 - c.owed().0 as i128
    }

    // ---- F1a: the reservation covers the worst path a duel can take after create's room check
    #[test]
    fn duel_reserve_covers_the_worst_path() {
        let mut c = setup();
        let (a, b) = ("1".repeat(20), "2".repeat(20));
        let big: AccountId = "a".repeat(64).parse().unwrap();
        let bal = 1_000 * NEAR;
        // other challenges still locking keep every open counter alive (so none shrinks), and are
        // not indexed yet (so this duel's index entries are made fresh)
        let mut su = flush(&mut c);
        for (x, y) in [(a.as_str(), "3"), ("4", b.as_str()), (a.as_str(), b.as_str())] {
            testing_env!(at(alice(), 0, 1_000, bal, su));
            let _ = c.create_duel(x.into(), y.into(), U128(NEAR / 100), None);
            su = flush(&mut c);
        }
        testing_env!(at(alice(), 0, 1_000, bal, su));
        let _ = c.create_duel(a.clone(), b.clone(), U128(NEAR / 100), None);
        let id = c.next_duel - 1;
        let s0 = flush(&mut c);
        let mut peak = 0u64;
        let mut step = |c: &mut Contract, su: &mut u64| {
            *su = flush(c);
            peak = peak.max(su.saturating_sub(s0));
            println!("  after step: +{} bytes", *su as i64 - s0 as i64);
        };
        su = s0;
        testing_env!(at(arena_acct(), 0, 1_000, bal, su));
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        step(&mut c, &mut su);
        testing_env!(at(arena_acct(), 0, 1_000, bal, su));
        let _ = c.on_accept_checked(id, big.clone(), None, None, Ok(true));
        step(&mut c, &mut su);
        testing_env!(at(arena_acct(), 0, 1_000, bal, su));
        assert!(c.on_stake_locked(id, true, big.clone(), Ok(true)));
        step(&mut c, &mut su);
        testing_env!(at(brain(), 0, 2_000, bal, su));
        let _ = c.settle_duel(id, "f".repeat(64), Some("9".repeat(20)), Winner::B, "x".repeat(200));
        step(&mut c, &mut su);
        let (_, legs): (DuelId, Vec<Leg>) = near_sdk::borsh::from_slice(&calls("on_legs")[0].1).unwrap();
        callback(2_000, bal, su, vec![PromiseResult::Failed, PromiseResult::Failed, PromiseResult::Failed, PromiseResult::Failed]);
        c.on_legs(id, legs);
        step(&mut c, &mut su);
        println!("F1a: worst-case growth of one duel after create = {} bytes (reserve {})", peak, DUEL_RESERVE);
        assert!(peak as u128 <= DUEL_RESERVE);
        assert_eq!(c.owed_legs(None, None).len(), 3, "all three legs failed and were kept");
    }

    #[test]
    fn job_reserve_covers_the_worst_path() {
        let mut c = setup();
        let bal = 1_000 * NEAR;
        let mut su = flush(&mut c);
        testing_env!(at(alice(), NEAR / 100, 1_000, bal, su));
        let job = c.post_job("writing".into(), "b".repeat(128), None).id;
        let s0 = flush(&mut c);
        su = s0;
        // the applicant is checked by apply's own room check: measure from after it
        testing_env!(at(arena_acct(), 0, 1_000, bal, su));
        assert!(c.on_apply_checked(job, "7".repeat(20), Ok(true)));
        let s0 = flush(&mut c);
        su = s0;
        let mut peak = 0u64;
        let mut step = |c: &mut Contract, su: &mut u64| {
            *su = flush(c);
            peak = peak.max(su.saturating_sub(s0));
        };
        testing_env!(at(alice(), 0, 1_000, bal, su));
        c.assign(job, "7".repeat(20));
        step(&mut c, &mut su);
        for round in 0..2 {
            testing_env!(at(brain(), 0, 2_000, bal, su));
            c.deliver(job, "o".repeat(128));
            step(&mut c, &mut su);
            if round == 0 {
                testing_env!(at(alice(), 0, 2_000, bal, su));
                assert!(c.reject(job).is_none());
                step(&mut c, &mut su);
            }
        }
        testing_env!(at(alice(), 0, 3_000, bal, su));
        let _ = c.accept(job, 5);
        step(&mut c, &mut su);
        callback(3_000, bal, su, vec![PromiseResult::Successful(vec![])]);
        let _ = c.on_credited(job, U128(0), Some(5), Ok(near_sdk::serde_json::Value::Null));
        step(&mut c, &mut su);
        println!("F1a: worst-case growth of one job after post_job/apply = {} bytes (reserve {})", peak, JOB_RESERVE);
        assert!(peak as u128 <= JOB_RESERVE);
    }

    // ---- F1a (r4 proof, inverted): settlements no longer push storage past what is owed. Creates
    // stop earlier (each reserves its worst case), and after every duel settles the refund still goes.
    #[test]
    fn r4_settlements_stay_inside_the_reservation_and_refunds_go_out() {
        let mut c = setup();
        c.config = today();
        let job = delivered(&mut c, alice(), 5 * NEAR / 100, "7");
        let s0 = flush(&mut c);
        // 30,000 bytes (0.3 NEAR) of room above storage, the reservations, what is owed and the margin
        let balance = (s0 as u128 + total(T_RESERVED)) * BYTE + c.owed().0 + STORAGE_MARGIN + 30_000 * BYTE;
        let mut su = s0;
        let mut made = vec![];
        for i in 0..200u64 {
            testing_env!(at(alice(), 0, 1_000, balance, su));
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _ = c.create_duel(format!("{}", 100 + i), format!("{}", 400 + i), U128(NEAR / 100), None);
            }));
            if r.is_err() {
                // on chain the refused create is rolled back; the mock keeps its writes, so undo the
                // reservation it made (its dead record and counters stay, which only costs room)
                set_total(T_RESERVED, total(T_RESERVED) - DUEL_RESERVE);
                break;
            }
            let id = c.next_duel - 1;
            su = flush(&mut c);
            testing_env!(at(arena_acct(), 0, 1_000, balance, su));
            assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
            let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
            assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
            su = flush(&mut c);
            made.push(id);
        }
        println!("F1a fixed: {} duels accepted before create was refused (69 without the reservation)", made.len());
        assert!(!made.is_empty() && made.len() < 30);
        assert_eq!(total(T_ACCEPTED), made.len() as u128);
        for id in &made {
            testing_env!(at(brain(), 0, 2_000, balance, su));
            let _ = c.settle_duel(*id, "a".repeat(64), Some("3".into()), Winner::A, "x".repeat(180));
            su = flush(&mut c);
            testing_env!(at(arena_acct(), 0, 2_000, balance, su));
            c.on_legs(*id, vec![]);
            su = flush(&mut c);
        }
        let spare_after = spare(&c, balance, su);
        println!("F1a fixed: spare after settling them all = {} bytes (margin is {} bytes)", spare_after / BYTE as i128, STORAGE_MARGIN / BYTE);
        assert!(spare_after >= STORAGE_MARGIN as i128, "storage stayed out of the escrowed bounty and the margin");
        assert_eq!(total(T_ACCEPTED), 0, "every settled duel left the accepted count");
        assert_eq!(total(T_RESERVED), JOB_RESERVE, "only the open job still holds a reservation");
        // the poster's refund (reject twice) goes out
        testing_env!(at(alice(), 0, 3_000, balance, su));
        assert!(c.reject(job).is_none());
        testing_env!(at(brain(), 0, 3_000, balance, su));
        c.deliver(job, "out2".into());
        testing_env!(at(alice(), 0, 3_000, balance, su));
        assert!(c.reject(job).is_some(), "the refund is covered");
        assert_eq!(calls("transfer")[0].0, 5 * NEAR / 100);
    }

    // ---- F1a: every way a duel ends gives its reservation back, once; duels from before the
    // upgrade never reserved, so they give nothing back
    #[test]
    fn reservations_come_back_on_every_ending() {
        let mut c = setup();
        // a duel from before the upgrade: open, with no reservation
        let old = open_duel(&mut c);
        set_total(T_RESERVED, 0);
        set_total(T_RESERVE_FROM, c.next_duel as u128);
        // dropped: the challenged pet doesn't exist
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "5".into(), U128(NEAR / 100), None);
        assert_eq!(total(T_RESERVED), DUEL_RESERVE);
        callback(1_000, 100 * NEAR, env::storage_usage(), vec![PromiseResult::Successful(b"null".to_vec())]);
        assert!(matches!(c.on_target_checked(c.next_duel - 1, alice()), PromiseOrValue::Value(false)));
        assert_eq!(total(T_RESERVED), 0);
        // dropped: the challenger's lock failed
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "5".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(c.next_duel - 1, false, alice(), Ok(false)));
        assert_eq!(total(T_RESERVED), 0);
        // cancelled: a failed unlock keeps it (the duel is open again), a good one gives it back
        let id = open_one(&mut c, "10", "11");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(id);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Err(PromiseError::Failed));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE);
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(id);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Ok(()));
        assert_eq!(total(T_RESERVED), 0);
        // drawn by an owner after a day: counted accepted until then, released when the legs land
        let id = accepted(&mut c, "1", "2", 1_000);
        assert_eq!((total(T_RESERVED), total(T_ACCEPTED)), (DUEL_RESERVE, 1));
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(total(T_ACCEPTED), 0);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_legs(id, vec![]);
        assert_eq!(total(T_RESERVED), 0);
        // an accept whose lock failed leaves the accepted count
        let id = open_one(&mut c, "12", "13");
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert_eq!(total(T_ACCEPTED), 1);
        assert!(!c.on_stake_locked(id, true, bob(), Ok(false)));
        assert_eq!(total(T_ACCEPTED), 0);
        // unstuck from accepting: out of the accepted count, released when the unlock lands
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.unstick_duel(id);
        assert_eq!(total(T_ACCEPTED), 0);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Ok(()));
        // unstuck from locking
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "6".into(), U128(NEAR / 100), None);
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.unstick_duel(c.next_duel - 1);
        assert_eq!(total(T_RESERVED), 0);
        // the old duel's cancel releases nothing (it never reserved)
        let id = open_one(&mut c, "14", "15");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(old);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(old, Ok(()));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE, "only the open duel {} still reserves", id);
        // jobs: refunded or paid gives it back
        let j = delivered(&mut c, alice(), NEAR / 100, "7");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(j, 5);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_credited(j, U128(0), Some(5), Err(PromiseError::Failed));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE + JOB_RESERVE, "a failed payment keeps it (delivered again)");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(j, 5);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_credited(j, U128(0), Some(5), Ok(near_sdk::serde_json::Value::Null));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE);
        testing_env!(ctx(alice(), NEAR / 100).build());
        let j = c.post_job("naming".into(), "h".into(), None).id;
        let _ = c.cancel_job(j);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_refunded(j, JobStatus::Open, Ok(()));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE);
    }

    #[test]
    fn accepted_duels_are_capped() {
        let mut c = setup();
        let id = open_duel(&mut c);
        set_total(T_ACCEPTED, MAX_ACCEPTED);
        testing_env!(ctx(bob(), 0).build());
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.accept_duel(id, None);
        }));
        assert!(early.is_err(), "refused before the ownership check");
        // an accept already past that check is refused in its callback, and the duel stays open
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        set_total(T_ACCEPTED, MAX_ACCEPTED - 1);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
    }

    // ---- F2a (r4 proof, inverted): the buyer's price counts as owed until on_sold lands, so it
    // lends no room to storage growth and the seller is paid
    #[test]
    fn r4_a_sale_in_flight_lends_no_room() {
        let mut c = setup();
        c.config = today();
        let _job = delivered(&mut c, alice(), 5 * NEAR / 100, "7");
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("9".into(), bob(), 1, "{\"price\":\"5000000000000000000000000\"}".into());
        let s0 = flush(&mut c);
        let full = (s0 as u128 + total(T_RESERVED)) * BYTE + c.owed().0 + STORAGE_MARGIN;
        let with_price = full + 5 * NEAR;
        testing_env!(at(alice(), 5 * NEAR, 1_000, with_price, s0));
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "9").map(|l| l.approval_id); c.buy("9".into(), a) };
        assert!(calls("on_sold")[0].2.contains("\"counted\":true"));
        assert_eq!(c.get_reserves().2 .0, 5 * NEAR);
        let su = flush(&mut c);
        testing_env!(at(alice(), 0, 1_000, with_price, su));
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.create_duel("100".into(), "400".into(), U128(NEAR / 100), None);
        }));
        assert!(r.is_err(), "the buyer's 5 NEAR is not room");
        // nor can the fees be taken out of it
        c.fees = 5 * NEAR;
        let full_fees = with_price + 5 * NEAR;
        testing_env!(at(admin(), 1, 1_000, full_fees - NEAR, su));
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.withdraw_fees(U128(NEAR));
        }))
        .is_err(), "the fees are short by the sale's price");
        c.fees = 0;
        // the sale lands: the seller is paid, and the sale leaves the total
        testing_env!(at(arena_acct(), 0, 1_000, with_price, su));
        let _ = c.on_sold("9".into(), bob(), alice(), U128(5 * NEAR), U128(5 * NEAR), Some(500), Some(true), Ok(()));
        assert_eq!(calls("transfer")[0].0, 5 * NEAR - 5 * NEAR * 500 / 10_000);
        assert_eq!(c.owed_to(bob()).0, 0);
        assert_eq!(total(T_SALES), 0);
    }

    #[test]
    fn a_failed_sale_leaves_the_total_too_and_old_callbacks_leave_it_alone() {
        let mut c = setup();
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("9".into(), bob(), 1, "{\"price\":\"1000000000000000000000000\"}".into());
        c.nft_on_approve("8".into(), bob(), 2, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(alice(), NEAR).build());
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "9").map(|l| l.approval_id); c.buy("9".into(), a) };
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "8").map(|l| l.approval_id); c.buy("8".into(), a) };
        assert_eq!(total(T_SALES), 2 * NEAR);
        assert_eq!(c.owed().0, c.escrow() + 2 * NEAR);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("9".into(), bob(), alice(), U128(NEAR), U128(NEAR), Some(300), Some(true), Err(PromiseError::Failed));
        assert_eq!(total(T_SALES), NEAR, "refunded: out of the total");
        assert_eq!(calls("transfer")[0].0, NEAR);
        // a callback scheduled by a buy before the upgrade (no "counted") never touches the total
        let _ = c.on_sold("7".into(), bob(), alice(), U128(NEAR), U128(NEAR), Some(300), None, Ok(()));
        assert_eq!(total(T_SALES), NEAR);
    }

    // ---- F3a (r4 proof, inverted): records with no snapshot pay the rates they were made under
    #[test]
    fn r4_records_without_a_snapshot_pay_the_old_fees() {
        let mut c = setup();
        c.config = today();
        let id = open_duel(&mut c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        side_del(StorageKey::DuelFee, &id);
        let job = delivered(&mut c, alice(), 2 * NEAR / 100, "7");
        side_del(StorageKey::JobFee, &job);
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("9".into(), bob(), 1, "{\"price\":\"1000000000000000000000000\"}".into());
        side_del(StorageKey::ListingFee, &"9".to_string());
        testing_env!(ctx(brain(), 0).build());
        let _ = c.settle_duel(id, "h".into(), None, Winner::A, "won".into());
        let (_, legs): (DuelId, Vec<Leg>) = near_sdk::borsh::from_slice(&calls("on_legs")[0].1).unwrap();
        assert_eq!(legs[2].amount.0, NEAR / 100 * 500 / 10_000, "the loser pays the 5% the duel was made under");
        testing_env!(ctx(alice(), 0).build());
        let _ = c.accept(job, 5);
        assert_eq!(calls("credit")[0].0, 2 * NEAR / 100 * 95 / 100, "the worker gets 95%");
        testing_env!(ctx(alice(), NEAR).build());
        let _ = { let a = c.listings(None).iter().find(|l| l.pet_id == "9").map(|l| l.approval_id); c.buy("9".into(), a) };
        assert!(calls("on_sold")[0].2.contains("\"fee_bps\":null"));
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_sold("9".into(), bob(), alice(), U128(NEAR), U128(NEAR), None, Some(true), Ok(()));
        assert_eq!(c.fees_balance().0, NEAR * 300 / 10_000, "the seller pays the 3% listed under");
    }

    // ---- F4a (r4 proof, inverted): set_config and unstick_duel need the full-access key's 1 yocto
    #[test]
    fn r4_set_config_and_unstick_need_one_yocto() {
        let mut c = setup();
        testing_env!(ctx(admin(), 0).build());
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c.set_config(Config { brain: bob(), ..config() })));
        assert!(r.is_err(), "a function-call key can no longer swap the brain");
        assert_eq!(c.get_config().brain, brain());
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(admin(), 0).block_timestamp(1_000 + DAY_NS).build());
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.unstick_duel(1);
        }))
        .is_err());
        testing_env!(ctx(admin(), 1).build());
        c.set_config(Config { brain: bob(), ..config() });
        assert_eq!(c.get_config().brain, bob());
    }

    // ---- F5a (r4 proof, inverted): a failed approval view (retired or burned pet) drops the listing
    #[test]
    fn r4_a_listing_of_a_retired_pet_can_be_dropped_by_anyone() {
        let mut c = setup();
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("9".into(), bob(), 1, "{\"price\":\"1000000000000000000000000\"}".into());
        testing_env!(ctx(alice(), 0).build());
        assert!(c.unlist("9".into()).is_some());
        callback(1_000, 100 * NEAR, env::storage_usage(), vec![PromiseResult::Failed]);
        assert!(c.on_delist_checked("9".into(), 1));
        assert!(c.get_listing("9".into()).is_none(), "the dead listing is gone");
        assert!(side_get::<PetId, u16>(StorageKey::ListingFee, &"9".to_string()).is_none());
        // "true" still keeps a live listing
        testing_env!(ctx(pets(), 0).build());
        c.nft_on_approve("9".into(), bob(), 2, "{\"price\":\"1000000000000000000000000\"}".into());
        callback(1_000, 100 * NEAR, env::storage_usage(), vec![PromiseResult::Successful(b"true".to_vec())]);
        assert!(!c.on_delist_checked("9".into(), 2));
        assert!(c.get_listing("9".into()).is_some());
    }

    // ---- F7a: an open job nobody was assigned to can be closed by anyone after 14 days, refunding the poster
    #[test]
    fn anyone_can_close_a_job_left_open_for_two_weeks() {
        let mut c = setup();
        testing_env!(ctx(alice(), NEAR / 100).build());
        let job = c.post_job("naming".into(), "h".into(), None).id;
        let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(bob(), 0).block_timestamp(1_000 + OPEN_JOB_TTL_NS - 1).build());
            let _ = c.cancel_job(job);
        }));
        assert!(early.is_err(), "not before 14 days");
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + OPEN_JOB_TTL_NS).build());
        let _ = c.cancel_job(job);
        let t = get_created_receipts();
        assert!(t.iter().any(|r| r.receiver_id == alice() && r.actions.iter().any(|a| matches!(a, MockAction::Transfer { deposit, .. } if deposit.as_yoctonear() == NEAR / 100))), "the poster gets the bounty");
        assert_eq!(c.get_job(job).unwrap().status, JobStatus::Refunded);
        // an assigned job is still the poster's to cancel
        let j2 = delivered(&mut c, alice(), NEAR / 100, "7");
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 60 * DAY_NS).build());
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.cancel_job(j2);
        }))
        .is_err());
    }

    // ---- A3: get_duel shows when the duel ended, for the odds contract
    #[test]
    fn get_duel_shows_settled_at() {
        let mut c = setup();
        let id = accepted(&mut c, "1", "2", 1_000);
        let json = near_sdk::serde_json::to_value(c.get_duel(id).unwrap()).unwrap();
        assert!(json["settled_at"].is_null(), "live: null");
        assert_eq!(json["status"], "accepted", "the duel's own fields sit beside it: {}", json);
        testing_env!(ctx(brain(), 0).block_timestamp(5_000).build());
        let _ = c.settle_duel(id, "h".into(), None, Winner::A, "won".into());
        let json = near_sdk::serde_json::to_value(c.get_duel(id).unwrap()).unwrap();
        assert_eq!(json["settled_at"], "5000");
        // a draw called by an owner after a day
        let id = accepted(&mut c, "3", "4", 1_000);
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(c.get_duel(id).unwrap().settled_at, Some(U64(1_000 + DAY_NS)));
        // a cancel: stamped while the unlock is in flight, gone if it fails
        let id = open_one(&mut c, "7", "8");
        testing_env!(ctx(alice(), 0).block_timestamp(7_000).build());
        let _ = c.cancel_duel(id);
        assert_eq!(c.get_duel(id).unwrap().settled_at, Some(U64(7_000)));
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Err(PromiseError::Failed));
        assert_eq!(c.get_duel(id).unwrap().settled_at, None, "open again");
        // pruning clears it with the duel
        let id = accepted(&mut c, "5", "6", 1_000);
        testing_env!(ctx(brain(), 0).block_timestamp(2_000).build());
        let _ = c.settle_duel(id, "h".into(), None, Winner::B, "won".into());
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_legs(id, vec![]);
        testing_env!(ctx(bob(), 0).block_timestamp(2_001 + PRUNE_AFTER_NS).build());
        c.prune_duel(id);
        assert!(side_get::<u64, u64>(StorageKey::SettledAt, &id).is_none());
    }
}

// ------------------------------------------------------------- signed duels (verifiability, 28 Oct)
// A duel accepted while the duel referee is registered is pinned to both pets' brain-size signers and
// settles only on enclave-signed answers and verdict. Signatures here come from test keys
// (`testsig`), recovered with the same `env::ecrecover` the contract uses on chain.

mod signed_duels {
    use super::*;
    use crate::signed::{self, match_request, pet_request, tier_of, RiddleReveal, SignedCall};
    use crate::testsig::TestKey;
    use near_sdk::{PromiseResult, RuntimeFeesConfig};

    const PET_PROMPT: &str = "You are a small pet in a riddle game.";
    const REF_PROMPT: &str = "You are the referee of a riddle match between two pets.";
    const SMALL: &str = "Qwen/Qwen3.8-27B";
    const MEDIUM: &str = "Qwen/Qwen3.6-35B-A3B-FP8";
    const BIG: &str = "qwen/qwen3.5-397b-a17b";
    const REF: &str = "z-ai/glm-5.3-flash";

    fn sha(s: &str) -> String {
        signed::hex(&env::sha256_array(s.as_bytes()))
    }
    fn key(role: &str) -> TestKey {
        TestKey::new(role)
    }
    fn register(c: &mut Contract, role: &str, k: &TestKey, model: &str, prompt: &str) {
        testing_env!(ctx(admin(), 1).build());
        c.set_signer_key(role.into(), k.address(), model.into(), sha(prompt), None, None);
    }
    /// All four roles registered (first registrations count at once).
    fn signers_on(c: &mut Contract) {
        register(c, "pet_small", &key("small"), SMALL, PET_PROMPT);
        register(c, "pet_medium", &key("medium"), MEDIUM, PET_PROMPT);
        register(c, "pet_big", &key("big"), BIG, PET_PROMPT);
        register(c, "duel_referee", &key("referee"), REF, REF_PROMPT);
    }
    fn pet_json(id: &str, level: u32) -> Vec<u8> {
        format!(r#"{{"id":"{}","name":"Pet {}","species":"cat","level":{},"xp":10,"balance":"0"}}"#, id, id, level).into_bytes()
    }
    fn callback(ts: u64, results: Vec<PromiseResult>) {
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
    }
    /// Pet 1 (alice, level `la`) challenges pet 2 (bob, level `lb`); bob accepts and both stakes lock.
    fn signed_duel(c: &mut Contract, la: u32, lb: u32) -> DuelId {
        let id = open_one(c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", la)), PromiseResult::Successful(pet_json("2", lb))]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        id
    }
    /// An open challenge from pet 1 (alice) at pet 2, with its real id.
    fn open_one(c: &mut Contract) -> DuelId {
        let ts = env::block_timestamp();
        testing_env!(ctx(alice(), 0).block_timestamp(ts).build());
        let id = c.next_duel;
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        id
    }
    fn riddle() -> RiddleReveal {
        RiddleReveal { id: "r42".into(), text: "What has a wick and melts?".into(), answer: "candle".into(), accepted: vec!["a candle".into(), "candles".into()], salt: "5a17".into() }
    }
    fn commit(c: &mut Contract, id: DuelId, r: &RiddleReveal) {
        testing_env!(ctx(brain(), 0).build());
        c.commit_duel_riddle(id, signed::seal(r));
    }
    fn reply(content: &str) -> String {
        near_sdk::serde_json::json!({"id":"chatcmpl-1","choices":[{"index":0,"message":{"role":"assistant","content":content}}]}).to_string()
    }
    fn sign_call(k: &TestKey, model: &str, request_text: String, response_text: String) -> SignedCall {
        let signature = k.sign(format!("{}:{}:{}", model, sha(&request_text), sha(&response_text)).as_bytes());
        SignedCall { request_text, response_text, signature }
    }
    fn label(id: DuelId) -> String {
        format!("{}:duel:{}", arena_acct(), id)
    }
    fn answer(k: &TestKey, model: &str, id: DuelId, pet: &str, riddle_text: &str, says: &str) -> SignedCall {
        sign_call(k, model, pet_request(model, PET_PROMPT, &label(id), pet, riddle_text), reply(says))
    }
    fn verdict(id: DuelId, r: &RiddleReveal, a: &str, b: &str, winner: &str) -> SignedCall {
        let content = format!(r#"{{"winner": "{}", "reason": "Only one pet named the candle."}}"#, winner);
        sign_call(&key("referee"), REF, match_request(REF, REF_PROMPT, &label(id), "1", "2", r, a, b), reply(&content))
    }
    fn settle(c: &mut Contract, id: DuelId, r: RiddleReveal, a: SignedCall, b: SignedCall, v: SignedCall) -> PromiseOrValue<bool> {
        testing_env!(ctx(brain(), 0).build());
        c.settle_duel_signed(id, r, a, b, v, None, None, None, None)
    }
    /// The settlement must panic with a message containing `why`.
    fn refused(f: impl FnOnce(), why: &str) {
        let e = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).expect_err("the settlement must be refused");
        let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        assert!(msg.contains(why), "refused for {:?}, expected {:?}", msg, why);
    }

    const A_SAYS: &str = "It is a candle, of course.";
    const B_SAYS: &str = "A snowman!";

    #[test]
    fn a_valid_signed_settle_pays_the_referees_pick() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 7);
        let pin = c.duel_signers(id).expect("accepted while the referee is registered: pinned");
        assert_eq!((pin.level_a, pin.level_b, pin.tier_a.as_str(), pin.tier_b.as_str()), (3, 7, "pet_small", "pet_medium"));
        assert_eq!(pin.pet_a.signer.model, SMALL);
        assert_eq!(pin.pet_b.signer.model, MEDIUM);
        assert_eq!(pin.label, label(id));
        let r = riddle();
        commit(&mut c, id, &r);
        let a = answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS);
        let b = answer(&key("medium"), MEDIUM, id, "2", &r.text, B_SAYS);
        let v = verdict(id, &r, A_SAYS, B_SAYS, "A");
        assert!(matches!(settle(&mut c, id, r.clone(), a, b, v), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.status, DuelStatus::Settled);
        assert_eq!(d.winner, Some(Winner::A));
        assert_eq!(d.riddle_hash, Some(signed::seal(&r)), "the arena records the commitment (what an odds market sealed)");
        assert_eq!(d.reason.as_deref(), Some("Only one pet named the candle."));
        assert_eq!(d.referee, None, "the referee fee goes to the treasury, as before");
    }

    #[test]
    fn a_signed_draw_returns_both_stakes() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 12, 12);
        let r = riddle();
        commit(&mut c, id, &r);
        let a = answer(&key("big"), BIG, id, "1", &r.text, B_SAYS);
        let b = answer(&key("big"), BIG, id, "2", &r.text, B_SAYS);
        let v = verdict(id, &r, B_SAYS, B_SAYS, "draw");
        let _ = settle(&mut c, id, r, a, b, v);
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::Draw));
    }

    /// The copied signature check recovers a real NEAR AI Cloud enclave signature (the odds contract's
    /// fixture, read from its folder, not copied) to the address in that model's attestation report.
    #[test]
    fn a_real_enclave_signature_recovers_to_its_attested_address() {
        let f: near_sdk::serde_json::Value = near_sdk::serde_json::from_str(include_str!("../../odds/src/fixtures/verdict_yes.json")).unwrap();
        let (req, res, sig) = (f["request_text"].as_str().unwrap(), f["response_text"].as_str().unwrap(), f["signature"].as_str().unwrap());
        let text = format!("z-ai/glm-5.3-flash:{}:{}", sha(req), sha(res));
        assert_eq!(text, f["signed_text"].as_str().unwrap());
        assert_eq!(signed::eth_signer(text.as_bytes(), sig).as_deref(), f["signing_address"].as_str());
        // one byte of the reply changed and it recovers to someone else
        let other = format!("z-ai/glm-5.3-flash:{}:{}", sha(req), sha(&res.replace("yes", "no")));
        assert_ne!(signed::eth_signer(other.as_bytes(), sig).as_deref(), f["signing_address"].as_str());
    }

    /// The contract rebuilds each request and compares bytes, so its builders must be the app's
    /// JSON.stringify output byte for byte: the same vectors as apps/web/lib/signed-rules.test.ts (and,
    /// for an odds slot, the odds contract's r4_a1 test), escapes, emoji and line separators included.
    #[test]
    fn the_canonical_bytes_are_the_apps() {
        let tricky = "Say \"hi\" \\ then\nnew\tline \u{1}\u{1f}\u{7f} é 🐶 \u{2028} </script>";
        let r = RiddleReveal { id: "x".into(), text: tricky.into(), answer: "a \"clock\"".into(), accepted: vec!["clock".into(), "a clock\n".into()], salt: "s".into() };
        let system = format!("P {}", tricky);
        assert_eq!(sha(&pet_request("m/x", &system, "odds.kibble.near:7", "3", tricky)), "f3b1cf2e463b23cfc4bb29f1a8a70e649d163640379d97fdba7e6dbf273b5114");
        assert_eq!(sha(&match_request("m/x", "M", "odds.kibble.near:9:2:1", "4", "8", &r, tricky, "B")), "376a0e63f33870758a3e924bd70b3f54f0e07c71d71a2942a33b6d5e20fe4246");
        assert_eq!(sha(&pet_request("m/x", &system, "arena.kibble.near:duel:7", "3", tricky)), "a75d6f874b40e88b75314afd3b6e312f06a8728436758e45f1003db9bfb9b95d");
        assert_eq!(sha(&match_request("m/x", "M", "arena.kibble.near:duel:7", "3", "12", &r, tricky, "B")), "7b856feaa717d4140958c42b3627350b7a254a15dba7bde6b157fbe0531c036a");
        assert_eq!(sha(&crate::signed::judge_request("m/x", "J", "arena.kibble.near:duel:7", &r, "12", tricky, "3", "B")), "2d6cc4e4ee776cb684c976a7d771073d03291ba39e61c040d183a35398530703");
    }

    #[test]
    fn tiers_follow_the_app_brain_sizes() {
        for (level, tier) in [(0, 0), (1, 0), (4, 0), (5, 1), (9, 1), (10, 2), (40, 2)] {
            assert_eq!(tier_of(level), tier, "level {}", level);
        }
        let c = setup();
        assert_eq!(c.tier_for_level(4), "pet_small");
        assert_eq!(c.tier_for_level(5), "pet_medium");
        assert_eq!(c.tier_for_level(10), "pet_big");
    }

    #[test]
    fn each_pet_must_answer_with_its_own_brain_size() {
        let mut c = setup();
        signers_on(&mut c);
        // a small pet against a big one: the small one may not borrow the big brain, nor the big one the small
        let id = signed_duel(&mut c, 2, 11);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.tier_a.as_str(), pin.tier_b.as_str()), ("pet_small", "pet_big"));
        let r = riddle();
        commit(&mut c, id, &r);
        let borrowed = answer(&key("big"), BIG, id, "1", &r.text, A_SAYS);
        let b = answer(&key("big"), BIG, id, "2", &r.text, B_SAYS);
        let v = verdict(id, &r, A_SAYS, B_SAYS, "A");
        refused(|| { let _ = settle(&mut c, id, r.clone(), borrowed, b.clone(), v.clone()); }, "Pet A: The signature is not from the enclave pinned");
        let a = answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS);
        let small_b = answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS);
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), small_b, v.clone()); }, "Pet B: The signature is not from the enclave pinned");
        assert!(matches!(settle(&mut c, id, r, a, b, v), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn a_wrong_signer_is_refused() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let r = riddle();
        commit(&mut c, id, &r);
        let a = answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS);
        let b = answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS);
        // the brain's own key (or any key not registered) can't stand in for an enclave
        let forged = answer(&key("brain"), SMALL, id, "1", &r.text, A_SAYS);
        refused(|| { let _ = settle(&mut c, id, r.clone(), forged, b.clone(), verdict(id, &r, A_SAYS, B_SAYS, "A")); }, "Pet A: The signature is not from the enclave pinned");
        // nor sign the verdict
        let content = r#"{"winner":"B","reason":"B."}"#;
        let fake = sign_call(&key("brain"), REF, match_request(REF, REF_PROMPT, &label(id), "1", "2", &r, A_SAYS, B_SAYS), reply(content));
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), fake); }, "Referee: The signature is not from the enclave pinned");
        // nor may a pet-answer enclave sign the verdict
        let wrong_role = sign_call(&key("small"), REF, match_request(REF, REF_PROMPT, &label(id), "1", "2", &r, A_SAYS, B_SAYS), reply(content));
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), wrong_role); }, "Referee: The signature is not from the enclave pinned");
        // a malformed signature
        let mut bad = a.clone();
        bad.signature = "0x1234".into();
        refused(|| { let _ = settle(&mut c, id, r.clone(), bad, b.clone(), verdict(id, &r, A_SAYS, B_SAYS, "A")); }, "Pet A: The signature is malformed");
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Accepted, "nothing settled");
    }

    #[test]
    fn a_tampered_answer_or_verdict_is_refused() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let r = riddle();
        commit(&mut c, id, &r);
        let a = answer(&key("small"), SMALL, id, "1", &r.text, B_SAYS);
        let b = answer(&key("small"), SMALL, id, "2", &r.text, A_SAYS);
        let v = verdict(id, &r, B_SAYS, A_SAYS, "B");
        // the brain rewrites pet A's reply after it was signed
        let mut edited = a.clone();
        edited.response_text = reply(A_SAYS);
        refused(|| { let _ = settle(&mut c, id, r.clone(), edited, b.clone(), verdict(id, &r, A_SAYS, A_SAYS, "A")); }, "Pet A: The signature is not from the enclave pinned");
        // the referee judged other replies than the pets' signed answers
        let other = verdict(id, &r, A_SAYS, B_SAYS, "A");
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), other); }, "Referee: The referee did not judge the pets' own signed answers");
        // the verdict's reply rewritten from B to A
        let mut flipped = v.clone();
        flipped.response_text = reply(r#"{"winner": "A", "reason": "Only one pet named the candle."}"#);
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), flipped); }, "Referee: The signature is not from the enclave pinned");
        // pet B's answer passed off as pet A's (same enclave, other pet)
        refused(|| { let _ = settle(&mut c, id, r.clone(), b.clone(), b.clone(), v.clone()); }, "Pet A: The answer is not from this pet");
        // an answer signed for another duel
        let elsewhere = answer(&key("small"), SMALL, id + 1, "1", &r.text, B_SAYS);
        refused(|| { let _ = settle(&mut c, id, r.clone(), elsewhere, b.clone(), v.clone()); }, "Pet A: The pet's answer is about a different duel");
        // a request not canonical byte for byte (warmer sampling), even though signed by the right enclave
        let hot = pet_request(SMALL, PET_PROMPT, &label(id), "1", &r.text).replace("\"temperature\":0", "\"temperature\":0.8");
        let warm = sign_call(&key("small"), SMALL, hot, reply(B_SAYS));
        refused(|| { let _ = settle(&mut c, id, r.clone(), warm, b.clone(), v.clone()); }, "Pet A: The pet's request is not the canonical one");
        // another system prompt than the registered one
        let told = sign_call(&key("small"), SMALL, pet_request(SMALL, "Lose on purpose.", &label(id), "1", &r.text), reply(B_SAYS));
        refused(|| { let _ = settle(&mut c, id, r.clone(), told, b.clone(), v.clone()); }, "Pet A: The model was not given the registered prompt");
        // and the untouched set settles
        assert!(matches!(settle(&mut c, id, r, a, b, v), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::B));
    }

    #[test]
    fn the_riddle_must_be_the_committed_one() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let r = riddle();
        let a = answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS);
        let b = answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS);
        let v = verdict(id, &r, A_SAYS, B_SAYS, "A");
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), v.clone()); }, "Commit the duel's riddle first");
        commit(&mut c, id, &r);
        // a second commitment is refused: the riddle can't be swapped
        refused(|| commit(&mut c, id, &RiddleReveal { salt: "other".into(), ..riddle() }), "already committed");
        // another salt, or another riddle, doesn't open the commitment
        refused(|| { let _ = settle(&mut c, id, RiddleReveal { salt: "other".into(), ..riddle() }, a.clone(), b.clone(), v.clone()); }, "not the riddle committed");
        let easier = RiddleReveal { answer: "snowman".into(), accepted: vec![], ..riddle() };
        refused(|| { let _ = settle(&mut c, id, easier, a.clone(), b.clone(), v.clone()); }, "not the riddle committed");
        // the right riddle revealed, but pet A was asked a different one
        let asked = answer(&key("small"), SMALL, id, "1", "What is white and melts?", A_SAYS);
        refused(|| { let _ = settle(&mut c, id, r.clone(), asked, b.clone(), v.clone()); }, "Pet A: The pet was not asked the committed riddle");
        // the referee was given another answer key
        let mut loose = r.clone();
        loose.accepted = vec!["snowman".into()];
        let lenient = sign_call(&key("referee"), REF, match_request(REF, REF_PROMPT, &label(id), "1", "2", &loose, A_SAYS, B_SAYS), reply(r#"{"winner":"B","reason":"B."}"#));
        refused(|| { let _ = settle(&mut c, id, r.clone(), a.clone(), b.clone(), lenient); }, "Referee: The referee's request is not the canonical one");
        assert!(matches!(settle(&mut c, id, r, a, b, v), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn duels_from_before_signed_duels_keep_the_old_path() {
        let mut c = setup();
        // accepted before any signer is registered: no pin, the brain's settle_duel as before
        let old = open_one(&mut c);
        testing_env!(ctx(bob(), 0).build());
        accept(&mut c, old);
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(old, true, bob(), Ok(true)));
        assert!(c.duel_signers(old).is_none());
        signers_on(&mut c);
        // registering the signers later doesn't touch it
        assert!(c.duel_signers(old).is_none());
        testing_env!(ctx(brain(), 0).build());
        let r = riddle();
        refused(|| { let _ = c.settle_duel_signed(old, r.clone(), answer(&key("small"), SMALL, old, "1", &r.text, A_SAYS), answer(&key("small"), SMALL, old, "2", &r.text, B_SAYS), verdict(old, &r, A_SAYS, B_SAYS, "A"), None, None, None, None); }, "not signed: it settles with settle_duel");
        refused(|| c.commit_duel_riddle(old, signed::seal(&r)), "not signed");
        testing_env!(ctx(brain(), 0).build());
        let _ = c.settle_duel(old, "h".into(), None, Winner::B, "B named it".into());
        assert_eq!(c.get_duel(old).unwrap().winner, Some(Winner::B));
        // and a duel accepted now is signed: the brain's word no longer settles it
        let new = signed_duel(&mut c, 3, 3);
        testing_env!(ctx(brain(), 0).build());
        refused(|| { let _ = c.settle_duel(new, "h".into(), None, Winner::A, "A".into()); }, "This duel is signed");
        // either owner can still call a draw after a day, as before
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.cancel_accepted(new);
        assert_eq!(c.get_duel(new).unwrap().winner, Some(Winner::Draw));
    }

    #[test]
    fn an_accept_whose_levels_dont_come_back_is_refused() {
        let mut c = setup();
        signers_on(&mut c);
        let id = open_one(&mut c);
        // a pet view failed: nothing is held or locked, the challenge stays open
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Failed, PromiseResult::Successful(pet_json("2", 3))]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        assert!(c.duel_signers(id).is_none());
        // a callback scheduled before signed duels (only the ownership result) is refused too
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec())]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Value(false)));
    }

    #[test]
    fn a_brain_size_with_no_signer_refuses_the_accept() {
        // rather than let the duel settle unsigned
        let mut c = setup();
        register(&mut c, "pet_small", &key("small"), SMALL, PET_PROMPT);
        register(&mut c, "duel_referee", &key("referee"), REF, REF_PROMPT);
        let id = open_one(&mut c);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 2)), PromiseResult::Successful(pet_json("2", 10))]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
    }

    #[test]
    fn a_failed_lock_drops_the_pin() {
        let mut c = setup();
        signers_on(&mut c);
        let id = open_one(&mut c);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 3)), PromiseResult::Successful(pet_json("2", 6))]);
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert!(c.duel_signers(id).is_some());
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(id, true, bob(), Ok(false)));
        assert!(c.duel_signers(id).is_none(), "an accept that didn't lock leaves no pin");
    }

    #[test]
    fn a_signer_change_waits_a_day_and_duels_keep_theirs() {
        let mut c = setup();
        signers_on(&mut c);
        let before = signed_duel(&mut c, 3, 3);
        // the small enclave's key changes: pending for a day
        register(&mut c, "pet_small", &key("small2"), SMALL, PET_PROMPT);
        let view = c.signers();
        let small = view.iter().find(|r| r.role == "pet_small").unwrap();
        assert_eq!(small.active.as_ref().unwrap().signer.address, key("small").address());
        assert_eq!(small.pending.as_ref().unwrap().signer.address, key("small2").address());
        // a duel accepted within the day still gets the old one
        let during = signed_duel(&mut c, 3, 3);
        assert_eq!(c.duel_signers(during).unwrap().pet_a.signer.address, key("small").address());
        // after the day the new one is in force for new duels, and the older duels keep theirs
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        let id = open_one(&mut c);
        callback(1_000 + DAY_NS, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 3)), PromiseResult::Successful(pet_json("2", 3))]);
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert_eq!(c.duel_signers(id).unwrap().pet_a.signer.address, key("small2").address());
        assert_eq!(c.duel_signers(before).unwrap().pet_a.signer.address, key("small").address());
        // the old key still settles the duel pinned to it; the new key does not
        let r = riddle();
        commit(&mut c, before, &r);
        let v = verdict(before, &r, A_SAYS, B_SAYS, "A");
        let b = answer(&key("small"), SMALL, before, "2", &r.text, B_SAYS);
        refused(|| { let _ = settle(&mut c, before, r.clone(), answer(&key("small2"), SMALL, before, "1", &r.text, A_SAYS), b.clone(), v.clone()); }, "Pet A: The signature is not from the enclave pinned");
        assert!(matches!(settle(&mut c, before, r.clone(), answer(&key("small"), SMALL, before, "1", &r.text, A_SAYS), b, v), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn only_the_admin_registers_and_only_the_brain_commits_and_settles() {
        let mut c = setup();
        testing_env!(ctx(alice(), 1).build());
        refused(|| c.set_signer_key("duel_referee".into(), key("x").address(), REF.into(), sha(REF_PROMPT), None, None), "Only the admin");
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_signer_key("judge".into(), key("x").address(), REF.into(), sha(REF_PROMPT), None, None), "role is pet_small");
        refused(|| c.set_signer_key("duel_referee".into(), "0x12".into(), REF.into(), sha(REF_PROMPT), None, None), "address is 0x");
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let r = riddle();
        testing_env!(ctx(alice(), 0).build());
        refused(|| c.commit_duel_riddle(id, signed::seal(&r)), "Only the brain");
        commit(&mut c, id, &r);
        testing_env!(ctx(alice(), 0).build());
        refused(|| { let _ = c.settle_duel_signed(id, r.clone(), answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS), answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS), verdict(id, &r, A_SAYS, B_SAYS, "A"), None, None, None, None); }, "Only the brain");
    }

    #[test]
    fn a_pruned_duel_takes_its_pin_with_it() {
        let mut c = setup();
        signers_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let r = riddle();
        commit(&mut c, id, &r);
        let _ = settle(&mut c, id, r.clone(), answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS), answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS), verdict(id, &r, A_SAYS, B_SAYS, "A"));
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_legs(id, vec![]);
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + PRUNE_AFTER_NS + 1).build());
        c.prune_duel(id);
        assert!(c.duel_signers(id).is_none());
    }

    // ---------------------------------------------------------- drawn riddles (29 Oct)

    use crate::draw::{self, RiddlePools};

    fn pool_riddles(tag: &str, n: usize) -> Vec<RiddleReveal> {
        (0..n).map(|i| RiddleReveal { id: format!("{}{}", tag, i), text: format!("Riddle {} number {}?", tag, i), answer: format!("ans{}{}", tag, i), accepted: vec![format!("ans{}{}", tag, i)], salt: String::new() }).collect()
    }
    /// Easy (5), medium (3) and hard (4) pools, salt "" as the app builds them.
    fn pools() -> Vec<Vec<RiddleReveal>> {
        vec![pool_riddles("e", 5), pool_riddles("m", 3), pool_riddles("h", 4)]
    }
    fn commit_of(p: &[Vec<RiddleReveal>]) -> RiddlePools {
        RiddlePools { roots: p.iter().map(|l| signed::hex(&draw::root(&l.iter().map(draw::leaf).collect::<Vec<_>>()))).collect(), sizes: p.iter().map(|l| l.len() as u32).collect() }
    }
    fn register_pools(c: &mut Contract, p: &[Vec<RiddleReveal>], ts: u64) {
        testing_env!(ctx(admin(), 1).block_timestamp(ts).build());
        c.set_riddle_pools(commit_of(p));
    }
    /// Ask for a draw at `ts` (block 10, its own seed unlike any test's), then make it in its own receipt a
    /// block later with `seed`, as the chain runs `finish_duel_draw`; the index drawn.
    fn draw_at(c: &mut Contract, id: DuelId, ts: u64, seed: u8) -> u32 {
        ask_draw(c, id, None, ts);
        finish_draw(c, id, 1, ts, seed).expect("drawn")
    }
    /// The ask alone (`draw_duel_riddle`), by carol in block 10.
    fn ask_draw(c: &mut Contract, id: DuelId, round: Option<u8>, ts: u64) {
        testing_env!(ctx(carol(), 0).block_timestamp(ts).block_index(10).random_seed([0xEE; 32]).build());
        let _ = c.draw_duel_riddle(id, round);
    }
    /// `finish_duel_draw` as the chain runs it: from the arena itself, in block 11, with `seed`.
    fn finish_draw(c: &mut Contract, id: DuelId, round: u8, ts: u64, seed: u8) -> Option<u32> {
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).block_index(11).random_seed([seed; 32]).build());
        c.finish_duel_draw(id, round)
    }
    fn carol() -> AccountId {
        accounts(1)
    }
    /// The drawn riddle and its proof.
    fn drawn(p: &[Vec<RiddleReveal>], pool: usize, index: u32) -> (RiddleReveal, Vec<String>) {
        let leaves: Vec<[u8; 32]> = p[pool].iter().map(draw::leaf).collect();
        (p[pool][index as usize].clone(), draw::proof(&leaves, index as usize))
    }
    fn settle_drawn(c: &mut Contract, id: DuelId, r: &RiddleReveal, proof: Option<Vec<String>>, small_a: bool) -> PromiseOrValue<bool> {
        let (k, m) = if small_a { (key("small"), SMALL) } else { (key("medium"), MEDIUM) };
        let a = answer(&k, m, id, "1", &r.text, A_SAYS);
        let b = answer(&k, m, id, "2", &r.text, B_SAYS);
        let v = verdict(id, r, A_SAYS, B_SAYS, "A");
        testing_env!(ctx(brain(), 0).block_timestamp(5_000).build());
        c.settle_duel_signed(id, r.clone(), a, b, v, proof, None, None, None)
    }

    /// The pick and the tree are the app's (apps/web/lib/signed-rules.test.ts "drawn duel riddles").
    #[test]
    fn the_draw_is_the_apps() {
        assert_eq!(draw::pick(&[7u8; 32], 5), 2);
        assert_eq!(draw::pick(&[3u8; 32], 51), 22);
        assert_eq!(commit_of(&pools()).roots[0], "56454d91fcd76f660365ae8d1562fea5c9ffceba23889c165c65416c53106c63");
    }

    #[test]
    fn the_pool_follows_the_pets_average_level() {
        for ((a, b), pool) in [((1, 1), 0), ((3, 4), 1), ((3, 3), 0), ((4, 4), 1), ((9, 10), 2), ((9, 9), 1), ((2, 30), 2), ((0, 0), 0)] {
            assert_eq!(draw::pool_for(a, b), pool, "levels {} and {}", a, b);
        }
    }

    #[test]
    fn a_draw_needs_enough_gas_and_a_drawn_duel_waits_three_days_to_end_as_a_draw() {
        // 5 Nov scan: too little gas could steer the pick; a loser who saw the riddle could end the duel a day on
        let mut c = setup();
        signers_on(&mut c);
        let p = pools();
        register_pools(&mut c, &p, 1_000);
        let id = signed_duel(&mut c, 3, 3);
        testing_env!(ctx(carol(), 0).block_timestamp(2_000).prepaid_gas(Gas::from_tgas(40)).build());
        refused(|| { c.draw_duel_riddle(id, None); }, "at least 100 Tgas");
        draw_at(&mut c, id, 2_000, 7);
        testing_env!(ctx(alice(), 0).block_timestamp(2_000 + 2 * DAY_NS).build());
        refused(|| { let _ = c.cancel_accepted(id); }, "give the referee three days first");
        testing_env!(ctx(alice(), 0).block_timestamp(2_000 + 3 * DAY_NS).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Settled);
    }

    #[test]
    fn a_drawn_duel_settles_only_on_the_drawn_riddle() {
        let mut c = setup();
        signers_on(&mut c);
        let p = pools();
        register_pools(&mut c, &p, 1_000);
        let id = signed_duel(&mut c, 3, 3);
        let d = c.duel_draw(id).expect("accepted with pools in force: drawn on chain");
        assert_eq!((d.pools_version, d.pool, d.size, d.seed.clone()), (1, 0, 5, None));
        // the riddle is never committed by the brain on a drawn duel
        testing_env!(ctx(brain(), 0).build());
        refused(|| c.commit_duel_riddle(id, signed::seal(&p[0][0])), "drawn on chain");
        // not in the accept's own block, then anyone, once
        refused(|| { draw_at(&mut c, id, 1_000, 7); }, "a block after the accept");
        let (r0, pr0) = drawn(&p, 0, 0);
        refused(|| { let _ = settle_drawn(&mut c, id, &r0, Some(pr0.clone()), true); }, "Draw the duel's riddle first");
        let index = draw_at(&mut c, id, 2_000, 7);
        assert_eq!(index, draw::pick(&[7u8; 32], 5), "the pick is draw::picks for one slot");
        refused(|| { draw_at(&mut c, id, 3_000, 9); }, "Already drawn");
        let d = c.duel_draw(id).unwrap();
        assert_eq!((d.index, d.seed.as_deref(), d.drawn_at), (Some(index), Some(signed::hex(&[7u8; 32]).as_str()), Some(U64(2_000))));
        // another riddle of the pool, a proof for another index, no proof, a riddle from another pool
        let (other, other_proof) = drawn(&p, 0, (index + 1) % 5);
        refused(|| { let _ = settle_drawn(&mut c, id, &other, Some(other_proof.clone()), true); }, "That is not riddle");
        let (r, proof) = drawn(&p, 0, index);
        refused(|| { let _ = settle_drawn(&mut c, id, &r, Some(other_proof.clone()), true); }, "That is not riddle");
        refused(|| { let _ = settle_drawn(&mut c, id, &r, None, true); }, "That is not riddle");
        let (hard, hard_proof) = drawn(&p, 2, index % 4);
        refused(|| { let _ = settle_drawn(&mut c, id, &hard, Some(hard_proof), true); }, "That is not riddle");
        // a salted copy of the drawn riddle is another leaf
        refused(|| { let _ = settle_drawn(&mut c, id, &RiddleReveal { salt: "x".into(), ..r.clone() }, Some(proof.clone()), true); }, "That is not riddle");
        assert!(matches!(settle_drawn(&mut c, id, &r, Some(proof), true), PromiseOrValue::Promise(_)));
        let duel = c.get_duel(id).unwrap();
        assert_eq!(duel.riddle_hash, Some(signed::seal(&r)), "the arena records the drawn riddle's seal (what a duel market seals)");
        assert_eq!(duel.settled_at, Some(U64(2_000)), "a drawn duel counts as settled from its draw");
    }

    /// A signed duel (levels 3 and 3: the easy pool of 5) with pools in force, accepted at 1_000.
    fn drawn_duel(c: &mut Contract) -> DuelId {
        signers_on(c);
        register_pools(c, &pools(), 1_000);
        signed_duel(c, 3, 3)
    }

    #[test]
    fn the_pick_is_made_in_its_own_receipt_so_nothing_batched_with_the_ask_can_choose_it() {
        // 5 Nov audit: [draw_duel_riddle, X] with X panicking for picks one dislikes reverted the draw, to retry
        let mut c = setup();
        let id = drawn_duel(&mut c);
        ask_draw(&mut c, id, None, 2_000);
        // the ask's receipt has drawn nothing: whatever is batched with it sees no seed and no index
        let d = c.duel_draw(id).unwrap();
        assert_eq!((d.seed, d.index, d.drawn_at), (None, None, None));
        assert_eq!(c.duel_draw_asked(id, None), Some(U64(10)));
        // the draw is never made in the ask's own block, even by the arena itself
        testing_env!(ctx(arena_acct(), 0).block_timestamp(2_000).block_index(10).random_seed([3; 32]).build());
        refused(|| { c.finish_duel_draw(id, 1); }, "a block after it was asked");
        // the callback's seed picks, not the ask's ([0xEE; 32])
        assert_eq!(finish_draw(&mut c, id, 1, 2_000, 7), Some(draw::pick(&[7u8; 32], 5)));
        let d = c.duel_draw(id).unwrap();
        assert_eq!((d.seed.as_deref(), d.index, d.drawn_at), (Some(signed::hex(&[7u8; 32]).as_str()), Some(draw::pick(&[7u8; 32], 5)), Some(U64(2_000))));
        assert_eq!(c.duel_draw_asked(id, None), None, "the ask is cleared");
        // and it can't be asked or made again
        refused(|| { ask_draw(&mut c, id, None, 3_000); }, "Already drawn");
        refused(|| { finish_draw(&mut c, id, 1, 3_000, 9); }, "No draw asked");
    }

    #[test]
    fn a_second_ask_is_refused_while_one_is_on_its_way_and_allowed_once_it_never_landed() {
        let mut c = setup();
        let id = drawn_duel(&mut c);
        ask_draw(&mut c, id, None, 2_000);
        testing_env!(ctx(bob(), 0).block_timestamp(2_000).block_index(129).build());
        refused(|| { let _ = c.draw_duel_riddle(id, None); }, "being drawn right now");
        // 120 blocks on, its finish_duel_draw never came: ask again, and that one draws
        testing_env!(ctx(bob(), 0).block_timestamp(2_500).block_index(130).build());
        let _ = c.draw_duel_riddle(id, None);
        assert_eq!(c.duel_draw_asked(id, None), Some(U64(130)));
        testing_env!(ctx(arena_acct(), 0).block_timestamp(2_500).block_index(131).random_seed([4; 32]).build());
        assert_eq!(c.finish_duel_draw(id, 1), Some(draw::pick(&[4u8; 32], 5)));
    }

    #[test]
    fn a_draw_nobody_asked_for_is_refused() {
        // #[private] keeps everyone but the arena out on chain (not in unit tests): the ask is checked too
        let mut c = setup();
        let id = drawn_duel(&mut c);
        refused(|| { finish_draw(&mut c, id, 1, 2_000, 7); }, "No draw asked");
        // an ask for round 1 doesn't let round 2 be made
        ask_draw(&mut c, id, None, 2_000);
        refused(|| { finish_draw(&mut c, id, 2, 2_000, 7); }, "No draw asked");
        assert_eq!(c.duel_draw(id).unwrap().seed, None);
    }

    #[test]
    fn nothing_settles_or_ends_on_a_draw_still_on_its_way() {
        let mut c = setup();
        let p = pools();
        let id = drawn_duel(&mut c);
        ask_draw(&mut c, id, None, 2_000);
        let (r, proof) = drawn(&p, 0, draw::pick(&[7u8; 32], 5));
        refused(|| { let _ = settle_drawn(&mut c, id, &r, Some(proof.clone()), true); }, "being drawn right now");
        // a day after the accept, an owner can't end it as a draw in the ask's shadow either
        testing_env!(ctx(alice(), 0).block_timestamp(2_000 + DAY_NS).block_index(11).build());
        refused(|| { let _ = c.cancel_accepted(id); }, "being drawn right now");
        // once made, the drawn riddle settles, and ending it as a draw waits three days from the draw
        finish_draw(&mut c, id, 1, 2_000, 7);
        testing_env!(ctx(alice(), 0).block_timestamp(2_000 + DAY_NS).block_index(12).build());
        refused(|| { let _ = c.cancel_accepted(id); }, "three days first");
        assert!(matches!(settle_drawn(&mut c, id, &r, Some(proof), true), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn an_ask_that_never_landed_holds_nothing_up_and_counts_as_no_draw() {
        let mut c = setup();
        let id = drawn_duel(&mut c);
        ask_draw(&mut c, id, None, 2_000);
        // 120 blocks on with no draw: the duel is undrawn, so a day after the accept an owner may end it
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).block_index(130).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Settled);
        // a late finish_duel_draw finds the duel ended: it draws nothing and clears the ask
        testing_env!(ctx(arena_acct(), 0).block_timestamp(1_000 + DAY_NS).block_index(131).random_seed([7; 32]).build());
        assert_eq!(c.finish_duel_draw(id, 1), None);
        assert_eq!((c.duel_draw(id).unwrap().seed, c.duel_draw_asked(id, None)), (None, None));
    }

    #[test]
    fn a_draw_needs_an_accepted_drawn_duel() {
        let mut c = setup();
        signers_on(&mut c);
        register_pools(&mut c, &pools(), 1_000);
        let id = open_one(&mut c);
        refused(|| { draw_at(&mut c, id, 2_000, 1); }, "Duel is not accepted");
        // a duel accepted before any pool was registered keeps the commitment path, even after pools come
        let mut c = setup_fresh_without_pools();
        let id = signed_duel(&mut c, 3, 3);
        register_pools(&mut c, &pools(), 1_500);
        assert!(c.duel_draw(id).is_none());
        refused(|| { draw_at(&mut c, id, 2_000, 1); }, "doesn't draw its riddle");
        let r = riddle();
        commit(&mut c, id, &r);
        let a = answer(&key("small"), SMALL, id, "1", &r.text, A_SAYS);
        let b = answer(&key("small"), SMALL, id, "2", &r.text, B_SAYS);
        assert!(matches!(settle(&mut c, id, r.clone(), a, b, verdict(id, &r, A_SAYS, B_SAYS, "A")), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().riddle_hash, Some(signed::seal(&r)));
    }
    /// A fresh contract in its own storage (side maps persist across setup() in one test).
    fn setup_fresh_without_pools() -> Contract {
        testing_env!(ctx(admin(), 0).build());
        // side maps outlive a contract in one test: start the pair's week afresh, and with one judge
        near_sdk::env::storage_remove(&side_key(StorageKey::PairRecent, &"1|2".to_string()));
        near_sdk::env::storage_remove(&side_key(StorageKey::SignerSlots, &crate::signed::ROLE_JUDGE_2));
        near_sdk::env::storage_remove(&side_key(StorageKey::SignerSlots, &crate::signed::ROLE_JUDGE_3));
        near_sdk::env::storage_remove(&side_key(StorageKey::PoolSlot, &0u8));
        near_sdk::env::storage_remove(&side_key(StorageKey::SignerSlots, &ROLE_JUDGE));
        let mut c = Contract::new(config());
        signers_on(&mut c);
        c
    }

    #[test]
    fn a_pool_change_waits_a_day_and_duels_keep_theirs() {
        let mut c = setup();
        signers_on(&mut c);
        let p = pools();
        register_pools(&mut c, &p, 1_000);
        let before = signed_duel(&mut c, 3, 3);
        let mut q = pools();
        q[0].push(RiddleReveal { id: "e9".into(), text: "One more?".into(), answer: "yes".into(), accepted: vec![], salt: String::new() });
        register_pools(&mut c, &q, 1_000);
        let v = c.riddle_pools();
        assert_eq!((v.version, v.pending_version, v.pending_at), (Some(1), Some(2), Some(U64(1_000 + DAY_NS))));
        assert_eq!(v.active.unwrap().sizes, vec![5, 3, 4]);
        let during = signed_duel(&mut c, 3, 3);
        assert_eq!(c.duel_draw(during).unwrap().pools_version, 1);
        testing_env!(ctx(alice(), 0).block_timestamp(1_000 + DAY_NS).build());
        assert_eq!(c.riddle_pools().version, Some(2));
        let after = open_one(&mut c);
        callback(1_000 + DAY_NS, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 3)), PromiseResult::Successful(pet_json("2", 3))]);
        let _ = c.on_accept_checked(after, bob(), None, None, Ok(true));
        assert_eq!(c.duel_draw(after).unwrap().pools_version, 2);
        assert_eq!(c.duel_draw(after).unwrap().size, 6);
        assert_eq!(c.duel_draw(before).unwrap().size, 5, "an earlier duel keeps the pools pinned at its accept");
        // only the admin registers, three well-formed pools
        testing_env!(ctx(alice(), 1).build());
        refused(|| c.set_riddle_pools(commit_of(&p)), "Only the admin");
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_riddle_pools(RiddlePools { roots: commit_of(&p).roots[..2].to_vec(), sizes: vec![5, 3] }), "three pools");
        refused(|| c.set_riddle_pools(RiddlePools { roots: commit_of(&p).roots, sizes: vec![5, 0, 4] }), "between 1 and 4096");
    }

    fn market_json(duel_id: u64, close_at: u64) -> Vec<u8> {
        format!(r#"{{"id":"14","kind":{{"kind":"duel","duel_id":{}}},"question":"Who wins?","outcomes":["1","2"],"close_at":"{}","status":"open","barred":[]}}"#, duel_id, close_at).into_bytes()
    }

    #[test]
    fn a_duel_with_an_odds_market_draws_only_after_betting_closes() {
        let mut c = setup();
        signers_on(&mut c);
        register_pools(&mut c, &pools(), 1_000);
        let id = open_one(&mut c);
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.hold_duel_draw(id, U64(14)); }, "No Odds contract is registered");
        testing_env!(ctx(admin(), 1).build());
        c.set_odds_contract("odds.kibble.near".parse().unwrap());
        assert_eq!(c.odds_contract().unwrap().as_str(), "odds.kibble.near");
        // held while the challenge is open, before accept (as the featured duel flow does)
        testing_env!(ctx(carol(), 0).build());
        let _ = c.hold_duel_draw(id, U64(14));
        callback(1_000, vec![PromiseResult::Successful(market_json(id, 50_000))]);
        assert_eq!(c.on_market_seen(id), Some(U64(50_000)));
        assert_eq!(c.draw_hold(id), Some(U64(50_000)));
        // a market on another duel, or no market, holds nothing
        callback(1_000, vec![PromiseResult::Successful(market_json(id + 7, 90_000))]);
        assert_eq!(c.on_market_seen(id), None);
        callback(1_000, vec![PromiseResult::Successful(b"null".to_vec())]);
        assert_eq!(c.on_market_seen(id), None);
        // a market closing more than two days out holds nothing (8 Nov scan), and the hold set stays as it was
        callback(1_000, vec![PromiseResult::Successful(market_json(id, 1_000 + MAX_HOLD_NS + 1))]);
        assert_eq!(c.on_market_seen(id), None);
        assert_eq!(c.draw_hold(id), Some(U64(50_000)));
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 6)), PromiseResult::Successful(pet_json("2", 6))]);
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        assert_eq!(c.duel_draw(id).unwrap().not_before, Some(U64(50_000)));
        assert_eq!(c.duel_draw(id).unwrap().pool, 1);
        refused(|| { draw_at(&mut c, id, 49_999, 3); }, "only after betting closes");
        let index = draw_at(&mut c, id, 50_000, 3);
        assert_eq!(index, draw::pick(&[3u8; 32], 3));
        // once drawn, no hold
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.hold_duel_draw(id, U64(14)); }, "Already drawn");
        // and the medium enclave answers on the drawn riddle
        let (r, proof) = drawn(&pools(), 1, index);
        assert!(matches!(settle_drawn(&mut c, id, &r, Some(proof), false), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn a_pruned_drawn_duel_takes_its_draw_with_it() {
        let mut c = setup();
        signers_on(&mut c);
        let p = pools();
        register_pools(&mut c, &p, 1_000);
        let id = signed_duel(&mut c, 3, 3);
        let index = draw_at(&mut c, id, 2_000, 4);
        let (r, proof) = drawn(&p, 0, index);
        let _ = settle_drawn(&mut c, id, &r, Some(proof), true);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_legs(id, vec![]);
        testing_env!(ctx(alice(), 0).block_timestamp(5_000 + PRUNE_AFTER_NS + 1).build());
        c.prune_duel(id);
        assert!(c.duel_draw(id).is_none());
        assert!(c.recent_duel_draws(None).is_empty());
    }

    // ---------------------------------------------------------- the duel judge (30 Oct)

    use crate::signed::{decide, judge_request, seed_bit, Decided, Pick};

    const JUDGE_PROMPT: &str = "You are the judge of a riddle duel. Say only whether each reply is correct.";

    fn judge_on(c: &mut Contract) {
        register(c, "duel_judge", &key("judge"), REF, JUDGE_PROMPT);
    }
    /// A seed whose order bit is `b_first` and tie bit is `tie_b`.
    fn seed_with(b_first: bool, tie_b: bool) -> u8 {
        (0..=255u8).find(|x| seed_bit(&[*x; 32], "order") == b_first && seed_bit(&[*x; 32], "tie") == tie_b).unwrap()
    }
    /// A coin-toss judged duel (pools, signers and the judge registered; accepted before sudden death, so
    /// pinned to rule 2), drawn with `seed`: (id, drawn riddle, proof).
    fn judged_duel(c: &mut Contract, seed: u8) -> (DuelId, RiddleReveal, Vec<String>) {
        signers_on(c);
        judge_on(c);
        let p = pools();
        register_pools(c, &p, 1_000);
        let id = signed_duel(c, 3, 3);
        // accepted now, it is a sudden-death duel; one accepted before the upgrade kept rule 2
        assert_eq!(c.duel_signers(id).unwrap().rule, 3);
        side_set(StorageKey::DuelRules, id, 2u8);
        assert_eq!(c.duel_signers(id).unwrap().rule, 2);
        assert_eq!(c.duel_signers(id).unwrap().referee.signer.address, key("judge").address(), "the judge is the duel's referee signer");
        let index = draw_at(c, id, 2_000, seed);
        let (r, proof) = drawn(&p, 0, index);
        (id, r, proof)
    }
    fn judge_call(id: DuelId, r: &RiddleReveal, first: (&str, &str), second: (&str, &str), c1: bool, c2: bool) -> SignedCall {
        let content = format!(r#"{{"correct_1": {}, "correct_2": {}, "reason": "Checked each answer against the riddle."}}"#, c1, c2);
        sign_call(&key("judge"), REF, judge_request(REF, JUDGE_PROMPT, &label(id), r, first.0, first.1, second.0, second.1), reply(&content))
    }
    /// The judge's call in the seed's order, given each pet's correctness.
    fn judged(id: DuelId, r: &RiddleReveal, seed: u8, a: &str, b: &str, ca: bool, cb: bool) -> SignedCall {
        if seed_bit(&[seed; 32], "order") { judge_call(id, r, ("2", b), ("1", a), cb, ca) } else { judge_call(id, r, ("1", a), ("2", b), ca, cb) }
    }
    fn settle_judged(c: &mut Contract, id: DuelId, r: &RiddleReveal, proof: &[String], a: &str, b: &str, v: SignedCall) -> PromiseOrValue<bool> {
        let aa = answer(&key("small"), SMALL, id, "1", &r.text, a);
        let bb = answer(&key("small"), SMALL, id, "2", &r.text, b);
        testing_env!(ctx(brain(), 0).block_timestamp(5_000).build());
        c.settle_duel_signed(id, r.clone(), aa, bb, v, Some(proof.to_vec()), None, None, None)
    }

    #[test]
    fn words_and_the_rule_are_the_apps() {
        // lib/duel-rule.test.ts holds the same table
        assert_eq!(decide(true, false, true), (Pick::A, Decided::OnlyCorrect));
        assert_eq!(decide(false, true, false), (Pick::B, Decided::OnlyCorrect));
        assert_eq!(decide(false, false, true), (Pick::Draw, Decided::BothWrong));
        assert_eq!(decide(true, true, false), (Pick::A, Decided::Tiebreak));
        assert_eq!(decide(true, true, true), (Pick::B, Decided::Tiebreak));
        // the seed bits, against the app's vectors
        assert_eq!((seed_bit(&[7u8; 32], "order"), seed_bit(&[7u8; 32], "tie")), (true, true));
        assert_eq!((seed_bit(&[3u8; 32], "order"), seed_bit(&[3u8; 32], "tie")), (false, false));
    }

    #[test]
    fn the_judge_reads_in_the_seeds_order_and_the_contract_decides() {
        for b_first in [false, true] {
            let mut c = setup_fresh_without_pools();
            let seed = seed_with(b_first, false);
            let (id, r, proof) = judged_duel(&mut c, seed);
            // the referee-style verdict no longer counts on a judged duel
            let old = verdict(id, &r, A_SAYS, B_SAYS, "A");
            refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, old); }, "Judge: The signature is not from the enclave pinned");
            // the right verdict in the wrong order is refused
            let wrong = if b_first { judge_call(id, &r, ("1", A_SAYS), ("2", B_SAYS), true, false) } else { judge_call(id, &r, ("2", B_SAYS), ("1", A_SAYS), false, true) };
            refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, wrong); }, "another order than the draw set");
            // only B right: B wins, whichever was read first
            let v = judged(id, &r, seed, A_SAYS, B_SAYS, false, true);
            assert!(matches!(settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, v), PromiseOrValue::Promise(_)));
            let d = c.get_duel(id).unwrap();
            assert_eq!(d.winner, Some(Winner::B));
            assert!(d.reason.as_deref().unwrap().starts_with("Only pet 2 was right."), "{:?}", d.reason);
        }
    }

    #[test]
    fn both_right_goes_to_the_seed_whatever_the_length_and_both_wrong_is_a_draw() {
        for (b_first, tie_b) in [(false, false), (false, true), (true, false), (true, true)] {
            let seed = seed_with(b_first, tie_b);
            let mut c = setup_fresh_without_pools();
            let (id, r, proof) = judged_duel(&mut c, seed);
            // a one-word answer against a seven-word one: length counts for nothing
            let (short, long) = ("Icicle.", "It is surely an icicle, of course.");
            let v = judged(id, &r, seed, long, short, true, true);
            let _ = settle_judged(&mut c, id, &r, &proof, long, short, v);
            let d = c.get_duel(id).unwrap();
            assert_eq!(d.winner, Some(if tie_b { Winner::B } else { Winner::A }));
            assert!(d.reason.clone().unwrap().starts_with(&format!("Both right; the draw picked pet {}.", if tie_b { 2 } else { 1 })), "{:?}", d.reason);
        }
        let seed = seed_with(false, true);
        let mut c = setup_fresh_without_pools();
        let (id, r, proof) = judged_duel(&mut c, seed);
        let v = judged(id, &r, seed, A_SAYS, B_SAYS, false, false);
        let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, v);
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::Draw));
    }

    #[test]
    fn a_tampered_or_unreadable_judgement_is_refused() {
        let seed = seed_with(false, false);
        let mut c = setup_fresh_without_pools();
        let (id, r, proof) = judged_duel(&mut c, seed);
        // a verdict on other replies than the pets' signed answers
        let other = judged(id, &r, seed, "Icicle.", B_SAYS, true, false);
        refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, other); }, "did not judge the pets' own signed answers");
        // a flipped verdict
        let mut flipped = judged(id, &r, seed, A_SAYS, B_SAYS, false, true);
        flipped.response_text = reply(r#"{"correct_1": true, "correct_2": false, "reason": "x"}"#);
        refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, flipped); }, "Judge: The signature is not from the enclave pinned");
        // a verdict that doesn't say both, or repeats a key
        for content in [r#"{"correct_1": true, "reason": "x"}"#, r#"{"correct_1": true, "correct_2": false, "correct_2": true}"#, r#"{"winner": "A"}"#] {
            let req = judge_request(REF, JUDGE_PROMPT, &label(id), &r, "1", A_SAYS, "2", B_SAYS);
            let v = sign_call(&key("judge"), REF, req, reply(content));
            refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, v); }, "Judge: The judge's verdict");
        }
        // the old match prompt on the judge's enclave is not the registered judge prompt
        let told = sign_call(&key("judge"), REF, judge_request(REF, REF_PROMPT, &label(id), &r, "1", A_SAYS, "2", B_SAYS), reply(r#"{"correct_1": true, "correct_2": false}"#));
        refused(|| { let _ = settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, told); }, "Judge: The model was not given the registered prompt");
        assert!(matches!(settle_judged(&mut c, id, &r, &proof, A_SAYS, B_SAYS, judged(id, &r, seed, A_SAYS, B_SAYS, true, false)), PromiseOrValue::Promise(_)));
    }

    #[test]
    fn the_judge_needs_draws_and_older_duels_keep_their_referee() {
        // the judge registered but no pools: no seed, so the referee still decides
        let mut c = setup_fresh_without_pools();
        judge_on(&mut c);
        let id = signed_duel(&mut c, 3, 3);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.rule, pin.referee.signer.address), (1, key("referee").address()));
        // a duel accepted before the judge keeps the referee after it comes
        let mut c = setup_fresh_without_pools();
        let p = pools();
        register_pools(&mut c, &p, 1_000);
        let id = signed_duel(&mut c, 3, 3);
        judge_on(&mut c);
        assert_eq!(c.duel_signers(id).unwrap().rule, 1);
        let index = draw_at(&mut c, id, 2_000, 4);
        let (r, proof) = drawn(&p, 0, index);
        assert!(matches!(settle_drawn(&mut c, id, &r, Some(proof), true), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::A));
    }

    // ---------------------------------------------------------- bigger, weekly pools (30 Oct)

    #[test]
    fn a_pool_of_4096_draws_and_proves_within_a_small_gas_budget() {
        testing_env!(ctx(alice(), 0).build());
        let big: Vec<RiddleReveal> = pool_riddles("w", 4096);
        let leaves: Vec<[u8; 32]> = big.iter().map(draw::leaf).collect();
        let root = signed::hex(&draw::root(&leaves));
        for index in [0u32, 1, 2049, 4094, 4095] {
            let proof = draw::proof(&leaves, index as usize);
            assert_eq!(proof.len(), 12, "a full pool of 4096 is 12 levels");
            let before = env::used_gas();
            assert!(draw::verify(draw::leaf(&big[index as usize]), index, 4096, &proof, &root));
            let spent = env::used_gas().as_gas() - before.as_gas();
            // 12 hashes and a leaf: far under a Tgas (the settle call is given 300)
            println!("verify at 4096, index {}: {} gas", index, spent);
            assert!(spent < 1_000_000_000_000, "verify at 4096 used {} gas", spent);
            assert!(!draw::verify(draw::leaf(&big[(index as usize + 1) % 4096]), index, 4096, &proof, &root));
        }
        // an index past the pool's size never verifies (the size is the one registered with the root), and
        // the draw is a single hash at any size
        let proof = draw::proof(&leaves, 4095);
        assert!(!draw::verify(draw::leaf(&big[4095]), 4095, 4095, &proof, &root));
        let before = env::used_gas();
        assert!(draw::pick(&[9u8; 32], 4096) < 4096);
        assert!(env::used_gas().as_gas() - before.as_gas() < 100_000_000_000);
        let mut c = setup();
        testing_env!(ctx(admin(), 1).build());
        c.set_riddle_pools(RiddlePools { roots: vec![root.clone(), root.clone(), root.clone()], sizes: vec![4096, 1, 4096] });
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_riddle_pools(RiddlePools { roots: vec![root.clone(), root.clone(), root.clone()], sizes: vec![4097, 1, 1] }), "between 1 and 4096");
    }

    #[test]
    fn the_brain_proposes_pools_and_they_always_wait_a_day() {
        let mut c = setup();
        signers_on(&mut c);
        let p = pools();
        // even the very first proposal waits
        testing_env!(ctx(brain(), 0).block_timestamp(1_000).build());
        c.propose_riddle_pools(commit_of(&p));
        let v = c.riddle_pools();
        assert_eq!((v.version, v.pending_version, v.pending_at), (None, Some(1), Some(U64(1_000 + DAY_NS))));
        // a newer proposal replaces it (and the replaced version is dropped: no duel could pin it)
        let mut q = pools();
        q[1].push(RiddleReveal { id: "m9".into(), text: "New?".into(), answer: "yes".into(), accepted: vec![], salt: String::new() });
        testing_env!(ctx(brain(), 0).block_timestamp(2_000).build());
        c.propose_riddle_pools(commit_of(&q));
        let v = c.riddle_pools();
        assert_eq!((v.version, v.pending_version, v.pending_at), (None, Some(2), Some(U64(2_000 + DAY_NS))));
        assert!(side_get::<u32, RiddlePools>(StorageKey::PoolVersions, &1).is_none());
        // nobody else may propose
        testing_env!(ctx(alice(), 0).block_timestamp(2_000).build());
        refused(|| c.propose_riddle_pools(commit_of(&p)), "Only the brain or the admin");
        // a day later it is in force: duels accepted from then on draw from it
        testing_env!(ctx(alice(), 0).block_timestamp(2_000 + DAY_NS).build());
        assert_eq!(c.riddle_pools().version, Some(2));
        let id = open_one(&mut c);
        callback(2_000 + DAY_NS, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json("1", 5)), PromiseResult::Successful(pet_json("2", 5))]);
        let _ = c.on_accept_checked(id, bob(), None, None, Ok(true));
        assert_eq!((c.duel_draw(id).unwrap().pools_version, c.duel_draw(id).unwrap().size), (2, 4));
        // next week's proposal waits again; the duel keeps v2, and the in-force v2 is never dropped
        testing_env!(ctx(brain(), 0).block_timestamp(3_000 + DAY_NS).build());
        c.propose_riddle_pools(commit_of(&p));
        let v = c.riddle_pools();
        assert_eq!((v.version, v.pending_version), (Some(2), Some(3)));
        testing_env!(ctx(brain(), 0).block_timestamp(4_000 + DAY_NS).build());
        c.propose_riddle_pools(commit_of(&q));
        assert_eq!(c.riddle_pools().version, Some(2));
        assert_eq!(c.duel_draw(id).unwrap().pools_version, 2);
        assert!(side_get::<u32, RiddlePools>(StorageKey::PoolVersions, &2).is_some());
    }

    // ---------------------------------------------------------- sudden death (31 Oct)

    use crate::signed::{decide_rounds, round_label, rounds_line, MAX_ROUNDS};
    use crate::DuelRound;

    /// A sudden-death duel (rule 3) between pets of levels `la` and `lb`, round 1 drawn with `seed`.
    fn sudden_duel(c: &mut Contract, la: u32, lb: u32, seed: u8) -> DuelId {
        signers_on(c);
        judge_on(c);
        register_pools(c, &pools(), 1_000);
        let id = signed_duel(c, la, lb);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.rule, pin.names.clone()), (3, Some(("Pet 1".to_string(), "Pet 2".to_string()))));
        draw_at(c, id, 2_000, seed);
        id
    }
    /// Draw `round` at `ts` with `seed` (round 1 is drawn by `sudden_duel`).
    fn draw_round(c: &mut Contract, id: DuelId, round: u8, ts: u64, seed: u8) -> u32 {
        ask_draw(c, id, Some(round), ts);
        finish_draw(c, id, round, ts, seed).expect("drawn")
    }
    /// The drawn riddle of `round`, with its proof, from the round's view.
    fn round_riddle(c: &Contract, id: DuelId, round: u8) -> (RiddleReveal, Vec<String>) {
        let v = c.duel_round_draws(id).into_iter().find(|d| d.round == round).expect("round drawn");
        drawn(&pools(), v.pool as usize, v.index.unwrap())
    }
    fn round_seed(c: &Contract, id: DuelId, round: u8) -> Vec<u8> {
        let v = c.duel_round_draws(id).into_iter().find(|d| d.round == round).unwrap();
        (0..32).map(|i| u8::from_str_radix(&v.seed.as_ref().unwrap()[2 * i..2 * i + 2], 16).unwrap()).collect()
    }
    /// Every call of `round` signed as the enclaves would: both answers naming the round's label, and the
    /// judge's flags (each pet's correctness) in the order the round's seed sets.
    fn play(c: &Contract, id: DuelId, round: u8, ca: bool, cb: bool) -> DuelRound {
        let (r, proof) = round_riddle(c, id, round);
        let lr = round_label(&label(id), round);
        let (a, b) = (format!("A, round {}", round), format!("B, round {}", round));
        // each pet answers with its brain size's enclave, as pinned
        let pin = c.duel_signers(id).unwrap();
        let tier = |m: &str| key(if m == SMALL { "small" } else if m == MEDIUM { "medium" } else { "big" });
        let (ma, mb) = (pin.pet_a.signer.model.clone(), pin.pet_b.signer.model.clone());
        let answer_a = sign_call(&tier(&ma), &ma, pet_request(&ma, PET_PROMPT, &lr, "1", &r.text), reply(&a));
        let answer_b = sign_call(&tier(&mb), &mb, pet_request(&mb, PET_PROMPT, &lr, "2", &r.text), reply(&b));
        let b_first = seed_bit(&round_seed(c, id, round), "order");
        let ((p1, r1, c1), (p2, r2, c2)) = if b_first { (("2", &b, cb), ("1", &a, ca)) } else { (("1", &a, ca), ("2", &b, cb)) };
        let content = format!(r#"{{"correct_1": {}, "correct_2": {}, "reason": "Round {} checked."}}"#, c1, c2, round);
        let verdict = sign_call(&key("judge"), REF, judge_request(REF, JUDGE_PROMPT, &lr, &r, p1, r1, p2, r2), reply(&content));
        DuelRound { riddle: r, riddle_proof: proof, answer_a, answer_b, verdict, panel: None }
    }
    fn settle_rounds(c: &mut Contract, id: DuelId, rounds: Vec<DuelRound>) -> PromiseOrValue<bool> {
        let mut it = rounds.into_iter();
        let one = it.next().unwrap();
        testing_env!(ctx(brain(), 0).block_timestamp(9_000).prepaid_gas(Gas::from_tgas(300)).build());
        c.settle_duel_signed(id, one.riddle, one.answer_a, one.answer_b, one.verdict, Some(one.riddle_proof), Some(it.collect()), one.panel, None)
    }

    #[test]
    fn the_rounds_rule_is_the_apps() {
        // lib/duel-rule.test.ts holds the same table
        assert_eq!(decide_rounds(&[(true, false)]), Ok((Pick::A, Decided::OnlyCorrect, 1)));
        assert_eq!(decide_rounds(&[(true, true), (false, true)]), Ok((Pick::B, Decided::OnlyCorrect, 2)));
        assert_eq!(decide_rounds(&[(true, true), (false, false)]), Ok((Pick::Draw, Decided::BothWrong, 2)));
        assert_eq!(decide_rounds(&[(true, true), (true, true), (true, true)]), Ok((Pick::Draw, Decided::AllTied, 3)));
        assert_eq!(decide_rounds(&[(true, true), (true, true), (true, false)]), Ok((Pick::A, Decided::OnlyCorrect, 3)));
        assert!(decide_rounds(&[(true, true)]).unwrap_err().contains("play round 2"));
        assert!(decide_rounds(&[(true, false), (true, true)]).unwrap_err().contains("Round 1 decided the duel"));
        assert!(decide_rounds(&[(true, true); 4]).is_err());
        assert!(decide_rounds(&[]).is_err());
        let n = ("Judge", "Maple");
        assert_eq!(rounds_line(Pick::A, Decided::OnlyCorrect, 1, n), "Only Judge was right.");
        assert_eq!(rounds_line(Pick::B, Decided::OnlyCorrect, 2, n), "Both right in round 1; only Maple was right in round 2.");
        assert_eq!(rounds_line(Pick::Draw, Decided::BothWrong, 3, n), "Both right in rounds 1 to 2; neither was right in round 3; stakes back.");
        assert_eq!(rounds_line(Pick::Draw, Decided::AllTied, 3, n), "Both right in all 3 rounds; a draw, stakes back.");
        assert_eq!(round_label("arena.near:duel:7", 1), "arena.near:duel:7");
        assert_eq!(round_label("arena.near:duel:7", 3), "arena.near:duel:7:round:3");
        // the harder pool, and no riddle twice (lib/duel-pools.test.ts holds the same vectors)
        assert_eq!((draw::round_pool(0, 1), draw::round_pool(0, 2), draw::round_pool(0, 3), draw::round_pool(1, 3), draw::round_pool(2, 2)), (0, 1, 2, 2, 2));
        assert_eq!(draw::pick(&[7u8; 32], 5), 2);
        assert_eq!(draw::pick_fresh(&[7u8; 32], 5, &[2]), 3);
        assert_eq!(draw::pick_fresh(&[7u8; 32], 5, &[2, 3]), 4);
        assert_eq!(draw::pick_fresh(&[7u8; 32], 2, &[0, 1]), draw::pick(&[7u8; 32], 2));
        assert_eq!(MAX_ROUNDS, 3);
    }

    #[test]
    fn both_right_plays_a_harder_round_2_and_it_decides() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 11);
        assert_eq!(c.duel_draw(id).unwrap().pool, 0);
        // round 2 is drawn only after round 1, in a later block, from the next harder pool
        refused(|| { draw_round(&mut c, id, 3, 3_000, 12); }, "Draw round 2 first");
        refused(|| { draw_round(&mut c, id, 2, 2_000, 12); }, "a block after the round before");
        draw_round(&mut c, id, 2, 3_000, 12);
        refused(|| { draw_round(&mut c, id, 2, 3_500, 13); }, "Already drawn");
        let draws = c.duel_round_draws(id);
        assert_eq!(draws.iter().map(|d| (d.round, d.pool)).collect::<Vec<_>>(), vec![(1, 0), (2, 1)]);
        assert_eq!(draws[1].index, Some(draw::pick(&[12u8; 32], 3)));
        // both right in round 1: settling on round 1 alone is refused, the duel must play on
        let r1 = play(&c, id, 1, true, true);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone()]); }, "Both pets were right in round 1: play round 2");
        // only B right in round 2: B wins, and the reason names the pets
        let r2 = play(&c, id, 2, false, true);
        assert!(matches!(settle_rounds(&mut c, id, vec![r1, r2]), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.winner, Some(Winner::B));
        assert_eq!(d.reason.as_deref(), Some("Both right in round 1; only Pet 2 was right in round 2. Round 2 checked."));
        // the riddle hash recorded is round 1's, the one an Odds market seals
        assert_eq!(d.riddle_hash, Some(signed::seal(&round_riddle(&c, id, 1).0)));
    }

    #[test]
    fn a_round_that_decides_ends_the_duel_and_one_right_in_round_1_needs_no_more() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 21);
        // a later round drawn anyway changes nothing: round 1 decided
        draw_round(&mut c, id, 2, 3_000, 22);
        let (r1, r2) = (play(&c, id, 1, true, false), play(&c, id, 2, false, true));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), r2]); }, "Round 1 decided the duel: pass no later rounds");
        let _ = settle_rounds(&mut c, id, vec![r1]);
        let d = c.get_duel(id).unwrap();
        assert_eq!((d.winner, d.reason.as_deref()), (Some(Winner::A), Some("Only Pet 1 was right. Round 1 checked.")));
        // the coin toss's rule-2 arguments still work on a rule-3 duel's round 1 (no sudden_death passed)
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 21);
        let r1 = play(&c, id, 1, false, true);
        testing_env!(ctx(brain(), 0).block_timestamp(9_000).build());
        let _ = c.settle_duel_signed(id, r1.riddle, r1.answer_a, r1.answer_b, r1.verdict, Some(r1.riddle_proof), None, None, None);
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::B));
    }

    #[test]
    fn both_right_three_times_is_a_draw() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 31);
        draw_round(&mut c, id, 2, 3_000, 32);
        draw_round(&mut c, id, 3, 4_000, 33);
        refused(|| { draw_round(&mut c, id, 4, 5_000, 34); }, "Only a rule-7 duel plays an estimate round");
        refused(|| { draw_round(&mut c, id, 5, 5_000, 35); }, "round is 1, 2 or 3");
        assert_eq!(c.duel_round_draws(id).iter().map(|d| d.pool).collect::<Vec<_>>(), vec![0, 1, 2]);
        let rounds: Vec<DuelRound> = (1..=3).map(|r| play(&c, id, r, true, true)).collect();
        assert!(matches!(settle_rounds(&mut c, id, rounds), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.winner, Some(Winner::Draw));
        assert!(d.reason.as_deref().unwrap().starts_with("Both right in all 3 rounds; a draw, stakes back."), "{:?}", d.reason);
    }

    #[test]
    fn both_wrong_in_round_2_is_a_draw() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 41);
        draw_round(&mut c, id, 2, 3_000, 42);
        let rounds = vec![play(&c, id, 1, true, true), play(&c, id, 2, false, false)];
        let _ = settle_rounds(&mut c, id, rounds);
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.winner, Some(Winner::Draw));
        assert!(d.reason.as_deref().unwrap().starts_with("Both right in round 1; neither was right in round 2; stakes back."), "{:?}", d.reason);
    }

    #[test]
    fn a_forged_round_is_refused() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 3, 3, 51);
        let r1 = play(&c, id, 1, true, true);
        // round 2 not drawn yet
        let mut early = r1.clone();
        early.answer_a.signature = "0x00".into();
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), early]); }, "Draw round 2 first");
        draw_round(&mut c, id, 2, 3_000, 52);
        let good = play(&c, id, 2, true, false);
        // round 1's riddle, answers and verdict passed again as round 2 (a replay)
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), r1.clone()]); }, "Round 2: that is not riddle");
        // the drawn riddle, but answers signed for round 1's label (not bound to round 2)
        let mut replay = good.clone();
        replay.answer_a = sign_call(&key("small"), SMALL, pet_request(SMALL, PET_PROMPT, &label(id), "1", &good.riddle.text), reply("A, round 2"));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), replay]); }, "Round 2: Pet A: The pet's answer is about a different duel");
        // another riddle of the round's pool, with its own valid proof
        let mut other = good.clone();
        let v = c.duel_round_draws(id)[1].clone();
        let (o, op) = drawn(&pools(), v.pool as usize, (v.index.unwrap() + 1) % v.size);
        other.riddle = o.clone();
        other.riddle_proof = op;
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), other]); }, "Round 2: that is not riddle");
        // the drawn riddle, but pet A was asked another one
        let mut asked = good.clone();
        asked.answer_a = sign_call(&key("small"), SMALL, pet_request(SMALL, PET_PROMPT, &round_label(&label(id), 2), "1", &o.text), reply("A, round 2"));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), asked]); }, "Round 2: Pet A: The pet was not asked the committed riddle");
        // a flipped round-2 verdict
        let mut flipped = good.clone();
        flipped.verdict.response_text = reply(r#"{"correct_1": false, "correct_2": true, "reason": "x"}"#);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), flipped]); }, "Round 2: Judge: The signature is not from the enclave pinned");
        // a round-2 answer signed by another enclave
        let mut stranger = good.clone();
        stranger.answer_b = sign_call(&key("medium"), SMALL, stranger.answer_b.request_text.clone(), stranger.answer_b.response_text.clone());
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), stranger]); }, "Round 2: Pet B: The signature is not from the enclave pinned");
        // the honest rounds settle
        assert!(matches!(settle_rounds(&mut c, id, vec![r1, good]), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::A));
        // a coin-toss duel (accepted before sudden death) can't draw or play rounds
        let mut coin = setup_fresh_without_pools();
        let cid = sudden_duel(&mut coin, 3, 3, 51);
        let r1 = play(&coin, cid, 1, true, true);
        side_set(StorageKey::DuelRules, cid, 2u8);
        refused(|| { draw_round(&mut coin, cid, 2, 3_000, 52); }, "Only a sudden-death duel plays more rounds");
        refused(|| { let _ = settle_rounds(&mut coin, cid, vec![r1.clone(), r1]); }, "Only a sudden-death duel plays more rounds");
    }

    #[test]
    fn a_hard_duel_stays_hard_and_never_asks_one_riddle_twice() {
        let mut c = setup_fresh_without_pools();
        let id = sudden_duel(&mut c, 12, 12, 61);
        // the same seed every round: the step past earlier picks keeps them apart
        draw_round(&mut c, id, 2, 3_000, 61);
        draw_round(&mut c, id, 3, 4_000, 61);
        let d = c.duel_round_draws(id);
        assert_eq!(d.iter().map(|x| x.pool).collect::<Vec<_>>(), vec![2, 2, 2]);
        let mut idx: Vec<u32> = d.iter().map(|x| x.index.unwrap()).collect();
        idx.dedup();
        assert_eq!(idx.len(), 3, "{:?}", d.iter().map(|x| x.index).collect::<Vec<_>>());
        // a pruned duel takes its rounds with it
        let rounds: Vec<DuelRound> = (1..=3).map(|r| play(&c, id, r, true, true)).collect();
        let _ = settle_rounds(&mut c, id, rounds);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_legs(id, vec![]);
        testing_env!(ctx(alice(), 0).block_timestamp(9_000 + PRUNE_AFTER_NS + 1).build());
        c.prune_duel(id);
        assert!(c.duel_round_draws(id).is_empty());
        assert!(side_get::<(u64, u8), DuelDraw>(StorageKey::DuelRounds, &(id, 2)).is_none());
        assert!(side_get::<u64, (String, String)>(StorageKey::DuelNames, &id).is_none());
    }

    /// Gas: three rounds are nine signature recoveries and three Merkle proofs. The unit-test VM counts host
    /// calls (ecrecover, sha256, keccak, storage, promises) but not wasm instructions, so this measures the
    /// host side and compares it with one round; duel #74's one-round settle burnt 8.8 Tgas on mainnet.
    #[test]
    fn three_rounds_settle_within_the_300_tgas_budget() {
        let mut spent = vec![];
        for n in [1u8, 3] {
            let mut c = setup_fresh_without_pools();
            let id = sudden_duel(&mut c, 3, 3, 71);
            if n == 3 {
                draw_round(&mut c, id, 2, 3_000, 72);
                draw_round(&mut c, id, 3, 4_000, 73);
            }
            let rounds: Vec<DuelRound> = (1..=n).map(|r| play(&c, id, r, true, r != n)).collect();
            let mut it = rounds.into_iter();
            let one = it.next().unwrap();
            let rest: Vec<DuelRound> = it.collect();
            testing_env!(ctx(brain(), 0).block_timestamp(9_000).prepaid_gas(Gas::from_tgas(300)).build());
            let before = env::used_gas().as_gas();
            let _ = c.settle_duel_signed(id, one.riddle, one.answer_a, one.answer_b, one.verdict, Some(one.riddle_proof), Some(rest), one.panel, None);
            let used = env::used_gas().as_gas() - before;
            println!("settle, {} round(s): {:.2} Tgas host gas (incl. the gas attached to the payout promises)", n, used as f64 / 1e12);
            spent.push(used);
        }
        // the payouts' attached gas (3 legs and a record at 20, the callback at 10) is the same both times;
        // what three rounds add is the checks, about 2 Tgas a round
        let extra = spent[1] - spent[0];
        println!("two more rounds add {:.2} Tgas", extra as f64 / 1e12);
        assert!(extra < 20_000_000_000_000, "two more rounds add {} gas", extra);
        assert!(spent[1] < 300_000_000_000_000, "three rounds use {} gas of the 300 Tgas given", spent[1]);
    }

    // ---------------------------------------------------------- the judge panel (31 Oct)

    use crate::signed::panel_flags;
    use crate::JudgePanel;

    const JUDGE_2: &str = "Qwen/Qwen3.6-35B-A3B-FP8";
    const JUDGE_3: &str = "Qwen/Qwen3.8-27B";

    fn panel_on(c: &mut Contract) {
        register(c, "duel_judge_2", &key("judge2"), JUDGE_2, JUDGE_PROMPT);
        register(c, "duel_judge_3", &key("judge3"), JUDGE_3, JUDGE_PROMPT);
    }
    /// A sudden-death duel with the judge panel pinned, round 1 drawn with `seed`.
    fn panel_duel(c: &mut Contract, seed: u8) -> DuelId {
        signers_on(c);
        judge_on(c);
        panel_on(c);
        register_pools(c, &pools(), 1_000);
        let id = signed_duel(c, 3, 3);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!(pin.judges.iter().map(|j| j.signer.model.as_str()).collect::<Vec<_>>(), vec![REF, JUDGE_2, JUDGE_3]);
        draw_at(c, id, 2_000, seed);
        id
    }
    /// Judge `n`'s signed verdict on `round` (each pet's correctness), on exactly judge 1's request with
    /// its own model.
    fn judge_n(c: &Contract, id: DuelId, round: u8, n: u8, ca: bool, cb: bool) -> SignedCall {
        let mut r = play(c, id, round, ca, cb);
        let (k, m) = match n { 1 => (key("judge"), REF), 2 => (key("judge2"), JUDGE_2), _ => (key("judge3"), JUDGE_3) };
        let req = r.verdict.request_text.replace(&format!("\"model\":\"{}\"", REF), &format!("\"model\":\"{}\"", m));
        r.verdict = sign_call(&k, m, req, r.verdict.response_text.clone());
        r.verdict
    }
    /// A round ruled by the panel: judge 1 says `j1`, judge 2 `j2`, judge 3 (if any) `j3`.
    fn ruled(c: &Contract, id: DuelId, round: u8, j1: (bool, bool), j2: (bool, bool), j3: Option<(bool, bool)>) -> DuelRound {
        let mut r = play(c, id, round, j1.0, j1.1);
        r.panel = Some(JudgePanel { verdict_2: judge_n(c, id, round, 2, j2.0, j2.1), verdict_3: j3.map(|f| judge_n(c, id, round, 3, f.0, f.1)) });
        r
    }

    #[test]
    fn the_panel_rule_is_the_apps() {
        // lib/duel-rule.test.ts holds the same table
        assert_eq!(panel_flags(&[(true, false), (true, false)]), Ok((true, false)));
        assert!(panel_flags(&[(true, false), (true, true)]).unwrap_err().contains("pass the third"));
        assert_eq!(panel_flags(&[(true, false), (true, true), (false, true)]), Ok((true, true)));
        assert_eq!(panel_flags(&[(true, true), (false, false), (false, true)]), Ok((false, true)));
        // three verdicts are taken even when two agree (1 Nov): the majority is theirs
        assert_eq!(panel_flags(&[(true, true), (true, true), (false, false)]), Ok((true, true)));
    }

    #[test]
    fn two_judges_that_agree_decide_and_a_third_breaks_a_disagreement() {
        let mut c = setup_fresh_without_pools();
        let id = panel_duel(&mut c, 81);
        // judge 1 alone no longer settles a panel duel
        let lone = play(&c, id, 1, true, false);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![lone]); }, "ruled by a judge panel: pass a second judge's verdict");
        // judge 1's verdict passed as the second one too is refused (a verdict's judge is its model's)
        let mut forged = ruled(&c, id, 1, (true, false), (true, false), None);
        forged.panel.as_mut().unwrap().verdict_2 = play(&c, id, 1, true, false).verdict;
        refused(|| { let _ = settle_rounds(&mut c, id, vec![forged]); }, "Each judge rules once");
        // they disagree on pet B: judge 3 is needed
        let split = ruled(&c, id, 1, (true, false), (true, true), None);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![split]); }, "The two judges disagree: pass the third judge's verdict");
        // one judge twice is refused
        let mut twice = ruled(&c, id, 1, (true, false), (true, false), None);
        twice.panel.as_mut().unwrap().verdict_3 = Some(judge_n(&c, id, 1, 2, true, false));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![twice]); }, "Each judge rules once");
        // judge 1 is outvoted on pet B: both right by majority, so round 2 is played
        let r1 = ruled(&c, id, 1, (true, false), (true, true), Some((true, true)));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone()]); }, "Both pets were right in round 1: play round 2");
        draw_round(&mut c, id, 2, 3_000, 82);
        let r2 = ruled(&c, id, 2, (false, true), (false, true), None);
        assert!(matches!(settle_rounds(&mut c, id, vec![r1, r2]), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.winner, Some(Winner::B));
        assert!(d.reason.as_deref().unwrap().starts_with("Both right in round 1; only Pet 2 was right in round 2."), "{:?}", d.reason);
    }

    #[test]
    fn any_two_judges_rule_a_round_when_one_model_is_down() {
        let mut c = setup_fresh_without_pools();
        let id = panel_duel(&mut c, 81);
        // judge 1's model stalled: judges 3 and 2 rule, in either slot, and only pet A was right
        let mut r = play(&c, id, 1, true, false);
        r.verdict = judge_n(&c, id, 1, 3, true, false);
        r.panel = Some(JudgePanel { verdict_2: judge_n(&c, id, 1, 2, true, false), verdict_3: None });
        // a judge's model in the request but another judge's key is refused
        let mut forged = r.clone();
        let mut v = judge_n(&c, id, 1, 3, true, false);
        v.signature = judge_n(&c, id, 1, 2, true, false).signature;
        forged.verdict = v;
        refused(|| { let _ = settle_rounds(&mut c, id, vec![forged]); }, "Judge 3:");
        assert!(matches!(settle_rounds(&mut c, id, vec![r]), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::A));
    }

    #[test]
    fn three_verdicts_are_taken_even_when_two_agree() {
        let mut c = setup_fresh_without_pools();
        let id = panel_duel(&mut c, 81);
        let r = ruled(&c, id, 1, (false, true), (false, true), Some((true, true)));
        assert!(matches!(settle_rounds(&mut c, id, vec![r]), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::B));
    }

    #[test]
    fn a_panel_needs_three_different_models_and_one_judge_takes_no_panel() {
        let mut c = setup_fresh_without_pools();
        signers_on(&mut c);
        judge_on(&mut c);
        // judge 2 on judge 1's model: no panel, the duel keeps one judge
        register(&mut c, "duel_judge_2", &key("judge2"), REF, JUDGE_PROMPT);
        register(&mut c, "duel_judge_3", &key("judge3"), JUDGE_3, JUDGE_PROMPT);
        register_pools(&mut c, &pools(), 1_000);
        let id = signed_duel(&mut c, 3, 3);
        assert!(c.duel_signers(id).unwrap().judges.is_empty());
        draw_at(&mut c, id, 2_000, 83);
        let mut r = play(&c, id, 1, true, false);
        r.panel = Some(JudgePanel { verdict_2: r.verdict.clone(), verdict_3: None });
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r]); }, "This duel has one judge: pass no panel");
    }

    // ---------------------------------------------------------- no farming (31 Oct)

    /// The accept's four results: acceptor owns pet B, acceptor owns pet A, both pets' views.
    fn accept_results(owns_a: bool, la: u32, lb: u32) -> Vec<PromiseResult> {
        vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(if owns_a { b"true".to_vec() } else { b"false".to_vec() }), PromiseResult::Successful(pet_json("1", la)), PromiseResult::Successful(pet_json("2", lb))]
    }
    fn accepted(c: &mut Contract, id: DuelId, ts: u64) -> bool {
        testing_env!(ctx(bob(), 0).block_timestamp(ts).build());
        let _ = c.accept_duel(id, None);
        callback(ts, accept_results(false, 3, 3));
        if !matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)) {
            return false;
        }
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
        c.on_stake_locked(id, true, bob(), Ok(true))
    }

    #[test]
    fn one_owner_cannot_duel_their_own_pets() {
        let mut c = setup_fresh_without_pools();
        // create: the challenger owns the challenged pet too, the challenge is dropped before any lock
        testing_env!(ctx(alice(), 0).build());
        let id = c.next_duel;
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None);
        testing_env!(ctx(arena_acct(), 0).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), vec![PromiseResult::Successful(b"{\"token_id\":\"2\"}".to_vec()), PromiseResult::Successful(b"true".to_vec())]);
        assert!(matches!(c.on_target_checked(id, alice()), PromiseOrValue::Value(false)));
        assert!(c.get_duel(id).is_none());
        // accept: the acceptor owns pet A too (it changed hands after the challenge), refused
        let id = open_one(&mut c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, accept_results(true, 3, 3));
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        // and the challenger can't accept their own challenge (as before)
        testing_env!(ctx(alice(), 0).build());
        refused(|| { let _ = c.accept_duel(id, None); }, "You cannot accept your own challenge");
    }

    #[test]
    fn two_pets_duel_at_most_three_times_a_week() {
        let mut c = setup_fresh_without_pools();
        let mut ids = vec![];
        for k in 0..3u64 {
            testing_env!(ctx(alice(), 0).block_timestamp(1_000 + k).build());
            let id = open_one(&mut c);
            assert!(accepted(&mut c, id, 1_000 + k), "duel {} accepted", k + 1);
            ids.push(id);
        }
        assert_eq!(c.pair_duels("2".into(), "1".into()), 3, "either way round");
        // a fourth challenge between them is refused at create, and an open one at accept
        testing_env!(ctx(alice(), 0).block_timestamp(2_000).build());
        refused(|| { let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None); }, "duelled three times this week");
        testing_env!(ctx(bob(), 0).block_timestamp(2_000).build());
        refused(|| { let _ = c.create_duel("2".into(), "1".into(), U128(NEAR / 100), None); }, "duelled three times this week");
        // a week after the first, one more fits
        let later = 1_000 + PAIR_WINDOW_NS;
        testing_env!(ctx(alice(), 0).block_timestamp(later).build());
        let id = open_one(&mut c);
        assert!(accepted(&mut c, id, later));
        testing_env!(ctx(alice(), 0).block_timestamp(later).build());
        refused(|| { let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), None); }, "duelled three times this week");
        assert!(side_get::<PetId, Vec<u64>>(StorageKey::PairRecent, &"1|2".to_string()).unwrap().len() <= PAIR_CAP, "only the last three are kept");
        // another pair isn't affected
        assert_eq!(c.pair_duels("1".into(), "3".into()), 0);
    }

    // ---------------------------------------------------------- the market freeze (31 Oct)

    #[test]
    fn a_duel_held_by_its_market_before_accept_keeps_the_levels_and_signers_of_that_moment() {
        let mut c = setup_fresh_without_pools();
        signers_on(&mut c);
        judge_on(&mut c);
        register_pools(&mut c, &pools(), 1_000);
        testing_env!(ctx(admin(), 1).build());
        c.set_odds_contract("odds.kibble.near".parse().unwrap());
        // a featured duel: the market opens on the open challenge, the hold reads both pets (levels 3 and 3)
        let id = open_one(&mut c);
        testing_env!(ctx(carol(), 0).build());
        let _ = c.hold_duel_draw(id, U64(14));
        callback(1_000, vec![PromiseResult::Successful(market_json(id, 50_000)), PromiseResult::Successful(pet_json("1", 3)), PromiseResult::Successful(pet_json("2", 3))]);
        assert_eq!(c.on_market_seen(id), Some(U64(50_000)));
        let pin = c.duel_signers(id).unwrap();
        assert!(pin.frozen);
        assert_eq!((pin.level_a, pin.level_b, pin.tier_a.as_str(), pin.pet_a.signer.model.as_str()), (3, 3, "pet_small", SMALL));
        // a later hold changes nothing
        callback(1_000, vec![PromiseResult::Successful(market_json(id, 60_000)), PromiseResult::Successful(pet_json("1", 12)), PromiseResult::Successful(pet_json("2", 12))]);
        let _ = c.on_market_seen(id);
        assert_eq!(c.duel_signers(id).unwrap().level_a, 3);
        // after the bets: pet A levels up to 12 (big brain) and the small signer changes; the accept keeps the freeze
        register(&mut c, "pet_small", &key("small-new"), SMALL, PET_PROMPT);
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + DAY_NS + 1).build());
        let _ = c.accept_duel(id, None);
        callback(1_000 + DAY_NS + 1, accept_results(false, 12, 3));
        // an accept whose lock fails keeps the frozen pins for the next one
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(id, true, bob(), Ok(false)));
        assert!(c.duel_signers(id).unwrap().frozen);
        assert!(accepted(&mut c, id, 1_000 + DAY_NS + 2));
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.level_a, pin.tier_a.as_str()), (3, "pet_small"));
        assert_eq!(pin.pet_a.signer.address, key("small").address(), "the signer in force when betting opened");
        // and the pets answer with those signers: the small enclave pinned at the hold
        let index = draw_at(&mut c, id, 2 * DAY_NS, 5);
        let (r, proof) = drawn(&pools(), 0, index);
        let v = play(&c, id, 1, true, false);
        assert_eq!(v.riddle.id, r.id);
        let _ = proof;
        assert!(matches!(settle_rounds(&mut c, id, vec![v]), PromiseOrValue::Promise(_)));
        // a duel with no market is pinned at accept, as before
        let id = open_one(&mut c);
        assert!(c.duel_signers(id).is_none());
        assert!(accepted(&mut c, id, 1_000 + DAY_NS + 3));
        assert!(!c.duel_signers(id).unwrap().frozen);
    }

    // ---------------------------------------------------------- auto-accept (31 Oct)

    fn rules(max_stake: u128, gap: u32, enabled: bool) -> crate::AutoAcceptRules {
        crate::AutoAcceptRules { max_stake: U128(max_stake), max_level_gap: gap, enabled }
    }
    fn set_rules(c: &mut Contract, who: AccountId, deposit: u128, r: crate::AutoAcceptRules, owns: bool) -> bool {
        testing_env!(ctx(who.clone(), deposit).build());
        let _ = c.set_auto_accept("2".into(), r.clone());
        testing_env!(ctx(arena_acct(), 0).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), vec![PromiseResult::Successful(if owns { b"true".to_vec() } else { b"false".to_vec() })]);
        c.on_auto_owner("2".into(), who, r, U128(deposit))
    }
    fn auto(c: &mut Contract, id: DuelId, la: u32, lb: u32, owns_a: bool) -> bool {
        testing_env!(ctx(carol(), 0).build());
        let _ = c.auto_accept(id);
        callback(1_000, accept_results(owns_a, la, lb));
        matches!(c.on_accept_checked(id, bob(), Some(true), None, Ok(true)), PromiseOrValue::Promise(_))
    }

    #[test]
    fn an_owners_rules_accept_for_them_within_the_limits() {
        let mut c = setup_fresh_without_pools();
        near_sdk::env::storage_remove(&side_key(StorageKey::AutoAccept, &"2".to_string()));
        set_total(T_AUTO_DEPOSITS, 0);
        // the deposit is exactly 0.01 NEAR the first time, nothing on an update
        testing_env!(ctx(bob(), 1).build());
        refused(|| { let _ = c.set_auto_accept("2".into(), rules(NEAR, 2, true)); }, "Attach 0.01 NEAR");
        // a stranger's rules are refused (and their deposit sent back)
        assert!(!set_rules(&mut c, carol(), AUTO_ACCEPT_DEPOSIT, rules(NEAR, 2, true), false));
        assert!(c.auto_accept_of("2".into()).is_none());
        assert_eq!(total(T_AUTO_DEPOSITS), 0);
        assert!(set_rules(&mut c, bob(), AUTO_ACCEPT_DEPOSIT, rules(NEAR / 100, 2, true), true));
        assert_eq!(total(T_AUTO_DEPOSITS), AUTO_ACCEPT_DEPOSIT);
        assert_eq!(c.auto_accept_of("2".into()).unwrap().owner, bob());
        testing_env!(ctx(bob(), AUTO_ACCEPT_DEPOSIT).build());
        refused(|| { let _ = c.set_auto_accept("2".into(), rules(NEAR, 2, true)); }, "Attach nothing to change your rules");
        // within the rules: accepted on bob's behalf, the stake locks for bob
        let id = open_one(&mut c);
        assert!(auto(&mut c, id, 3, 5, false));
        assert_eq!(c.get_duel(id).unwrap().owner_b, Some(bob()));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        // too far apart in level, the same owner on both sides, or rules turned off: refused
        let id = open_one(&mut c);
        assert!(!auto(&mut c, id, 3, 6, false));
        assert!(!auto(&mut c, id, 3, 3, true));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        assert!(set_rules(&mut c, bob(), 0, rules(NEAR / 100, 2, false), true));
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.auto_accept(id); }, "auto-accept is off");
        // a stake above the limit is refused before anything runs
        assert!(set_rules(&mut c, bob(), 0, rules(NEAR / 1000, 2, true), true));
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.auto_accept(id); }, "above that pet's auto-accept limit");
        // only bob clears them, and the deposit comes back
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.clear_auto_accept("2".into()); }, "Only the owner who set the rules");
        testing_env!(ctx(bob(), 0).build());
        let _ = c.clear_auto_accept("2".into());
        assert!(c.auto_accept_of("2".into()).is_none());
        assert_eq!(total(T_AUTO_DEPOSITS), 0);
    }

    #[test]
    fn a_new_owners_rules_refund_the_old_owners_deposit() {
        let mut c = setup_fresh_without_pools();
        near_sdk::env::storage_remove(&side_key(StorageKey::AutoAccept, &"2".to_string()));
        set_total(T_AUTO_DEPOSITS, 0);
        assert!(set_rules(&mut c, bob(), AUTO_ACCEPT_DEPOSIT, rules(NEAR, 2, true), true));
        // pet 2 is sold to carol: bob's rules no longer lock anything (lock_stake_for checks the owner),
        // and carol's own rules replace them, bob's deposit going back
        assert!(set_rules(&mut c, carol(), AUTO_ACCEPT_DEPOSIT, rules(NEAR, 1, true), true));
        let r = c.auto_accept_of("2".into()).unwrap();
        assert_eq!((r.owner, r.deposit.0), (carol(), AUTO_ACCEPT_DEPOSIT));
        assert_eq!(total(T_AUTO_DEPOSITS), AUTO_ACCEPT_DEPOSIT);
    }

    /// Gas with the full panel on every round: three rounds, each two answers and three verdicts.
    #[test]
    fn three_panel_rounds_settle_within_the_300_tgas_budget() {
        let mut spent = vec![];
        for n in [1u8, 3] {
            let mut c = setup_fresh_without_pools();
            let id = panel_duel(&mut c, 91);
            if n == 3 {
                draw_round(&mut c, id, 2, 3_000, 92);
                draw_round(&mut c, id, 3, 4_000, 93);
            }
            // every round needs judge 3: judges 1 and 2 split on pet B
            let rounds: Vec<DuelRound> = (1..=n).map(|r| { let last = r == n; ruled(&c, id, r, (true, !last), (true, last), Some((true, !last))) }).collect();
            let mut it = rounds.into_iter();
            let one = it.next().unwrap();
            let rest: Vec<DuelRound> = it.collect();
            testing_env!(ctx(brain(), 0).block_timestamp(9_000).prepaid_gas(Gas::from_tgas(300)).build());
            let before = env::used_gas().as_gas();
            let _ = c.settle_duel_signed(id, one.riddle, one.answer_a, one.answer_b, one.verdict, Some(one.riddle_proof), Some(rest), one.panel, None);
            let used = env::used_gas().as_gas() - before;
            println!("panel settle, {} round(s): {:.2} Tgas host gas", n, used as f64 / 1e12);
            spent.push(used);
            assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::A));
        }
        let extra = spent[1] - spent[0];
        println!("two more panel rounds add {:.2} Tgas", extra as f64 / 1e12);
        assert!(extra < 30_000_000_000_000, "two more rounds add {} gas", extra);
        assert!(spent[1] < 300_000_000_000_000);
    }

    // ---------------------------------------------------------- personal duels (rule 4, 3 Nov)

    use crate::signed::{decide_rounds_as, mind_of, pet_request_as, rounds_line_as};

    /// `setup_fresh_without_pools` with no signer registered yet (each test registers its own).
    fn fresh() -> Contract {
        testing_env!(ctx(admin(), 0).build());
        for role in 0..=crate::signed::ROLE_JUDGE_3 {
            near_sdk::env::storage_remove(&side_key(StorageKey::SignerSlots, &role));
        }
        near_sdk::env::storage_remove(&side_key(StorageKey::PairRecent, &"1|2".to_string()));
        near_sdk::env::storage_remove(&side_key(StorageKey::PoolSlot, &0u8));
        Contract::new(config())
    }
    fn pet_json_as(id: &str, level: u32, mind: &str) -> Vec<u8> {
        format!(r#"{{"id":"{}","name":"Pet {}","species":"cat","personality_id":"{}","level":{},"xp":10,"balance":"0"}}"#, id, id, mind, level).into_bytes()
    }
    /// Every answer signer registered in character, with the referee, the judge and the pools.
    fn personal_on(c: &mut Contract) {
        personal_on_with(c, false)
    }
    /// The same, `moods`: the answer signers registered with moods too (rule 5).
    fn personal_on_with(c: &mut Contract, moods: bool) {
        for (role, k, model) in [("pet_small", "small", SMALL), ("pet_medium", "medium", MEDIUM), ("pet_big", "big", BIG)] {
            testing_env!(ctx(admin(), 1).build());
            c.set_signer_key(role.into(), key(k).address(), model.into(), sha(PET_PROMPT), Some(true), Some(moods));
        }
        register(c, "duel_referee", &key("referee"), REF, REF_PROMPT);
        judge_on(c);
        register_pools(c, &pools(), 1_000);
    }
    /// A personal duel (rule 4) between pet 1 (level `la`, personality `ma`) and pet 2, round 1 drawn with `seed`.
    fn personal_duel(c: &mut Contract, la: u32, lb: u32, ma: &str, mb: &str, seed: u8) -> DuelId {
        personal_duel_with(c, la, lb, ma, mb, seed, false)
    }
    fn personal_duel_with(c: &mut Contract, la: u32, lb: u32, ma: &str, mb: &str, seed: u8, moods: bool) -> DuelId {
        personal_on_with(c, moods);
        let id = open_one(c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json_as("1", la, ma)), PromiseResult::Successful(pet_json_as("2", lb, mb))]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        draw_at(c, id, 2_000, seed);
        id
    }
    /// Round `round`'s riddle in a personal duel whose earlier rounds tied as `ties`: the pool they lead to,
    /// and that pool's fresh pick from the round's seed. (riddle, proof, pool, index)
    fn path_riddle(c: &Contract, id: DuelId, round: u8, ties: &[(bool, bool)]) -> (RiddleReveal, Vec<String>, u8, u32) {
        let p = pools();
        let first = c.duel_draw(id).unwrap();
        let mut played = vec![(first.pool, first.index.unwrap())];
        for r in 2..=round {
            let pool = draw::path_pool(first.pool, &ties[..(r - 1) as usize]);
            let taken: Vec<u32> = played.iter().filter(|x| x.0 == pool).map(|x| x.1).collect();
            played.push((pool, draw::pick_fresh(&round_seed(c, id, r), p[pool as usize].len() as u32, &taken)));
        }
        let (pool, index) = *played.last().unwrap();
        let (r, proof) = drawn(&p, pool as usize, index);
        (r, proof, pool, index)
    }
    /// `play` for a personal duel: the path's riddle, each answer asked as `minds` (None: without one).
    fn play_as(c: &Contract, id: DuelId, round: u8, ties: &[(bool, bool)], ca: bool, cb: bool, minds: Option<(&str, &str)>) -> DuelRound {
        // a rule-5 duel: the moods the round's seed gives
        let moods = matches!(c.duel_signers(id).unwrap().rule, 5 | 7).then(|| crate::signed::moods_of(&round_seed(c, id, round)));
        play_mood(c, id, round, ties, ca, cb, minds, moods)
    }
    #[allow(clippy::too_many_arguments)]
    fn play_mood(c: &Contract, id: DuelId, round: u8, ties: &[(bool, bool)], ca: bool, cb: bool, minds: Option<(&str, &str)>, moods: Option<(&str, &str)>) -> DuelRound {
        let (r, proof, _, _) = path_riddle(c, id, round, ties);
        let lr = round_label(&label(id), round);
        let (a, b) = (format!("A, round {}", round), format!("B, round {}", round));
        let pin = c.duel_signers(id).unwrap();
        let tier = |m: &str| key(if m == SMALL { "small" } else if m == MEDIUM { "medium" } else { "big" });
        let (ma, mb) = (pin.pet_a.signer.model.clone(), pin.pet_b.signer.model.clone());
        let answer_a = sign_call(&tier(&ma), &ma, crate::signed::pet_request_in(&ma, PET_PROMPT, &lr, moods.map(|m| m.0), minds.map(|m| m.0), "1", &r.text), reply(&a));
        let answer_b = sign_call(&tier(&mb), &mb, crate::signed::pet_request_in(&mb, PET_PROMPT, &lr, moods.map(|m| m.1), minds.map(|m| m.1), "2", &r.text), reply(&b));
        let b_first = seed_bit(&round_seed(c, id, round), "order");
        let ((p1, r1, c1), (p2, r2, c2)) = if b_first { (("2", &b, cb), ("1", &a, ca)) } else { (("1", &a, ca), ("2", &b, cb)) };
        let content = format!(r#"{{"correct_1": {}, "correct_2": {}, "reason": "Round {} checked."}}"#, c1, c2, round);
        let verdict = sign_call(&key("judge"), REF, judge_request(REF, JUDGE_PROMPT, &lr, &r, p1, r1, p2, r2), reply(&content));
        DuelRound { riddle: r, riddle_proof: proof, answer_a, answer_b, verdict, panel: None }
    }

    #[test]
    fn the_personal_rule_is_the_apps() {
        // lib/duel-rule.test.ts and lib/duel-pools.test.ts hold the same vectors
        assert_eq!(decide_rounds_as(&[(false, false), (true, false)], true), Ok((Pick::A, Decided::OnlyCorrect, 2)));
        assert_eq!(decide_rounds_as(&[(true, true), (false, false), (false, true)], true), Ok((Pick::B, Decided::OnlyCorrect, 3)));
        assert_eq!(decide_rounds_as(&[(false, false); 3], true), Ok((Pick::Draw, Decided::BothWrong, 3)));
        assert_eq!(decide_rounds_as(&[(false, false), (false, false), (true, true)], true), Ok((Pick::Draw, Decided::AllTied, 3)));
        assert!(decide_rounds_as(&[(false, false)], true).unwrap_err().contains("Both pets were wrong in round 1: play round 2"));
        assert!(decide_rounds_as(&[(true, true)], true).unwrap_err().contains("Both pets were right in round 1: play round 2"));
        // rule 3 is unchanged: both wrong ends it
        assert_eq!(decide_rounds_as(&[(false, false)], false), Ok((Pick::Draw, Decided::BothWrong, 1)));
        let n = ("Judge", "Maple");
        assert_eq!(rounds_line_as(Pick::A, Decided::OnlyCorrect, 1, n, true), "Only Judge was right.");
        assert_eq!(rounds_line_as(Pick::B, Decided::OnlyCorrect, 2, n, true), "Round 1 tied; only Maple was right in round 2.");
        assert_eq!(rounds_line_as(Pick::A, Decided::OnlyCorrect, 3, n, true), "Rounds 1 to 2 tied; only Judge was right in round 3.");
        assert_eq!(rounds_line_as(Pick::Draw, Decided::BothWrong, 3, n, true), "Tied in all 3 rounds; a draw, stakes back.");
        assert_eq!(rounds_line_as(Pick::Draw, Decided::AllTied, 3, n, true), "Tied in all 3 rounds; a draw, stakes back.");
        // one harder after both right, one easier after both wrong, within easy to hard
        let (r, w) = ((true, true), (false, false));
        assert_eq!(
            (draw::path_pool(1, &[]), draw::path_pool(1, &[w]), draw::path_pool(0, &[w]), draw::path_pool(1, &[r, r]), draw::path_pool(2, &[r]), draw::path_pool(1, &[r, w]), draw::path_pool(2, &[w, w])),
            (1, 0, 0, 2, 2, 1, 0)
        );
        // the exact request bytes (lib/signed-rules.test.ts)
        assert_eq!(
            pet_request_as("m", "S", "arena.near:duel:7", Some("sage"), "1", "What?"),
            r#"{"model":"m","messages":[{"role":"system","content":"S"},{"role":"user","content":"{\"market\":\"arena.near:duel:7\",\"personality\":\"sage\",\"pet\":\"1\",\"riddle\":\"What?\"}"}],"max_tokens":120,"temperature":0,"chat_template_kwargs":{"enable_thinking":false}}"#
        );
        assert_eq!(pet_request_as("m", "S", "x", None, "1", "What?"), pet_request("m", "S", "x", "1", "What?"));
        assert_eq!((mind_of(None), mind_of(Some("Sage")), mind_of(Some("sage")), mind_of(Some("")), mind_of(Some("a-b"))), ("plain".into(), "plain".into(), "sage".into(), "plain".into(), "plain".into()));
    }

    #[test]
    fn personal_signers_pin_rule_4_with_each_pets_personality() {
        let mut c = fresh();
        let id = personal_duel(&mut c, 5, 5, "sage", "detective", 71);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.rule, pin.minds.clone()), (4, Some(("sage".to_string(), "detective".to_string()))));
        assert!(pin.pet_a.personal && pin.pet_b.personal && !pin.referee.personal);
        assert!(c.signers().iter().filter(|r| r.role.starts_with("pet_")).all(|r| r.active.as_ref().is_some_and(|a| a.personal)));
        // only a pet-answer role answers in character
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_signer_key("duel_judge".into(), key("x").address(), REF.into(), sha(JUDGE_PROMPT), Some(true), None), "Only a pet-answer role");
        // a pet view with no personality reads as plain
        let mut c = fresh();
        personal_on(&mut c);
        let id = signed_duel(&mut c, 5, 3);
        assert_eq!(c.duel_signers(id).unwrap().minds, Some(("plain".to_string(), "plain".to_string())));
        // one of the two answer signers not in character: rule 3, no personalities
        let mut c = fresh();
        testing_env!(ctx(admin(), 1).build());
        c.set_signer_key("pet_small".into(), key("small").address(), SMALL.into(), sha(PET_PROMPT), Some(true), None);
        register(&mut c, "pet_medium", &key("medium"), MEDIUM, PET_PROMPT);
        register(&mut c, "pet_big", &key("big"), BIG, PET_PROMPT);
        register(&mut c, "duel_referee", &key("referee"), REF, REF_PROMPT);
        judge_on(&mut c);
        register_pools(&mut c, &pools(), 1_000);
        let id = signed_duel(&mut c, 3, 5);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.rule, pin.minds), (3, None));
        let id = signed_duel(&mut c, 3, 3);
        assert_eq!(c.duel_signers(id).unwrap().rule, 4);
    }

    #[test]
    fn both_wrong_plays_an_easier_round_and_it_decides() {
        let mut c = fresh();
        let id = personal_duel(&mut c, 5, 5, "sage", "detective", 81);
        assert_eq!(c.duel_draw(id).unwrap().pool, 1);
        draw_round(&mut c, id, 2, 3_000, 82);
        // round 2's draw is only a seed: its pool follows round 1, which the judges rule after
        let v = c.duel_round_draws(id)[1].clone();
        assert_eq!((v.index, v.seed.is_some()), (None, true));
        let m = Some(("sage", "detective"));
        let r1 = play_as(&c, id, 1, &[], false, false, m);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone()]); }, "Both pets were wrong in round 1: play round 2");
        // both missed: round 2 comes from the easier pool
        assert_eq!(path_riddle(&c, id, 2, &[(false, false)]).2, 0);
        // the riddle the harder pool would have given is refused
        let harder = play_as(&c, id, 2, &[(true, true)], false, true, m);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), harder]); }, "Round 2: that is not riddle");
        // an answer asked without the pet's personality, or as another, is refused
        let plain = play_as(&c, id, 2, &[(false, false)], false, true, None);
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), plain]); }, "Round 2: Pet A: The pet was not asked as the personality recorded");
        let swapped = play_as(&c, id, 2, &[(false, false)], false, true, Some(("detective", "sage")));
        refused(|| { let _ = settle_rounds(&mut c, id, vec![r1.clone(), swapped]); }, "Round 2: Pet A: The pet was not asked as the personality recorded");
        // the pinned pool set, for the path's pool
        assert_eq!(c.pool_set(v.pools_version).map(|p| p.sizes), Some(vec![5, 3, 4]));
        assert!(c.pool_set(99).is_none());
        // only B right in round 2: B wins
        let r2 = play_as(&c, id, 2, &[(false, false)], false, true, m);
        assert!(matches!(settle_rounds(&mut c, id, vec![r1, r2]), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!((d.winner, d.reason.as_deref()), (Some(Winner::B), Some("Round 1 tied; only Pet 2 was right in round 2. Round 2 checked.")));
    }

    // ---------------------------------------------------------- moods (rule 5, 3 Nov)

    #[test]
    fn moods_are_two_different_ones_from_the_seed() {
        use crate::signed::{moods_of, pet_request_in, MOODS};
        for x in 0..=255u8 {
            let (a, b) = moods_of(&[x; 32]);
            assert_ne!(a, b, "seed {}", x);
            assert!(MOODS.contains(&a) && MOODS.contains(&b));
        }
        // every mood comes up for each pet, and the vectors lib/duel-rule.test.ts holds
        let seen: std::collections::BTreeSet<&str> = (0..=255u8).map(|x| moods_of(&[x; 32]).0).collect();
        assert_eq!(seen.len(), 8);
        assert_eq!((moods_of(&[7u8; 32]), moods_of(&[0xab; 32])), (("steady", "careful"), ("curious", "bold")));
        assert_eq!(
            pet_request_in("m", "S", "arena.near:duel:7", Some("bold"), Some("sage"), "1", "What?"),
            r#"{"model":"m","messages":[{"role":"system","content":"S"},{"role":"user","content":"{\"market\":\"arena.near:duel:7\",\"mood\":\"bold\",\"personality\":\"sage\",\"pet\":\"1\",\"riddle\":\"What?\"}"}],"max_tokens":120,"temperature":0,"chat_template_kwargs":{"enable_thinking":false}}"#
        );
    }

    #[test]
    fn mood_signers_pin_rule_5_and_older_personal_ones_stay_rule_4() {
        let mut c = fresh();
        let id = personal_duel_with(&mut c, 5, 5, "sage", "sage", 101, true);
        let pin = c.duel_signers(id).unwrap();
        assert_eq!((pin.rule, pin.pet_a.moods, pin.pet_b.moods), (5, true, true));
        assert_eq!(pin.minds, Some(("sage".to_string(), "sage".to_string())));
        // a signer flagged before this release (stored as the bool true) reads as personal without moods
        let v = pin.pet_a.version;
        side_set(StorageKey::PersonalSigners, v, true);
        assert_eq!(crate::signer_mind(v), 1);
        let id = signed_duel(&mut c, 5, 5);
        assert_eq!(c.duel_signers(id).unwrap().rule, 4);
        // moods implies personal; only pet-answer roles take it
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_signer_key("duel_judge".into(), key("x").address(), REF.into(), sha(JUDGE_PROMPT), None, Some(true)), "Only a pet-answer role");
    }

    #[test]
    fn two_sages_answer_in_their_rounds_moods_and_nothing_else_settles() {
        let mut c = fresh();
        let id = personal_duel_with(&mut c, 5, 5, "sage", "sage", 111, true);
        let m = Some(("sage", "sage"));
        let (ma, mb) = crate::signed::moods_of(&round_seed(&c, id, 1));
        // without moods, with them swapped, or with pet A's given to both: refused
        for wrong in [None, Some((mb, ma)), Some((ma, ma))] {
            let r1 = play_mood(&c, id, 1, &[], true, false, m, wrong);
            refused(|| { let _ = settle_rounds(&mut c, id, vec![r1]); }, "mood this round's seed gives it");
        }
        // both right in round 1, then round 2 in its own seed's moods: only A right. Its draw is only a seed,
        // as for rule 4: the pool follows the tied rounds
        draw_round(&mut c, id, 2, 3_000, 112);
        let v = c.duel_round_draws(id)[1].clone();
        assert_eq!((v.index, v.seed.is_some()), (None, true));
        let rounds = vec![play_as(&c, id, 1, &[], true, true, m), play_as(&c, id, 2, &[(true, true)], true, false, m)];
        assert!(matches!(settle_rounds(&mut c, id, rounds), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!((d.winner, d.reason.as_deref()), (Some(Winner::A), Some("Round 1 tied; only Pet 1 was right in round 2. Round 2 checked.")));
    }

    #[test]
    fn three_tied_rounds_of_either_kind_are_a_draw() {
        for (ties, last) in [([(false, false); 3], "both wrong"), ([(true, true), (false, false), (true, true)], "mixed")] {
            let mut c = fresh();
            let id = personal_duel(&mut c, 5, 5, "poet", "grumpy", 91);
            draw_round(&mut c, id, 2, 3_000, 92);
            draw_round(&mut c, id, 3, 4_000, 93);
            let m = Some(("poet", "grumpy"));
            let rounds: Vec<DuelRound> = (1..=3u8).map(|r| play_as(&c, id, r, &ties[..(r - 1) as usize], ties[r as usize - 1].0, ties[r as usize - 1].1, m)).collect();
            // three different riddles
            let ids: std::collections::BTreeSet<String> = rounds.iter().map(|r| r.riddle.id.clone()).collect();
            assert_eq!(ids.len(), 3, "{}", last);
            assert!(matches!(settle_rounds(&mut c, id, rounds), PromiseOrValue::Promise(_)), "{}", last);
            let d = c.get_duel(id).unwrap();
            assert_eq!(d.winner, Some(Winner::Draw), "{}", last);
            assert!(d.reason.as_deref().unwrap().starts_with("Tied in all 3 rounds; a draw, stakes back."), "{:?}", d.reason);
            // a pruned duel takes its personalities with it
            testing_env!(ctx(arena_acct(), 0).build());
            c.on_legs(id, vec![]);
            testing_env!(ctx(alice(), 0).block_timestamp(9_000 + PRUNE_AFTER_NS + 1).build());
            c.prune_duel(id);
            assert!(side_get::<u64, (String, String)>(StorageKey::DuelMinds, &id).is_none());
        }
    }

    // ---------------------------------------------------------- the estimate round (rule 7, 7 Nov)

    use crate::signed::{closer_of, estimate_line, guess_of, guess_words};

    #[test]
    fn a_guess_is_the_number_on_the_answer_line_else_the_last_one() {
        // lib/duel-rule.test.ts holds the same table
        for (text, want) in [
            ("I'd say about 5,895 metres!", Some(5_895_000)),
            ("Somewhere between 100 and 200, so 150.", Some(150_000)),
            ("Hmm, 1.5 million of them", Some(1_500_000_000)),
            ("Two thousand? No: 2 thousand exactly", Some(2_000_000)),
            ("pi is 3.14159", Some(3_141)),
            ("12,345,678 grains", Some(12_345_678_000)),
            ("1,23 is not a group", Some(23_000)),
            ("R2D2 has no number I trust", None),
            ("no idea at all", None),
            ("206", Some(206_000)),
            ("0.5", Some(500)),
            ("99999999999999999999999", None),
            // the duel prompt's last line: its first number counts, not a conversion after it
            ("Far, far away.\nAnswer: 5,100 km (3,169 miles)", Some(5_100_000)),
            ("I said 40 before. Answer: about 7.5 thousand", Some(7_500_000)),
            ("Answer: 12. No wait. answer: 30", Some(30_000)),
            ("Answer: a lot", None),
            // 7 Nov scan: "k", plurals, digits glued to a word
            ("Answer: ~5k km", Some(5_000_000)),
            ("Answer: 3.5K", Some(3_500_000)),
            ("Answer: 2 thousands", Some(2_000_000)),
            ("Answer: 1.2 millions", Some(1_200_000_000)),
            ("Answer: 5 kilometres", Some(5_000)),
            ("route x12 then 40", Some(40_000)),
            ("x12", None),
            ("5kg", Some(5_000)),
            // 8 Nov scan: a later "answer:" with no number keeps the one before it
            ("Answer: 5103 km (my answer: a guess)", Some(5_103_000)),
            ("Answer: 900. Final answer: I'm not sure", Some(900_000)),
            ("my answer: hmm. Answer: none", None),
        ] {
            assert_eq!(guess_of(text), want, "{}", text);
        }
        assert_eq!((guess_words(1_500), guess_words(2_400_000_000), guess_words(206_000), guess_words(50)), ("1.5".into(), "2,400,000".into(), "206".into(), "0.05".into()));
    }

    #[test]
    fn the_reason_names_the_pets_in_the_judges_reading_order() {
        // lib/duel-rule.test.ts holds the same table
        use crate::signed::name_replies;
        let n = ("Dozer", "Crumb");
        let r = "The answer is a raise, which pet 2 gave, while pet 1 answered a deal.";
        assert_eq!(name_replies(r, true, n), "The answer is a raise, which Dozer gave, while Crumb answered a deal.");
        assert_eq!(name_replies(r, false, n), "The answer is a raise, which Crumb gave, while Dozer answered a deal.");
        assert_eq!(name_replies("Reply_1 and ANSWER-2 and answer 1; pet12, carpet 1, pet 3, mypet_1 stay", false, n), "Dozer and Crumb and Dozer; pet12, carpet 1, pet 3, mypet_1 stay");
        assert_eq!(name_replies("pet1. Pet 2", true, n), "Crumb. Dozer");
    }

    #[test]
    fn the_smaller_proportional_error_wins_then_any_guess_then_a_draw() {
        // lib/estimate.test.ts holds the same table: (truth, guess) per pet, in thousandths
        let k = |x: u128| x * 1000;
        assert_eq!(closer_of((k(100), Some(k(120))), (k(5000), Some(k(5500)))), (Pick::B, "closer")); // 1.2x against 1.1x
        assert_eq!(closer_of((k(100), Some(k(50))), (k(100), Some(k(200)))), (Pick::Draw, "tie")); // half and double are as far off
        assert_eq!(closer_of((k(100), Some(k(50))), (k(100), Some(k(190)))), (Pick::B, "closer"));
        assert_eq!(closer_of((k(344), Some(k(344))), (k(5103), Some(k(5000)))), (Pick::A, "closer"));
        assert_eq!(closer_of((k(344), None), (k(5103), Some(k(90_000)))), (Pick::B, "only_guess"));
        assert_eq!(closer_of((k(344), Some(0)), (k(5103), Some(k(90_000)))), (Pick::B, "only_guess"));
        assert_eq!(closer_of((k(344), Some(1)), (k(5103), None)), (Pick::A, "only_guess"));
        assert_eq!(closer_of((k(344), None), (k(5103), None)), (Pick::Draw, "tie"));
        let n = ("Maple", "Judge");
        assert_eq!(estimate_line(Pick::A, "closer", n, (k(5103), Some(k(4500))), (k(4712), Some(k(9000)))), "Tied in all 3 rounds; own estimates: Maple said 4,500 (it is 5,103), Judge said 9,000 (it is 4,712); Maple was closer.");
        assert_eq!(estimate_line(Pick::Draw, "tie", n, (k(100), Some(k(50))), (k(100), Some(k(200)))), "Tied in all 3 rounds; own estimates: Maple said 50 (it is 100), Judge said 200 (it is 100); just as close; a draw, stakes back.");
        // the two picks: A's is draw::pick, B's another one while the pool has it
        for x in 0..=255u8 {
            let (a, b) = draw::estimate_picks(&[x; 32], 7);
            assert_eq!(a, draw::pick(&[x; 32], 7));
            assert!(a != b && b < 7);
        }
        assert_eq!(draw::estimate_picks(&[9u8; 32], 1), (0, 0));
        // the app's own vectors (lib/estimate.test.ts)
        assert_eq!((draw::estimate_picks(&[7u8; 32], 1540), draw::estimate_picks(&[0xab; 32], 1540), draw::estimate_picks(&[0u8; 32], 5)), ((1102, 1222), (1032, 793), (3, 4)));
    }

    /// The three riddle pools and an estimate pool of five questions.
    fn pools4() -> Vec<Vec<RiddleReveal>> {
        let mut p = pools();
        p.push(["150", "8849", "2.5", "344", "5103"].iter().enumerate().map(|(i, a)| RiddleReveal { id: format!("x{}", i), text: format!("Estimate {}: give one number.", i), answer: a.to_string(), accepted: vec![], salt: String::new() }).collect());
        p
    }
    /// A rule-7 duel: moods signers, the judge and four pools, pet 1 and 2 (level 5) as `ma` and `mb`.
    fn estimate_duel(c: &mut Contract, seed: u8) -> DuelId {
        for (role, k, model) in [("pet_small", "small", SMALL), ("pet_medium", "medium", MEDIUM), ("pet_big", "big", BIG)] {
            testing_env!(ctx(admin(), 1).build());
            c.set_signer_key(role.into(), key(k).address(), model.into(), sha(PET_PROMPT), Some(true), Some(true));
        }
        register(c, "duel_referee", &key("referee"), REF, REF_PROMPT);
        judge_on(c);
        register_pools(c, &pools4(), 1_000);
        let id = open_one(c);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, vec![PromiseResult::Successful(b"true".to_vec()), PromiseResult::Successful(pet_json_as("1", 5, "poet")), PromiseResult::Successful(pet_json_as("2", 5, "sage"))]);
        assert!(matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_)));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        draw_at(c, id, 2_000, seed);
        id
    }
    /// The estimate round, drawn: each pet's own question and its signed answer (`said_a`, `said_b`).
    fn estimate_round(c: &Contract, id: DuelId, said_a: &str, said_b: &str) -> EstimateRound {
        let (ia, ib) = draw::estimate_picks(&round_seed(c, id, 4), pools4()[3].len() as u32);
        assert_eq!(c.duel_round_draws(id)[3].index, Some(ia));
        let ((qa, pa), (qb, pb)) = (drawn(&pools4(), 3, ia), drawn(&pools4(), 3, ib));
        let lr = round_label(&label(id), 4);
        let (ma, mb) = crate::signed::moods_of(&round_seed(c, id, 4));
        let answer_a = sign_call(&key("medium"), MEDIUM, crate::signed::pet_request_in(MEDIUM, PET_PROMPT, &lr, Some(ma), Some("poet"), "1", &qa.text), reply(said_a));
        let answer_b = sign_call(&key("medium"), MEDIUM, crate::signed::pet_request_in(MEDIUM, PET_PROMPT, &lr, Some(mb), Some("sage"), "2", &qb.text), reply(said_b));
        EstimateRound { question_a: qa, proof_a: pa, question_b: qb, proof_b: pb, answer_a, answer_b }
    }
    fn settle_with(c: &mut Contract, id: DuelId, rounds: Vec<DuelRound>, e: Option<EstimateRound>) -> PromiseOrValue<bool> {
        let mut it = rounds.into_iter();
        let one = it.next().unwrap();
        testing_env!(ctx(brain(), 0).block_timestamp(9_000).prepaid_gas(Gas::from_tgas(300)).build());
        c.settle_duel_signed(id, one.riddle, one.answer_a, one.answer_b, one.verdict, Some(one.riddle_proof), Some(it.collect()), one.panel, e)
    }
    /// Three tied rounds of a rule-7 duel, rounds 2 to 4 drawn.
    fn three_ties(c: &mut Contract, id: DuelId, ties: [(bool, bool); 3]) -> Vec<DuelRound> {
        draw_round(c, id, 2, 3_000, 92);
        draw_round(c, id, 3, 4_000, 93);
        draw_round(c, id, 4, 5_000, 94);
        let m = Some(("poet", "sage"));
        (1..=3u8).map(|r| play_as(c, id, r, &ties[..(r - 1) as usize], ties[r as usize - 1].0, ties[r as usize - 1].1, m)).collect()
    }

    #[test]
    fn estimate_pools_pin_rule_7_and_three_pools_keep_rule_5() {
        let mut c = fresh();
        let id = estimate_duel(&mut c, 31);
        assert_eq!(c.duel_signers(id).unwrap().rule, 7);
        let mut c = fresh();
        let id = personal_duel_with(&mut c, 5, 5, "poet", "sage", 31, true);
        assert_eq!(c.duel_signers(id).unwrap().rule, 5);
        // a rule-5 duel plays no estimate round
        draw_round(&mut c, id, 2, 3_000, 92);
        draw_round(&mut c, id, 3, 4_000, 93);
        refused(|| { draw_round(&mut c, id, 4, 5_000, 94); }, "Only a rule-7 duel plays an estimate round");
        // a pool set takes three pools or four, nothing else
        let mut five = pools4();
        five.push(pools()[0].clone());
        testing_env!(ctx(admin(), 1).build());
        refused(|| c.set_riddle_pools(commit_of(&five)), "and a fourth for estimates");
    }

    /// Three tied rounds (`ties`), then the estimate with pet A saying `a` and pet B `b`, each on its own
    /// question: the smaller proportional error wins.
    fn closer_wins(ties: [(bool, bool); 3], a: &str, b: &str) {
        let mut c = fresh();
        let id = estimate_duel(&mut c, 41);
        let rounds = three_ties(&mut c, id, ties);
        let d = c.duel_round_draws(id)[3].clone();
        assert_eq!((d.round, d.pool, d.index.is_some()), (4, 3, true));
        refused(|| { let _ = settle_with(&mut c, id, rounds.clone(), None); }, "play the estimate round");
        let e = estimate_round(&c, id, a, b);
        let (ta, tb) = (guess_of(&e.question_a.answer).unwrap(), guess_of(&e.question_b.answer).unwrap());
        assert_ne!(e.question_a.id, e.question_b.id);
        assert!(matches!(settle_with(&mut c, id, rounds, Some(e)), PromiseOrValue::Promise(_)));
        let duel = c.get_duel(id).unwrap();
        let want = match closer_of((ta, guess_of(a)), (tb, guess_of(b))).0 { Pick::A => Winner::A, Pick::B => Winner::B, Pick::Draw => Winner::Draw };
        assert_eq!(duel.winner, Some(want), "{:?}", duel.reason);
        assert!(duel.reason.as_deref().unwrap().starts_with("Tied in all 3 rounds; own estimates: Pet 1 said"), "{:?}", duel.reason);
    }
    #[test]
    fn the_estimate_draw_restarts_the_three_day_clock_too() {
        // 7 Nov scan: the day-later draw counted rounds 1 to 3 only, so an owner who reran the public
        // estimate requests could end a decided duel as a draw from round 3's draw + 3 days
        let mut c = fresh();
        let id = estimate_duel(&mut c, 45);
        let _ = three_ties(&mut c, id, [(true, true); 3]);
        let wait = 3 * 86_400_000_000_000u64;
        refused(|| { testing_env!(ctx(bob(), 0).block_timestamp(5_000 + wait - 1).build()); let _ = c.cancel_accepted(id); }, "give the referee three days");
        testing_env!(ctx(bob(), 0).block_timestamp(5_000 + wait).build());
        let _ = c.cancel_accepted(id);
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::Draw));
    }
    #[test]
    fn three_right_rounds_go_to_the_closer_guess() {
        closer_wins([(true, true); 3], "About 120, I reckon.", "Surely 9000!");
    }
    #[test]
    fn both_wrong_in_round_3_goes_to_the_closer_guess_too() {
        closer_wins([(true, true), (false, false), (false, false)], "Maybe a hundred? Say 1.", "I'd say 8,000.");
    }

    #[test]
    fn an_estimate_needs_its_drawn_question_and_the_pets_signed_answers() {
        let mut c = fresh();
        let id = estimate_duel(&mut c, 51);
        let rounds = three_ties(&mut c, id, [(true, true); 3]);
        // pet B answering pet A's question, or the questions swapped: refused
        let mut e = estimate_round(&c, id, "100", "200");
        (e.question_b, e.proof_b) = (e.question_a.clone(), e.proof_a.clone());
        refused(|| { let _ = settle_with(&mut c, id, rounds.clone(), Some(e)); }, "that is not riddle");
        let mut e = estimate_round(&c, id, "100", "200");
        std::mem::swap(&mut e.question_a, &mut e.question_b);
        std::mem::swap(&mut e.proof_a, &mut e.proof_b);
        refused(|| { let _ = settle_with(&mut c, id, rounds.clone(), Some(e)); }, "that is not riddle");
        // pet B's answer swapped for pet A's
        let mut e = estimate_round(&c, id, "100", "200");
        e.answer_b = e.answer_a.clone();
        refused(|| { let _ = settle_with(&mut c, id, rounds.clone(), Some(e)); }, "Estimate round: Pet B");
    }

    #[test]
    fn a_duel_the_rounds_decided_takes_no_estimate() {
        let mut c = fresh();
        let id = estimate_duel(&mut c, 61);
        draw_round(&mut c, id, 2, 3_000, 92);
        let m = Some(("poet", "sage"));
        let rounds = vec![play_as(&c, id, 1, &[], true, true, m), play_as(&c, id, 2, &[(true, true)], false, true, m)];
        draw_round(&mut c, id, 3, 4_000, 93);
        draw_round(&mut c, id, 4, 5_000, 94);
        let e = estimate_round(&c, id, "1", "2");
        refused(|| { let _ = settle_with(&mut c, id, rounds.clone(), Some(e)); }, "pass no estimate round");
        assert!(matches!(settle_with(&mut c, id, rounds, None), PromiseOrValue::Promise(_)));
        assert_eq!(c.get_duel(id).unwrap().winner, Some(Winner::B));
    }

    #[test]
    fn no_number_from_either_is_a_draw() {
        let mut c = fresh();
        let id = estimate_duel(&mut c, 71);
        let rounds = three_ties(&mut c, id, [(true, true); 3]);
        let e = estimate_round(&c, id, "No idea!", "Couldn't say.");
        assert!(matches!(settle_with(&mut c, id, rounds, Some(e)), PromiseOrValue::Promise(_)));
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.winner, Some(Winner::Draw));
        assert!(d.reason.as_deref().unwrap().ends_with("just as close; a draw, stakes back."), "{:?}", d.reason);
    }
}

/// A job's pet is sold between delivery and acceptance (1 Nov, the transfer threat model): the bounty is
/// paid to the pet, by its token id, never to an account. So it lands in the bowl of whoever owns the pet
/// when it is paid, the buyer, and the seller has no claim on it.
#[test]
fn a_bounty_paid_after_a_sale_goes_to_the_pet_not_the_seller() {
    use near_sdk::mock::MockAction;
    use near_sdk::test_utils::get_created_receipts;
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 4).build());
    c.post_job("naming".into(), "briefhash".into(), None);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_apply_checked(1, "7".into(), Ok(true)));
    testing_env!(ctx(alice(), 0).build());
    c.assign(1, "7".into());
    testing_env!(ctx(brain(), 0).build());
    c.deliver(1, "outhash".into());
    // bob sells pet 7 here; the arena keeps no owner for it, so nothing changes on this side
    testing_env!(ctx(alice(), 0).build());
    let _ = c.accept(1, 5);
    let mut credits = vec![];
    let mut transfers = vec![];
    for r in get_created_receipts() {
        for a in r.actions {
            match a {
                MockAction::FunctionCallWeight { method_name, args, attached_deposit, .. } if method_name == b"credit" => credits.push((r.receiver_id.clone(), String::from_utf8_lossy(&args).into_owned(), attached_deposit.as_yoctonear())),
                MockAction::Transfer { deposit, .. } => transfers.push((r.receiver_id.clone(), deposit.as_yoctonear())),
                _ => {}
            }
        }
    }
    assert_eq!(credits.len(), 1, "one payment, to the pets contract");
    let (to, args, amount) = &credits[0];
    assert_eq!(to.as_str(), c.config.pets.as_str());
    assert!(args.contains("\"pet_id\":\"7\""), "paid to the pet by its token id: {}", args);
    assert!(!args.contains(bob().as_str()), "never to the owner's account");
    assert_eq!(*amount, NEAR / 4 - NEAR / 4 * 500 / 10_000, "the bounty less the 5% fee");
    assert!(transfers.iter().all(|(to, _)| to != &bob()), "nothing goes to the seller");
}

// ------------------------------------------------- combat duels (rule 6, 5 Nov)
mod combat_duels {
    use super::*;
    use crate::fight::{self, Fighter};
    use near_sdk::{PromiseResult, RuntimeFeesConfig};

    fn pet_json(id: &str, level: u32, species: &str, mind: &str, rare: &str, mood: &str) -> Vec<u8> {
        format!(
            r#"{{"id":"{}","name":"Pet {}","species":"{}","personality_id":"{}","rare_trait":"{}","mood":"{}","level":{},"xp":10,"balance":"0"}}"#,
            id, id, species, mind, rare, mood, level
        )
        .into_bytes()
    }
    fn callback(ts: u64, results: Vec<PromiseResult>) {
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
    }
    fn ok(b: Vec<u8>) -> PromiseResult {
        PromiseResult::Successful(b)
    }
    fn refused(f: impl FnOnce(), why: &str) {
        let e = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).expect_err("must be refused");
        let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        assert!(msg.contains(why), "refused for {:?}, expected {:?}", msg, why);
    }
    /// Combat is closed until the admin opens it (8 Nov scan): a challenge is refused, only the admin may open it,
    /// and auto-accept never takes a combat duel, even once open.
    #[test]
    fn combat_is_closed_until_the_admin_opens_it_and_auto_accept_never_takes_it() {
        let mut c = setup();
        assert!(!c.combat_open());
        testing_env!(ctx(alice(), 0).build());
        refused(|| { let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), Some(CombatTerms { rules: 0, stance: None })); }, "Combat duels open in Q4");
        testing_env!(ctx(alice(), 1).build());
        refused(|| c.set_combat_open(true), "Only the admin");
        testing_env!(ctx(c.config.admin.clone(), 1).build());
        c.set_combat_open(true);
        assert!(c.combat_open());
        let id = open_one(&mut c, Some(0));
        side_set(StorageKey::AutoAccept, "2".to_string(), AutoAccept { owner: bob(), enabled: true, max_stake: U128(NEAR), max_level_gap: 99, deposit: U128(0) });
        testing_env!(ctx(carol(), 0).build());
        refused(|| { let _ = c.auto_accept(id); }, "riddle duels only");
        testing_env!(ctx(c.config.admin.clone(), 1).build());
        c.set_combat_open(false);
        assert!(!c.combat_open());
    }

    /// Pet 1 (alice's) challenges pet 2 as a combat duel (or not); the stake locks.
    fn open_one(c: &mut Contract, rules: Option<u8>) -> DuelId {
        if rules.is_some() {
            set_total(T_COMBAT_OPEN, 1);
        }
        testing_env!(ctx(alice(), 0).build());
        let combat = rules.map(|rules| CombatTerms { rules, stance: Some("aggressive".into()) });
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), combat);
        let id = c.next_duel - 1;
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        id
    }
    /// Bob accepts with these two pet views (the accept's four results); whether the accept went on.
    fn accept_with(c: &mut Contract, id: DuelId, a: Vec<u8>, b: Vec<u8>) -> bool {
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, None);
        callback(1_000, vec![ok(b"true".to_vec()), ok(b"false".to_vec()), ok(a), ok(b)]);
        let went = matches!(c.on_accept_checked(id, bob(), None, None, Ok(true)), PromiseOrValue::Promise(_));
        if went {
            testing_env!(ctx(arena_acct(), 0).build());
            assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        }
        went
    }
    fn fighters() -> (Fighter, Fighter) {
        (
            Fighter { level: 7, species: "cat".into(), mind: "hype".into(), rare: "crown".into(), mood: "content".into(), stance: "aggressive".into() },
            Fighter { level: 9, species: "blob".into(), mind: "sage".into(), rare: "none".into(), mood: "hungry".into(), stance: "balanced".into() },
        )
    }
    fn views() -> (Vec<u8>, Vec<u8>) {
        (pet_json("1", 7, "cat", "hype", "crown", "content"), pet_json("2", 9, "blob", "sage", "none", "hungry"))
    }
    /// carol asks for the fight at `ts` in block 10; the arena fights it in block 11 with `seed`.
    fn fight_at(c: &mut Contract, id: DuelId, ts: u64, seed: u8) -> PromiseOrValue<bool> {
        testing_env!(ctx(carol(), 0).block_timestamp(ts).block_index(10).random_seed([0xEE; 32]).build());
        let _ = c.fight_duel(id);
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).block_index(11).random_seed([seed; 32]).build());
        c.finish_fight(id)
    }
    fn carol() -> AccountId {
        accounts(1)
    }

    #[test]
    fn a_combat_duel_is_fought_and_settled_by_its_fight() {
        let mut c = setup();
        let id = open_one(&mut c, Some(fight::OPEN));
        let (a, b) = views();
        assert!(accept_with(&mut c, id, a, b));
        let v = c.duel_fight(id).expect("a combat duel");
        let f = fighters();
        assert_eq!(v["fighters"], near_sdk::serde_json::json!([f.0, f.1]));
        assert_eq!(v["terms"].as_str().unwrap(), fight_terms(id, fight::OPEN, &f));
        assert!(v["seed"].is_null());
        // no brain, riddle or signer settles it
        testing_env!(ctx(brain(), 0).build());
        refused(|| { let _ = c.settle_duel(id, "h".into(), None, Winner::A, "r".into()); }, "combat duel");
        // too little gas, or the accept's own block: refused
        testing_env!(ctx(carol(), 0).block_timestamp(5_000).prepaid_gas(Gas::from_tgas(150)).build());
        refused(|| { let _ = c.fight_duel(id); }, "200 Tgas");
        testing_env!(ctx(carol(), 0).block_timestamp(1_000).build());
        refused(|| { let _ = c.fight_duel(id); }, "a block after the accept");
        // the fight: the winner is the one the replay names for that seed
        let _ = fight_at(&mut c, id, 5_000, 7);
        let bout = fight::fight(&f.0, &f.1, &[7u8; 32], fight::OPEN);
        let d = c.get_duel(id).unwrap();
        assert_eq!(d.status, DuelStatus::Settled);
        assert_eq!(d.winner, Some(if bout.winner == 0 { Winner::A } else { Winner::B }));
        assert_eq!(d.riddle_hash.as_deref(), Some(fight_terms(id, fight::OPEN, &f).as_str()), "the terms stand where the riddle hash goes, as the market sealed them");
        assert!(d.reason.as_deref().unwrap().contains(&bout.digest));
        assert!(d.reason.as_deref().unwrap().starts_with(if bout.winner == 0 { "Pet 1" } else { "Pet 2" }));
        assert_eq!(c.duel_fight(id).unwrap()["seed"].as_str(), Some(signed::hex(&[7u8; 32]).as_str()));
        // fought once
        testing_env!(ctx(carol(), 0).block_timestamp(6_000).build());
        refused(|| { let _ = c.fight_duel(id); }, "not accepted");
    }

    #[test]
    fn the_seed_decides_and_both_sides_win_sometimes() {
        // three fights through the contract (the pair cap allows three a week), each as the replay plays it
        let f = fighters();
        let mut c = setup();
        for seed in [1u8, 2, 3] {
            let id = open_one(&mut c, Some(fight::OPEN));
            let (a, b) = views();
            assert!(accept_with(&mut c, id, a, b));
            let _ = fight_at(&mut c, id, 5_000, seed);
            let w = fight::fight(&f.0, &f.1, &[seed; 32], fight::OPEN).winner;
            assert_eq!(c.get_duel(id).unwrap().winner, Some(if w == 0 { Winner::A } else { Winner::B }));
        }
        // and over many seeds, the lower-level pet still wins its share
        let wins = (0..200u8).filter(|s| fight::fight(&f.0, &f.1, &[*s; 32], fight::OPEN).winner == 0).count();
        assert!((20..=180).contains(&wins), "{}", wins);
    }

    #[test]
    fn a_fight_waits_for_its_market_and_keeps_the_fighters_betting_opened_on() {
        let mut c = setup();
        testing_env!(ctx(admin(), 1).build());
        c.set_odds_contract("odds.kibble.near".parse().unwrap());
        let id = open_one(&mut c, Some(fight::OPEN));
        // the featured flow: the market holds the duel before accept, and the fighters freeze then
        testing_env!(ctx(carol(), 0).build());
        let _ = c.hold_duel_draw(id, U64(14));
        let (a, b) = views();
        let market = format!(r#"{{"id":"14","kind":{{"kind":"duel","duel_id":{}}},"close_at":"50000","status":"open"}}"#, id).into_bytes();
        callback(1_000, vec![ok(market), ok(a), ok(b)]);
        assert_eq!(c.on_market_seen(id), Some(U64(50_000)));
        // pet 2 levels up and cheers up before the accept: it still fights as it was when betting opened
        assert!(accept_with(&mut c, id, pet_json("1", 7, "cat", "hype", "crown", "content"), pet_json("2", 30, "blob", "sage", "none", "content")));
        let f = fighters();
        assert_eq!(c.duel_fight(id).unwrap()["terms"].as_str().unwrap(), fight_terms(id, fight::OPEN, &f));
        // before the bell: refused, at the ask and in the fight's own receipt
        testing_env!(ctx(carol(), 0).block_timestamp(40_000).build());
        refused(|| { let _ = c.fight_duel(id); }, "after betting closes");
        let _ = fight_at(&mut c, id, 50_000, 3);
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Settled);
    }

    #[test]
    fn a_fight_that_cannot_be_read_is_never_accepted_and_riddle_duels_never_fight() {
        let mut c = setup();
        let id = open_one(&mut c, Some(fight::OPEN));
        let (a, _) = views();
        assert!(!accept_with(&mut c, id, a, b"{\"name\":\"no level\"}".to_vec()));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        assert!(c.duel_fight(id).unwrap()["fighters"].is_null());
        let plain = open_one(&mut c, None);
        assert!(c.duel_fight(plain).is_none());
        let (a, b) = views();
        assert!(accept_with(&mut c, plain, a, b));
        testing_env!(ctx(carol(), 0).block_timestamp(5_000).build());
        refused(|| { let _ = c.fight_duel(plain); }, "Not a combat duel");
    }

    #[test]
    fn the_terms_hash_is_the_apps() {
        // apps/web/lib/fight.test.ts hashes the same text to the same value
        testing_env!(ctx(alice(), 0).build());
        let f = fighters();
        assert_eq!(
            fight_terms(4, fight::OPEN, &f),
            signed::hex(&env::sha256(format!("{}:duel:4:fight|r0|7|cat|hype|crown|content|aggressive|9|blob|sage|none|hungry|balanced", arena_acct()).as_bytes()))
        );
        assert_eq!(fight_terms(4, fight::OPEN, &f), "374ec41b394b6e0c077de1d37c52c45b92e88c3a851464880ea1dfaeadfbf364");
    }

    #[test]
    fn the_rules_and_both_stances_are_the_owners() {
        let mut c = setup();
        set_total(T_COMBAT_OPEN, 1);
        testing_env!(ctx(alice(), 0).build());
        refused(|| { let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), Some(CombatTerms { rules: 3, stance: None })); }, "rules is 0");
        let id = {
            testing_env!(ctx(alice(), 0).build());
            let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100), Some(CombatTerms { rules: fight::HANDICAP, stance: Some("nonsense".into()) }));
            let id = c.next_duel - 1;
            testing_env!(ctx(arena_acct(), 0).build());
            assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
            id
        };
        // bob accepts defensive
        testing_env!(ctx(bob(), 0).build());
        let _ = c.accept_duel(id, Some("defensive".into()));
        let (a, b) = views();
        callback(1_000, vec![ok(b"true".to_vec()), ok(b"false".to_vec()), ok(a), ok(b)]);
        let _ = c.on_accept_checked(id, bob(), None, Some("defensive".into()), Ok(true));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        let v = c.duel_fight(id).unwrap();
        assert_eq!(v["rules"], 2);
        assert_eq!(v["stances"], near_sdk::serde_json::json!(["balanced", "defensive"]));
        let _ = fight_at(&mut c, id, 5_000, 9);
        let mut f = fighters();
        f.0.stance = "balanced".into();
        f.1.stance = "defensive".into();
        let w = fight::fight(&f.0, &f.1, &[9u8; 32], fight::HANDICAP).winner;
        assert_eq!(c.get_duel(id).unwrap().winner, Some(if w == 0 { Winner::A } else { Winner::B }));
        assert_eq!(c.get_duel(id).unwrap().riddle_hash.clone().unwrap(), fight_terms(id, fight::HANDICAP, &f));
    }

    #[test]
    fn odd_view_words_fight_as_plain_pets() {
        let mut c = setup();
        let id = open_one(&mut c, Some(fight::OPEN));
        let weird = pet_json("2", 4, "Dragon!!", "", "crown\u{202e}", "content");
        assert!(accept_with(&mut c, id, views().0, weird));
        let v = c.duel_fight(id).unwrap();
        assert_eq!(v["fighters"][1]["species"], "blob");
        assert_eq!(v["fighters"][1]["mind"], "none");
        assert_eq!(v["fighters"][1]["rare"], "none");
    }
}
