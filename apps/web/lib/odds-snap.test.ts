import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const docs = new Map<string, unknown>();
vi.mock("./db", () => ({
  getDoc: async (k: string) => docs.get(k) ?? null,
  insertDoc: async (k: string, _kind: string, v: unknown) => (docs.has(k) ? false : (docs.set(k, v), true)),
  deleteDoc: async (k: string) => void docs.delete(k),
}));
const { dropSnapUnlessOpened, snapLevels, snapshot, snapKey } = await import("./odds-snap");

describe("a failed market open drops its level snapshot", () => {
  const key = snapKey.season("s2");
  beforeEach(async () => {
    docs.clear();
    await snapshot(key, [{ id: "1", level: 4 }]);
  });
  it("drops it when no market opened, so the retry snapshots fresh levels", async () => {
    expect(await dropSnapUnlessOpened(key, async () => null)).toBe(true);
    expect(await snapLevels(key)).toBeNull();
    await snapshot(key, [{ id: "1", level: 6 }]);
    expect(await snapLevels(key)).toEqual({ "1": 6 });
  });
  it("keeps it when the market opened after all", async () => {
    expect(await dropSnapUnlessOpened(key, async () => ({ id: "7" }))).toBe(false);
    expect(await snapLevels(key)).toEqual({ "1": 4 });
  });
  it("keeps it when it can't tell whether the market opened", async () => {
    expect(await dropSnapUnlessOpened(key, async () => { throw new Error("rpc down"); })).toBe(false);
    expect(await snapLevels(key)).toEqual({ "1": 4 });
  });
});
