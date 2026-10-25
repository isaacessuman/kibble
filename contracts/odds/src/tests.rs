use super::*;
use near_sdk::test_utils::{accounts, VMContextBuilder};
use near_sdk::testing_env;

const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const HOUR: u64 = 3_600_000_000_000;
const T0: u64 = 1_000 * HOUR;

fn admin() -> AccountId { accounts(0) }
fn brain() -> AccountId { accounts(1) }
fn arena() -> AccountId { accounts(2) }
fn alice() -> AccountId { accounts(3) }
fn bob() -> AccountId { accounts(4) }
fn wrap() -> AccountId { accounts(5) }
fn pets() -> AccountId { "pets.near".parse().unwrap() }
fn owner_a() -> AccountId { "owner-a.near".parse().unwrap() }

fn ctx(who: AccountId, deposit: u128, ts: u64) {
    let mut b = VMContextBuilder::new();
    b.current_account_id("odds.near".parse().unwrap())
        .predecessor_account_id(who.clone())
        .signer_account_id(who)
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .account_balance(NearToken::from_yoctonear(10_000 * NEAR))
        .block_timestamp(ts);
    testing_env!(b.build());
}

fn setup() -> Contract {
    ctx(admin(), 0, T0);
    let mut c = Contract::new(Config { admin: admin(), brain: brain(), arena: arena(), pets: pets(), wrap_token: wrap() });
    ctx(admin(), 20 * NEAR, T0);
    c.fund();
    c
}

fn duel_market(c: &mut Contract, b: u128) -> u64 {
    ctx(brain(), 0, T0);
    c.create_duel_market(U64(31), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(b), vec![owner_a()]).0
}

fn buy(c: &mut Contract, who: AccountId, id: u64, outcome: u8, near: u128, ts: u64) -> PositionView {
    ctx(who, near, ts);
    c.buy(U64(id), outcome, U128(0))
}

fn panics<F: FnOnce(&mut Contract)>(c: &mut Contract, f: F) -> bool {
    let mut taken = std::mem::replace(c, setup());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut taken)));
    *c = taken;
    r.is_err()
}

// ------------------------------------------------------------------------ the maths

#[test]
fn exp_and_ln_match_floating_point() {
    for x in [-50.0f64, -12.3, -3.0, -1.0, -0.5, -0.001, 0.0] {
        let got = lmsr::exp_fp((x * 1e18) as i128) as f64 / 1e18;
        assert!((got - x.exp()).abs() <= 1e-15 + x.exp() * 1e-12, "exp({}) = {} vs {}", x, got, x.exp());
    }
    for y in [1.0f64, 1.5, 2.0, 3.7, 10.0, 16.0, 1e6, 1e15] {
        let got = lmsr::ln_fp((y * 1e18) as i128) as f64 / 1e18;
        assert!((got - y.ln()).abs() < 1e-12, "ln({}) = {} vs {}", y, got, y.ln());
    }
}

fn lmsr_f64(q: &[f64], b: f64) -> f64 {
    let m = q.iter().cloned().fold(f64::MIN, f64::max);
    m + b * q.iter().map(|x| ((x - m) / b).exp()).sum::<f64>().ln()
}

#[test]
fn cost_and_prices_match_floating_point() {
    let b = 250_000i128; // 0.25 NEAR in micro
    let q = vec![1_300_000i128, 400_000, 0, 2_000_000];
    let qf: Vec<f64> = q.iter().map(|x| *x as f64).collect();
    let c = lmsr::cost(&q, b) as f64;
    assert!((c - lmsr_f64(&qf, b as f64)).abs() <= 2.0, "{} vs {}", c, lmsr_f64(&qf, b as f64));
    let p = lmsr::prices(&q, b);
    let sum: i128 = p.iter().sum();
    assert!((sum - FP).abs() < 1_000, "prices add to 1");
}

#[test]
fn a_buy_never_costs_more_than_the_spend_and_selling_back_never_pays_more() {
    let b = 250_000i128;
    let mut q = vec![0i128, 0];
    for spend in [10_000i128, 300_000, 5_000_000, 90_000_000] {
        let before = lmsr::cost(&q, b);
        let sh = lmsr::shares_for(&q, b, 1, spend);
        let mut after = q.clone();
        after[1] += sh;
        let paid = lmsr::cost(&after, b) - before;
        assert!(paid <= spend && spend - paid < 50, "spend {} paid {}", spend, paid);
        let back = lmsr::proceeds_for(&after, b, 1, sh);
        assert!(back <= spend, "round trip pays {} for {}", back, spend);
        q = after;
    }
}

#[test]
fn splitting_a_buy_never_gets_more_shares() {
    let b = 250_000i128;
    let q = vec![500_000i128, 0];
    let whole = lmsr::shares_for(&q, b, 1, 2_000_000);
    let first = lmsr::shares_for(&q, b, 1, 1_000_000);
    let mut q2 = q.clone();
    q2[1] += first;
    let second = lmsr::shares_for(&q2, b, 1, 1_000_000);
    assert!(first + second <= whole + 2, "split {} vs whole {}", first + second, whole);
}

