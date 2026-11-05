//! What makes the brain's word checkable (28 Oct verifiability pass).
//!
//! - A thought is charged at the price of the thinker's tier, worked out here, never the brain's
//!   number, and only with the enclave's receipt: sha256 of the text NEAR AI Cloud's TEE signed
//!   ("<model>:<sha256 request>:<sha256 response>") and the chat id to fetch that signature by. The
//!   charge's event names both, and the model the tier is meant to use (prompt key `model:<tier>`).
//! - A diary snapshot is published on NEARFS as one raw block; its CID (CIDv1, raw, sha256) is built
//!   from `memory_root` here, so the CID recorded always names the bytes the root is the hash of.
//! - Tournament prizes and Sunday sponsorships go only to the winner Kibble Odds finalized for that
//!   week (`check_champion`), read across contracts from odds.<root>.
//! - Config changes wait a day in the open (`ConfigNext`), like the Odds brain.
//! - Since the 4 Nov forensic follow-up the contract checks the enclave's signature on every charged
//!   thought itself (`check_thought_signature`): it rebuilds the signed text from the model, the request
//!   hash it records as `prompt_root` and the reply's hash, requires its sha256 to be the receipt, and
//!   recovers the signing key with `ecrecover`. A thought can't be charged without a signature that
//!   recovers; whether that key is one registered for the model is recorded with it, in the `thought`
//!   event and `thought_check_of`. A key is registered by announcing it with the published attestation
//!   report that shows it (`add_enclave_key`: its sha256 and NEARFS CID, for anyone to re-check), and it
//!   counts only a day later, so a key nobody can vouch for is in the open for a day before it counts.
//! - Since the 5 Nov audit a receipt pays for one thought per bowl (a ring of the pet's latest, `charged_receipts`), and the model
//!   signed must be the one the thinker's tier names (`model:<tier>`) when the contract names one.
//!
//! All state is in side maps keyed by `StorageKey`, so no migration is needed.

use crate::*;

/// What a thought costs by the thinker's level, in yoctoNEAR: apps/web/lib/pets.ts THOUGHT_TIERS.
pub const THOUGHT_TIERS: [(u32, u128, &str); 3] = [
    (1, 1_200_000_000_000_000_000_000, "small"),   // 0.0012 NEAR
    (5, 1_800_000_000_000_000_000_000, "medium"),  // 0.0018 NEAR
    (10, 3_000_000_000_000_000_000_000, "large"),  // 0.003 NEAR
];

fn tier(level: u32) -> (u32, u128, &'static str) {
    *THOUGHT_TIERS.iter().rev().find(|t| level >= t.0).unwrap_or(&THOUGHT_TIERS[0])
}

pub fn thought_price(level: u32) -> u128 {
    tier(level).1
}

/// "small", "medium" or "large": the prompt key `model:<tier>` holds the model that tier thinks with.
pub fn thought_tier(level: u32) -> &'static str {
    tier(level).2
}

