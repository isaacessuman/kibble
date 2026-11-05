//! QA scenarios: can a participant always buy, sell, claim and get void refunds without getting
//! stuck or short-changed? A child of `tests`, so it reuses its helpers (setup, ctx, buy, ...).
use super::*;
use near_sdk::mock::MockAction;
use near_sdk::test_utils::get_created_receipts;

const MILLI: u128 = NEAR / 1000;

/// ctx with a contract balance large enough for whale-sized payouts (the shared ctx gives 10,000 NEAR).
fn ctx_rich(who: AccountId, deposit: u128, ts: u64) {
    let mut b = VMContextBuilder::new();
    b.current_account_id("odds.near".parse().unwrap()).predecessor_account_id(who.clone()).signer_account_id(who)
        .attached_deposit(NearToken::from_yoctonear(deposit)).account_balance(NearToken::from_yoctonear(10_000_000_000 * NEAR)).block_timestamp(ts);
    testing_env!(b.build());
}

fn acct(s: &str) -> AccountId { s.parse().unwrap() }

/// NEAR sent to `who` by receipts created in the current context (the last call).
fn sent_to(who: &AccountId) -> u128 {
    get_created_receipts()
        .iter()
        .filter(|r| &r.receiver_id == who)
        .flat_map(|r| r.actions.iter())
        .map(|a| match a { MockAction::Transfer { deposit, .. } => deposit.as_yoctonear(), _ => 0 })
        .sum()
}

/// Run `f`; on a panic, return its message.
fn panic_msg<F: FnOnce(&mut Contract)>(c: &mut Contract, f: F) -> Option<String> {
    let mut taken = std::mem::replace(c, blank());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut taken)));
    *c = taken;
    r.err().map(|e| {
        e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_else(|| "<non-string panic>".into())
    })
}

fn is_arith(msg: &str) -> bool {
    msg.contains("overflow") || msg.contains("underflow") || msg.contains("divide by zero") || msg.contains("attempt to")
        || msg.contains("exp of a positive") || msg.contains("ln of a non-positive") || msg.contains("more shares than the market holds")
        || msg.contains("index out of bounds")
}

/// A market with `n` outcomes and liquidity `b` (yocto), closing at T0 + 2h: a duel for n = 2, else a
/// tournament over pets "1".."n".
fn market(c: &mut Contract, n: usize, b: u128) -> u64 {
    ctx(brain(), 0, T0);
    if n == 2 {
        let d = 1000 + c.next_id;
        return open_duel(c, U64(d), "3".into(), "1".into(), U64(T0 + 2 * HOUR), U128(b), vec![owner_a()]);
    }
    let week = format!("Q{}", c.next_id);
    c.create_tournament_market(week, (1..=n).map(|i| i.to_string()).collect(), U64(T0 + 2 * HOUR), U128(b), Some(vec![owner_a()]), None, None, None, None, None).0
}

/// The smallest b (yocto, whole micro) a 16-outcome market may have: b ln 16 >= MIN_RESERVE.
fn b_min16() -> u128 { ((MIN_RESERVE / MICRO) * FP as u128 / lmsr::ln_fp(16 * FP) as u128 + 1) * MICRO }

fn pos(c: &Contract, id: u64, who: &AccountId) -> PositionView { c.position(U64(id), who.clone()).unwrap() }

/// Sell `who`'s whole holding of `o`; returns the NEAR sent back.
fn sell_all(c: &mut Contract, id: u64, who: &AccountId, o: u8, ts: u64) -> u128 {
    let sh = pos(c, id, who).shares[o as usize].0;
    ctx(who.clone(), 0, ts);
    let _ = c.sell(U64(id), o, U128(sh), U128(0));
    sent_to(who)
}

fn guardian_void_now(c: &mut Contract, id: u64, ts: u64) {
    ctx(admin(), 1, ts);
    c.guardian_pause(U64(id), "qa".into());
    ctx(admin(), 1, ts);
    rule_now(c, id, None);
    c.guardian_void(U64(id));
}

/// Claim for `who`; returns what was paid (panics surface as None).
fn try_claim(c: &mut Contract, id: u64, who: &AccountId, ts: u64) -> Result<u128, String> {
    let w = who.clone();
    let mut got = 0;
    match panic_msg(c, |c| { ctx(w.clone(), 0, ts); let _ = c.claim(U64(id)); got = sent_to(&w); }) {
        None => Ok(got),
        Some(m) => Err(m),
    }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
    fn below(&mut self, n: u64) -> u64 { self.next() % n }
}

// ===================================================================== 1. buy then sell it all back

#[test]
fn qa1_buy_then_sell_the_whole_position_back() {
    let olds = [alice(), bob(), carol(), victim()];
    for v7 in [false, true] {
        for &n in &[2usize, 3, 12, 16] {
            let mut c = setup();
            if v7 { upgrade7(&mut c); }
            let id = market(&mut c, n, NEAR);
            let mut ts = T0 + 10;
            for (k, &amt) in [NEAR / 100, NEAR / 20, NEAR, 10 * NEAR].iter().enumerate() {
                for fresh in [false, true] {
                    let who = if fresh { acct(&format!("new{}-{}-{}.near", v7 as u8, n, k)) } else { olds[k].clone() };
                    let o = (k % n) as u8;
                    let due = c.storage_due(id, &who);
                    ts += 1;
                    let r = panic_msg(&mut c, |c| { buy(c, who.clone(), id, o, amt, ts); });
                    if amt <= due {
                        assert!(r.is_some(), "a buy not covering its storage must be refused");
                        println!("QA1 v7={} n={:2} amt={:>6} mN fresh={} -> refused cleanly ({}): storage due {} mN", v7, n, amt / MILLI, fresh, r.unwrap(), due / MILLI);
                        continue;
                    }
                    assert!(r.is_none(), "v7={} n={} amt={} fresh={}: buy refused: {:?}", v7, n, amt, fresh, r);
                    let p = pos(&c, id, &who);
                    ts += 1;
                    let w = who.clone();
                    let mut got = 0;
                    let r = panic_msg(&mut c, |c| { got = sell_all(c, id, &w, o, ts); });
                    assert!(r.is_none(), "v7={} n={} amt={} fresh={}: whole sell refused: {:?}", v7, n, amt, fresh, r);
                    let after = pos(&c, id, &who);
                    assert!(after.shares.iter().all(|s| s.0 == 0), "shares left after a whole sell");
                    assert!(got <= amt && got <= p.paid_in.0, "proceeds {} > paid {}", got, amt);
                    assert_eq!(after.taken_out.0, got);
                    println!("QA1 v7={} n={:2} amt={:>6} mN fresh={:5} shares={:>10} µ got back {:>9} µN ({:.2}% lost)", v7, n, amt / MILLI, fresh, p.shares[o as usize].0 / MICRO, got / MICRO, 100.0 * (amt - got) as f64 / amt as f64);
                }
            }
        }
    }
}

// ===================================================================== 2. partial sells, tiny remainders

#[test]
fn qa2_partial_sells_down_to_tiny_remainders_can_always_exit() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    let mut ts = T0 + 2;
    // halve until a partial sell is refused (under 0.001 NEAR), then the remainder goes whole
    let mut refused = None;
    loop {
        let sh = pos(&c, id, &alice()).shares[1].0;
        let half = (sh / 2 / MICRO) * MICRO;
        if half == 0 { break; }
        ts += 1;
        let r = panic_msg(&mut c, |c| { ctx(alice(), 0, ts); let _ = c.sell(U64(id), 1, U128(half), U128(0)); });
        if let Some(m) = r {
            assert!(m.contains("whole position"), "unexpected refusal: {}", m);
            refused = Some(sh);
            break;
        }
    }
    let rem = refused.expect("a tiny partial sell should be refused");
    println!("QA2 partial sell refused with {} µshares left; selling the whole remainder", rem / MICRO);
    ts += 1;
    let got = sell_all(&mut c, id, &alice(), 1, ts);
    assert_eq!(pos(&c, id, &alice()).shares[1].0, 0);
    println!("QA2 remainder of {} µshares sold for {} yocto", rem / MICRO, got);

    // leave exactly 1 micro-share, then exit it
    buy(&mut c, bob(), id, 2, NEAR / 10, ts + 1);
    let sh = pos(&c, id, &bob()).shares[2].0;
    ctx(bob(), 0, ts + 2);
    let _ = c.sell(U64(id), 2, U128(sh - MICRO), U128(0));
    assert_eq!(pos(&c, id, &bob()).shares[2].0, MICRO);
    let got = sell_all(&mut c, id, &bob(), 2, ts + 3);
    assert_eq!(pos(&c, id, &bob()).shares[2].0, 0);
    println!("QA2 1 µshare exited for {} yocto", got);

    // random partial sell sizes: every remainder must be exit-able
    let mut rng = Rng(0x9e3779b97f4a7c15);
    for round in 0..30u64 {
        let who = acct(&format!("p{}.near", round));
        let t = ts + 10 + round * 20;
        buy(&mut c, who.clone(), id, 0, NEAR / 50 + rng.below(NEAR as u64 / 2) as u128, t);
        for step in 0..5 {
            let sh = pos(&c, id, &who).shares[0].0 / MICRO;
            if sh == 0 { break; }
            let part = 1 + rng.below(sh as u64) as u128;
            let _ = panic_msg(&mut c, |c| { ctx(who.clone(), 0, t + 1 + step); let _ = c.sell(U64(id), 0, U128(part * MICRO), U128(0)); });
        }
        let r = panic_msg(&mut c, |c| { sell_all(c, id, &who, 0, t + 10); });
        assert!(r.is_none(), "round {}: the remainder could not be exited: {:?}", round, r);
        assert_eq!(pos(&c, id, &who).shares[0].0, 0);
    }
}

// ===================================================================== 3. buy_shares

