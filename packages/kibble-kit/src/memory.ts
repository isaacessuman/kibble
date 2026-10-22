import { createHash } from "node:crypto";

/* A pet's memory: the conversation, its summary, the diary of events and the tricks it was taught.
   The contract holds `memory_root`, the sha256 of the public part, so anyone can check the diary
   served to them is the one committed on chain. */

export type StoredMessage = {
  role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string;
  model?: string; signing_address?: string; signature?: string; kind?: string; tokens?: { prompt: number; completion: number };
  text?: string; verified?: boolean; reason?: string; promptRoot?: string;
};
export type PetEvent = { kind: string; at: number; text: string; ref?: string };
export type Trick = { name: string; phrase: string; at: number };
export type PetMemory = { summary: string; messages: StoredMessage[]; events: PetEvent[]; tricks: Trick[]; ownerName?: string };

/** Stable JSON: keys sorted at every level, undefined dropped. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** What the hash covers: summary, conversation and tricks. Not receipts, not the diary of chain
    events (those arrive between thoughts and would make the hash drift). */
export function memoryPublic(m: PetMemory) {
  return { summary: m.summary, messages: m.messages.map((x) => ({ role: x.role, content: x.content, at: x.at, chatId: x.chatId ?? null })), tricks: m.tricks.map((t) => ({ name: t.name, phrase: t.phrase, at: t.at })) };
}

export function memoryRootOf(m: PetMemory): string {
  return createHash("sha256").update(canonical(memoryPublic(m))).digest("hex");
}

export const sha256hex = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
