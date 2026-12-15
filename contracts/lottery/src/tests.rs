use super::*;
use near_sdk::test_utils::{get_logs, VMContextBuilder};
use near_sdk::{testing_env, PromiseResult, RuntimeFeesConfig};

/// Monday 2 Nov 2026 00:00 UTC, in ns.
const MON: u64 = 1_793_577_600 * NS;

fn acct(s: &str) -> AccountId {
    s.parse().unwrap()
}
fn ctx(who: &str, ts: u64, deposit: u128) -> VMContextBuilder {
    let mut b = VMContextBuilder::new();
    b.current_account_id(acct("lottery.kibble.near")).predecessor_account_id(acct(who)).signer_account_id(acct(who)).block_timestamp(ts).block_height(ts).attached_deposit(NearToken::from_yoctonear(deposit)).account_balance(NearToken::from_near(1_000_000));
    b
}
fn setup() -> Contract {
    // init is private: the account deploys and inits itself in one transaction
    testing_env!(ctx("lottery.kibble.near", MON, 0).build());
    Contract::new(acct("kibble.near"), acct("pets.kibble.near"), acct("treasury.kibble.near"), None)
}
fn page(ids: impl IntoIterator<Item = u64>) -> Vec<u8> {
    near_sdk::serde_json::to_vec(&ids.into_iter().map(|i| near_sdk::serde_json::json!({"id": i.to_string(), "name": format!("Pet {}", i), "level": 1})).collect::<Vec<_>>()).unwrap()
}
fn callback(ts: u64, r: PromiseResult) {
    testing_env!(ctx("lottery.kibble.near", ts, 0).build(), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), vec![r]);
}
/// One `open_week` call at `ts` and its page of pets `ids` coming back.
fn read(c: &mut Contract, ts: u64, ids: Vec<u64>) {
    testing_env!(ctx("carol.near", ts, 0).build());
    let w = week_of(ts);
    let from = c.weeks.get(&w).map(|x| x.cursor).unwrap_or(0);
    let _ = c.open_week();
    callback(ts, PromiseResult::Successful(page(ids.clone())));
    c.on_pets_page(w, from, U64(ts), Ok(near_sdk::serde_json::from_slice(&page(ids)).unwrap()));
}
/// Open the week at `ts` with pets 1..=n, a page of PAGE at a time.
fn open(c: &mut Contract, ts: u64, n: u64) -> WeekId {
    let mut from = 0;
    loop {
        let ids: Vec<u64> = (from + 1..=n.min(from + PAGE)).collect();
        read(c, ts, ids);
        from += PAGE;
        if c.week(U64(week_of(ts))).is_some_and(|v| !v.opening) {
            break;
        }
    }
    week_of(ts)
}
fn buy(c: &mut Contract, who: &str, ts: u64, pet: &str, count: u32) {
    let price = c.week(U64(week_of(ts))).unwrap().price.0;
    testing_env!(ctx(who, ts, price * count as u128).build());
    c.buy(pet.into(), count);
}
fn refused(f: impl FnOnce(), why: &str) {
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    let msg = match r {
        Ok(_) => panic!("expected a refusal containing {:?}", why),
        Err(e) => e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default(),
    };
    assert!(msg.contains(why), "refused with {:?}, expected {:?}", msg, why);
}
/// Draw week `w` at `ts` with this block seed.
fn draw_at(c: &mut Contract, w: WeekId, ts: u64, seed: u8) -> Drawn {
    // the draw time: an hour after the close unless a test asks later
    let ts = ts.max(sales_close(w) + 3_600 * NS);
    testing_env!(ctx("carol.near", ts, 0).random_seed([0; 32]).build());
    let _ = c.draw(U64(w));
    // the pick happens in the callback, a later receipt, with that receipt's seed
    testing_env!(ctx("lottery.kibble.near", ts + 1, 0).random_seed([seed; 32]).build());
    c.finish_draw(w)
}
/// A seed whose draw among `n` pets lands on index `want`.
fn seed_for(n: usize, want: usize) -> u8 {
    (0..=255u8).find(|x| pick(&[*x; 32], n) == want).expect("a seed for that pet")
}

