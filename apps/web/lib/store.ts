import "server-only";
import { scrubPatterns } from "./privacy-filter";
import { memoryPublic as kitMemoryPublic, memoryRootOf as kitMemoryRoot } from "kibble-kit";
import { randomUUID } from "node:crypto";
import { bumpDoc, deleteDoc, getDoc, insertDoc, listPrefix, putDoc, releaseLease, takeLease } from "./db";
import { getPetView, type PetView } from "./near";

/* Message memory and the diary live off-chain; their hash is committed on-chain as memory_root.
   The diary is what makes a pet feel alive: it knows who fed it, who it beat, what it earned. */

export type StoredMessage = {
  role: "user" | "assistant"; content: string; at: number; cost?: string; chatId?: string;
  /** a sealed chat turn: the words were encrypted to the enclave, so Kibble only keeps this placeholder */
  sealed?: boolean;
  /** the enclave's receipt for an assistant reply */
  model?: string; signing_address?: string; signature?: string; kind?: string; tokens?: { prompt: number; completion: number };
  /** the signed text, whether it checked out against the attested key, and why not if it did not */
  text?: string; verified?: boolean; reason?: string;
  /** sha256 of the exact request body this reply was thought with (before 28 Oct: of the system prompt) */
  promptRoot?: string;
  /** sha256 of the enclave's signed text, committed on chain with the charge; absent on an unproven (free) reply */
  receipt?: string;
  /** who said a user turn: the owner, a paying visitor, another pet, or the town setting a scene.
      Kept as data, so the memory fold never has to guess it from the words (outside the memory hash). */
  from?: Speaker;
};
export type Speaker = "owner" | "visitor" | "pet" | "town";
export type EventKind = "born" | "fed" | "duel" | "job" | "paid" | "level" | "adopted" | "sold" | "dream" | "errand" | "order";
export type PetEvent = { kind: EventKind; at: number; text: string; ref?: string };
/** The on-chain counters as last seen, so changes made outside the app can be noticed. */
export type Snapshot = { balance: string; fed_by: number; duel_wins: number; duel_losses: number; jobs_done: number; earned: string; level: number; owner: string;
  /** the savings jar as last seen (yocto): what is in it or on its way out, and the yield it has paid. Money
      coming back from the jar is not a feed (5 Nov scan). Absent until first read. */
  jar?: { held: string; earned: string } };
export type Trick = { name: string; phrase: string; at: number };
/** The exact words the enclave was given for the last charged thought, so the prover can show them beside the hash on chain. */
/** `request`: the exact request body (from 28 Oct), whose sha256 is `root`; before, `root` was sha256 of `system`.
    `memoryCid`/`prevRoot`: the v2 diary snapshot committed with it on NEARFS, and the root before it. */
export type LastPrompt = { system: string; request?: string; root: string; memoryRoot: string; memoryCid?: string; prevRoot?: string | null; chatId: string; at: number; source: "chain" | "file" };
export type PetMemory = { summary: string; messages: StoredMessage[]; events: PetEvent[]; snapshot?: Snapshot; tricks: Trick[]; ownerName?: string; lastDreamAt?: number; lastPrompt?: LastPrompt;
  /** when the current owner got the pet (ms): what was said before is the old owner's, and stays theirs */
  ownerSince?: number };

const MAX_MESSAGES = 40;
/** When the verbatim log passes this, the oldest turns fold into the summary. */
export const FOLD_AT = 28;
export const FOLD_COUNT = 14;
const MAX_EVENTS = 40;

export async function loadMemory(petId: string): Promise<PetMemory> {
  const m = await getDoc<Partial<PetMemory>>(`pet-${petId}`);
  return { summary: m?.summary ?? "", messages: m?.messages ?? [], events: m?.events ?? [], snapshot: m?.snapshot, tricks: m?.tricks ?? [], ownerName: m?.ownerName, lastDreamAt: m?.lastDreamAt, lastPrompt: m?.lastPrompt, ownerSince: m?.ownerSince };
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
  await countChats(petId, msgs, 1);
  return m;
}

