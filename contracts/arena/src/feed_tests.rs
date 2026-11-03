//! feed_daily jobs (hired errands, 2 Nov): a sitter pet feeds a target pet once a day from escrow.
//!
//! Every test keeps a model of the arena's balance (deposits in, feeds, credits and refunds out,
//! failed ones back) and checks after each step that the balance less everything owed is exactly
//! what the arena started with: the solvency invariant.
use super::*;
use near_sdk::mock::MockAction;
use near_sdk::test_utils::{accounts, get_created_receipts, get_logs, VMContextBuilder};
use near_sdk::{testing_env, PromiseResult, RuntimeFeesConfig};

const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
const MILLI: u128 = NEAR / 1000;
/// The arena's own money: far more than any test's storage.
const B0: u128 = 1_000 * NEAR;
const T0: u64 = 1_000;
const FIVE_MIN: u64 = 5 * 60_000_000_000;

fn admin() -> AccountId { accounts(0) }
fn pets() -> AccountId { accounts(1) }
fn brain() -> AccountId { accounts(2) }
/// the poster, who owns the target pet "2"
fn alice() -> AccountId { accounts(3) }
/// the sitter's owner (pet "7")
fn bob() -> AccountId { accounts(4) }
fn arena() -> AccountId { accounts(5) }
fn carol() -> AccountId { "carol.near".parse().unwrap() }

const TARGET: &str = "2";
const SITTER: &str = "7";

struct W {
    c: Contract,
    bal: u128,
    ts: u64,
    /// The fee of a tip whose credit is in flight: out of escrow, booked only once the credit lands
    /// (as `accept` does with a bounty's fee), so for that moment it is the arena's own.
    fee_in_flight: u128,
}

fn ctx(who: AccountId, deposit: u128, ts: u64, balance: u128) -> near_sdk::VMContext {
    VMContextBuilder::new()
        .current_account_id(arena())
        .signer_account_id(who.clone())
        .predecessor_account_id(who)
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .block_timestamp(ts)
        .account_balance(NearToken::from_yoctonear(balance))
        .build()
}

impl W {
    fn new() -> W {
        testing_env!(ctx(admin(), 0, T0, B0));
        let c = Contract::new(Config { admin: admin(), pets: pets(), brain: brain(), referee_fee_bps: 500, job_fee_bps: 500, sale_fee_bps: 300 });
        W { c, bal: B0, ts: T0, fee_in_flight: 0 }
    }
    /// `who` calls with `deposit` attached (already in the balance while the call runs).
    fn as_(&mut self, who: AccountId, deposit: u128) {
        self.bal += deposit;
        testing_env!(ctx(who, deposit, self.ts, self.bal));
    }
    /// The arena runs a callback that sees these promise results.
    fn cb(&mut self, results: Vec<PromiseResult>) {
        testing_env!(ctx(arena(), 0, self.ts, self.bal), near_sdk::test_vm_config(), RuntimeFeesConfig::test(), Default::default(), results);
    }
    /// Balance less everything owed is what the arena started with.
    fn solvent(&self) {
        assert_eq!(self.bal as i128 - self.c.owed().0 as i128, (B0 + self.fee_in_flight) as i128, "solvency invariant");
    }
    fn post(&mut self, per_feed: u128, days: u8, tip: u128) -> JobId {
        self.as_(alice(), (per_feed + tip) * days as u128);
        let j = self.c.post_job("feed_daily".into(), "h".into(), Some(FeedArgs { target_pet: TARGET.into(), per_feed: U128(per_feed), days, tip: U128(tip) }));
        self.solvent();
        j.id
    }
    fn assign(&mut self, id: JobId) {
        self.as_(bob(), 0);
        let _ = self.c.apply(id, SITTER.into());
        self.cb(vec![]);
        assert!(self.c.on_apply_checked(id, SITTER.into(), Ok(true)));
        self.as_(alice(), 0);
        self.c.assign(id, SITTER.into());
    }
    /// A posted and assigned errand: 7 days of 0.01 NEAR with a 0.002 NEAR tip.
    fn running(&mut self) -> JobId {
        let id = self.post(10 * MILLI, 7, 2 * MILLI);
        self.assign(id);
        id
    }
    fn feed(&self, id: JobId) -> FeedJob {
        side_get(StorageKey::FeedJobs, &id).expect("feed record")
    }
    fn job(&self, id: JobId) -> JobView {
        self.c.get_job(id).expect("job")
    }
    /// The brain starts today's feed: per_feed leaves with the promise.
    fn start(&mut self, id: JobId) {
        let per = self.feed(id).per_feed;
        self.as_(brain(), 0);
        let _ = self.c.run_feed(id);
        let feeds = calls("feed");
        assert_eq!(feeds.len(), 1, "one feed");
        assert_eq!(feeds[0].0, per, "the feed carries per_feed");
        assert!(feeds[0].2.contains(&format!("\"pet_id\":\"{}\"", TARGET)), "to the target: {}", feeds[0].2);
        self.bal -= per;
        self.solvent();
    }
    /// The feed's result comes back; returns the tip credit it sent (amount, reason), if any.
    fn feed_lands(&mut self, id: JobId, ok: bool) -> Option<(u128, String)> {
        if !ok {
            self.bal += self.feed(id).per_feed;
        }
        self.cb(vec![if ok { PromiseResult::Successful(b"{\"id\":\"2\"}".to_vec()) } else { PromiseResult::Failed }]);
        let promised = matches!(self.c.on_feed_done(id), PromiseOrValue::Promise(_));
        let credit = calls("credit").pop().map(|(amount, _, args)| (amount, args));
        assert_eq!(promised, credit.is_some());
        if let Some((amount, _)) = &credit {
            self.bal -= amount;
            self.fee_in_flight = job_split(id, self.feed(id).tip).0;
        }
        self.solvent();
        credit
    }
    /// The tip's credit comes back.
    fn tip_lands(&mut self, id: JobId, t: OwedTip, first: bool, ok: bool) -> bool {
        if !ok {
            self.bal += t.pay;
        }
        self.fee_in_flight = 0;
        self.cb(vec![if ok { PromiseResult::Successful(b"{}".to_vec()) } else { PromiseResult::Failed }]);
        let r = self.c.on_tip_credited(id, t, first);
        self.solvent();
        r
    }
    /// One whole day, everything landing.
    fn day(&mut self, id: JobId) {
        self.start(id);
        let f = self.feed(id);
        let (amount, args) = self.feed_lands(id, true).expect("a tip credit");
        let last = f.fed + 1 == f.days;
        let (fee, pay) = job_split(id, f.tip);
        assert_eq!(amount, pay);
        assert!(args.contains(&format!("\"reason\":\"{}:feed:{}\"", if last { "job" } else { "errand" }, id)), "{}", args);
        assert!(self.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last, since: self.ts }, true, true));
    }
    fn later(&mut self, ns: u64) {
        self.ts += ns;
    }
}