#[test]
fn the_house_never_loses_more_than_b_ln_n() {
    // random trades on 2, 5 and 8 outcomes; whatever wins, cash + b ln n covers it
    let mut seed: u64 = 42;
    let mut rnd = || { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); seed >> 33 };
    for n in [2usize, 5, 8] {
        let b = 250_000i128;
        let mut q = vec![0i128; n];
        let mut cash = 0i128;
        for _ in 0..300 {
            let i = (rnd() as usize) % n;
            if rnd() % 3 == 0 && q[i] > 0 {
                let sh = (q[i] / 2).max(1);
                let p = lmsr::proceeds_for(&q, b, i, sh);
                q[i] -= sh;
                cash -= p;
            } else {
                let spend = 1_000 + (rnd() % 3_000_000) as i128;
                let sh = lmsr::shares_for(&q, b, i, spend);
                let mut a = q.clone();
                a[i] += sh;
                cash += lmsr::cost(&a, b) - lmsr::cost(&q, b);
                q = a;
            }
        }
        let cover = cash + lmsr::max_loss(b, n);
        for w in 0..n {
            assert!(q[w] <= cover, "n={} winner {} owed {} > cash {} + reserve", n, w, q[w], cash);
        }
    }
}

// ------------------------------------------------------------------- the contract

#[test]
fn a_market_reserves_its_worst_case_from_the_pool() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.prices, vec![500_000, 500_000]);
    let reserve = m.max_house_loss.0;
    assert!(reserve > NEAR / 4 * 69 / 100 && reserve < NEAR / 4 * 70 / 100, "b ln 2");
    assert_eq!(c.book().pool.0 + c.book().reserved.0, 20 * NEAR);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0); c.create_duel_market(U64(32), "1".into(), "2".into(), U64(T0 + HOUR), U128(NEAR), vec![]); }), "only the brain");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_duel_market(U64(31), "3".into(), "1".into(), U64(T0 + HOUR), U128(NEAR), vec![]); }), "one open market per duel");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_tournament_market("W44".into(), (1..=8).map(|i| i.to_string()).collect(), U64(T0 + HOUR), U128(100 * NEAR), None); }), "the pool can't fund it");
}

#[test]
fn buying_moves_the_price_and_takes_fees_and_storage() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let p = buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    let m = c.get_market(U64(id)).unwrap();
    assert!(m.prices[1] > 900_000, "a 1 NEAR buy in a 0.25 b market moves a lot: {}", m.prices[1]);
    assert!(p.shares[1].0 > NEAR, "shares bought below 1 NEAR each pay more than they cost");
    assert_eq!(p.paid_in.0, NEAR);
    assert_eq!(m.volume.0, NEAR);
    // second buy: no storage charge again
    let p2 = buy(&mut c, alice(), id, 1, NEAR / 10, T0 + 2);
    assert!(p2.shares[1].0 > p.shares[1].0);
    assert_eq!(c.positions_of(alice()).len(), 1);
}

#[test]
fn selling_pays_back_less_fees_and_never_more_than_paid() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let p = buy(&mut c, alice(), id, 0, NEAR / 2, T0 + 1);
    let q = c.quote_sell(U64(id), 0, p.shares[0]);
    assert!(q.near.0 < NEAR / 2 && q.near.0 > NEAR / 2 * 90 / 100, "about the stake back, less fees: {}", q.near.0);
    ctx(alice(), 0, T0 + 2);
    let _ = c.sell(U64(id), 0, p.shares[0], U128(0));
    let after = c.position(U64(id), alice()).unwrap();
    assert_eq!(after.shares[0].0, 0);
    assert!(after.taken_out.0 < after.paid_in.0);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 3); let _ = c.sell(U64(id), 0, U128(NEAR), U128(0)); }), "no shares to sell");
}

#[test]
fn barred_accounts_and_closed_markets_refuse_trades() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    assert!(panics(&mut c, |c| { buy(c, owner_a(), id, 0, NEAR, T0 + 1); }), "an owner of a pet in the duel");
    assert!(panics(&mut c, |c| { buy(c, brain(), id, 0, NEAR, T0 + 1); }), "the result writer");
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 0, NEAR / 1000, T0 + 1); }), "below 0.01 NEAR");
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 0, NEAR, T0 + 3 * HOUR); }), "after the bell");
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 2, NEAR, T0 + 1); }), "no such outcome");
}

