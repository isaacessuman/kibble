/* NEAR AI Cloud's own Verification Center (docs.near.ai/cloud/verification/verification-center): a reply's
   receipt travels in the URL fragment, which the browser never sends to a server, and the page checks the
   signature, the model binding and the signer against fresh hardware evidence. A second opinion that isn't
   Kibble's code. */
export type ReplyReceipt = { chatId: string; model: string; kind?: string | null; signing_address?: string | null; text?: string | null; signature?: string | null };

/** The Verification Center link for a signed reply, or null when the reply has no signature to check. */
export function nearAiVerifyUrl(r: ReplyReceipt): string | null {
  if (!r.chatId || !r.model || !r.signature || !r.text || !r.signing_address) return null;
  const receipt = { completionId: r.chatId, model: r.model, signatureKind: r.kind ?? "provider_tee", signingAlgo: "ecdsa", signingAddress: r.signing_address, signedText: r.text, signature: r.signature };
  const json = JSON.stringify(receipt);
  const b64 = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json).toString("base64");
  return `https://cloud.near.ai/verify?model=${encodeURIComponent(r.model)}#receipt=${b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}