#[test]
fn a_week_runs_monday_to_saturday_six_pm_utc() {
    let w = week_of(MON);
    assert_eq!(week_start(w), MON);
    assert_eq!(sales_close(w), MON + 5 * DAY + 18 * 3_600 * NS);
    assert_eq!(week_of(MON - 1), w - 1, "Sunday night is the week before");
    assert_eq!(week_of(MON + WEEK - 1), w);
    assert_eq!(week_of(MON + WEEK), w + 1);
    // the vector lib/lottery-math.test.ts holds
    assert_eq!((pick(&[7u8; 32], 5), pick(&[7u8; 32], 12), pick(&[0xab; 32], 12)), (0, 10, 0));
}

#[test]
fn the_week_reads_every_pet_a_page_per_call_before_any_sale() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = week_of(ts);
    // too little gas is refused before anything is written
    testing_env!(ctx("carol.near", ts, 0).prepaid_gas(Gas::from_tgas(100)).build());
    refused(|| { let _ = c.open_week(); }, "at least 150 Tgas");
    // 45 pets: three calls of 20, 20 and 5; tickets wait until the last page is in
    read(&mut c, ts, (1..=20).collect());
    assert!(c.week(U64(w)).unwrap().opening);
    testing_env!(ctx("alice.near", ts, ONE_NEAR).build());
    refused(|| c.buy("1".into(), 1), "still reading the pets");
    // a pet the pets contract moved between pages (20 again) enters once
    read(&mut c, ts, (20..=39).collect());
    read(&mut c, ts, (40..=45).collect());
    let v = c.week(U64(w)).unwrap();
    assert_eq!((v.entrants.len(), v.opening, v.price.0), (45, false, ONE_NEAR));
    assert!(get_logs().iter().any(|l| l.contains("\"week_opened\"") && l.contains("\"pets\":45")));
    testing_env!(ctx("carol.near", ts, 0).build());
    refused(|| { let _ = c.open_week(); }, "already open");
    // a read in flight blocks another until it times out; a stale result is then ignored
    let mut c = setup();
    testing_env!(ctx("carol.near", ts, 0).build());
    let _ = c.open_week();
    testing_env!(ctx("mallory.near", ts + 60 * NS, 0).build());
    refused(|| { let _ = c.open_week(); }, "being read right now");
    let later = ts + 11 * 60 * NS;
    testing_env!(ctx("carol.near", later, 0).build());
    let _ = c.open_week();
    callback(later, PromiseResult::Successful(page(1..=3)));
    c.on_pets_page(w, 0, U64(ts), Ok(near_sdk::serde_json::from_slice(&page(1..=3)).unwrap()));
    assert!(c.week(U64(w)).unwrap().opening, "the old read's answer is ignored");
    c.on_pets_page(w, 0, U64(later), Ok(near_sdk::serde_json::from_slice(&page(1..=3)).unwrap()));
    assert!(!c.week(U64(w)).unwrap().opening);
    // a pets contract that doesn't answer frees the week to be read again at once
    let mut c = setup();
    testing_env!(ctx("carol.near", ts, 0).build());
    let _ = c.open_week();
    callback(ts, PromiseResult::Failed);
    c.on_pets_page(w, 0, U64(ts), Err(PromiseError::Failed));
    assert!(c.week(U64(w)).unwrap().opening);
    read(&mut c, ts + 1, (1..=3).collect());
    // after Saturday 18:00 the week can't open
    let mut c = setup();
    testing_env!(ctx("carol.near", sales_close(w), 0).build());
    refused(|| { let _ = c.open_week(); }, "sales have closed");
}

// `new` is #[private]: on chain only the account itself can init it (deploy and init in one
// transaction). The unit-test harness calls the function directly, so that guard is checked on deploy.

#[test]
fn a_draw_needs_enough_gas_for_any_outcome() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 3);
    buy(&mut c, "a.near", ts, "1", 1);
    testing_env!(ctx("mallory.near", sales_close(w), 0).prepaid_gas(Gas::from_tgas(40)).build());
    refused(|| { let _ = c.draw(U64(w)); }, "at least 100 Tgas");
    assert_eq!(c.config().next_draw.0, w, "nothing drawn");
}

