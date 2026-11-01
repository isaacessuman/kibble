//! Upgrade 10: results that rest on enclave-signed model calls from end to end (the 26 Oct audit, O10).
//!
//! Before it, a riddle verdict proved the referee judged a reply, but the reply itself came from the
//! brain, and a Sunday champion was the brain's word. From upgrade 10 the pet's answer is a model call
//! signed in its enclave too, so the brain only carries signed bytes from one enclave to the other:
//! - A pet answers with a canonical call: the registered pet-answer model and prompt, temperature 0,
//!   exactly PET_MAX_TOKENS, and one question {market, pet, riddle} naming the market (or match) and
//!   the pet. Its answer is the reply's content, byte for byte, and the referee's question must
//!   carry exactly that reply.
//! - A Sunday match is judged by the match referee with the same kind of call, about one slot of the
//!   bracket: {match, pet_A, pet_B, riddle, answer, accepted, reply_A, reply_B}. The bracket is built
//!   on chain from the market's outcomes in their listed order (the order the app plays them), the
//!   riddles were committed when the market opened, and each reply is that pet's own signed answer.
//! - A season adds up the points of its committed Sundays with the app's table (`lib/season.ts`).
//!
//! Upgrade 11 (the 26 Oct round-4 audit, A1): for markets opened from it on, every request must also be
//! the canonical one byte for byte (`pet_request`, `match_request`, `referee::referee_request`), the
//! JSON.stringify output of the app's builders. Checking only what a request means let the bytes the
//! model read differ from what was compared: a riddle sent as \u escapes, which the model can't read.
//!
//! Every request and question is parsed refusing repeated keys (`strict_json`, the 26 Oct audit, O24):
//! serde keeps the last of two equal keys, while the gateway or the model may read the first; and
//! each must hold exactly its canonical keys.

use crate::referee::{self, Referee, RiddleReveal};
use near_sdk::serde_json::{self, Value};
use near_sdk::{env, near};

/// The pet-answer model's signer (registered with `set_signer_key("pet_answer", …)`).
pub const ROLE_PET: u8 = 1;
/// The Sunday match referee's signer (`set_signer_key("match_referee", …)`).
pub const ROLE_MATCH: u8 = 2;

/// Upgrade 18: the Sunday match judges, a panel of three on three different models
/// (`set_signer_key("match_judge" | "match_judge_2" | "match_judge_3", …)`), the arena's duel judges.
pub const ROLE_JUDGE_1: u8 = 3;
pub const ROLE_JUDGE_2: u8 = 4;
pub const ROLE_JUDGE_3: u8 = 5;
pub const JUDGE_ROLES: [u8; 3] = [ROLE_JUDGE_1, ROLE_JUDGE_2, ROLE_JUDGE_3];
/// Upgrade 19: the riddle judges, a panel of three on three different models for riddle-of-the-day
/// markets (`set_signer_key("riddle_judge" | "riddle_judge_2" | "riddle_judge_3", …)`), each asked the
/// riddle referee's own request and prompt (`referee::referee_request`).
pub const RIDDLE_JUDGE_ROLES: [u8; 3] = [6, 7, 8];

pub fn role_of(name: &str) -> Option<u8> {
    match name {
        "pet_answer" => Some(ROLE_PET),
        "match_referee" => Some(ROLE_MATCH),
        "match_judge" => Some(ROLE_JUDGE_1),
        "match_judge_2" => Some(ROLE_JUDGE_2),
        "match_judge_3" => Some(ROLE_JUDGE_3),
        "riddle_judge" => Some(RIDDLE_JUDGE_ROLES[0]),
        "riddle_judge_2" => Some(RIDDLE_JUDGE_ROLES[1]),
        "riddle_judge_3" => Some(RIDDLE_JUDGE_ROLES[2]),
        _ => None,
    }
}

