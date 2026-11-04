import "server-only";
import personalities from "@content/personalities.json";
import { completeRaw, modelFor } from "./brain";
import { fetchSignature, sha256hex, verifyReply } from "./verify";
import { nearAiVerifyUrl } from "./near-ai-verify";
import { jobInstruction, jobMaxTokens } from "./jobs";
import type { PetView } from "./near";

/* A pet's paid piece of work, the same for the hire API (app/api/hire) and NEAR Agent Market
   (lib/agent-market.ts): written by the private model for its brain size in a TEE on NEAR AI Cloud, in the
   pet's voice, and the enclave's signature over the exact request and reply checked against the model's
   attestation. */

export type PetWork = {
  output: string;
  model: string;
  chatId: string;
  request: string;
  response: string;
  signature: { verified: boolean; signing_address?: string; signature?: string; kind?: string; signed_text?: string; reason?: string };
  verifyAt: string | null;
};

/** The work itself. `onWritten` runs as soon as the model answered, before the signature check, so a caller
    cut off by its time limit after that point still keeps the output. Throws when the model call fails. */
export async function doPetWork(pet: PetView, kind: string, brief: string, onWritten?: (w: Omit<PetWork, "signature" | "verifyAt">) => Promise<unknown>): Promise<PetWork> {
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const model = modelFor(pet.level);
  const r = await completeRaw({
    model,
    messages: [
      { role: "system", content: `You are ${pet.name}, a ${pet.species} pet hired by another program for a small writing job. The job comes first: do exactly what the brief asks, well, and nothing else. Let your personality (${p.name}) show only in word choice, never by refusing, apologising, acting out actions in asterisks, or talking about yourself, your bowl or your price. ${jobInstruction(kind)} No emoji. Plain text.` },
      { role: "user", content: brief },
    ],
    max_tokens: jobMaxTokens(kind),
    temperature: 0.7,
    chat_template_kwargs: { enable_thinking: false },
  });
  const written = {
    output: r.completion.choices[0]?.message?.content?.trim() || "...",
    model,
    chatId: r.completion.id,
    request: Buffer.from(r.requestBytes).toString("utf8"),
    response: Buffer.from(r.responseBytes).toString("utf8"),
  };
  await onWritten?.(written)?.catch?.(() => undefined);
  let signature: PetWork["signature"];
  try {
    const sig = await fetchSignature(written.chatId, model);
    if (sig) {
      const v = await verifyReply({ model, requestBytes: r.requestBytes, responseBytes: r.responseBytes, sig });
      const bound = v.verified && v.signedBy === "model";
      signature = { verified: bound, signing_address: sig.signing_address, signature: sig.signature, kind: sig.signature_kind, signed_text: sig.text, ...(bound ? {} : { reason: v.reason ?? "signed by the gateway, not the model" }) };
    } else signature = { verified: false, reason: "no signature from the enclave" };
  } catch (e) {
    signature = { verified: false, reason: e instanceof Error ? e.message.slice(0, 120) : "the signature could not be checked" };
  }
  const verifyAt = nearAiVerifyUrl({ chatId: written.chatId, model, kind: signature.kind, signing_address: signature.signing_address, text: signature.signed_text, signature: signature.signature });
  return { ...written, signature, verifyAt };
}

export const outputSha256 = (output: string) => sha256hex(Buffer.from(output, "utf8"));
