//! Signed duels (verifiability, 28 Oct): a duel accepted while the duel referee is registered settles
//! only on model calls signed inside NEAR AI Cloud enclaves, never on the brain's word.
//!
//! The checks are the odds contract's (contracts/odds/src/signed.rs and referee.rs, upgrades 10 and 11),
//! copied so the two contracts stay independent:
//! - Each pet answers with its brain size's model: one pinned pet-answer signer per tier (small L1-4,
//!   medium L5-9, big L10+, as lib/brain.ts `modelFor`). The call is canonical byte for byte: the
//!   registered prompt, temperature 0, exactly PET_MAX_TOKENS, and one question {market, pet, riddle}
//!   where "market" is the duel ("<arena>:duel:<id>") and "pet" the pet's id. The answer is the reply's
//!   content exactly.
//! - The duel referee judges exactly those two answers, the same call a Sunday match uses:
//!   {match, pet_A, pet_B, riddle, answer, accepted, reply_A, reply_B}, JSON mode.
//! - The riddle is the one committed (sha256 of its length-prefixed, salted preimage) before the duel ran.
//!
//! NEAR AI Cloud signs "<model>:<sha256 of request bytes>:<sha256 of response bytes>" with the
//! enclave's secp256k1 key the Ethereum way (EIP-191); the attestation report carries that key's address.

use near_sdk::serde_json::{self, Value};
use near_sdk::{env, near};

/// The pet-answer signer roles, by brain size, and the duel referee.
pub const ROLE_SMALL: u8 = 0;
pub const ROLE_MEDIUM: u8 = 1;
pub const ROLE_BIG: u8 = 2;
pub const ROLE_REFEREE: u8 = 3;
/// The duel judge (30 Oct): judges only whether each answer is correct, in an order the draw sets.
pub const ROLE_JUDGE: u8 = 4;
/// The judge panel (31 Oct): a second judge on another model, and a third that rules only when the
/// first two disagree.
pub const ROLE_JUDGE_2: u8 = 5;
pub const ROLE_JUDGE_3: u8 = 6;
pub const ROLES: [&str; 7] = ["pet_small", "pet_medium", "pet_big", "duel_referee", "duel_judge", "duel_judge_2", "duel_judge_3"];

pub fn role_of(name: &str) -> Option<u8> {
    ROLES.iter().position(|r| *r == name).map(|i| i as u8)
}

/// The pet-answer signer a pet of `level` answers with: lib/brain.ts `modelFor` (L10+ big, L5-9
/// medium, everything below small).
pub fn tier_of(level: u32) -> u8 {
    if level >= 10 {
        ROLE_BIG
    } else if level >= 5 {
        ROLE_MEDIUM
    } else {
        ROLE_SMALL
    }
}

/// A pet's answer is asked for with exactly this many tokens (lib/signed-rules.ts PET_MAX_TOKENS).
pub const PET_MAX_TOKENS: u64 = 120;
/// The duel referee is asked for exactly this many (lib/signed-rules.ts MATCH_MAX_TOKENS).
pub const MATCH_TOKENS: u64 = 160;
/// The longest answer a referee question may carry.
pub const MAX_ANSWER: usize = 2_000;

/// An enclave the admin registered after checking its attestation report.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Signer {
    /// lowercase 0x address of the enclave's signing key
    pub address: String,
    pub model: String,
    /// sha256 (hex) of the fixed system prompt
    pub prompt_sha256: String,
}

/// One signed model call: the exact bytes sent and received, and the enclave's signature.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct SignedCall {
    pub request_text: String,
    pub response_text: String,
    pub signature: String,
}

/// The riddle behind a commitment, revealed at settlement.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct RiddleReveal {
    pub id: String,
    pub text: String,
    pub answer: String,
    pub accepted: Vec<String>,
    pub salt: String,
}

/// "riddle3:" + for id, text, answer: "<bytes>:<field>"; then "<count>:" and each accepted variant
/// as "<bytes>:<variant>"; then "<bytes>:<salt>" (the odds contract's `preimage_v3`, lib/odds.ts riddleSeal3).
pub fn preimage_v3(r: &RiddleReveal) -> String {
    let f = |x: &str| format!("{}:{}", x.len(), x);
    let mut s = format!("riddle3:{}{}{}{}:", f(&r.id), f(&r.text), f(&r.answer), r.accepted.len());
    for a in &r.accepted {
        s.push_str(&f(a));
    }
    s.push_str(&f(&r.salt));
    s
}

/// The commitment a duel's riddle is checked against: sha256 of the v3 preimage, 64 lowercase hex.
pub fn seal(r: &RiddleReveal) -> String {
    hex(&env::sha256_array(preimage_v3(r).as_bytes()))
}

pub fn hex(bytes: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 15) as usize] as char);
    }
    s
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    if !s.len().is_multiple_of(2) {
        return None;
    }
    let d = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    };
    s.as_bytes().chunks(2).map(|p| Some(d(p[0])? << 4 | d(p[1])?)).collect()
}

pub fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|c| c.is_ascii_hexdigit())
}