#[test]
fn intents_bets_that_cannot_be_placed_bounce_back() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    ctx(wrap(), 0, T0 + 3 * HOUR);
    let msg = serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": bob() }).to_string();
    match c.ft_on_transfer(alice(), U128(NEAR), msg.clone()) { PromiseOrValue::Value(v) => assert_eq!(v.0, NEAR, "late: refunded"), _ => panic!("took a late bet") }
    ctx(wrap(), 0, T0 + 1);
    match c.ft_on_transfer(alice(), U128(NEAR), "not json".into()) { PromiseOrValue::Value(v) => assert_eq!(v.0, NEAR), _ => panic!("took a bad msg") }
    let barred = serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": owner_a() }).to_string();
    match c.ft_on_transfer(alice(), U128(NEAR), barred) { PromiseOrValue::Value(v) => assert_eq!(v.0, NEAR), _ => panic!("took a barred bet") }
    // a good one: the shares belong to the beneficiary
    ctx(wrap(), 0, T0 + 1);
    match c.ft_on_transfer(alice(), U128(NEAR), msg) { PromiseOrValue::Promise(_) => {}, _ => panic!("refused a good bet") }
    assert!(c.position(U64(id), bob()).unwrap().shares[0].0 > 0);
    assert!(c.position(U64(id), alice()).is_none());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 1); c.ft_on_transfer(alice(), U128(NEAR), "{}".into()); }), "only wNEAR");
}

fn settled(winner: &str, hash: &str) -> Value {
    serde_json::json!({ "id": 31, "pet_a": "3", "pet_b": "1", "status": "settled", "winner": winner, "riddle_hash": hash })
}
const H: &str = "9f2c000000000000000000000000000000000000000000000000000000000a71e";

fn sealed(c: &mut Contract, id: u64) {
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.seal(U64(id), H[..64].to_string());
}

#[test]
fn a_settled_duel_pays_the_winners_one_near_a_share() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let a = buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    let _b = buy(&mut c, bob(), id, 0, NEAR, T0 + 2);
    sealed(&mut c, id);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("B", &H[..64])))), "resolved");
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner), (Status::Resolved, Some(1)));
    let pos = c.position(U64(id), alice()).unwrap();
    assert_eq!(pos.claimable.0, a.shares[1].0);
    ctx(alice(), 0, T0 + 4 * HOUR);
    let _ = c.claim(U64(id));
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 5 * HOUR); let _ = c.claim(U64(id)); }), "claim once");
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 5 * HOUR); let _ = c.claim(U64(id)); }), "the loser has nothing to claim");
    // fees moved on the p(1-p) curve: about 2% at even odds, half to the pet, half to the treasury
    let first = buy_fee(NEAR - POSITION_STORAGE, 500_000);
    assert_eq!(c.pet_fees_of("1".into()).0, first - first / 2);
    assert!(c.pet_fees_of("3".into()).0 > 0);
    assert!(c.book().treasury.0 >= first / 2);
    // the house: everything not owed to winners went back to the pool
    let b = c.book();
    assert_eq!(b.reserved.0, 0);
}

#[test]
fn draws_cancellations_wrong_riddles_and_late_duels_are_void_and_refund() {
    let mut c = setup();
    for (case, duel, ts) in [
        ("draw", Some(Some(settled("Draw", &H[..64])))),
        ("cancelled", Some(Some(serde_json::json!({ "pet_a": "3", "pet_b": "1", "status": "cancelled" })))),
        ("other riddle", Some(Some(settled("A", &"1".repeat(64))))),
        ("other pets", Some(Some(serde_json::json!({ "pet_a": "9", "pet_b": "1", "status": "settled", "winner": "A", "riddle_hash": &H[..64] })))),
        ("late", Some(Some(serde_json::json!({ "pet_a": "3", "pet_b": "1", "status": "accepted" })))),
    ].into_iter().map(|(a, b)| (a, b, if a == "late" { T0 + 30 * HOUR } else { T0 + 3 * HOUR })) {
        // one contract, a fresh market per case (the mocked chain keeps storage between setups)
        let id = duel_market(&mut c, NEAR / 4);
        buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
        buy(&mut c, bob(), id, 0, NEAR / 2, T0 + 2);
        sealed(&mut c, id);
        ctx(accounts(0), 0, ts);
        let out = c.settle_from_duel(U64(id), duel);
        assert!(out.starts_with("void"), "{}: {}", case, out);
        assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void, "{}", case);
        assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, NEAR - POSITION_STORAGE, "{}: refund in full, fees too, less storage", case);
        assert_eq!(c.position(U64(id), bob()).unwrap().claimable.0, NEAR / 2 - POSITION_STORAGE, "{}", case);
    }
}

#[test]
fn an_unsealed_duel_is_void_and_a_pending_one_waits() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(serde_json::json!({ "pet_a": "3", "pet_b": "1", "status": "accepted" })))), "not settled yet");
    assert_eq!(c.settle_from_duel(U64(id), None), "the arena did not answer");
    assert!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))).starts_with("void"), "no seal at the bell");
}

#[test]
fn only_the_brain_seals_and_only_after_the_bell() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + HOUR); c.seal(U64(id), H[..64].to_string()); }), "before the bell");
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 3 * HOUR); c.seal(U64(id), H[..64].to_string()); }), "not the brain");
    sealed(&mut c, id);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 3 * HOUR); c.seal(U64(id), H[..64].to_string()); }), "once");
}

