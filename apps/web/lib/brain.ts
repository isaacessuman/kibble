import "server-only";
import OpenAI from "openai";
import personalities from "@content/personalities.json";
import { PETS, brainForPets, forget, getPetView, near, yoctoToUsd, type PetView } from "./near";
import { FOLD_AT, FOLD_COUNT, addEvent, ago, appendMessages, loadMemory, memoryRootOf, saveMemory, syncEvents, type PetMemory } from "./store";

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
  if (!client) client = new OpenAI({ apiKey, baseURL: BASE_URL, timeout: 60_000, maxRetries: 1 });
  return client;
}

export function systemPrompt(pet: PetView, memory: PetMemory, waking: boolean) {
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const vars: Record<string, string> = {
    name: pet.name,
    species: pet.species,
    owner: memory.ownerName ? `${memory.ownerName}, your owner` : "your owner",
    kibble: String(pet.kibble),
    balance: `$${yoctoToUsd(pet.balance).toFixed(2)}`,
    mood: pet.mood,
    age_days: String(pet.age_days),
    level: String(pet.level),
    memory: memory.summary || "nothing yet, you are new",
    recent: "",
  };
  const diary = memory.events.slice(-8).map((e) => `- ${ago(e.at)}: ${e.text}`).join("\n");
  vars.memory = memory.summary || "nothing yet, you are new";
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

  // hunger shows in how much a pet can say: a hungry pet is brief, a neglected one subdued
  const maxTokens = pet.mood === "hungry" ? 90 : pet.mood === "sad" ? 110 : 160;
  const completion = await ai().chat.completions.create({
    model,
    messages,
    max_tokens: maxTokens,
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
  forget(`pet:${petId}`);
  forget(`pet:${payer}`);
  // The contract returns the updated PetView; it is base64 JSON in the outcome.
  const encoded = outcome?.status?.SuccessValue;
  const chargedView: PetView = encoded ? (JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView) : (await getPetView(petId)) ?? pet;
  const charged = payer === petId ? chargedView : ((await getPetView(petId)) ?? pet);

  // The TEE signs every reply; fetch the signature so the UI can show the receipt.
  let signature: ThoughtResult["signature"];
  try {
    const r = await fetch(`${BASE_URL}/signature/${chatId}?model=${encodeURIComponent(model)}&signing_algo=ecdsa`, {
      headers: { Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}` },
      signal: AbortSignal.timeout(8_000),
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

  // fold old turns into the summary once the log is long; not charged to the pet
  if (updated.messages.length >= FOLD_AT) foldMemory(petId).catch(() => undefined);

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

const LIGHT_MODEL = "z-ai/glm-5.3-flash";

/** Fold the oldest turns into the running summary and pick up the owner's name if it was said. */
export async function foldMemory(petId: string, count = FOLD_COUNT): Promise<PetMemory> {
  const m = await loadMemory(petId);
  if (m.messages.length < count + 4) return m;
  const old = m.messages.slice(0, count);
  const transcript = old.map((x) => `${x.role === "user" ? "Owner" : "Pet"}: ${x.content}`).join("\n");
  const r = await ai().chat.completions.create({
    model: LIGHT_MODEL,
    messages: [
      { role: "system", content: "You keep a small pet's long-term memory. Given the existing summary and a transcript of older conversation, write a new summary in the pet's own first-person voice: what it knows about its owner (name if ever given, likes, habits), promises made, running jokes, and feelings. Under 120 words, plain sentences, no lists. Reply with JSON: {\"summary\": string, \"owner_name\": string|null}." },
      { role: "user", content: JSON.stringify({ existing_summary: m.summary, transcript }) },
    ],
    max_tokens: 260,
    temperature: 0.3,
    ...({ chat_template_kwargs: { enable_thinking: false }, response_format: { type: "json_object" } } as object),
  });
  const text = r.choices[0]?.message?.content ?? "{}";
  let parsed: { summary?: string; owner_name?: string | null } = {};
  try {
    parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return m;
  }
  const fresh = await loadMemory(petId); // messages may have grown meanwhile
  fresh.summary = (parsed.summary ?? fresh.summary).slice(0, 900);
  if (parsed.owner_name && /^[A-Za-z][A-Za-z .'-]{0,30}$/.test(parsed.owner_name)) fresh.ownerName = parsed.owner_name.trim();
  // drop exactly the turns we folded (matched by time), keep everything newer
  const folded = new Set(old.map((x) => x.at));
  fresh.messages = fresh.messages.filter((x) => !folded.has(x.at));
  await saveMemory(petId, fresh);
  return fresh;
}

/** An asleep pet dreams one line a day into its diary. Not charged: it is asleep. */
export async function maybeDream(pet: PetView): Promise<boolean> {
  if (pet.mood !== "asleep") return false;
  const m = await loadMemory(pet.id);
  if (m.lastDreamAt && Date.now() - m.lastDreamAt < 20 * 60 * 60 * 1000) return false;
  const p = personalities.personalities.find((x) => x.id === pet.personality_id) ?? personalities.personalities[0];
  const r = await ai().chat.completions.create({
    model: modelFor(pet.level),
    messages: [
      { role: "system", content: `You are ${pet.name}, a ${pet.species} pet, asleep because your bowl is empty. Personality: ${p.name}. ${p.prompt} You answer only with the dream itself: one sentence, first person, present tense, a little strange and a little sad, touching something you remember. No preamble, no quotes, no emoji.` },
      { role: "user", content: `Things you remember: ${m.summary || "very little yet"}. Lately: ${m.events.filter((e) => e.kind !== "dream").slice(-3).map((e) => e.text).join(" ")}\n\nTell me your dream.` },
    ],
    max_tokens: 70,
    temperature: 1,
    ...({ chat_template_kwargs: { enable_thinking: false } } as object),
  });
  const line = r.choices[0]?.message?.content?.trim().split("\n")[0];
  if (!line || /task|preamble|first person/i.test(line)) return false;
  const fresh = await loadMemory(pet.id);
  fresh.lastDreamAt = Date.now();
  await saveMemory(pet.id, fresh);
  await addEvent(pet.id, { kind: "dream", at: Date.now(), text: `You dreamed: ${line.replace(/^"|"$/g, "")}` });
  return true;
}
