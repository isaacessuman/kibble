import { createHash } from "node:crypto";

/* A pet's memory: the conversation, its summary, the diary of events and the tricks it was taught.
   The contract holds `memory_root`, the sha256 of the public part, so anyone can check the diary
   served to them is the one committed on chain. */

export type StoredMessage = {
  role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string;
  model?: string; signing_address?: string; signature?: string; kind?: string; tokens?: { prompt: number; completion: number };
  text?: string; verified?: boolean; reason?: string; promptRoot?: string;
  /** sha256 of the enclave's signed text: the receipt committed on chain with the charge */
  receipt?: string;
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

/** Version 1 (roots committed before 28 Oct): what the hash covers is summary, conversation and tricks.
    Not receipts, not the diary of chain events (those arrive between thoughts and would make the hash
    drift). Kept so old roots still verify; new roots are version 2 (`snapshotOf`). */
export function memoryPublic(m: PetMemory) {
  return { summary: m.summary, messages: m.messages.map((x) => ({ role: x.role, content: x.content, at: x.at, chatId: x.chatId ?? null })), tricks: m.tricks.map((t) => ({ name: t.name, phrase: t.phrase, at: t.at })) };
}

export function memoryRootOf(m: PetMemory): string {
  return createHash("sha256").update(canonical(memoryPublic(m))).digest("hex");
}

export const sha256hex = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/* Version 2 (28 Oct): the root is sha256 of a snapshot published on NEARFS as one raw block, so the
   bytes behind a root can be fetched by anyone at ipfs.web4.near.page/ipfs/<cid>, where the CID is
   built from the root itself (`cidOfRoot`; the contract checks the same). The snapshot covers the
   diary events too (they are frozen in the snapshot, so they no longer drift) and links to the root
   before it, a hash chain back through every committed thought.
   Chat stays private (Isaac, 29 Oct): the snapshot publishes the summary, the diary events and the
   tricks, but the conversation only as `messages_root`, the sha256 of its canonical JSON. The root
   still binds every word; whoever holds the messages (the owner, the app) can show they match
   (`checkMessages`), and no conversation text is ever published. */

export const SNAPSHOT_VERSION = 2 as const;
export type SnapshotMessage = { role: "user" | "assistant"; content: string; at: number; chatId: string | null; receipt: string | null; verified: boolean | null };
export type MemorySnapshot = {
  version: typeof SNAPSHOT_VERSION;
  pet_id: string;
  /** the memory root on chain before this one (null for a pet's first) */
  prev_root: string | null;
  /** what the snapshot publishes of the pet's summary: nothing since 1 Nov (the summary is drawn from the owner's
      private chats); `summary_root` binds it instead. Older snapshots carry the text. */
  summary: string;
  /** sha256 of the summary's text (since 1 Nov): the owner, who holds it, can show it matches */
  summary_root?: string;
  /** sha256 of the canonical JSON of the conversation (`snapshotMessages`): the text itself is not published */
  messages_root: string;
  message_count: number;
  events: Array<{ kind: string; at: number; text: string; ref: string | null }>;
  tricks: Array<{ name: string; phrase: string; at: number }>;
};

/** The conversation as the snapshot commits to it (by hash only). */
export function snapshotMessages(m: Pick<PetMemory, "messages">): SnapshotMessage[] {
  return m.messages.map((x) => ({ role: x.role, content: x.content, at: x.at, chatId: x.chatId ?? null, receipt: x.receipt ?? null, verified: x.role === "assistant" ? x.verified === true : null }));
}
export const messagesRootOf = (m: Pick<PetMemory, "messages">): string => sha256hex(canonical(snapshotMessages(m)));

export function snapshotOf(petId: string, m: PetMemory, prevRoot: string | null): MemorySnapshot {
  return {
    version: SNAPSHOT_VERSION,
    pet_id: petId,
    prev_root: prevRoot,
    summary: "",
    summary_root: sha256hex(m.summary ?? ""),
    messages_root: messagesRootOf(m),
    message_count: m.messages.length,
    events: m.events.map((e) => ({ kind: e.kind, at: e.at, text: e.text, ref: e.ref ?? null })),
    tricks: m.tricks.map((t) => ({ name: t.name, phrase: t.phrase, at: t.at })),
  };
}

/** Whether a conversation someone holds is the one a published snapshot committed to. */
export const checkMessages = (s: MemorySnapshot, m: Pick<PetMemory, "messages">): boolean => s.messages_root === messagesRootOf(m) && s.message_count === m.messages.length;

/** The exact bytes published and hashed: canonical JSON, UTF-8. */
export const snapshotBytes = (s: MemorySnapshot): Uint8Array => new TextEncoder().encode(canonical(s));
export const snapshotRoot = (s: MemorySnapshot): string => sha256hex(snapshotBytes(s));

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
/** The CIDv1 of a raw block whose sha256 is `root` (64 hex): "b" + base32 of 0x01 0x55 0x12 0x20 ‖ digest.
    What NEARFS serves the block under, and what pets.kibble.near accepts as `memory_cid`. */
export function cidOfRoot(root: string): string {
  if (!/^[0-9a-f]{64}$/.test(root)) throw new Error("root must be 64 lowercase hex characters");
  const bytes = [0x01, 0x55, 0x12, 0x20, ...Buffer.from(root, "hex")];
  let out = "b", acc = 0, bits = 0;
  for (const b of bytes) {
    acc = ((acc << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += B32[(acc >> bits) & 31]; }
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31];
  return out;
}

/** Check published snapshot bytes against a root from chain: the bytes hash to it, and parse as a
    version-2 snapshot. Returns the snapshot, or why not. */
export function checkSnapshot(bytes: Uint8Array, root: string): { ok: true; snapshot: MemorySnapshot } | { ok: false; reason: string } {
  if (sha256hex(bytes) !== root) return { ok: false, reason: "the snapshot's sha256 is not the memory root on chain" };
  try {
    const s = JSON.parse(new TextDecoder().decode(bytes)) as MemorySnapshot;
    if (s.version !== SNAPSHOT_VERSION) return { ok: false, reason: `unknown snapshot version ${String(s.version)}` };
    if ("messages" in s) return { ok: false, reason: "the snapshot publishes chat text, which it must not" };
    return { ok: true, snapshot: s };
  } catch {
    return { ok: false, reason: "the snapshot is not JSON" };
  }
}
