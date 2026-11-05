import { memoryRootOf, sha256hex, type PetMemory } from "./memory.js";
import { assemblePrompt, type PromptPet } from "./prompt.js";
import { fetchSignature, verifyReply, type CloudConfig, type Verdict } from "./verify.js";

/* One thought, end to end: assemble the prompt from on-chain blocks, think in the enclave with
   the exact bytes kept, verify the enclave's signature against its attestation, and hand the
   caller the hashes to commit on chain with the charge. The kit does not talk to NEAR itself:
   the caller brings the contract reads and the charge, so it fits any contract. */

export type ThinkInput = {
  cloud: CloudConfig;
  model: string;
  pet: PromptPet;
  memory: PetMemory;
  text: string;
  /** prompt blocks from the contract; `fallback` for when the contract has none yet */
  blocks: Record<string, string>;
  fallback?: Record<string, string>;
  waking?: boolean;
  maxTokens?: number;
  temperature?: number;
  /** called with the new memory root and the prompt root; the caller charges the pet on chain here */
  commit: (roots: { memoryRoot: string; promptRoot: string; reply: string; chatId: string }) => Promise<void>;
};

export type ThinkOutput = {
  reply: string;
  chatId: string;
  system: string;
  promptRoot: string;
  memoryRoot: string;
  tokens: { prompt: number; completion: number };
  /** the memory whose hash was committed: store exactly this, or the root will never reproduce */
  memory: PetMemory;
  /** the signed text's parts, as `charge_inference` takes them (model, response_sha256, signature) with its receipt */
  charge: { model: string; response_sha256: string; signature: string; receipt: string } | null;
  signature: { signing_address?: string; signature?: string; kind?: string; text?: string } & Verdict;
};

export async function think(input: ThinkInput): Promise<ThinkOutput> {
  const system = assemblePrompt(input.blocks, input.pet, input.memory, { waking: input.waking, fallback: input.fallback });
  const body = {
    model: input.model,
    messages: [
      { role: "system", content: system },
      ...input.memory.messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: input.text },
    ],
    max_tokens: input.maxTokens ?? 160,
    temperature: input.temperature ?? 0.9,
    chat_template_kwargs: { enable_thinking: false },
  };
  const requestBytes = Buffer.from(JSON.stringify(body), "utf8");
  // the hash of the exact request the enclave signs: the pets contract rebuilds "<model>:<prompt_root>:<response>"
  // from it (5 Nov: the kit hashed the system prompt alone, which no signature covers)
  const promptRoot = sha256hex(requestBytes.toString("utf8"));
  const r = await fetch(`${input.cloud.baseUrl ?? "https://cloud-api.near.ai/v1"}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.cloud.apiKey}`, "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity", "x-no-aliasing": "true" },
    body: requestBytes,
    signal: AbortSignal.timeout(60_000),
  });
  const responseBytes = new Uint8Array(await r.arrayBuffer());
  const raw = Buffer.from(responseBytes).toString("utf8");
  if (!r.ok) throw new Error(`The enclave did not answer (${r.status})`);
  const completion = JSON.parse(raw) as { id: string; choices: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const reply = completion.choices[0]?.message?.content?.trim() || "...";
  const chatId = completion.id;
  const tokens = { prompt: completion.usage?.prompt_tokens ?? 0, completion: completion.usage?.completion_tokens ?? 0 };
  // the memory the caller will hold after this thought, and its root
  const next: PetMemory = { ...input.memory, messages: [...input.memory.messages, { role: "user", content: input.text, at: Date.now() }, { role: "assistant", content: reply, at: Date.now(), chatId, model: input.model, tokens, promptRoot }] };
  const memoryRoot = memoryRootOf(next);
  await input.commit({ memoryRoot, promptRoot, reply, chatId });
  const sig = await fetchSignature(input.cloud, chatId, input.model);
  const verdict: Verdict = sig ? await verifyReply(input.cloud, { model: input.model, requestBytes, responseBytes, sig }) : { verified: false, reason: "no signature yet" };
  // the signed text is "<model>:<sha256 request>:<sha256 response>"; the contract wants its parts and its sha256
  const parts = sig?.text?.split(":") ?? [];
  const charge = sig?.text && sig.signature && parts.length >= 3
    ? { model: parts.slice(0, -2).join(":"), response_sha256: parts[parts.length - 1], signature: sig.signature, receipt: sha256hex(sig.text) }
    : null;
  return { reply, chatId, system, promptRoot, memoryRoot, tokens, memory: next, charge, signature: { signing_address: sig?.signing_address, signature: sig?.signature, kind: sig?.signature_kind, text: sig?.text, ...verdict } };
}
