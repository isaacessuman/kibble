import "server-only";
import { createHash } from "node:crypto";
import { getDoc, putDoc } from "./db";
import type { PetView } from "./near";

/* Message memory and the diary live off-chain; their hash is committed on-chain as memory_root.
   The diary is what makes a pet feel alive: it knows who fed it, who it beat, what it earned. */

export type StoredMessage = {
  role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string;
  /** the enclave's receipt for an assistant reply */
  model?: string; signing_address?: string; signature?: string; kind?: string; tokens?: { prompt: number; completion: number };
  /** the signed text, whether it checked out against the attested key, and why not if it did not */
  text?: string; verified?: boolean; reason?: string;
  /** sha256 of the system prompt this reply was thought with */
  promptRoot?: string;
};
export type EventKind = "born" | "fed" | "duel" | "job" | "paid" | "level" | "adopted" | "sold" | "dream";
export type PetEvent = { kind: EventKind; at: number; text: string; ref?: string };
/** The on-chain counters as last seen, so changes made outside the app can be noticed. */
export type Snapshot = { balance: string; fed_by: number; duel_wins: number; duel_losses: number; jobs_done: number; earned: string; level: number; owner: string };
export type Trick = { name: string; phrase: string; at: number };
/** The exact words the enclave was given for the last charged thought, so the prover can show them beside the hash on chain. */
export type LastPrompt = { system: string; root: string; memoryRoot: string; chatId: string; at: number; source: "chain" | "file" };
export type PetMemory = { summary: string; messages: StoredMessage[]; events: PetEvent[]; snapshot?: Snapshot; tricks: Trick[]; ownerName?: string; lastDreamAt?: number; lastPrompt?: LastPrompt };

const MAX_MESSAGES = 40;
/** When the verbatim log passes this, the oldest turns fold into the summary. */
export const FOLD_AT = 28;
export const FOLD_COUNT = 14;
const MAX_EVENTS = 40;

export async function loadMemory(petId: string): Promise<PetMemory> {
  const m = await getDoc<Partial<PetMemory>>(`pet-${petId}`);
  return { summary: m?.summary ?? "", messages: m?.messages ?? [], events: m?.events ?? [], snapshot: m?.snapshot, tricks: m?.tricks ?? [], ownerName: m?.ownerName, lastDreamAt: m?.lastDreamAt, lastPrompt: m?.lastPrompt };
}

export async function saveMemory(petId: string, memory: PetMemory) {
  await putDoc(`pet-${petId}`, "pet", memory);
}

export async function appendMessages(petId: string, msgs: StoredMessage[]): Promise<PetMemory> {
  const m = await loadMemory(petId);
  m.messages.push(...msgs);
  // the brain folds old turns into the summary (see brain.foldMemory); this is only the hard cap
  if (m.messages.length > MAX_MESSAGES) m.messages = m.messages.slice(-MAX_MESSAGES);
  await saveMemory(petId, m);
  return m;
}