/// The lowercase 0x address that signed `text` the EIP-191 way, if the signature is well formed.
pub fn eth_signer(text: &[u8], signature: &str) -> Option<String> {
    let sig = unhex(signature)?;
    if sig.len() != 65 {
        return None;
    }
    let v = if sig[64] >= 27 { sig[64] - 27 } else { sig[64] };
    if v > 1 {
        return None;
    }
    let mut msg = format!("\x19Ethereum Signed Message:\n{}", text.len()).into_bytes();
    msg.extend_from_slice(text);
    let digest = env::keccak256_array(&msg);
    let pubkey = env::ecrecover(&digest, &sig[..64], v, false)?;
    let addr = env::keccak256_array(pubkey);
    Some(format!("0x{}", hex(&addr[12..])))
}

/// A string as JavaScript's JSON.stringify writes it (serde_json writes strings the same way).
fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

fn js_list(v: &[String]) -> String {
    format!("[{}]", v.iter().map(|x| js(x)).collect::<Vec<_>>().join(","))
}

fn head(model: &str, system: &str, question: &str) -> String {
    format!("{{\"model\":{},\"messages\":[{{\"role\":\"system\",\"content\":{}}},{{\"role\":\"user\",\"content\":{}}}],", js(model), js(system), js(question))
}

fn tail(max_tokens: u64, json_reply: bool) -> String {
    format!(
        "\"max_tokens\":{},\"temperature\":0,\"chat_template_kwargs\":{{\"enable_thinking\":false}}{}}}",
        max_tokens,
        if json_reply { ",\"response_format\":{\"type\":\"json_object\"}" } else { "" }
    )
}

/// The exact bytes of a pet-answer request: lib/signed-rules.ts `petAnswerRequest`.
pub fn pet_request(model: &str, system: &str, market: &str, pet: &str, riddle: &str) -> String {
    pet_request_as(model, system, market, None, pet, riddle)
}

/// A pet-answer request that names the pet's personality (rule 4, `RULE_PERSONAL`): the question is
/// {market, personality, pet, riddle}, and the answer prompt (lib/signed-rules.ts PET_DUEL_PROMPT) tells
/// the pet how each personality reasons. Without one it is `pet_request`'s {market, pet, riddle}.
pub fn pet_request_as(model: &str, system: &str, market: &str, mind: Option<&str>, pet: &str, riddle: &str) -> String {
    pet_request_in(model, system, market, None, mind, pet, riddle)
}

/// A pet-answer request that also names the pet's mood this round (rule 5, `RULE_MOODS`): the question
/// is {market, mood, personality, pet, riddle}, under PET_MOOD_PROMPT. Each field only when given.
pub fn pet_request_in(model: &str, system: &str, market: &str, mood: Option<&str>, mind: Option<&str>, pet: &str, riddle: &str) -> String {
    let mut q = format!("{{\"market\":{}", js(market));
    if let Some(m) = mood {
        q.push_str(&format!(",\"mood\":{}", js(m)));
    }
    if let Some(m) = mind {
        q.push_str(&format!(",\"personality\":{}", js(m)));
    }
    q.push_str(&format!(",\"pet\":{},\"riddle\":{}}}", js(pet), js(riddle)));
    format!("{}{}", head(model, system, &q), tail(PET_MAX_TOKENS, false))
}

/// The moods a round's seed gives (rule 5): pet A's from sha256(seed ‖ "mood") byte 0, pet B's always
/// another one, from byte 1 (lib/duel-rule.ts seedMoods). Nobody knows them before the round is drawn.
pub const MOODS: [&str; 8] = ["careful", "bold", "curious", "stubborn", "dreamy", "steady", "playful", "practical"];
pub fn moods_of(seed: &[u8]) -> (&'static str, &'static str) {
    let mut b = seed.to_vec();
    b.extend_from_slice(b"mood");
    let h = env::sha256_array(&b);
    let i = (h[0] % 8) as usize;
    let j = (i + 1 + (h[1] % 7) as usize) % 8;
    (MOODS[i], MOODS[j])
}

/// A personality id as a duel records it at accept: 1 to 16 lowercase letters, else "plain" (a pet the
/// view didn't return, or an id the answer prompt doesn't know reads as plain).
pub fn mind_of(id: Option<&str>) -> String {
    match id {
        Some(m) if (1..=16).contains(&m.len()) && m.bytes().all(|b| b.is_ascii_lowercase()) => m.to_string(),
        _ => "plain".to_string(),
    }
}

/// The exact bytes of a referee request: lib/signed-rules.ts `matchRequest`.
#[allow(clippy::too_many_arguments)]
pub fn match_request(model: &str, system: &str, slot: &str, pet_a: &str, pet_b: &str, riddle: &RiddleReveal, reply_a: &str, reply_b: &str) -> String {
    let q = format!(
        "{{\"match\":{},\"pet_A\":{},\"pet_B\":{},\"riddle\":{},\"answer\":{},\"accepted\":{},\"reply_A\":{},\"reply_B\":{}}}",
        js(slot), js(pet_a), js(pet_b), js(&riddle.text), js(&riddle.answer), js_list(&riddle.accepted), js(reply_a), js(reply_b)
    );
    format!("{}{}", head(model, system, &q), tail(MATCH_TOKENS, true))
}