#[test]
fn every_buy_and_payment_stays_covered() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 2);
    // a balance that wouldn't cover storage and what is owed after this buy: refused
    testing_env!(ctx("a.near", ts, ONE_NEAR).storage_usage(10_000).account_balance(NearToken::from_yoctonear(0)).build());
    refused(|| c.buy("1".into(), 1), "storage top-up");
    // a balance 0.05 NEAR short of storage still sells: the ticket's own 0.1 NEAR fee covers it
    let mut c = setup();
    let w = open(&mut c, ts, 2);
    let byte = env::storage_byte_cost().as_yoctonear();
    testing_env!(ctx("a.near", ts, ONE_NEAR).storage_usage(10_000).account_balance(NearToken::from_yoctonear(byte * 10_600 - ONE_NEAR / 20)).build());
    c.buy("1".into(), 1);
    assert_eq!(c.week(U64(w)).unwrap().tickets.0, 1);
    // (a refused call is rolled back on chain; the test harness doesn't, so start afresh)
    let mut c = setup();
    let w = open(&mut c, ts, 2);
    // buyers page through an indexed list
    for k in 0..5 {
        buy(&mut c, &format!("b{}.near", k), ts, "1", 1);
    }
    assert_eq!(c.buyers(U64(w), "1".into(), 2, 2).iter().map(|x| x.0.to_string()).collect::<Vec<_>>(), vec!["b2.near", "b3.near"]);
    assert_eq!(c.buyers(U64(w), "1".into(), 4, 10).len(), 1);
}

#[test]
fn tickets_cost_exactly_the_weeks_price_and_only_entered_pets_sell() {
    let mut c = setup();
    let ts = MON + DAY;
    testing_env!(ctx("alice.near", ts, ONE_NEAR).build());
    refused(|| c.buy("1".into(), 1), "isn't open yet");
    let w = open(&mut c, ts, 5);
    testing_env!(ctx("alice.near", ts, ONE_NEAR).build());
    refused(|| c.buy("9".into(), 1), "isn't in this week's lottery");
    testing_env!(ctx("alice.near", ts, ONE_NEAR).build());
    refused(|| c.buy("1".into(), 2), "Attach exactly");
    testing_env!(ctx("alice.near", ts, 0).build());
    refused(|| c.buy("1".into(), 0), "1 to 1000");
    buy(&mut c, "alice.near", ts, "1", 3);
    buy(&mut c, "alice.near", ts, "1", 2);
    buy(&mut c, "bob.near", ts, "2", 1);
    let v = c.week(U64(w)).unwrap();
    assert_eq!((v.sales.0, v.tickets.0), (6 * ONE_NEAR, 6));
    assert_eq!(v.entrants[0], ("1".to_string(), U64(5)));
    assert_eq!(v.pot.0, 6 * ONE_NEAR * 9 / 10);
    assert_eq!(c.tickets_of(U64(w), acct("alice.near")), vec![("1".to_string(), U64(5))]);
    assert_eq!(c.buyers(U64(w), "1".into(), 0, 10), vec![(acct("alice.near"), U64(5))]);
    // Saturday 18:00: sales close
    testing_env!(ctx("alice.near", sales_close(w), ONE_NEAR).build());
    refused(|| c.buy("1".into(), 1), "sales have closed");
}