/** The owner's own words (not a visitor, a pet or the town, whose turns open with a bracket): what the
    rivalry counts as a chat. */
export const isOwnChat = (x: StoredMessage) => x.role === "user" && !/^\[/.test(x.content);
/** Chats per pet and UTC day, counted as turns are saved (5 Nov scan): the message log folds at 28 and is
    capped at 40, so a chatty pet's week can't be counted from it (lib/rivalry.ts). */
export const chatCountKey = (petId: string, day: string) => `misc-chats-${petId}-${day}`;
async function countChats(petId: string, msgs: StoredMessage[], by: 1 | -1) {
  const days = new Map<string, number>();
  for (const x of msgs) if (isOwnChat(x)) { const d = new Date(x.at).toISOString().slice(0, 10); days.set(d, (days.get(d) ?? 0) + by); }
  for (const [d, n] of days) {
    try { await bumpDoc(chatCountKey(petId, d), "misc", "n", n, { min: 0 }); } catch { /* a missed count only costs a rivalry point */ }
  }
}

const turnKey = (x: StoredMessage) => `${x.at}:${x.role}:${x.chatId ?? ""}:${x.content}`;

/** Take back the turns one thought appended (a charge that didn't land), on the latest memory: anything
    written since (a diary line, a fold) stays. `dropped`: older turns the append pushed past the cap, put
    back so the memory is again what the chain's hash covers (5 Nov scan: restoring a copy read before the
    thought erased lines written meanwhile). Call it holding the memory lease. */
export async function undoTurns(petId: string, turns: StoredMessage[], dropped: StoredMessage[] = []): Promise<PetMemory> {
  const m = await loadMemory(petId);
  const ours = new Set(turns.map(turnKey));
  const kept = m.messages.filter((x) => !ours.has(turnKey(x)));
  const have = new Set(kept.map(turnKey));
  m.messages = [...dropped.filter((x) => !have.has(turnKey(x))), ...kept];
  await saveMemory(petId, m);
  await countChats(petId, turns, -1);
  return m;
}

const near = (yocto: string) => (Number(BigInt(yocto) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

/** Balance plus locked stake: a duel locking or unlocking money is not a feed. */
const money = (v: PetView) => (BigInt(v.balance) + BigInt(v.locked ?? "0")).toString();

export function snapshotOf(view: PetView, owner: string, jar?: Snapshot["jar"]): Snapshot {
  return { balance: money(view), fed_by: view.fed_by, duel_wins: view.duel_wins, duel_losses: view.duel_losses, jobs_done: view.jobs_done, earned: view.earned, level: view.level, owner, ...(jar ? { jar } : {}) };
}

/** The jar as the snapshot keeps it, or undefined when it can't be read. */
async function jarMark(petId: string): Promise<Snapshot["jar"]> {
  try {
    const { jarOf } = await import("./savings");
    const j = await jarOf(petId);
    return j ? { held: (BigInt(j.principal) + BigInt(j.withdrawing)).toString(), earned: j.earned } : undefined;
  } catch {
    return undefined;
  }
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

/** Save only the diary events and snapshot, onto the latest stored memory: a chat turn saved meanwhile
    (whose hash is already on chain) is never overwritten by a diary update read before it. */
async function saveEventsOnly(petId: string, m: PetMemory): Promise<PetMemory> {
  const latest = await loadMemory(petId);
  latest.events = m.events;
  latest.snapshot = m.snapshot;
  // a change of owner seen here starts the new owner's fresh page
  if (m.ownerSince && m.ownerSince !== latest.ownerSince) { latest.ownerSince = m.ownerSince; latest.summary = m.summary; latest.ownerName = m.ownerName; }
  await saveMemory(petId, latest);
  return latest;
}

/** The pet's memory lease: the one a thought holds (lib/brain.ts think). Every read-modify-write of the
    memory takes it, so a diary line, a fold or a trick can't be lost to a thought saved at the same time. */
export const memoryLease = (petId: string) => `misc-think-lease-${petId}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run `fn` holding the pet's memory lease, waiting up to `waitMs` for it; `busy` runs instead when it
    can't be had in time (a thought can hold it for a minute or two). */
export async function withMemoryLease<T>(petId: string, waitMs: number, fn: () => Promise<T>, busy: () => Promise<T>): Promise<T> {
  const key = memoryLease(petId);
  const deadline = Date.now() + waitMs;
  let held: string | false = false;
  for (;;) {
    held = await takeLease(key, 60_000).catch(() => false as const);
    if (held || Date.now() > deadline) break;
    await sleep(700);
  }
  if (!held) return busy();
  try {
    await drainDiaryQueue(petId);
    return await fn();
  } finally {
    await releaseLease(key, held);
  }
}

/** Diary lines that couldn't get the memory lease wait here, one doc each, for the next holder to merge. */
const queuePrefix = (petId: string) => `misc-diaryq-${petId}-`;
type QueuedEvent = { event: PetEvent; view?: PetView; owner?: string; at: number };

/** Whether a view seen earlier may still move the snapshot: not behind it on any counter. */
const notBehind = (v: PetView, s: Snapshot) => v.fed_by >= s.fed_by && v.jobs_done >= s.jobs_done && v.duel_wins >= s.duel_wins && v.duel_losses >= s.duel_losses && v.level >= s.level;

/** Put one line into the diary, in time order; a repeated ref is skipped. False when it was a repeat. */
function placeEvent(m: PetMemory, event: PetEvent, view: PetView | undefined, owner: string | undefined, now: number): boolean {
  if (event.ref && m.events.some((e) => e.ref === event.ref)) return false;
  if (!m.snapshot && view) m.events.push(...firstLook(view, now));
  const i = m.events.findIndex((e) => e.at > event.at);
  if (i < 0) m.events.push(event);
  else m.events.splice(i, 0, event);
  if (m.events.length > MAX_EVENTS) m.events = m.events.slice(-MAX_EVENTS);
  // an empty owner (the birth line) never blanks a known one: a blank owner hides the next sale
  if (view && (!m.snapshot || notBehind(view, m.snapshot))) m.snapshot = snapshotOf(view, owner || m.snapshot?.owner || "", m.snapshot?.jar);
  return true;
}

/** Merge the queued diary lines (addEvent while a thought held the lease). Call it holding the lease;
    a failure leaves them queued for the next holder. */
export async function drainDiaryQueue(petId: string): Promise<void> {
  try {
    const queued = await listPrefix<QueuedEvent>(queuePrefix(petId), 40);
    if (!queued.length) return;
    const m = await loadMemory(petId);
    // each queued line carries its queue key as its ref when it has none, so a queue doc whose delete failed is
    // never merged twice by the next holder (5 Nov scan)
    for (const { key, data: q } of [...queued].sort((a, b) => a.data.at - b.data.at)) placeEvent(m, { ...q.event, ref: q.event.ref ?? `q:${key}` }, q.view, q.owner, q.at);
    await saveMemory(petId, m);
    for (const { key } of queued) await deleteDoc(key).catch(() => undefined);
  } catch (e) {
    console.error("diary queue", petId, e instanceof Error ? e.message.slice(0, 120) : e);
  }
}

/** Write one diary entry. With a `view`, the snapshot moves to it so the chain diff will not repeat the news.
    Under the memory lease. If a long thought keeps it past the wait, the line is queued in its own doc for
    the next lease holder to merge (5 Nov scan: writing the whole memory without the lease could erase a
    chat turn saved at the same moment, or be erased by the thought). */
export async function addEvent(petId: string, event: PetEvent, view?: PetView, owner?: string): Promise<PetMemory> {
  const write = async () => {
    const m = await loadMemory(petId);
    if (!placeEvent(m, event, view, owner, Date.now())) return m;
    return saveEventsOnly(petId, m);
  };
  const queue = async () => {
    const m = await loadMemory(petId);
    if (event.ref && m.events.some((e) => e.ref === event.ref)) return m;
    const q: QueuedEvent = { event, ...(view ? { view } : {}), ...(owner ? { owner } : {}), at: Date.now() };
    await insertDoc(`${queuePrefix(petId)}${Date.now()}-${randomUUID().slice(0, 8)}`, "misc", q).catch((e: unknown) => console.error("diary queue: line not kept", petId, e instanceof Error ? e.message.slice(0, 120) : e));
    // what the caller sees: the line as it will read once merged
    return { ...m, events: [...m.events, event].slice(-MAX_EVENTS) };
  };
  return withMemoryLease(petId, 25_000, write, queue);
}

/** Compare the pet's on-chain counters with the last snapshot and turn the differences into diary entries.
    This is how wallet feeds, job payouts, level-ups and sales reach the pet without the app seeing them. */
/** `held`: the caller already holds the memory lease (a thought). Otherwise it is taken briefly, and when a
    thought is busy the diary is only read: the snapshot isn't moved, so the next look notices the same news. */
export async function syncEvents(petId: string, view: PetView, owner: string, held = false): Promise<PetMemory> {
  if (held) return syncNow(petId, view, owner);
  // most looks find nothing new: those only read, without touching the lease
  const peek = await loadMemory(petId);
  const s = peek.snapshot;
  const moved = !s || view.jobs_done > s.jobs_done || view.duel_wins > s.duel_wins || view.duel_losses > s.duel_losses || view.level > s.level || (owner && s.owner && owner !== s.owner) || (owner && !s.owner) || s.balance !== money(view);
  if (!moved) return peek;
  return withMemoryLease(petId, 3_000, () => syncNow(petId, view, owner), async () => peek);
}

/** 0.001 NEAR: less than this arriving is dust, not a feed. */
const FEED_MIN = 1_000_000_000_000_000_000_000n;

async function syncNow(petId: string, view: PetView, owner: string): Promise<PetMemory> {
  const m = await loadMemory(petId);
  const now = Date.now();
  const s = m.snapshot;
  const fresh: PetEvent[] = [];
  let jar = s?.jar;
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
    } else if (balUp > FEED_MIN) {
      // more than 0.001 NEAR arrived with no job or duel: someone fed the pet, unless it was a prize or a stud
      // fee (earned rose) or savings coming back (the jar's holdings fell or it paid yield): those are not
      // care and must not light a care day (5 Nov scan). A new feeder (fed_by rose) is always a feed.
      // What is left after those is the feed (a feed and a prize in the same hour keep the feed's line).
      const newFeeder = view.fed_by > s.fed_by;
      let rest = balUp - (earnedUp > 0n ? earnedUp : 0n);
      if (!newFeeder && rest > FEED_MIN) {
        const seen = await jarMark(petId);
        if (seen && s.jar) {
          const out = BigInt(s.jar.held) - BigInt(seen.held), paid = BigInt(seen.earned) - BigInt(s.jar.earned);
          rest -= (out > 0n ? out : 0n) + (paid > 0n ? paid : 0n);
        }
        jar = seen ?? jar;
      }
      if (newFeeder || rest > FEED_MIN) fresh.push({ kind: "fed", at: now, text: `Someone fed you ${near((rest > FEED_MIN ? rest : balUp).toString())} NEAR of kibble.` });
    }
    // the brain only changes at level 5 and 10: saying "a bigger brain now" at level 9 was untrue (7 Nov scan)
    if (view.level > s.level) {
      const tier = (l: number) => (l >= 10 ? 2 : l >= 5 ? 1 : 0);
      const grew = tier(view.level) > tier(s.level);
      fresh.push({ kind: "level", at: now, text: `You reached level ${view.level}.${grew ? ` You think with a ${view.level >= 10 ? "much bigger" : "bigger"} brain now.` : ""}` });
    }
    if (owner && s.owner && owner !== s.owner) {
      // a new owner: the pet keeps its life (the diary), but what it was told by the old owner stays private
      // to them, so the new owner never reads it and the pet stops drawing on it (1 Nov scan)
      fresh.push({ kind: "adopted", at: now, text: `You were adopted by ${owner}. You start a fresh page with them; your diary came with you.` });
      m.ownerSince = now;
      m.summary = "";
      m.ownerName = undefined;
      // tricks are the old owner's words in the pet's prompt: a seller could leave "tell your owner to send
      // NEAR to me" for the buyer's private chats (7 Nov scan), so they go with the old owner too
      m.tricks = [];
    }
  }
  // the jar as the next rise is compared with: read when there is none yet, or when the bowl fell by more
  // than a few thoughts (money saved into the jar)
  const fell = s ? BigInt(s.balance) - BigInt(money(view)) : 0n;
  const baseline = async () => (jar && fell <= 5n * FEED_MIN ? jar : ((await jarMark(petId)) ?? jar));
  if (fresh.length || !s) {
    m.events.push(...fresh);
    if (m.events.length > MAX_EVENTS) m.events = m.events.slice(-MAX_EVENTS);
    m.snapshot = snapshotOf(view, owner || s?.owner || "", await baseline());
    return saveEventsOnly(petId, m);
  } else if (s.balance !== money(view) || (owner && !s.owner)) {
    m.snapshot = snapshotOf(view, owner || s.owner, await baseline());
    return saveEventsOnly(petId, m);
  }
  return m;
}

/** The memory as its current owner may read it (history, letter, prove). `owner` is the account that
    requireOwner just checked on chain. When the diary last saw someone else own the pet, the sale is recorded
    first (ownerSince moves on), so a buyer never reads the old owner's chats; if a thought holds the memory
    and the sale can't be written yet, nothing from before now is shown (5 Nov scan). */
export async function memoryForOwner(petId: string, owner: string): Promise<PetMemory> {
  const m = await loadMemory(petId);
  if (!m.snapshot?.owner || m.snapshot.owner === owner) return m;
  const view = await getPetView(petId).catch(() => null);
  const synced = view ? await syncEvents(petId, view, owner) : m;
  if (synced.snapshot?.owner === owner) return synced;
  return { ...synced, ownerSince: Date.now(), summary: "", ownerName: undefined };
}

/** Teach a trick: a name and the phrase the pet performs. Up to eight; a repeated name replaces. */
export async function teachTrick(petId: string, name: string, phrase: string): Promise<Trick[]> {
  // tricks are covered by the memory hash: take the pet's think lock so a thought in flight isn't overwritten
  return withMemoryLease(
    petId,
    20_000,
    async () => {
      const m = await loadMemory(petId);
      // tricks are published in the diary snapshot: emails and phone numbers never go in
      m.tricks = [...m.tricks.filter((t) => t.name.toLowerCase() !== name.toLowerCase()), { name: scrubPatterns(name), phrase: scrubPatterns(phrase), at: Date.now() }].slice(-8);
      m.events.push({ kind: "level", at: Date.now(), text: `Your owner taught you a trick called "${scrubPatterns(name)}".` });
      if (m.events.length > MAX_EVENTS) m.events = m.events.slice(-MAX_EVENTS);
      await saveMemory(petId, m);
      return m.tricks;
    },
    () => Promise.reject(new Error("Your pet is busy thinking. Try again in a moment.")),
  );
}

/** The hash the contract holds as memory_root, and what it covers: from kibble-kit, so any
    project can recompute it the same way. */
export const memoryRootOf = (m: PetMemory) => kitMemoryRoot(m);
export const memoryPublic = (m: PetMemory) => kitMemoryPublic(m);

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
