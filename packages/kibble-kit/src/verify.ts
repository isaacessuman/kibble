import { randomBytes } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256hex } from "./memory.js";

/* Checking a reply really came out of the enclave. NEAR AI Cloud signs every chat completion
   inside the TEE: the signed text is "<model>:<sha256 of the request bytes>:<sha256 of the
   response bytes>", signed with the enclave's secp256k1 key the Ethereum way (EIP-191). The
   attestation report for the model carries that key's address, inside a TDX quote. So a reply
   is verified when (1) the signature recovers to the address, (2) the text is the hash of the
   exact bytes we sent and received, and (3) the address is in the model's attestation. */

export type CloudConfig = { apiKey: string; baseUrl?: string; /** memoise a promise by key for `ttlMs`; a plain Map one is used when absent */ cache?: <T>(key: string, ttlMs: number, load: () => Promise<T>) => Promise<T> };
const url = (c: CloudConfig) => c.baseUrl ?? "https://cloud-api.near.ai/v1";
const headers = (c: CloudConfig) => ({ Authorization: `Bearer ${c.apiKey}`, Accept: "application/json" });
const memo = new Map<string, { at: number; v: unknown }>();
const defaultCache = async <T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> => {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await load();
  memo.set(key, { at: Date.now(), v });
  return v;
};
export { sha256hex };

export type SignatureRecord = { text?: string; signature?: string; signing_address?: string; signing_algo?: string; signature_kind?: string; error_code?: string };

/** The enclave's signature for a chat id. Signatures land a moment after the reply, so this retries briefly. */
export async function fetchSignature(c: CloudConfig, chatId: string, model: string, tries = 4): Promise<SignatureRecord | null> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${url(c)}/signature/${encodeURIComponent(chatId)}?model=${encodeURIComponent(model)}&signing_algo=ecdsa`, { headers: headers(c), signal: AbortSignal.timeout(6_000) });
      if (r.ok) {
        const j = (await r.json()) as SignatureRecord;
        if (j.signature && j.signing_address && !j.error_code) return j;
      } else if (r.status !== 404) {
        return null;
      }
    } catch {
      /* try again */
    }
    await new Promise((res) => setTimeout(res, 700 * (i + 1)));
  }
  return null;
}

/** Recover the EIP-191 signer of `text` from a 65-byte secp256k1 signature; lowercase 0x address. */
export function recoverSigner(text: string, signature: string): string | null {
  try {
    const sig = Buffer.from(signature.replace(/^0x/, ""), "hex");
    if (sig.length !== 65) return null;
    let v = sig[64];
    if (v >= 27) v -= 27;
    const body = Buffer.from(text, "utf8");
    const prefixed = Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${body.length}`, "utf8"), body]);
    const digest = keccak_256(prefixed);
    const s = secp256k1.Signature.fromBytes(sig.subarray(0, 64)).addRecoveryBit(v);
    const pub = s.recoverPublicKey(digest).toBytes(false); // 65 bytes, 0x04 || x || y
    const addr = Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex");
    return `0x${addr}`;
  } catch {
    return null;
  }
}

export type ModelAttestation = { model_name?: string; signing_address?: string; signing_algo?: string; intel_quote?: string; nvidia_payload?: string; request_nonce?: string };
export type AttestationReport = { model_attestations?: ModelAttestation[]; gateway_attestation?: { signing_address?: string; signing_algo?: string; intel_quote?: string } };

/** The model's attestation report, with a fresh nonce, cached for an hour. */
export async function attestationFor(c: CloudConfig, model: string): Promise<AttestationReport | null> {
  return (c.cache ?? defaultCache)(`attest:${model}`, 60 * 60 * 1000, async () => {
    const nonce = randomBytes(32).toString("hex");
    const r = await fetch(`${url(c)}/attestation/report?model=${encodeURIComponent(model)}&provider=near&signing_algo=ecdsa&nonce=${nonce}`, { headers: headers(c), signal: AbortSignal.timeout(15_000) });
    // a refused or failed fetch throws, so it isn't cached (8 Nov scan: one 429 cached as "no report" made every
    // reply on that model unproven, and free, for an hour); this call alone counts as unproven
    if (!r.ok) throw new Error(`attestation report: ${r.status}`);
    return (await r.json()) as AttestationReport;
  }).catch(() => null);
}