#[test]
fn the_drawn_pets_tickets_share_ninety_percent_and_kibble_takes_ten() {
    // Isaac's example: 1000 NEAR in the week, Biscuit (pet 2) drawn, three people on Biscuit
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 4);
    buy(&mut c, "a.near", ts, "2", 1);
    buy(&mut c, "b.near", ts, "2", 1);
    buy(&mut c, "c.near", ts, "2", 2);
    buy(&mut c, "d.near", ts, "1", 996);
    testing_env!(ctx("carol.near", sales_close(w) - 1, 0).build());
    refused(|| { let _ = c.draw(U64(w)); }, "still open");
    let d = draw_at(&mut c, w, sales_close(w), seed_for(4, 1));
    assert_eq!(d.pet, "2");
    assert_eq!(d.index, 1);
    assert_eq!((d.fee.0, d.prize.0, d.winning_tickets.0), (100 * ONE_NEAR, 900 * ONE_NEAR, 4));
    // per ticket: c.near holds two of the four
    assert_eq!((d.share.0, d.carry_out.0), (225 * ONE_NEAR, 0));
    assert_eq!(c.payout(U64(w), acct("c.near")).unwrap().amount.0, 450 * ONE_NEAR);
    assert_eq!(c.payout(U64(w), acct("d.near")).unwrap().amount.0, 0);
    assert_eq!(c.config().fees_owed.0, 100 * ONE_NEAR);
    refused(|| { let _ = draw_at(&mut c, w, sales_close(w) + 1, 9); }, "has been drawn");
    let after = sales_close(w) + 3_601 * NS;
    // paid once; a losing ticket is not paid
    testing_env!(ctx("carol.near", after + 10, 0).build());
    let _ = c.pay(U64(w), acct("a.near"));
    refused(|| { let _ = c.pay(U64(w), acct("a.near")); }, "Already paid");
    refused(|| { let _ = c.pay(U64(w), acct("d.near")); }, "No winning tickets");
    assert!(c.payout(U64(w), acct("a.near")).unwrap().paid);
    // a transfer that fails can be paid again
    testing_env!(ctx("c.near", after + 10, 0).build());
    let _ = c.claim(U64(w));
    callback(after + 11, PromiseResult::Failed);
    assert!(!c.on_paid(w, acct("c.near"), U128(450 * ONE_NEAR), Err(PromiseError::Failed)));
    assert!(!c.payout(U64(w), acct("c.near")).unwrap().paid);
    testing_env!(ctx("carol.near", after + 12, 0).build());
    let _ = c.pay(U64(w), acct("c.near"));
    // fees go only to the treasury, and anyone can send them
    testing_env!(ctx("anyone.near", after + 13, 0).build());
    let _ = c.withdraw_fees();
    assert_eq!(c.config().fees_owed.0, 0);
    refused(|| { let _ = c.withdraw_fees(); }, "No fees owed");
    // what players are owed stays: b.near's 225 NEAR is unpaid
    assert_eq!(c.config().held.0, 225 * ONE_NEAR);
    callback(after + 14, PromiseResult::Failed);
    assert!(!c.on_fees_sent(U128(100 * ONE_NEAR), Err(PromiseError::Failed)));
    assert_eq!(c.config().fees_owed.0, 100 * ONE_NEAR);
}

#[test]
fn nobody_on_the_drawn_pet_rolls_the_prize_into_next_week() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 3);
    buy(&mut c, "a.near", ts, "1", 10);
    let d = draw_at(&mut c, w, sales_close(w), seed_for(3, 2));
    assert_eq!((d.pet.as_str(), d.winning_tickets.0, d.share.0), ("3", 0, 0));
    assert_eq!((d.fee.0, d.carry_out.0), (ONE_NEAR, 9 * ONE_NEAR));
    assert_eq!(c.config().carry.0, 9 * ONE_NEAR);
    // the next week's pot shows the rollover, and its draw pays it with no second fee on it
    let ts2 = ts + WEEK;
    let w2 = open(&mut c, ts2, 3);
    buy(&mut c, "b.near", ts2, "1", 10);
    assert_eq!(c.week(U64(w2)).unwrap().pot.0, 9 * ONE_NEAR + 9 * ONE_NEAR);
    let d2 = draw_at(&mut c, w2, sales_close(w2), seed_for(3, 0));
    assert_eq!((d2.carry_in.0, d2.fee.0, d2.prize.0, d2.share.0), (9 * ONE_NEAR, ONE_NEAR, 18 * ONE_NEAR, 18 * ONE_NEAR / 10));
    assert_eq!(c.config().carry.0, 0);
    // owed: the ten winning tickets' shares, unpaid
    assert_eq!(c.config().held.0, 18 * ONE_NEAR);
}

#[test]
fn fees_never_eat_into_what_players_are_owed() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 2);
    buy(&mut c, "a.near", ts, "1", 10);
    let _ = draw_at(&mut c, w, sales_close(w), seed_for(2, 0));
    // a balance that covers storage, the 9 NEAR owed and the reserve, no more: no fee can go
    let storage = env::storage_byte_cost().as_yoctonear() * 10_000;
    testing_env!(ctx("anyone.near", sales_close(w) + 1, 0).storage_usage(10_000).account_balance(NearToken::from_yoctonear(storage + 9 * ONE_NEAR + RESERVE)).build());
    refused(|| { let _ = c.withdraw_fees(); }, "none free");
    // half a NEAR beyond the reserve: half a NEAR of the fee goes, the rest stays owed
    testing_env!(ctx("anyone.near", sales_close(w) + 2, 0).storage_usage(10_000).account_balance(NearToken::from_yoctonear(storage + 9 * ONE_NEAR + RESERVE + ONE_NEAR / 2)).build());
    let _ = c.withdraw_fees();
    assert_eq!(c.config().fees_owed.0, ONE_NEAR / 2);
}

