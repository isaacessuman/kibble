use super::*;
use near_sdk::store::LookupMap;
use near_sdk::test_utils::{accounts, VMContextBuilder};
use near_sdk::testing_env;
use pool::BackerView;

const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const HOUR: u64 = 3_600_000_000_000;
const T0: u64 = 1_000 * HOUR;
/// kept from an account's first pool deposit for its storage (O14)
const LPS: u128 = pool::LP_STORAGE;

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
    // each contract starts on empty storage: the side maps (pool, commitments, …) live outside the struct
    near_sdk::mock::with_mocked_blockchain(|b| { b.take_storage(); });
    let mut c = Contract::new(Config { admin: admin(), brain: brain(), arena: arena(), pets: pets(), wrap_token: wrap() });
    // the usual traders have traded before, so the one-off account charge (O23) doesn't move every
    // test's sums; the charge has its own tests, on accounts new to the contract
    let mut fills: LookupMap<AccountId, Vec<Fill>> = LookupMap::new(Key::Fills);
    for who in [alice(), bob(), carol(), lp(), victim()] {
        fills.insert(who, vec![]);
    }
    fills.flush();
    ctx(admin(), 20 * NEAR, T0);
    c.fund();
    c
}

/// Open a duel market as the brain does: create_duel_market checks the caller and reads the arena;
/// the callback then opens it on the arena's record of the duel, here a duel accepted and not yet run.
fn open_duel(c: &mut Contract, duel_id: U64, pet_a: String, pet_b: String, close_at: U64, b: U128, barred: Vec<AccountId>) -> u64 {
    let _ = c.create_duel_market(duel_id, pet_a.clone(), pet_b.clone(), close_at, b, barred.clone());
    let record = serde_json::json!({ "id": duel_id.0, "pet_a": pet_a, "pet_b": pet_b, "status": "accepted" });
    c.open_duel_market(duel_id, pet_a, pet_b, close_at, b, barred, Some(Some(record))).0
}

fn duel_market(c: &mut Contract, b: u128) -> u64 {
    ctx(brain(), 0, T0);
    open_duel(c, U64(31), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(b), vec![owner_a()])
}

fn buy(c: &mut Contract, who: AccountId, id: u64, outcome: u8, near: u128, ts: u64) -> PositionView {
    ctx(who, near, ts);
    c.buy(U64(id), outcome, U128(0))
}

/// A placeholder that touches no storage, to hold a contract's place while a closure that may panic runs.
fn blank() -> Contract {
    Contract {
        config: Config { admin: admin(), brain: brain(), arena: arena(), pets: pets(), wrap_token: wrap() },
        markets: IterableMap::new(Key::Markets),
        next_id: 1,
        positions: LookupMap::new(Key::Positions),
        account_markets: LookupMap::new(Key::AccountMarkets),
        trades: LookupMap::new(Key::Trades),
        pet_fees: LookupMap::new(Key::PetFees),
        pet_fees_total: 0,
        pool: 0,
        reserved: 0,
        treasury: 0,
    }
}

fn panics<F: FnOnce(&mut Contract)>(c: &mut Contract, f: F) -> bool {
    let mut taken = std::mem::replace(c, blank());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut taken)));
    *c = taken;
    r.is_err()
}

// ------------------------------------------------------- signed referee verdicts (real enclave output)

/// Two real verdicts from z-ai/glm-5.3-flash on NEAR AI Cloud, signed in its enclave, about market
/// "odds.near:1" and riddle r001 (fixtures/*.json): one reply names the candle, one says a snowman.
#[derive(Deserialize, Clone)]
#[serde(crate = "near_sdk::serde")]
struct Signed { request_text: String, response_text: String, signature: String, signing_address: String }
fn yes() -> Signed { serde_json::from_str(include_str!("fixtures/verdict_yes.json")).unwrap() }
fn no() -> Signed { serde_json::from_str(include_str!("fixtures/verdict_no.json")).unwrap() }
const MODEL: &str = "z-ai/glm-5.3-flash";

/// The hash the admin registers: the riddle-market referee prompt the app sends, from content/riddles.json.
fn prompt_sha() -> String {
    let v: Value = serde_json::from_str(include_str!("../../../content/riddles.json")).unwrap();
    referee::hex(&env::sha256_array(v["market_referee_prompt"].as_str().unwrap().as_bytes()))
}
fn candle() -> RiddleReveal {
    RiddleReveal {
        id: "r001".into(),
        text: "Tall when young, short when old, it gives its life so you can see. What is it?".into(),
        answer: "a candle".into(),
        accepted: vec!["candle".into(), "a candle".into(), "candles".into()],
        salt: "5a17".into(),
    }
}
fn seal_of(r: &RiddleReveal) -> String { referee::hex(&env::sha256_array(referee::preimage(r).as_bytes())) }
fn register(c: &mut Contract, address: &str, prompt: &str) {
    let now = env::block_timestamp();
    ctx(admin(), 1, now);
    c.set_referee_key(address.into(), MODEL.into(), prompt.into());
    // tests swap keys freely: put the change in force at once (the day's time lock has its own test)
    if let Some((r, _)) = LookupMap::<u8, (Referee, u64)>::new(Key::RefereeNext).get(&0).cloned() {
        let mut book: LookupMap<u8, Referee> = LookupMap::new(Key::Referee);
        book.insert(0, r);
        book.flush();
        let mut next: LookupMap<u8, (Referee, u64)> = LookupMap::new(Key::RefereeNext);
        next.remove(&0);
        next.flush();
    }
}
/// Commit market `id` to `r` (the referee is registered on the way, as on mainnet before any market).
fn commit(c: &mut Contract, id: u64, r: &RiddleReveal) {
    register(c, &yes().signing_address, &prompt_sha());
    ctx(brain(), 0, T0);
    c.commit_riddle(U64(id), seal_of(r));
}
fn settle_signed(c: &mut Contract, id: u64, v: &Signed, cracked: bool) -> SignedVerdict {
    let now = env::block_timestamp();
    let who = env::predecessor_account_id();
    ctx(who, 0, now);
    c.resolve_riddle_signed(U64(id), candle(), v.request_text.clone(), v.response_text.clone(), v.signature.clone(), cracked)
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
    let (pool_before, house_fees) = (c.book().pool.0, c.markets.get(&id).unwrap().fee_treasury);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("B", &H[..64])))), "resolved");
    assert!(c.book().pool.0 >= pool_before + house_fees && house_fees > 0, "the house's half of the fees joined the pool");
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner), (Status::Resolved, Some(1)));
    let pos = c.position(U64(id), alice()).unwrap();
    assert_eq!(pos.claimable.0, a.shares[1].0);
    ctx(alice(), 0, T0 + 4 * HOUR);
    let _ = c.claim(U64(id));
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 5 * HOUR); let _ = c.claim(U64(id)); }), "claim once");
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 5 * HOUR); let _ = c.claim(U64(id)); }), "the loser has nothing to claim");
    // fees moved on the p(1-p) curve: about 2% at even odds, half to the pet, half to the pool's backers
    let first = buy_fee(NEAR - POSITION_STORAGE, 500_000);
    assert_eq!(c.pet_fees_of("1".into()).0, first - first / 2);
    assert!(c.pet_fees_of("3".into()).0 > 0);
    assert!(c.book().treasury.0 < first / 2, "the treasury keeps only the storage charges");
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
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))), "not sealed yet", "a seal on its way is waited for");
    ctx(accounts(0), 0, T0 + 2 * NS_DAY);
    assert!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))).starts_with("void"), "no seal a day after the bell");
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
    let q = c.quote_buy(U64(id), 0, U128(NEAR / 2), None);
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
    let id = c.create_riddle_market("2026-10-24".into(), "3".into(), U64(T0 + 12 * HOUR), U128(NEAR), vec![owner_a()], None).0;
    commit(&mut c, id, &candle());
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.outcomes, vec!["yes".to_string(), "no".to_string()]);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_riddle_market("2026-10-24".into(), "3".into(), U64(T0 + 12 * HOUR), U128(NEAR), vec![], None); }), "one market per pet per day");
    assert!(panics(&mut c, |c| { buy(c, owner_a(), id, 0, NEAR, T0 + 1); }), "the pet's owner is barred");
    let a = buy(&mut c, alice(), id, 0, 2 * NEAR, T0 + 1);
    buy(&mut c, bob(), id, 1, NEAR, T0 + 2);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + HOUR); c.seal(U64(id), "a".repeat(64)); }), "no seal before the close");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 11 * HOUR); settle_signed(c, id, &yes(), true); }), "not before the close");
    ctx(brain(), 0, T0 + 12 * HOUR);
    c.seal(U64(id), "a".repeat(64));
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 13 * HOUR); c.resolve_riddle(U64(id), true); }), "the brain's word alone no longer settles a riddle");
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 13 * HOUR); settle_signed(c, id, &yes(), true); }), "brain only");
    ctx(brain(), 0, T0 + 13 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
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
    let id = c.create_riddle_market("2026-10-24".into(), "5".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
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
    // the market's stake (2.48 NEAR) is over a tenth of the 20 NEAR pool: its window is a day (O9)
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 28 * 24 * HOUR + 2 * HOUR); c.finalize(U64(id)); }), "a big market waits a day");
    ctx(alice(), 0, T0 + 29 * 24 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.position(U64(id), alice()).unwrap().claimable.0, a.shares[2].0 - half);
}