fn calls(name: &str) -> Vec<(u128, AccountId, String)> {
    get_created_receipts()
        .into_iter()
        .flat_map(|r| {
            let to = r.receiver_id.clone();
            r.actions.into_iter().map(move |a| (to.clone(), a))
        })
        .filter_map(|(to, a)| match a {
            MockAction::FunctionCallWeight { method_name, args, attached_deposit, .. } if method_name == name.as_bytes() => Some((attached_deposit.as_yoctonear(), to, String::from_utf8_lossy(&args).into_owned())),
            MockAction::Transfer { deposit, .. } if name == "transfer" => Some((deposit.as_yoctonear(), to, String::new())),
            _ => None,
        })
        .collect()
}

fn args(per_feed: u128, days: u8, tip: u128) -> Option<FeedArgs> {
    Some(FeedArgs { target_pet: TARGET.into(), per_feed: U128(per_feed), days, tip: U128(tip) })
}

// ------------------------------------------------------------------ posting

#[test]
fn post_holds_the_whole_errand_in_escrow() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 7, 2 * MILLI);
    let j = w.job(id);
    assert_eq!(j.kind, "feed_daily");
    assert_eq!(j.status, JobStatus::Open);
    assert_eq!(j.bounty.0, 84 * MILLI, "(0.01 + 0.002) × 7");
    assert_eq!(w.c.owed().0, 84 * MILLI);
    let f = j.feed.clone().expect("feed view");
    assert_eq!((f.target_pet.as_str(), f.per_feed.0, f.tip.0, f.days, f.fed), (TARGET, 10 * MILLI, 2 * MILLI, 7, 0));
    assert!(f.last_at.is_none() && f.next_at.is_none() && f.owed_tip.is_none());
}

#[test]
fn view_json_flattens_the_job_and_adds_feed() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    let v = near_sdk::serde_json::to_value(w.job(id)).unwrap();
    assert_eq!(v["kind"], "feed_daily");
    assert_eq!(v["status"], "open");
    assert_eq!(v["feed"]["per_feed"], (10 * MILLI).to_string());
    assert_eq!(v["feed"]["days"], 1);
    // other kinds show feed: null
    w.as_(alice(), NEAR / 100);
    let n = w.c.post_job("naming".into(), "h".into(), None);
    assert!(near_sdk::serde_json::to_value(w.job(n.id)).unwrap()["feed"].is_null());
}

#[test]
#[should_panic(expected = "Attach exactly (per_feed + tip) × days")]
fn deposit_short_by_one_yocto_is_refused() {
    let mut w = W::new();
    w.as_(alice(), 84 * MILLI - 1);
    w.c.post_job("feed_daily".into(), "h".into(), args(10 * MILLI, 7, 2 * MILLI));
}

#[test]
#[should_panic(expected = "Attach exactly (per_feed + tip) × days")]
fn deposit_over_by_one_yocto_is_refused() {
    let mut w = W::new();
    w.as_(alice(), 84 * MILLI + 1);
    w.c.post_job("feed_daily".into(), "h".into(), args(10 * MILLI, 7, 2 * MILLI));
}

#[test]
#[should_panic(expected = "per_feed is at least 0.001 NEAR")]
fn per_feed_below_the_pets_minimum_is_refused() {
    let mut w = W::new();
    w.as_(alice(), (MILLI - 1) * 3);
    w.c.post_job("feed_daily".into(), "h".into(), args(MILLI - 1, 3, 0));
}

#[test]
fn per_feed_at_the_minimum_with_no_tip_is_fine() {
    let mut w = W::new();
    let id = w.post(MILLI, 10, 0);
    assert_eq!(w.job(id).bounty.0, 10 * MILLI, "ten days of the smallest feed make the 0.01 NEAR floor");
}

#[test]
#[should_panic(expected = "days is 1 to 30")]
fn zero_days_is_refused() {
    let mut w = W::new();
    w.as_(alice(), 0);
    w.c.post_job("feed_daily".into(), "h".into(), args(MILLI, 0, 0));
}

#[test]
#[should_panic(expected = "days is 1 to 30")]
fn thirty_one_days_is_refused() {
    let mut w = W::new();
    w.as_(alice(), 31 * MILLI);
    w.c.post_job("feed_daily".into(), "h".into(), args(MILLI, 31, 0));
}

#[test]
fn thirty_days_is_fine() {
    let mut w = W::new();
    let id = w.post(MILLI, 30, MILLI);
    assert_eq!(w.job(id).bounty.0, 60 * MILLI);
}

#[test]
#[should_panic(expected = "A feed_daily job takes feed")]
fn feed_daily_without_feed_is_refused() {
    let mut w = W::new();
    w.as_(alice(), NEAR);
    w.c.post_job("feed_daily".into(), "h".into(), None);
}

#[test]
#[should_panic(expected = "Only a feed_daily job takes feed")]
fn feed_on_another_kind_is_refused() {
    let mut w = W::new();
    w.as_(alice(), NEAR);
    w.c.post_job("naming".into(), "h".into(), args(MILLI, 1, 0));
}

#[test]
#[should_panic(expected = "Bad pet id")]
fn a_bad_target_pet_is_refused() {
    let mut w = W::new();
    w.as_(alice(), MILLI);
    w.c.post_job("feed_daily".into(), "h".into(), Some(FeedArgs { target_pet: "two".into(), per_feed: U128(MILLI), days: 1, tip: U128(0) }));
}

#[test]
#[should_panic(expected = "Too much")]
fn an_overflowing_errand_is_refused() {
    let mut w = W::new();
    w.as_(alice(), 0);
    w.c.post_job("feed_daily".into(), "h".into(), args(u128::MAX / 2, 30, 0));
}

#[test]
#[should_panic(expected = "A pet can't be hired to feed itself")]
fn the_target_cannot_be_its_own_sitter() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.as_(bob(), 0);
    let _ = w.c.apply(id, TARGET.into());
}

