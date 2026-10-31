use super::*;
use near_sdk::test_utils::{get_logs, VMContextBuilder};
use near_sdk::{testing_env, PromiseResult, RuntimeFeesConfig};

pub(crate) fn acc(s: &str) -> AccountId {
    s.parse().unwrap()
}
pub(crate) fn pets() -> AccountId {
    acc("pets.kibble.near")
}
pub(crate) fn owner() -> AccountId {
    acc("kibble.near")
}
pub(crate) fn alice() -> AccountId {
    acc("alice.near")
}
pub(crate) fn bob() -> AccountId {
    acc("bob.near")
}
pub(crate) fn market() -> AccountId {
    acc("market.kibble.near")
}

fn builder(who: AccountId, deposit: u128, ts: u64) -> VMContextBuilder {
    let mut b = VMContextBuilder::new();
    b.current_account_id(market()).predecessor_account_id(who).attached_deposit(NearToken::from_yoctonear(deposit)).block_timestamp(ts).account_balance(NearToken::from_near(100));
    b
}
pub(crate) fn at(who: AccountId, deposit: u128, ts: u64) {
    testing_env!(builder(who, deposit, ts).build());
}
pub(crate) fn call(who: AccountId, deposit: u128) {
    at(who, deposit, 1_000);
}
/// A callback: runs as the contract itself, with the results of the promises it waited on.
pub(crate) fn cb_at(ts: u64, results: Vec<PromiseResult>) {
    testing_env!(builder(market(), 0, ts).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
}
pub(crate) fn cb(results: Vec<PromiseResult>) {
    cb_at(1_000, results);
}
pub(crate) fn ok() -> PromiseResult {
    PromiseResult::Successful(vec![])
}
pub(crate) fn failed() -> PromiseResult {
    PromiseResult::Failed
}
/// What pets.kibble.near's get_pet returns (a few of its many fields).
pub(crate) fn pet_json(id: &str, species: &str, level: u32, wins: u32, balance_milli: u128, rare: &str) -> PromiseResult {
    let v = near_sdk::serde_json::json!({
        "id": id, "name": "Pet", "species": species, "palette": "mint", "personality_id": "sage", "rare_trait": rare,
        "balance": (balance_milli * MILLI).to_string(), "locked": "0", "earned": "0", "kibble": 6, "level": level, "xp": 3,
        "duel_wins": wins, "duel_losses": 1, "age_days": 20, "abandoned": false, "savings": "0", "mood": "content",
    });
    PromiseResult::Successful(near_sdk::serde_json::to_vec(&Some(v)).unwrap())
}
pub(crate) fn pup(book_milli: u128) -> PromiseResult {
    pet_json("3", "pup", 8, 12, book_milli, "none")
}

pub(crate) fn setup() -> Contract {
    call(owner(), 0);
    Contract::new(owner(), pets())
}

pub(crate) fn list(c: &mut Contract, id: &str, seller: AccountId, price: u128, approval: u64) {
    call(pets(), 0);
    let _ = c.nft_on_approve(id.into(), seller, approval, format!("{{\"price\":\"{}\"}}", price));
}
pub(crate) fn accept(c: &mut Contract, id: &str, owner: AccountId, approval: u64, offer: U64) {
    call(pets(), 0);
    let _ = c.nft_on_approve(id.into(), owner, approval, format!("{{\"accept\":\"{}\"}}", offer.0));
}
/// An offer for one pet: the amount plus the 0.01 NEAR deposit attached; `min_book` in thousandths of a NEAR.
pub(crate) fn offer(c: &mut Contract, buyer: AccountId, id: &str, amount: u128, min_book: Option<u128>) -> U64 {
    call(buyer, amount + OFFER_DEPOSIT);
    c.make_offer(id.into(), min_book.map(|m| U128(m * MILLI)), None)
}

const F: Fees = Fees { premium_fee_bps: 500, min_fee_bps: 100, bowl_bps: 100 };

#[test]
fn the_fee_is_charged_on_the_premium_over_book_value_with_a_floor() {
    // price 2 NEAR, book 1 NEAR: 5% of the 1 NEAR premium = 0.05; the floor (1% of 2) is 0.02; bowl 1% = 0.02
    assert_eq!(split(&F, 2 * NEAR, NEAR), (50 * MILLI, 20 * MILLI, 2 * NEAR - 70 * MILLI));
    // priced at or under book: only the 1% floor
    assert_eq!(split(&F, NEAR, 3 * NEAR), (10 * MILLI, 10 * MILLI, NEAR - 20 * MILLI));
    // a share under the pets contract's 0.001 NEAR feed minimum goes to the seller
    assert_eq!(split(&F, 50 * MILLI, 0).1, 0);
    for (p, b) in [(100 * MILLI, 0), (NEAR, NEAR), (7 * NEAR, 2 * NEAR), (1, 0)] {
        let (f, w, s) = split(&F, p, b);
        assert_eq!(f + w + s, p);
    }
}

#[test]
fn listing_and_buying_pays_the_seller_the_fee_and_the_bowl() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    assert_eq!(c.get_listing("3".into()).unwrap().price, U128(2 * NEAR));
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(900 * MILLI));
    assert!(c.get_listing("3".into()).is_none());
    assert!(c.pending_sale("3".into()).is_some());
    assert_eq!(c.escrow, 2 * NEAR);
    cb(vec![pup(1000)]);
    let _ = c.on_checked("3".into());
    assert_eq!(c.pending_sale("3".into()).unwrap().book, Some(U128(NEAR)), "the pet passed; the transfer is under way");
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    assert!(c.pending_sale("3".into()).is_none());
    assert_eq!((c.fees, c.sales), (50 * MILLI, 1));
    // in flight: the seller's pay and the bowl's share
    assert_eq!(c.escrow, 2 * NEAR - 50 * MILLI);
    cb(vec![ok()]);
    let _ = c.on_fed(alice(), U128(20 * MILLI));
    cb(vec![ok()]);
    c.on_paid(alice(), U128(2 * NEAR - 70 * MILLI));
    assert_eq!(c.escrow, 0, "nothing left held once both landed");
}