/// Parse JSON refusing any object that repeats a key, at any depth: serde keeps the last of two equal
/// keys while the model may read the first.
pub fn strict_json(text: &str) -> Option<Value> {
    use near_sdk::serde::de::{self, Deserializer, MapAccess, SeqAccess, Visitor};
    struct Strict;
    impl<'de> Visitor<'de> for Strict {
        type Value = Value;
        fn expecting(&self, f: &mut core::fmt::Formatter) -> core::fmt::Result {
            f.write_str("JSON")
        }
        fn visit_bool<E>(self, v: bool) -> Result<Value, E> {
            Ok(Value::Bool(v))
        }
        fn visit_i64<E>(self, v: i64) -> Result<Value, E> {
            Ok(Value::from(v))
        }
        fn visit_u64<E>(self, v: u64) -> Result<Value, E> {
            Ok(Value::from(v))
        }
        fn visit_f64<E>(self, v: f64) -> Result<Value, E> {
            Ok(Value::from(v))
        }
        fn visit_str<E>(self, v: &str) -> Result<Value, E> {
            Ok(Value::String(v.to_string()))
        }
        fn visit_string<E>(self, v: String) -> Result<Value, E> {
            Ok(Value::String(v))
        }
        fn visit_unit<E>(self) -> Result<Value, E> {
            Ok(Value::Null)
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Value, A::Error> {
            let mut v = vec![];
            while let Some(x) = a.next_element_seed(Seed)? {
                v.push(x);
            }
            Ok(Value::Array(v))
        }
        fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Value, A::Error> {
            let mut m = serde_json::Map::new();
            while let Some(k) = a.next_key::<String>()? {
                let v = a.next_value_seed(Seed)?;
                if m.insert(k, v).is_some() {
                    return Err(de::Error::custom("a repeated key"));
                }
            }
            Ok(Value::Object(m))
        }
    }
    struct Seed;
    impl<'de> de::DeserializeSeed<'de> for Seed {
        type Value = Value;
        fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Value, D::Error> {
            d.deserialize_any(Strict)
        }
    }
    let mut d = serde_json::Deserializer::from_str(text);
    let v = d.deserialize_any(Strict).ok()?;
    d.end().ok()?;
    Some(v)
}

fn keys_are(v: &Value, keys: &[&str]) -> bool {
    v.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}

fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str, String> {
    v[k].as_str().ok_or_else(|| format!("{} is not text", k))
}

/// What a checked call proved, for the event log (the full texts are in the transaction's arguments).
#[derive(Clone, Debug)]
pub struct Checked {
    pub signer: String,
    pub request_sha256: String,
    pub response_sha256: String,
    user: String,
    system: String,
    content: String,
}

impl Checked {
    pub fn log(&self) -> Value {
        serde_json::json!({ "signer": self.signer, "request_sha256": self.request_sha256, "response_sha256": self.response_sha256 })
    }
}

/// The signature, the prompt and the shape every signed call shares (the byte-for-byte check after it
/// fixes everything else: model, temperature, length, JSON mode).
fn envelope(who: &Signer, call: &SignedCall) -> Result<Checked, String> {
    let request_sha256 = hex(&env::sha256_array(call.request_text.as_bytes()));
    let response_sha256 = hex(&env::sha256_array(call.response_text.as_bytes()));
    let signed = format!("{}:{}:{}", who.model, request_sha256, response_sha256);
    let signer = eth_signer(signed.as_bytes(), &call.signature).ok_or("The signature is malformed")?;
    if signer != who.address {
        return Err("The signature is not from the enclave pinned for this duel (or the request or reply was changed)".into());
    }
    let req = strict_json(&call.request_text).ok_or("The request is not JSON, or repeats a key")?;
    let msgs = req["messages"].as_array().ok_or("The request has no messages")?;
    let shaped = |m: &Value, role: &str| keys_are(m, &["role", "content"]) && m["role"] == role && m["content"].is_string();
    if msgs.len() != 2 || !shaped(&msgs[0], "system") || !shaped(&msgs[1], "user") {
        return Err("The request must be the registered prompt and one question".into());
    }
    let system = text(&msgs[0], "content")?.to_string();
    if hex(&env::sha256_array(system.as_bytes())) != who.prompt_sha256 {
        return Err("The model was not given the registered prompt".into());
    }
    let res: Value = serde_json::from_str(&call.response_text).map_err(|_| "The reply is not JSON")?;
    let content = res["choices"][0]["message"]["content"].as_str().ok_or("The reply has no content")?.to_string();
    let user = text(&msgs[1], "content")?.to_string();
    Ok(Checked { signer, request_sha256, response_sha256, user, system, content })
}

/// Check a pet's signed answer to `riddle_text` for duel `market` and pet `pet`: the request must be
/// `pet_request` byte for byte (model, prompt, temperature 0, PET_MAX_TOKENS, this duel, this pet,
/// this riddle). Returns the answer: the reply's content, exactly as signed.
pub fn check_answer(who: &Signer, call: &SignedCall, market: &str, pet: &str, riddle_text: &str) -> Result<(String, Checked), String> {
    check_answer_as(who, call, market, None, pet, riddle_text)
}

/// `check_answer` for a request that names the pet's personality (rule 4): `mind` as recorded at accept.
pub fn check_answer_as(who: &Signer, call: &SignedCall, market: &str, mind: Option<&str>, pet: &str, riddle_text: &str) -> Result<(String, Checked), String> {
    check_answer_in(who, call, market, None, mind, pet, riddle_text)
}

/// `check_answer_as` for a request that also names the pet's mood this round (rule 5).
pub fn check_answer_in(who: &Signer, call: &SignedCall, market: &str, mood: Option<&str>, mind: Option<&str>, pet: &str, riddle_text: &str) -> Result<(String, Checked), String> {
    let c = envelope(who, call)?;
    if call.request_text != pet_request_in(&who.model, &c.system, market, mood, mind, pet, riddle_text) {
        // say which binding failed, when the question can be read
        if let Some(q) = strict_json(&c.user) {
            if q["market"].as_str() != Some(market) {
                return Err("The pet's answer is about a different duel".into());
            }
            if q["pet"].as_str() != Some(pet) {
                return Err("The answer is not from this pet".into());
            }
            if q["personality"].as_str() != mind {
                return Err("The pet was not asked as the personality recorded for it at accept".into());
            }
            if q["mood"].as_str() != mood {
                return Err("The pet was not asked in the mood this round's seed gives it".into());
            }
            if q["riddle"].as_str() != Some(riddle_text) {
                return Err("The pet was not asked the committed riddle".into());
            }
        }
        return Err("The pet's request is not the canonical one byte for byte (lib/signed-rules.ts)".into());
    }
    if c.content.trim().is_empty() || c.content.len() > MAX_ANSWER {
        return Err("The pet's answer is empty or too long".into());
    }
    let answer = c.content.clone();
    Ok((answer, c))
}

/// The referee's pick.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pick {
    A,
    B,
    Draw,
}