#[test]
fn qa3_buy_shares_refunds_change_and_refusals_keep_nothing() {
    for fresh in [false, true] {
        let mut c = setup();
        upgrade7(&mut c);
        let id = market(&mut c, 2, NEAR);
        let who = if fresh { acct("fresh-bs.near") } else { alice() };
        let one = NEAR; // one whole share
        let q = c.quote_buy_shares(U64(id), 0, U128(one), who.clone());
        let total = q.near.0;
        let acct_charge = if fresh { ACCOUNT_STORAGE } else { 0 };
        // refusals: price limit, not enough attached; nothing changes
        let m0 = c.get_market(U64(id)).unwrap();
        let r = panic_msg(&mut c, |c| { ctx(who.clone(), 2 * NEAR, T0 + 1); c.buy_shares(U64(id), 0, U128(one), U128(total - 1), None); });
        assert!(r.as_deref().is_some_and(|m| m.contains("price moved")), "{:?}", r);
        let r = panic_msg(&mut c, |c| { ctx(who.clone(), total - 1, T0 + 1); c.buy_shares(U64(id), 0, U128(one), U128(total), None); });
        assert!(r.as_deref().is_some_and(|m| m.contains("Attach enough")), "{:?}", r);
        let r = panic_msg(&mut c, |c| { ctx(who.clone(), NEAR / 100, T0 + 1); c.buy_shares(U64(id), 0, U128(MICRO), U128(NEAR), None); });
        println!("QA3 fresh={} 1 µshare with 0.01 attached: {:?}", fresh, r);
        assert!(c.position(U64(id), who.clone()).is_none(), "a refused buy_shares left a position");
        assert_eq!(c.get_market(U64(id)).unwrap().shares, m0.shares, "a refused buy_shares moved the market");
        // a good one with 2 NEAR attached: exactly 1 share, change back
        ctx(who.clone(), 2 * NEAR, T0 + 2);
        let v = c.buy_shares(U64(id), 0, U128(one), U128(total), None);
        let change = sent_to(&who);
        assert_eq!(v.shares[0].0, one);
        assert_eq!(change, 2 * NEAR - total, "change refunded");
        assert_eq!(v.paid_in.0, total - acct_charge, "paid_in = what was kept (less the account charge)");
        // exactly enough attached: no refund receipt
        let q2 = c.quote_buy_shares(U64(id), 1, U128(one / 2), who.clone());
        ctx(who.clone(), q2.near.0, T0 + 3);
        c.buy_shares(U64(id), 1, U128(one / 2), U128(q2.near.0), None);
        assert_eq!(sent_to(&who), 0);
        // the cost charged equals the quote, and the treasury got no rounding from it
        println!("QA3 fresh={} 1 share cost {} µN (fee {} µN), change {} µN", fresh, total / MICRO, q.fee.0 / MICRO, change / MICRO);
    }
    // a buy by amount with min_shares too high is refused, nothing kept
    let mut c = setup();
    let id = market(&mut c, 2, NEAR);
    let q = c.quote_buy(U64(id), 0, U128(NEAR), Some(alice()));
    let r = panic_msg(&mut c, |c| { ctx(alice(), NEAR, T0 + 1); c.buy(U64(id), 0, U128(q.shares.0 + MICRO), None); });
    assert!(r.is_some());
    assert!(c.position(U64(id), alice()).is_none());
    ctx(alice(), NEAR, T0 + 1);
    let v = c.buy(U64(id), 0, U128(q.shares.0), None);
    assert_eq!(v.shares[0].0, q.shares.0, "quote_buy matches buy");
}

// ===================================================================== 4. first trade charges, minBuy

#[test]
fn qa4_first_trade_charges_and_ui_min_buy() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    // 0.011 by a brand-new account: 0.004 account + 0.006 position = 0.010 of storage
    let n1 = acct("newcomer-1.near");
    assert_eq!(c.storage_due(id, &n1), 10 * MILLI);
    let v = buy(&mut c, n1.clone(), id, 0, 11 * MILLI, T0 + 1);
    assert!(v.shares[0].0 > 0);
    assert_eq!(v.paid_in.0, 7 * MILLI);
    println!("QA4 0.011 first buy: {} µshares, paid_in {} µN, void refund would be {} µN, sells back for {} µN", v.shares[0].0 / MICRO, v.paid_in.0 / MICRO, v.claimable.0 / MICRO, v.value_now.0 / MICRO);
    let got = sell_all(&mut c, id, &n1, 0, T0 + 2);
    println!("QA4 0.011 first buy sold back whole for {} µN", got / MICRO);
    // 0.01 by a brand-new account: refused cleanly
    let n2 = acct("newcomer-2.near");
    let r = panic_msg(&mut c, |c| { buy(c, n2.clone(), id, 0, 10 * MILLI, T0 + 3); });
    println!("QA4 0.010 first buy: {:?}", r);
    assert!(r.as_deref().is_some_and(|m| m.contains("You can't buy here")));
    assert!(c.position(U64(id), n2.clone()).is_none());
    // UI minBuy = max(0.01, storage + 0.002), for every storage case, at even odds and at extreme prices
    let whale = acct("whale.near");
    for (label, prep) in [("even", 0u128), ("skewed", 6 * NEAR)] {
        let mut c = setup();
        upgrade7(&mut c);
        let id = market(&mut c, 16, NEAR / 50); // 16 outcomes, near-minimum b (reserve ~0.055)
        let id2 = market(&mut c, 2, NEAR);
        if prep > 0 {
            buy(&mut c, whale.clone(), id, 0, prep, T0 + 1);
            buy(&mut c, whale.clone(), id2, 0, prep, T0 + 1);
        }
        for (mid, o) in [(id, 0u8), (id, 5u8), (id2, 0), (id2, 1)] {
            let p = c.get_market(U64(mid)).unwrap().prices[o as usize];
            let brand_new = acct(&format!("mb-new-{}-{}-{}.near", label, mid, o));
            let old_new_pos = [alice(), bob()][(o % 2) as usize].clone();
            for (case, who) in [("new account", brand_new.clone()), ("old account, new position", old_new_pos.clone()), ("existing position", old_new_pos.clone())] {
                let due = c.storage_due(mid, &who);
                let min_buy = (10 * MILLI).max(due + 2 * MILLI);
                let r = panic_msg(&mut c, |c| { buy(c, who.clone(), mid, o, min_buy, T0 + 5); });
                println!("QA4 {} market {} outcome {} price {:>7} ppm, {:26}: storage {} mN, minBuy {} mN -> {}", label, mid, o, p, case, due / MILLI, min_buy / MILLI, r.clone().unwrap_or("ok".into()));
                assert!(r.is_none(), "minBuy refused: {:?}", r);
            }
        }
    }
}

// ===================================================================== 5. claims and voids

#[test]
fn qa5a_winners_claim_exactly_shares_losers_nothing_no_double_claim() {
    // pre-upgrade-7 duel: settles at once
    let mut c = setup();
    let id = duel_market(&mut c, NEAR);
    let a = buy(&mut c, alice(), id, 1, NEAR, T0 + 1);
    let a2 = buy(&mut c, alice(), id, 1, NEAR / 3, T0 + 2);
    buy(&mut c, bob(), id, 0, 2 * NEAR, T0 + 3);
    let k = buy(&mut c, carol(), id, 1, 3 * NEAR, T0 + 4);
    let _ = a;
    sealed(&mut c, id);
    ctx(admin(), 0, T0 + 3 * HOUR);
    assert_eq!(c.settle_from_duel(U64(id), Some(Some(settled("B", &H[..64])))), "resolved");
    assert_eq!(try_claim(&mut c, id, &alice(), T0 + 4 * HOUR), Ok(a2.shares[1].0));
    assert_eq!(try_claim(&mut c, id, &carol(), T0 + 4 * HOUR), Ok(k.shares[1].0));
    assert!(try_claim(&mut c, id, &alice(), T0 + 4 * HOUR).is_err(), "double claim");
    let e = try_claim(&mut c, id, &bob(), T0 + 4 * HOUR).unwrap_err();
    assert!(e.contains("Nothing to claim"), "{}", e);
    println!("QA5a owed left after all winners claimed: {} yocto", c.markets.get(&id).unwrap().owed);
    assert_eq!(c.markets.get(&id).unwrap().owed, 0);
    // v7 tournament: propose, window, finalize, claim
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    let a = buy(&mut c, alice(), id, 2, NEAR, T0 + 1);
    buy(&mut c, bob(), id, 0, NEAR, T0 + 2);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), "3".into());
    let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
    ctx(bob(), 0, end);
    c.finalize(U64(id));
    assert_eq!(try_claim(&mut c, id, &alice(), end + 1), Ok(a.shares[2].0));
}

#[test]
fn qa5b_guardian_void_refunds_basis() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    let a = buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    let b = buy(&mut c, bob(), id, 2, NEAR / 2, T0 + 2);
    let n = acct("void-newbie.near");
    let nb = buy(&mut c, n.clone(), id, 1, 11 * MILLI, T0 + 3);
    guardian_void_now(&mut c, id, T0 + 4);
    let sc = POSITION_STORAGE_V7;
    assert_eq!(try_claim(&mut c, id, &alice(), T0 + 5), Ok(a.paid_in.0 - sc));
    assert_eq!(try_claim(&mut c, id, &bob(), T0 + 5), Ok(b.paid_in.0 - sc));
    assert_eq!(try_claim(&mut c, id, &n, T0 + 5), Ok(nb.paid_in.0 - sc));
    println!("QA5b newcomer paid 11 mN, void refund {} µN (0.004 account + 0.006 position storage kept)", (nb.paid_in.0 - sc) / MICRO);
    assert!(try_claim(&mut c, id, &alice(), T0 + 6).is_err(), "double claim");
}