#[test]
fn the_markets_view_pages_newest_first_and_unsettled_keeps_closed_markets() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    for d in 0..5u64 {
        c.create_riddle_market(format!("day-{}", d), "3".into(), U64(T0 + (d + 1) * HOUR), U128(NEAR / 10), vec![], None);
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
    let id = c.create_riddle_market("day".into(), "4".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    commit(c, id, &candle());
    buy(c, alice(), id, 0, NEAR, T0 + 1);
    ctx(brain(), 0, T0 + HOUR);
    c.seal(U64(id), "b".repeat(64));
    settle_signed(c, id, &no(), false); // proposes No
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
    ctx(admin(), 1, T0 + 3 * HOUR);
    c.settle_flagged(U64(id), Some(0)); // the flag was right: Yes
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner), (Status::Resolved, Some(0)));
    assert!(c.position(U64(id), alice()).unwrap().claimable.0 > 0);
}

#[test]
fn a_wrong_flag_loses_its_bond_and_a_flag_nobody_settles_voids_the_market() {
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    c.flag(U64(id), "no".into());
    ctx(admin(), 1, T0 + 3 * HOUR);
    c.settle_flagged(U64(id), Some(1)); // the proposal stands: the bond goes to the treasury
    let kept = c.book().treasury.0;
    // the same market where the flag was right: the bond goes back, so the treasury has exactly it less
    let mut r = setup();
    let id = proposed_riddle(&mut r);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    r.flag(U64(id), "yes".into());
    ctx(admin(), 1, T0 + 3 * HOUR);
    r.settle_flagged(U64(id), Some(0));
    assert_eq!(kept, r.book().treasury.0 + NEAR / 10);
    // a second market: flagged, never settled. Since the 26 Oct audit (O19) the disputed result no
    // longer stands after three days: the market is void, everyone is refunded and the flagger's bond
    // comes back (a guardian's lapsed hold must never become the result it held)
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR);
    c.flag(U64(id), "no".into());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 30 * HOUR); c.void_stale(U64(id)); }), "the admin has three days");
    let before = c.book().treasury.0;
    ctx(alice(), 0, T0 + 80 * HOUR);
    c.void_stale(U64(id));
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.status, Status::Void, "the disputed proposal (No) does not stand");
    assert_eq!(c.book().treasury.0, before, "the bond is not kept");
    assert!(c.proposal(U64(id)).is_none());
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
    let id = c.create_riddle_market("day".into(), "4".into(), U64(T0 + 10 * HOUR), U128(NEAR), vec![], None).0;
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
    let id = open_duel(&mut c, U64(77), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(NEAR / 4), many);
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
    // a day's window: the market's stake is over a tenth of the pool (O9)
    ctx(bob(), 0, T0 + 29 * 24 * HOUR);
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

// ------------------------------------------------------------------ provable riddle results

/// A riddle market (id 1, as in the fixtures) committed to the candle riddle, with a trade on Yes.
fn committed_riddle(c: &mut Contract) -> u64 {
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("2026-11-01".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    assert_eq!(id, 1, "the fixtures are about market odds.near:1");
    commit(c, id, &candle());
    buy(c, alice(), id, 0, NEAR, T0 + 1);
    ctx(brain(), 0, T0 + 2 * HOUR);
    id
}

#[test]
fn a_signed_verdict_settles_the_market_and_is_kept_for_anyone_to_check() {
    let mut c = setup();
    let id = committed_riddle(&mut c);
    let v = settle_signed(&mut c, id, &yes(), true);
    assert!(v.cracked);
    assert_eq!(v.signer, "0x3b753b4406613c5e70ae640508632b600424fa0c");
    assert_eq!(c.get_market(U64(id)).unwrap().proposal.unwrap().outcome, Some(0), "Yes is proposed");
    let kept = c.verdict_of(U64(id)).unwrap();
    assert_eq!(kept.request_sha256, referee::hex(&env::sha256_array(yes().request_text.as_bytes())));
    assert_eq!(kept.riddle_id, "r001");
    // the "no" verdict settles a market to No the same way
    let mut c = setup();
    let id = committed_riddle(&mut c);
    assert!(!settle_signed(&mut c, id, &no(), false).cracked);
    assert_eq!(c.get_market(U64(id)).unwrap().proposal.unwrap().outcome, Some(1));
}

#[test]
fn a_tampered_verdict_is_refused() {
    let mut c = setup();
    let id = committed_riddle(&mut c);
    // the referee said no: claiming yes is refused
    assert!(panics(&mut c, |c| { settle_signed(c, id, &no(), true); }), "the verdict says otherwise");
    // ...and so is editing the reply to say yes: the signature no longer matches
    let mut forged = no();
    forged.response_text = forged.response_text.replace("\\\"cracked\\\": \\\"no\\\"", "\\\"cracked\\\": \\\"yes\\\"");
    assert_ne!(forged.response_text, no().response_text, "the edit happened");
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &forged, true); }), "edited reply");
    // ...or editing what the pet said in the request
    let mut forged = yes();
    forged.request_text = forged.request_text.replace("It's a candle!", "It's a candle! ");
    assert_ne!(forged.request_text, yes().request_text);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &forged, true); }), "edited request");
    // ...or a damaged signature
    let mut forged = yes();
    forged.signature = format!("{}00{}", &forged.signature[..10], &forged.signature[12..]);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &forged, true); }), "bad signature");
    assert!(c.get_market(U64(id)).unwrap().proposal.is_none(), "nothing was proposed");
    // the honest verdict still goes through afterwards
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
}

#[test]
fn a_verdict_from_another_key_prompt_or_market_is_refused() {
    let mut c = setup();
    let id = committed_riddle(&mut c);
    register(&mut c, "0x1111111111111111111111111111111111111111", &prompt_sha());
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "signed by another key");
    register(&mut c, &yes().signing_address, &"0".repeat(64));
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "another referee prompt");
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0); c.set_referee_key(yes().signing_address, MODEL.into(), prompt_sha()); }), "admin only");
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0); c.set_referee_key("0x12".into(), MODEL.into(), prompt_sha()); }), "a real address");
    register(&mut c, &yes().signing_address, &prompt_sha());
    // a second market committed to the same riddle can't reuse market 1's verdict
    ctx(brain(), 0, T0 + 2 * HOUR);
    let two = c.create_riddle_market("2026-11-02".into(), "3".into(), U64(T0 + 3 * HOUR), U128(NEAR), vec![], None).0;
    c.commit_riddle(U64(two), seal_of(&candle()));
    ctx(brain(), 0, T0 + 4 * HOUR);
    assert!(panics(&mut c, |c| { settle_signed(c, two, &yes(), true); }), "a verdict about another market");
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
    // with no referee registered at all, nothing settles
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    c.commit_riddle(U64(id), seal_of(&candle()));
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "no referee registered");
}

#[test]
fn a_riddle_other_than_the_committed_one_is_refused() {
    // committed with another salt: the revealed riddle doesn't hash to the commitment
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    commit(&mut c, id, &RiddleReveal { salt: "other".into(), ..candle() });
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "not the committed riddle");
    // committed to a different riddle, revealed honestly: the referee was asked something else
    let mut c = setup();
    let other = RiddleReveal { id: "r002".into(), text: "What has keys but can't open locks?".into(), answer: "a piano".into(), accepted: vec!["piano".into()], salt: "5a17".into() };
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    commit(&mut c, id, &other);
    let y = yes();
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); c.resolve_riddle_signed(U64(id), other.clone(), y.request_text.clone(), y.response_text.clone(), y.signature.clone(), true); }), "the request is about another riddle");
    // the same riddle with its accepted answers widened after the fact is another commitment
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    let wide = RiddleReveal { accepted: vec!["candle".into(), "a candle".into(), "candles".into(), "snowman".into()], ..candle() };
    commit(&mut c, id, &wide);
    let n = no();
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); c.resolve_riddle_signed(U64(id), wide.clone(), n.request_text.clone(), n.response_text.clone(), n.signature.clone(), false); }), "accepted list differs");
}

#[test]
fn a_riddle_is_committed_once_before_any_trade_and_an_uncommitted_market_can_only_void() {
    let mut c = setup();
    register(&mut c, &yes().signing_address, &prompt_sha());
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0); c.commit_riddle(U64(id), seal_of(&candle())); }), "brain only");
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2); c.commit_riddle(U64(id), seal_of(&candle())); }), "not after a trade");
    assert!(c.riddle_commitment(U64(id)).is_none());
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "nothing committed: no settlement");
    ctx(bob(), 0, T0 + 26 * HOUR);
    c.void_stale(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
    // twice is refused
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    c.commit_riddle(U64(id), seal_of(&candle()));
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.commit_riddle(U64(id), "a".repeat(64)); }), "once");
    assert_eq!(c.riddle_commitment(U64(id)), Some(seal_of(&candle())));
}

#[test]
fn a_market_opened_before_the_upgrade_uses_the_commitment_note_posted_at_open() {
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    c.clarify(U64(id), format!("Riddle committed: sha256 {}. The riddle, its answer and the salt are shown after the close, so anyone can check this hash.", seal_of(&candle())));
    ctx(brain(), 0, T0 + 30 * 60_000_000_000);
    c.clarify(U64(id), format!("Riddle committed: sha256 {}. A later note doesn't count.", "c".repeat(64)));
    assert_eq!(c.riddle_commitment(U64(id)), Some(seal_of(&candle())), "the first note counts");
    register(&mut c, &yes().signing_address, &prompt_sha());
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
    // a note posted after the close is no commitment
    let mut c = setup();
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.clarify(U64(id), format!("Riddle committed: sha256 {}.", seal_of(&candle())));
    assert!(c.riddle_commitment(U64(id)).is_none());
}