/// Check the referee's signed verdict on duel `slot` between `pet_a` and `pet_b`, on the committed
/// `riddle`, judging exactly `reply_a` and `reply_b` (byte for byte `match_request`). Returns the pick
/// and the referee's one-sentence reason.
#[allow(clippy::too_many_arguments)]
pub fn check_match(who: &Signer, call: &SignedCall, slot: &str, pet_a: &str, pet_b: &str, riddle: &RiddleReveal, reply_a: &str, reply_b: &str) -> Result<(Pick, String, Checked), String> {
    let c = envelope(who, call)?;
    if call.request_text != match_request(&who.model, &c.system, slot, pet_a, pet_b, riddle, reply_a, reply_b) {
        if let Some(q) = strict_json(&c.user) {
            if q["match"].as_str() != Some(slot) {
                return Err("The verdict is about a different duel".into());
            }
            if q["reply_A"].as_str() != Some(reply_a) || q["reply_B"].as_str() != Some(reply_b) {
                return Err("The referee did not judge the pets' own signed answers".into());
            }
            if q["riddle"].as_str() != Some(riddle.text.as_str()) || q["answer"].as_str() != Some(riddle.answer.as_str()) {
                return Err("The referee was not asked the committed riddle".into());
            }
        }
        return Err("The referee's request is not the canonical one byte for byte (lib/signed-rules.ts)".into());
    }
    let content = c.content.as_str();
    let (Some(a), Some(b)) = (content.find('{'), content.rfind('}')) else { return Err("The referee gave no verdict".into()) };
    let v: Value = serde_json::from_str(content.get(a..=b).unwrap_or("")).map_err(|_| "The referee's verdict is not JSON")?;
    let pick = match v["winner"].as_str().map(|w| w.to_ascii_lowercase()) {
        Some(w) if w == "a" => Pick::A,
        Some(w) if w == "b" => Pick::B,
        Some(w) if w == "draw" => Pick::Draw,
        _ => return Err("The referee's verdict names neither A, B nor a draw".into()),
    };
    let reason = v["reason"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "The referee gave no reason.".into());
    Ok((pick, reason, c))
}