// ------------------------------------------------------------ kind refusals

#[test]
#[should_panic(expected = "runs day by day with run_feed")]
fn deliver_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.as_(brain(), 0);
    w.c.deliver(id, "out".into());
}

#[test]
#[should_panic(expected = "runs day by day with run_feed")]
fn accept_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.as_(alice(), 0);
    let _ = w.c.accept(id, 5);
}

#[test]
#[should_panic(expected = "runs day by day with run_feed")]
fn reject_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.as_(alice(), 0);
    let _ = w.c.reject(id);
}

#[test]
#[should_panic(expected = "runs day by day with run_feed")]
fn claim_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.later(8 * DAY_NS);
    w.as_(bob(), 0);
    let _ = w.c.claim_job(id);
}

#[test]
#[should_panic(expected = "Not a feed_daily job")]
fn run_feed_on_another_kind_is_refused() {
    let mut w = W::new();
    w.as_(alice(), NEAR / 100);
    let j = w.c.post_job("naming".into(), "h".into(), None);
    w.as_(brain(), 0);
    let _ = w.c.run_feed(j.id);
}

#[test]
#[should_panic(expected = "Only the poster (or the brain) feeds an errand that has no sitter")]
fn a_stranger_may_not_run_an_errand_that_has_no_sitter() {
    let mut w = W::new();
    let id = w.post(4 * MILLI, 3, 0);
    w.as_(carol(), 0);
    let _ = w.c.run_feed(id);
}

// ----------------------------------------------------------------- running

#[test]
fn a_run_moves_exactly_one_day() {
    let mut w = W::new();
    let id = w.running();
    w.later(DAY_NS / 3); // the first day may run any time after assign
    let before = w.c.owed().0;
    w.day(id);
    let j = w.job(id);
    let f = j.feed.clone().unwrap();
    assert_eq!(f.fed, 1);
    assert_eq!(f.last_at.unwrap().0, w.ts);
    assert_eq!(f.next_at.unwrap().0, w.ts + DAY_NS - FIVE_MIN);
    assert_eq!(j.status, JobStatus::Assigned);
    assert_eq!(j.bounty.0, 72 * MILLI, "six days left in escrow");
    let fee = 2 * MILLI * 500 / 10_000;
    assert_eq!(w.c.owed().0, before - 12 * MILLI + fee, "one day left escrow; the tip's fee is booked");
    assert_eq!(w.c.fees_balance().0, fee);
}

#[test]
fn the_feed_callback_emits_feed_done() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.feed_lands(id, true);
    let ev = get_logs().into_iter().find(|l| l.contains("\"feed_done\"")).expect("feed_done event");
    assert!(ev.starts_with("EVENT_JSON:"));
    let v: near_sdk::serde_json::Value = near_sdk::serde_json::from_str(&ev["EVENT_JSON:".len()..]).unwrap();
    assert_eq!(v["data"]["job_id"], id.to_string());
    assert_eq!(v["data"]["n"], 1);
    assert_eq!(v["data"]["target_pet"], TARGET);
    assert_eq!(v["data"]["sitter"], SITTER);
}

#[test]
#[should_panic(expected = "Too early: one feed a day")]
fn a_second_feed_too_early_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.day(id);
    w.later(DAY_NS - FIVE_MIN - 1);
    w.as_(brain(), 0);
    let _ = w.c.run_feed(id);
}

#[test]
fn the_next_feed_may_run_five_minutes_early() {
    let mut w = W::new();
    let id = w.running();
    w.day(id);
    w.later(DAY_NS - FIVE_MIN);
    w.day(id);
    assert_eq!(w.feed(id).fed, 2);
}

#[test]
#[should_panic(expected = "Today's feed is already on its way")]
fn a_run_while_the_feed_is_in_flight_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.as_(brain(), 0);
    let _ = w.c.run_feed(id);
}

#[test]
fn a_failed_feed_keeps_the_escrow_and_can_be_run_again() {
    let mut w = W::new();
    let id = w.running();
    let owed = w.c.owed().0;
    w.start(id);
    assert_eq!(w.job(id).bounty.0, 74 * MILLI, "the feed's NEAR left escrow with the promise");
    assert!(w.feed_lands(id, false).is_none(), "no tip for a day that did not happen");
    let f = w.feed(id);
    assert_eq!((f.fed, f.last_at), (0, 0), "the day does not count");
    assert_eq!(w.job(id).bounty.0, 84 * MILLI);
    assert_eq!(w.c.owed().0, owed, "nothing moved");
    // retried at once (no 24 hours to wait)
    w.day(id);
    assert_eq!(w.feed(id).fed, 1);
}

#[test]
fn the_whole_errand_ends_accepted_unrated_and_counts_one_job() {
    let mut w = W::new();
    let id = w.post(5 * MILLI, 3, MILLI);
    w.assign(id);
    let mut reasons = vec![];
    for d in 0..3 {
        if d > 0 {
            w.later(DAY_NS);
        }
        w.start(id);
        let (_, args) = w.feed_lands(id, true).unwrap();
        reasons.push(args);
        let f = w.feed(id);
        let (fee, pay) = job_split(id, MILLI);
        w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: f.fed == 3, since: w.ts }, true, true);
    }
    // only the last credit's reason starts with "job": the pets contract counts jobs_done once
    assert_eq!(reasons.iter().filter(|r| r.contains("\"reason\":\"job:feed:")).count(), 1);
    assert!(reasons[2].contains(&format!("\"reason\":\"job:feed:{}\"", id)));
    assert!(reasons[..2].iter().all(|r| r.contains("\"reason\":\"errand:feed:")));
    let j = w.job(id);
    assert_eq!(j.status, JobStatus::Accepted);
    assert_eq!(j.rating, None, "unrated");
    assert_eq!(j.bounty.0, 0, "the escrow is spent");
    assert!(side_get::<u64, u64>(StorageKey::JobEndedAt, &id).is_some());
    assert_eq!(w.c.owed().0, w.c.fees_balance().0, "only the fees are left owed");
    assert_eq!(w.c.fees_balance().0, 3 * (MILLI * 500 / 10_000));
    assert!(w.job(id).feed.unwrap().next_at.is_none());
    assert!(w.c.feed_jobs_due(Some(U64(w.ts + 10 * DAY_NS))).is_empty());
}

