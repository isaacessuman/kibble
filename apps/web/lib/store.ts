import "server-only";
import { getDoc, putDoc } from "./db";

/* Message memory lives off-chain in the diary; its hash is committed on-chain as memory_root. */

export type StoredMessage = { role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string };
export type PetMemory = { summary: string; messages: StoredMessage[] };

export async function loadMemory(petId: string): Promise<PetMemory> {
  return (await getDoc<PetMemory>(`pet-${petId}`)) ?? { summary: "", messages: [] };
}

export async function saveMemory(petId: string, memory: PetMemory) {
  await putDoc(`pet-${petId}`, "pet", memory);
}

export async function appendMessages(petId: string, msgs: StoredMessage[]): Promise<PetMemory> {
  const m = await loadMemory(petId);
  m.messages.push(...msgs);
  // keep the last 40 verbatim; older turns fold into the summary on level-up (later)
  if (m.messages.length > 40) m.messages = m.messages.slice(-40);
  await saveMemory(petId, m);
  return m;
}