#[test]
fn qa5c_void_after_profitable_sells_is_pro_rata_and_positive() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    buy(&mut c, bob(), id, 0, 3 * NEAR, T0 + 2);
    // alice sells everything at a profit (bob's buy moved her outcome to 0.99)
    let paid = pos(&c, id, &alice()).paid_in.0;
    let got = sell_all(&mut c, id, &alice(), 0, T0 + 3);
    assert!(got > paid, "the scenario needs a profitable seller");
    buy(&mut c, carol(), id, 1, NEAR / 2, T0 + 4);
    let small = acct("small.near");
    buy(&mut c, small.clone(), id, 1, 12 * MILLI, T0 + 5);
    println!("QA5c alice paid {} µN, sold for {} µN (profit {} µN)", paid / MICRO, got / MICRO, (got as i128 - paid as i128) / MICRO as i128);
    // bob sells half
    let sh = pos(&c, id, &bob()).shares[0].0 / 2 / MICRO * MICRO;
    ctx(bob(), 0, T0 + 6);
    let _ = c.sell(U64(id), 0, U128(sh), U128(0));
    guardian_void_now(&mut c, id, T0 + 7);
    let (pot, total) = *LookupMap::<u64, (u128, u128)>::new(Key::VoidPot).get(&id).unwrap();
    println!("QA5c void pot {} µN vs basis {} µN: pro-rata {:.4}", pot / MICRO, total / MICRO, pot as f64 / total as f64);
    let mut paid_out = 0;
    for who in [alice(), bob(), carol(), small.clone()] {
        let p = c.markets.get(&id).map(|_| c.positions.get(&(id, who.clone())).cloned().unwrap()).unwrap();
        let basis = void_basis(&p, POSITION_STORAGE_V7);
        let r = try_claim(&mut c, id, &who, T0 + 8);
        println!("QA5c {:12} basis {:>9} µN -> claim {:?}", who.as_str(), basis / MICRO, r.as_ref().map(|x| x / MICRO));
        if basis >= MICRO {
            assert!(r.as_ref().is_ok_and(|x| *x > 0), "{} has basis {} but gets {:?}", who, basis, r);
            paid_out += r.unwrap();
        } else {
            assert!(r.is_err());
        }
    }
    let left = c.markets.get(&id).unwrap().owed;
    println!("QA5c paid out {} µN, dust left {} yocto", paid_out / MICRO, left);
    assert!(left <= 3 * (c.markets.get(&id).unwrap().trades as u128 + 1) * MICRO);
}

/// Random trading by many accounts, then each ending: every winner is paid in full, every positive
/// void basis gets a positive refund, and the market never runs out before the last claim.
#[test]
fn qa5d_fuzz_every_ending_pays_everyone() {
    for seed in 1..=12u64 {
        for ending in 0..4u8 {
            let mut rng = Rng(seed * 7919 + ending as u64);
            let mut c = setup();
            upgrade7(&mut c);
            let n = 3;
            let id = market(&mut c, n, NEAR / 2 + rng.below(2 * NEAR as u64) as u128);
            let people: Vec<AccountId> = (0..8).map(|i| acct(&format!("f{}-{}.near", seed, i))).collect();
            for t in 0..60u64 {
                let who = people[rng.below(8) as usize].clone();
                let o = rng.below(n as u64) as u8;
                let ts = T0 + 10 + t;
                if rng.below(3) == 0 {
                    if let Some(p) = c.position(U64(id), who.clone()) {
                        let sh = p.shares[o as usize].0 / MICRO;
                        if sh > 0 {
                            let part = if rng.below(3) == 0 { sh } else { 1 + rng.below(sh as u64) as u128 };
                            let _ = panic_msg(&mut c, |c| { ctx(who.clone(), 0, ts); let _ = c.sell(U64(id), o, U128(part * MICRO), U128(0)); });
                            continue;
                        }
                    }
                }
                let amt = [12 * MILLI, 50 * MILLI, NEAR / 3, NEAR, 4 * NEAR][rng.below(5) as usize];
                let r = panic_msg(&mut c, |c| { buy(c, who.clone(), id, o, amt, ts); });
                assert!(r.is_none(), "buy refused: {:?}", r);
            }
            let ts = T0 + 3 * HOUR;
            if ending < 3 {
                ctx(brain(), 0, T0 + 2 * HOUR);
                c.resolve_tournament(U64(id), (ending + 1).to_string());
                let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
                ctx(alice(), 0, end);
                c.finalize(U64(id));
            } else {
                guardian_void_now(&mut c, id, T0 + 2 * HOUR);
            }
            let m = c.markets.get(&id).unwrap().clone();
            for who in &people {
                let Some(p) = c.positions.get(&(id, who.clone())).cloned() else { continue };
                let expect = match m.status {
                    Status::Resolved => p.shares[m.winner.unwrap() as usize] * MICRO,
                    _ => void_basis(&p, POSITION_STORAGE_V7),
                };
                let r = try_claim(&mut c, id, who, ts);
                if m.status == Status::Resolved {
                    if expect > 0 { assert_eq!(r, Ok(expect), "seed {} ending {} {}", seed, ending, who); } else { assert!(r.is_err()); }
                } else if expect >= MICRO {
                    assert!(r.as_ref().is_ok_and(|x| *x > 0 && *x <= expect), "seed {} void: {} basis {} got {:?}", seed, who, expect, r);
                }
            }
            let left = c.markets.get(&id).unwrap().owed;
            if m.status == Status::Resolved { assert_eq!(left, 0, "seed {} ending {}", seed, ending); }
        }
    }
}

// ===================================================================== 6. extreme prices, big buys

#[test]
fn qa6_extreme_prices_tiny_b_and_big_buys() {
    // a duel pushed to 0.99
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    let mut ts = T0 + 1;
    while c.get_market(U64(id)).unwrap().prices[0] < 990_000 {
        ts += 1;
        buy(&mut c, acct("pusher.near"), id, 0, NEAR / 2, ts);
    }
    println!("QA6 duel prices {:?}", c.get_market(U64(id)).unwrap().prices);
    for (who, o) in [(alice(), 0u8), (bob(), 1u8)] {
        ts += 1;
        let v = buy(&mut c, who.clone(), id, o, NEAR / 100, ts);
        println!("QA6 0.01 on outcome {} at the extreme: {} µshares", o, v.shares[o as usize].0 / MICRO);
        let r = panic_msg(&mut c, |c| { sell_all(c, id, &who, o, ts + 1); });
        assert!(r.is_none(), "{:?}", r);
    }
    // 100 NEAR buys into it and out again
    ts += 10;
    let r = panic_msg(&mut c, |c| { buy(c, carol(), id, 1, 100 * NEAR, ts); });
    assert!(r.is_none(), "{:?}", r);
    let r = panic_msg(&mut c, |c| { buy(c, victim(), id, 0, 100 * NEAR, ts + 1); });
    assert!(r.is_none(), "{:?}", r);
    println!("QA6 after 100 NEAR each side: prices {:?}", c.get_market(U64(id)).unwrap().prices);
    for (who, o) in [(carol(), 1u8), (victim(), 0u8)] {
        let r = panic_msg(&mut c, |c| { let g = sell_all(c, id, &who, o, ts + 5); println!("QA6 {} sold 100-NEAR position for {} mN", who, g / MILLI); });
        assert!(r.is_none(), "{:?}", r);
    }

    // 16 outcomes at the minimum reserve
    let mut c = setup();
    upgrade7(&mut c);
    let b_min = b_min16();
    let r = panic_msg(&mut c, |c| { market(c, 16, b_min - 2 * MICRO); });
    assert!(r.is_some(), "b just under the minimum must be refused");
    let id = market(&mut c, 16, b_min);
    println!("QA6 16 outcomes, b = {} µN, reserve {} µN", b_min / MICRO, c.markets.get(&id).unwrap().reserve / MICRO);
    let mut ts = T0 + 1;
    for k in 0..16u8 {
        ts += 1;
        let r = panic_msg(&mut c, |c| { buy(c, acct(&format!("s{}.near", k)), id, k, 12 * MILLI + k as u128 * MILLI, ts); });
        assert!(r.is_none(), "{:?}", r);
    }
    ts += 1;
    let r = panic_msg(&mut c, |c| { buy(c, carol(), id, 3, 100 * NEAR, ts); });
    assert!(r.is_none(), "{:?}", r);
    let pr = c.get_market(U64(id)).unwrap().prices;
    println!("QA6 16-outcome after 100 NEAR on #3: price {} ppm, others {:?}", pr[3], &pr[..3]);
    // the others can still buy and sell at near-zero prices
    for k in [0u8, 15] {
        ts += 1;
        let who = acct(&format!("s{}.near", k));
        let r = panic_msg(&mut c, |c| { buy(c, who.clone(), id, k, 10 * MILLI, ts); sell_all(c, id, &who, k, ts + 1); });
        assert!(r.is_none(), "{:?}", r);
    }
    // carol sells part back; resolve on #3 and on another; claims never exceed what is held
    ts += 2;
    let sh = pos(&c, id, &carol()).shares[3].0;
    let r = panic_msg(&mut c, |c| { ctx(carol(), 0, ts); let _ = c.sell(U64(id), 3, U128(sh / 2 / MICRO * MICRO), U128(0)); });
    assert!(r.is_none(), "{:?}", r);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), "4".into());
    let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
    ctx(alice(), 0, end);
    c.finalize(U64(id));
    let expect = pos(&c, id, &carol()).shares[3].0;
    assert_eq!(try_claim(&mut c, id, &carol(), end + 1), Ok(expect));
    println!("QA6 carol claimed {} NEAR on a 16-outcome tiny-b market", expect / NEAR);
    // a pool cap: there is none on trade size (only on reserve at open). 1000 NEAR into a 0.25 b duel
    let mut c = setup();
    let id = market(&mut c, 2, NEAR / 4);
    let r = panic_msg(&mut c, |c| { buy(c, alice(), id, 0, 1000 * NEAR, T0 + 1); });
    println!("QA6 1000 NEAR into a b=0.25 duel: {:?}", r);
    assert!(r.is_none());
    let r = panic_msg(&mut c, |c| { sell_all(c, id, &alice(), 0, T0 + 2); });
    assert!(r.is_none(), "{:?}", r);
}

