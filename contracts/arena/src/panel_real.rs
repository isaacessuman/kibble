//! The judge panel against REAL enclave output (31 Oct): the three duel judges registered on mainnet
//! (GLM-5.3-flash, Qwen3.6-35B, Qwen3.8-27B), each in its own NEAR AI enclave, ruled on one riddle and the
//! same two replies, and judges 1 and 2 disagreed. src/fixtures/panel-real.json holds their exact requests,
//! replies and signatures (recorded by apps/web/scripts/calib/panel-fixture.calib.ts). These tests run them
//! through the contract's own checks: every signature recovers to its registered enclave, the flags read
//! as the judges gave them, two disagreeing judges are not enough, and the third's verdict decides by
//! majority. Tampering of any kind is refused.

use crate::signed::{check_judge, panel_flags, RiddleReveal, SignedCall, Signer};
use near_sdk::serde::Deserialize;
use near_sdk::serde_json;
use near_sdk::test_utils::VMContextBuilder;
use near_sdk::testing_env;

#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct Flags {
    a: bool,
    b: bool,
}
#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct Judge {
    judge: u8,
    signer: Signer,
    call: SignedCall,
    correct: Flags,
}
#[derive(Deserialize)]
#[serde(crate = "near_sdk::serde")]
struct Fixture {
    label: String,
    riddle: RiddleReveal,
    pet_1: String,
    reply_1: String,
    pet_2: String,
    reply_2: String,
    judges: Vec<Judge>,
    panel: Flags,
}

fn fixture() -> Fixture {
    testing_env!(VMContextBuilder::new().build());
    serde_json::from_str(include_str!("fixtures/panel-real.json")).expect("the fixture parses")
}
fn check(f: &Fixture, who: &Signer, call: &SignedCall) -> Result<(bool, bool), String> {
    check_judge(who, call, &f.label, &f.riddle, &f.pet_1, &f.reply_1, &f.pet_2, &f.reply_2).map(|(a, b, _, _)| (a, b))
}

#[test]
fn each_real_judge_verdict_checks_against_its_own_enclave() {
    let f = fixture();
    assert_eq!(f.judges.len(), 3);
    let models: Vec<&str> = f.judges.iter().map(|j| j.signer.model.as_str()).collect();
    assert_eq!(models, vec!["z-ai/glm-5.3-flash", "Qwen/Qwen3.6-35B-A3B-FP8", "Qwen/Qwen3.8-27B"]);
    for j in &f.judges {
        let got = check(&f, &j.signer, &j.call).unwrap_or_else(|e| panic!("judge {}: {}", j.judge, e));
        assert_eq!(got, (j.correct.a, j.correct.b), "judge {} flags", j.judge);
    }
}

#[test]
fn judges_one_and_two_disagree_so_the_third_decides_by_majority() {
    let f = fixture();
    let flags: Vec<(bool, bool)> = f.judges.iter().map(|j| check(&f, &j.signer, &j.call).unwrap()).collect();
    assert_ne!(flags[0], flags[1], "the recorded case is a real split");
    // two judges that disagree settle nothing
    assert!(panel_flags(&flags[..2]).unwrap_err().contains("pass the third"));
    // the third breaks it: each pet's majority of the three
    assert_eq!(panel_flags(&flags), Ok((f.panel.a, f.panel.b)));
    let maj = |k: fn(&(bool, bool)) -> bool| flags.iter().filter(|x| k(x)).count() >= 2;
    assert_eq!((f.panel.a, f.panel.b), (maj(|x| x.0), maj(|x| x.1)));
}

#[test]
fn a_real_verdict_passed_off_as_another_judges_is_refused() {
    let f = fixture();
    // judge 3's real verdict presented as judge 2's (another enclave, another model)
    let e = check(&f, &f.judges[1].signer, &f.judges[2].call).unwrap_err();
    assert!(!e.is_empty());
    // judge 2's real request with judge 3's signature: the enclave doesn't match
    let mut swapped = f.judges[1].call.clone();
    swapped.signature = f.judges[2].call.signature.clone();
    assert!(check(&f, &f.judges[1].signer, &swapped).is_err());
}

#[test]
fn a_real_verdict_changed_in_any_way_is_refused() {
    let f = fixture();
    let j = &f.judges[1];
    // flip the ruling inside the signed reply
    let mut flipped = j.call.clone();
    flipped.response_text = flipped.response_text.replacen("false", "true", 1);
    assert_ne!(flipped.response_text, j.call.response_text);
    assert!(check(&f, &j.signer, &flipped).is_err(), "a changed ruling must not verify");
    // the same verdict claimed for another duel, or for other replies
    assert!(check_judge(&j.signer, &j.call, "arena.kibble.near:duel:1", &f.riddle, &f.pet_1, &f.reply_1, &f.pet_2, &f.reply_2).is_err());
    assert!(check_judge(&j.signer, &j.call, &f.label, &f.riddle, &f.pet_1, "A keyboard.", &f.pet_2, &f.reply_2).is_err());
    // the replies read in the other order than the one the judges were asked in
    assert!(check_judge(&j.signer, &j.call, &f.label, &f.riddle, &f.pet_2, &f.reply_2, &f.pet_1, &f.reply_1).is_err());
}