/// A pet's answer is asked for with exactly this many tokens: a smaller cap could cut an answer off
/// before it names anything, and the brain would choose the cut.
pub const PET_MAX_TOKENS: u64 = 120;
/// The match referee's reply is short JSON; a reply cut short is not JSON and is refused anyway. The
/// bound for markets opened before upgrade 11; from it the call asks for exactly MATCH_TOKENS.
pub const MATCH_MAX_TOKENS: u64 = 400;
/// What the app asks the match referee for (lib/signed-rules.ts MATCH_MAX_TOKENS).
pub const MATCH_TOKENS: u64 = 160;
/// The longest answer a referee question may carry (the same bound `check_question` puts on a reply).
pub const MAX_ANSWER: usize = 2_000;

/// One signed model call: the exact bytes sent to and received from NEAR AI Cloud, and the enclave's
/// EIP-191 signature over "<model>:<sha256 of request>:<sha256 of response>".
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct SignedCall {
    pub request_text: String,
    pub response_text: String,
    pub signature: String,
}

/// What a checked call proved, for the event log (the full texts are in the transaction's arguments).
#[derive(Clone, Debug)]
pub struct Checked {
    pub signer: String,
    pub request_sha256: String,
    pub response_sha256: String,
    /// the user message, the question
    user: String,
    /// the system prompt (its hash already checked)
    system: String,
    /// the reply's content
    content: String,
}

impl Checked {
    pub fn log(&self) -> Value {
        serde_json::json!({ "signer": self.signer, "request_sha256": self.request_sha256, "response_sha256": self.response_sha256 })
    }
}

/// Parse JSON refusing any object that repeats a key, at any depth (one visitor for every check, so
/// the wasm carries one parser instead of one derived struct per shape).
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

/// Whether `v` is an object with exactly the keys `keys`.
fn keys_are(v: &Value, keys: &[&str]) -> bool {
    v.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}

/// A string field of a checked object (keys_are said it is there; a non-string is refused).
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str, String> {
    v[k].as_str().ok_or_else(|| format!("{} is not text", k))
}

/// Check the signature and the shape every upgrade-10 call shares; `json_reply` is the referee's
/// JSON mode (a pet answers in plain words, without it). Returns the question and the reply's content.
fn envelope(who: &Referee, call: &SignedCall, json_reply: bool) -> Result<Checked, String> {
    let request_sha256 = referee::hex(&env::sha256_array(call.request_text.as_bytes()));
    let response_sha256 = referee::hex(&env::sha256_array(call.response_text.as_bytes()));
    let signed = format!("{}:{}:{}", who.model, request_sha256, response_sha256);
    let signer = referee::eth_signer(signed.as_bytes(), &call.signature).ok_or("The signature is malformed")?;
    if signer != who.address {
        return Err("The signature is not from the enclave registered for this market (or the request or reply was changed)".into());
    }
    let req = strict_json(&call.request_text).ok_or("The request is not JSON, or repeats a key")?;
    let keys: &[&str] = if json_reply { &["model", "messages", "max_tokens", "temperature", "chat_template_kwargs", "response_format"] } else { &["model", "messages", "max_tokens", "temperature", "chat_template_kwargs"] };
    if !keys_are(&req, keys) {
        return Err("The request is not the canonical call: its keys are model, messages, max_tokens, temperature and the format settings, nothing else".into());
    }
    if req["model"].as_str() != Some(who.model.as_str()) {
        return Err("The request did not ask the registered model".into());
    }
    if req["temperature"].as_f64() != Some(0.0) {
        return Err("The model must be asked at temperature 0".into());
    }
    if req["chat_template_kwargs"] != serde_json::json!({"enable_thinking": false}) || (json_reply && req["response_format"] != serde_json::json!({"type": "json_object"})) {
        return Err("The call's format settings are not the canonical ones".into());
    }
    let tokens = req["max_tokens"].as_u64().unwrap_or(0);
    if !(if json_reply { tokens > 0 && tokens <= MATCH_MAX_TOKENS } else { tokens == PET_MAX_TOKENS }) {
        return Err("The call asked for a reply length other than the canonical one".into());
    }
    let msgs = req["messages"].as_array().ok_or("The request has no messages")?;
    let shaped = |m: &Value, role: &str| keys_are(m, &["role", "content"]) && m["role"] == role && m["content"].is_string();
    if msgs.len() != 2 || !shaped(&msgs[0], "system") || !shaped(&msgs[1], "user") {
        return Err("The request must be the registered prompt and one question".into());
    }
    if referee::hex(&env::sha256_array(text(&msgs[0], "content")?.as_bytes())) != who.prompt_sha256 {
        return Err("The model was not given the registered prompt".into());
    }
    let res: Value = serde_json::from_str(&call.response_text).map_err(|_| "The reply is not JSON")?;
    let content = res["choices"][0]["message"]["content"].as_str().ok_or("The reply has no content")?.to_string();
    let user = text(&msgs[1], "content")?.to_string();
    let system = text(&msgs[0], "content")?.to_string();
    Ok(Checked { signer, request_sha256, response_sha256, user, system, content })
}