#[test]
fn rounding_dust_rolls_over_and_weeks_are_drawn_in_order() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 2);
    buy(&mut c, "a.near", ts, "1", 1);
    buy(&mut c, "b.near", ts, "1", 1);
    buy(&mut c, "c.near", ts, "1", 1);
    // a later week that sold can't be drawn before this one
    let ts2 = ts + WEEK;
    let w2 = open(&mut c, ts2, 2);
    buy(&mut c, "a.near", ts2, "2", 1);
    refused(|| { let _ = draw_at(&mut c, w2, sales_close(w2), 1); }, &format!("Draw week {} first", w));
    let d = draw_at(&mut c, w, sales_close(w2), seed_for(2, 0));
    // 2.7 NEAR over three tickets divides exactly; dust, when there is any, is kept for next week
    assert_eq!(d.share.0 * 3 + d.carry_out.0, d.prize.0);
    // a week that sold nothing is passed over on the way
    let mut c = setup();
    let w = week_of(MON);
    let ts3 = MON + 2 * WEEK + DAY;
    let w3 = open(&mut c, ts3, 2);
    buy(&mut c, "a.near", ts3, "2", 1);
    let d = draw_at(&mut c, w3, sales_close(w3), seed_for(2, 1));
    assert_eq!(d.pet, "2");
    assert_eq!(c.config().next_draw.0, w3 + 1);
    refused(|| { let _ = draw_at(&mut c, w, sales_close(w3), 1); }, "has been drawn");
    refused(|| { let _ = draw_at(&mut c, w3 + 1, sales_close(w3 + 1), 1); }, "Nothing was sold");
}

#[test]
fn the_admin_sets_next_weeks_price_and_nothing_else_moves_money() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 2);
    testing_env!(ctx("alice.near", ts, 1).build());
    refused(|| c.set_price(U128(2 * ONE_NEAR)), "Only the admin");
    testing_env!(ctx("kibble.near", ts, 0).build());
    refused(|| c.set_price(U128(2 * ONE_NEAR)), "exactly 1 yoctoNEAR");
    testing_env!(ctx("kibble.near", ts, 1).build());
    refused(|| c.set_price(U128(ONE_NEAR / 20)), "0.1 to 100 NEAR");
    testing_env!(ctx("kibble.near", ts, 1).build());
    c.set_price(U128(2 * ONE_NEAR));
    // this week keeps its price; the next week opens at the new one
    assert_eq!(c.week(U64(w)).unwrap().price.0, ONE_NEAR);
    buy(&mut c, "a.near", ts, "1", 1);
    let w2 = open(&mut c, ts + WEEK, 2);
    assert_eq!(c.week(U64(w2)).unwrap().price.0, 2 * ONE_NEAR);
    testing_env!(ctx("kibble.near", ts, 1).build());
    c.set_treasury(acct("new.kibble.near"));
    assert_eq!(c.config().treasury, acct("new.kibble.near"));
}

#[test]
fn every_pet_is_equally_likely() {
    // the draw over many seeds spreads evenly over 12 pets
    let mut counts = [0u32; 12];
    for i in 0..12_000u32 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&i.to_be_bytes());
        counts[pick(&seed, 12)] += 1;
    }
    for (k, n) in counts.iter().enumerate() {
        assert!((850..=1150).contains(n), "pet {} drawn {} times of 12000", k, n);
    }
}