/// At most `max` bytes of `s`, cut on a character boundary.
pub fn byte_cut(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

// ------------------------------------------------------------------- the duel judge (30 Oct)
//
// A fairer verdict for duels accepted once the duel judge is registered (and drawn on chain): the
// referee read pet A first and tended to give it the win, so the judge reads the two answers in an order
// the duel's draw seed sets, and only says whether each is correct. The contract decides: one correct
// wins; both correct, the seed decides (a coin flip: Isaac, 30 Oct; "the shorter answer wins" favoured
// the terser model, so a small brain beat a medium one); both wrong, a draw.

/// The judge's reply length, as the app asks for it (lib/duel-rule.ts JUDGE_MAX_TOKENS).
pub const JUDGE_TOKENS: u64 = 160;

/// One bit of sha256(seed ‖ tag): the order ("order": 0 lists pet A first) and the tie-break ("tie": 0
/// gives pet A the win).
pub fn seed_bit(seed: &[u8], tag: &str) -> bool {
    let mut b = seed.to_vec();
    b.extend_from_slice(tag.as_bytes());
    env::sha256_array(&b)[0] & 1 == 1
}

/// The exact bytes of a judge request: lib/duel-rule.ts `judgeRequest`.
#[allow(clippy::too_many_arguments)]
pub fn judge_request(model: &str, system: &str, duel: &str, riddle: &RiddleReveal, pet_1: &str, reply_1: &str, pet_2: &str, reply_2: &str) -> String {
    let q = format!(
        "{{\"duel\":{},\"riddle\":{},\"answer\":{},\"accepted\":{},\"pet_1\":{},\"reply_1\":{},\"pet_2\":{},\"reply_2\":{}}}",
        js(duel), js(&riddle.text), js(&riddle.answer), js_list(&riddle.accepted), js(pet_1), js(reply_1), js(pet_2), js(reply_2)
    );
    format!("{}{}", head(model, system, &q), tail(JUDGE_TOKENS, true))
}

/// Check the judge's signed verdict on duel `duel`: the request is exactly `judge_request` with the two
/// pets' signed answers in this order. Returns whether the first and the second listed answer are
/// correct, and the judge's reason.
#[allow(clippy::too_many_arguments)]
pub fn check_judge(who: &Signer, call: &SignedCall, duel: &str, riddle: &RiddleReveal, pet_1: &str, reply_1: &str, pet_2: &str, reply_2: &str) -> Result<(bool, bool, String, Checked), String> {
    let c = envelope(who, call)?;
    if call.request_text != judge_request(&who.model, &c.system, duel, riddle, pet_1, reply_1, pet_2, reply_2) {
        if let Some(q) = strict_json(&c.user) {
            if q["duel"].as_str() != Some(duel) {
                return Err("The verdict is about a different duel".into());
            }
            if q["pet_1"].as_str() != Some(pet_1) || q["pet_2"].as_str() != Some(pet_2) {
                return Err("The judge read the answers in another order than the draw set".into());
            }
            if q["reply_1"].as_str() != Some(reply_1) || q["reply_2"].as_str() != Some(reply_2) {
                return Err("The judge did not judge the pets' own signed answers".into());
            }
        }
        return Err("The judge's request is not the canonical one byte for byte (lib/duel-rule.ts)".into());
    }
    let content = c.content.as_str();
    let (Some(a), Some(b)) = (content.find('{'), content.rfind('}')) else { return Err("The judge gave no verdict".into()) };
    let v: Value = strict_json(content.get(a..=b).unwrap_or("")).ok_or("The judge's verdict is not JSON, or repeats a key")?;
    let flag = |k: &str| match &v[k] {
        Value::Bool(x) => Some(*x),
        Value::String(s) if s.eq_ignore_ascii_case("true") || s.eq_ignore_ascii_case("yes") => Some(true),
        Value::String(s) if s.eq_ignore_ascii_case("false") || s.eq_ignore_ascii_case("no") => Some(false),
        _ => None,
    };
    let (Some(c1), Some(c2)) = (flag("correct_1"), flag("correct_2")) else { return Err("The judge's verdict doesn't say whether each answer is correct".into()) };
    let reason = v["reason"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "The judge gave no reason.".into());
    Ok((c1, c2, reason, c))
}

/// How a judged duel was decided.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Decided {
    OnlyCorrect,
    Tiebreak,
    BothWrong,
    /// sudden death (rule 3): both right in every round up to MAX_ROUNDS, a draw
    AllTied,
}

impl Decided {
    pub fn name(self) -> &'static str {
        match self {
            Decided::OnlyCorrect => "only_correct",
            Decided::Tiebreak => "tiebreak",
            Decided::BothWrong => "both_wrong",
            Decided::AllTied => "all_tied",
        }
    }
}

/// The result from pet A's and pet B's correctness and the seed's tie-break bit.
pub fn decide(correct_a: bool, correct_b: bool, tie_to_b: bool) -> (Pick, Decided) {
    match (correct_a, correct_b) {
        (true, false) => (Pick::A, Decided::OnlyCorrect),
        (false, true) => (Pick::B, Decided::OnlyCorrect),
        (false, false) => (Pick::Draw, Decided::BothWrong),
        (true, true) => (if tie_to_b { Pick::B } else { Pick::A }, Decided::Tiebreak),
    }
}

// ------------------------------------------------------------------- sudden death (31 Oct)
//
// Rule 3, for duels accepted once this upgrade is live (with the judge and pools registered): two right
// answers no longer go to a coin toss (duel #74: both pets said "fire hydrant" and the toss decided).
// Both right, a second riddle is drawn on chain from the next harder pool (`draw_duel_riddle` with the
// round), both pets answer again in their enclaves and the judge rules again, in an order that round's
// own seed sets. The first round with exactly one pet right decides; both wrong in any round is a draw
// (stakes back); still both right after MAX_ROUNDS is a draw too.

/// The most rounds a sudden-death duel plays.
pub const MAX_ROUNDS: u8 = 3;

/// What a round's signed calls name: the duel's label for round 1 (the calls a coin-toss duel makes),
/// "<label>:round:<r>" after, so no answer or verdict of one round can stand for another
/// (lib/duel-rule.ts roundLabel).
pub fn round_label(label: &str, round: u8) -> String {
    if round <= 1 {
        label.to_string()
    } else {
        format!("{}:round:{}", label, round)
    }
}

/// One round's result under rule 3 or 4 (`wrong_plays_on`: rule 4, both wrong plays on too): None when
/// the round is tied and the duel plays another.
pub fn decide_round_as(correct_a: bool, correct_b: bool, wrong_plays_on: bool) -> Option<(Pick, Decided)> {
    if wrong_plays_on && !correct_a && !correct_b {
        return None;
    }
    decide_round(correct_a, correct_b)
}