#[test]
#[should_panic(expected = "This errand has ended")]
fn an_ended_errand_runs_no_more() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.assign(id);
    w.start(id);
    w.feed_lands(id, true).expect("the last day credits even with no tip");
    w.later(2 * DAY_NS);
    w.as_(brain(), 0);
    let _ = w.c.run_feed(id);
}

#[test]
fn a_tipless_errand_credits_only_on_its_last_day() {
    let mut w = W::new();
    let id = w.post(5 * MILLI, 2, 0);
    w.assign(id);
    w.start(id);
    assert!(w.feed_lands(id, true).is_none(), "no tip, no credit");
    w.later(DAY_NS);
    w.start(id);
    let (amount, args) = w.feed_lands(id, true).expect("the last day credits");
    assert_eq!(amount, 0);
    assert!(args.contains("\"reason\":\"job:feed:"));
    assert!(w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay: 0, fee: 0, last: true, since: w.ts }, true, true));
    assert_eq!(w.job(id).status, JobStatus::Accepted);
}

// ------------------------------------------------------------- who may run

#[test]
fn the_sitters_owner_may_run_it() {
    let mut w = W::new();
    let id = w.running();
    w.as_(bob(), 0);
    let _ = w.c.run_feed(id);
    let checks = calls("is_owner");
    assert_eq!(checks.len(), 1);
    assert!(checks[0].2.contains(&format!("\"pet_id\":\"{}\"", SITTER)) && checks[0].2.contains(bob().as_str()));
    assert!(calls("feed").is_empty(), "nothing is fed before the check comes back");
    w.cb(vec![]);
    assert!(matches!(w.c.on_run_checked(id, Ok(true)), PromiseOrValue::Promise(_)));
    assert_eq!(calls("feed")[0].0, 10 * MILLI);
    w.bal -= 10 * MILLI;
    w.solvent();
    w.feed_lands(id, true).unwrap();
    assert_eq!(w.feed(id).fed, 1);
}

#[test]
fn a_stranger_may_not_run_it() {
    let mut w = W::new();
    let id = w.running();
    let owed = w.c.owed().0;
    w.as_(carol(), 0);
    let _ = w.c.run_feed(id);
    w.cb(vec![]);
    assert!(matches!(w.c.on_run_checked(id, Ok(false)), PromiseOrValue::Value(false)));
    assert!(calls("feed").is_empty());
    // a check that failed counts as no
    assert!(matches!(w.c.on_run_checked(id, Err(PromiseError::Failed)), PromiseOrValue::Value(false)));
    assert_eq!(w.c.owed().0, owed);
    assert!(!in_flight(StorageKey::JobsInFlight, id));
    w.solvent();
}

#[test]
fn an_owner_check_that_lands_after_the_day_ran_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.as_(bob(), 0);
    let _ = w.c.run_feed(id);
    // the clock ran the day meanwhile
    w.day(id);
    w.cb(vec![]);
    assert!(matches!(w.c.on_run_checked(id, Ok(true)), PromiseOrValue::Value(false)));
    assert_eq!(w.feed(id).fed, 1);
}

#[test]
#[test]
fn a_stray_feed_callback_moves_nothing() {
    // the wasm refuses any caller but the arena (#[private]); and even the arena's own call does
    // nothing unless a feed is in flight for that job
    let mut w = W::new();
    let id = w.running();
    w.cb(vec![PromiseResult::Failed]);
    assert!(matches!(w.c.on_feed_done(id), PromiseOrValue::Value(false)));
    w.cb(vec![PromiseResult::Failed]);
    assert!(!w.c.on_tip_credited(id, OwedTip { pet: SITTER.into(), poster: alice(), pay: MILLI, fee: 0, last: false, since: w.ts }, true));
    assert_eq!(w.job(id).bounty.0, 84 * MILLI);
    assert!(side_get::<u64, OwedTip>(StorageKey::OwedTips, &id).is_none());
    w.solvent();
}

// ----------------------------------------------------------------- cancels

#[test]
fn cancel_after_three_of_seven_refunds_four_days() {
    let mut w = W::new();
    let id = w.running();
    for d in 0..3 {
        if d > 0 {
            w.later(DAY_NS);
        }
        w.day(id);
    }
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    let t = calls("transfer");
    assert_eq!(t.len(), 1);
    assert_eq!((t[0].0, t[0].1.clone()), (4 * 12 * MILLI, alice()), "(0.01 + 0.002) × (7 − 3) back to the poster");
    assert_eq!(w.job(id).status, JobStatus::Refunded);
    // a refunding job's bounty still counts as owed until on_refunded: this transfer pays it off
    w.bal -= 4 * 12 * MILLI;
    w.cb(vec![]);
    w.c.on_refunded(id, JobStatus::Assigned, Ok(()));
    assert!(w.c.get_job(id).is_none());
    assert!(side_get::<u64, FeedJob>(StorageKey::FeedJobs, &id).is_none(), "the feed record goes with the job");
    assert_eq!(w.c.owed().0, w.c.fees_balance().0);
    w.solvent();
}

#[test]
fn the_poster_may_cancel_an_assigned_errand_at_once() {
    let mut w = W::new();
    let id = w.running();
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    assert_eq!(calls("transfer")[0].0, 84 * MILLI);
}

#[test]
fn a_failed_refund_puts_the_errand_back_running() {
    let mut w = W::new();
    let id = w.running();
    w.day(id);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    w.cb(vec![]);
    w.c.on_refunded(id, JobStatus::Assigned, Err(PromiseError::Failed));
    assert_eq!(w.job(id).status, JobStatus::Assigned);
    assert_eq!(w.job(id).bounty.0, 72 * MILLI);
    w.solvent();
}

#[test]
#[should_panic(expected = "Today's feed is still on its way")]
fn cancel_while_a_feed_is_in_flight_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
}

#[test]
#[should_panic(expected = "Not your job")]
fn the_sitter_cannot_cancel_it() {
    let mut w = W::new();
    let id = w.running();
    w.later(20 * DAY_NS);
    w.as_(bob(), 0);
    let _ = w.c.cancel_job(id);
}

#[test]
#[should_panic(expected = "This errand has ended")]
fn an_ended_errand_cannot_be_cancelled() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.assign(id);
    w.start(id);
    w.feed_lands(id, true);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
}

// -------------------------------------------------------------- owed tips