// ===================================================================== 7. wNEAR ft_on_transfer

fn ft(c: &mut Contract, sender: AccountId, amount: u128, msg: String, ts: u64) -> Result<Option<u128>, String> {
    let mut out = None;
    match panic_msg(c, |c| {
        ctx(wrap(), 0, ts);
        out = match c.ft_on_transfer(sender.clone(), U128(amount), msg) { PromiseOrValue::Value(v) => Some(v.0), PromiseOrValue::Promise(_) => None };
    }) {
        None => Ok(out),
        Some(m) => Err(m),
    }
}

#[test]
fn qa7_wnear_bets() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    let m = |o: u8, extra: Value| { let mut v = serde_json::json!({ "market_id": U64(id), "outcome": o }); if let Value::Object(e) = extra { for (k, x) in e { v[k] = x; } } v.to_string() };
    // valid, sender's own
    assert_eq!(ft(&mut c, alice(), NEAR, m(0, Value::Null), T0 + 1), Ok(None));
    assert!(pos(&c, id, &alice()).shares[0].0 > 0);
    // bad msg
    assert_eq!(ft(&mut c, alice(), NEAR, "{bad".into(), T0 + 2), Ok(Some(NEAR)));
    assert_eq!(ft(&mut c, alice(), NEAR, serde_json::json!({ "market_id": "x" }).to_string(), T0 + 2), Ok(Some(NEAR)));
    // no such outcome / market
    assert_eq!(ft(&mut c, alice(), NEAR, m(7, Value::Null), T0 + 2), Ok(Some(NEAR)));
    assert_eq!(ft(&mut c, alice(), NEAR, serde_json::json!({ "market_id": "999", "outcome": 0 }).to_string(), T0 + 2), Ok(Some(NEAR)));
    // beneficiary
    let ben = acct("beneficiary.near");
    assert_eq!(ft(&mut c, alice(), NEAR, m(1, serde_json::json!({ "beneficiary": ben })), T0 + 3), Ok(None));
    assert!(pos(&c, id, &ben).shares[1].0 > 0);
    assert_eq!(pos(&c, id, &alice()).shares[1].0, 0);
    // the beneficiary can sell it
    let got = sell_all(&mut c, id, &ben, 1, T0 + 4);
    assert!(got > 0);
    // intents.near without beneficiary: refunded; with one: placed
    let intents = acct("intents.near");
    assert_eq!(ft(&mut c, intents.clone(), NEAR, m(0, Value::Null), T0 + 5), Ok(Some(NEAR)));
    assert_eq!(ft(&mut c, intents.clone(), NEAR, m(0, serde_json::json!({ "beneficiary": "via-intents.near" })), T0 + 5), Ok(None));
    assert!(c.position(U64(id), intents.clone()).is_none());
    // below minimum / not covering a newcomer's storage
    assert_eq!(ft(&mut c, alice(), 9 * MILLI, m(0, Value::Null), T0 + 6), Ok(Some(9 * MILLI)));
    assert_eq!(ft(&mut c, acct("ft-newbie.near"), 10 * MILLI, m(0, Value::Null), T0 + 6), Ok(Some(10 * MILLI)), "0.010 can't cover a newcomer's 0.010 storage");
    // barred beneficiary / barred sender naming someone else
    assert_eq!(ft(&mut c, alice(), NEAR, m(0, serde_json::json!({ "beneficiary": owner_a() })), T0 + 6), Ok(Some(NEAR)));
    let via_barred = ft(&mut c, owner_a(), NEAR, m(0, serde_json::json!({ "beneficiary": "friend-of-owner.near" })), T0 + 6);
    println!("QA7 a barred owner sending wNEAR for a friend: {:?}", via_barred);
    for sender in [brain(), admin()] {
        let r = ft(&mut c, sender.clone(), NEAR, m(0, serde_json::json!({ "beneficiary": format!("friend-of-{}.near", sender) })), T0 + 6);
        println!("QA7 {} (result writer) sending wNEAR naming a friend: {:?}", sender, r);
    }
    // min_shares too high: panics (the token's ft_resolve_transfer then refunds everything)
    let r = ft(&mut c, alice(), NEAR, m(0, serde_json::json!({ "min_shares": U128(1000 * NEAR) })), T0 + 7);
    println!("QA7 min_shares too high: {:?}", r);
    assert!(r.is_err(), "a slippage refusal should panic so the token refunds");
    // after close: refunded
    assert_eq!(ft(&mut c, alice(), NEAR, m(0, Value::Null), T0 + 3 * HOUR), Ok(Some(NEAR)));
    // during a clarification pause: refunded
    ctx(brain(), 0, T0 + 8);
    c.clarify(U64(id), "note".into());
    assert_eq!(ft(&mut c, alice(), NEAR, m(0, Value::Null), T0 + 9), Ok(Some(NEAR)));
}

// ===================================================================== 8. barred, paused, closed, exits

#[test]
fn qa8_refusals_and_exits_from_markets_that_never_resolve() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    for who in [owner_a(), brain(), admin()] {
        let r = panic_msg(&mut c, |c| { buy(c, who.clone(), id, 0, NEAR, T0 + 1); });
        assert!(r.as_deref().is_some_and(|m| m.contains("You can't buy here")), "{}: {:?}", who, r);
        let r = panic_msg(&mut c, |c| { ctx(who.clone(), 2 * NEAR, T0 + 1); c.buy_shares(U64(id), 0, U128(NEAR), U128(2 * NEAR), None); });
        assert!(r.as_deref().is_some_and(|m| m.contains("You can't buy here")), "{}: {:?}", who, r);
    }
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    // clarification pause: 10 minutes, buys and sells refused, then fine
    ctx(brain(), 0, T0 + 100);
    c.clarify(U64(id), "the duel uses the town clock".into());
    let r = panic_msg(&mut c, |c| { buy(c, alice(), id, 0, NEAR, T0 + 200); });
    assert!(r.is_some());
    let sh = pos(&c, id, &alice()).shares[0];
    let r = panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 200); let _ = c.sell(U64(id), 0, sh, U128(0)); });
    assert!(r.as_deref().is_some_and(|m| m.contains("paused")), "{:?}", r);
    let after = T0 + 100 + 10 * 60_000_000_000;
    buy(&mut c, alice(), id, 0, NEAR / 10, after);
    // after the bell: no buy, no sell
    let r = panic_msg(&mut c, |c| { buy(c, bob(), id, 0, NEAR, T0 + 2 * HOUR); });
    assert!(r.is_some());
    let sh = pos(&c, id, &alice()).shares[0];
    let r = panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2 * HOUR); let _ = c.sell(U64(id), 0, sh, U128(0)); });
    assert!(r.as_deref().is_some_and(|m| m.contains("closed")), "{:?}", r);
    // a clarification in the last ten minutes is refused, so holders can still exit before the bell
    let id2 = market(&mut c, 3, NEAR);
    buy(&mut c, bob(), id2, 1, NEAR, T0 + 1);
    let r = panic_msg(&mut c, |c| { ctx(brain(), 0, T0 + 2 * HOUR - 60_000_000_000); c.clarify(U64(id2), "late note".into()); });
    assert!(r.as_deref().is_some_and(|m| m.contains("last ten minutes")), "{:?}", r);
    let sh = pos(&c, id2, &bob()).shares[1];
    ctx(bob(), 0, T0 + 2 * HOUR - 1);
    let _ = c.sell(U64(id2), 1, U128(sh.0 / 2), U128(0));
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.clarify(U64(id2), "after the close".into());

    // markets that never resolve: the duel (arena silent), the tournament (brain silent)
    // duel: nothing proposed; void_stale is refused for 7 days, then voids; alice gets her basis back
    let r = panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2 * HOUR + 2 * NS_DAY); c.void_stale(U64(id)); });
    assert!(r.is_some());
    ctx(alice(), 0, T0 + 2 * HOUR + 7 * NS_DAY + 1);
    c.void_stale(U64(id));
    let basis = void_basis(&c.positions.get(&(id, alice())).cloned().unwrap(), POSITION_STORAGE_V7);
    assert_eq!(try_claim(&mut c, id, &alice(), T0 + 8 * NS_DAY), Ok(basis));
    // tournament: 7 days after the start
    ctx(bob(), 0, T0 + 2 * HOUR + 7 * NS_DAY + 1);
    c.void_stale(U64(id2));
    assert!(try_claim(&mut c, id2, &bob(), T0 + 8 * NS_DAY).is_ok_and(|x| x > 0));

    // a resolve_duel whose callback never came back leaves `resolving` set: void_stale waits a week
    // after the bell, then voids without the admin
    let id3 = market(&mut c, 2, NEAR);
    buy(&mut c, carol(), id3, 1, NEAR, T0 + 1);
    ctx(carol(), 0, T0 + 3 * HOUR);
    let _ = c.resolve_duel(U64(id3));
    let r = panic_msg(&mut c, |c| { ctx(carol(), 0, T0 + 3 * NS_DAY); c.void_stale(U64(id3)); });
    assert!(r.as_deref().is_some_and(|m| m.contains("resolving")), "{:?}", r);
    ctx(carol(), 0, T0 + 30 * NS_DAY);
    c.void_stale(U64(id3));
    assert!(try_claim(&mut c, id3, &carol(), T0 + 31 * NS_DAY).is_ok_and(|x| x > 0));
}

// ===================================================================== 9. dispute flow

fn proposed_tournament(c: &mut Contract, b: u128, outcome: &str) -> u64 {
    let id = market(c, 2 + 1, b);
    buy(c, alice(), id, 0, NEAR, T0 + 1);
    buy(c, bob(), id, 1, NEAR, T0 + 2);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), outcome.into());
    id
}