// ------------------------------------------------------------------------ back the market

fn deposit(c: &mut Contract, who: AccountId, near: u128, ts: u64) -> BackerView {
    ctx(who, near, ts);
    c.deposit(None)
}
fn shares_of(c: &Contract, who: AccountId) -> u128 { c.backer(who).map(|b| b.shares.0).unwrap_or(0) }

#[test]
fn backers_put_in_at_least_one_near_and_take_out_what_they_put_in() {
    let mut c = setup();
    assert_eq!(c.pool_info().total_shares.0, 20 * NEAR, "the admin's funding is the admin's shares");
    assert!(panics(&mut c, |c| { deposit(c, alice(), NEAR / 2, T0); }), "1 NEAR minimum");
    // a first deposit keeps 0.003 NEAR behind the storage it takes (O14): 4.997 NEAR goes in
    let a = deposit(&mut c, alice(), 5 * NEAR, T0);
    assert_eq!(a.shares.0, 5 * NEAR - LPS, "no market open: one share per yocto, as for the admin");
    assert_eq!((a.deposited.0, a.pnl.0), (5 * NEAR, -(LPS as i128)), "the storage shows as the cost it is");
    assert_eq!(a.share_ppm, 199_903);
    assert_eq!(c.pool_info().value.0, 25 * NEAR - LPS);
    assert_eq!(c.quote_withdraw(U128(a.shares.0)).0, 5 * NEAR - LPS);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 1); let _ = c.withdraw(U128(2 * NEAR), None); }), "not within an hour of depositing");
    ctx(alice(), 0, T0 + HOUR + 1);
    let _ = c.withdraw(U128(2 * NEAR), None);
    // a second deposit pays no storage again
    let before = shares_of(&c, alice());
    deposit(&mut c, alice(), NEAR, T0 + HOUR + 2);
    assert_eq!(shares_of(&c, alice()), before + NEAR);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 3 * HOUR); let _ = c.withdraw(U128(4 * NEAR), None); }), "only the shares you hold");
    ctx(alice(), 0, T0 + 3 * HOUR);
    let _ = c.withdraw(U128(before + NEAR), None);
    // every share gone: the backer's records go too, so they hold no storage
    assert!(c.backer(alice()).is_none());
    assert!(!LookupMap::<AccountId, u64>::new(Key::LpTimes).contains_key(&alice()));
    assert_eq!(c.book().pool.0, 20 * NEAR);
    // the admin's old calls go through the same shares
    ctx(admin(), 1, T0 + HOUR + 3);
    let _ = c.withdraw_pool(U128(5 * NEAR));
    assert!(shares_of(&c, admin()) < 15 * NEAR + 2 && c.book().pool.0 >= 15 * NEAR - 1);
}

#[test]
fn backers_get_the_house_half_of_fees_and_share_the_house_profit() {
    let mut c = setup();
    deposit(&mut c, alice(), 20 * NEAR, T0);
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, bob(), id, 0, 2 * NEAR, T0 + 1);
    buy(&mut c, carol(), id, 0, NEAR, T0 + 2);
    let fees = c.markets.get(&id).unwrap().fee_treasury;
    sealed(&mut c, id);
    ctx(admin(), 0, T0 + 3 * HOUR);
    c.settle_from_duel(U64(id), Some(Some(settled("B", &H[..64])))); // the pet nobody backed wins
    // alice put 20 NEAR in, 0.003 of it kept for storage
    let gain = c.book().pool.0 - (40 * NEAR - LPS);
    assert!(gain > fees && fees > 0, "the house won and kept its half of the fees: {} {}", gain, fees);
    let a = c.backer(alice()).unwrap();
    assert!(a.pnl.0 > 0);
    let half = mul_div_ref(gain, a.shares.0, c.pool_info().total_shares.0) as i128;
    assert!((a.pnl.0 + LPS as i128 - half).abs() <= 2, "half the pool, half the profit: {} vs {}", a.pnl.0, half);
    assert_eq!(a.value_now.0, a.value.0, "no market open: one price");
    ctx(alice(), 0, T0 + 4 * HOUR);
    assert!(c.quote_withdraw(U128(a.shares.0)).0 > 20 * NEAR);
    let _ = c.withdraw(U128(a.shares.0), None);
}

#[test]
fn backers_share_the_house_loss_and_never_more_than_the_market_reserved() {
    let mut c = setup();
    deposit(&mut c, alice(), 20 * NEAR, T0);
    let id = duel_market(&mut c, NEAR);
    let reserve = c.get_market(U64(id)).unwrap().max_house_loss.0;
    buy(&mut c, bob(), id, 0, 3 * NEAR, T0 + 1);
    sealed(&mut c, id);
    ctx(admin(), 0, T0 + 3 * HOUR);
    c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))); // bob's favourite wins
    let loss = (40 * NEAR - LPS) - c.book().pool.0;
    assert!(loss > 0 && loss <= reserve, "the house lost {} of at most {}", loss, reserve);
    let a = c.backer(alice()).unwrap();
    let half = mul_div_ref(loss, a.shares.0, c.pool_info().total_shares.0) as i128;
    assert!(a.pnl.0 < 0 && (a.pnl.0 + LPS as i128 + half).abs() <= 2, "half the loss: {}", a.pnl.0);
}

#[test]
fn money_reserved_for_open_markets_stays_until_they_end() {
    let mut c = setup();
    // reserves 7 ln 2 ≈ 4.85 of the 20 (a day's new markets may take 25% since O18; the admin's
    // withdraw takes 1 yoctoNEAR since O22)
    let id = duel_market(&mut c, 7 * NEAR);
    let info = c.pool_info();
    assert!(info.free.0 < 16 * NEAR && info.reserved.0 > 4 * NEAR);
    assert_eq!(info.max_loss_open.0, info.value.0 - info.value_low.0);
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 1); let _ = c.withdraw(U128(20 * NEAR), None); }), "the reserved part is locked");
    ctx(admin(), 1, T0 + 1);
    let _ = c.withdraw(U128(5 * NEAR), None); // the free part is not
    // a new backer can always get out of the free part
    deposit(&mut c, alice(), 2 * NEAR, T0 + 2);
    let s = shares_of(&c, alice());
    ctx(alice(), 0, T0 + HOUR + 3);
    let _ = c.withdraw(U128(s), None);
    // once the market ends (here void: the duel was cancelled) its stake is free again
    ctx(admin(), 0, T0 + 3 * HOUR);
    c.settle_from_duel(U64(id), Some(None));
    let rest = shares_of(&c, admin());
    ctx(admin(), 1, T0 + 4 * HOUR);
    let back = c.quote_withdraw(U128(rest)).0;
    let _ = c.withdraw(U128(rest), None);
    assert!(c.backer(admin()).is_none(), "an emptied backer's record goes");
    assert!(back + 5 * NEAR >= 20 * NEAR - 10 * MICRO - 2 * NEAR / 1000, "everything back but dust: {}", back);
    assert!(c.open_market_ids().is_empty());
}

#[test]
fn while_markets_are_open_deposits_pay_the_best_case_and_withdrawals_get_the_worst() {
    let mut c = setup();
    let id = committed_riddle(&mut c); // alice bought Yes with 1 NEAR
    buy(&mut c, bob(), id, 0, 3 * NEAR, T0 + 2);
    let info = c.pool_info();
    assert!(info.value_low.0 < info.value.0 && info.value.0 < info.value_high.0, "{:?}", info);
    // a deposit now is priced as if the house wins (No), so it can't buy into a gain cheaply
    let q = c.quote_deposit(U128(10 * NEAR), Some(carol())).0;
    assert!(q < 10 * NEAR * 20 / 21, "fewer shares than at the middle price");
    deposit(&mut c, carol(), 10 * NEAR, T0 + 3);
    assert_eq!(shares_of(&c, carol()), q);
    // ...and a withdrawal as if it loses (Yes)
    let admin_shares = shares_of(&c, admin());
    let w = c.quote_withdraw(U128(admin_shares)).0;
    assert!(w < mul_div_ref(admin_shares, c.pool_info().value.0, c.pool_info().total_shares.0));
    // the result is proposed: Yes, a loss for the house. The pool keeps its full range until the
    // market ends (a proposal can still be overturned), so a withdrawal now is paid the worst case,
    // never a better price than the final one
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
    let info = c.pool_info();
    assert!(info.value_low.0 < info.value_high.0, "still the full range");
    let carol_now = c.backer(carol()).unwrap().value_now.0;
    assert!(carol_now < 10 * NEAR, "carol shares the loss she bought into: {}", carol_now);
    ctx(bob(), 0, T0 + 5 * HOUR);
    c.finalize(U64(id));
    let after = c.backer(carol()).unwrap();
    assert!(after.value_now.0 + 1 >= carol_now, "the worst case was never better than the result: {} vs {}", after.value_now.0, carol_now);
    assert_eq!(after.value_now.0, after.value.0);
    // a flag reopens the range
    let mut c = setup();
    let id = committed_riddle(&mut c);
    settle_signed(&mut c, id, &yes(), true);
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "no".into());
    let info = c.pool_info();
    assert!(info.value_low.0 < info.value_high.0);
}

fn mul_div_ref(a: u128, b: u128, c: u128) -> u128 { pool::mul_div(a, b, c) }

