//! The pocket's transactions: what the contract agrees to have signed for a pet's Base address.
//!
//! Until v10 `pocket_sign` took any 32-byte hash, so nobody could tell which Base transactions a
//! previous owner held signatures for. From v11 the owner sends the transaction itself and the
//! contract hashes it (EIP-1559, the hash Base checks), which lets it count nonces: every
//! signature ever made for a pocket is for a Base transaction with a nonce below `issued_below`
//! (`next_nonce`, unless a sign the signer didn't answer in time was rolled back: 5 Nov audit),
//! and every signature made by an earlier owner has a nonce below `inherited_below`. A Base
//! nonce is spent once, so once the pocket's nonce on Base reaches `inherited_below`, nothing an
//! earlier owner asked for can ever be broadcast.

use near_sdk::env;
use near_sdk::json_types::{U128, U64};
use near_sdk::{near, require};

/// Base mainnet, and Base Sepolia for a testnet deploy.
pub const BASE_CHAIN_ID: u64 = 8453;
pub const BASE_SEPOLIA_CHAIN_ID: u64 = 84532;
/// How far past `next_nonce` a signature may reach. A pocket's nonce on Base only moves through
/// this contract, so a legitimate spend is never far ahead; the bound keeps a seller from parking
/// a signature at a nonce so high that the pocket could never be shown clear.
pub const MAX_NONCE_AHEAD: u64 = 64;
/// Calldata cap: an ERC-20 transfer is 68 bytes; this leaves room for any ordinary call.
pub const MAX_DATA: usize = 2048;

/// Per pet. Absent means epoch 0 and no signatures yet.
#[near(serializers = [borsh])]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PocketState {
    /// Changes of hands since v11. A request names the epoch it was built in.
    pub epoch: u32,
    /// One past the highest nonce signed for this pocket (lowered again when the signer didn't answer;
    /// the mark that never goes back is `issued_below`, in its own map).
    pub next_nonce: u64,
    /// `next_nonce` when the pet last changed hands: earlier owners' signatures are all below it.
    pub inherited_below: u64,
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct PocketView {
    pub path: String,
    pub epoch: u32,
    pub next_nonce: u64,
    pub inherited_below: u64,
    /// One past the highest nonce ever sent to the signer, at least `next_nonce`: a roll-back after a
    /// sign that timed out lowers `next_nonce`, not this (5 Nov audit), since the signer may still answer.
    pub issued_below: u64,
}

/// An unsigned EIP-1559 transaction on Base, as viem's `serializeTransaction` takes it, with an
/// empty access list. `to` and `data` are 0x hex.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct PocketTx {
    pub chain_id: u64,
    pub nonce: u64,
    pub max_priority_fee_per_gas: U128,
    pub max_fee_per_gas: U128,
    pub gas_limit: U64,
    pub to: String,
    pub value: U128,
    pub data: String,
}

/// USDC on Base and on Base Sepolia, lowercase.
pub const USDC_BASE: &str = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
pub const USDC_BASE_SEPOLIA: &str = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
/// transfer(address,uint256) and approve(address,uint256).
const TRANSFER: [u8; 4] = [0xa9, 0x05, 0x9c, 0xbb];
const APPROVE: [u8; 4] = [0x09, 0x5e, 0xa7, 0xb3];

impl PocketTx {
    /// What a pocket may sign (audit P-H1). A signed approval outlives a sale: its nonce is spent, so
    /// the pocket shows clear, yet the spender it named can pull the pocket's tokens whenever it likes.
    /// So the pocket signs only what leaves nothing behind:
    /// - a plain ETH send (no calldata);
    /// - a USDC `transfer` (to the chain's USDC, 68 bytes of calldata, no ETH);
    /// - an `approve(spender, 0)` on the chain's USDC, so a new owner can cancel an allowance made before
    ///   this rule. Only on USDC: ERC-721 `approve(address,uint256)` has the same selector, and there
    ///   the zero word is token id 0, so on any other contract it could grant an NFT (red-team C #20).
    pub fn check_shape(&self) {
        let data = hex_bytes(&self.data, "data");
        if data.is_empty() {
            return;
        }
        require!(self.value.0 == 0, "A token call from the pocket carries no ETH");
        require!(data.len() == 68, "The pocket signs a USDC transfer, a plain ETH send, or an approval of zero");
        let to = self.to.to_ascii_lowercase();
        let usdc = if self.chain_id == BASE_CHAIN_ID { USDC_BASE } else { USDC_BASE_SEPOLIA };
        if data[..4] == TRANSFER {
            require!(to == usdc, "The pocket transfers USDC only");
            return;
        }
        if data[..4] == APPROVE {
            require!(to == usdc, "The pocket cancels USDC allowances only");
            require!(data[36..].iter().all(|b| *b == 0), "The pocket approves nothing but zero: it can cancel an allowance, never grant one");
            return;
        }
        env::panic_str("The pocket signs a USDC transfer, a plain ETH send, or an approval of zero");
    }

    /// keccak256(0x02 || rlp([chain_id, nonce, max_priority_fee, max_fee, gas, to, value, data, []])),
    /// the hash an EIP-1559 signature covers.
    pub fn signing_hash(&self) -> [u8; 32] {
        let to = hex_bytes(&self.to, "to");
        require!(to.len() == 20, "to must be a 20-byte address");
        let data = hex_bytes(&self.data, "data");
        require!(data.len() <= MAX_DATA, "data is too long");
        let mut items = Vec::new();
        rlp_uint(&mut items, self.chain_id as u128);
        rlp_uint(&mut items, self.nonce as u128);
        rlp_uint(&mut items, self.max_priority_fee_per_gas.0);
        rlp_uint(&mut items, self.max_fee_per_gas.0);
        rlp_uint(&mut items, self.gas_limit.0 as u128);
        rlp_bytes(&mut items, &to);
        rlp_uint(&mut items, self.value.0);
        rlp_bytes(&mut items, &data);
        items.push(0xc0); // empty access list
        let mut out = vec![0x02];
        rlp_len(&mut out, 0xc0, items.len());
        out.extend_from_slice(&items);
        env::keccak256_array(&out)
    }
}

fn rlp_len(out: &mut Vec<u8>, offset: u8, len: usize) {
    if len <= 55 {
        out.push(offset + len as u8);
    } else {
        let be = trimmed(len as u128);
        out.push(offset + 55 + be.len() as u8);
        out.extend_from_slice(&be);
    }
}

fn rlp_bytes(out: &mut Vec<u8>, b: &[u8]) {
    if b.len() == 1 && b[0] < 0x80 {
        out.push(b[0]);
    } else {
        rlp_len(out, 0x80, b.len());
        out.extend_from_slice(b);
    }
}

fn rlp_uint(out: &mut Vec<u8>, v: u128) {
    rlp_bytes(out, &trimmed(v));
}

/// Big-endian without leading zeros; zero is the empty string.
fn trimmed(v: u128) -> Vec<u8> {
    let be = v.to_be_bytes();
    let first = be.iter().position(|b| *b != 0).unwrap_or(be.len());
    be[first..].to_vec()
}

fn hex_bytes(s: &str, what: &str) -> Vec<u8> {
    let h = s.strip_prefix("0x").unwrap_or_else(|| env::panic_str(&format!("{} must be 0x hex", what)));
    if !h.len().is_multiple_of(2) || !h.is_ascii() {
        env::panic_str(&format!("{} must be 0x hex", what));
    }
    (0..h.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap_or_else(|_| env::panic_str(&format!("{} must be 0x hex", what))))
        .collect()
}

pub fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{:02x}", x)).collect()
}