/// One round's result from pet A's and pet B's correctness: None when both were right (play on).
pub fn decide_round(correct_a: bool, correct_b: bool) -> Option<(Pick, Decided)> {
    match (correct_a, correct_b) {
        (true, false) => Some((Pick::A, Decided::OnlyCorrect)),
        (false, true) => Some((Pick::B, Decided::OnlyCorrect)),
        (false, false) => Some((Pick::Draw, Decided::BothWrong)),
        (true, true) => None,
    }
}

/// The result of a sudden-death duel from each round's (correct_a, correct_b), in order: the pick, how,
/// and the round that decided it. Err when the rounds don't fit the rule: a round after the deciding one,
/// a tie with no next round (before MAX_ROUNDS), more than MAX_ROUNDS, or none.
pub fn decide_rounds(rounds: &[(bool, bool)]) -> Result<(Pick, Decided, u8), String> {
    decide_rounds_as(rounds, false)
}

/// `decide_rounds` under rule 3 (`wrong_plays_on` false) or rule 4 (true): with rule 4 a round where
/// both pets were wrong plays on as a round where both were right does. After MAX_ROUNDS tied rounds it
/// is a draw: `AllTied` when the last was both right, `BothWrong` when it was both wrong.
pub fn decide_rounds_as(rounds: &[(bool, bool)], wrong_plays_on: bool) -> Result<(Pick, Decided, u8), String> {
    if rounds.is_empty() || rounds.len() > MAX_ROUNDS as usize {
        return Err(format!("A duel plays 1 to {} rounds", MAX_ROUNDS));
    }
    for (i, (a, b)) in rounds.iter().enumerate() {
        let r = i as u8 + 1;
        if let Some((pick, by)) = decide_round_as(*a, *b, wrong_plays_on) {
            if i + 1 != rounds.len() {
                return Err(format!("Round {} decided the duel: pass no later rounds", r));
            }
            return Ok((pick, by, r));
        }
        if r == MAX_ROUNDS {
            return Ok((Pick::Draw, if *a { Decided::AllTied } else { Decided::BothWrong }, r));
        }
        if i + 1 == rounds.len() {
            let how = if *a { "right" } else { "wrong" };
            return Err(format!("Both pets were {} in round {}: play round {} (draw_duel_riddle with round {})", how, r, r + 1, r + 1));
        }
    }
    unreachable!()
}

/// A sudden-death duel's reason, in plain words, before the judge's sentence of the deciding round:
/// "Both right in round 1; only Maple was right in round 2." `names` are the pets' names pinned at
/// accept (pet A, pet B).
pub fn rounds_line(pick: Pick, by: Decided, round: u8, names: (&str, &str)) -> String {
    rounds_line_as(pick, by, round, names, false)
}

/// `rounds_line`, and under rule 4 (`personal`) its words for tied rounds, which may have been both
/// right or both wrong: "Round 1 tied; only Maple was right in round 2." (lib/duel-rule.ts roundsLine)
pub fn rounds_line_as(pick: Pick, by: Decided, round: u8, names: (&str, &str), personal: bool) -> String {
    let who = if pick == Pick::A { names.0 } else { names.1 };
    if personal {
        let tied = match round {
            1 => String::new(),
            2 => "Round 1 tied; ".to_string(),
            r => format!("Rounds 1 to {} tied; ", r - 1),
        };
        return match by {
            Decided::OnlyCorrect if round == 1 => format!("Only {} was right.", who),
            Decided::OnlyCorrect => format!("{}only {} was right in round {}.", tied, who, round),
            Decided::BothWrong if round == 1 => "Neither was right; stakes back.".to_string(),
            _ => format!("Tied in all {} rounds; a draw, stakes back.", round),
        };
    }
    let tied = match round {
        1 => String::new(),
        2 => "Both right in round 1; ".to_string(),
        r => format!("Both right in rounds 1 to {}; ", r - 1),
    };
    let tail = match by {
        Decided::OnlyCorrect if round == 1 => format!("Only {} was right.", who),
        Decided::OnlyCorrect => format!("only {} was right in round {}.", who, round),
        Decided::BothWrong if round == 1 => "Neither was right; stakes back.".to_string(),
        Decided::BothWrong => format!("neither was right in round {}; stakes back.", round),
        _ => format!("Both right in all {} rounds; a draw, stakes back.", round),
    };
    if by == Decided::AllTied {
        tail
    } else {
        format!("{}{}", tied, tail)
    }
}