#[test]
fn mul_div_handles_products_past_two_to_the_128() {
    use pool::mul_div;
    assert_eq!(mul_div(7, 3, 2), 10);
    let big = 1_000 * NEAR; // 1e27
    assert_eq!(mul_div(big, big, big), big);
    assert_eq!(mul_div(big, 3 * big, 4 * big), 3 * big / 4);
    assert_eq!(mul_div(u128::MAX, u128::MAX, u128::MAX), u128::MAX);
    assert_eq!(mul_div(u128::MAX, 2, 4), u128::MAX / 2);
    let (a, b, d) = (123_456_789_012_345_678_901_234_567u128, 98_765_432_109_876_543_210_987u128, 55_555_555_555_555_555_555_555_555u128);
    // checked against Python: a * b // d
    assert_eq!(mul_div(a, b, d), 219_478_736_046_639_231_407_131);
}

#[test]
fn the_upgrade_makes_the_house_money_the_admins_shares_without_touching_the_markets() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    let (pool, reserved) = (c.book().pool.0, c.book().reserved.0);
    // as on mainnet before the upgrade: no pool state, no open-market index
    LookupMap::<u8, pool::LpState>::new(Key::Lp).remove(&0);
    LookupMap::<AccountId, pool::Backer>::new(Key::Backers).remove(&admin());
    LookupMap::<u8, Vec<u64>>::new(Key::OpenIds).remove(&0);
    // the struct's collections write their caches only when flushed; the chain would have them
    c.markets.flush();
    c.positions.flush();
    c.account_markets.flush();
    c.trades.flush();
    c.pet_fees.flush();
    env::state_write(&c);
    ctx("odds.near".parse().unwrap(), 0, T0 + 2);
    let mut m = Contract::migrate();
    let info = m.pool_info();
    assert_eq!(info.total_shares.0, pool + reserved);
    assert_eq!(shares_of(&m, admin()), pool + reserved);
    assert_eq!(m.open_market_ids(), vec![U64(id)]);
    assert_eq!(m.position(U64(id), alice()).unwrap().paid_in.0, NEAR, "positions untouched");
    // running it again changes nothing
    m.markets.flush();
    env::state_write(&m);
    let again = Contract::migrate();
    assert_eq!(again.pool_info().total_shares.0, pool + reserved);
    // and the market still settles into the pool
    deposit(&mut m, bob(), NEAR, T0 + 3);
    sealed(&mut m, id);
    ctx(admin(), 0, T0 + 3 * HOUR);
    assert_eq!(m.settle_from_duel(U64(id), Some(Some(settled("B", &H[..64])))), "resolved");
    assert!(m.open_market_ids().is_empty());
}

// ------------------------------------------------------------------- upgrade 7 (25 Oct audit)

/// Run upgrade 7's migration on a contract built in a test.
fn upgrade7(c: &mut Contract) {
    let owed: u128 = c.markets.iter().filter(|(_, m)| m.status != Status::Open).map(|(_, m)| m.owed).sum();
    set_closed_owed(owed);
    let mut u: LookupMap<u8, u64> = LookupMap::new(Key::Upgrade7);
    u.insert(0, c.next_id);
    u.flush();
}

#[test]
fn what_ended_markets_owe_is_a_running_total_that_claims_bring_down() {
    let mut c = setup();
    upgrade7(&mut c);
    let mut ids = vec![];
    for i in 0..6 {
        ctx(brain(), 0, T0);
        let id = open_duel(&mut c, U64(40 + i), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(NEAR / 2), vec![]);
        buy(&mut c, alice(), id, 0, NEAR / 5, T0 + 1 + i);
        ids.push(id);
    }
    for id in &ids {
        sealed(&mut c, *id);
        ctx(accounts(0), 0, T0 + 3 * HOUR);
        c.settle_from_duel(U64(*id), Some(Some(settled("A", &H[..64]))));
        ctx(bob(), 0, T0 + 6 * HOUR);
        c.finalize(U64(*id));
    }
    let sum: u128 = ids.iter().map(|id| c.markets.get(id).unwrap().owed).sum();
    assert!(sum > 0);
    assert_eq!(closed_owed(), sum, "the running total matches the markets");
    ctx(alice(), 0, T0 + 7 * HOUR);
    let _ = c.claim(U64(ids[0]));
    let after: u128 = ids.iter().map(|id| c.markets.get(id).unwrap().owed).sum();
    assert_eq!(closed_owed(), after, "a claim brings it down by what it paid");
}

#[test]
fn a_duel_from_upgrade_7_is_proposed_and_can_be_disputed() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    sealed(&mut c, id);
    ctx(accounts(0), 0, T0 + 3 * HOUR);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))), "resolved");
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.status, Status::Open, "proposed, not final");
    assert_eq!(m.proposal.unwrap().outcome, Some(0));
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 3 * HOUR + 1); c.finalize(U64(id)); }), "not before the dispute window ends");
    ctx(bob(), 0, T0 + 6 * HOUR);
    c.finalize(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Resolved);
}

#[test]
fn the_pool_waits_ten_minutes_after_your_own_trade() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, bob(), id, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { deposit(c, bob(), 2 * NEAR, T0 + 2); }), "no deposit right after a trade");
    deposit(&mut c, bob(), 2 * NEAR, T0 + 1 + 10 * 60_000_000_000);
    assert!(shares_of(&c, bob()) > 0);
}

#[test]
fn deposits_and_withdrawals_carry_slippage_limits() {
    let mut c = setup();
    // the quote for a first deposit, given the account, counts the storage kept from it
    assert_eq!(c.quote_deposit(U128(2 * NEAR), Some(alice())).0, 2 * NEAR - LPS);
    assert!(panics(&mut c, |c| { ctx(bob(), 2 * NEAR, T0); c.deposit(Some(U128(2 * NEAR))); }), "storage comes off a first deposit");
    ctx(alice(), 2 * NEAR, T0);
    c.deposit(Some(U128(2 * NEAR - LPS)));
    let s = NEAR;
    ctx(alice(), 0, T0 + 2 * HOUR);
    let _ = c.withdraw(U128(s), Some(U128(s)));
    // (refusals last: a refused call's writes are not rolled back in unit tests)
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 2 * HOUR); let _ = c.withdraw(U128(NEAR - LPS), Some(U128(NEAR))); }), "pays less than asked");
    assert!(panics(&mut c, |c| { ctx(alice(), 2 * NEAR, T0 + 3 * HOUR); c.deposit(Some(U128(3 * NEAR))); }), "fewer shares than asked");
}

#[test]
fn one_market_may_reserve_at_most_40_percent_of_the_pool() {
    let mut c = setup(); // 20 NEAR in the pool
    assert!(panics(&mut c, |c| { duel_market(c, 20 * NEAR); }), "13.9 of 20 is too much for one market");
    duel_market(&mut c, 10 * NEAR); // 6.9 of 20 is within the 40%
}

#[test]
fn a_new_referee_key_waits_a_day() {
    let mut c = setup();
    ctx(admin(), 1, T0);
    c.set_referee_key(yes().signing_address, MODEL.into(), prompt_sha());
    assert_eq!(c.referee().unwrap().address, yes().signing_address.to_ascii_lowercase(), "the first key counts at once");
    ctx(admin(), 1, T0 + 1);
    c.set_referee_key("0x1111111111111111111111111111111111111111".into(), MODEL.into(), prompt_sha());
    ctx(admin(), 0, T0 + 2);
    assert_eq!(c.referee().unwrap().address, yes().signing_address.to_ascii_lowercase(), "a change waits");
    assert!(c.referee_pending().is_some());
    ctx(admin(), 0, T0 + 1 + NS_DAY);
    assert_eq!(c.referee().unwrap().address, "0x1111111111111111111111111111111111111111", "and counts a day later");
}

#[test]
fn from_upgrade_7_a_riddle_is_committed_when_its_market_opens() {
    let mut c = setup();
    upgrade7(&mut c);
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None); }), "a commitment is required");
    let r = candle();
    let h = referee::hex(&env::sha256_array(referee::preimage_v3(&r).as_bytes()));
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], Some(h.clone())).0;
    assert_eq!(c.riddle_commitment(U64(id)), Some(h));
    // a late note can never stand in for the commitment
    ctx(brain(), 0, T0 + 1);
    c.clarify(U64(id), "Riddle committed: sha256 0000000000000000000000000000000000000000000000000000000000000000".into());
    assert_eq!(c.riddle_commitment(U64(id)).unwrap(), referee::hex(&env::sha256_array(referee::preimage_v3(&r).as_bytes())));
}

#[test]
fn the_v3_commitment_tells_variants_apart() {
    let mut a = candle();
    a.accepted = vec!["candle".into(), "candles".into()];
    let mut b = a.clone();
    b.accepted = vec!["candle,candles".into()];
    assert_ne!(referee::preimage_v3(&a), referee::preimage_v3(&b));
    assert_eq!(referee::preimage(&a), referee::preimage(&b), "the old encoding could not");
}

#[test]
fn a_dispute_bond_grows_with_the_market_and_the_admin_cannot_dispute() {
    let mut c = setup();
    let id = committed_riddle(&mut c);
    settle_signed(&mut c, id, &yes(), true);
    assert!(panics(&mut c, |c| { ctx(admin(), NEAR, T0 + 2 * HOUR + 1); c.flag(U64(id), "no".into()); }), "the admin settles disputes, never raises them");
    ctx(bob(), NEAR / 10, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "no".into()); // reserve 0.69: a tenth is under 0.1, so 0.1 is enough
}

