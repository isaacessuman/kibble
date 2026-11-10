/* Sealed chat (10 Nov): end-to-end encryption to the enclave, NEAR AI Cloud's ECDSA scheme
   (docs.near.ai/cloud/guides/e2ee-chat-completions, "Legacy: ECDSA Encryption"): secp256k1 ECDH with a fresh key,
   HKDF-SHA256 (info "ecdsa_encryption") and AES-256-GCM, sent as hex of [ephemeral key 65][nonce 12][ciphertext+tag].
   The ECDSA scheme, not the newer Ed25519 one, because the enclave then signs its reply with the same secp256k1 key
   the pets contract recovers with ecrecover: a sealed thought is charged with its proof like any other.
   Shared by the browser (the owner's words and the reply) and the server (the pet's own context). WebCrypto only. */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

const INFO = new TextEncoder().encode("ecdsa_encryption");
const subtle = () => globalThis.crypto.subtle;
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => {
  const s = h.replace(/^0x/i, "");
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error("not hex");
  return Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
};
/** A secp256k1 public key as the 65-byte uncompressed point, from 64 or 65 bytes of hex. */
const point = (pubHex: string) => {
  const b = fromHex(pubHex);
  return b.length === 64 ? Uint8Array.from([4, ...b]) : b;
};

async function aesKey(shared: Uint8Array, usage: "encrypt" | "decrypt") {
  const raw = hkdf(sha256, shared, undefined, INFO, 32);
  return subtle().importKey("raw", raw as BufferSource, "AES-GCM", false, [usage]);
}

/** `text` encrypted to the holder of `pubHex` (the enclave's key), as hex. */
export async function sealFor(pubHex: string, text: string): Promise<string> {
  const eph = secp256k1.utils.randomSecretKey();
  const shared = secp256k1.getSharedSecret(eph, point(pubHex), true).slice(1);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, await aesKey(shared, "encrypt"), new TextEncoder().encode(text)));
  return toHex(new Uint8Array([...secp256k1.getPublicKey(eph, false), ...iv, ...ct]));
}

/** A sealed field opened with the client's secret key. */
export async function openWith(secret: Uint8Array, hex: string): Promise<string> {
  const b = fromHex(hex);
  if (b.length < 65 + 12 + 16) throw new Error("too short");
  const shared = secp256k1.getSharedSecret(secret, b.subarray(0, 65), true).slice(1);
  const pt = await subtle().decrypt({ name: "AES-GCM", iv: b.subarray(65, 77) }, await aesKey(shared, "decrypt"), b.subarray(77));
  return new TextDecoder().decode(pt);
}

/** A fresh client key pair: the secret stays in the browser, the public key (130 hex) goes in X-Client-Pub-Key. */
export function clientKey(): { secret: Uint8Array; publicHex: string } {
  const secret = secp256k1.utils.randomSecretKey();
  return { secret, publicHex: toHex(secp256k1.getPublicKey(secret, false)) };
}

/** The Ethereum-style address of a secp256k1 key: the enclave's signing address, which its attestation binds. */
export const addressOf = (pubHex: string) => `0x${toHex(keccak_256(point(pubHex).subarray(1)).subarray(12))}`;

/** Whether a string is one sealed field: hex, at least the header and tag, at most `max` characters. */
export const isSealed = (s: unknown, max = 12_000): s is string => typeof s === "string" && s.length >= 2 * (65 + 12 + 16) && s.length <= max && s.length % 2 === 0 && /^[0-9a-f]+$/i.test(s);

/** What a sealed turn reads as in the pet's memory, where Kibble can't see the words. */
export const SEALED_TEXT = "🔒 (a sealed message: only the owner's browser can read it)";
