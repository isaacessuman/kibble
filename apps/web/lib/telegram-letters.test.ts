import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const store = new Map<string, unknown>();
vi.mock("./db", () => ({
  getDoc: async (k: string) => store.get(k) ?? null,
  putDoc: async (k: string, _: string, v: unknown) => void store.set(k, v),
  insertDoc: async (k: string, _: string, v: unknown) => (store.has(k) ? false : (store.set(k, v), true)),
  deleteDoc: async (k: string) => void store.delete(k),
  listPrefix: async () => [],
}));
const owners: Record<string, string> = { "1": "kibble.near", "2": "someone.near" };
vi.mock("./near", () => ({ PETS: "pets.kibble.near", getPetView: async () => null, near: () => ({ view: async (_c: string, _m: string, a: { pet_id: string; account_id: string }) => owners[a.pet_id] === a.account_id }) }));
vi.mock("./live", () => ({ fromView: () => ({}) }));
vi.mock("./motion", () => ({ IDLE_CLIPS: new Set() }));
vi.mock("./letter", () => ({ dailyLetter: async () => null, today: () => "2026-10-30" }));

const { chatOwns, makeLink, takeLink } = await import("./telegram");

describe("letters are private on Telegram (30 Oct)", () => {
  it("a one-time link works once, for its pet only", async () => {
    const code = await makeLink("1", "kibble.near");
    expect(await takeLink("2", code)).toBeNull();
    expect(await takeLink("1", code)).toBe("kibble.near");
    expect(await takeLink("1", code)).toBeNull();
    expect(await takeLink("1", "not-a-code")).toBeNull();
  });
  it("a chat reads a pet's letters only while the account it proved still owns it", async () => {
    expect(await chatOwns({ pets: ["1"], since: 0, owners: { "1": "kibble.near" } }, "1")).toBe(true);
    expect(await chatOwns({ pets: ["2"], since: 0, owners: { "2": "kibble.near" } }, "2")).toBe(false);
    expect(await chatOwns({ pets: ["1"], since: 0 }, "1")).toBe(false);
    owners["1"] = "buyer.near";
    expect(await chatOwns({ pets: ["1"], since: 0, owners: { "1": "kibble.near" } }, "1")).toBe(false);
  });
});