#[test]
fn the_storage_charge_is_not_booked_as_treasury() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = duel_market(&mut c, NEAR);
    let before = c.book().treasury.0;
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    let added = c.book().treasury.0 - before;
    assert!(added < MICRO * 10, "only rounding reaches the treasury: {}", added);
    assert_eq!(c.position(U64(id), alice()).unwrap().paid_in.0, NEAR);
}

#[test]
fn the_v3_commitment_matches_the_app() {
    // the same reveal hashed by apps/web/lib/odds.ts riddleSeal3 (see lib/odds.test.ts)
    let r = RiddleReveal { id: "r-12".into(), text: "What has keys — but opens no locks?".into(), answer: "piano".into(), accepted: vec!["piano".into(), "a piano".into()], salt: "00ff".into() };
    assert_eq!(referee::hex(&env::sha256_array(referee::preimage_v3(&r).as_bytes())), V3_VECTOR);
}
const V3_VECTOR: &str = "617e3e0b1220560a9e5af22cfd724bec8e29ef9c719322cb10304d99959b8607";

// ============================================================ the 26 Oct audit (O9–O17), each fix proved

fn lp() -> AccountId { "lp-whale.near".parse().unwrap() }
fn victim() -> AccountId { "victim.near".parse().unwrap() }

/// O9: the brain key alone (plus any second account) used to open a market closing two seconds later,
/// buy the long shot from the other account and propose it: 300 NEAR became 669. Now the market must
/// trade for an hour, a big market's proposal waits a day, the bond is at most 1 NEAR, and the
/// guardian can hold it without one.
#[test]
fn audit_brain_key_alone_can_no_longer_drain_a_market_reserve() {
    let mut c = setup();
    ctx(admin(), 980 * NEAR, T0);
    c.fund();
    let before = c.pool_info().value.0;
    ctx(brain(), 0, T0);
    let pets: Vec<String> = (1..=16).map(|i| i.to_string()).collect();
    let p2 = pets.clone();
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_tournament_market("X".into(), p2, U64(T0 + 2_000_000_000), U128(86 * NEAR), None); }), "a market trades for an hour at least");
    let p3 = pets.clone();
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_tournament_market("X".into(), p3, U64(T0 + HOUR - 1), U128(86 * NEAR), None); }), "not a nanosecond less");
    ctx(brain(), 0, T0);
    let id = c.create_tournament_market("X".into(), pets, U64(T0 + HOUR), U128(86 * NEAR), None).0;
    let pv = buy(&mut c, bob(), id, 15, 300 * NEAR, T0 + 1_000_000_000);
    ctx(brain(), 0, T0 + HOUR);
    c.resolve_tournament(U64(id), "16".into());
    // the market holds ~24% of the pool: its window is a day, not two hours
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.final_at.unwrap().0, T0 + HOUR + 24 * HOUR);
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 3 * HOUR); c.finalize(U64(id)); }), "two hours are not enough on a big market");
    // anyone can dispute it for 1 NEAR (a tenth of the stake would be 23.8)
    assert_eq!(c.dispute_bond(U64(id)).0, NEAR);
    // the guardian holds it without a bond, with 1 yoctoNEAR (a wallet confirmation)
    assert!(panics(&mut c, |c| { ctx(admin(), 0, T0 + 2 * HOUR); c.guardian_flag(U64(id), "brain key alert".into()); }), "1 yoctoNEAR attached");
    assert!(panics(&mut c, |c| { ctx(alice(), 1, T0 + 2 * HOUR); c.guardian_flag(U64(id), "x".into()); }), "the admin only");
    ctx(admin(), 1, T0 + 2 * HOUR);
    c.guardian_flag(U64(id), "brain key alert".into());
    let p = c.proposal(U64(id)).unwrap();
    assert_eq!((p.flagged_by, p.bond.0), (Some(admin()), 0));
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 30 * HOUR); c.finalize(U64(id)); }), "a held result is not finalised");
    // the admin voids it: bob gets his money back at most, and the pool loses nothing
    ctx(admin(), 1, T0 + 3 * HOUR);
    c.settle_flagged(U64(id), None);
    let claim = c.position(U64(id), bob()).unwrap().claimable.0;
    assert!(claim <= pv.paid_in.0, "bob gets back no more than he put in: {}", claim);
    assert!(c.pool_info().value.0 + 10 * MICRO >= before, "the pool lost nothing but the void's rounding allowance");
}

/// O9: the guardian flag needs a proposal, and works only inside its window; bonded disputes stay
/// for everyone but the brain and admin, and the bond is capped at 1 NEAR.
#[test]
fn the_guardian_flags_only_a_live_proposal_and_the_bond_is_capped() {
    let mut c = setup();
    let id = committed_riddle(&mut c);
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 2 * HOUR); c.guardian_flag(U64(id), "x".into()); }), "nothing proposed yet");
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
    // a 0.69 NEAR stake is over a tenth of the 20 NEAR pool: a day's window
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 26 * HOUR + 1); c.guardian_flag(U64(id), "late".into()); }), "the window has closed");
    assert!(panics(&mut c, |c| { ctx(admin(), NEAR, T0 + 2 * HOUR + 1); c.flag(U64(id), "no".into()); }), "the admin's way is the guardian flag, not a bond");
    assert_eq!(c.dispute_bond(U64(id)).0, NEAR / 10, "never under 0.1 NEAR");
    ctx(admin(), 1, T0 + 3 * HOUR);
    c.guardian_flag(U64(id), "check the reply".into());
    assert!(panics(&mut c, |c| { ctx(bob(), NEAR / 10, T0 + 3 * HOUR); c.flag(U64(id), "no".into()); }), "already held");
    // settled differently: a guardian flag has no bond to return, and nothing is sent
    let t = c.book().treasury.0;
    ctx(admin(), 1, T0 + 4 * HOUR);
    c.settle_flagged(U64(id), Some(1));
    assert_eq!(c.book().treasury.0, t);
    assert!(LookupMap::<u64, u64>::new(Key::ProposalEnds).get(&id).is_none(), "the window entry goes with the proposal");
}

/// O9: a small market (under a tenth of the pool) keeps the two-hour window.
#[test]
fn a_small_market_keeps_the_two_hour_window() {
    let mut c = setup();
    ctx(admin(), 80 * NEAR, T0);
    c.fund(); // 100 NEAR: a 0.69 NEAR stake is under a tenth
    let id = committed_riddle(&mut c);
    settle_signed(&mut c, id, &yes(), true);
    assert_eq!(c.get_market(U64(id)).unwrap().final_at.unwrap().0, T0 + 4 * HOUR);
    ctx(bob(), 0, T0 + 4 * HOUR);
    c.finalize(U64(id));
}

/// O11, withdrawal side: a second account buys the long shot so the worst case rises, the backer
/// withdraws, the trade is undone. The withdrawal is now priced at the worst seen over the last hour,
/// so it pays no more than with no trade at all, and the pair loses the round trip's fees.
#[test]
fn audit_lp_withdraw_is_no_longer_priced_off_a_moment_another_account_made() {
    let mut outs = vec![];
    let mut nets = vec![];
    for manipulate in [false, true] {
        let mut c = setup();
        ctx(admin(), 980 * NEAR, T0);
        c.fund();
        deposit(&mut c, lp(), 1000 * NEAR, T0);
        ctx(brain(), 0, T0);
        let id = open_duel(&mut c, U64(77), "3".into(), "1".into(), U64(T0 + 10 * HOUR), U128(100 * NEAR), vec![]);
        buy(&mut c, alice(), id, 0, 150 * NEAR, T0 + 1);
        let t = T0 + 2 * HOUR;
        let lp_shares = shares_of(&c, lp());
        let mut net: i128 = 0;
        if manipulate {
            let pv = buy(&mut c, bob(), id, 1, 60 * NEAR, t);
            net -= 60 * NEAR as i128;
            ctx(lp(), 0, t + 1);
            let out = c.quote_withdraw(U128(lp_shares)).0;
            let _ = c.withdraw(U128(lp_shares), None);
            outs.push(out);
            net += out as i128;
            ctx(bob(), 0, t + 2);
            let q = c.quote_sell(U64(id), 1, pv.shares[1]);
            let _ = c.sell(U64(id), 1, pv.shares[1], U128(0));
            net += q.near.0 as i128;
        } else {
            ctx(lp(), 0, t + 1);
            let out = c.quote_withdraw(U128(lp_shares)).0;
            let _ = c.withdraw(U128(lp_shares), None);
            outs.push(out);
            net += out as i128;
        }
        nets.push(net);
    }
    assert!(outs[1] <= outs[0], "the manipulated withdrawal pays no more: {} vs {}", outs[1], outs[0]);
    assert!(nets[1] < nets[0], "the pair ends poorer than the plain withdrawal: {} vs {}", nets[1], nets[0]);
}

/// O11, deposit side: a second account sells the favourite so the best case drops, the backer
/// deposits, the favourite is bought back. Deposits are now priced at the best seen over the last
/// hour, so the deposit gets no more shares than with no trade at all.
#[test]
fn audit_lp_deposit_is_no_longer_priced_off_a_moment_another_account_made() {
    let mut got = vec![];
    for manipulate in [false, true] {
        let mut c = setup();
        ctx(admin(), 980 * NEAR, T0);
        c.fund();
        ctx(brain(), 0, T0);
        let id = open_duel(&mut c, U64(77), "3".into(), "1".into(), U64(T0 + 10 * HOUR), U128(100 * NEAR), vec![]);
        let pv = buy(&mut c, bob(), id, 0, 150 * NEAR, T0 + 1);
        let t = T0 + 2 * HOUR;
        if manipulate {
            ctx(bob(), 0, t);
            let _ = c.sell(U64(id), 0, pv.shares[0], U128(0));
        }
        deposit(&mut c, lp(), 1000 * NEAR, t + 1);
        got.push(shares_of(&c, lp()));
        if manipulate {
            ctx(bob(), 150 * NEAR, t + 2);
            let _ = c.buy(U64(id), 0, U128(0));
        }
    }
    assert!(got[1] <= got[0], "the manipulated deposit gets no more shares: {} vs {}", got[1], got[0]);
}

