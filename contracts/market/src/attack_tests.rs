//! The review's attacks (REVIEW.md), now as tests that each fix holds.
use super::tests::*;
use super::*;
use near_sdk::test_utils::VMContextBuilder;
use near_sdk::testing_env;

fn ctx_gas(who: AccountId, deposit: u128, gas_tgas: u64) {
    let mut b = VMContextBuilder::new();
    b.current_account_id(market())
        .predecessor_account_id(who)
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .block_timestamp(1_000)
        .account_balance(NearToken::from_near(10_000))
        .prepaid_gas(Gas::from_tgas(gas_tgas));
    testing_env!(b.build());
}

/// H1: an offer can't store an unbounded id any more.
#[test]
#[should_panic(expected = "Not a Kibble pet id")]
fn a_huge_pet_id_offer_is_refused() {
    let mut c = setup();
    ctx_gas(acc("mallory.near"), NEAR, 300);
    let _ = c.make_offer("x".repeat(14_000), None, Some(30));
}

/// H1: each offer's storage is covered by its own deposit.
#[test]
fn an_offer_pays_for_its_own_storage() {
    let mut c = setup();
    let before = env::storage_usage();
    let _ = offer(&mut c, acc("mallory.near"), "12345678901234567890", 100 * MILLI, None);
    let grown = (env::storage_usage() - before) as u128;
    assert!(grown * env::storage_byte_cost().as_yoctonear() < OFFER_DEPOSIT, "storage {} bytes", grown);
}

/// H1: no call that adds state may leave the market unable to cover what it owes plus its storage.
#[test]
#[should_panic(expected = "can't cover its storage")]
fn an_offer_that_would_dip_into_escrow_for_storage_is_refused() {
    let mut c = setup();
    // the market owes nearly all it holds: one more record can't be paid for out of what is owed
    c.escrow = 99_999 * MILLI * 1000;
    let _ = offer(&mut c, bob(), "3", 100 * MILLI, None);
}

/// M1: making an offer no longer reads the whole board, so its gas is flat as the board grows.
fn gas_to_offer_on_a_board_of(n: u64) -> u64 {
    let mut c = setup();
    for i in 0..n {
        // names unique to this run: the mocked chain keeps storage between runs in one test
        let buyer: AccountId = format!("sybil{}-{}.near", n, i / 20).parse().unwrap();
        ctx_gas(buyer, 100 * MILLI + OFFER_DEPOSIT, 300);
        let _ = c.make_offer((i % 40 + 1).to_string(), None, Some(30));
    }
    ctx_gas(format!("honest{}.near", n).parse().unwrap(), 100 * MILLI + OFFER_DEPOSIT, 300);
    let before = env::used_gas().as_gas();
    let _ = c.make_offer("7".into(), None, Some(30));
    env::used_gas().as_gas() - before
}

#[test]
fn offer_gas_stays_flat_as_the_board_grows() {
    let small = gas_to_offer_on_a_board_of(40);
    let large = gas_to_offer_on_a_board_of(400);
    assert!(large < small * 2, "gas grew from {} to {}", small, large);
}

/// L1: a pet can't be listed again while a sale of it is settling.
#[test]
#[should_panic(expected = "already settling")]
fn a_listing_cannot_be_made_while_the_pet_is_settling() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    list(&mut c, "3", alice(), 5 * NEAR, 8);
}

/// L1: a refused buy puts the listing back only if the seller hasn't listed again since.
#[test]
fn a_refused_buy_never_overwrites_a_newer_listing() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(NEAR));
    // simulate a newer listing landing before the refusal (as after a recover)
    c.listings.insert("3".into(), Listing { pet_id: "3".into(), seller: alice(), price: U128(5 * NEAR), approval_id: 8, listed_at: U64(2_000) });
    cb(vec![pup(100)]);
    let _ = c.on_checked("3".into());
    assert_eq!(c.get_listing("3".into()).unwrap().approval_id, 8);
}

/// The review's accounting check, on the worst path: feed fails, then the seller's pay fails, then it's collected.
#[test]
fn escrow_balances_through_failed_feed_failed_pay_and_owed_withdrawal() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    cb(vec![pup(1000)]);
    let _ = c.on_checked("3".into());
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    cb(vec![failed()]);
    let _ = c.on_fed(alice(), U128(20 * MILLI));
    cb(vec![failed()]);
    c.on_paid(alice(), U128(2 * NEAR - 70 * MILLI));
    cb(vec![failed()]);
    c.on_paid(alice(), U128(20 * MILLI));
    assert_eq!(c.owed_to(alice()), U128(2 * NEAR - 50 * MILLI));
    call(alice(), 0);
    let _ = c.withdraw_owed();
    cb(vec![ok()]);
    c.on_paid(alice(), U128(2 * NEAR - 50 * MILLI));
    assert_eq!(c.escrow, 0);
}

/// 7 Nov scan: a buy with only the fixed budgets could leave the settle short of gas; it needs 250 Tgas.
#[test]
#[should_panic(expected = "Attach at least 250 Tgas")]
fn a_buy_short_of_gas_for_its_settle_is_refused() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    ctx_gas(bob(), 2 * NEAR, 130);
    let _ = c.buy("3".into(), 7, U128(0));
}