#[test]
fn a_buyer_is_refunded_when_the_seller_drained_the_pet_before_settlement() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(NEAR));
    cb(vec![pup(400)]);
    let _ = c.on_checked("3".into());
    assert!(get_logs().iter().any(|m| m.contains("stopped") && m.contains("book value")));
    assert_eq!(c.fees, 0);
    assert!(c.get_listing("3".into()).is_some(), "the listing still stands");
    assert!(c.pending_sale("3".into()).is_none());
    cb(vec![ok()]);
    c.on_paid(bob(), U128(2 * NEAR));
    assert_eq!(c.escrow, 0);
}

#[test]
fn a_pet_the_market_cannot_read_stops_the_sale_instead_of_stranding_it() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    // a pets upgrade that changed the shape: unreadable, so refused and refunded, never a panic
    cb(vec![PromiseResult::Successful(b"{\"id\":3,\"balance\":[1,2]}".to_vec())]);
    let _ = c.on_checked("3".into());
    assert!(get_logs().iter().any(|m| m.contains("could not be read")));
    assert!(c.pending_sale("3".into()).is_none());
    // a failed view, too
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    cb(vec![failed()]);
    let _ = c.on_checked("3".into());
    assert!(c.pending_sale("3".into()).is_none());
}

#[test]
#[should_panic(expected = "The listing changed since you looked")]
fn a_buy_against_an_older_listing_is_refused() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    list(&mut c, "3", alice(), 2 * NEAR, 8);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
}

#[test]
#[should_panic(expected = "already settling")]
fn a_second_sale_cannot_start_while_one_settles() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    let id = offer(&mut c, bob(), "3", 3 * NEAR, None);
    accept(&mut c, "3", alice(), 9, id);
}

#[test]
#[should_panic(expected = "Only the pets contract")]
fn only_the_pets_contract_can_list_or_accept() {
    let mut c = setup();
    call(alice(), 0);
    let _ = c.nft_on_approve("3".into(), alice(), 1, "{\"price\":\"1000000000000000000000000\"}".into());
}

#[test]
fn an_offer_on_an_unlisted_pet_is_locked_then_accepted_by_its_owner() {
    let mut c = setup();
    let id = offer(&mut c, bob(), "3", 3 * NEAR, Some(1000));
    assert_eq!(c.escrow, 3 * NEAR, "the offer, not its deposit");
    assert_eq!(c.offers_for("3".into()).len(), 1);
    assert_eq!(c.offers_by(bob()).len(), 1);
    accept(&mut c, "3", alice(), 4, id);
    assert!(c.get_offer(id).is_none(), "off the board while it settles");
    assert!(c.offers_for("3".into()).is_empty());
    cb(vec![pup(1200)]);
    let _ = c.on_checked("3".into());
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    // 5% of the 1.8 NEAR premium = 0.09
    assert_eq!((c.fees, c.sales), (90 * MILLI, 1));
    assert!(c.offers_by(bob()).is_empty());
}