#[test]
fn qa9_flags_bonds_and_lapsed_flags() {
    let flagger = acct("flagger.near");
    // bond = reserve / 10 clamped to [0.1, 1]
    let mut c = setup();
    upgrade7(&mut c);
    for (b, want) in [(NEAR / 4, FLAG_BOND), (5 * NEAR, 0)] {
        let id = market(&mut c, 3, b);
        let r = c.markets.get(&id).unwrap().reserve;
        let bond = c.dispute_bond(U64(id)).0;
        let expect = if want > 0 { want } else { (r / 10).clamp(FLAG_BOND, FLAG_BOND_MAX) };
        println!("QA9 b={} mN reserve={} mN bond={} mN", b / MILLI, r / MILLI, bond / MILLI);
        assert_eq!(bond, expect);
    }
    // settle_flagged differently: bond back
    let mut c = setup();
    upgrade7(&mut c);
    let id = proposed_tournament(&mut c, NEAR, "1");
    let bond = c.dispute_bond(U64(id)).0;
    let r = panic_msg(&mut c, |c| { ctx(flagger.clone(), bond - 1, T0 + 2 * HOUR + 1); c.flag(U64(id), "x".into()); });
    assert!(r.is_some(), "under-bonded flag");
    ctx(flagger.clone(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "pet 2 won".into());
    let t0 = c.book().treasury.0 + c.markets.get(&id).unwrap().fee_treasury * PROTOCOL_CUT_BPS / BPS;
    ctx(admin(), 1, T0 + 3 * HOUR);
    rule_now(&mut c, id, Some(1));
    c.settle_flagged(U64(id), Some(1));
    assert_eq!(sent_to(&flagger), bond, "a right flag gets its bond back");
    assert_eq!(c.book().treasury.0, t0);
    assert_eq!(c.get_market(U64(id)).unwrap().winner, Some(1));
    // settle_flagged the same: bond kept
    let id = proposed_tournament(&mut c, NEAR, "1");
    let bond = c.dispute_bond(U64(id)).0;
    ctx(flagger.clone(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "x".into());
    let t0 = c.book().treasury.0 + c.markets.get(&id).unwrap().fee_treasury * PROTOCOL_CUT_BPS / BPS;
    ctx(admin(), 1, T0 + 3 * HOUR);
    rule_now(&mut c, id, Some(0));
    c.settle_flagged(U64(id), Some(0));
    assert_eq!(sent_to(&flagger), 0);
    assert_eq!(c.book().treasury.0, t0, "a wrong flag's bond goes to the backers, not the treasury (28 Oct)");
    // a flagged result settled as a void (proposal was a result): bond back
    let id = proposed_tournament(&mut c, NEAR, "1");
    let bond = c.dispute_bond(U64(id)).0;
    ctx(flagger.clone(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "x".into());
    ctx(admin(), 1, T0 + 3 * HOUR);
    rule_now(&mut c, id, None);
    c.settle_flagged(U64(id), None);
    assert_eq!(sent_to(&flagger), bond);
    // overpaying the bond: the whole deposit is the bond, returned whole when right
    let id = proposed_tournament(&mut c, NEAR, "1");
    ctx(flagger.clone(), NEAR, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "x".into());
    ctx(admin(), 1, T0 + 3 * HOUR);
    rule_now(&mut c, id, Some(1));
    c.settle_flagged(U64(id), Some(1));
    assert_eq!(sent_to(&flagger), NEAR);

    // lapsed flag: void after 3 days, bond held; rule_bond both ways; release_bond after 14 days
    for mode in 0..3 {
        let mut c = setup();
        upgrade7(&mut c);
        let id = proposed_tournament(&mut c, NEAR, "1");
        let bond = c.dispute_bond(U64(id)).0;
        ctx(flagger.clone(), bond, T0 + 2 * HOUR + 1);
        c.flag(U64(id), "x".into());
        let r = panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2 * HOUR + 2 * NS_DAY); c.void_stale(U64(id)); });
        assert!(r.is_some(), "the admin has three days");
        let t_void = T0 + 2 * HOUR + 3 * NS_DAY;
        ctx(alice(), 0, t_void);
        c.void_stale(U64(id));
        assert_eq!(c.held_bond(U64(id)).map(|h| h.1 .0), Some(bond));
        // holders get refunds meanwhile
        assert!(try_claim(&mut c, id, &alice(), t_void + 1).is_ok_and(|x| x > 0));
        assert!(try_claim(&mut c, id, &bob(), t_void + 1).is_ok_and(|x| x > 0));
        let t0 = c.book().treasury.0;
        match mode {
            0 => { ctx(admin(), 1, t_void + 2); c.rule_bond(U64(id), true); assert_eq!(sent_to(&flagger), bond); }
            1 => { ctx(admin(), 1, t_void + 2); c.rule_bond(U64(id), false); assert_eq!(c.book().treasury.0, t0, "to the backers since 28 Oct"); }
            _ => {
                let r = panic_msg(&mut c, |c| { ctx(bob(), 0, t_void + 13 * NS_DAY); let _ = c.release_bond(U64(id)); });
                assert!(r.is_some(), "14 days for the admin");
                ctx(bob(), 0, t_void + 14 * NS_DAY);
                let _ = c.release_bond(U64(id));
                assert_eq!(sent_to(&flagger), bond);
                let r = panic_msg(&mut c, |c| { ctx(admin(), 1, t_void + 15 * NS_DAY); c.rule_bond(U64(id), false); });
                assert!(r.is_some(), "no double payout");
            }
        }
        assert!(c.held_bond(U64(id)).is_none());
    }
}

// ===================================================================== 10. arithmetic panics from user input

#[test]
fn qa10_no_arithmetic_panic_from_user_input() {
    // realistic inputs: valid outcomes, amounts up to 1,000,000 NEAR, any share/min/max numbers
    let mut found: Vec<String> = vec![];
    let mut oob: Vec<String> = vec![];
    let mut absurd: Vec<String> = vec![];
    for n in [2usize, 16] {
        let mut c = setup();
        upgrade7(&mut c);
        let b = if n == 2 { NEAR / 4 } else { b_min16() };
        let id = market(&mut c, n, b);
        buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
        let nums = [0u128, 1, MICRO - 1, MICRO, NEAR, 1_000_000 * NEAR, u128::MAX / MICRO, u128::MAX];
        for &x in &nums {
            for o in [0u8, (n - 1) as u8, n as u8, 255] {
                let realistic_amt = x <= 1_000_000 * NEAR;
                let mut check = |label: &str, amount_like: bool, r: Option<String>| {
                    if let Some(m) = r {
                        let line = format!("n={} {} x={} o={}: {}", n, label, x, o, m);
                        if m.contains("index out of bounds") { oob.push(line); }
                        else if is_arith(&m) { if amount_like && !realistic_amt { absurd.push(line) } else { found.push(line) } }
                    }
                };
                check("quote_buy", true, panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2); c.quote_buy(U64(id), o, U128(x), None); }));
                check("quote_sell", false, panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2); c.quote_sell(U64(id), o, U128(x)); }));
                check("quote_buy_shares", true, panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2); c.quote_buy_shares(U64(id), o, U128(x), alice()); }));
                check("sell", false, panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2); let _ = c.sell(U64(id), o, U128(x), U128(0)); }));
                check("sell min_near", false, panic_msg(&mut c, |c| { ctx(alice(), 0, T0 + 2); let _ = c.sell(U64(id), o, U128(MICRO), U128(x)); }));
                check("buy min_shares", false, panic_msg(&mut c, |c| { ctx(bob(), NEAR, T0 + 2); c.buy(U64(id), o, U128(x), None); }));
                check("buy_shares shares", true, panic_msg(&mut c, |c| { ctx(bob(), 10 * NEAR, T0 + 2); c.buy_shares(U64(id), o, U128(x), U128(u128::MAX), None); }));
                check("buy_shares max_cost", false, panic_msg(&mut c, |c| { ctx(bob(), 10 * NEAR, T0 + 2); c.buy_shares(U64(id), o, U128(NEAR), U128(x), None); }));
                if realistic_amt && x >= NEAR / 100 {
                    check("buy amount", true, panic_msg(&mut c, |c| { ctx(carol(), x, T0 + 3); c.buy(U64(id), o, U128(0), None); }));
                    check("sell all after", false, panic_msg(&mut c, |c| { if (o as usize) < n { if let Some(p) = c.position(U64(id), carol()) { let sh = p.shares[o as usize]; if sh.0 > 0 { ctx_rich(carol(), 0, T0 + 4); let _ = c.sell(U64(id), o, sh, U128(0)); } } } }));
                }
                check("ft amount", true, panic_msg(&mut c, |c| { ctx(wrap(), 0, T0 + 5); let _ = c.ft_on_transfer(alice(), U128(x), serde_json::json!({ "market_id": U64(id), "outcome": o }).to_string()); }));
            }
        }
    }
    // the size at which a single buy (and the position view it returns) first overflows
    let mut first_overflow = None;
    for k in 3..=9u32 {
        let amt = 10u128.pow(k) * NEAR;
        let mut c = setup();
        let id = market(&mut c, 2, NEAR / 4);
        let r = panic_msg(&mut c, |c| { buy(c, alice(), id, 0, amt, T0 + 1); });
        let r = r.or_else(|| panic_msg(&mut c, |c| { let sh = pos(c, id, &alice()).shares[0]; ctx_rich(alice(), 0, T0 + 2); let _ = c.sell(U64(id), 0, sh, U128(0)); }));
        println!("QA10 a {}-NEAR buy and sell-back on a b=0.25 duel: {}", 10u128.pow(k), r.clone().unwrap_or("ok".into()));
        if r.as_deref().is_some_and(is_arith) && first_overflow.is_none() { first_overflow = Some(10u128.pow(k)); }
    }
    println!("QA10 first overflow at {:?} NEAR (total NEAR supply ~1.2e9)", first_overflow);
    oob.sort(); oob.dedup_by(|a, b| a.split(':').next() == b.split(':').next());
    for f in oob.iter().take(6) { println!("QA10 OUT-OF-RANGE OUTCOME (view panics with a Rust index error) {}", f); }
    for f in absurd.iter().take(12) { println!("QA10 ABSURD-INPUT OVERFLOW {}", f); }
    for f in &found { println!("QA10 ARITH PANIC {}", f); }
    assert!(found.is_empty(), "{} arithmetic panics reachable from realistic user input", found.len());
    assert!(first_overflow.is_none_or(|x| x >= 100_000_000), "a buy of {:?} NEAR overflows", first_overflow);
}