export type Verdict = {
  verified: boolean;
  /** which check failed, if one did */
  reason?: string;
  recovered?: string;
  expectedText?: string;
  /** "model": the signed text names the model; "gateway": NEAR AI's gateway signed it, which does
      not bind the model. The kind is reported by the server, so callers wanting the model bound
      should require "model". Either way the address is checked against the attestation report
      only; its Intel/NVIDIA quote is not verified here. */
  signedBy?: "model" | "gateway";
};

/** Check a signature record against the bytes we sent and received and the model's attestation. */
export async function verifyReply(c: CloudConfig, opts: { model: string; requestBytes: Uint8Array; responseBytes: Uint8Array; sig: SignatureRecord }): Promise<Verdict> {
  const { model, sig } = opts;
  if (sig.signing_algo && sig.signing_algo !== "ecdsa") return { verified: false, reason: `unexpected signing algorithm ${sig.signing_algo}` };
  if (!sig.text || !sig.signature || !sig.signing_address) return { verified: false, reason: "no signature yet" };
  const reqHash = sha256hex(opts.requestBytes);
  const resHash = sha256hex(opts.responseBytes);
  const expectedText = sig.signature_kind === "gateway" ? `${reqHash}:${resHash}` : `${model}:${reqHash}:${resHash}`;
  if (sig.text !== expectedText) return { verified: false, reason: "the signed text is not the hash of what we sent and received", expectedText };
  const recovered = recoverSigner(sig.text, sig.signature);
  if (!recovered || recovered !== sig.signing_address.toLowerCase()) return { verified: false, reason: "the signature does not recover to the enclave's address", recovered: recovered ?? undefined, expectedText };
  const report = await attestationFor(c, model);
  if (!report) return { verified: false, reason: "could not fetch the attestation report", recovered, expectedText };
  const addr = recovered;
  const ok =
    sig.signature_kind === "gateway"
      ? report.gateway_attestation?.signing_address?.toLowerCase() === addr
      : // Since NEAR AI's 13 Nov 2026 update the report lists every replica, and replicas of one model can share a key, so one or more matches is fine.
        (report.model_attestations ?? []).some((m) => m.signing_address?.toLowerCase() === addr && (m.signing_algo ?? "ecdsa") === "ecdsa");
  if (!ok) return { verified: false, reason: "that address is not in the model's attestation report", recovered, expectedText };
  return { verified: true, recovered, expectedText, signedBy: sig.signature_kind === "gateway" ? "gateway" : "model" };
}

/** Re-check a stored receipt: the signature still recovers to its address, and that address is still attested. */
export async function recheckReceipt(c: CloudConfig, r: { model?: string; text?: string; signature?: string; signing_address?: string; kind?: string }): Promise<Verdict> {
  if (!r.model || !r.text || !r.signature || !r.signing_address) return { verified: false, reason: "no signature stored for this reply" };
  const recovered = recoverSigner(r.text, r.signature);
  if (!recovered || recovered !== r.signing_address.toLowerCase()) return { verified: false, reason: "the signature does not recover to the enclave's address", recovered: recovered ?? undefined };
  const report = await attestationFor(c, r.model);
  if (!report) return { verified: false, reason: "could not fetch the attestation report", recovered };
  const ok = r.kind === "gateway" ? report.gateway_attestation?.signing_address?.toLowerCase() === recovered : (report.model_attestations ?? []).some((m) => m.signing_address?.toLowerCase() === recovered);
  return ok ? { verified: true, recovered } : { verified: false, reason: "that address is not in the model's attestation report", recovered };
}
