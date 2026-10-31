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
let quality: { retired: Record<string, { reasons: string[]; draws: number }>; difficulty: Record<string, 1 | 2 | 3> } | null = null;
vi.mock("./riddle-quality", () => ({ riddleQuality: async () => quality }));
const chain = { active: null as { roots: string[] } | null, pending: null as { roots: string[] } | null };
const calls: Array<{ method: string; args: unknown }> = [];
vi.mock("./near", () => ({ ARENA: "arena.kibble.near", near: () => ({ view: async () => chain }) }));
vi.mock("./arena", () => ({ arenaCall: async (method: string, args: unknown) => { calls.push({ method, args }); return null; } }));

const { duelPools } = await import("./duel-pools");
const { currentPools, duelRiddleFor, poolForRoot, proposeIfGrown } = await import("./duel-pool-versions");
const { leaf, merkleVerify } = await import("./riddle-pool-math");
const { reveal, duelPick } = await import("./duel-pools");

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

describe("the next pool version from the bank in play (riddle quality, 31 Oct)", () => {
  const verifyAll = async (p: { lists: Riddle[][]; roots: string[]; sizes: number[] }) => {
    for (let pool = 0; pool < 3; pool++) {
      for (let index = 0; index < p.sizes[pool]; index++) {
        const got = await duelRiddleFor({ pool, root: p.roots[pool], size: p.sizes[pool], index });
        expect(got.riddle.id).toBe(p.lists[pool][index].id);
        expect(merkleVerify(reveal(got.riddle), index, p.sizes[pool], got.proof, p.roots[pool])).toBe(true);
      }
    }
  };
  it("leaves retired riddles out, files the rest by measured difficulty, and every draw still verifies", async () => {
    const before = await currentPools(); // the version proposed above (pending cleared, now in force)
    chain.active = { roots: before.roots };
    chain.pending = null;
    const easy = duelPools().lists[0];
    // retire one easy riddle (tells nothing) and file another easy one as hard by its solve rate
    quality = { retired: { [easy[0].id]: { reasons: ["tells nothing"], draws: 9 } }, difficulty: { [easy[1].id]: 3 } };
    const next = await currentPools();
    expect(next.lists.flat().some((r) => r.id === easy[0].id)).toBe(false);
    expect(next.lists[2].some((r) => r.id === easy[1].id)).toBe(true);
    expect(next.lists[0].some((r) => r.id === easy[1].id)).toBe(false);
    expect(next.sizes).toEqual([before.sizes[0] - 2, before.sizes[1], before.sizes[2] + 1]);
    // the leaf ignores difficulty: the refiled riddle's leaf is the same in either pool
    const moved = next.lists[2].find((r) => r.id === easy[1].id)!;
    expect(leaf(reveal(moved)).equals(leaf(reveal(easy[1])))).toBe(true);
    const out = await proposeIfGrown();
    expect(out.proposed).toBe(true);
    expect(calls.at(-1)).toEqual({ method: "propose_riddle_pools", args: { pools: { roots: next.roots, sizes: next.sizes } } });
    await verifyAll(next);
    // a drawn duel finds its riddle the way the arena picks it
    const seed = "7f".repeat(32);
    const at = duelPick(seed, next.sizes[2]);
    expect((await duelRiddleFor({ pool: 2, root: next.roots[2], size: next.sizes[2], index: at })).riddle.id).toBe(next.lists[2][at].id);
  });
  it("old versions still resolve for old duels: version 1 and the version that still listed the retired riddle", async () => {
    await verifyAll(duelPools());
    quality = null;
    const old = await currentPools(); // the earlier version, saved by root when it was proposed
    expect(old.lists[0].some((r) => r.id === duelPools().lists[0][0].id)).toBe(true);
    await verifyAll(old);
  });
  it("never replaces a proposal still waiting out its day", async () => {
    quality = { retired: {}, difficulty: { [duelPools().lists[1][0].id]: 1 } };
    const next = await currentPools();
    chain.active = { roots: duelPools().roots };
    chain.pending = { roots: ["aa".repeat(32), "bb".repeat(32), "cc".repeat(32)] };
    const n = calls.length;
    const out = await proposeIfGrown();
    expect(out.proposed).toBe(false);
    expect(calls.length).toBe(n);
    expect(store.has(`misc-duel-pool-${next.roots[1]}`)).toBe(false);
    chain.pending = null;
    expect((await proposeIfGrown()).proposed).toBe(true);
  });
});