/// The exact bytes of a pet-answer request (upgrade 11, round-4 audit A1): lib/signed-rules.ts
/// `petAnswerRequest`, sent as JSON.stringify writes it.
pub fn pet_request(model: &str, system: &str, market: &str, pet: &str, riddle: &str) -> String {
    let q = format!("{{\"market\":{},\"pet\":{},\"riddle\":{}}}", referee::js(market), referee::js(pet), referee::js(riddle));
    format!("{}{}", referee::head(model, system, &q), referee::tail(PET_MAX_TOKENS, false))
}

/// The exact bytes of a match-referee request (upgrade 11): lib/signed-rules.ts `matchRequest`.
#[allow(clippy::too_many_arguments)]
pub fn match_request(model: &str, system: &str, slot: &str, pet_a: &str, pet_b: &str, riddle: &RiddleReveal, reply_a: &str, reply_b: &str) -> String {
    use referee::js;
    let q = format!(
        "{{\"match\":{},\"pet_A\":{},\"pet_B\":{},\"riddle\":{},\"answer\":{},\"accepted\":{},\"reply_A\":{},\"reply_B\":{}}}",
        js(slot), js(pet_a), js(pet_b), js(&riddle.text), js(&riddle.answer), referee::js_list(&riddle.accepted), js(reply_a), js(reply_b)
    );
    format!("{}{}", referee::head(model, system, &q), referee::tail(MATCH_TOKENS, true))
}

/// Check a pet's signed answer to `riddle_text`, asked about `market` (a riddle market, or one match
/// of a Sunday bracket) for pet `pet`. Returns the answer: the reply's content, exactly as signed.
/// `strict` (markets from upgrade 11 on): the request must be `pet_request` byte for byte, so the pet
/// read the riddle exactly as committed, not an escaped or reshuffled text that parses to it.
pub fn check_answer(who: &Referee, call: &SignedCall, market: &str, pet: &str, riddle_text: &str, strict: bool) -> Result<(String, Checked), String> {
    let c = envelope(who, call, false)?;
    if strict && call.request_text != pet_request(&who.model, &c.system, market, pet, riddle_text) {
        return Err("The pet's request is not the canonical one byte for byte (lib/signed-rules.ts)".into());
    }
    let q = strict_json(&c.user).filter(|q| keys_are(q, &["market", "pet", "riddle"])).ok_or("The pet's question must hold only the market, the pet and the riddle, each once")?;
    if text(&q, "market")? != market {
        return Err("The pet's answer is about a different market or match".into());
    }
    if text(&q, "pet")? != pet {
        return Err("The answer is not from this pet".into());
    }
    if text(&q, "riddle")? != riddle_text {
        return Err("The pet was not asked the committed riddle".into());
    }
    if c.content.trim().is_empty() || c.content.len() > MAX_ANSWER {
        return Err("The pet's answer is empty or too long".into());
    }
    let answer = c.content.clone();
    Ok((answer, c))
}

/// The match referee's pick.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pick {
    A,
    B,
    Draw,
}

