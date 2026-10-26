//! Checking a riddle verdict signed by the AI referee inside its enclave on NEAR AI Cloud.
//!
//! NEAR AI Cloud signs every chat completion inside the TEE. The signed text is
//! "<model>:<sha256 of the request bytes>:<sha256 of the response bytes>", signed with the
//! enclave's secp256k1 key the Ethereum way (EIP-191); the model's attestation report carries that
//! key's address inside a TDX quote. The admin registers the address (after checking the report),
//! the model and the hash of the referee's system prompt. A verdict then counts only when:
//! 1. the signature recovers to the registered address, over the hashes of the exact bytes given;
//! 2. the request asked the registered model, with the registered prompt, about this market and
//!    the riddle committed when it opened (riddle, answer and accepted variants);
//! 3. the referee's reply says "cracked": "yes" or "no".

use near_sdk::serde::Deserialize;
use near_sdk::serde_json::{self, Value};
use near_sdk::{env, near};

/// The riddle behind a commitment, revealed at settlement. The commitment is
/// sha256("riddle2:<id>|<text>|<answer>|<accepted joined by ,>|<salt>").
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct RiddleReveal {
    pub id: String,
    pub text: String,
    pub answer: String,
    pub accepted: Vec<String>,
    pub salt: String,
}

pub fn preimage(r: &RiddleReveal) -> String {
    format!("riddle2:{}|{}|{}|{}|{}", r.id, r.text, r.answer, r.accepted.join(","), r.salt)
}

