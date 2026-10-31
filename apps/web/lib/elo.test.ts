import { beforeEach, describe, expect, it, vi } from "vitest";

/* lib/elo.ts reading the table (31 Oct): a read made before the first build must not stick. Judge (#3) read
   1200 with no games after the table had him at 1291, because the empty answer was remembered. */
const S = vi.hoisted(() => ({ db: new Map<string, unknown>(), lease: true, mem: new Map<string, unknown>(), duels: new Map<number, unknown>() }));
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({
  getDoc: async (k: string) => structuredClone(S.db.get(k) ?? null),
  putDoc: async (k: string, _kind: string, d: unknown) => { S.db.set(k, structuredClone(d)); },
  listDocs: async () => [],
  listPrefix: async () => [],
  takeLease: async () => (S.lease ? "me" : false),
  releaseLease: async () => undefined,
}));
vi.mock("./near", () => ({
  cached: async (k: string, _ms: number, f: () => Promise<unknown>) => {
    if (S.mem.has(k)) return S.mem.get(k);
    const v = await f();
    S.mem.set(k, v);
    return v;
  },
  forget: (k: string) => { S.mem.delete(k); },
}));
vi.mock("./arena", () => ({
  getDuel: async (id: number) => structuredClone(S.duels.get(id) ?? null),
  openDuels: async () => [],
}));
const { eloReady, eloTable, ratingOf } = await import("./elo");

const duel = (id: number, a: string, b: string, winner: "a" | "b" | "draw") => ({
  id, pet_a: a, pet_b: b, owner_a: "players.kibble.near", owner_b: "kibble.near", stake: "0", status: "settled",
  created_at: id * 1e15, settled_at: String(id * 1e15), riddle_hash: null, referee: null, winner, reason: null,
});

beforeEach(() => {
  S.db.clear(); S.mem.clear(); S.duels.clear(); S.lease = true;
  S.duels.set(2, duel(2, "3", "13", "a"));
});

describe("reading the Elo table", () => {
  it("the first read builds the table when there is none", async () => {
    expect((await ratingOf("3")).rating).toBe(1216);
    expect((await ratingOf("13")).games).toBe(1);
    expect(await eloReady()).toBe(true);
  });

  it("a read while another run is building isn't remembered: the next read sees the table (Judge at 1200)", async () => {
    S.lease = false; // someone else holds the build
    const early = await ratingOf("3");
    expect(early).toMatchObject({ rating: 1200, games: 0, rank: null });
    expect(await eloReady()).toBe(false); // the API sends no-store then
    // the other run finishes
    S.lease = true;
    await (await import("./elo")).refreshElo();
    S.mem.clear(); // a fresh minute; what matters is no empty table was kept
    expect((await ratingOf("3")).rating).toBe(1216);
  });

  it("an empty answer is never put in the server's memory", async () => {
    S.lease = false;
    await eloTable();
    expect(S.mem.has("elo:table")).toBe(false);
    S.lease = true;
    const t = await eloTable(); // no memory clearing needed: this read builds it
    expect(t.pets["3"].games).toBe(1);
    expect(S.mem.has("elo:table")).toBe(true);
  });
});
