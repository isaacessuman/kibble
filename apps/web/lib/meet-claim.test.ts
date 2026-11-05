import { describe, expect, it, vi } from "vitest";

/* A meeting whose first thought fails gives the hour's claim back (5 Nov scan). */

const F = vi.hoisted(() => ({ docs: new Map<string, unknown>(), fail: true }));
vi.mock("server-only", () => ({}));
vi.mock("./brain", () => ({ think: async () => { if (F.fail) throw new Error("enclave down"); return { reply: "Hi." }; } }));
vi.mock("./near", () => ({ getPetView: async (id: string) => ({ id, name: `P${id}`, species: "cat", mood: "content" }) }));
vi.mock("./store", () => ({ addEvent: async () => undefined }));
vi.mock("./db", () => ({
  getDoc: async (k: string) => F.docs.get(k) ?? null,
  putDoc: async (k: string, _kind: string, d: unknown) => { F.docs.set(k, d); },
  insertDoc: async (k: string, _kind: string, d: unknown) => (F.docs.has(k) ? false : (F.docs.set(k, d), true)),
  deleteDoc: async (k: string) => { F.docs.delete(k); },
}));

describe("meet", async () => {
  const { meet } = await import("./meet");
  it("lets the pair meet again when nobody got a word out", async () => {
    await expect(meet("1", "2", "the lawn")).rejects.toThrow(/enclave down/);
    expect([...F.docs.keys()].filter((k) => k.startsWith("misc-meet-"))).toEqual([]);
    F.fail = false;
    const r = await meet("1", "2", "the lawn");
    expect(r.repeat).toBe(false);
    expect(r.lines).toHaveLength(2);
  });
});