#[test]
fn a_failed_tip_is_owed_and_retry_tip_pays_it() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    let (pay, _) = w.feed_lands(id, true).unwrap();
    let (fee, p) = job_split(id, 2 * MILLI);
    assert_eq!(pay, p);
    let t = OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: w.ts };
    assert!(!w.tip_lands(id, t, true, false));
    assert_eq!(w.feed(id).fed, 1, "the feed landed: the day counts");
    assert_eq!(w.job(id).feed.unwrap().owed_tip.unwrap().0, pay);
    assert_eq!(w.c.fees_balance().0, 0, "the fee waits for the credit");
    // anyone re-issues it
    w.as_(carol(), 0);
    assert!(matches!(w.c.retry_tip(id), PromiseOrValue::Promise(_)));
    let c = calls("credit");
    assert_eq!(c[0].0, pay);
    assert!(c[0].2.contains("errand:feed:"));
    w.bal -= pay;    w.fee_in_flight = fee;
    w.solvent();
    assert!(w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: T0 }, false, true));
    assert!(w.job(id).feed.unwrap().owed_tip.is_none());
    assert_eq!(w.c.fees_balance().0, fee);
}

#[test]
fn a_retry_that_fails_again_stays_owed() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    let (pay, _) = w.feed_lands(id, true).unwrap();
    let (fee, _) = job_split(id, 2 * MILLI);
    let t = OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: w.ts };
    w.tip_lands(id, t.clone(), true, false);
    w.as_(carol(), 0);
    let _ = w.c.retry_tip(id);
    w.bal -= pay;    w.fee_in_flight = fee;
    assert!(!w.tip_lands(id, t, false, false));
    assert_eq!(w.job(id).feed.unwrap().owed_tip.unwrap().0, pay);
}

#[test]
fn owed_tips_of_several_days_add_up() {
    let mut w = W::new();
    let id = w.running();
    let (fee, pay) = job_split(id, 2 * MILLI);
    for d in 0..2 {
        if d > 0 {
            w.later(DAY_NS);
        }
        w.start(id);
        w.feed_lands(id, true).unwrap();
        w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: w.ts }, true, false);
    }
    let t: OwedTip = side_get(StorageKey::OwedTips, &id).unwrap();
    assert_eq!((t.pay, t.fee, t.since), (2 * pay, 2 * fee, T0), "summed, owed since the first");
    w.solvent();
}

#[test]
fn the_poster_takes_back_tips_owed_for_thirty_days() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    let (pay, _) = w.feed_lands(id, true).unwrap();
    let (fee, _) = job_split(id, 2 * MILLI);
    w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: w.ts }, true, false);
    // before 30 days the poster's call only retries the sitter
    w.later(29 * DAY_NS);
    w.as_(alice(), 0);
    let _ = w.c.retry_tip(id);
    assert_eq!(calls("credit").len(), 1);
    w.bal -= pay;    w.fee_in_flight = fee;
    w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: T0 }, false, false);
    w.later(DAY_NS + 1);
    w.as_(alice(), 0);
    let _ = w.c.retry_tip(id);
    assert!(calls("credit").is_empty());
    let t = calls("transfer");
    assert_eq!((t[0].0, t[0].1.clone()), (pay + fee, alice()), "the whole tip, fee and all");
    w.bal -= pay + fee;
    w.solvent();
}

#[test]
#[should_panic(expected = "No tip is owed for that job")]
fn retry_tip_with_nothing_owed_is_refused() {
    let mut w = W::new();
    let id = w.running();
    w.as_(carol(), 0);
    let _ = w.c.retry_tip(id);
}

#[test]
fn the_reservation_is_given_back_once_even_when_the_last_tip_is_retried() {
    let mut w = W::new();
    let id = w.post(9 * MILLI, 1, MILLI);
    w.assign(id);
    assert_eq!(total(T_RESERVED), JOB_RESERVE);
    w.start(id);
    let (pay, _) = w.feed_lands(id, true).unwrap();
    let (fee, _) = job_split(id, MILLI);
    let t = OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: true, since: w.ts };
    w.tip_lands(id, t.clone(), true, false);
    assert_eq!(total(T_RESERVED), 0, "the errand grows no more");
    // another job holds a reservation the retry must not eat
    w.as_(alice(), NEAR / 100);
    w.c.post_job("naming".into(), "h".into(), None);
    assert_eq!(total(T_RESERVED), JOB_RESERVE);
    w.as_(carol(), 0);
    let _ = w.c.retry_tip(id);
    assert!(calls("credit")[0].2.contains("job:feed:"), "a retried last tip still counts the job");
    w.bal -= pay;    w.fee_in_flight = fee;
    w.tip_lands(id, t, false, true);
    assert_eq!(total(T_RESERVED), JOB_RESERVE);
}

// ------------------------------------------------------------ prune, views

#[test]
fn an_ended_errand_is_pruned_after_thirty_days() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.assign(id);
    w.start(id);
    w.feed_lands(id, true).unwrap();
    w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay: 0, fee: 0, last: true, since: w.ts }, true, true);
    assert!(w.c.prunable_jobs(None, None).ids.is_empty());
    w.later(PRUNE_AFTER_NS + 1);
    w.as_(carol(), 0);
    assert_eq!(w.c.prunable_jobs(None, None).ids, vec![id]);
    w.c.prune_job(id);
    assert!(w.c.get_job(id).is_none());
    assert!(side_get::<u64, FeedJob>(StorageKey::FeedJobs, &id).is_none());
    w.solvent();
}

#[test]
#[should_panic(expected = "Only an ended job can be cleared")]
fn a_running_errand_cannot_be_pruned() {
    let mut w = W::new();
    let id = w.running();
    w.later(PRUNE_AFTER_NS + 1);
    w.as_(carol(), 0);
    w.c.prune_job(id);
}

#[test]
fn feed_jobs_due_lists_what_the_clock_should_run() {
    let mut w = W::new();
    let open = w.post(5 * MILLI, 2, 0);
    let fresh = w.running();
    let fed = w.running();
    w.day(fed);
    let flying = w.running();
    w.start(flying);
    w.as_(alice(), NEAR / 100);
    w.c.post_job("naming".into(), "h".into(), None);
    let mut due = w.c.feed_jobs_due(None);
    due.sort();
    assert_eq!(due, vec![open, fresh], "the open one too (it runs with no sitter); not one fed today, not one in flight");
    let t = U64(w.ts + DAY_NS - FIVE_MIN);
    let mut due = w.c.feed_jobs_due(Some(t));
    due.sort();
    assert_eq!(due, vec![open, fresh, fed], "the fed one is due again 24 hours (less 5 minutes) on");
    assert!(!w.c.feed_jobs_due(Some(U64(t.0 - 1))).contains(&fed));
}