#[test]
fn an_offer_whose_pet_fell_below_its_book_value_goes_back_on_the_board() {
    let mut c = setup();
    let id = offer(&mut c, bob(), "3", 3 * NEAR, Some(1000));
    accept(&mut c, "3", alice(), 4, id);
    cb(vec![pup(500)]);
    let _ = c.on_checked("3".into());
    assert!(c.get_offer(id).is_some(), "the offer stands, unchanged");
    assert_eq!(c.offers_for("3".into()).len(), 1);
    assert_eq!((c.escrow, c.fees), (3 * NEAR, 0));
}

#[test]
#[should_panic(expected = "That offer is for another pet")]
fn a_pet_offer_cannot_be_accepted_with_a_different_pet() {
    let mut c = setup();
    let id = offer(&mut c, bob(), "3", 3 * NEAR, None);
    accept(&mut c, "5", alice(), 4, id);
}

#[test]
fn a_stat_offer_accepts_only_a_pet_that_matches_on_chain() {
    let mut c = setup();
    call(bob(), 3 * NEAR + 10 * MILLI + OFFER_DEPOSIT);
    let crit = Criteria { species: Some("PUP".into()), min_level: Some(8), min_wins: Some(10), ..Default::default() };
    let id = c.make_stat_offer(crit, None, None);
    assert_eq!(c.fees, 10 * MILLI, "the posting fee");
    let o = c.get_offer(id).unwrap();
    assert_eq!(o.amount, U128(3 * NEAR));
    assert_eq!(o.target, Target::Match(Criteria { species: Some("pup".into()), min_level: Some(8), min_wins: Some(10), ..Default::default() }));
    assert_eq!(c.stat_offers(None, None).len(), 1);
    // a level-7 pup doesn't match: the offer goes back
    accept(&mut c, "4", alice(), 2, id);
    cb(vec![pet_json("4", "pup", 7, 12, 300, "none")]);
    let _ = c.on_checked("4".into());
    assert!(get_logs().iter().any(|m| m.contains("wants level 8+")));
    assert_eq!(c.stat_offers(None, None).len(), 1);
    // a level-8 pup with 12 wins does
    accept(&mut c, "3", alice(), 3, id);
    cb(vec![pup(300)]);
    let _ = c.on_checked("3".into());
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    assert!(c.stat_offers(None, None).is_empty());
    assert_eq!(c.sales, 1);
}

#[test]
fn criteria_check_each_stat() {
    let p: PetFacts = near_sdk::serde_json::from_value(near_sdk::serde_json::json!({ "id": "1", "species": "pup", "rare_trait": "none", "balance": "1", "level": 8, "duel_wins": 12, "age_days": 20 })).unwrap();
    assert!(mismatch(&Criteria { species: Some("CAT".into()), ..Default::default() }, &p).unwrap().contains("wants a CAT"));
    assert!(mismatch(&Criteria { min_wins: Some(13), ..Default::default() }, &p).is_some());
    assert!(mismatch(&Criteria { min_age_days: Some(21), ..Default::default() }, &p).is_some());
    assert!(mismatch(&Criteria { rare_trait: Some(true), ..Default::default() }, &p).is_some());
    assert!(mismatch(&Criteria { rare_trait: Some(false), ..Default::default() }, &p).is_none());
    let mut rare = p.clone();
    rare.rare_trait = "halo".into();
    assert!(mismatch(&Criteria { rare_trait: Some(false), ..Default::default() }, &rare).unwrap().contains("no rare trait"));
    assert!(mismatch(&Criteria { rare_trait: Some(true), species: Some("pup".into()), min_level: Some(8), min_wins: Some(12), min_age_days: Some(20) }, &rare).is_none());
}

#[test]
#[should_panic(expected = "Name at least one stat")]
fn a_stat_offer_that_every_pet_meets_is_refused() {
    let mut c = setup();
    call(bob(), NEAR);
    let _ = c.make_stat_offer(Criteria { min_level: Some(1), min_wins: Some(0), ..Default::default() }, None, None);
}

#[test]
#[should_panic(expected = "Species must be")]
fn a_stat_offer_for_an_unknown_species_is_refused() {
    let mut c = setup();
    call(bob(), NEAR);
    let _ = c.make_stat_offer(Criteria { species: Some("dragon".into()), ..Default::default() }, None, None);
}

