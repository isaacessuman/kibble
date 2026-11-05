import { beforeEach, describe, expect, it, vi } from "vitest";

/* The diary under concurrent turns (5 Nov scan): a line that can't get the memory lease is queued, not written
   over the memory; a failed charge takes back only its own turns; money that isn't a feed writes no feed line;
   chats are counted per day as they are saved. */

const F = vi.hoisted(() => ({ docs: new Map<string, unknown>(), leaseFree: true, jar: null as null | { principal: string; fresh: string; withdrawing: string; earned: string } }));

vi.mock("server-only", () => ({}));
vi.mock("./privacy-filter", () => ({ scrubPatterns: (s: string) => s }));
vi.mock("./near", () => ({ getPetView: async () => null }));
vi.mock("./savings", () => ({ jarOf: async () => F.jar }));
vi.mock("./db", () => ({
  getDoc: async (k: string) => (F.docs.has(k) ? structuredClone(F.docs.get(k)) : null),
  putDoc: async (k: string, _kind: string, d: unknown) => { F.docs.set(k, structuredClone(d)); },
  insertDoc: async (k: string, _kind: string, d: unknown) => (F.docs.has(k) ? false : (F.docs.set(k, structuredClone(d)), true)),
  deleteDoc: async (k: string) => { F.docs.delete(k); },
  listPrefix: async (p: string) => [...F.docs.entries()].filter(([k]) => k.startsWith(p)).map(([key, data]) => ({ key, data: structuredClone(data) })),
  bumpDoc: async (k: string, _kind: string, field: string, by: number, b: { min?: number } = {}) => {
    const cur = (F.docs.get(k) as Record<string, number> | undefined)?.[field] ?? 0;
    if (b.min !== undefined && cur + by < b.min) return null;
    F.docs.set(k, { [field]: cur + by });
    return cur + by;
  },
  takeLease: async () => (F.leaseFree ? "me" : false),
  releaseLease: async () => undefined,
}));

const NEAR = 10n ** 24n;
const view = (over: Record<string, unknown> = {}) => ({ id: "1", name: "Mochi", species: "cat", balance: (NEAR / 10n).toString(), locked: "0", earned: "0", fed_by: 1, duel_wins: 0, duel_losses: 0, jobs_done: 0, level: 1, born_at: 0, rating: 0, ...over }) as never;

beforeEach(() => { F.docs = new Map(); F.leaseFree = true; F.jar = null; });

describe("diary lines and turns", async () => {
  const store = await import("./store");

  it("queues a line it can't write under the lease, and the next holder merges it", async () => {
    await store.saveMemory("1", { summary: "", messages: [], events: [{ kind: "born", at: 1, text: "born" }], tricks: [] });
    F.leaseFree = false;
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = Date.now();
    vi.setSystemTime(t0);
    const shown = store.addEvent("1", { kind: "errand", at: t0, text: "Saved half the bowl.", ref: "errand-9" });
    vi.setSystemTime(t0 + 30_000); // past the 25 s wait
    const m = await shown;
    vi.useRealTimers();
    expect(m.events.at(-1)?.text).toBe("Saved half the bowl.");
    // not written over the memory: only queued
    expect((await store.loadMemory("1")).events).toHaveLength(1);
    expect([...F.docs.keys()].filter((k) => k.startsWith("misc-diaryq-1-"))).toHaveLength(1);
    F.leaseFree = true;
    await store.withMemoryLease("1", 1_000, async () => undefined, async () => undefined);
    const after = await store.loadMemory("1");
    expect(after.events.map((e) => e.ref ?? e.text)).toEqual(["born", "errand-9"]);
    expect([...F.docs.keys()].filter((k) => k.startsWith("misc-diaryq-1-"))).toHaveLength(0);
  });

  it("a failed charge takes back only its own turns and keeps what was written meanwhile", async () => {
    const old = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `t${i}`, at: i }));
    await store.saveMemory("1", { summary: "", messages: old, events: [], tricks: [] });
    const turns = [{ role: "user" as const, content: "hi", at: 100 }, { role: "assistant" as const, content: "hello", at: 100, chatId: "c1" }];
    const updated = await store.appendMessages("1", turns);
    expect(updated.messages).toHaveLength(40);
    // a diary line lands while the charge is out
    const m = await store.loadMemory("1");
    m.events.push({ kind: "errand", at: 101, text: "errand", ref: "e1" });
    await store.saveMemory("1", m);
    await store.undoTurns("1", turns, old.slice(0, 2));
    const back = await store.loadMemory("1");
    expect(back.messages.map((x) => x.content)).toEqual(old.map((x) => x.content));
    expect(back.events.map((e) => e.ref)).toEqual(["e1"]);
    // the day's chat count goes back too
    expect((F.docs.get(store.chatCountKey("1", "1970-01-01")) as { n: number }).n).toBe(0);
  });

  it("counts the owner's chats per day as they are saved, not visitors or the town", async () => {
    await store.appendMessages("1", [
      { role: "user", content: "hi", at: 0 }, { role: "assistant", content: "yo", at: 0 },
      { role: "user", content: "[A visitor who paid to talk, not your owner, says] hey", at: 0 },
      { role: "user", content: "again", at: 86_400_000 },
    ]);
    expect((F.docs.get(store.chatCountKey("1", "1970-01-01")) as { n: number }).n).toBe(1);
    expect((F.docs.get(store.chatCountKey("1", "1970-01-02")) as { n: number }).n).toBe(1);
  });

  it("writes no feed line for a prize or for savings coming back, and keeps a real feed's", async () => {
    F.jar = { principal: (NEAR / 10n).toString(), fresh: "0", withdrawing: "0", earned: "0" };
    await store.syncEvents("1", view(), "alice.near", true);
    // a prize: earned rose with the balance
    await store.syncEvents("1", view({ balance: (NEAR / 5n).toString(), earned: (NEAR / 10n).toString() }), "alice.near", true);
    // the jar's 0.1 came back to the bowl
    F.jar = { principal: "0", fresh: "0", withdrawing: "0", earned: "0" };
    await store.syncEvents("1", view({ balance: (3n * NEAR / 10n).toString(), earned: (NEAR / 10n).toString() }), "alice.near", true);
    expect((await store.loadMemory("1")).events.filter((e) => e.kind === "fed")).toHaveLength(0);
    // someone fed it 0.05
    await store.syncEvents("1", view({ balance: (35n * NEAR / 100n).toString(), earned: (NEAR / 10n).toString() }), "alice.near", true);
    const fed = (await store.loadMemory("1")).events.filter((e) => e.kind === "fed");
    expect(fed.map((e) => e.text)).toEqual(["Someone fed you 0.05 NEAR of kibble."]);
  });
});