#[test]
fn solvency_holds_through_a_messy_errand() {
    let mut w = W::new();
    let id = w.post(3 * MILLI, 5, 7 * MILLI / 10);
    w.assign(id);
    let (fee, pay) = job_split(id, 7 * MILLI / 10);
    let tip = |w: &W, last| OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last, since: w.ts };
    // day 1: the feed fails, then lands; the tip fails
    w.start(id);
    w.feed_lands(id, false);
    w.start(id);
    w.feed_lands(id, true).unwrap();
    let t = tip(&w, false);
    w.tip_lands(id, t, true, false);
    // day 2: clean
    w.later(DAY_NS);
    w.day(id);
    // the owed tip is retried and lands
    w.as_(carol(), 0);
    let _ = w.c.retry_tip(id);
    w.bal -= pay;    w.fee_in_flight = fee;
    w.solvent();
    let t = OwedTip { since: T0, ..tip(&w, false) };
    w.tip_lands(id, t, false, true);
    // day 3, then the poster cancels: two days back
    w.later(DAY_NS);
    w.day(id);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    let back = calls("transfer")[0].0;
    assert_eq!(back, 2 * (3 * MILLI + 7 * MILLI / 10));
    w.bal -= back;
    w.cb(vec![]);
    w.c.on_refunded(id, JobStatus::Assigned, Ok(()));
    w.solvent();
    assert_eq!(w.c.owed().0, w.c.fees_balance().0);
    assert_eq!(w.c.fees_balance().0, 3 * fee);
}

#[test]
fn other_job_kinds_still_post_as_before() {
    let mut w = W::new();
    for k in ["naming", "summary", "writing"] {
        w.as_(alice(), NEAR / 100);
        assert_eq!(w.c.post_job(k.into(), "h".into(), None).kind, k);
    }
    assert!(side_get::<u64, FeedJob>(StorageKey::FeedJobs, &1).is_none());
    w.solvent();
}

// ------------------------------------------------ the audit of 2 Nov: follow-ups

#[test]
fn the_attached_gas_adds_up_within_what_run_feed_is_given() {
    let tgas = |g: Gas| g.as_tgas();
    let (own, feed, done, checked, pets, cb) = (tgas(GAS_HOP_OWN), tgas(GAS_FEED), tgas(GAS_FEED_DONE), tgas(GAS_RUN_CHECKED), tgas(GAS_PETS_CALL), tgas(GAS_CALLBACK));
    assert!(done >= 60 && done <= 70, "on_feed_done gets its own 60 to 70 Tgas");
    // on_feed_done: its own work, then pets.credit and on_tip_credited
    assert!(done >= pets + cb + own, "on_feed_done {} < credit {} + callback {} + own {}", done, pets, cb, own);
    // on_run_checked: its own work, then the feed and on_feed_done
    assert!(checked >= feed + done + own, "on_run_checked {} < feed {} + feed_done {} + own {}", checked, feed, done, own);
    // the brain's run_feed: its own work, then the feed and on_feed_done
    assert!(tgas(GAS_RUN_FEED_BRAIN) >= feed + done + own, "the brain's 100 Tgas don't cover the chain");
    // the owner's run_feed: its own work, the is_owner view, then on_run_checked
    assert!(tgas(GAS_RUN_FEED_OWNER) >= pets + checked + own, "the owner's 150 Tgas don't cover the chain");
}

#[test]
fn start_feed_attaches_the_feed_done_gas_to_its_callback() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    let done: Vec<_> = get_created_receipts()
        .into_iter()
        .flat_map(|r| r.actions)
        .filter_map(|a| match a {
            MockAction::FunctionCallWeight { method_name, prepaid_gas, .. } if method_name == b"on_feed_done" => Some(prepaid_gas),
            _ => None,
        })
        .collect();
    assert_eq!(done, vec![GAS_FEED_DONE]);
}

#[test]
#[should_panic(expected = "An errand is at least 0.01 NEAR all told")]
fn a_one_day_errand_of_the_smallest_feed_is_refused() {
    let mut w = W::new();
    w.post(MILLI, 1, 0);
}

#[test]
#[should_panic(expected = "An errand is at least 0.01 NEAR all told")]
fn an_errand_one_yocto_under_the_floor_is_refused() {
    let mut w = W::new();
    w.post(9 * MILLI + MILLI - 1, 1, 0);
}

#[test]
fn the_tip_counts_towards_the_errands_floor() {
    let mut w = W::new();
    let id = w.post(MILLI, 1, 9 * MILLI);
    assert_eq!(w.job(id).bounty.0, 10 * MILLI);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { w.as_(alice(), 10 * MILLI - 1); w.c.post_job("feed_daily".into(), "h".into(), args(MILLI, 1, 9 * MILLI - 1)); })).is_err());
}

#[test]
#[should_panic(expected = "Only the admin may call this")]
fn unstick_job_refuses_a_stranger() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.later(DAY_NS);
    w.as_(alice(), 1);
    w.c.unstick_job(id);
}

#[test]
#[should_panic(expected = "Requires attached deposit of exactly 1 yoctoNEAR")]
fn unstick_job_takes_one_yocto() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.later(DAY_NS);
    w.as_(admin(), 0);
    w.c.unstick_job(id);
}

#[test]
#[should_panic(expected = "Nothing of this job's is moving")]
fn unstick_job_refuses_a_job_not_in_flight() {
    let mut w = W::new();
    let id = w.running();
    w.later(DAY_NS);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
}

#[test]
#[should_panic(expected = "Only a running errand can be stuck")]
fn unstick_job_refuses_an_ended_errand() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.assign(id);
    w.start(id);
    w.feed_lands(id, true).unwrap();
    // the last tip is in flight on an accepted job: that is on_tip_credited's to finish, not the admin's
    w.later(DAY_NS);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
}

#[test]
#[should_panic(expected = "Only a running errand can be stuck")]
fn unstick_job_refuses_another_kind() {
    let mut w = W::new();
    w.as_(alice(), NEAR / 100);
    let j = w.c.post_job("naming".into(), "h".into(), None);
    w.as_(admin(), 1);
    w.c.unstick_job(j.id);
}

