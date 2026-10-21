import "server-only";
import OpenAI from "openai";
import personalities from "@content/personalities.json";
import { PETS, brainForPets, getPetView, near, yoctoToUsd, type PetView } from "./near";
import { ago, appendMessages, loadMemory, memoryRootOf, saveMemory, syncEvents, type PetMemory } from "./store";

/* The brain: builds the pet's prompt, thinks inside NEAR AI Cloud's TEE, verifies the reply
   was signed there, and charges the pet on-chain with the restricted brain key. */

const BASE_URL = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";

/** Private TEE models only, by level. See RESEARCH.md §3. */
export function modelFor(level: number) {
  if (level >= 10) return "qwen/qwen3.5-397b-a17b";
  if (level >= 5) return "Qwen/Qwen3.6-35B-A3B-FP8";
  return "Qwen/Qwen3.8-27B";
}

/** What a thought costs the pet: 0.0008 NEAR (about $0.004). Flat per reply, like a kibble piece. */
export const THOUGHT_COST_YOCTO = 800_000_000_000_000_000_000n;

let client: OpenAI | undefined;
function ai() {
  const apiKey = process.env.NEAR_AI_API_KEY;
  if (!apiKey) throw new Error("NEAR_AI_API_KEY is not set in .env");
  if (!client) client = new OpenAI({ apiKey, baseURL: BASE_URL });
  return client;
}

export function systemPrompt(pet: PetView, memory: PetMemory, waking: boolean) {
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const vars: Record<string, string> = {
    name: pet.name,
    species: pet.species,
    owner: "your owner",
    kibble: String(pet.kibble),
    balance: `$${yoctoToUsd(pet.balance).toFixed(2)}`,
    mood: pet.mood,
    age_days: String(pet.age_days),
    level: String(pet.level),
    memory: memory.summary || "nothing yet, you are new",
    recent: "",
  };
  const diary = memory.events.slice(-8).map((e) => `- ${ago(e.at)}: ${e.text}`).join("\n");
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
  const shared = personalities.shared_rules.map(fill).join("\n");
  const moodKey = waking ? "wake" : pet.mood === "content" ? "fed" : pet.mood;
  const moodBlock = (personalities.mood_blocks as Record<string, string>)[moodKey] ?? "";
  const lately = diary ? `\nWhat happened to you lately (newest last). You may bring these up when they fit, briefly and in your own words:\n${diary}` : "";
  const tricks = memory.tricks.length ? `\nTricks your owner taught you. When asked to do one by name, perform it exactly, in character:\n${memory.tricks.map((t) => `- ${t.name}: ${t.phrase}`).join("\n")}` : "";
  return `${shared}${lately}${tricks}\n\nPersonality: ${p.name}. ${p.prompt}\nVoice: ${p.voice.join(" ")}\n${moodBlock}`;
}

export type ThoughtResult = {
  reply: string;
  chatId: string;
  model: string;
  cost: string;
  pet: PetView;
  signature?: { signing_address?: string; signature?: string; kind?: string };
  tokens: { prompt: number; completion: number };
};

/** `payer`: which pet is charged for this thought (defaults to the thinker). Visits charge the visitor. */
export async function think(petId: string, text: string, payer: string = petId): Promise<ThoughtResult> {
  const pet = await getPetView(petId);
  if (!pet) throw new Error("No such pet");
  if (pet.mood === "asleep") throw new Error(`${pet.name} is asleep. Feed ${pet.name} to wake it.`);

  const token = (await near().view(PETS, "nft_token", { token_id: petId })) as { owner_id?: string } | null;
  const memory = await syncEvents(petId, pet, token?.owner_id ?? "");
  const waking = memory.messages.length > 0 && memory.messages[memory.messages.length - 1].content.startsWith("[asleep]");
  const model = modelFor(pet.level);
  const messages = [
    { role: "system" as const, content: systemPrompt(pet, memory, waking) },
    ...memory.messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
    { role: "user" as const, content: text },
  ];

  const completion = await ai().chat.completions.create({
    model,
    messages,
    max_tokens: 160,
    temperature: 0.9,
    // NEAR AI Cloud extension: skip the thinking phase for a quick in-character reply
    ...({ chat_template_kwargs: { enable_thinking: false } } as object),
  });
  const reply = completion.choices[0]?.message?.content?.trim() || "...";
  const chatId = completion.id;

  // Commit memory off-chain and its hash on-chain, then charge the pet. Only the brain key can.
  const tokens = { prompt: completion.usage?.prompt_tokens ?? 0, completion: completion.usage?.completion_tokens ?? 0 };
  const updated = await appendMessages(petId, [
    { role: "user", content: text, at: Date.now() },
    { role: "assistant", content: reply, at: Date.now(), cost: THOUGHT_COST_YOCTO.toString(), chatId, model, tokens },
  ]);
  const memoryRoot = memoryRootOf(updated);
  const outcome = await brainForPets().call<{ status?: { SuccessValue?: string } }>(
    PETS,
    "charge_inference",
    // when another pet pays, its own memory root is left as it is (its next thought recommits it)
    payer === petId ? { pet_id: petId, cost: THOUGHT_COST_YOCTO.toString(), memory_root: memoryRoot } : { pet_id: payer, cost: THOUGHT_COST_YOCTO.toString(), memory_root: null },
    { gas: "30 Tgas" },
  );
  // The contract returns the updated PetView; it is base64 JSON in the outcome.
  const encoded = outcome?.status?.SuccessValue;
  const chargedView: PetView = encoded ? (JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView) : (await getPetView(petId)) ?? pet;
  const charged = payer === petId ? chargedView : ((await getPetView(petId)) ?? pet);

  // The TEE signs every reply; fetch the signature so the UI can show the receipt.
  let signature: ThoughtResult["signature"];
  try {
    const r = await fetch(`${BASE_URL}/signature/${chatId}?model=${encodeURIComponent(model)}&signing_algo=ecdsa`, {
      headers: { Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}` },
    });
    if (r.ok) {
      const j = (await r.json()) as Record<string, string>;
      signature = { signing_address: j.signing_address, signature: j.signature, kind: j.signature_kind };
      // keep the receipt with the reply so the page can show proof for past replies too
      const m = await loadMemory(petId);
      const last = m.messages[m.messages.length - 1];
      if (last?.chatId === chatId) {
        Object.assign(last, signature);
        await saveMemory(petId, m);
      }
    }
  } catch {
    /* the receipt is optional; the charge already happened */
  }

  return {
    reply,
    chatId,
    model,
    cost: THOUGHT_COST_YOCTO.toString(),
    pet: charged,
    signature,
    tokens,
  };
}