/// The commitment's preimage from upgrade 7 on: every field length-prefixed, so no two different
/// reveals can hash the same ("candle,candles" is not ["candle","candles"]).
/// "riddle3:" + for id, text, answer: "<bytes>:<field>"; then "<count>:" and each accepted
/// variant as "<bytes>:<variant>"; then "<bytes>:<salt>".
pub fn preimage_v3(r: &RiddleReveal) -> String {
    let f = |x: &str| format!("{}:{}", x.len(), x);
    let mut s = format!("riddle3:{}{}{}{}:", f(&r.id), f(&r.text), f(&r.answer), r.accepted.len());
    for a in &r.accepted {
        s.push_str(&f(a));
    }
    s.push_str(&f(&r.salt));
    s
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct Referee {
    /// lowercase 0x address of the enclave's signing key, from the attestation report
    pub address: String,
    pub model: String,
    /// sha256 (hex) of the referee's system prompt for riddle markets
    pub prompt_sha256: String,
}

/// What was checked, kept per market for the "verify this result" panel.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug)]
pub struct SignedVerdict {
    pub cracked: bool,
    pub model: String,
    pub signer: String,
    pub signature: String,
    pub request_sha256: String,
    pub response_sha256: String,
    pub riddle_id: String,
    pub at: near_sdk::json_types::U64,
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

/// Check a signed verdict for riddle market `market` ("<contract>:<id>") whose committed riddle is
/// `riddle`. Returns whether the referee says the pet cracked it, or why the verdict is refused.
/// A string as JavaScript's JSON.stringify writes it (the app builds every request with it): quotes and
/// backslashes escaped, \b \t \n \f \r, other control characters as lowercase \u00xx, everything else
/// as is. serde_json writes strings exactly that way (and a Rust string holds no lone surrogate).
pub fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// A list of strings as JSON.stringify writes it: no spaces.
pub fn js_list(v: &[String]) -> String {
    format!("[{}]", v.iter().map(|x| js(x)).collect::<Vec<_>>().join(","))
}

/// The tail every referee call shares (lib/referee.ts, lib/signed-rules.ts), after the messages.
pub fn tail(max_tokens: u64, json_reply: bool) -> String {
    format!(
        "\"max_tokens\":{},\"temperature\":0,\"chat_template_kwargs\":{{\"enable_thinking\":false}}{}}}",
        max_tokens,
        if json_reply { ",\"response_format\":{\"type\":\"json_object\"}" } else { "" }
    )
}

/// The head every call shares: the model and the two messages, the system prompt and one question.
pub fn head(model: &str, system: &str, question: &str) -> String {
    format!("{{\"model\":{},\"messages\":[{{\"role\":\"system\",\"content\":{}}},{{\"role\":\"user\",\"content\":{}}}],", js(model), js(system), js(question))
}

/// The riddle referee's reply length, as the app asks for it (lib/referee.ts signedRiddleVerdict).
pub const REFEREE_MAX_TOKENS: u64 = 160;

/// The exact bytes of the riddle referee's request (upgrade 11, the 26 Oct round-4 audit A1): what
/// lib/referee.ts `signedRiddleVerdict` sends, JSON.stringify of objects in this key order. The system
/// prompt is the one in the request, already checked against the registered hash.
pub fn referee_request(model: &str, system: &str, market: &str, riddle: &RiddleReveal, reply: &str) -> String {
    let q = format!("{{\"market\":{},\"riddle\":{},\"answer\":{},\"accepted\":{},\"reply\":{}}}", js(market), js(&riddle.text), js(&riddle.answer), js_list(&riddle.accepted), js(reply));
    format!("{}{}", head(model, system, &q), tail(REFEREE_MAX_TOKENS, true))
}

/// `strict` (markets opened from upgrade 11 on): the request must be exactly `referee_request`, byte
/// for byte. Before it, requests were checked by what they mean, so the bytes the model read could
/// differ from what the contract compared (escapes, key order): the 26 Oct round-4 audit, A1.
pub fn check(referee: &Referee, market: &str, riddle: &RiddleReveal, request_text: &str, response_text: &str, signature: &str, strict: bool) -> Result<SignedVerdict, String> {
    let req_sha = hex(&env::sha256_array(request_text.as_bytes()));
    let res_sha = hex(&env::sha256_array(response_text.as_bytes()));
    let signed = format!("{}:{}:{}", referee.model, req_sha, res_sha);
    let signer = eth_signer(signed.as_bytes(), signature).ok_or("The signature is malformed")?;
    if signer != referee.address {
        return Err("The signature is not from the registered referee enclave (or the request or reply was changed)".into());
    }

    let req: Value = serde_json::from_str(request_text).map_err(|_| "The request is not JSON")?;
    if req["model"].as_str() != Some(referee.model.as_str()) {
        return Err("The request did not ask the registered referee model".into());
    }
    // the request is exactly the canonical one: these keys and values, nothing else (no logit bias,
    // no sampling of several answers, no hidden extras), and deterministic decoding
    let obj = req.as_object().ok_or("The request is not an object")?;
    let allowed = ["model", "messages", "max_tokens", "temperature", "chat_template_kwargs", "response_format"];
    if obj.keys().any(|k| !allowed.contains(&k.as_str())) {
        return Err("The request carries settings beyond the canonical referee call".into());
    }
    if req["temperature"].as_f64() != Some(0.0) || req["max_tokens"].as_u64().is_none_or(|t| t > 400) {
        return Err("The referee must be asked at temperature 0 with a short reply".into());
    }
    if req["response_format"] != serde_json::json!({"type":"json_object"}) || req["chat_template_kwargs"] != serde_json::json!({"enable_thinking":false}) {
        return Err("The referee call's format settings are not the canonical ones".into());
    }
    let msgs = req["messages"].as_array().ok_or("The request has no messages")?;
    // each message is exactly a role and its content (round-4 audit A1): a "name" or any other field
    // would reach the gateway's chat template unchecked
    let only = |m: &Value| m.as_object().is_some_and(|o| o.len() == 2 && o.contains_key("role") && o.contains_key("content"));
    if msgs.len() != 2 || msgs[0]["role"] != "system" || msgs[1]["role"] != "user" || !msgs.iter().all(only) {
        return Err("The request must be the referee prompt and one question, each message only a role and its content".into());
    }
    let system = msgs[0]["content"].as_str().ok_or("No referee prompt")?;
    if hex(&env::sha256_array(system.as_bytes())) != referee.prompt_sha256 {
        return Err("The referee was not given the registered prompt".into());
    }
    let question = msgs[1]["content"].as_str().ok_or("No question")?;
    check_question(question, market, riddle)?;
    if strict {
        let reply = serde_json::from_str::<Value>(question).ok().and_then(|q| q["reply"].as_str().map(|s| s.to_string())).unwrap_or_default();
        if request_text != referee_request(&referee.model, system, market, riddle, &reply) {
            return Err("The referee request is not the canonical one byte for byte (lib/referee.ts)".into());
        }
    }

    let res: Value = serde_json::from_str(response_text).map_err(|_| "The reply is not JSON")?;
    let content = res["choices"][0]["message"]["content"].as_str().ok_or("The reply has no content")?;
    let (Some(a), Some(b)) = (content.find('{'), content.rfind('}')) else { return Err("The referee gave no verdict".into()) };
    let v: Value = serde_json::from_str(content.get(a..=b).unwrap_or("")).map_err(|_| "The referee's verdict is not JSON")?;
    let cracked = match &v["cracked"] {
        Value::Bool(x) => *x,
        Value::String(s) if s.eq_ignore_ascii_case("yes") => true,
        Value::String(s) if s.eq_ignore_ascii_case("no") => false,
        _ => return Err("The referee's verdict says neither yes nor no".into()),
    };
    Ok(SignedVerdict {
        cracked,
        model: referee.model.clone(),
        signer,
        signature: signature.trim_start_matches("0x").to_ascii_lowercase(),
        request_sha256: req_sha,
        response_sha256: res_sha,
        riddle_id: riddle.id.clone(),
        at: near_sdk::json_types::U64(env::block_timestamp()),
    })
}

/// The question the referee was asked (the user message): about market `market` and the committed
/// riddle, holding exactly the market, the riddle, its answers and one reply to judge.
pub fn check_question(content: &str, market: &str, riddle: &RiddleReveal) -> Result<(), String> {
    let q: Value = serde_json::from_str(content).map_err(|_| "The question is not JSON")?;
    if q["market"].as_str() != Some(market) {
        return Err("The verdict is about a different market".into());
    }
    let accepted: Option<Vec<&str>> = q["accepted"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect());
    if q["riddle"].as_str() != Some(riddle.text.as_str())
        || q["answer"].as_str() != Some(riddle.answer.as_str())
        || accepted != Some(riddle.accepted.iter().map(|s| s.as_str()).collect())
    {
        return Err("The referee was not asked the riddle committed when the market opened".into());
    }
    if !q["reply"].is_string() {
        return Err("The question has no reply to judge".into());
    }
    // the question is exactly market, riddle, answer, accepted and reply: nothing else for the referee to read
    let qo = q.as_object().ok_or("The question is not an object")?;
    if qo.len() != 5 || !["market", "riddle", "answer", "accepted", "reply"].iter().all(|k| qo.contains_key(*k)) {
        return Err("The question must hold only the market, the riddle, its answers and the reply".into());
    }
    if q["reply"].as_str().is_some_and(|r| r.len() > 2_000) {
        return Err("The reply is too long".into());
    }
    // each key exactly once (the 26 Oct audit, O24): serde_json keeps the last of two equal keys, while
    // the referee model reads them all, so {"reply":"a candle", ..., "reply":"a snowman"} would be
    // judged on one reply and checked here against the other. A struct refuses a duplicate field.
    #[derive(Deserialize)]
    #[serde(crate = "near_sdk::serde", deny_unknown_fields)]
    #[allow(dead_code)]
    struct Fields {
        market: Value,
        riddle: Value,
        answer: Value,
        accepted: Value,
        reply: Value,
    }
    serde_json::from_str::<Fields>(content).map_err(|_| "The question must hold each of the market, the riddle, its answers and the reply exactly once")?;
    Ok(())
}