#[test]
fn the_tournament_market_resolves_from_the_brain_and_voids_when_stale() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let field: Vec<String> = (1..=8).map(|i| i.to_string()).collect();
    let id = c.create_tournament_market("W44".into(), field, U64(T0 + 24 * HOUR), U128(NEAR / 2), None).0;
    assert_eq!(c.get_market(U64(id)).unwrap().prices, vec![125_000; 8], "8 equal prices");
    let a = buy(&mut c, alice(), id, 4, 2 * NEAR, T0 + 1);
    buy(&mut c, bob(), id, 2, NEAR, T0 + 2);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + HOUR); c.resolve_tournament(U64(id), "5".into()); }), "before it starts");
    ctx(brain(), 0, T0 + 25 * HOUR);
    c.resolve_tournament(U64(id), "5".into());
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, 0, "proposed, not final yet");
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 26 * HOUR); c.finalize(U64(id)); }), "not inside the window");
    ctx(bob(), 0, T0 + 27 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, a.shares[4].0);
    // a second market nobody resolves is void a week after it starts
    ctx(brain(), 0, T0);
    let id2 = c.create_tournament_market("W45".into(), vec!["1".into(), "2".into()], U64(T0 + HOUR), U128(NEAR / 2), None).0;
    buy(&mut c, alice(), id2, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 2 * HOUR); c.void_stale(U64(id2)); }), "not stale yet");
    ctx(bob(), 0, T0 + 200 * HOUR);
    c.void_stale(U64(id2));
    assert_eq!(c.position(U64(id2), alice()).unwrap().claimable.0, NEAR - POSITION_STORAGE);
}

#[test]
fn a_champion_outside_the_field_voids_the_market() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_tournament_market("W44".into(), vec!["1".into(), "2".into(), "3".into()], U64(T0 + HOUR), U128(NEAR / 2), None).0;
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), "99".into());
    ctx(bob(), 0, T0 + 4 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
}

#[test]
fn pet_fees_are_paid_into_the_bowl_by_anyone() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    sealed(&mut c, id);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64]))));
    let f = buy_fee(NEAR - POSITION_STORAGE, 500_000);
    assert_eq!(c.pet_fees_of("1".into()).0, f - f / 2);
    ctx(bob(), 0, T0 + 4 * HOUR);
    let _ = c.pay_pet("1".into());
    assert_eq!(c.pet_fees_of("1".into()).0, 0);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 4 * HOUR); let _ = c.pay_pet("1".into()); }), "nothing left");
}

#[test]
fn quotes_match_what_trades_do() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    ctx(alice(), 0, T0 + 1);
    let q = c.quote_buy(U64(id), 0, U128(NEAR / 2));
    let p = buy(&mut c, alice(), id, 0, NEAR / 2, T0 + 1);
    assert_eq!(q.shares.0, p.shares[0].0);
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(q.price_after, m.prices[0]);
    assert_eq!(c.trades(U64(id)).len(), 1);
}


// ------------------------------------------------------------- riddle and season markets

#[test]
fn a_riddle_market_is_yes_no_sealed_then_settled_and_its_fees_go_to_the_pet() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("2026-10-24".into(), "3".into(), U64(T0 + 12 * HOUR), U128(NEAR), vec![owner_a()]).0;
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.outcomes, vec!["yes".to_string(), "no".to_string()]);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_riddle_market("2026-10-24".into(), "3".into(), U64(T0 + 12 * HOUR), U128(NEAR), vec![]); }), "one market per pet per day");
    assert!(panics(&mut c, |c| { buy(c, owner_a(), id, 0, NEAR, T0 + 1); }), "the pet's owner is barred");
    let a = buy(&mut c, alice(), id, 0, 2 * NEAR, T0 + 1);
    buy(&mut c, bob(), id, 1, NEAR, T0 + 2);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + HOUR); c.seal(U64(id), "a".repeat(64)); }), "no seal before the close");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 13 * HOUR); c.resolve_riddle(U64(id), true); }), "seal first");
    ctx(brain(), 0, T0 + 12 * HOUR);
    c.seal(U64(id), "a".repeat(64));
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 13 * HOUR); c.resolve_riddle(U64(id), true); }), "brain only");
    ctx(brain(), 0, T0 + 13 * HOUR);
    c.resolve_riddle(U64(id), true);
    ctx(bob(), 0, T0 + 15 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, a.shares[0].0, "Yes pays 1 NEAR a share");
    assert_eq!(c.position(U64(id), bob()).unwrap().claimable.0, 0);
    // every pet-fee share of every trade went to pet 3, none to an outcome called "yes"
    assert!(c.pet_fees_of("3".into()).0 > NEAR / 100);
    assert_eq!(c.pet_fees_of("yes".into()).0, 0);
}