#[test]
fn the_draw_waits_for_the_weeks_draw_time() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 3);
    assert_eq!(c.week(U64(w)).unwrap().draw_at.0, sales_close(w) + 3_600 * NS, "an hour after the close by default");
    buy(&mut c, "a.near", ts, "1", 1);
    testing_env!(ctx("carol.near", sales_close(w) + 3_599 * NS, 0).build());
    refused(|| { let _ = c.draw(U64(w)); }, "draw time fixed for that week");
    testing_env!(ctx("carol.near", sales_close(w) + 3_600 * NS, 0).build());
    let _ = c.draw(U64(w));
    // the admin sets another delay: weeks opened after take it, this one kept its own
    testing_env!(ctx("alice.near", ts, 1).build());
    refused(|| c.set_draw_delay(30), "Only the admin");
    testing_env!(ctx("kibble.near", ts, 1).build());
    refused(|| c.set_draw_delay(1_441), "0 to 1440 minutes");
    testing_env!(ctx("kibble.near", ts, 1).build());
    c.set_draw_delay(30);
    assert_eq!(c.config().next_draw_delay_min, 30);
    let w2 = open(&mut c, ts + WEEK, 3);
    assert_eq!(c.week(U64(w2)).unwrap().draw_at.0, sales_close(w2) + 30 * 60 * NS);
    assert_eq!(c.week(U64(w)).unwrap().draw_at.0, sales_close(w) + 3_600 * NS);
}

#[test]
fn nobody_can_see_the_pick_in_the_transaction_that_asks_for_it() {
    // the 4 Nov forensic scan: `draw` + `claim` batched in one transaction used to revert losing picks
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 3);
    buy(&mut c, "m.near", ts, "1", 1);
    let at = sales_close(w) + 3_600 * NS;
    testing_env!(ctx("m.near", at, 0).random_seed([seed_for(3, 0); 32]).build());
    let _ = c.draw(U64(w));
    // in the same receipt nothing is drawn yet, so a claim has nothing to look at
    refused(|| { let _ = c.claim(U64(w)); }, "hasn't been drawn");
    // a second ask while the first is in flight is refused
    testing_env!(ctx("m.near", at + 1, 0).build());
    refused(|| { let _ = c.draw(U64(w)); }, "being drawn right now");
    // (only the contract itself can call finish_draw: #[private], checked in the wasm entry point)
    testing_env!(ctx("lottery.kibble.near", at + 3, 0).random_seed([seed_for(3, 0); 32]).build());
    let d = c.finish_draw(w);
    assert_eq!(d.pet, "1");
    // and no payment in the draw's own block
    testing_env!(ctx("m.near", at + 3, 0).build());
    refused(|| { let _ = c.claim(U64(w)); }, "block after the draw");
    testing_env!(ctx("m.near", at + 4, 0).build());
    let _ = c.claim(U64(w));
}

#[test]
fn a_draw_that_never_finished_can_be_asked_again() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 3);
    buy(&mut c, "a.near", ts, "1", 1);
    let at = sales_close(w) + 3_600 * NS;
    testing_env!(ctx("carol.near", at, 0).build());
    let _ = c.draw(U64(w));
    testing_env!(ctx("carol.near", at + DRAW_RETRY_BLOCKS - 1, 0).build());
    refused(|| { let _ = c.draw(U64(w)); }, "being drawn right now");
    testing_env!(ctx("carol.near", at + DRAW_RETRY_BLOCKS, 0).build());
    let _ = c.draw(U64(w));
    testing_env!(ctx("lottery.kibble.near", at + DRAW_RETRY_BLOCKS + 1, 0).build());
    let _ = c.finish_draw(w);
    assert_eq!(c.config().next_draw.0, w + 1);
}

#[test]
fn a_share_in_flight_is_not_spare_for_fees() {
    let mut c = setup();
    let ts = MON + DAY;
    let w = open(&mut c, ts, 1);
    buy(&mut c, "a.near", ts, "1", 5);
    let d = draw_at(&mut c, w, sales_close(w), 1);
    assert_eq!(d.share.0, 9 * ONE_NEAR / 10);
    let after = sales_close(w) + 3_601 * NS;
    testing_env!(ctx("a.near", after, 0).build());
    let spare_before = c.config().spare.0;
    let _ = c.claim(U64(w));
    // held dropped by the share, but it counts as in flight until on_paid: spare is no higher
    assert!(c.config().spare.0 <= spare_before);
    callback(after + 1, PromiseResult::Successful(vec![]));
    assert!(c.on_paid(w, acct("a.near"), U128(45 * ONE_NEAR / 10), Ok(())));
    assert_eq!(c.config().held.0, 0);
}