/// The judge names the replies by reading order ("pet 1", "reply_2"), which a round's seed may have set B first:
/// the duel's reason puts the pets' own names in, so it says who answered what (7 Nov scan: duels #97 and #101
/// read "pet 1 answered…" for the pet read second). lib/duel-rule.ts nameReplies: "pet", "reply" or "answer"
/// (any case), an optional " ", "_" or "-", then 1 or 2, as a whole word.
pub fn name_replies(reason: &str, b_first: bool, names: (&str, &str)) -> String {
    let (first, second) = if b_first { (names.1, names.0) } else { (names.0, names.1) };
    let b = reason.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut out = String::with_capacity(reason.len());
    let (mut i, mut last) = (0, 0);
    while i < b.len() {
        if i > 0 && word(b[i - 1]) {
            i += 1;
            continue;
        }
        let hit = ["pet", "reply", "answer"].iter().find_map(|w| {
            let n = w.len();
            if i + n > b.len() || !b[i..i + n].eq_ignore_ascii_case(w.as_bytes()) {
                return None;
            }
            let mut j = i + n;
            if j < b.len() && matches!(b[j], b' ' | b'_' | b'-') && j + 1 < b.len() && matches!(b[j + 1], b'1' | b'2') {
                j += 1;
            }
            (j < b.len() && matches!(b[j], b'1' | b'2') && (j + 1 == b.len() || !word(b[j + 1]))).then_some((j, b[j]))
        });
        match hit {
            Some((j, d)) => {
                out.push_str(&reason[last..i]);
                out.push_str(if d == b'1' { first } else { second });
                i = j + 1;
                last = i;
            }
            None => i += 1,
        }
    }
    out.push_str(&reason[last..]);
    out
}

// ------------------------------------------------------------------- the estimate round (7 Nov)
//
// Rule 7 (7 Nov, Isaac: 12 of 16 duels drew, two pets of one brain size both knowing every riddle): rule 5,
// and when its three rounds end level (both right, or both wrong in round 3) a fourth round settles it.
// Two copies of one model give one answer to one question (measured: the same number 72% of the time),
// so each pet gets its own question from the estimate pool (a straight-line distance with one number for
// its answer), both drawn by that round's seed. No judge: the contract reads each signed answer's number
// and the smaller proportional error wins (how many times too high or too low). A guess nobody can read
// loses to one that can; the same error, or no number from either, is a draw.

/// The round an estimate is played in: after MAX_ROUNDS tied rounds.
pub const ESTIMATE_ROUND: u8 = 4;
/// A guess is read in thousandths, up to this (a quadrillion): an estimate question's answer is far below.
pub const MAX_GUESS: u128 = 1_000_000_000_000_000_000;

/// A pet's guess, in thousandths: the first number after its last "Answer:" line (the duel prompt ends
/// every reply with one), else the last number in the reply (lib/estimate.ts guessOf). A number is digits
/// with "," between groups of three, one "." for a fraction (three places kept), and a following
/// "thousand", "million" or "billion" (or plural), or a "k" glued to it, multiplying it. Digits glued to a
/// word ("R2D2", "x12") are not a number. None when there is none, or it is over MAX_GUESS.
/// Signs are ignored: every estimate's answer is a positive number.
pub fn guess_of(text: &str) -> Option<u128> {
    let lower = text.to_ascii_lowercase();
    let mut answers = lower.match_indices("answer:").map(|(at, _)| at).collect::<Vec<_>>();
    if answers.is_empty() {
        return numbers_in(text).pop().flatten();
    }
    // from the last "answer:" back, the first with a number after it: a later "answer:" with none ("my
    // answer: a guess") no longer throws away the number given before it (8 Nov scan)
    answers.reverse();
    for at in answers {
        if let Some(first) = numbers_in(&text[at + "answer:".len()..]).into_iter().next() {
            return first;
        }
    }
    None
}