#[test]
fn a_riddle_nobody_settles_is_void_a_day_after_the_close() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("2026-10-24".into(), "5".into(), U64(T0 + HOUR), U128(NEAR), vec![]).0;
    buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 10 * HOUR); c.void_stale(U64(id)); }), "not stale yet");
    ctx(bob(), 0, T0 + 26 * HOUR);
    c.void_stale(U64(id));
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, NEAR - POSITION_STORAGE);
}

#[test]
fn a_season_market_trades_for_weeks_and_resolves_to_the_top_pet() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let field: Vec<String> = (1..=12).map(|i| i.to_string()).collect();
    let id = c.create_season_market("S1".into(), field.clone(), U64(T0 + 28 * 24 * HOUR), U128(NEAR), None).0;
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_season_market("S1".into(), vec!["1".into(), "2".into()], U64(T0 + HOUR), U128(NEAR), None); }), "one market per season");
    let a = buy(&mut c, alice(), id, 2, NEAR, T0 + 1);
    // two weeks later alice still trades
    ctx(alice(), 0, T0 + 14 * 24 * HOUR);
    let half = a.shares[2].0 / 2 / MICRO * MICRO; // shares trade in whole micro-units
    c.sell(U64(id), 2, U128(half), U128(0));
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 27 * 24 * HOUR); c.resolve_tournament(U64(id), "3".into()); }), "not before the season ends");
    ctx(brain(), 0, T0 + 28 * 24 * HOUR);
    c.resolve_tournament(U64(id), "3".into());
    ctx(alice(), 0, T0 + 28 * 24 * HOUR + 2 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, a.shares[2].0 - half);
}

#[test]
fn the_markets_view_pages_newest_first_and_unsettled_keeps_closed_markets() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    for d in 0..5u64 {
        c.create_riddle_market(format!("day-{}", d), "3".into(), U64(T0 + (d + 1) * HOUR), U128(NEAR / 10), vec![]);
    }
    ctx(alice(), 0, T0 + 150 * 60_000_000_000); // 2.5 hours in: markets 1 and 2 have closed
    let page: Vec<u64> = c.markets(Some(1), Some(2), None).iter().map(|m| m.id.0).collect();
    assert_eq!(page, vec![4, 3]);
    let open: Vec<u64> = c.markets(None, None, Some(true)).iter().map(|m| m.id.0).collect();
    assert_eq!(open, vec![5, 4, 3]);
    let unsettled: Vec<u64> = c.unsettled(None).iter().map(|m| m.id.0).collect();
    assert_eq!(unsettled, vec![5, 4, 3, 2, 1], "closed but unresolved markets stay listed");
}

// ------------------------------------------------------------- propose, flag, finalise; fees; notes

fn proposed_riddle(c: &mut Contract) -> u64 {
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("day".into(), "4".into(), U64(T0 + HOUR), U128(NEAR), vec![]).0;
    buy(c, alice(), id, 0, NEAR, T0 + 1);
    ctx(brain(), 0, T0 + HOUR);
    c.seal(U64(id), "b".repeat(64));
    c.resolve_riddle(U64(id), false); // proposes No
    id
}

#[test]
fn a_flagged_proposal_waits_for_the_admin_and_a_right_flag_gets_its_bond_back() {
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    let v = c.get_market(U64(id)).unwrap();
    assert_eq!(v.proposal.as_ref().unwrap().outcome, Some(1));
    assert_eq!(v.final_at.unwrap().0, T0 + HOUR + 2 * HOUR);
    assert!(panics(&mut c, |c| { ctx(bob(), NEAR / 100, T0 + 2 * HOUR); c.flag(U64(id), "wrong".into()); }), "needs the bond");
    assert!(panics(&mut c, |c| { ctx(brain(), NEAR, T0 + 2 * HOUR); c.flag(U64(id), "x".into()); }), "the brain can't flag");
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    c.flag(U64(id), "Biscuit's answer was an accepted alternative".into());
    assert!(c.get_market(U64(id)).unwrap().final_at.is_none());
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 10 * HOUR); c.finalize(U64(id)); }), "flagged: no finalise");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 3 * HOUR); c.settle_flagged(U64(id), Some(0)); }), "admin only");
    ctx(admin(), 0, T0 + 3 * HOUR);
    c.settle_flagged(U64(id), Some(0)); // the flag was right: Yes
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner), (Status::Resolved, Some(0)));
    assert!(c.position(U64(id), alice()).unwrap().claimable.0 > 0);
}