fn refund(c: &mut Contract, who: &str, ts: u64, pet: &str, count: u32) -> Promise {
    testing_env!(ctx(who, ts, 0).build());
    c.refund(pet.into(), count)
}

#[test]
fn a_buyer_can_hand_back_tickets_for_the_full_price_until_twelve_hours_before_the_draw() {
    let mut c = setup();
    let w = open(&mut c, MON, 3);
    buy(&mut c, "alice.near", MON + DAY, "1", 3);
    buy(&mut c, "bob.near", MON + DAY, "2", 1);
    let held = c.config().held.0;
    let _ = refund(&mut c, "alice.near", MON + 2 * DAY, "1", 2);
    assert_eq!(c.config().held.0, held - 2 * ONE_NEAR);
    let v = c.week(U64(w)).unwrap();
    assert_eq!(v.tickets.0, 2);
    assert_eq!(v.sales.0, 2 * ONE_NEAR);
    assert_eq!(v.entrants[0].1 .0, 1);
    assert_eq!(c.tickets_of(U64(w), acct("alice.near")), vec![("1".to_string(), U64(1))]);
    assert!(get_logs().iter().any(|l| l.contains("tickets_refunded")));
    // the last one too: the record goes, the buyer's place shows 0
    let _ = refund(&mut c, "alice.near", MON + 2 * DAY, "1", 1);
    assert!(c.tickets_of(U64(w), acct("alice.near")).is_empty());
    assert_eq!(c.buyers(U64(w), "1".into(), 0, 10), vec![(acct("alice.near"), U64(0))]);
    // the deadline: 12 hours before the draw (an hour after Saturday's close)
    let until = c.week(U64(w)).unwrap().refund_until.0;
    assert_eq!(until, sales_close(w) + 3_600 * NS - REFUND_CUTOFF);
    refused(|| { let _ = refund(&mut c, "bob.near", until, "2", 1); }, "Refunds close 12 hours before the draw");
    let _ = refund(&mut c, "bob.near", until - 1, "2", 1);
}

#[test]
fn only_your_own_tickets_and_no_more_than_you_hold() {
    let mut c = setup();
    open(&mut c, MON, 3);
    buy(&mut c, "alice.near", MON + DAY, "1", 2);
    refused(|| { let _ = refund(&mut c, "bob.near", MON + DAY, "1", 1); }, "You don't hold that many");
    refused(|| { let _ = refund(&mut c, "alice.near", MON + DAY, "1", 3); }, "You don't hold that many");
    refused(|| { let _ = refund(&mut c, "alice.near", MON + DAY, "2", 1); }, "You don't hold that many");
    refused(|| { let _ = refund(&mut c, "alice.near", MON + DAY, "1", 0); }, "You don't hold that many");
}

#[test]
fn a_refunded_ticket_cannot_win_and_the_rollover_stays_in_the_pot() {
    let mut c = setup();
    let w = open(&mut c, MON, 3);
    buy(&mut c, "alice.near", MON + DAY, "1", 1);
    buy(&mut c, "bob.near", MON + DAY, "2", 1);
    let _ = refund(&mut c, "alice.near", MON + DAY, "1", 1);
    let d = draw_at(&mut c, w, 0, seed_for(3, 0));
    assert_eq!(d.pet, "1");
    assert_eq!(d.winning_tickets.0, 0);
    // the fee is on bob's ticket only: the refunded one paid none
    assert_eq!(d.fee.0, ONE_NEAR / 10);
    refused(|| { testing_env!(ctx("alice.near", sales_close(w) + 2 * 3_600 * NS, 0).block_height(u64::MAX).build()); let _ = c.claim(U64(w)); }, "No winning tickets");
    // a rollover from an earlier week can't be refunded by anyone: it's in no one's tickets
    let mut c = setup();
    let w = open(&mut c, MON, 3);
    buy(&mut c, "alice.near", MON + DAY, "1", 1);
    draw_at(&mut c, w, 0, seed_for(3, 1));
    assert_eq!(c.config().carry.0, ONE_NEAR * 9 / 10);
    let next = open(&mut c, MON + WEEK, 3);
    refused(|| { let _ = refund(&mut c, "alice.near", MON + WEEK + DAY, "1", 1); }, "You don't hold that many");
    assert_eq!(c.week(U64(next)).unwrap().pot.0, ONE_NEAR * 9 / 10);
}