/// Lowercase hex of exactly `n` characters.
pub fn is_hex(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A chat completion id as NEAR AI Cloud gives it ("chatcmpl-…"): 1 to 128 of [A-Za-z0-9_.:-].
pub fn is_chat_id(s: &str) -> bool {
    (1..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
}

/// The CIDv1 of a raw block whose sha256 is `root` (64 hex): multibase "b" + base32 (RFC 4648,
/// lowercase, no padding) of [0x01 version, 0x55 raw, 0x12 sha2-256, 0x20 length, digest].
pub fn cid_of_root(root: &str) -> String {
    require!(is_hex(root, 64), "memory_root must be 64 lowercase hex characters");
    let mut bytes = vec![0x01u8, 0x55, 0x12, 0x20];
    for i in 0..32 {
        bytes.push(u8::from_str_radix(&root[2 * i..2 * i + 2], 16).unwrap());
    }
    const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
    let mut out = String::from("b");
    let (mut acc, mut bits) = (0u32, 0u32);
    for b in bytes {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(ALPHABET[((acc >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// The last diary snapshot the brain published for a pet: the root it is the hash of, its NEARFS CID,
/// the root before it (the hash chain), the snapshot format and when.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct MemorySnap {
    pub root: String,
    pub cid: String,
    pub prev_root: Option<String>,
    /// 2: the snapshot is the canonical JSON of {version, pet_id, prev_root, summary, messages_root,
    /// message_count, events, tricks} (packages/kibble-kit memory.ts `snapshotOf`): chat is committed
    /// by hash only, never published. Roots with no snapshot are v1.
    pub version: u8,
    pub at: U64,
}

pub const SNAPSHOT_VERSION: u8 = 2;

pub(crate) fn snaps() -> LookupMap<TokenId, MemorySnap> {
    LookupMap::new(StorageKey::MemorySnaps)
}

/// The Odds contract the prizes follow: odds.<root>, beside this one (odds.kibble.near on mainnet).
/// Derived, not configured, so no key can point the prizes at another contract.
pub fn odds_account() -> AccountId {
    let me = env::current_account_id();
    let root = me.as_str().split_once('.').map(|(_, r)| r).unwrap_or(me.as_str());
    format!("odds.{}", root).parse().expect("odds account")
}

pub const GAS_FOR_MARKET: Gas = Gas::from_tgas(25);
pub const GAS_FOR_PAYOUT: Gas = Gas::from_tgas(25);

/// Whether a week (as a prize names it: "2026-W44", or "W44") is the week of an Odds tournament market
/// (the app opens them under "W44"). A year, when given, must be the ISO year of the market's close.
fn same_week(week: &str, market_week: &str, close_at_ns: u64) -> bool {
    if week == market_week {
        return true;
    }
    match week.split_once('-') {
        Some((year, short)) => short == market_week && iso_week_of(close_at_ns / 1_000_000_000).starts_with(&format!("{}-", year)),
        None => false,
    }
}

/// Odds' `get_market` answer, checked: a tournament market for `week`, resolved (final), whose winning
/// outcome is `pet_id`. Ok(()) or the reason it is not.
pub fn check_champion(market: &serde_json::Value, week: &str, pet_id: &str) -> Result<(), String> {
    if market.is_null() {
        return Err("Kibble Odds has no such market".into());
    }
    if market["kind"]["kind"].as_str() != Some("tournament") {
        return Err("That market is not a Sunday tournament".into());
    }
    let close_at = market["close_at"].as_str().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    if !same_week(week, market["kind"]["week"].as_str().unwrap_or(""), close_at) {
        return Err("That market is for another week".into());
    }
    if market["status"].as_str() != Some("resolved") {
        return Err("The market's result is not final yet".into());
    }
    let winner = market["winner"].as_u64().ok_or("The market has no winner")? as usize;
    let champion = market["outcomes"].get(winner).and_then(|v| v.as_str()).ok_or("The market's winner is not in its field")?;
    if champion != pet_id {
        return Err(format!("Kibble Odds says pet {} won that week, not pet {}", champion, pet_id));
    }
    Ok(())
}

/// Odds markets whose tournament prize has been paid: one award per market, ever.
pub(crate) fn awarded() -> LookupMap<u64, TokenId> {
    LookupMap::new(StorageKey::AwardedMarkets)
}

/// A config change waiting out its day: (the new config, when it may be applied).
pub(crate) fn config_next() -> LookupMap<u8, (Config, u64)> {
    LookupMap::new(StorageKey::ConfigNext)
}

/// How long a config change (brain, fees, base URL, admin) waits before it can be applied.
pub const CONFIG_LOCK_NS: u64 = NANOS_PER_DAY;

// ---------------------------------------------------------------- the enclave's signature, on chain

fn unhex(s: &str) -> Option<Vec<u8>> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    if s.len() % 2 != 0 {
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

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// The lowercase 0x address that signed `text` the EIP-191 way (NEAR AI Cloud's ecdsa signatures), if
/// the signature is well formed (the arena checks its judges the same way: arena/src/signed.rs).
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

/// What the contract checked of a pet's last charged thought.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct ThoughtCheck {
    pub chat_id: String,
    /// the model as the enclave signed it, and the key that signed
    pub model: String,
    pub signer: String,
    /// whether that key is one registered for the model (`set_enclave_signers`)
    pub registered: bool,
    pub at: U64,
}

/// The keys registered for a model before the delay existed (4 Nov, `set_enclave_signers`): still read, so
/// those two keys keep counting; nothing writes here any more except a retirement.
pub(crate) fn signers_book() -> LookupMap<String, Vec<String>> {
    LookupMap::new(StorageKey::EnclaveSigners)
}

/// An enclave key in a model's history (4 Nov, the attestation follow-up): announced by the admin with the
/// sha256 and NEARFS CID of the attestation report that shows it (anyone can fetch and re-check it), it
/// counts only from `active_from`, a day after it was announced, and until it is retired. Kept after
/// retirement, so a thought signed while the key was live still shows which key that was.
#[near(serializers = [borsh, json])]
#[derive(Clone, Debug, PartialEq)]
pub struct EnclaveKey {
    pub address: String,
    pub evidence_sha256: String,
    pub evidence_cid: String,
    /// the NEAR transaction whose `fs_store` args are the evidence bytes, readable from any RPC node even
    /// where no NEARFS gateway serves the block
    pub evidence_tx: String,
    pub announced_at: U64,
    pub active_from: U64,
    pub retired_at: Option<U64>,
}

pub const MAX_KEYS_PER_MODEL: usize = 24;

pub(crate) fn keys_book() -> LookupMap<String, Vec<EnclaveKey>> {
    LookupMap::new(StorageKey::EnclaveKeys)
}

/// Whether `signer` counts for `model` at `now`: a key in its history that is active and not retired, or
/// one of the keys registered before the history existed.
pub fn key_counts(model: &str, signer: &str, now: u64) -> bool {
    let live = keys_book().get(model).map(|v| v.iter().any(|k| k.address == signer && k.active_from.0 <= now && k.retired_at.map_or(true, |r| now < r.0))).unwrap_or(false);
    live || signers_book().get(model).map(|v| v.iter().any(|a| a == signer)).unwrap_or(false)
}
pub(crate) fn checks_book() -> LookupMap<TokenId, ThoughtCheck> {
    LookupMap::new(StorageKey::ThoughtChecks)
}

/// The signed text is "<model>:<sha256 request>:<sha256 response>"; its sha256 must be `receipt` and its
/// request hash `prompt_root` (the exact request the contract records). Returns the key that signed it
/// and whether it is registered for the model.
pub fn check_thought_signature(model: &str, prompt_root: &str, response_sha256: &str, signature: &str, receipt: &str) -> Result<(String, bool), String> {
    if model.is_empty() || model.len() > 128 || model.contains(':') {
        return Err("model must be the model id the enclave signed".into());
    }
    if !is_hex(response_sha256, 64) {
        return Err("response_sha256 must be 64 lowercase hex characters".into());
    }
    let text = format!("{}:{}:{}", model, prompt_root, response_sha256);
    if hex(&env::sha256_array(text.as_bytes())) != receipt {
        return Err("The receipt is not the sha256 of <model>:<prompt_root>:<response_sha256>".into());
    }
    let signer = eth_signer(text.as_bytes(), signature).ok_or("The enclave's signature does not recover to a key")?;
    let registered = key_counts(model, &signer, env::block_timestamp());
    Ok((signer, registered))
}

/// How many of a pet's latest charged receipts it remembers (5 Nov audit, Isaac's pick: B).
pub const RECENT_RECEIPTS: usize = 64;

/// Per pet, the receipts of its latest RECENT_RECEIPTS charged thoughts (5 Nov audit: nothing stopped the
/// brain charging one signed reply again). Keyed by the receipt, the sha256 of the signed text, never by the
/// signature: `ecrecover` here takes the high-s twin of a signature as well. A ring per paying pet, not one
/// set for good: a set would lock about 0.00073 NEAR of storage per thought, most of a small brain's margin,
/// while the ring is paid once (about 2 KB a pet) and blocks a reply being charged to the same bowl again.
/// A receipt copied onto another pet is not caught here; neither is a reply the brain signs with a key of
/// its own, which is charged and recorded as unregistered (`thought_check_of`): both need the brain's key,
/// and the daily caps bound them. An honest thought never meets the ring: each reply has its own signed text.
pub(crate) fn charged_receipts() -> LookupMap<TokenId, Vec<[u8; 32]>> {
    LookupMap::new(StorageKey::ChargedReceipts)
}

/// Has this pet paid for a thought with this receipt among its latest ones?
pub(crate) fn recently_charged(pet: &TokenId, receipt: &[u8; 32]) -> bool {
    charged_receipts().get(pet).is_some_and(|v| v.contains(receipt))
}

/// Remember a receipt the pet just paid with, forgetting its oldest past RECENT_RECEIPTS.
pub(crate) fn note_charged(pet: &TokenId, receipt: [u8; 32]) {
    let mut book = charged_receipts();
    let mut v = book.get(pet).cloned().unwrap_or_default();
    v.push(receipt);
    if v.len() > RECENT_RECEIPTS {
        v.remove(0);
    }
    book.insert(pet.clone(), v);
    book.flush();
}

/// The 32 bytes of a receipt (64 lowercase hex, checked by the caller).
pub fn receipt_bytes(receipt: &str) -> [u8; 32] {
    let v = unhex(receipt).filter(|v| v.len() == 32).unwrap_or_else(|| env::panic_str("receipt must be the sha256 (64 lowercase hex) of the enclave's signed text"));
    let mut out = [0u8; 32];
    out.copy_from_slice(&v);
    out
}