/// O11, the full cycle with the market left as found: deposit at a lowered best case, withdraw two
/// hours later at a raised worst case, a second account moving the market each time and putting it
/// back. The whale now leaves with no more than it would have with nobody moving anything.
#[test]
fn audit_lp_round_trip_no_longer_extracts_from_other_backers() {
    let mut outs = vec![];
    for manipulate in [false, true] {
        let mut c = setup();
        ctx(admin(), 980 * NEAR, T0);
        c.fund();
        ctx(brain(), 0, T0);
        let id = open_duel(&mut c, U64(77), "3".into(), "1".into(), U64(T0 + 10 * HOUR), U128(100 * NEAR), vec![]);
        let pv = buy(&mut c, bob(), id, 0, 150 * NEAR, T0 + 1);
        let t = T0 + 2 * HOUR;
        if manipulate {
            ctx(bob(), 0, t);
            let _ = c.sell(U64(id), 0, pv.shares[0], U128(0));
        }
        deposit(&mut c, lp(), 1000 * NEAR, t + 1);
        if manipulate {
            ctx(bob(), 150 * NEAR, t + 2);
            let _ = c.buy(U64(id), 0, U128(0));
        }
        let t2 = t + 2 * HOUR;
        let pv1 = if manipulate { Some(buy(&mut c, bob(), id, 1, 60 * NEAR, t2)) } else { None };
        let sh = shares_of(&c, lp());
        ctx(lp(), 0, t2 + 1);
        outs.push(c.quote_withdraw(U128(sh)).0);
        let _ = c.withdraw(U128(sh), None);
        if let Some(pv1) = pv1 {
            ctx(bob(), 0, t2 + 2);
            let _ = c.sell(U64(id), 1, pv1.shares[1], U128(0));
        }
    }
    // (before the fix: 998.9 NEAR out with the moves, against 905 without)
    assert!(outs[1] <= outs[0], "the moves gain the whale nothing: {} vs {}", outs[1], outs[0]);
}

/// O11: the recent range covers the last hour and no more; an ended market's range goes.
#[test]
fn the_pool_prices_off_the_last_hour_and_forgets_older_moves() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    let before = c.pool_info();
    // a buy moves the best and worst case; for the next hour both old and new count
    buy(&mut c, bob(), id, 0, 3 * NEAR, T0 + 1);
    let (lo_now, hi_now) = pool::bounds(id, c.markets.get(&id).unwrap());
    let during = c.pool_info();
    assert!(during.value_high.0 >= before.value_high.0.max(c.pool + hi_now) && during.value_low.0 <= before.value_low.0.min(c.pool + lo_now));
    // an hour after the last trade, only the market as it stands
    ctx(bob(), 0, T0 + HOUR + 2);
    let after = c.pool_info();
    assert_eq!((after.value_low.0, after.value_high.0), (c.pool + lo_now, c.pool + hi_now));
    sealed(&mut c, id);
    c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64]))));
    assert!(LookupMap::<u64, (u64, u64, u128, u128, u128, u128)>::new(Key::Ranges).get(&id).is_none());
}

/// O12: a duel is sealed within two hours of its bell, never later.
#[test]
fn a_duel_is_sealed_within_two_hours_of_the_bell() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR); // bell at T0 + 2h
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR + 2 * HOUR + 1); c.seal(U64(id), H[..64].to_string()); }), "too late");
    ctx(brain(), 0, T0 + 2 * HOUR + 2 * HOUR);
    c.seal(U64(id), H[..64].to_string());
    // a duel never sealed in time follows the void path a day after the bell
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    ctx(arena(), 0, T0 + 2 * HOUR + NS_DAY + 1);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64])))), "void: the riddle was not the one sealed at the bell");
}

/// O13: a wNEAR bet naming someone else as `beneficiary` no longer starts their pool cooldown.
#[test]
fn audit_nobody_can_reset_a_backers_cooldown_any_more() {
    let mut c = setup();
    deposit(&mut c, victim(), 5 * NEAR, T0);
    let id = duel_market(&mut c, NEAR);
    let t = T0 + 2 * HOUR - 10;
    ctx(wrap(), 0, t);
    let msg = format!("{{\"market_id\":\"{}\",\"outcome\":0,\"beneficiary\":\"victim.near\"}}", id);
    let _ = c.ft_on_transfer(bob(), U128(NEAR / 100), msg);
    assert!(c.position(U64(id), victim()).is_some(), "the shares are still the victim's");
    // the sender waits, the victim doesn't
    assert!(panics(&mut c, |c| { deposit(c, bob(), NEAR, t + 1); }), "the sender waits ten minutes");
    let s = shares_of(&c, victim());
    ctx(victim(), 0, t + 1);
    let _ = c.withdraw(U128(s), None);
}

/// O14: a deposit and withdrawal with no market open used to leave two records nobody paid for.
/// Now the first deposit keeps 0.003 NEAR for them, and both go when the shares reach zero.
#[test]
fn audit_pool_entries_are_paid_for_and_removed() {
    let mut c = setup();
    let who: AccountId = format!("{:064x}", 1).parse().unwrap();
    deposit(&mut c, who.clone(), NEAR, T0);
    let s = shares_of(&c, who.clone());
    assert_eq!(s, NEAR - LPS);
    ctx(who.clone(), 0, T0 + 2 * HOUR);
    let out = c.quote_withdraw(U128(s)).0;
    let _ = c.withdraw(U128(s), None);
    assert_eq!(out, NEAR - LPS, "the deposit comes back, less the storage it used");
    assert!(c.backer(who.clone()).is_none(), "no backer record left");
    assert!(!LookupMap::<AccountId, u64>::new(Key::LpTimes).contains_key(&who), "no deposit time left");
    // the 0.003 NEAR is neither pool nor owed: it is spare balance behind the storage
    assert_eq!(c.book().pool.0, 20 * NEAR);
}

/// O14: an ended market's trade log can be pruned by anyone 30 days after its close, once it owes
/// nothing; what claims and checks read stays.
#[test]
fn an_ended_market_that_owes_nothing_can_be_pruned_after_30_days() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    buy(&mut c, bob(), id, 1, NEAR, T0 + 2);
    sealed(&mut c, id);
    c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64]))));
    assert!(!c.trades(U64(id)).is_empty());
    let late = T0 + 2 * HOUR + 30 * NS_DAY + 1;
    assert!(panics(&mut c, |c| { ctx(carol(), 0, T0 + 3 * HOUR + 29 * NS_DAY); c.prune_market(U64(id)); }), "kept for 30 days");
    assert!(panics(&mut c, |c| { ctx(carol(), 0, late); c.prune_market(U64(id)); }), "alice hasn't claimed yet");
    ctx(alice(), 0, late);
    let _ = c.claim(U64(id));
    assert_eq!(c.markets.get(&id).unwrap().owed, 0);
    ctx(carol(), 0, late);
    assert!(c.prune_market(U64(id)));
    assert!(c.trades(U64(id)).is_empty());
    // the market and the claimed position stay: no second claim, the views still answer
    assert!(c.get_market(U64(id)).is_some());
    assert!(c.position(U64(id), alice()).unwrap().claimed);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, late + 1); c.claim(U64(id)); }), "still claimed once");
    ctx(carol(), 0, late + 2);
    assert!(!c.prune_market(U64(id)), "nothing left to prune");
    // an open market is never pruned
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    assert!(panics(&mut c, |c| { ctx(carol(), 0, T0 + 40 * NS_DAY); c.prune_market(U64(id)); }), "still open");
}

/// O15: every admin call that moves money or changes settlement or keys takes exactly 1 yoctoNEAR.
#[test]
fn admin_money_and_settlement_calls_take_one_yocto() {
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    let t = T0 + 2 * HOUR;
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); let _ = c.withdraw_pool(U128(NEAR)); }), "withdraw_pool");
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); let _ = c.withdraw_treasury(U128(0)); }), "withdraw_treasury");
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); let _ = c.unwrap_wnear(U128(NEAR)); }), "unwrap_wnear");
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); c.reset_resolving(U64(id)); }), "reset_resolving");
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); c.set_referee_key(yes().signing_address, MODEL.into(), prompt_sha()); }), "set_referee_key");
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t); c.guardian_flag(U64(id), "x".into()); }), "guardian_flag");
    assert!(panics(&mut c, |c| { ctx(admin(), 2, t); c.guardian_flag(U64(id), "x".into()); }), "exactly one");
    ctx(admin(), 1, t);
    c.guardian_flag(U64(id), "x".into());
    assert!(panics(&mut c, |c| { ctx(admin(), 0, t + 1); c.settle_flagged(U64(id), Some(1)); }), "settle_flagged");
    ctx(admin(), 1, t + 1);
    let _ = c.withdraw_treasury(U128(0));
    ctx(admin(), 1, t + 1);
    c.reset_resolving(U64(id));
    ctx(admin(), 1, t + 1);
    c.settle_flagged(U64(id), Some(1));
}

