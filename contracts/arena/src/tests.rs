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
    let _ = c.buy("1".into());
    assert!(c.get_listing("1".into()).is_none(), "listing is consumed on buy");
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_sold("1".into(), alice(), bob(), U128(2 * NEAR), U128(2 * NEAR), Ok(()));
    assert_eq!(c.fees_balance().0, 2 * NEAR * 300 / 10_000, "3% sale fee kept");
}

#[test]
fn failed_transfer_refunds_the_buyer_and_keeps_no_fee() {
    let mut c = setup();
    testing_env!(ctx(pets(), 0).build());
    c.nft_on_approve("1".into(), alice(), 3, "{\"price\":\"1000000000000000000000000\"}".into());
    testing_env!(ctx(bob(), NEAR).build());
    let _ = c.buy("1".into());
    testing_env!(ctx(arena_acct(), 0).build());
    let _ = c.on_sold("1".into(), alice(), bob(), U128(NEAR), U128(NEAR), Err(PromiseError::Failed));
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
    let _ = c.buy("1".into());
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
    testing_env!(ctx(admin(), 0).build());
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
    let _ = c.buy("1".into());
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