#[test]
#[should_panic(expected = "Give the callback a day first")]
fn unstick_job_refuses_under_a_day() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.later(DAY_NS - 1);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
}

#[test]
fn unstick_job_clears_the_marker_after_a_day_and_cancel_then_works() {
    let mut w = W::new();
    let id = w.running();
    w.later(DAY_NS / 2);
    w.start(id);
    let bounty = w.job(id).bounty.0;
    let owed = w.c.owed().0;
    assert!(w.c.feed_jobs_due(None).is_empty());
    w.later(DAY_NS);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
    w.bal -= 1; // the admin's yocto is not the model's
    assert!(near_sdk::test_utils::get_logs().iter().any(|l| l.contains("\"event\":\"job_unstuck\"") && l.contains(&format!("\"job_id\":\"{}\"", id))));
    assert!(!in_flight(StorageKey::JobsInFlight, id));
    assert_eq!(w.feed(id).fed, 0, "the day that never came back does not count");
    assert_eq!(w.job(id).bounty.0, bounty, "no balance moved");
    assert_eq!(w.c.owed().0, owed);
    w.solvent();
    assert_eq!(w.c.feed_jobs_due(None), vec![id], "the day may be run again");
    // and the poster may cancel for the days left
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    assert_eq!(calls("transfer")[0].0, bounty);
    // a feed callback that lands late does nothing
    w.bal -= bounty;
    w.cb(vec![]);
    w.c.on_refunded(id, JobStatus::Assigned, Ok(()));
    w.solvent();
    assert!(w.c.get_job(id).is_none());
}

#[test]
fn unstick_job_is_once_and_a_late_callback_moves_nothing() {
    let mut w = W::new();
    let id = w.running();
    w.start(id);
    w.later(DAY_NS);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { w.as_(admin(), 1); w.c.unstick_job(id); })).is_err(), "at most once");
    let before = w.c.owed().0;
    w.cb(vec![PromiseResult::Successful(b"{}".to_vec())]);
    assert!(matches!(w.c.on_feed_done(id), PromiseOrValue::Value(false)));
    assert_eq!(w.feed(id).fed, 0);
    assert_eq!(w.c.owed().0, before);
}

#[test]
fn unstick_job_counts_the_day_from_a_marker_without_a_time() {
    // a job stuck under the previous release has a bool marker: the day counts from the last feed
    let mut w = W::new();
    let id = w.running();
    w.later(DAY_NS / 2);
    w.day(id);
    let last = w.feed(id).last_at;
    side_set(StorageKey::JobsInFlight, id, true);
    assert_eq!(in_flight_since(id), None);
    w.ts = last + DAY_NS - 1;
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { w.as_(admin(), 1); w.c.unstick_job(id); })).is_err(), "under a day since the last feed");
    w.ts = last + DAY_NS;
    w.as_(admin(), 1);
    w.c.unstick_job(id);
    assert!(!in_flight(StorageKey::JobsInFlight, id));
}

#[test]
fn an_errand_with_a_tip_still_owed_is_not_pruned() {
    let mut w = W::new();
    let id = w.post(9 * MILLI, 1, MILLI);
    w.assign(id);
    w.start(id);
    let (pay, _) = w.feed_lands(id, true).unwrap();
    let (fee, _) = job_split(id, MILLI);
    w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: true, since: w.ts }, true, false);
    assert_eq!(w.job(id).status, JobStatus::Accepted);
    w.later(PRUNE_AFTER_NS + 1);
    w.as_(carol(), 0);
    assert!(w.c.prunable_jobs(None, None).ids.is_empty(), "not listed as prunable");
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.c.prune_job(id)));
    assert!(r.is_err(), "the tip is still owed");
    assert!(w.c.get_job(id).is_some());
    assert!(in_flight(StorageKey::OwedTips, id), "the owed record is untouched");
    w.solvent();
    // once the poster takes the tip back (30 days on), the errand can go
    w.as_(alice(), 0);
    let _ = w.c.retry_tip(id);
    assert_eq!(calls("transfer")[0].0, pay + fee);
    w.bal -= pay + fee;
    w.solvent();
    assert!(!in_flight(StorageKey::OwedTips, id));
    w.as_(carol(), 0);
    assert_eq!(w.c.prunable_jobs(None, None).ids, vec![id]);
    w.c.prune_job(id);
    assert!(w.c.get_job(id).is_none());
    w.solvent();
}

// ------------------------------------------------ errands with no sitter (2 Nov)

impl W {
    /// The feed of a day with no sitter lands: no credit; the day's tip (if any) goes back to the poster.
    fn sitterless_feed_lands(&mut self, id: JobId) {
        let tip = self.feed(id).tip;
        self.cb(vec![PromiseResult::Successful(b"{\"id\":\"2\"}".to_vec())]);
        let promised = matches!(self.c.on_feed_done(id), PromiseOrValue::Promise(_));
        assert!(calls("credit").is_empty(), "no sitter, no credit");
        let back = calls("transfer");
        assert_eq!(promised, tip > 0);
        if tip > 0 {
            assert_eq!(back.len(), 1);
            assert_eq!((back[0].0, back[0].1.clone()), (tip, alice()), "the day's tip goes back to the poster, whole");
            self.bal -= tip;
        } else {
            assert!(back.is_empty());
        }
        self.solvent();
    }
}

#[test]
fn the_brain_feeds_an_open_errand_with_no_sitter() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 3, 0);
    assert_eq!(w.c.feed_jobs_due(None), vec![id], "due at once, nobody assigned");
    w.start(id);
    w.sitterless_feed_lands(id);
    let j = w.job(id);
    assert_eq!(j.status, JobStatus::Open);
    assert_eq!((w.feed(id).fed, j.bounty.0), (1, 20 * MILLI));
    assert!(get_logs().iter().any(|l| l.contains("\"event\":\"feed_done\"") && l.contains("\"sitter\":null")));
    assert!(w.c.feed_jobs_due(None).is_empty(), "fed today");
    assert_eq!(w.c.feed_jobs_due(Some(U64(w.ts + DAY_NS))), vec![id]);
}

#[test]
fn the_poster_feeds_an_open_errand_with_no_sitter_at_once() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 3, 0);
    w.as_(alice(), 0);
    let _ = w.c.run_feed(id);
    let feeds = calls("feed");
    assert_eq!(feeds.len(), 1, "no owner check: the feed goes straight out");
    assert!(calls("is_owner").is_empty());
    w.bal -= 10 * MILLI;
    w.solvent();
    w.sitterless_feed_lands(id);
    assert_eq!(w.feed(id).fed, 1);
}