/// O16: a riddle market's verdict must come from the referee in force when it opened. A key changed
/// afterwards neither settles it nor blocks it.
#[test]
fn a_riddle_market_keeps_the_referee_it_opened_with() {
    let other = "0x1111111111111111111111111111111111111111";
    // opened under the fixture's key, which is then swapped out: the verdict from it still settles
    let mut c = setup();
    register(&mut c, &yes().signing_address, &prompt_sha());
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("2026-11-01".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    ctx(brain(), 0, T0);
    c.commit_riddle(U64(id), seal_of(&candle()));
    register(&mut c, other, &prompt_sha());
    assert_eq!(c.referee().unwrap().address, other);
    assert_eq!(c.referee_of(U64(id)).unwrap().address, yes().signing_address.to_ascii_lowercase());
    ctx(brain(), 0, T0 + 2 * HOUR);
    settle_signed(&mut c, id, &yes(), true);
    // opened under another key: a verdict from a key registered later is refused
    let mut c = setup();
    register(&mut c, other, &prompt_sha());
    ctx(brain(), 0, T0);
    let id = c.create_riddle_market("2026-11-01".into(), "3".into(), U64(T0 + HOUR), U128(NEAR), vec![], None).0;
    commit(&mut c, id, &candle()); // registers the fixture's key, in force at once
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR); settle_signed(c, id, &yes(), true); }), "not the referee the market opened with");
}

/// O17: the pool's shares are none or at least 0.001 NEAR worth: no withdrawal leaves dust.
#[test]
fn a_withdrawal_never_leaves_the_pool_a_dust_of_shares() {
    let mut c = setup(); // the admin holds all 20 NEAR of shares
    let dust = MICRO / 10;
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 1); let _ = c.withdraw(U128(20 * NEAR - dust), None); }), "would leave 1e17 shares");
    // (the admin's withdraw takes 1 yoctoNEAR since O22)
    ctx(admin(), 1, T0 + 1);
    let _ = c.withdraw(U128(20 * NEAR - pool::MIN_LIVE_SHARES), None);
    ctx(admin(), 1, T0 + 2);
    let _ = c.withdraw(U128(pool::MIN_LIVE_SHARES), None);
    assert_eq!(c.pool_info().total_shares.0, 0, "all of them is fine");
}

// ======================================================== round-3 audit (26 Oct): the proofs, inverted

/// O18: the day-long window follows every pending proposal's house stake, not one market's, and a day's
/// new markets may stake at most a quarter of the pool. The split that drained 1,000 NEAR to ~350 in
/// three hours (nine markets just under a tenth each, each with a two-hour window) no longer works.
#[test]
fn r3_split_markets_no_longer_dodge_the_day_window() {
    let mut c = setup();
    ctx(admin(), 980 * NEAR, T0);
    c.fund();
    // 140 ln 2 ≈ 97 NEAR a market, each just under a tenth of the pool
    let mut ids = vec![];
    for k in 0..2 {
        ctx(brain(), 0, T0);
        ids.push(c.create_tournament_market(format!("X{}", k), vec!["1".into(), "2".into()], U64(T0 + HOUR), U128(140 * NEAR), None).0);
    }
    for (k, id) in ids.iter().enumerate() {
        ctx(bob(), 500 * NEAR, T0 + 1_000_000_000 + k as u64);
        c.buy_shares(U64(*id), 1, U128(500 * NEAR), U128(500 * NEAR));
    }
    // the first proposal stakes 9.7% of the pool: two hours. The second brings the pending total to 19.4%: a day
    ctx(brain(), 0, T0 + HOUR);
    c.resolve_tournament(U64(ids[0]), "1".into());
    assert_eq!(c.get_market(U64(ids[0])).unwrap().final_at.unwrap().0, T0 + 3 * HOUR);
    ctx(brain(), 0, T0 + HOUR);
    c.resolve_tournament(U64(ids[1]), "1".into());
    assert_eq!(c.get_market(U64(ids[1])).unwrap().final_at.unwrap().0, T0 + 25 * HOUR, "the total pending stake is over a tenth");
    assert!(c.pending_house_stake().0 > 190 * NEAR);
    ctx(alice(), 0, T0 + 3 * HOUR);
    c.finalize(U64(ids[0]));
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 3 * HOUR); c.finalize(U64(ids[1])); }), "the second waits its day");
    ctx(alice(), 0, T0 + 25 * HOUR);
    c.finalize(U64(ids[1]));
    assert_eq!(c.pending_house_stake().0, 0, "every ended proposal is taken off the total");
    // the next day the third opens; with nothing else pending it gets two hours again
    ctx(brain(), 0, T0 + 26 * HOUR);
    let id = c.create_tournament_market("X2".into(), vec!["1".into(), "2".into()], U64(T0 + 27 * HOUR), U128(140 * NEAR), None).0;
    ctx(brain(), 0, T0 + 27 * HOUR);
    c.resolve_tournament(U64(id), "1".into());
    assert_eq!(c.get_market(U64(id)).unwrap().final_at.unwrap().0, T0 + 29 * HOUR);
}

/// O18 and O21: at most 30 new markets a UTC day and 100 open at once, each staking at least 0.05 NEAR.
#[test]
fn r3_markets_per_day_and_open_markets_are_capped() {
    let mut c = setup();
    let open = |c: &mut Contract, k: u32, ts: u64| { ctx(brain(), 0, ts); c.create_tournament_market(format!("W{}", k), vec!["1".into(), "2".into()], U64(T0 + 200 * HOUR), U128(NEAR / 10), None).0 };
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_tournament_market("tiny".into(), vec!["1".into(), "2".into()], U64(T0 + 200 * HOUR), U128(7 * NEAR / 100), None); }), "0.07 ln 2 = 0.0485 is under 0.05 NEAR");
    let mut k = 0;
    for _ in 0..30 {
        open(&mut c, k, T0);
        k += 1;
    }
    assert!(panics(&mut c, |c| { open(c, 999, T0 + 1); }), "the 31st market of the day");
    // later days, up to 100 open
    for day in 1..=3u64 {
        let n = if day == 3 { 10 } else { 30 };
        for _ in 0..n {
            open(&mut c, k, T0 + day * 24 * HOUR);
            k += 1;
        }
    }
    assert_eq!(c.open_market_ids().len(), 100);
    assert!(panics(&mut c, |c| { open(c, 998, T0 + 3 * 24 * HOUR + 1); }), "the 101st open market");
}

/// O19: a guardian hold the admin does not settle within three days voids the market; the held (wrong)
/// result never stands.
#[test]
fn r3_a_lapsed_guardian_hold_voids_instead_of_paying_the_wrong_result() {
    let mut c = setup();
    ctx(admin(), 980 * NEAR, T0);
    c.fund();
    ctx(brain(), 0, T0);
    let id = c.create_tournament_market("G".into(), vec!["1".into(), "2".into()], U64(T0 + HOUR), U128(100 * NEAR), None).0;
    ctx(bob(), 300 * NEAR, T0 + 1);
    let paid = c.buy_shares(U64(id), 1, U128(300 * NEAR), U128(300 * NEAR)).paid_in.0;
    let before = c.pool_info().value.0;
    ctx(brain(), 0, T0 + HOUR);
    c.resolve_tournament(U64(id), "2".into()); // the stolen key proposes bob's side
    ctx(admin(), 1, T0 + 2 * HOUR);
    c.guardian_flag(U64(id), "brain key alert".into());
    // the admin is away for three days: bob calls void_stale, and the market is void
    ctx(bob(), 0, T0 + HOUR + 3 * 24 * HOUR);
    c.void_stale(U64(id));
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner), (Status::Void, None));
    let got = c.position(U64(id), bob()).unwrap().claimable.0;
    assert!(got <= paid, "bob gets back no more than he paid: {} of {}", got, paid);
    assert!(c.pool_info().value.0 + 10 * MICRO >= before, "the pool keeps its money");
    assert_eq!(c.pending_house_stake().0, 0);
}

/// O18: the guardian pauses a market before its close. Trading stops, a result proposed later is held
/// from the start, and only the admin ends it (settle_flagged or guardian_void).
#[test]
fn r3_the_guardian_pauses_a_market_and_holds_any_result() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = duel_market(&mut c, NEAR);
    buy(&mut c, bob(), id, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { ctx(admin(), 0, T0 + 2); c.guardian_pause(U64(id), "x".into()); }), "1 yoctoNEAR attached");
    assert!(panics(&mut c, |c| { ctx(alice(), 1, T0 + 2); c.guardian_pause(U64(id), "x".into()); }), "the admin only");
    ctx(admin(), 1, T0 + 2);
    c.guardian_pause(U64(id), "brain key alert".into());
    assert!(c.get_market(U64(id)).unwrap().guardian_paused);
    assert!(panics(&mut c, |c| { buy(c, alice(), id, 1, NEAR, T0 + 3); }), "no buying");
    let sh = c.position(U64(id), bob()).unwrap().shares[0];
    assert!(panics(&mut c, |c| { ctx(bob(), 0, T0 + 3); let _ = c.sell(U64(id), 0, sh, U128(0)); }), "no selling");
    // the arena's result comes in after the bell: it is proposed, held for the admin
    sealed(&mut c, id);
    ctx(alice(), 0, T0 + 2 * HOUR + 1);
    c.settle_from_duel(U64(id), Some(Some(settled("A", &H[..64]))));
    let p = c.proposal(U64(id)).unwrap();
    assert_eq!((p.flagged_by, p.outcome), (Some(admin()), Some(0)));
    assert!(c.get_market(U64(id)).unwrap().final_at.is_none());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 40 * HOUR); c.finalize(U64(id)); }), "a held result is never finalised");
    ctx(admin(), 1, T0 + 40 * HOUR);
    c.settle_flagged(U64(id), Some(0));
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!((m.status, m.winner, m.guardian_paused), (Status::Resolved, Some(0), false));

    // a paused market with nothing proposed is voided by the admin; one not paused can't be
    ctx(brain(), 0, T0 + 41 * HOUR);
    let id = c.create_season_market("S1".into(), vec!["1".into(), "2".into()], U64(T0 + 100 * HOUR), U128(NEAR), None).0;
    buy(&mut c, bob(), id, 1, NEAR, T0 + 41 * HOUR);
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 42 * HOUR); c.guardian_void(U64(id)); }), "pause it first");
    ctx(admin(), 1, T0 + 42 * HOUR);
    c.guardian_pause(U64(id), "x".into());
    ctx(admin(), 1, T0 + 42 * HOUR);
    c.guardian_void(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
    assert!(c.position(U64(id), bob()).unwrap().claimable.0 > 0);
}

