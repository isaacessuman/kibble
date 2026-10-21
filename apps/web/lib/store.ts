import "server-only";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/* Message memory lives off-chain; its hash is committed on-chain as memory_root.
   This is a file store for development. Swap for Supabase before deploy: same interface. */

export type StoredMessage = { role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string };
export type PetMemory = { summary: string; messages: StoredMessage[] };

const DIR = process.env.KIBBLE_DATA_DIR ?? join(process.cwd(), ".kibble-data");

function file(petId: string) {
  mkdirSync(DIR, { recursive: true });
  return join(DIR, `pet-${petId}.json`);
}

export function loadMemory(petId: string): PetMemory {
  const f = file(petId);
  if (!existsSync(f)) return { summary: "", messages: [] };
  return JSON.parse(readFileSync(f, "utf8")) as PetMemory;
}

export function saveMemory(petId: string, memory: PetMemory) {
  writeFileSync(file(petId), JSON.stringify(memory, null, 2));
}

export function appendMessages(petId: string, msgs: StoredMessage[]): PetMemory {
  const m = loadMemory(petId);
  m.messages.push(...msgs);
  // keep the last 40 verbatim; older turns fold into the summary on level-up (later)
  if (m.messages.length > 40) m.messages = m.messages.slice(-40);
  saveMemory(petId, m);
  return m;
}