#[test]
fn a_buyer_can_withdraw_and_anyone_can_return_an_expired_offer_with_its_deposit() {
    let mut c = setup();
    call(bob(), NEAR + OFFER_DEPOSIT);
    let a = c.make_offer("3".into(), None, Some(1));
    call(bob(), NEAR + OFFER_DEPOSIT);
    let b = c.make_offer("5".into(), None, Some(1));
    call(bob(), 0);
    let _ = c.withdraw_offer(a);
    // the refund carries the deposit back
    assert_eq!(c.escrow, NEAR + NEAR + OFFER_DEPOSIT);
    cb(vec![ok()]);
    c.on_paid(bob(), U128(NEAR + OFFER_DEPOSIT));
    assert!(c.get_offer(a).is_none());
    at(alice(), 0, 1_000 + DAY);
    let _ = c.expire_offer(b);
    cb(vec![ok()]);
    c.on_paid(bob(), U128(NEAR + OFFER_DEPOSIT));
    assert_eq!(c.escrow, 0);
    assert!(c.offers_by(bob()).is_empty());
}

#[test]
#[should_panic(expected = "Not expired yet")]
fn an_offer_cannot_be_expired_early() {
    let mut c = setup();
    let a = offer(&mut c, bob(), "3", NEAR, None);
    at(alice(), 0, 1_000 + DAY);
    let _ = c.expire_offer(a);
}

#[test]
#[should_panic(expected = "Only the buyer")]
fn only_the_buyer_withdraws() {
    let mut c = setup();
    let a = offer(&mut c, bob(), "3", NEAR, None);
    call(alice(), 0);
    let _ = c.withdraw_offer(a);
}

#[test]
#[should_panic(expected = "below the market's minimum")]
fn tiny_offers_are_refused() {
    let mut c = setup();
    let _ = offer(&mut c, bob(), "3", 50 * MILLI, None);
}

#[test]
#[should_panic(expected = "Attach the offer plus the 0.01 NEAR deposit")]
fn an_offer_without_its_deposit_is_refused() {
    let mut c = setup();
    call(bob(), OFFER_DEPOSIT);
    let _ = c.make_offer("3".into(), None, None);
}

#[test]
#[should_panic(expected = "too many open offers")]
fn one_account_cannot_flood_the_board() {
    let mut c = setup();
    for i in 0..21 {
        let _ = offer(&mut c, bob(), &i.to_string(), 100 * MILLI, None);
    }
}

#[test]
fn a_failed_transfer_refunds_a_buyer_or_restores_an_offer() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    cb(vec![pup(100)]);
    let _ = c.on_checked("3".into());
    cb(vec![failed()]);
    let _ = c.on_settled("3".into());
    cb(vec![ok()]);
    c.on_paid(bob(), U128(2 * NEAR));
    assert_eq!((c.escrow, c.fees), (0, 0));
    let id = offer(&mut c, bob(), "5", NEAR, None);
    accept(&mut c, "5", alice(), 2, id);
    cb(vec![pet_json("5", "cat", 2, 0, 100, "none")]);
    let _ = c.on_checked("5".into());
    cb(vec![failed()]);
    let _ = c.on_settled("5".into());
    assert!(c.get_offer(id).is_some());
    assert_eq!(c.offers_for("5".into()).len(), 1);
}

#[test]
fn a_payment_that_fails_is_kept_as_owed_and_can_be_collected() {
    let mut c = setup();
    let a = offer(&mut c, bob(), "3", NEAR, None);
    call(bob(), 0);
    let _ = c.withdraw_offer(a);
    cb(vec![failed()]);
    c.on_paid(bob(), U128(NEAR + OFFER_DEPOSIT));
    assert_eq!(c.owed_to(bob()), U128(NEAR + OFFER_DEPOSIT));
    assert_eq!(c.escrow, NEAR + OFFER_DEPOSIT, "still held for bob");
    call(bob(), 0);
    let _ = c.withdraw_owed();
    cb(vec![ok()]);
    c.on_paid(bob(), U128(NEAR + OFFER_DEPOSIT));
    assert_eq!((c.owed_to(bob()), c.escrow), (U128(0), 0));
}

#[test]
fn a_feed_that_fails_pays_the_bowl_share_to_the_seller() {
    let mut c = setup();
    c.escrow = 20 * MILLI;
    cb(vec![failed()]);
    let _ = c.on_fed(alice(), U128(20 * MILLI));
    assert_eq!(c.escrow, 20 * MILLI, "now in flight to the seller");
}

