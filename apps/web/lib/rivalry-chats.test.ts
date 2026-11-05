import { describe, expect, it, vi } from "vitest";

/* Rivalry chats come from the per-day counts kept as turns are saved, so a folded log doesn't lose points (5 Nov scan). */

const F = vi.hoisted(() => ({ docs: new Map<string, unknown>() }));
vi.mock("server-only", () => ({}));
vi.mock("./near", () => ({ getPetView: async () => null, getPetsPage: async () => [], getTotalPets: async () => 0 }));
vi.mock("./odds", () => ({ markets: async () => [] }));
vi.mock("./shop", () => ({ grantEarned: async () => undefined }));
vi.mock("./store", () => ({
  chatCountKey: (p: string, d: string) => `misc-chats-${p}-${d}`,
  isOwnChat: (x: { role: string; content: string }) => x.role === "user" && !/^\[/.test(x.content),
  // the log has folded: one turn of Monday's five is left
  loadMemory: async () => ({ messages: [{ role: "user", content: "hi", at: Date.parse("2026-11-02T10:00:00Z") }, { role: "user", content: "tue", at: Date.parse("2026-11-03T10:00:00Z") }] }),
}));
vi.mock("./db", () => ({
  getDoc: async (k: string) => F.docs.get(k) ?? null,
  insertDoc: async () => true,
  putDoc: async () => undefined,
  listPrefix: async (p: string) => [...F.docs.entries()].filter(([k]) => k.startsWith(p)).map(([key, data]) => ({ key, data })),
}));

describe("rivalry chat points", async () => {
  const { pointsOf } = await import("./rivalry");
  it("counts from the kept daily counts, capped per day, and the log for days without one", async () => {
    F.docs.set("misc-chats-7-2026-11-02", { n: 5 });
    F.docs.set("misc-chats-7-2026-10-26", { n: 3 }); // last week
    const t = await pointsOf("7", "2026-11-02");
    expect(t.chats).toBe(4); // Monday 3 (capped), Tuesday 1 from the log
  });
});
