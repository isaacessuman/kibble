import "server-only";
import { attestModel } from "./tee-attest";
import { addressOf } from "./sealed-crypto";

/* The enclave key a sealed chat encrypts to (10 Nov): the public key of a model machine that passed every
   hardware check (lib/tee-attest.ts: Intel TDX, nonce binding, NVIDIA's signed verdict), and whose address is
   the one the attestation binds. Checked again at most every ten minutes per model. */

export type SealedKey = { model: string; publicKey: string; signingAddress: string; checkedAt: number; checks: number };
const cache = new Map<string, { at: number; key: SealedKey | null }>();
const TTL = 10 * 60_000;

export async function sealedKeyFor(model: string): Promise<SealedKey | null> {
  const hit = cache.get(model);
  if (hit && Date.now() - hit.at < TTL) return hit.key;
  const apiKey = process.env.NEAR_AI_API_KEY;
  if (!apiKey) return null;
  const a = await attestModel(model, apiKey);
  const c = a.ok ? a.candidates.find((x) => x.role === "model" && x.ok && x.publicKey && addressOf(x.publicKey).toLowerCase() === x.signingAddress.toLowerCase()) : undefined;
  const key = c ? { model, publicKey: c.publicKey!.replace(/^0x/i, ""), signingAddress: c.signingAddress, checkedAt: a.at, checks: c.checks.length } : null;
  cache.set(model, { at: Date.now(), key });
  return key;
}