#[test]
fn a_bounced_refund_gives_the_tickets_back() {
    let mut c = setup();
    let w = open(&mut c, MON, 3);
    buy(&mut c, "alice.near", MON + DAY, "1", 2);
    let held = c.config().held.0;
    let _ = refund(&mut c, "alice.near", MON + DAY, "1", 2);
    callback(MON + DAY, PromiseResult::Failed);
    assert!(!c.on_refunded(w, "1".into(), acct("alice.near"), 2, U128(2 * ONE_NEAR), Err(PromiseError::Failed)));
    assert_eq!(c.config().held.0, held);
    assert_eq!(c.week(U64(w)).unwrap().tickets.0, 2);
    assert_eq!(c.tickets_of(U64(w), acct("alice.near")), vec![("1".to_string(), U64(2))]);
    assert_eq!(c.in_flight(), 0);
}

/// A week with one ticket on pet 2, drawn on pet 1: 0.9 NEAR rolls over. Returns that week.
fn rollover(c: &mut Contract) -> WeekId {
    let w = open(c, MON, 3);
    buy(c, "alice.near", MON + DAY, "2", 1);
    draw_at(c, w, 0, seed_for(3, 0));
    assert_eq!(c.config().carry.0, ONE_NEAR * 9 / 10);
    w
}

#[test]
fn the_admin_can_sweep_a_rollover_nobody_has_bought_into_to_the_treasury() {
    let mut c = setup();
    rollover(&mut c);
    let ts = MON + WEEK + DAY;
    open(&mut c, ts, 3);
    testing_env!(ctx("alice.near", ts, 1).build());
    refused(|| { let _ = c.sweep_carry(); }, "Only the admin");
    testing_env!(ctx("kibble.near", ts, 0).build());
    refused(|| { let _ = c.sweep_carry(); }, "exactly 1 yoctoNEAR");
    let held = c.config().held.0;
    testing_env!(ctx("kibble.near", ts, 1).build());
    let _ = c.sweep_carry();
    assert_eq!(c.config().carry.0, 0);
    assert_eq!(c.config().held.0, held - ONE_NEAR * 9 / 10);
    assert_eq!(c.in_flight(), ONE_NEAR * 9 / 10);
    assert!(get_logs().iter().any(|l| l.contains("carry_swept")));
    callback(ts, PromiseResult::Successful(vec![]));
    assert!(c.on_carry_swept(U128(ONE_NEAR * 9 / 10), Ok(())));
    assert_eq!(c.in_flight(), 0);
    testing_env!(ctx("kibble.near", ts, 1).build());
    refused(|| { let _ = c.sweep_carry(); }, "no rollover");
}

#[test]
fn a_rollover_with_tickets_on_sale_for_it_cannot_be_swept() {
    let mut c = setup();
    rollover(&mut c);
    let ts = MON + WEEK + DAY;
    open(&mut c, ts, 3);
    buy(&mut c, "bob.near", ts, "3", 1);
    testing_env!(ctx("kibble.near", ts, 1).build());
    refused(|| { let _ = c.sweep_carry(); }, "Tickets are on sale");
    // bob refunds: nobody has bought into it any more, so it can go
    let _ = refund(&mut c, "bob.near", ts, "3", 1);
    testing_env!(ctx("kibble.near", ts, 1).build());
    let _ = c.sweep_carry();
    assert_eq!(c.config().carry.0, 0);
}

#[test]
fn a_bounced_sweep_puts_the_rollover_back() {
    let mut c = setup();
    rollover(&mut c);
    let ts = MON + WEEK + DAY;
    let held = c.config().held.0;
    testing_env!(ctx("kibble.near", ts, 1).build());
    let _ = c.sweep_carry();
    callback(ts, PromiseResult::Failed);
    assert!(!c.on_carry_swept(U128(ONE_NEAR * 9 / 10), Err(PromiseError::Failed)));
    assert_eq!(c.config().carry.0, ONE_NEAR * 9 / 10);
    assert_eq!(c.config().held.0, held);
    assert_eq!(c.in_flight(), 0);
}