/// Expected to FAIL on the current code: `ft_on_transfer` checks only the beneficiary, so a barred pet
/// owner, the brain or the admin can bet by sending wNEAR and naming any other account.
#[test]
fn qa7b_a_barred_sender_cannot_bet_through_a_wnear_beneficiary() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    let mut placed = vec![];
    for sender in [owner_a(), brain(), admin()] {
        let msg = serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": format!("friend-{}.near", sender) }).to_string();
        if ft(&mut c, sender.clone(), NEAR, msg, T0 + 1) == Ok(None) { placed.push(sender.to_string()); }
    }
    assert!(placed.is_empty(), "barred senders placed bets via a beneficiary: {:?}", placed);
}

/// Expected to FAIL on the current code: the quote views index the outcome without a bounds check.
#[test]
fn qa10b_quote_views_refuse_a_bad_outcome_with_a_message() {
    let mut c = setup();
    let id = market(&mut c, 2, NEAR);
    for (name, r) in [
        ("quote_buy", panic_msg(&mut c, |c| { c.quote_buy(U64(id), 2, U128(NEAR), None); })),
        ("quote_sell", panic_msg(&mut c, |c| { c.quote_sell(U64(id), 2, U128(NEAR)); })),
        ("quote_buy_shares", panic_msg(&mut c, |c| { c.quote_buy_shares(U64(id), 2, U128(NEAR), alice()); })),
    ] {
        let m = r.unwrap_or_default();
        assert!(!m.contains("index out of bounds"), "{} with outcome 2 of 2: {}", name, m);
    }
}

// ===================================================================== upgrade 12b

#[test]
fn qa11_a_refused_intents_bet_is_paid_to_its_beneficiary_not_the_solver() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    let intents = acct("intents.near");
    let ben = acct("bettor.near");
    let m = |extra: Value| { let mut v = serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": ben }); if let Value::Object(e) = extra { for (k, x) in e { v[k] = x; } } v.to_string() };
    // slippage: no panic (which would send it back to the solver), the bettor is paid instead
    assert_eq!(ft(&mut c, intents.clone(), NEAR, m(serde_json::json!({ "min_shares": U128(1000 * NEAR) })), T0 + 1), Ok(None));
    assert!(c.position(U64(id), ben.clone()).is_none(), "no shares bought");
    // a barred beneficiary, and a bet after the close: the same
    assert_eq!(ft(&mut c, intents.clone(), NEAR, serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": owner_a() }).to_string(), T0 + 2), Ok(None));
    assert!(c.position(U64(id), owner_a()).is_none());
    assert_eq!(ft(&mut c, intents.clone(), NEAR, m(Value::Null), T0 + 3 * HOUR), Ok(None));
    assert!(c.position(U64(id), ben.clone()).is_none());
    // the callback pays the bettor in NEAR and keeps the wNEAR (returns 0)
    ctx(acct("odds.near"), 0, T0 + 3 * HOUR);
    testing_env!(VMContextBuilder::new().current_account_id("odds.near".parse().unwrap()).predecessor_account_id("odds.near".parse().unwrap()).build(), near_sdk::test_vm_config(), near_sdk::RuntimeFeesConfig::test(), Default::default(), vec![near_sdk::PromiseResult::Successful(vec![])]);
    assert_eq!(c.on_refund_unwrapped(ben.clone(), U128(NEAR), Ok(())).0, 0);
    assert_eq!(sent_to(&ben), NEAR, "the bettor gets the full amount back");
    // a wallet's own wNEAR bet is still returned to the wallet as before
    assert_eq!(ft(&mut c, alice(), NEAR, serde_json::json!({ "market_id": U64(id), "outcome": 0 }).to_string(), T0 + 3 * HOUR), Ok(Some(NEAR)));
}

#[test]
fn qa12_the_last_backer_out_leaves_the_rest_to_the_house_and_unlock_times_show() {
    let mut c = setup();
    let a = deposit(&mut c, alice(), 5 * NEAR, T0);
    let lock = c.lp_unlock_at(alice()).unwrap();
    assert_eq!(lock.withdraw_at.0, T0 + 60 * 60_000_000_000, "an hour after the deposit");
    assert_eq!(c.lp_unlock_at(bob()).unwrap().withdraw_at.0, 0, "no shares, nothing to withdraw");
    // the admin leaves first, with no market open
    ctx(admin(), 1, T0 + 2 * HOUR);
    let _ = c.withdraw(U128(shares_of(&c, admin())), None);
    assert_eq!(c.pool_info().total_shares.0, a.shares.0);
    // with a market open, the last backer can take only the free part, so nothing is stranded behind her
    let id = market(&mut c, 2, NEAR);
    assert!(panics(&mut c, |c| { ctx(alice(), 0, T0 + 3 * HOUR); let _ = c.withdraw(U128(a.shares.0), None); }), "not all while a market is open");
    // once it ends she takes everything, and no value is left with no shares against it
    guardian_void_now(&mut c, id, T0 + 3 * HOUR);
    ctx(alice(), 0, T0 + 4 * HOUR);
    let _ = c.withdraw(U128(a.shares.0), None);
    let info = c.pool_info();
    assert_eq!(info.free.0 + info.reserved.0, info.total_shares.0, "any rest is the house's shares, one per yocto");
    assert_eq!(shares_of(&c, admin()), info.total_shares.0);
    // the next depositor buys in at the pool's value, with no windfall
    let b = deposit(&mut c, bob(), 2 * NEAR, T0 + 5 * HOUR);
    assert!(c.quote_withdraw(b.shares, None).0 <= 2 * NEAR);
}

#[test]
fn qa13_the_admin_can_move_an_unsettled_market_only_onto_the_signers_in_force() {
    let mut c = setup();
    upgrade7(&mut c);
    ctx(admin(), 1, T0);
    c.set_referee_key(yes().signing_address, MODEL.into(), prompt_sha());
    let r = candle();
    let h = referee::hex(&env::sha256_array(referee::preimage_v3(&r).as_bytes()));
    ctx(brain(), 0, T0);
    // closing in three days: a repin waits out the new key's day, and a market past its close keeps its signers (5 Nov)
    let id = c.create_riddle_market("d".into(), "3".into(), U64(T0 + 3 * NS_DAY), U128(NEAR), vec![], Some(h), None, None).0;
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 1); c.repin_signers(U64(id)); }), "nothing to move");
    ctx(admin(), 1, T0 + 2);
    c.set_referee_key("0x1111111111111111111111111111111111111111".into(), MODEL.into(), prompt_sha());
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 3); c.repin_signers(U64(id)); }), "the new key is still time-locked: nothing in force has changed");
    assert!(panics(&mut c, |c| { ctx(alice(), 1, T0 + 2 + NS_DAY); c.repin_signers(U64(id)); }), "admin only");
    ctx(admin(), 1, T0 + 2 + NS_DAY);
    c.repin_signers(U64(id));
    assert_eq!(c.referee_of(U64(id)).unwrap().address, "0x1111111111111111111111111111111111111111");
}

// ===================================================================== upgrade 13: opening odds, seeded brackets

fn tilted(c: &mut Contract, prices: Vec<u32>, b: u128) -> u64 {
    ctx(brain(), 0, T0);
    let week = format!("T{}", c.next_id);
    let n = prices.len();
    c.create_tournament_market(week, (1..=n).map(|i| i.to_string()).collect(), U64(T0 + 2 * HOUR), U128(b), Some(vec![owner_a()]), None, None, Some(prices), None, None).0
}

#[test]
fn qa14_a_market_opens_at_its_measured_odds_and_reserves_the_true_worst_case() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = tilted(&mut c, vec![600_000, 300_000, 100_000], NEAR);
    let m = c.get_market(U64(id)).unwrap();
    let p: Vec<u32> = m.prices.clone();
    assert!((p[0] as i64 - 600_000).abs() < 2_000 && (p[1] as i64 - 300_000).abs() < 2_000 && (p[2] as i64 - 100_000).abs() < 2_000, "{:?}", p);
    // the stake is b·ln(1/0.1) = 2.303 NEAR, not b·ln 3 = 1.099
    let reserve = c.markets.get(&id).unwrap().reserve;
    assert!(reserve > 2_302 * NEAR / 1000 && reserve < 2_304 * NEAR / 1000, "{}", reserve);
    assert!(m.shares.iter().all(|s| s.0 == 0), "nobody holds the tilt");
    // a whale buys the long shot and it wins: the house loses no more than the stake, and every share pays
    let before = c.pool_info().value.0;
    let w = buy(&mut c, bob(), id, 2, 40 * NEAR, T0 + 1);
    buy(&mut c, alice(), id, 0, 3 * NEAR, T0 + 2);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), "3".into());
    let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
    ctx(carol(), 0, end);
    c.finalize(U64(id));
    assert_eq!(try_claim(&mut c, id, &bob(), end + 1), Ok(w.shares[2].0));
    assert!(try_claim(&mut c, id, &alice(), end + 1).is_err());
    let after = c.pool_info().value.0;
    assert!(after + reserve >= before, "the pool lost {} with a stake of {}", before - after, reserve);
}