/// O18: a pause also holds a proposal whose window has run out but which nobody has finalised yet.
#[test]
fn r3_a_pause_holds_a_proposal_not_yet_final() {
    let mut c = setup();
    let id = proposed_riddle(&mut c);
    ctx(admin(), 1, T0 + 5 * HOUR); // the two-hour window is over, nobody finalised
    c.guardian_pause(U64(id), "x".into());
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 5 * HOUR); c.finalize(U64(id)); }), "held");
    ctx(admin(), 1, T0 + 6 * HOUR);
    c.guardian_void(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
    assert_eq!(c.pending_house_stake().0, 0);
}

/// O20: a duel market opens only on a duel the arena has yet to fight, between the two pets named;
/// a duel the arena reports settled before the market closed voids it.
#[test]
fn r3_a_duel_market_cannot_open_on_a_settled_duel() {
    let mut c = setup();
    upgrade7(&mut c);
    let rec = |status: &str, a: &str, b: &str| Some(Some(serde_json::json!({ "id": 31, "pet_a": a, "pet_b": b, "status": status })));
    let try_open = |c: &mut Contract, d: Option<Option<Value>>| {
        ctx(env::current_account_id(), 0, T0);
        c.open_duel_market(U64(31), "3".into(), "1".into(), U64(T0 + HOUR), U128(NEAR), vec![], d);
    };
    // the round-3 proof: the record was already on the arena before the market existed
    assert!(panics(&mut c, |c| try_open(c, Some(Some(settled("A", &H[..64]))))), "already settled");
    assert!(panics(&mut c, |c| try_open(c, rec("cancelled", "3", "1"))), "cancelled");
    assert!(panics(&mut c, |c| try_open(c, rec("open", "1", "3"))), "other pets (or order)");
    assert!(panics(&mut c, |c| try_open(c, Some(None))), "no such duel");
    assert!(panics(&mut c, |c| try_open(c, None)), "the arena did not answer");
    assert!(c.open_market_ids().is_empty(), "nothing opened, nothing reserved");
    try_open(&mut c, rec("open", "3", "1"));
    let id = c.open_market_ids()[0].0;
    // an arena that reports when it settled: a settlement before the close voids
    sealed(&mut c, id);
    let mut early = settled("A", &H[..64]);
    early["settled_at"] = serde_json::json!(T0 + HOUR / 2);
    ctx(alice(), 0, T0 + HOUR + 1);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(early))), "void: the duel was settled before the market closed");
}

/// O23: one account's storage in one market (fills, last trade, position, index) is covered by what it
/// pays: the per-market charge and, on its first trade anywhere, the one-off account charge.
#[test]
fn r3_fill_storage_is_covered_by_the_account_charge() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = duel_market(&mut c, NEAR);
    for k in 0..61u64 {
        buy(&mut c, alice(), id, 1, NEAR / 50, T0 + 10 + k);
    }
    let who: AccountId = "a-sixty-four-character-implicit-account-name-xxxxxxxxxxxxxxxxxxx".parse().unwrap();
    // a first trade must cover both charges (0.01 NEAR) and buy something
    assert!(panics(&mut c, |c| { ctx(who.clone(), NEAR / 100, T0 + 99); c.buy(U64(id), 0, U128(0)); }), "0.01 NEAR doesn't cover a first trade");
    let treasury = c.book().treasury.0;
    ctx(who.clone(), NEAR / 20, T0 + 100);
    let s0 = env::storage_usage();
    let first = c.buy(U64(id), 0, U128(0));
    assert_eq!(first.paid_in.0, NEAR / 20 - ACCOUNT_STORAGE, "the account charge is not the market's money (a void never refunds it)");
    assert!(c.book().treasury.0 - treasury < MICRO, "nor the treasury's");
    for _ in 0..12 {
        let sh = c.position(U64(id), who.clone()).unwrap().shares[0].0;
        let _ = c.sell(U64(id), 0, U128(sh), U128(0));
        c.buy(U64(id), 0, U128(0)); // (the same context: a new one would reset the storage counter)
    }
    let bytes = env::storage_usage() - s0;
    let cost = bytes as u128 * env::storage_byte_cost().as_yoctonear();
    println!("O23 one account, 25 trades in one market: {} bytes = {} milliNEAR; charged {} milliNEAR", bytes, cost / (NEAR / 1000), (storage_charge(id) + ACCOUNT_STORAGE) / (NEAR / 1000));
    assert!(cost <= storage_charge(id) + ACCOUNT_STORAGE, "{} bytes cost {} milliNEAR", bytes, cost / (NEAR / 1000));
    // the quote for that account knows it pays no charge any more; for a new one, both
    let q_old = c.quote_buy(U64(id), 0, U128(NEAR / 10), Some(who.clone())).shares.0;
    let q_new = c.quote_buy(U64(id), 0, U128(NEAR / 10), Some("new.near".parse().unwrap())).shares.0;
    assert!(q_old > q_new);
}

/// O22: the admin's plain `withdraw` takes 1 yoctoNEAR like `withdraw_pool`; anyone else needs none.
#[test]
fn r3_the_admins_withdraw_takes_one_yocto() {
    let mut c = setup();
    let shares = c.backer(admin()).unwrap().shares.0 / 2;
    assert!(panics(&mut c, |c| { ctx(admin(), 0, T0 + 2 * HOUR); let _ = c.withdraw(U128(shares), None); }), "no yocto, no withdraw");
    ctx(admin(), 1, T0 + 2 * HOUR);
    let _ = c.withdraw(U128(shares), None);
    assert_eq!(c.backer(admin()).unwrap().shares.0, shares);
    deposit(&mut c, alice(), 2 * NEAR, T0);
    let s = shares_of(&c, alice());
    assert!(panics(&mut c, |c| { ctx(alice(), NEAR, T0 + 2 * HOUR); let _ = c.withdraw(U128(s), None); }), "a backer attaches nothing");
    ctx(alice(), 0, T0 + 2 * HOUR);
    let _ = c.withdraw(U128(s), None);
}

/// O18: the admin replaces the brain, 1 yoctoNEAR attached, effective a day later; until then the old
/// brain acts, after it only the new one, and the new one is barred from every market.
#[test]
fn r3_the_brain_is_replaced_after_a_day() {
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    let next: AccountId = "brain-2.near".parse().unwrap();
    assert!(panics(&mut c, |c| { ctx(admin(), 0, T0); c.set_brain("brain-2.near".parse().unwrap()); }), "1 yoctoNEAR attached");
    assert!(panics(&mut c, |c| { ctx(brain(), 1, T0); c.set_brain("brain-2.near".parse().unwrap()); }), "the admin only");
    ctx(admin(), 1, T0);
    c.set_brain(next.clone());
    assert_eq!(c.brain_pending().unwrap(), (next.clone(), U64(T0 + 24 * HOUR)));
    assert_eq!(c.get_config().brain, brain(), "not yet");
    ctx(brain(), 0, T0 + HOUR);
    c.clarify(U64(id), "still the old brain".into());
    // a day on: the old key is refused, the new one works and is barred from trading
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0 + 24 * HOUR); c.clarify(U64(id), "old".into()); }), "the old brain is out");
    ctx(next.clone(), 0, T0 + 24 * HOUR);
    c.create_season_market("S1".into(), vec!["1".into(), "2".into()], U64(T0 + 100 * HOUR), U128(NEAR), None);
    assert_eq!(c.get_config().brain, next);
    assert!(!c.can_buy(id, 0, NEAR, &next), "the new brain can't trade a market opened before it");
}

/// O24: a referee question with a key given twice is refused: the model would read both replies, while
/// serde keeps only the last.
#[test]
fn r3_a_question_with_a_duplicate_key_is_refused() {
    let req: Value = serde_json::from_str(&yes().request_text).unwrap();
    let q = req["messages"][1]["content"].as_str().unwrap().to_string();
    assert_eq!(referee::check_question(&q, "odds.near:1", &candle()), Ok(()));
    let end = q.rfind('}').unwrap();
    let doubled = format!("{},\"reply\":\"a snowman\"}}", &q[..end]);
    assert!(serde_json::from_str::<Value>(&doubled).is_ok(), "still valid JSON to serde");
    assert!(referee::check_question(&doubled, "odds.near:1", &candle()).is_err());
}
