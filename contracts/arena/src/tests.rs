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
    let _ = c.accept_duel(id);
    testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
    let _ = c.on_accept_checked(id, who.clone(), Ok(true));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR));
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
    assert!(c.get_duel(1).is_none(), "a challenge that never locked leaves no record behind");
    assert!(c.duels_for_pet("1".into(), None).is_empty());
    // a failed promise counts as not locked too
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR));
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(!c.on_stake_locked(2, false, alice(), Err(PromiseError::Failed)));
    assert!(c.get_duel(2).is_none());
}

#[test]
#[should_panic(expected = "You cannot accept your own challenge")]
fn cannot_accept_own_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
    testing_env!(ctx(brain(), 0).build());
    let _ = c.settle_duel(1, "h".into(), None, Winner::A, "x".into());
}

#[test]
fn challenger_can_cancel_an_open_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let job = c.post_job("naming".into(), "briefhash".into());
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
    c.post_job("writing".into(), "b".into());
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
    c.post_job("summary".into(), "b".into());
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
    c.post_job("hacking".into(), "b".into());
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    1
}

#[test]
#[should_panic(expected = "Duel is not open")]
fn cannot_cancel_while_the_stake_is_still_locking() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.create_duel("x".repeat(5000), "2".into(), U128(NEAR / 100));
}

#[test]
#[should_panic(expected = "Stake at least")]
fn duels_need_a_real_stake() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(1));
}

#[test]
fn an_assigned_job_nobody_delivered_can_be_cancelled_after_three_days() {
    let mut c = setup();
    testing_env!(ctx(alice(), NEAR / 20).build());
    let job = c.post_job("naming".into(), "h".into());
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
    let job = c.post_job("naming".into(), "h".into());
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
    let job = c.post_job("naming".into(), "h".into());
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
    let job = c.post_job("naming".into(), "h".into());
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
    let job = c.post_job("naming".into(), "h".into());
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
    let job = c.post_job("naming".into(), "h".into());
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
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
    let _ = c.post_job("naming".into(), "h".into());
}

#[test]
fn a_strangers_accept_never_holds_the_duel() {
    let mut c = setup();
    testing_env!(ctx(alice(), 0).build());
    let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(c.on_stake_locked(1, false, alice(), Ok(true)));
    // a stranger accepts: the duel stays open while ownership is checked, and stays open after the "no"
    testing_env!(ctx(accounts(1), 0).build());
    let _ = c.accept_duel(1);
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Open);
    testing_env!(ctx(arena_acct(), 0).build());
    assert!(matches!(c.on_accept_checked(1, accounts(1), Ok(false)), PromiseOrValue::Value(false)));
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Open);
    assert_eq!(c.get_duel(1).unwrap().owner_b, None);
    // the real owner gets through
    assert!(matches!(c.on_accept_checked(1, bob(), Ok(true)), PromiseOrValue::Promise(_)));
    assert_eq!(c.get_duel(1).unwrap().status, DuelStatus::Accepting);
}

// ------------------------------------------------------------- the 25 Oct audit

