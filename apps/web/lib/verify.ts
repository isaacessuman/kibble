import "server-only";
import { attestationFor as kitAttestation, fetchSignature as kitFetch, recheckReceipt as kitRecheck, verifyReply as kitVerify, type AttestationReport, type CloudConfig, type SignatureRecord, type Verdict } from "kibble-kit";
import { cached } from "./near";

/* The app's view of kibble-kit's verifier: the same checks, with the app's key and cache. */
export { recoverSigner, sha256hex } from "kibble-kit";
export type { AttestationReport, SignatureRecord, Verdict };

const cloud = (): CloudConfig => ({ apiKey: process.env.NEAR_AI_API_KEY ?? "", baseUrl: process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1", cache: cached });

export const fetchSignature = (chatId: string, model: string, tries = 4) => kitFetch(cloud(), chatId, model, tries);
export const attestationFor = (model: string) => kitAttestation(cloud(), model).catch(() => null);
export const verifyReply = (opts: { model: string; requestBytes: Uint8Array; responseBytes: Uint8Array; sig: SignatureRecord }) => kitVerify(cloud(), opts);
export const recheckReceipt = (r: { model?: string; text?: string; signature?: string; signing_address?: string; kind?: string }) => kitRecheck(cloud(), r);
