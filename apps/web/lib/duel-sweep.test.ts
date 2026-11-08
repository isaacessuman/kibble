import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const S = vi.hoisted(() => ({ doc: null as unknown, saved: null as null | { cursor: number; top: number }, duels: {} as Record<number, { id: number; status: string; settled_at?: string }>, ran: [] as number[] }));
vi.mock("./db", () => ({ getDoc: async () => S.doc, putDoc: async (_k: string, _t: string, d: { cursor: number; top: number }) => { S.saved = d; } }));
vi.mock("./arena", () => ({ getDuel: async (id: number) => S.duels[id] ?? null, hasPendingSettle: async () => false, runDuel: async (id: number) => { S.ran.push(id); } }));
vi.mock("./duel-notify", () => ({ notifyDuel: async () => 0 }));
vi.mock("./auto-accept", () => ({ runAutoAccepts: async () => [] }));
vi.mock("./elo", () => ({ refreshElo: async () => undefined }));
import { sweepDuels } from "./duel-sweep";

const NOW = Date.now();
const settled = (id: number) => ({ id, status: "settled", settled_at: "1000000000000000000" });

describe("the duel sweep's cursor", () => {
  beforeEach(() => { S.doc = null; S.saved = null; S.duels = {}; S.ran = []; });

  it("walks again from a cursor stuck past the newest duel, and runs the accepted one (live on 8 Nov)", async () => {
    S.doc = { cursor: 106, top: 101, seen: { 106: NOW - 3_600_000 }, at: 0 };
    S.duels = { 102: settled(102), 103: { id: 103, status: "open" }, 104: { id: 104, status: "open" }, 105: { id: 105, status: "open" }, 106: { id: 106, status: "accepted" }, 107: settled(107) };
    const r = await sweepDuels(NOW);
    expect(r.checked).toBeGreaterThan(0);
    expect(r.ran).toEqual([106]);
    expect(r.top).toBe(107);
  });
  it("doesn't creep past the end while no new duel exists", async () => {
    S.doc = { cursor: 102, top: 101, seen: {}, at: 0 };
    S.duels = { 101: settled(101) };
    for (let i = 0; i < 6; i++) { await sweepDuels(NOW); S.doc = S.saved; }
    expect(S.saved).toMatchObject({ cursor: 102, top: 101 });
  });
  it("still moves past settled duels", async () => {
    S.doc = { cursor: 100, top: 101, seen: {}, at: 0 };
    S.duels = { 100: settled(100), 101: settled(101) };
    await sweepDuels(NOW);
    expect(S.saved).toMatchObject({ cursor: 102, top: 101 });
  });
});
