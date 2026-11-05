import { createHash } from "node:crypto";
import type { PetMemory } from "./store";

/* Chats are private (Isaac, 30 Oct, from the NEAR AI Red audit): what a person says to a pet, and its reply,
   are shown only to the pet's owner. What the town does is public: the game's own lines ("[You bump into
   Crumb the cat at the fountain.]", a visit, a coin in the fountain) and the pet's reply to them. Proofs
   stay public by hash: anyone can check a reply was signed and committed without reading it. */

type Turn = PetMemory["messages"][number];
const PUBLIC_EVENT = /^\[(You bump into|You visited|You drop|[^\]]*says, bumping)/;

/** Whether a turn is the town talking (public), as opposed to a person (private). The words alone aren't
    enough: an owner who types "[You visited the bank] …" would publish a reply made with the private
    context (5 Nov scan). A turn that says who spoke must come from the town or another pet; turns from
    before `from` was kept are judged by their words, as they were. */
export const isGameLine = (m: Turn) => m.role === "user" && PUBLIC_EVENT.test(m.content) && (m.from === undefined || m.from === "town" || m.from === "pet");

/** The turns anyone may read: game lines and the pet's reply to each, nothing a person said. */
export function publicTurns(messages: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (isGameLine(m)) {
      out.push(m);
      const next = messages[i + 1];
      if (next?.role === "assistant") { out.push(next); i++; }
    } else if (m.role === "assistant" && m.content.startsWith("[asleep]")) {
      out.push(m); // a dream line, the pet alone
    }
  }
  return out;
}

export const sha256hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
/** A private text as proof material: its hash and length, never its words. */
export const sealed = (s: string | null | undefined) => (typeof s === "string" ? { sha256: sha256hex(s), length: s.length } : null);