#[test]
fn a_stuck_sale_is_settled_when_the_buyer_has_the_pet_and_undone_when_not() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    cb(vec![pup(1000)]);
    let _ = c.on_checked("3".into());
    // on_settled never ran (out of gas). After two hours anyone asks who owns the pet
    at(alice(), 0, 1_000 + 2 * HOUR);
    let _ = c.recover("3".into());
    cb_at(1_000 + 2 * HOUR, vec![PromiseResult::Successful(br#"{"token_id":"3","owner_id":"bob.near"}"#.to_vec())]);
    let _ = c.on_recover_checked("3".into());
    assert!(c.pending_sale("3".into()).is_none());
    assert_eq!((c.sales, c.fees), (1, 50 * MILLI));
    // a second one where the pet never left the seller: the buyer is refunded
    list(&mut c, "4", alice(), NEAR, 9);
    call(bob(), NEAR);
    let _ = c.buy("4".into(), 9, U128(0));
    at(alice(), 0, 1_000 + 3 * HOUR);
    let _ = c.recover("4".into());
    cb_at(1_000 + 3 * HOUR, vec![PromiseResult::Successful(br#"{"token_id":"4","owner_id":"alice.near"}"#.to_vec())]);
    let _ = c.on_recover_checked("4".into());
    assert!(c.pending_sale("4".into()).is_none());
    assert_eq!(c.sales, 1);
    assert!(c.get_listing("4".into()).is_some(), "the listing stands again");
}

#[test]
#[should_panic(expected = "Give it two hours")]
fn a_sale_cannot_be_recovered_early() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    at(alice(), 0, 1_000 + HOUR);
    let _ = c.recover("3".into());
}

#[test]
fn a_recover_that_cannot_read_the_owner_leaves_the_sale_for_later() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    cb_at(1_000 + 2 * HOUR, vec![failed()]);
    let _ = c.on_recover_checked("3".into());
    assert!(c.pending_sale("3".into()).is_some());
}

#[test]
fn fees_are_fixed_when_a_sale_starts() {
    let mut c = setup();
    list(&mut c, "3", alice(), 2 * NEAR, 7);
    call(bob(), 2 * NEAR);
    let _ = c.buy("3".into(), 7, U128(0));
    call(owner(), 1);
    c.set_config(Config { premium_fee_bps: 1000, min_fee_bps: 300, bowl_bps: 500, ..Config::default() });
    cb(vec![pup(1000)]);
    let _ = c.on_checked("3".into());
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    assert_eq!(c.fees, 50 * MILLI, "the 5% the sale started under, not the new 10%");
}

#[test]
#[should_panic(expected = "dip into money held for others")]
fn fees_never_come_out_of_escrow() {
    let mut c = setup();
    c.fees = 5 * NEAR;
    c.escrow = 97 * NEAR;
    call(owner(), 1);
    let _ = c.withdraw_fees(U128(5 * NEAR));
}

#[test]
#[should_panic(expected = "Requires attached deposit of exactly 1 yoctoNEAR")]
fn admin_calls_need_one_yocto() {
    let mut c = setup();
    call(owner(), 0);
    c.set_config(Config::default());
}

#[test]
#[should_panic(expected = "Fees above the hard caps")]
fn the_owner_cannot_set_fees_above_the_caps() {
    let mut c = setup();
    call(owner(), 1);
    c.set_config(Config { premium_fee_bps: 2000, ..Config::default() });
}

#[test]
#[should_panic(expected = "max_offers_per_buyer must be 1 to 100")]
fn the_owner_cannot_close_the_board_by_config() {
    let mut c = setup();
    call(owner(), 1);
    c.set_config(Config { max_offers_per_buyer: 0, ..Config::default() });
}

#[test]
fn a_failed_fee_withdrawal_keeps_the_fees() {
    let mut c = setup();
    c.fees = NEAR;
    cb(vec![failed()]);
    c.on_fees_sent(U128(NEAR));
    assert_eq!(c.fees, 2 * NEAR);
}

#[test]
fn an_accepted_offer_supersedes_a_listing_of_the_same_pet() {
    let mut c = setup();
    list(&mut c, "3", alice(), 5 * NEAR, 7);
    let id = offer(&mut c, bob(), "3", 2 * NEAR, None);
    accept(&mut c, "3", alice(), 8, id);
    assert!(c.get_listing("3".into()).is_none(), "its approval id is replaced by the acceptance's");
    cb(vec![pup(100)]);
    let _ = c.on_checked("3".into());
    cb(vec![ok()]);
    let _ = c.on_settled("3".into());
    assert!(c.get_listing("3".into()).is_none());
}

#[test]
fn quote_matches_the_settlement_split() {
    let c = setup();
    let (f, b, s) = c.quote(U128(3 * NEAR), U128(NEAR));
    assert_eq!((f.0, b.0, s.0), (100 * MILLI, 30 * MILLI, 3 * NEAR - 130 * MILLI));
}