#[test]
fn a_wrong_flag_loses_its_bond_and_a_flag_nobody_settles_lets_the_proposal_stand() {
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    c.flag(U64(id), "no".into());
    ctx(admin(), 0, T0 + 3 * HOUR);
    c.settle_flagged(U64(id), Some(1)); // the proposal stands: the bond goes to the treasury
    let kept = c.book().treasury.0;
    // the same market where the flag was right: the bond goes back, so the treasury has exactly it less
    let mut r = setup();
    let id = proposed_riddle(&mut r);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    r.flag(U64(id), "yes".into());
    ctx(admin(), 0, T0 + 3 * HOUR);
    r.settle_flagged(U64(id), Some(0));
    assert_eq!(kept, r.book().treasury.0 + NEAR / 10);
    // a second market: flagged, never settled. A flag only holds the payout up: after three days the
    // proposal stands and the bond goes to the treasury, so a losing trader can't flag their way to a refund
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    c.flag(U64(id), "no".into());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 30 * HOUR); c.void_stale(U64(id)); }), "the admin has three days");
    let before = c.book().treasury.0;
    ctx(alice(), 0, T0 + 80 * HOUR);
    c.void_stale(U64(id));
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.status, Status::Resolved);
    assert_eq!(m.winner, Some(1), "the proposal (No) stands");
    assert!(c.book().treasury.0 >= before + NEAR / 10, "the bond is kept (the market's fees join it)");
    // an unflagged proposal is finalised, never voided
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 30 * HOUR); c.void_stale(U64(id)); }), "finalise it instead");
    assert!(panics(&mut c, |c| { ctx(bob(), NEAR / 10, T0 + 4 * HOUR); c.flag(U64(id), "late".into()); }), "the window has closed");
}

#[test]
fn fees_follow_p_times_one_minus_p() {
    // 2% at even odds, less on a favourite, more (as a share of the stake) on a long shot
    let even = buy_fee(NEAR, 500_000);
    assert!(even > NEAR * 196 / 10_000 && even < NEAR * 197 / 10_000);
    assert!(buy_fee(NEAR, 900_000) < NEAR / 200);
    assert!(buy_fee(NEAR, 100_000) > NEAR * 3 / 100);
    // never more than 1% of what the shares can pay: fee per share = 0.04 p(1-p) <= 0.01
    for p in [10_000u32, 250_000, 500_000, 750_000, 990_000] {
        let stake = NEAR;
        let shares = stake * 1_000_000 / p as u128; // what a stake buys at price p, roughly
        assert!(buy_fee(stake, p) <= shares / 100 + 1, "p = {}", p);
    }
    // selling at an average of 0.6 pays 0.04 * 0.4 = 1.6% of the proceeds
    assert_eq!(sell_fee(6 * NEAR / 10, NEAR), 6 * NEAR / 10 * 160 / 10_000);
    assert_eq!(sell_fee(0, 0), 0);
}

#[test]
fn a_clarification_is_add_only_and_pauses_trading_for_ten_minutes() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("day".into(), "4".into(), U64(T0 + 10 * HOUR), U128(NEAR), vec![]).0;
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0); c.clarify(U64(id), "x".into()); }), "brain or admin only");
    ctx(brain(), 0, T0 + HOUR);
    c.clarify(U64(id), "An accepted alternative answer counts as cracking it.".into());
    assert_eq!(c.notes(U64(id)).len(), 1);
    assert_eq!(c.get_market(U64(id)).unwrap().paused_until.unwrap().0, T0 + HOUR + 10 * 60_000_000_000);
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 0, NEAR, T0 + HOUR + 60_000_000_000); }), "paused");
    buy(&mut c, alice(), id, 0, NEAR, T0 + HOUR + 11 * 60_000_000_000);
    assert!(c.get_market(U64(id)).unwrap().paused_until.is_none());
}

// ------------------------------------------------------------- your fills; buying exact shares

#[test]
fn every_trade_is_kept_in_your_fills_newest_first() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    let a = buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    ctx(alice(), 0, T0 + 2);
    let half = a.shares[0].0 / 2 / MICRO * MICRO;
    let _ = c.sell(U64(id), 0, U128(half), U128(0));
    let f = c.fills_of(alice(), None, None);
    assert_eq!(f.len(), 2);
    assert!(!f[0].buy && f[1].buy, "newest first");
    assert_eq!(f[1].near.0, NEAR, "a buy records what was paid");
    assert_eq!(f[1].shares.0, a.shares[0].0);
    assert!(f[0].fee.0 > 0 && f[1].fee.0 > 0);
    assert_eq!(f[0].shares.0, half);
    assert!(c.fills_of(bob(), None, None).is_empty());
    assert_eq!(c.fills_of(alice(), Some(1), Some(5)).len(), 1);
}