#[test]
fn qa15_a_tilted_market_pays_everyone_whichever_pet_wins() {
    for winner in 0..3u8 {
        for seed in 1..6u64 {
            let mut c = setup();
            upgrade7(&mut c);
            let id = tilted(&mut c, vec![700_000, 250_000, 50_000], NEAR);
            let mut r = Rng(seed * 7919 + winner as u64);
            let who = [alice(), bob(), carol()];
            for k in 0..12 {
                let t = &who[r.below(3) as usize];
                let o = r.below(3) as u8;
                if r.below(3) == 0 && pos_opt(&c, id, t).is_some_and(|p| p.shares[o as usize].0 > 0) {
                    let _ = sell_all(&mut c, id, t, o, T0 + 10 + k);
                } else {
                    buy(&mut c, t.clone(), id, o, (1 + r.below(30) as u128) * NEAR / 10, T0 + 10 + k);
                }
            }
            ctx(brain(), 0, T0 + 2 * HOUR);
            c.resolve_tournament(U64(id), (winner + 1).to_string());
            let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
            ctx(carol(), 0, end);
            c.finalize(U64(id));
            for t in who.iter() {
                if let Some(p) = pos_opt(&c, id, t) {
                    let owed = p.shares[winner as usize].0;
                    if owed > 0 { assert_eq!(try_claim(&mut c, id, t, end + 1), Ok(owed), "seed {} winner {}", seed, winner); }
                }
            }
            assert_eq!(c.markets.get(&id).unwrap().owed, 0);
        }
    }
}

fn pos_opt(c: &Contract, id: u64, who: &AccountId) -> Option<PositionView> { c.position(U64(id), who.clone()) }

#[test]
fn qa16_opening_prices_are_checked_and_brackets_follow_their_seeding() {
    let mut c = setup();
    upgrade7(&mut c);
    // under 2%, not adding up to 100%, a zero price: refused
    for bad in [vec![990_000, 10_000], vec![500_000, 300_000, 100_000], vec![500_000, 500_000, 0]] {
        assert!(panic_msg(&mut c, |c| { let _ = tilted(c, bad.clone(), NEAR); }).is_some(), "{:?} should be refused", bad);
    }
    let _ = tilted(&mut c, vec![600_000, 400_000, 0].into_iter().take(2).collect(), NEAR);
    // a seeded bracket pairs as ordered: 1 v 4 and 2 v 3, then the winners in the order they won
    let order = [0u8, 3, 1, 2];
    assert_eq!(signed::next_slot_in(&order, &[]), Some((1, 0, 0, 3)));
    assert_eq!(signed::next_slot_in(&order, &[0]), Some((1, 1, 1, 2)));
    assert_eq!(signed::next_slot_in(&order, &[0, 1]), Some((2, 0, 0, 1)));
    assert_eq!(signed::champion_in(&order, &[0, 1, 0]), Some(0));
    // twelve pets, seeds 1–12 placed so the top two can only meet in the final
    let twelve = [0u8, 11, 5, 6, 2, 9, 3, 8, 1, 10, 4, 7];
    let mut winners: Vec<u8> = vec![];
    while let Some((_, _, a, b)) = signed::next_slot_in(&twelve, &winners) { winners.push(a.min(b)); }
    assert_eq!(signed::champion_in(&twelve, &winners), Some(0));
    assert_eq!(signed::next_slot_in(&twelve, &winners[..winners.len() - 1]).map(|(_, _, a, b)| (a.min(b), a.max(b))), Some((0, 1)), "seed 1 meets seed 2 in the final");
}

// ===================================================================== audit, 27 Oct 2026

#[test]
fn audit_a_two_way_market_opens_between_5_and_95_percent() {
    let mut c = setup();
    upgrade7(&mut c);
    assert!(panics(&mut c, |c| { tilted(c, vec![30_000, 970_000], NEAR); }), "2/98 on a two-way market is refused");
    assert!(panics(&mut c, |c| { tilted(c, vec![49_999, 950_001], NEAR); }), "just under 5% is refused");
    tilted(&mut c, vec![50_000, 950_000], NEAR);
    // a wider field keeps the 2% floor: a long shot in a bracket is a real price
    tilted(&mut c, vec![20_000, 480_000, 500_000], NEAR);
}

#[test]
fn audit_a_new_referee_change_keeps_the_one_in_force() {
    let mut c = setup();
    let k2 = "0x1111111111111111111111111111111111111111";
    let k3 = "0x2222222222222222222222222222222222222222";
    ctx(admin(), 1, T0);
    c.set_referee_key(yes().signing_address, MODEL.into(), prompt_sha());
    ctx(admin(), 1, T0 + 1);
    c.set_referee_key(k2.into(), MODEL.into(), prompt_sha());
    ctx(admin(), 0, T0 + 1 + NS_DAY);
    assert_eq!(c.referee().unwrap().address, k2, "k2 is in force after its day");
    ctx(admin(), 1, T0 + 2 + NS_DAY);
    c.set_referee_key(k3.into(), MODEL.into(), prompt_sha());
    ctx(admin(), 0, T0 + 3 + NS_DAY);
    assert_eq!(c.referee().unwrap().address, k2, "a new change doesn't put the first key back in force");
    ctx(admin(), 0, T0 + 2 + 2 * NS_DAY);
    assert_eq!(c.referee().unwrap().address, k3, "and k3 counts a day later");
}

#[test]
fn audit_a_bet_through_intents_starts_the_beneficiarys_cooldown() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 2, NEAR);
    let ben = acct("bettor.near");
    let msg = serde_json::json!({ "market_id": U64(id), "outcome": 0, "beneficiary": ben }).to_string();
    assert_eq!(ft(&mut c, acct("intents.near"), NEAR, msg, T0 + 5), Ok(None));
    assert!(pos(&c, id, &ben).shares[0].0 > 0);
    assert_eq!(crate::last_trade(&ben), T0 + 5, "the trader behind an Intents bet is cooled down too");
}

// ===================================================================== odds review, 28 Oct 2026

#[test]
fn review_a_disputed_signed_result_stands_when_the_admin_never_rules() {
    // the same market twice: once finalised without a dispute, once disputed and left by the admin
    let mut plain = setup();
    let pid = super::committed_riddle(&mut plain);
    super::settle_signed(&mut plain, pid, &yes(), true);
    ctx(carol(), 0, T0 + 2 * HOUR + 1 + 3 * NS_DAY);
    plain.finalize(U64(pid));
    let mut c = setup();
    let id = super::committed_riddle(&mut c);
    super::settle_signed(&mut c, id, &yes(), true);
    let bond = c.dispute_bond(U64(id)).0;
    ctx(bob(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "the pet's answer was wrong".into());
    assert!(panics(&mut c, |c| { ctx(carol(), 0, T0 + 2 * HOUR + 2); c.void_stale(U64(id)); }), "the admin has three days");
    ctx(carol(), 0, T0 + 2 * HOUR + 1 + 3 * NS_DAY);
    c.void_stale(U64(id));
    let m = c.get_market(U64(id)).unwrap();
    assert_eq!(m.winner, Some(0), "the signed verdict stands, it isn't voided");
    assert_eq!(c.pool_info().value.0, plain.pool_info().value.0 + bond, "the lapsed bond goes to the backers");
    assert_eq!(c.book().treasury.0, plain.book().treasury.0, "and none of it to Kibble");
    assert!(c.held_bond(U64(id)).is_none(), "nothing is held for the admin");
}

#[test]
fn review_a_market_nobody_traded_adds_no_stake_to_the_dispute_window() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), "1".into());
    assert_eq!(c.pending_house_stake().0, 0);
    let traded = market(&mut c, 3, NEAR);
    buy(&mut c, alice(), traded, 0, NEAR, T0 + 1);
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(traded), "1".into());
    assert!(c.pending_house_stake().0 > 0);
}

#[test]
fn review_a_failed_dispute_pays_the_backers_not_kibble() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = proposed_tournament(&mut c, NEAR, "1");
    let bond = c.dispute_bond(U64(id)).0;
    ctx(carol(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "x".into());
    let treasury0 = c.treasury + c.markets.get(&id).unwrap().fee_treasury * PROTOCOL_CUT_BPS / BPS;
    ctx(admin(), 1, T0 + 3 * HOUR);
    rule_now(&mut c, id, Some(0));
    c.settle_flagged(U64(id), Some(0));
    assert_eq!(c.treasury, treasury0, "Kibble's treasury gets its fee cut, nothing from the bond");
    assert_eq!(sent_to(&carol()), 0, "the bond isn't returned");
}

#[test]
fn review_a_season_doesnt_trade_while_a_sunday_is_played() {
    // T0 is a Wednesday (day 41): day 45 is the Sunday after
    let sunday = 45 * NS_DAY;
    assert!(crate::sunday_play_ends(sunday + 9 * HOUR).is_none(), "open before 10:00");
    assert_eq!(crate::sunday_play_ends(sunday + 10 * HOUR), Some(sunday + NS_DAY));
    assert!(crate::sunday_play_ends(sunday + NS_DAY).is_none(), "open again from Monday");
    let mut c = setup();
    super::register_signers(&mut c);
    ctx(brain(), 0, T0);
    let sid = c.create_season_market("S1".into(), vec!["2".into(), "4".into(), "6".into(), "9".into()], U64(T0 + 30 * NS_DAY), U128(NEAR), None, Some(vec![5; 4]), None).0;
    buy(&mut c, alice(), sid, 0, NEAR, T0 + 1);
    assert!(panics(&mut c, |c| { buy(c, bob(), sid, 1, NEAR, sunday + 11 * HOUR); }), "no buys during Sunday play");
    assert_eq!(c.get_market(U64(sid)).unwrap().paused_until.map(|t| t.0), Some(sunday + NS_DAY));
    buy(&mut c, bob(), sid, 1, NEAR, sunday + NS_DAY + 1);
}

