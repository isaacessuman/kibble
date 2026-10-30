import { describe, expect, it, vi } from "vitest";
import type { Riddle } from "./riddles";

vi.mock("server-only", () => ({}));
const store = new Map<string, unknown>();
vi.mock("./db", () => ({ getDoc: async (k: string) => store.get(k) ?? null, putDoc: async (k: string, _: string, v: unknown) => void store.set(k, v), listPrefix: async () => [], insertDoc: async () => true }));
const week: Riddle[] = [1, 2, 3].flatMap((d) => [0, 1].map((i) => ({ id: `2026w44f${d}${i}`, difficulty: d, text: `New riddle ${d}-${i} for the tests?`, answer: `thing${d}${i}`, accepted: [`thing${d}${i}`], hint: "" })));
vi.mock("./riddle-factory", async () => {
  const bank = (await import("@content/riddles.json")).default.riddles as Riddle[];
  return { checkedBank: async () => [...bank, ...week] };
});
const chain = { active: null as { roots: string[] } | null, pending: null as { roots: string[] } | null };
const calls: Array<{ method: string; args: unknown }> = [];
vi.mock("./near", () => ({ ARENA: "arena.kibble.near", near: () => ({ view: async () => chain }) }));
vi.mock("./arena", () => ({ arenaCall: async (method: string, args: unknown) => { calls.push({ method, args }); return null; } }));

const { duelPools } = await import("./duel-pools");
const { currentPools, duelRiddleFor, poolForRoot, proposeIfGrown } = await import("./duel-pool-versions");

describe("versioned duel pools (30 Oct)", () => {
  it("version 1 is content/riddles.json and is always found by its roots", async () => {
    const v1 = duelPools();
    for (let i = 0; i < 3; i++) expect((await poolForRoot(v1.roots[i]))?.riddles.length).toBe(v1.sizes[i]);
  });
  it("proposes the grown bank only after saving each pool's list, and then rebuilds any draw from it", async () => {
    chain.active = { roots: duelPools().roots };
    const next = await currentPools();
    expect(next.sizes).toEqual(duelPools().sizes.map((n) => n + 2));
    const out = await proposeIfGrown();
    expect(out.proposed).toBe(true);
    expect(calls).toEqual([{ method: "propose_riddle_pools", args: { pools: { roots: next.roots, sizes: next.sizes } } }]);
    for (let i = 0; i < 3; i++) expect(store.has(`misc-duel-pool-${next.roots[i]}`)).toBe(true);
    const got = await duelRiddleFor({ pool: 2, root: next.roots[2], size: next.sizes[2], index: next.sizes[2] - 1 });
    expect(got.riddle.id).toBe(next.lists[2][next.sizes[2] - 1].id);
  });
  it("doesn't propose again while that proposal waits or is in force", async () => {
    const next = await currentPools();
    chain.pending = { roots: next.roots };
    expect((await proposeIfGrown()).proposed).toBe(false);
    chain.pending = null;
    chain.active = { roots: next.roots };
    expect((await proposeIfGrown()).proposed).toBe(false);
    expect(calls.length).toBe(1);
  });
  it("refuses a draw whose pool this server can't rebuild", async () => {
    await expect(duelRiddleFor({ pool: 0, root: "ab".repeat(32), size: 3, index: 0 })).rejects.toThrow(/not the ones the duel pinned/);
  });
});