const near = (yocto: string) => (Number(BigInt(yocto) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

/** Balance plus locked stake: a duel locking or unlocking money is not a feed. */
const money = (v: PetView) => (BigInt(v.balance) + BigInt(v.locked ?? "0")).toString();

export function snapshotOf(view: PetView, owner: string): Snapshot {
  return { balance: money(view), fed_by: view.fed_by, duel_wins: view.duel_wins, duel_losses: view.duel_losses, jobs_done: view.jobs_done, earned: view.earned, level: view.level, owner };
}

/** The first look at a pet: one line for its birth, one for everything that happened before the diary began. */
function firstLook(view: PetView, now: number): PetEvent[] {
  const out: PetEvent[] = [{ kind: "born", at: Number(view.born_at / 1_000_000) || now, text: `You were born as a ${view.species} on Kibble, a pet that pays for its own thoughts.` }];
  const sofar: string[] = [];
  if (view.fed_by) sofar.push(`fed ${view.fed_by} ${view.fed_by === 1 ? "time" : "times"}`);
  if (view.duel_wins || view.duel_losses) sofar.push(`${view.duel_wins} duel wins and ${view.duel_losses} losses`);
  if (view.jobs_done) sofar.push(`${view.jobs_done} ${view.jobs_done === 1 ? "job" : "jobs"} done`);
  if (BigInt(view.earned) > 0n) sofar.push(`${near(view.earned)} NEAR earned`);
  if (sofar.length) out.push({ kind: "born", at: now, text: `Before you started keeping this diary: ${sofar.join(", ")}.` });
  return out;
}

/** Write one diary entry. With a `view`, the snapshot moves to it so the chain diff will not repeat the news. */
export async function addEvent(petId: string, event: PetEvent, view?: PetView, owner?: string): Promise<PetMemory> {
  const m = await loadMemory(petId);
  if (event.ref && m.events.some((e) => e.ref === event.ref)) return m;
  if (!m.snapshot && view) m.events.push(...firstLook(view, Date.now()));
  m.events.push(event);
  if (m.events.length > MAX_EVENTS) m.events = m.events.slice(-MAX_EVENTS);
  if (view) m.snapshot = snapshotOf(view, owner ?? m.snapshot?.owner ?? "");
  await saveMemory(petId, m);
  return m;
}

/** Compare the pet's on-chain counters with the last snapshot and turn the differences into diary entries.
    This is how wallet feeds, job payouts, level-ups and sales reach the pet without the app seeing them. */
export async function syncEvents(petId: string, view: PetView, owner: string): Promise<PetMemory> {
  const m = await loadMemory(petId);
  const now = Date.now();
  const s = m.snapshot;
  const fresh: PetEvent[] = [];
  if (!s) {
    fresh.push(...firstLook(view, now));
  } else {
    const earnedUp = BigInt(view.earned) - BigInt(s.earned);
    const balUp = BigInt(money(view)) - BigInt(s.balance);
    if (view.jobs_done > s.jobs_done) {
      fresh.push({ kind: "paid", at: now, text: `Your work was accepted and you were paid ${near(earnedUp.toString())} NEAR${view.rating ? `; your rating is now ${view.rating.toFixed(1)} of 5` : ""}.` });
    } else if (view.duel_wins > s.duel_wins) {
      fresh.push({ kind: "duel", at: now, text: `You won a riddle duel and ate the pot: ${near(earnedUp.toString())} NEAR.` });
    } else if (view.duel_losses > s.duel_losses) {
      fresh.push({ kind: "duel", at: now, text: "You lost a riddle duel and your stake went to the winner." });
    } else if (balUp > 1_000_000_000_000_000_000_000n) {
      // more than 0.001 NEAR arrived with no job or duel: someone fed the pet
      fresh.push({ kind: "fed", at: now, text: `Someone fed you ${near(balUp.toString())} NEAR of kibble.` });
    }
    if (view.level > s.level) fresh.push({ kind: "level", at: now, text: `You reached level ${view.level}. You think with a ${view.level >= 10 ? "much bigger" : view.level >= 5 ? "bigger" : "small"} brain now.` });
    if (owner && s.owner && owner !== s.owner) fresh.push({ kind: "adopted", at: now, text: `You were adopted by ${owner}. Your old owner was ${s.owner}. Your memories came with you.` });
  }
  if (fresh.length || !s) {
    m.events.push(...fresh);
    if (m.events.length > MAX_EVENTS) m.events = m.events.slice(-MAX_EVENTS);
    m.snapshot = snapshotOf(view, owner);
    await saveMemory(petId, m);
  } else if (s.balance !== money(view)) {
    m.snapshot = snapshotOf(view, owner);
    await saveMemory(petId, m);
  }
  return m;
}

/** Teach a trick: a name and the phrase the pet performs. Up to eight; a repeated name replaces. */
export async function teachTrick(petId: string, name: string, phrase: string): Promise<Trick[]> {
  const m = await loadMemory(petId);
  m.tricks = [...m.tricks.filter((t) => t.name.toLowerCase() !== name.toLowerCase()), { name, phrase, at: Date.now() }].slice(-8);
  m.events.push({ kind: "level", at: Date.now(), text: `Your owner taught you a trick called "${name}".` });
  await saveMemory(petId, m);
  return m.tricks;
}

/** Stable JSON: keys sorted at every level, so the same diary always hashes the same way
    whatever store it came back from. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** The hash the contract holds as memory_root: the conversation, its summary and the tricks,
    without receipts, snapshots or the diary of chain events (those arrive between thoughts and
    would make the hash drift), so anyone can recompute it from the public record. */
export function memoryRootOf(m: PetMemory): string {
  return createHash("sha256").update(canonical(memoryPublic(m))).digest("hex");
}
/** What the hash covers, for anyone who wants to check it themselves. */
export function memoryPublic(m: PetMemory) {
  return { summary: m.summary, messages: m.messages.map((x) => ({ role: x.role, content: x.content, at: x.at, chatId: x.chatId ?? null })), tricks: m.tricks.map((t) => ({ name: t.name, phrase: t.phrase, at: t.at })) };
}

/** "2 hours ago", for the prompt and the diary. */
export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}