#[test]
fn review_long_markets_reserve_at_most_a_quarter_of_the_pool() {
    let mut c = setup(); // 20 NEAR in the pool
    super::register_signers(&mut c);
    let field: Vec<String> = ["2", "4", "6", "9"].iter().map(|s| s.to_string()).collect();
    // b = 4 NEAR over 4 pets stakes 4·ln 4 = 5.55 NEAR, over a quarter of 20
    assert!(panics(&mut c, |c| { ctx(brain(), 0, T0); c.create_season_market("S1".into(), field.clone(), U64(T0 + 30 * NS_DAY), U128(4 * NEAR), None, Some(vec![5; 4]), None); }), "over a quarter");
    ctx(brain(), 0, T0);
    c.create_season_market("S1".into(), field, U64(T0 + 30 * NS_DAY), U128(3 * NEAR), None, Some(vec![5; 4]), None);
}

// ===================================================================== revenue, 28 Oct 2026

/// A Sunday-style market proposed with `outcome` as champion and made final.
fn ended(c: &mut Contract, id: u64, outcome: &str) {
    ctx(brain(), 0, T0 + 2 * HOUR);
    c.resolve_tournament(U64(id), outcome.into());
    let end = c.get_market(U64(id)).unwrap().final_at.unwrap().0;
    ctx(carol(), 0, end);
    c.finalize(U64(id));
}

#[test]
fn rev_kibble_keeps_half_of_the_house_fees() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    buy(&mut c, alice(), id, 0, NEAR, T0 + 1);
    buy(&mut c, bob(), id, 1, NEAR, T0 + 2);
    let (house, t0) = (c.markets.get(&id).unwrap().fee_treasury, c.treasury);
    ended(&mut c, id, "1");
    assert_eq!(c.treasury - t0, house * 5_000 / 10_000, "Kibble's cut is half of the house's half");
}

#[test]
fn rev_a_referrer_earns_a_quarter_of_kibbles_cut_on_its_referrals() {
    let mut c = setup();
    upgrade7(&mut c);
    let dave = acct("dave.near");
    let id = market(&mut c, 3, NEAR);
    let f0 = c.markets.get(&id).unwrap().fee_treasury;
    let newbie = acct("newbie.near");
    ctx(newbie.clone(), NEAR, T0 + 1);
    c.buy(U64(id), 0, U128(0), Some(dave.clone()));
    let carol_house = c.markets.get(&id).unwrap().fee_treasury - f0;
    buy(&mut c, alice(), id, 1, NEAR, T0 + 2);
    assert_eq!(c.referral_of(newbie.clone()).referrer, Some(dave.clone()));
    // a referrer named on a later trade, or yourself, is ignored
    ctx(alice(), NEAR, T0 + 3);
    c.buy(U64(id), 1, U128(0), Some(dave.clone()));
    assert!(c.referral_of(alice()).referrer.is_none(), "only an account's first trade can name a referrer");
    let erin = acct("erin.near");
    ctx(erin.clone(), NEAR, T0 + 4);
    c.buy(U64(id), 2, U128(0), Some(erin.clone()));
    assert!(c.referral_of(erin.clone()).referrer.is_none(), "nobody refers themselves");
    assert_eq!(c.referral_of(dave.clone()).claimable.0, 0, "nothing until the market ends");
    let (house, t0) = (c.markets.get(&id).unwrap().fee_treasury, c.treasury);
    ended(&mut c, id, "1");
    let reward = carol_house * 5_000 / 10_000 * 2_500 / 10_000;
    assert_eq!(c.referral_of(dave.clone()).claimable.0, reward);
    assert_eq!(c.treasury - t0, house * 5_000 / 10_000 - reward, "the reward comes out of Kibble's cut");
    assert_eq!(c.referral_owed().0, reward);
    ctx(dave.clone(), 0, T0 + 3 * NS_DAY);
    let _ = c.claim_referral();
    assert_eq!(c.referral_of(dave.clone()).claimable.0, 0);
    assert_eq!(c.referral_owed().0, 0);
    assert!(panics(&mut c, |c| { ctx(acct("dave.near"), 0, T0 + 3 * NS_DAY); let _ = c.claim_referral(); }), "nothing left to claim");
}

#[test]
fn rev_a_void_market_pays_no_referral_and_the_window_ends() {
    let mut c = setup();
    upgrade7(&mut c);
    let dave = acct("dave.near");
    let id = market(&mut c, 3, NEAR);
    let newbie = acct("newbie.near");
    ctx(newbie.clone(), NEAR, T0 + 1);
    c.buy(U64(id), 0, U128(0), Some(dave.clone()));
    assert_eq!(c.referral_of(newbie.clone()).referrer, Some(dave.clone()));
    ctx(admin(), 1, T0 + 2);
    c.guardian_pause(U64(id), "test".into());
    ctx(admin(), 1, T0 + 3);
    rule_now(&mut c, id, None);
    c.guardian_void(U64(id));
    assert_eq!(c.referral_of(dave.clone()).claimable.0, 0, "a void refunds its fees, so no reward");
    assert_eq!(c.referral_owed().0, 0);
    // more than six months on, carol's trades no longer earn dave anything
    let late = T0 + crate::referral::REF_WINDOW_NS + NS_DAY;
    ctx(brain(), 0, late);
    let w = c.create_tournament_market("Q-late".into(), vec!["1".into(), "2".into(), "3".into()], U64(late + 2 * HOUR), U128(NEAR), Some(vec![owner_a()]), None, None, None, None, None).0;
    ctx(newbie.clone(), NEAR, late + 1);
    c.buy(U64(w), 0, U128(0), None);
    ctx(alice(), NEAR, late + 2);
    c.buy(U64(w), 1, U128(0), None);
    ctx(brain(), 0, late + 2 * HOUR);
    c.resolve_tournament(U64(w), "1".into());
    let end = c.get_market(U64(w)).unwrap().final_at.unwrap().0;
    ctx(carol(), 0, end);
    c.finalize(U64(w));
    assert_eq!(c.referral_of(dave).claimable.0, 0, "the referral window has closed");
    assert!(!c.referral_of(newbie).earning);
}

#[test]
fn rev_a_backer_pays_15_percent_of_a_gain_and_nothing_on_a_loss() {
    // a gain: the house wins a market (the only buyer backs a pet that loses)
    let mut c = setup();
    upgrade7(&mut c);
    super::deposit(&mut c, super::lp(), 100 * NEAR, T0);
    let id = market(&mut c, 3, NEAR);
    buy(&mut c, alice(), id, 0, 5 * NEAR, T0 + 1);
    ended(&mut c, id, "2");
    let sh = super::shares_of(&c, super::lp());
    let gross = c.quote_withdraw(U128(sh), None).0;
    let net = c.quote_withdraw(U128(sh), Some(super::lp())).0;
    let basis = 100 * NEAR - 3 * MILLI; // the first deposit keeps 0.003 NEAR for storage
    assert!(gross > basis, "the backer is up");
    let fee = (gross - basis) * 1_500 / 10_000;
    assert_eq!(gross - net, fee);
    let t0 = c.treasury;
    ctx(super::lp(), 0, T0 + 3 * NS_DAY);
    let _ = c.withdraw(U128(sh), None);
    assert_eq!(c.treasury - t0, fee, "the fee goes to the treasury");
    // a loss: the house loses a market (the buyer's pet wins)
    let mut c = setup();
    upgrade7(&mut c);
    super::deposit(&mut c, super::lp(), 100 * NEAR, T0);
    let id = market(&mut c, 3, NEAR);
    buy(&mut c, alice(), id, 0, 5 * NEAR, T0 + 1);
    ended(&mut c, id, "1");
    let sh = super::shares_of(&c, super::lp());
    assert_eq!(c.quote_withdraw(U128(sh), Some(super::lp())).0, c.quote_withdraw(U128(sh), None).0, "no fee on a loss");
    // the admin's own shares pay none
    let ash = super::shares_of(&c, admin());
    assert_eq!(c.quote_withdraw(U128(ash / 2), Some(admin())).0, c.quote_withdraw(U128(ash / 2), None).0);
}

// ===================================================================== verifiability, 28 Oct 2026

#[test]
fn trust_an_admin_ruling_on_a_traded_market_waits_a_day_in_the_open() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = proposed_tournament(&mut c, NEAR, "1");
    let bond = c.dispute_bond(U64(id)).0;
    ctx(carol(), bond, T0 + 2 * HOUR + 1);
    c.flag(U64(id), "x".into());
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 3 * HOUR); c.settle_flagged(U64(id), Some(1)); }), "unannounced");
    assert!(panics(&mut c, |c| { ctx(alice(), 1, T0 + 3 * HOUR); c.announce_ruling(U64(id), Some(1), "x".into()); }), "admin only");
    ctx(admin(), 1, T0 + 3 * HOUR);
    c.announce_ruling(U64(id), Some(1), "pet 2 won the final on the record".into());
    assert_eq!(c.ruling_of(U64(id)).unwrap().1 .0, T0 + 3 * HOUR + crate::RULING_LOCK_NS);
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 4 * HOUR); c.settle_flagged(U64(id), Some(1)); }), "before the day is out");
    assert!(panics(&mut c, |c| { ctx(admin(), 1, T0 + 3 * HOUR + crate::RULING_LOCK_NS); c.settle_flagged(U64(id), Some(0)); }), "only as announced");
    ctx(admin(), 1, T0 + 3 * HOUR + crate::RULING_LOCK_NS);
    c.settle_flagged(U64(id), Some(1));
    assert_eq!(c.get_market(U64(id)).unwrap().winner, Some(1));
    assert!(c.ruling_of(U64(id)).is_none(), "used up");
}

#[test]
fn trust_a_market_nobody_traded_can_be_voided_at_once() {
    let mut c = setup();
    upgrade7(&mut c);
    let id = market(&mut c, 3, NEAR);
    ctx(admin(), 1, T0 + 1);
    c.guardian_pause(U64(id), "opened at the wrong odds".into());
    ctx(admin(), 1, T0 + 2);
    c.guardian_void(U64(id));
    assert_eq!(c.get_market(U64(id)).unwrap().status, Status::Void);
}
