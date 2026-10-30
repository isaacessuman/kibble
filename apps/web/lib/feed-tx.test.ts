import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const docs = new Map<string, Record<string, number>>();
vi.mock("./db", () => ({
  getDoc: async (k: string) => docs.get(k) ?? null,
  putDoc: async (k: string, _kind: string, v: Record<string, number>) => void docs.set(k, { ...v }),
  insertDoc: async (k: string, _kind: string, v: Record<string, number>) => (docs.has(k) ? false : (docs.set(k, { ...v }), true)),
  bumpDoc: async (k: string, _kind: string, f: string, by: number, b: { min?: number; max?: number } = {}) => {
    const next = Number(docs.get(k)?.[f] ?? 0) + by;
    if ((b.min !== undefined && next < b.min) || (b.max !== undefined && next > b.max)) return null;
    docs.set(k, { ...(docs.get(k) ?? {}), [f]: next });
    return next;
  },
}));
// the pet's level just before the feed (read at the parent block) and after it
const levels = { before: 4, now: 5 };
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  cached: (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  getPetView: async () => ({ level: levels.now }),
  near: () => ({
    view: async (_c: string, method: string, _a: unknown, at?: { blockId?: string }) =>
      method === "get_config" ? { feed_fee_bps: 200 } : method === "get_pet" && at?.blockId === "parent-block" ? { level: levels.before } : null,
  }),
}));
process.env.SESSION_SECRET = "test-secret";
const { repriceAtFeed } = await import("./feed-tx");
const { issueToken, spendMessage } = await import("./auth");

const TX = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const sid = TX.slice(0, 16);
const near = (n: number) => (BigInt(Math.round(n * 1e6)) * 10n ** 18n).toString();
function chain(deposit: string) {
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const { method } = JSON.parse(init.body) as { method: string };
    const result = method === "tx"
      ? { transaction: { signer_id: "visitor.near", receiver_id: "pets.kibble.near", actions: [{ FunctionCall: { method_name: "feed", args: "", deposit } }] }, transaction_outcome: { block_hash: "feed-block" }, status: { SuccessValue: "" } }
      : { header: { prev_hash: "parent-block" } };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  });
}

describe("a paid session is priced at the level before the visitor's own feed", () => {
  beforeEach(() => docs.clear());
  it("gives back the messages a tier-crossing feed took, and each still costs one credit", async () => {
    levels.before = 4; levels.now = 5;
    chain(near(0.02));
    // what paidSession stores at level 5: 0.02 / 0.003 = 6 messages
    docs.set(`talk-${sid}`, { remaining: 6, paid: 0.003 });
    expect(await repriceAtFeed("7", TX)).toBe(10);
    expect(docs.get(`talk-${sid}`)).toEqual({ remaining: 10, paid: 0.003 });
    const token = issueToken({ petId: "7", accountId: "visitor.near", kind: "paid", sid, exp: Date.now() + 60_000 });
    await expect(spendMessage("7", token)).resolves.toMatchObject({ left: 9, cost: 1 });
  });
  it("changes nothing when the feed crossed no tier", async () => {
    levels.before = 5; levels.now = 5;
    chain(near(0.02));
    docs.set(`talk-${sid}`, { remaining: 6, paid: 0.003 });
    expect(await repriceAtFeed("7", TX)).toBeNull();
    expect(docs.get(`talk-${sid}`)).toEqual({ remaining: 6, paid: 0.003 });
  });
  it("keeps the price after the feed into level 10, where the old one wouldn't cover a thought", async () => {
    levels.before = 9; levels.now = 10;
    chain(near(0.03));
    docs.set(`talk-${sid}`, { remaining: 6, paid: 0.005 });
    expect(await repriceAtFeed("7", TX)).toBeNull();
    expect(docs.get(`talk-${sid}`)).toEqual({ remaining: 6, paid: 0.005 });
  });
  it("changes nothing when the chain before the feed can't be read", async () => {
    levels.before = 4; levels.now = 5;
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "unknown block" } })));
    docs.set(`talk-${sid}`, { remaining: 6, paid: 0.003 });
    expect(await repriceAtFeed("7", TX)).toBeNull();
  });
});