#[test]
fn buying_exact_shares_costs_the_quote_and_respects_max_cost() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    let want = 3 * NEAR / 2; // 1.5 shares
    let q = c.quote_buy_shares(U64(id), 1, U128(want), alice());
    assert_eq!(q.shares.0, want);
    assert!(q.near.0 > want / 2, "1.5 shares at about 0.5+ cost more than 0.75 NEAR");
    assert!(panics(&mut c, |c| { ctx(alice(), 2 * NEAR, T0 + 1); c.buy_shares(U64(id), 1, U128(want), U128(q.near.0 - 1)); }), "max_cost guards the price");
    assert!(panics(&mut c, |c| { ctx(alice(), q.near.0 - 1, T0 + 1); c.buy_shares(U64(id), 1, U128(want), U128(q.near.0)); }), "must attach enough");
    assert!(panics(&mut c, |c| { ctx(owner_a(), 2 * NEAR, T0 + 1); c.buy_shares(U64(id), 1, U128(want), U128(2 * NEAR)); }), "barred stays barred");
    ctx(alice(), 2 * NEAR, T0 + 1);
    let pos = c.buy_shares(U64(id), 1, U128(want), U128(q.near.0));
    assert_eq!(pos.shares[1].0, want, "exactly the shares asked for");
    assert_eq!(pos.paid_in.0, q.near.0, "paid the quote; the rest of the 2 NEAR goes back");
    let f = c.fills_of(alice(), None, None);
    assert_eq!((f[0].buy, f[0].near.0, f[0].shares.0), (true, q.near.0, want));
    // the same fee rule as a spend-NEAR buy: rate x (1 - p) on what the market maker takes
    assert_eq!(f[0].fee.0, fee_on_net(q.near.0 - q.fee.0 - POSITION_STORAGE, 500_000));
}

#[test]
fn a_wash_trade_into_a_void_cannot_drain_the_house() {
    let mut c = setup();
    let pool_before = c.book().pool.0;
    let id = duel_market(&mut c, NEAR);
    // alice buys cheap, bob (her other account) pushes the price up, alice sells into it
    let a = buy(&mut c, alice(), id, 0, NEAR / 2, T0 + 1);
    buy(&mut c, bob(), id, 0, 5 * NEAR, T0 + 2);
    ctx(alice(), 0, T0 + 3);
    let _ = c.sell(U64(id), 0, a.shares[0], U128(0));
    let alice_out = c.position(U64(id), alice()).unwrap().taken_out.0;
    assert!(alice_out > NEAR / 2, "alice took a profit");
    // the duel never happens: void
    ctx(accounts(0), 0, T0 + 30 * HOUR);
    assert!(c.settle_from_duel(U64(id), Some(Some(serde_json::json!({ "pet_a": "3", "pet_b": "1", "status": "cancelled" })))).starts_with("void"));
    let bob_back = c.position(U64(id), bob()).unwrap().claimable.0;
    assert!(alice_out + bob_back <= NEAR / 2 + 5 * NEAR, "together they get back no more than they put in");
    assert!(c.book().pool.0 + NEAR / 100_000 >= pool_before, "the house's stake came back whole, less a rounding allowance");
    ctx(bob(), 0, T0 + 31 * HOUR);
    let _ = c.claim(U64(id));
    assert_eq!(c.position(U64(id), bob()).unwrap().claimable.0, 0);
}

#[test]
fn the_brain_and_admin_stay_barred_whatever_list_is_passed() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let many: Vec<AccountId> = (0..10).map(|i| format!("x{}.near", i).parse().unwrap()).collect();
    let id = c.create_duel_market(U64(77), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(NEAR / 4), many).0;
    let barred = c.get_market(U64(id)).unwrap().barred;
    assert!(barred.contains(&brain()) && barred.contains(&admin()));
    assert!(panics(&mut c, |c| { buy(c, admin(), id, 0, NEAR, T0 + 1); }));
}

#[test]
fn a_failed_pet_payment_stays_owed() {
    let mut c = setup();
    ctx(accounts(0), 0, T0);
    c.on_pet_paid("3".into(), U128(NEAR / 100), Err(PromiseError::Failed));
    assert_eq!(c.pet_fees_of("3".into()).0, NEAR / 100);
}

#[test]
fn a_second_open_market_on_the_same_duel_is_refused() {
    let mut c = setup();
    duel_market(&mut c, NEAR / 4);
    assert!(panics(&mut c, |c| { duel_market(c, NEAR / 4); }));
}

#[test]
fn a_duel_market_ends_only_from_the_arena() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 40 * HOUR); c.void_stale(U64(id)); }), "a duel settles from the arena");
    // the arena says the duel is gone (cancelled or expired): void
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert!(c.settle_from_duel(U64(id), Some(None)).starts_with("void"));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
}

#[test]
fn an_intents_bet_without_a_beneficiary_is_refunded() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let msg = format!("{{\"market_id\":\"{}\",\"outcome\":0}}", id);
    ctx(wrap(), 0, T0 + 1);
    match c.ft_on_transfer("intents.near".parse().unwrap(), U128(NEAR), msg) { PromiseOrValue::Value(v) => assert_eq!(v.0, NEAR), _ => panic!("took a bet nobody can claim") }
}

#[test]
fn a_dust_sell_is_refused_but_a_whole_position_can_always_go() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    let p = buy(&mut c, alice(), id, 0, NEAR / 10, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 2); let _ = c.sell(U64(id), 0, U128(1_000_000_000_000_000_000), U128(0)); }), "one micro-share");
    ctx(alice(), 0, T0 + 3);
    let _ = c.sell(U64(id), 0, p.shares[0], U128(0));
}