/// Check the match referee's signed verdict on slot `slot` ("<contract>:<market>:<round>:<index>"),
/// between `pet_a` and `pet_b`, on the committed `riddle`, judging exactly `reply_a` and `reply_b`.
/// `strict` (markets from upgrade 11 on): the request must be `match_request` byte for byte.
#[allow(clippy::too_many_arguments)]
pub fn check_match(who: &Referee, call: &SignedCall, slot: &str, pet_a: &str, pet_b: &str, riddle: &RiddleReveal, reply_a: &str, reply_b: &str, strict: bool) -> Result<(Pick, Checked), String> {
    let c = envelope(who, call, true)?;
    if strict && call.request_text != match_request(&who.model, &c.system, slot, pet_a, pet_b, riddle, reply_a, reply_b) {
        return Err("The match referee's request is not the canonical one byte for byte (lib/signed-rules.ts)".into());
    }
    let q = strict_json(&c.user).filter(|q| keys_are(q, &["match", "pet_A", "pet_B", "riddle", "answer", "accepted", "reply_A", "reply_B"]))
        .ok_or("The match question must hold only the match, both pets, the riddle, its answers and both replies, each once")?;
    if text(&q, "match")? != slot {
        return Err("The verdict is about a different match".into());
    }
    if text(&q, "pet_A")? != pet_a || text(&q, "pet_B")? != pet_b {
        return Err("The verdict is about other pets than this slot of the bracket".into());
    }
    let accepted: Option<Vec<&str>> = q["accepted"].as_array().and_then(|a| a.iter().map(|x| x.as_str()).collect());
    if text(&q, "riddle")? != riddle.text || text(&q, "answer")? != riddle.answer || accepted != Some(riddle.accepted.iter().map(|s| s.as_str()).collect()) {
        return Err("The referee was not asked the riddle committed for this match".into());
    }
    if text(&q, "reply_A")? != reply_a || text(&q, "reply_B")? != reply_b {
        return Err("The referee did not judge the pets' own signed answers".into());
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
    Ok((pick, c))
}

// ------------------------------------------------------------------- the match judges (upgrade 18)
//
// W44 (1 Nov): the match referee's model echoed its input back instead of a verdict for three hours, and
// the bracket could only wait, since one model held the only key that could judge a match. From upgrade
// 18 a Sunday market opened with the three judges registered is judged like a duel: each judge only says
// whether each pet's answer is correct (the arena's judge prompt and request, `judge_request`), reading
// the two answers in an order fixed by the slot, and any two judges that agree on both pets decide; with
// all three, each pet's majority. Exactly one pet right wins; both right or both wrong is a draw, which
// goes to the higher level at the open, then to pet A, as before. One judge that stalls or misreads no
// longer stops or decides a Sunday.

/// The judge's reply length, as the app asks for it (lib/duel-rule.ts JUDGE_MAX_TOKENS).
pub const JUDGE_TOKENS: u64 = 160;

/// The exact bytes of a judge request: lib/duel-rule.ts `judgeRequest`, with the slot as "duel".
#[allow(clippy::too_many_arguments)]
pub fn judge_request(model: &str, system: &str, duel: &str, riddle: &RiddleReveal, pet_1: &str, reply_1: &str, pet_2: &str, reply_2: &str) -> String {
    use referee::js;
    let q = format!(
        "{{\"duel\":{},\"riddle\":{},\"answer\":{},\"accepted\":{},\"pet_1\":{},\"reply_1\":{},\"pet_2\":{},\"reply_2\":{}}}",
        js(duel), js(&riddle.text), js(&riddle.answer), referee::js_list(&riddle.accepted), js(pet_1), js(reply_1), js(pet_2), js(reply_2)
    );
    format!("{}{}", referee::head(model, system, &q), referee::tail(JUDGE_TOKENS, true))
}

/// Whether the judges read pet B's answer first in slot `slot`: bit 0 of sha256(slot ‖ "order"), so
/// neither pet is always read first and the brain can't choose (lib/signed-rules.ts matchOrder).
pub fn reads_b_first(slot: &str) -> bool {
    env::sha256_array(format!("{}order", slot).as_bytes())[0] & 1 == 1
}

/// The model a signed call asked (which judge it claims to be from; its signature then proves it).
pub fn request_model(call: &SignedCall) -> Option<String> {
    strict_json(&call.request_text)?["model"].as_str().map(|s| s.to_string())
}

/// Check a judge's signed verdict on slot `slot`: the request is exactly `judge_request` with the two
/// pets' signed answers in this order. Returns whether the first and the second listed answer are
/// correct, the judge's reason, and the call.
#[allow(clippy::too_many_arguments)]
pub fn check_judge(who: &Referee, call: &SignedCall, slot: &str, riddle: &RiddleReveal, pet_1: &str, reply_1: &str, pet_2: &str, reply_2: &str) -> Result<(bool, bool, String, Checked), String> {
    let c = envelope(who, call, true)?;
    if call.request_text != judge_request(&who.model, &c.system, slot, riddle, pet_1, reply_1, pet_2, reply_2) {
        if let Some(q) = strict_json(&c.user) {
            if q["duel"].as_str() != Some(slot) {
                return Err("The verdict is about a different match".into());
            }
            if q["pet_1"].as_str() != Some(pet_1) || q["pet_2"].as_str() != Some(pet_2) {
                return Err("The judge read the answers in another order than the slot sets".into());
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

/// The flags a match takes from its judges' (correct_a, correct_b), from any two or all three judges:
/// two must agree on both pets; three give each pet's majority.
pub fn panel_flags(v: &[(bool, bool)]) -> Result<(bool, bool), String> {
    match v {
        [a, b] if a == b => Ok(*a),
        [_, _] => Err("The two judges disagree: pass the third judge's verdict too".into()),
        [a, b, c] => {
            let maj = |x: bool, y: bool, z: bool| (x as u8 + y as u8 + z as u8) >= 2;
            Ok((maj(a.0, b.0, c.0), maj(a.1, b.1, c.1)))
        }
        _ => Err("A match is ruled by two judges that agree, or by all three".into()),
    }
}

/// A riddle market's result from its judges' "cracked" verdicts: two that agree, or all three (the
/// majority). Upgrade 19.
pub fn panel_cracked(v: &[bool]) -> Result<bool, String> {
    match v {
        [a, b] if a == b => Ok(*a),
        [_, _] => Err("The two judges disagree: pass the third judge's verdict too".into()),
        [a, b, c] => Ok((*a as u8 + *b as u8 + *c as u8) >= 2),
        _ => Err("A riddle is ruled by two judges that agree, or by all three".into()),
    }
}

/// The match's result from each pet's correctness: exactly one right wins, otherwise a draw.
pub fn judged_pick(correct_a: bool, correct_b: bool) -> Pick {
    match (correct_a, correct_b) {
        (true, false) => Pick::A,
        (false, true) => Pick::B,
        _ => Pick::Draw,
    }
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

/// What a question's "reply" says, in a riddle referee request already checked by `referee::check`.
pub fn question_reply(request_text: &str) -> Option<String> {
    let req: Value = serde_json::from_str(request_text).ok()?;
    let q: Value = serde_json::from_str(req["messages"][1]["content"].as_str()?).ok()?;
    q["reply"].as_str().map(|s| s.to_string())
}

/// The riddle referee's request for an upgrade-10 market must also be free of repeated keys.
pub fn strict_referee_request(request_text: &str) -> Result<(), String> {
    strict_json(request_text).map(|_| ()).ok_or_else(|| "The referee request repeats a key".into())
}

// ---------------------------------------------------------------------------------------- bracket

/// The match to commit next in a bracket of `n` pets, given the winners committed so far (outcome
/// indexes, in commit order): (round from 1, index in the round from 0, pet a, pet b), or None once
/// the final is in. It is the app's bracket (`lib/tournament.ts`): round 1 pairs the outcomes as listed,
/// (0,1), (2,3)…; an odd pet out gets a bye to the end of the next round; each next round pairs the
/// winners in the order they won. n pets play n − 1 matches.
pub fn next_slot(n: usize, winners: &[u8]) -> Option<(u32, u32, u8, u8)> {
    next_slot_in(&(0..n as u8).collect::<Vec<u8>>(), winners)
}

/// `next_slot` for a seeded bracket: round 1 pairs the outcomes in `order` (a permutation of the
/// outcome indexes), (order[0], order[1]), …, so the strongest pets can be kept apart until late.
pub fn next_slot_in(order: &[u8], winners: &[u8]) -> Option<(u32, u32, u8, u8)> {
    let mut alive: Vec<u8> = order.to_vec();
    let mut k = 0;
    let mut round = 1;
    while alive.len() > 1 {
        let mut next = Vec::with_capacity(alive.len() / 2 + 1);
        for j in 0..alive.len() / 2 {
            let (a, b) = (alive[2 * j], alive[2 * j + 1]);
            match winners.get(k) {
                None => return Some((round, j as u32, a, b)),
                Some(w) => next.push(*w),
            }
            k += 1;
        }
        if alive.len() % 2 == 1 {
            next.push(alive[alive.len() - 1]);
        }
        alive = next;
        round += 1;
    }
    None
}

/// The champion of a complete bracket: the winner of its last match.
pub fn champion(n: usize, winners: &[u8]) -> Option<u8> {
    if n < 2 || next_slot(n, winners).is_some() {
        return None;
    }
    winners.last().copied()
}

/// `champion` for a seeded bracket.
pub fn champion_in(order: &[u8], winners: &[u8]) -> Option<u8> {
    if order.len() < 2 || next_slot_in(order, winners).is_some() {
        return None;
    }
    winners.last().copied()
}

/// Check that `riddle` is the one committed for slot `slot` (0-based, in commit order) of a bracket
/// of `n` pets. The market opened with `riddles_hash` = sha256 of the n − 1 riddle seals (each
/// sha256 of the riddle's v3 preimage, 64 lowercase hex), joined with nothing between them; the brain
/// passes the seals back to reveal one.
pub fn check_riddle_slot(riddles_hash: &str, seals: &[String], n: usize, slot: usize, riddle: &RiddleReveal) -> Result<(), String> {
    if seals.len() + 1 != n || !seals.iter().all(|s| referee::is_hex(s, 64)) {
        return Err("Pass one 64-hex riddle seal per match of the bracket".into());
    }
    let joined: String = seals.iter().map(|s| s.to_ascii_lowercase()).collect();
    if referee::hex(&env::sha256_array(joined.as_bytes())) != riddles_hash {
        return Err("Those are not the riddles committed when the market opened".into());
    }
    let seal = referee::hex(&env::sha256_array(referee::preimage_v3(riddle).as_bytes()));
    if seals.get(slot).map(|s| s.to_ascii_lowercase()) != Some(seal) {
        return Err("That is not the riddle committed for this match".into());
    }
    Ok(())
}

// ----------------------------------------------------------------------------------------- season

/// One pet's season so far, by the points table of `lib/season.ts`: each counted Sunday gives 1 for
/// playing, 1 for every match won and 1 more for the title.
#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct Standing {
    pub pet: String,
    pub points: u32,
    pub titles: u32,
    pub won: u32,
    pub played: u32,
    /// the level fixed when the season market opened (a tie-break)
    pub level: u32,
}

/// The table for a season over `outcomes` (levels as fixed at the open), from the winners of each
/// counted Sunday (that Sunday's field is the season's, in the same order). Best first: points, then
/// titles, then matches won, then the level at the open, then the lower pet id.
pub fn standings(outcomes: &[String], levels: &[u32], weeks: &[Vec<u8>]) -> Vec<Standing> {
    let mut rows: Vec<Standing> = outcomes.iter().enumerate().map(|(i, p)| Standing { pet: p.clone(), points: 0, titles: 0, won: 0, played: 0, level: levels.get(i).copied().unwrap_or(0) }).collect();
    for w in weeks {
        for r in rows.iter_mut() {
            r.played += 1;
        }
        for i in w {
            if let Some(r) = rows.get_mut(*i as usize) {
                r.won += 1;
            }
        }
        if let Some(r) = w.last().and_then(|c| rows.get_mut(*c as usize)) {
            r.titles += 1;
        }
    }
    for r in rows.iter_mut() {
        r.points = r.played + r.won + r.titles;
    }
    // best first: more points, titles, wins, a higher level, then the lower id (an insertion sort: at
    // most 16 rows, and far less code in the wasm than the library's sort)
    let key = |r: &Standing| (u32::MAX - r.points, u32::MAX - r.titles, u32::MAX - r.won, u32::MAX - r.level, r.pet.parse::<u128>().unwrap_or(u128::MAX));
    for i in 1..rows.len() {
        let mut j = i;
        while j > 0 && key(&rows[j]) < key(&rows[j - 1]) {
            rows.swap(j, j - 1);
            j -= 1;
        }
    }
    rows
}
