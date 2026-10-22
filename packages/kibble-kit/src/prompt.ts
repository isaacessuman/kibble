import type { PetMemory } from "./memory.js";

/* The system prompt a pet thinks with, assembled from blocks the contract holds (keys: "shared",
   "mood:<mood>", and one per personality id) and the pet's live state and memory. The hash of
   the result is committed on chain with every charged thought as `prompt_root`. */

export type PromptPet = { name: string; species: string; personality_id: string; kibble: number; balanceText: string; mood: "content" | "hungry" | "sad" | "asleep"; age_days: number; level: number };

export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function assemblePrompt(blocks: Record<string, string>, pet: PromptPet, memory: PetMemory, opts: { waking?: boolean; fallback?: Record<string, string> } = {}): string {
  const block = (k: string) => blocks[k] ?? opts.fallback?.[k] ?? "";
  const vars: Record<string, string> = {
    name: pet.name,
    species: pet.species,
    owner: memory.ownerName ? `${memory.ownerName}, your owner` : "your owner",
    kibble: String(pet.kibble),
    balance: pet.balanceText,
    mood: pet.mood,
    age_days: String(pet.age_days),
    level: String(pet.level),
    memory: memory.summary || "nothing yet, you are new",
    recent: "",
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
  const diary = memory.events.slice(-8).map((e) => `- ${ago(e.at)}: ${e.text}`).join("\n");
  const shared = fill(block("shared"));
  const moodKey = opts.waking ? "wake" : pet.mood === "content" ? "fed" : pet.mood;
  const moodBlock = block(`mood:${moodKey}`);
  const lately = diary ? `\nWhat happened to you lately (newest last). You may bring these up when they fit, briefly and in your own words:\n${diary}` : "";
  const tricks = memory.tricks.length ? `\nTricks your owner taught you. When asked to do one by name, perform it exactly, in character:\n${memory.tricks.map((t) => `- ${t.name}: ${t.phrase}`).join("\n")}` : "";
  const personality = block(pet.personality_id) || block("sleepy");
  return `${shared}${lately}${tricks}\n\n${personality}\n${moodBlock}`;
}