#[test]
fn a_challenge_that_never_locked_leaves_no_index_behind() {
    let mut c = setup();
    let before = env::storage_usage();
    for i in 0..5u64 {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("99999991".into(), "99999992".into(), U128(NEAR / 100));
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
        let _ = c.create_duel("1".into(), format!("{}", i + 2), U128(NEAR / 100));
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
    c.post_job("naming".into(), "briefhash".into());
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
            let _ = c.create_duel("1".into(), t.into(), U128(NEAR / 100));
        }
        let fourth = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        }));
        assert!(fourth.is_err(), "the fourth create in the same block is refused, before any lock landed");
        // ten challengers at one pet, then the eleventh is refused
        for i in 0..10 {
            let _ = c.create_duel(format!("{}", 100 + i), "3".into(), U128(NEAR / 100));
        }
        let eleventh = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = c.create_duel("200".into(), "3".into(), U128(NEAR / 100));
        }));
        assert!(eleventh.is_err(), "pet 3 has ten challenges waiting");
    }

    #[test]
    fn every_way_a_challenge_ends_gives_its_slot_back() {
        let mut c = setup();
        let count = || (open_count(StorageKey::OpenByPet, &"1".to_string()), open_count(StorageKey::OpenAtPet, &"2".to_string()));
        // lock failure
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        assert_eq!(count(), (1, 1), "counted from create_duel, while still locking");
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
        assert_eq!(count(), (0, 0));
        // cancel: the slot comes back only once the stake is unlocked
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_stake_locked(4, false, alice(), Ok(true)));
        testing_env!(ctx(bob(), 0).block_timestamp(1_000 + 2 * DAY_NS).build());
        let _ = c.expire_duel(4);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(4, Ok(()));
        assert_eq!(count(), (0, 0));
        // decline
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let job = c.post_job("naming".into(), "h".into());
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
        let _ = c.accept_duel(id);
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
        let job = c.post_job("naming".into(), "h".into());
        testing_env!(ctx(alice(), 0).account_balance(NearToken::from_yoctonear(NEAR / 20)).build());
        let _ = c.cancel_job(job.id);
    }

    // ---- A9: stuck duels and declines

    #[test]
    fn a_duel_stuck_locking_is_dropped_without_unlocking_anything() {
        let mut c = setup();
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let job = c.post_job("naming".into(), "h".into());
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
        let _ = c.create_duel("1".into(), "99999999999".into(), U128(NEAR / 100));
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
        let _ = c.create_duel("1".into(), "99999999999".into(), U128(NEAR / 100));
        callback_with(PromiseResult::Failed);
        assert!(matches!(c.on_target_checked(2, alice()), PromiseOrValue::Value(false)));
        assert!(c.get_duel(2).is_none());
        // a real pet: the challenger's stake is locked next, and the duel opens as before
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
            let _ = c.create_duel("8".into(), "9".into(), U128(NEAR / 100));
        }));
        assert!(r.is_err(), "the 201st is refused");
        // a challenge ending gives the slot back
        testing_env!(ctx(alice(), 0).build());
        let _ = c.cancel_duel(1);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(1, Ok(()));
        assert_eq!(total(T_OPEN_ALL), MAX_OPEN_ALL - 1);
        testing_env!(ctx(bob(), 0).build());
        let _ = c.create_duel("8".into(), "9".into(), U128(NEAR / 100));
    }

    // ---- A10 (c): growth stops at the storage reserve, so payouts never freeze

    /// On the live numbers (0.011 NEAR spare, under the 0.05 NEAR margin) nothing can grow the arena's
    /// storage any more, and the delivered job is still paid.
    #[test]
    fn r3_live_numbers_refuse_growth_and_still_pay() {
        let mut c = setup();
        testing_env!(ctx(alice(), 2 * NEAR / 100).build());
        let job = c.post_job("naming".into(), "h".into());
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        c.assign(job.id, "7".into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        let refused = |r: std::thread::Result<()>| r.err().and_then(|e| e.downcast_ref::<String>().cloned()).unwrap_or_default().contains("out of storage room");
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(arena_acct(), 1_000, LIVE_STORAGE).build());
            let _ = c.create_duel("50".into(), "51".into(), U128(NEAR / 100));
        }))), "a challenge is refused");
        assert!(refused(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(live(bob(), 1_000, LIVE_STORAGE).attached_deposit(NearToken::from_yoctonear(NEAR / 100)).build());
            let _ = c.post_job("naming".into(), "h".into());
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
        let open = c.post_job("naming".into(), "h".into());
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
        let job = c.post_job("naming".into(), "h".into());
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(c.on_apply_checked(job.id, "7".into(), Ok(true)));
        testing_env!(ctx(alice(), 0).build());
        c.assign(job.id, "7".into());
        testing_env!(ctx(brain(), 0).build());
        c.deliver(job.id, "out".into());
        testing_env!(ctx(alice(), NEAR / 100).build());
        let refundable = c.post_job("summary".into(), "h".into());
        c.jobs.flush();
        // 3,000 bytes of room above storage, what is owed and the margin
        let balance = LIVE_STORAGE as u128 * BYTE + c.owed().0 + STORAGE_MARGIN + 3_000 * BYTE;
        testing_env!(ctx(arena_acct(), 0).account_balance(NearToken::from_yoctonear(balance)).storage_usage(LIVE_STORAGE).build());
        let (mut made, mut last_good) = (0, env::storage_usage());
        for i in 0..50u64 {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _ = c.create_duel(format!("{}", 100 + i), format!("{}", 200 + i), U128(NEAR / 100));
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
                c.post_job("naming".into(), "8535d15ad3349bd734951cee104bba9750365330059ef8a5a1d57275abc16461".into());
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
        let open = c.post_job("writing".into(), "h".into()).id;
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
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        assert_eq!(counts("1", "2"), (2, 2, 2, 2));
        let third = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            testing_env!(ctx(alice(), 0).build());
            let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        }));
        assert!(third.is_err(), "a third at the same pet is refused");
        // another target is fine; a dropped challenge gives the pair slot back
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "4".into(), U128(NEAR / 100));
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(!c.on_stake_locked(1, false, alice(), Ok(false)));
        assert_eq!(counts("1", "2"), (2, 1, 1, 2));
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
        assert!(c.on_stake_locked(1, false, arena_acct(), Ok(true)));
        let _ = c.on_accept_checked(1, bob(), Ok(true));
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
        let job = c.post_job("naming".into(), "h".into());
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
        let _ = c.create_duel(a.into(), b.into(), U128(NEAR / 100));
        let id = c.next_duel - 1;
        testing_env!(ctx(arena_acct(), 0).block_timestamp(ts).build());
        assert!(c.on_stake_locked(id, false, alice(), Ok(true)));
        let _ = c.on_accept_checked(id, bob(), Ok(true));
        assert!(c.on_stake_locked(id, true, bob(), Ok(true)));
        id
    }
    /// An open challenge from `a` (alice's) at `b`, with its real id.
    fn open_one(c: &mut Contract, a: &str, b: &str) -> DuelId {
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel(a.into(), b.into(), U128(NEAR / 100));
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
            let _ = c.create_duel(x.into(), y.into(), U128(NEAR / 100));
            su = flush(&mut c);
        }
        testing_env!(at(alice(), 0, 1_000, bal, su));
        let _ = c.create_duel(a.clone(), b.clone(), U128(NEAR / 100));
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
        let _ = c.on_accept_checked(id, big.clone(), Ok(true));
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
        let job = c.post_job("writing".into(), "b".repeat(128)).id;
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
                let _ = c.create_duel(format!("{}", 100 + i), format!("{}", 400 + i), U128(NEAR / 100));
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
            let _ = c.on_accept_checked(id, bob(), Ok(true));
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
        let _ = c.create_duel("1".into(), "5".into(), U128(NEAR / 100));
        assert_eq!(total(T_RESERVED), DUEL_RESERVE);
        callback(1_000, 100 * NEAR, env::storage_usage(), vec![PromiseResult::Successful(b"null".to_vec())]);
        assert!(matches!(c.on_target_checked(c.next_duel - 1, alice()), PromiseOrValue::Value(false)));
        assert_eq!(total(T_RESERVED), 0);
        // dropped: the challenger's lock failed
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "5".into(), U128(NEAR / 100));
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
        let _ = c.on_accept_checked(id, bob(), Ok(true));
        assert_eq!(total(T_ACCEPTED), 1);
        assert!(!c.on_stake_locked(id, true, bob(), Ok(false)));
        assert_eq!(total(T_ACCEPTED), 0);
        // unstuck from accepting: out of the accepted count, released when the unlock lands
        let _ = c.on_accept_checked(id, bob(), Ok(true));
        testing_env!(ctx(admin(), 1).block_timestamp(1_000 + DAY_NS).build());
        let _ = c.unstick_duel(id);
        assert_eq!(total(T_ACCEPTED), 0);
        testing_env!(ctx(arena_acct(), 0).build());
        c.on_cancel_unlocked(id, Ok(()));
        // unstuck from locking
        testing_env!(ctx(alice(), 0).build());
        let _ = c.create_duel("1".into(), "6".into(), U128(NEAR / 100));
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
        let j = c.post_job("naming".into(), "h".into()).id;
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
            let _ = c.accept_duel(id);
        }));
        assert!(early.is_err(), "refused before the ownership check");
        // an accept already past that check is refused in its callback, and the duel stays open
        testing_env!(ctx(arena_acct(), 0).build());
        assert!(matches!(c.on_accept_checked(id, bob(), Ok(true)), PromiseOrValue::Value(false)));
        assert_eq!(c.get_duel(id).unwrap().status, DuelStatus::Open);
        set_total(T_ACCEPTED, MAX_ACCEPTED - 1);
        assert!(matches!(c.on_accept_checked(id, bob(), Ok(true)), PromiseOrValue::Promise(_)));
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
            let _ = c.create_duel("100".into(), "400".into(), U128(NEAR / 100));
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
        let _ = c.accept_duel(id);
        testing_env!(ctx(arena_acct(), 0).build());
        let _ = c.on_accept_checked(id, bob(), Ok(true));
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
        let _ = c.create_duel("1".into(), "2".into(), U128(NEAR / 100));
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
        let job = c.post_job("naming".into(), "h".into()).id;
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
