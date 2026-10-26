import "server-only";
import { attestationFor as kitAttestation, fetchSignature as kitFetch, recheckReceipt as kitRecheck, sha256hex as kitSha, verifyReply as kitVerify, type AttestationReport, type CloudConfig, type SignatureRecord, type Verdict } from "kibble-kit";
import { cached } from "./near";

/* The app's view of kibble-kit's verifier: the same checks, with the app's key and cache. */
export { recoverSigner, sha256hex } from "kibble-kit";
export type { AttestationReport, SignatureRecord, Verdict };

const cloud = (): CloudConfig => ({ apiKey: process.env.NEAR_AI_API_KEY ?? "", baseUrl: process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1", cache: cached });

export const fetchSignature = (chatId: string, model: string, tries = 4) => kitFetch(cloud(), chatId, model, tries);
export const attestationFor = (model: string) => kitAttestation(cloud(), model).catch(() => null);
export const verifyReply = (opts: { model: string; requestBytes: Uint8Array; responseBytes: Uint8Array; sig: SignatureRecord }) => kitVerify(cloud(), opts);
export const recheckReceipt = (r: { model?: string; text?: string; signature?: string; signing_address?: string; kind?: string }) => kitRecheck(cloud(), r);

/** A signed model call kept as proof (lib/referee.ts CallProof), checked again: the signed text is
    "<model>:sha256(request):sha256(response)" of exactly the texts kept, it recovers to the signing
    address, and that address is still the model's attested key. */
export async function recheckCall(p: { model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string }): Promise<Verdict> {
  const expected = `${p.model}:${kitSha(p.request_text)}:${kitSha(p.response_text)}`;
  if (expected !== p.signed_text) return { verified: false, reason: "the signed text is not the hashes of the request and reply kept" };
  return recheckReceipt({ model: p.model, text: p.signed_text, signature: p.signature, signing_address: p.signing_address, kind: "model" });
}

/** A riddle market's proof checked again, the pet's own signed answer too (upgrade 10): both calls are
    re-checked, and the reply the referee judged must be exactly the pet's answer. */
export async function recheckRiddleProof(p: Parameters<typeof recheckCall>[0] & { answer_proof?: Parameters<typeof recheckCall>[0] & { answer: string } }): Promise<{ verdict: Verdict; answer: Verdict | null; replyMatches: boolean | null }> {
  const verdict = await recheckCall(p);
  if (!p.answer_proof) return { verdict, answer: null, replyMatches: null };
  const answer = await recheckCall(p.answer_proof);
  let reply: unknown;
  try {
    const req = JSON.parse(p.request_text) as { messages?: Array<{ content?: string }> };
    reply = (JSON.parse(req.messages?.[1]?.content ?? "{}") as { reply?: unknown }).reply;
  } catch { reply = undefined; }
  return { verdict, answer, replyMatches: reply === p.answer_proof.answer };
}