/// Every number in `text` in order, each in thousandths (None for one over MAX_GUESS).
fn numbers_in(text: &str) -> Vec<Option<u128>> {
    let b = text.as_bytes();
    let mut found: Vec<Option<u128>> = vec![];
    let mut i = 0;
    while i < b.len() {
        if !b[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        // digits glued to a word ("R2D2", "x12") are part of it, not a number: skip the whole run
        if i > 0 && (b[i - 1].is_ascii_alphabetic() || b[i - 1] == b'_') {
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            continue;
        }
        // the whole part: digits, and "," only before exactly three digits
        let mut whole: u128 = 0;
        let mut over = false;
        let mut j = i;
        loop {
            while j < b.len() && b[j].is_ascii_digit() {
                whole = whole.saturating_mul(10).saturating_add((b[j] - b'0') as u128);
                over |= whole > MAX_GUESS;
                j += 1;
            }
            let group = j + 4 <= b.len() && b[j] == b',' && b[j + 1..j + 4].iter().all(u8::is_ascii_digit) && !b.get(j + 4).is_some_and(|c| c.is_ascii_digit());
            if group {
                j += 1;
            } else {
                break;
            }
        }
        // a fraction: "." and at least one digit, three places kept
        let mut milli: u128 = 0;
        if j + 1 < b.len() && b[j] == b'.' && b[j + 1].is_ascii_digit() {
            j += 1;
            let mut places = 0;
            while j < b.len() && b[j].is_ascii_digit() {
                if places < 3 {
                    milli = milli * 10 + (b[j] - b'0') as u128;
                    places += 1;
                }
                j += 1;
            }
            while places < 3 {
                milli *= 10;
                places += 1;
            }
        }
        // a word after it scales it: "1.2 million", "2 thousands"; and "k" glued to it: "5k", "~3K"
        let glued: String = b[j..].iter().take_while(|c| c.is_ascii_alphabetic()).map(|c| c.to_ascii_lowercase() as char).collect();
        let mut k = j;
        while k < b.len() && b[k] == b' ' {
            k += 1;
        }
        let word: String = b[k..].iter().take_while(|c| c.is_ascii_alphabetic()).map(|c| c.to_ascii_lowercase() as char).collect();
        let scale: u128 = match word.trim_end_matches('s') {
            "thousand" => 1_000,
            "million" => 1_000_000,
            "billion" => 1_000_000_000,
            _ if glued == "k" => 1_000,
            _ => 1,
        };
        let v = (whole.saturating_mul(1000).saturating_add(milli)).saturating_mul(scale);
        found.push(if over || v > MAX_GUESS { None } else { Some(v) });
        i = j.max(i + 1);
    }
    found
}

/// A guess in plain words, as the reason shows it: "150", "1.5", "2,400,000".
pub fn guess_words(milli: u128) -> String {
    let whole = milli / 1000;
    let digits = whole.to_string();
    let mut out = String::new();
    for (n, ch) in digits.chars().enumerate() {
        if n > 0 && (digits.len() - n) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    let frac = milli % 1000;
    if frac > 0 {
        let f = format!("{:03}", frac);
        out.push('.');
        out.push_str(f.trim_end_matches('0'));
    }
    out
}

/// How far a guess is from the truth, as a ratio (how many times too high or too low): (larger, smaller)
/// of the two, compared by cross-multiplying. None for no guess, or a guess or truth of 0 (as far off as it
/// gets).
fn error_ratio(truth: u128, guess: Option<u128>) -> Option<(u128, u128)> {
    let g = guess?;
    if g == 0 || truth == 0 {
        return None;
    }
    Some((g.max(truth), g.min(truth)))
}

/// Who an estimate round goes to, each pet on its own question (truth, guess), in thousandths: the
/// smaller proportional error; a guess against none; else a draw. How: "closer", "only_guess" or "tie".
pub fn closer_of(a: (u128, Option<u128>), b: (u128, Option<u128>)) -> (Pick, &'static str) {
    match (error_ratio(a.0, a.1), error_ratio(b.0, b.1)) {
        (Some((ha, la)), Some((hb, lb))) => {
            // ha/la against hb/lb: at most 10^18 each, so the products fit in u128
            let (x, y) = (ha * lb, hb * la);
            if x < y {
                (Pick::A, "closer")
            } else if y < x {
                (Pick::B, "closer")
            } else {
                (Pick::Draw, "tie")
            }
        }
        (Some(_), None) => (Pick::A, "only_guess"),
        (None, Some(_)) => (Pick::B, "only_guess"),
        (None, None) => (Pick::Draw, "tie"),
    }
}

/// The estimate round's line in the reason: "Tied in all 3 rounds; own estimates: Maple said 4,500 (it is
/// 5,103), Judge said 9,000 (it is 4,712); Maple was closer." (lib/estimate.ts estimateLine)
pub fn estimate_line(pick: Pick, how: &str, names: (&str, &str), a: (u128, Option<u128>), b: (u128, Option<u128>)) -> String {
    let said = |g: Option<u128>| g.map(guess_words).unwrap_or_else(|| "no number".into());
    let tail = match (pick, how) {
        (Pick::Draw, _) => "just as close; a draw, stakes back.".to_string(),
        (Pick::A, _) => format!("{} was closer.", names.0),
        (Pick::B, _) => format!("{} was closer.", names.1),
    };
    format!(
        "Tied in all {} rounds; own estimates: {} said {} (it is {}), {} said {} (it is {}); {}",
        MAX_ROUNDS, names.0, said(a.1), guess_words(a.0), names.1, said(b.1), guess_words(b.0), tail
    )
}

// ------------------------------------------------------------------- the judge panel (31 Oct)
//
// One judge model's mistake decided a duel. With the panel pinned (judges 1, 2 and 3 registered on three
// different models), each round is ruled by judges, each signed by its own enclave on the same request
// bytes (its own model and prompt); when two agree on both pets the round takes their flags, and when two
// differ the third rules too, the per-pet majority of the three counting.
//
// From 1 Nov (after the W44 Sunday stalled three hours on one model): any two judges, not only 1 and 2.
// A verdict's judge is the one whose model it asked (the three models differ), so judges 2 and 3 can rule
// a round while judge 1's model is down, and three verdicts are taken even when two of them agree.

/// The model a signed call asked: which judge it claims to be from (its signature then proves it).
pub fn request_model(call: &SignedCall) -> Option<String> {
    strict_json(&call.request_text)?["model"].as_str().map(|s| s.to_string())
}

/// The flags a round takes from its judges' (correct_a, correct_b): one judge alone (no panel), two that
/// agree, or three (each pet's majority). Err when two disagree and the third verdict is missing.
pub fn panel_flags(v: &[(bool, bool)]) -> Result<(bool, bool), String> {
    match v {
        [one] => Ok(*one),
        [a, b] if a == b => Ok(*a),
        [_, _] => Err("The two judges disagree: pass the third judge's verdict".into()),
        [a, b, c] => {
            let maj = |x: bool, y: bool, z: bool| (x as u8 + y as u8 + z as u8) >= 2;
            Ok((maj(a.0, b.0, c.0), maj(a.1, b.1, c.1)))
        }
        _ => Err("A round is ruled by one judge, or by two and a third when they disagree".into()),
    }
}