#[test]
fn a_sitterless_days_tip_goes_back_to_the_poster_without_a_fee() {
    let mut w = W::new();
    let id = w.post(8 * MILLI, 2, 2 * MILLI);
    w.start(id);
    w.sitterless_feed_lands(id);
    assert_eq!(w.job(id).bounty.0, 10 * MILLI, "one day of feed and tip gone");
    assert_eq!(w.c.fees_balance().0, 0, "no fee on a tip nobody earned");
    // the transfer lands
    w.cb(vec![PromiseResult::Successful(vec![])]);
    assert!(w.c.on_paid(alice(), U128(2 * MILLI), Ok(())));
    w.solvent();
}

#[test]
fn a_sitterless_errand_ends_accepted_with_no_job_done_for_anyone() {
    let mut w = W::new();
    let id = w.post(5 * MILLI, 2, MILLI);
    assert_eq!(total(T_RESERVED), JOB_RESERVE);
    w.start(id);
    w.sitterless_feed_lands(id);
    w.later(DAY_NS);
    w.start(id);
    w.sitterless_feed_lands(id);
    let j = w.job(id);
    assert_eq!((j.status, j.rating, j.assigned.clone(), j.bounty.0), (JobStatus::Accepted, None, None, 0));
    assert_eq!(total(T_RESERVED), 0, "the errand grows no more");
    assert!(calls("credit").is_empty());
    assert!(w.c.feed_jobs_due(Some(U64(w.ts + 2 * DAY_NS))).is_empty(), "ended");
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { w.as_(brain(), 0); let _ = w.c.run_feed(id); })).is_err(), "runs no more");
    // the last day's tip transfer lands
    w.cb(vec![PromiseResult::Successful(vec![])]);
    w.c.on_paid(alice(), U128(MILLI), Ok(()));
    w.later(PRUNE_AFTER_NS + 1);
    w.as_(carol(), 0);
    w.c.prune_job(id);
    assert!(w.c.get_job(id).is_none());
    w.solvent();
}

#[test]
fn a_tipless_sitterless_errand_moves_only_its_feeds() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 1, 0);
    w.start(id);
    w.cb(vec![PromiseResult::Successful(b"{}".to_vec())]);
    assert!(matches!(w.c.on_feed_done(id), PromiseOrValue::Value(true)));
    assert!(calls("credit").is_empty() && calls("transfer").is_empty());
    assert_eq!(w.job(id).status, JobStatus::Accepted);
    w.solvent();
}

#[test]
fn cancelling_a_sitterless_errand_part_way_refunds_the_days_left() {
    let mut w = W::new();
    let id = w.post(3 * MILLI, 5, MILLI);
    w.start(id);
    w.sitterless_feed_lands(id);
    w.later(DAY_NS);
    w.start(id);
    w.sitterless_feed_lands(id);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
    let back = calls("transfer")[0].0;
    assert_eq!(back, 3 * (3 * MILLI + MILLI), "three days of feed and tip");
    w.bal -= back;
    w.cb(vec![]);
    w.c.on_refunded(id, JobStatus::Open, Ok(()));
    assert!(w.c.get_job(id).is_none());
    w.solvent();
}

#[test]
#[should_panic(expected = "Today's feed is still on its way; cancel in a moment")]
fn a_sitterless_errand_cannot_be_cancelled_mid_feed() {
    let mut w = W::new();
    let id = w.post(3 * MILLI, 5, MILLI);
    w.start(id);
    w.as_(alice(), 0);
    let _ = w.c.cancel_job(id);
}

#[test]
fn a_stranger_cannot_close_an_open_errand_that_is_being_fed() {
    let mut w = W::new();
    let id = w.post(MILLI, 30, 0);
    w.start(id);
    w.sitterless_feed_lands(id);
    w.later(OPEN_JOB_TTL_NS + 1);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { w.as_(carol(), 0); let _ = w.c.cancel_job(id); })).is_err(), "fed, so not stale");
    // one nobody fed in 14 days is still stale
    let idle = w.post(MILLI, 30, 0);
    w.later(OPEN_JOB_TTL_NS + 1);
    w.as_(carol(), 0);
    let _ = w.c.cancel_job(idle);
    assert_eq!(w.job(idle).status, JobStatus::Refunded);
}

#[test]
fn a_sitter_assigned_part_way_takes_the_tips_from_then_on() {
    let mut w = W::new();
    let id = w.post(8 * MILLI, 3, 2 * MILLI);
    w.start(id);
    w.sitterless_feed_lands(id);
    w.assign(id);
    assert_eq!(w.job(id).status, JobStatus::Assigned);
    w.later(DAY_NS);
    w.start(id);
    let (amount, args) = w.feed_lands(id, true).expect("the sitter's tip");
    let (fee, pay) = job_split(id, 2 * MILLI);
    assert_eq!(amount, pay);
    assert!(args.contains("errand:feed:"));
    assert!(w.tip_lands(id, OwedTip { pet: SITTER.into(), poster: alice(), pay, fee, last: false, since: w.ts }, true, true));
    assert_eq!(w.c.fees_balance().0, fee);
    w.later(DAY_NS);
    w.day(id);
    assert_eq!(w.job(id).status, JobStatus::Accepted);
    w.solvent();
}

#[test]
#[should_panic(expected = "Today's feed is still on its way; assign in a moment")]
fn a_sitter_is_not_assigned_while_a_sitterless_feed_is_in_flight() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 3, MILLI);
    w.as_(bob(), 0);
    let _ = w.c.apply(id, SITTER.into());
    w.cb(vec![]);
    assert!(w.c.on_apply_checked(id, SITTER.into(), Ok(true)));
    w.start(id);
    w.as_(alice(), 0);
    w.c.assign(id, SITTER.into());
}

#[test]
fn a_sitterless_errand_stuck_in_flight_can_be_unstuck_too() {
    let mut w = W::new();
    let id = w.post(10 * MILLI, 3, 0);
    w.start(id);
    w.later(DAY_NS);
    w.as_(admin(), 1);
    w.c.unstick_job(id);
    w.bal -= 1;
    assert_eq!(w.c.feed_jobs_due(None), vec![id]);
    w.solvent();
}