#[test]
fn a_market_can_never_be_settled_twice() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR / 4);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    sealed(&mut c, id);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))).starts_with("resolved"));
    let book = c.book();
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))), "already ended");
    assert_eq!(c.book().pool.0, book.pool.0, "the pool is not credited twice");
}

fn carol() -> AccountId { "carol.near".parse().unwrap() }

#[test]
fn a_full_season_round_trip_pays_the_winner_and_balances_the_books() {
    let mut c = setup();
    let pool0 = c.book().pool.0;
    ctx(brain(), 0, T0);
    let field: Vec<String> = (1..=12).map(|i| i.to_string()).collect();
    let id = c.create_season_market("S1".into(), field, U64(T0 + 28 * 24 * HOUR), U128(NEAR), None).0;
    let reserve = c.get_market(U64(id)).unwrap().max_house_loss.0;
    assert_eq!(c.book().reserved.0, reserve, "the worst case is set aside");
    // three traders: alice and carol back pet 3, bob backs pet 5, carol sells out before the end
    let a = buy(&mut c, alice(), id, 2, NEAR, T0 + 1);
    let b = buy(&mut c, bob(), id, 4, NEAR, T0 + 2);
    let k = buy(&mut c, carol(), id, 2, NEAR / 2, T0 + 3);
    ctx(carol(), 0, T0 + 4);
    c.sell(U64(id), 2, k.shares[2], U128(0));
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 2, NEAR, T0 + 28 * 24 * HOUR); }), "no trading after the close");
    ctx(brain(), 0, T0 + 28 * 24 * HOUR);
    c.resolve_tournament(U64(id), "3".into());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 28 * 24 * HOUR + 10); c.claim(U64(id)); }), "nothing to claim during the flag window");
    ctx(bob(), 0, T0 + 28 * 24 * HOUR + 2 * HOUR);
    c.finalize(U64(id));
    // the winner is owed one NEAR a share; the loser and the trader who sold out are owed nothing
    let owed = c.position(U64(id), alice()).unwrap().claimable.0;
    assert_eq!(owed, a.shares[2].0);
    assert_eq!(c.position(U64(id), bob()).unwrap().claimable.0, 0);
    assert_eq!(c.position(U64(id), carol()).unwrap().claimable.0, 0);
    ctx(alice(), 0, T0 + 29 * 24 * HOUR);
    let _ = c.claim(U64(id));
    assert!(c.position(U64(id), alice()).unwrap().claimed);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 29 * 24 * HOUR + 1); c.claim(U64(id)); }), "a claim is paid once");
    // the books: the reserve is released, and the house lost no more than its worst case
    let bk = c.book();
    assert_eq!(bk.reserved.0, 0, "the reserve came back");
    let paid_in = a.paid_in.0 + b.paid_in.0 + k.paid_in.0;
    let paid_out = owed + c.position(U64(id), carol()).unwrap().taken_out.0;
    assert!(paid_out <= paid_in + reserve, "out {} <= in {} + reserve {}", paid_out, paid_in, reserve);
    assert!(bk.pool.0 + reserve >= pool0, "the pool lost no more than b·ln n");
}

#[test]
fn void_refunds_never_pay_out_more_than_went_in() {
    let mut c = setup();
    let pool0 = c.book().pool.0;
    ctx(brain(), 0, T0);
    let id = c.create_tournament_market("W50".into(), (1..=8).map(|i| i.to_string()).collect(), U64(T0 + HOUR), U128(2 * NEAR), None).0;
    let a = buy(&mut c, alice(), id, 0, NEAR / 2, T0 + 1);
    let b = buy(&mut c, bob(), id, 0, 3 * NEAR, T0 + 2);
    let k = buy(&mut c, carol(), id, 3, NEAR, T0 + 3);
    // alice sells into bob's buying at a profit; then nobody settles and the market is void
    ctx(alice(), 0, T0 + 4);
    c.sell(U64(id), 0, a.shares[0], U128(0));
    ctx(bob(), 0, T0 + 200 * HOUR);
    c.void_stale(U64(id));
    let back: u128 = [bob(), carol()].iter().map(|w| c.position(U64(id), w.clone()).unwrap().claimable.0).sum();
    let alice_out = c.position(U64(id), alice()).unwrap().taken_out.0;
    assert!(alice_out + back <= a.paid_in.0 + b.paid_in.0 + k.paid_in.0, "refunds and profits together never exceed what was paid in");
    for w in [bob(), carol()] { ctx(w.clone(), 0, T0 + 201 * HOUR); let _ = c.claim(U64(id)); assert!(c.position(U64(id), w).unwrap().claimed); }
    assert_eq!(c.book().reserved.0, 0);
    assert!(c.book().pool.0 + NEAR / 100_000 >= pool0, "the house's stake came back whole, less a rounding allowance");
}
