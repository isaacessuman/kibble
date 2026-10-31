import "server-only";
import { cached } from "./near";
import { attestModel, signerVerified, type AttestationResult } from "./tee-attest";

/** Our own full check of a model's hardware proofs (lib/tee-attest.ts), at most once every 10 minutes per model. */
export function attestationChecked(model: string): Promise<AttestationResult> {
  const key = process.env.NEAR_AI_API_KEY ?? "";
  return cached(`tee-attest:${model}`, 10 * 60_000, () => attestModel(model, key, process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1"));
}

export { signerVerified };
