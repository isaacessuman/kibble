import { beforeEach, describe, expect, it, vi } from "vitest";

/* The ledger (5 Nov scan): the adoption's first bowl is income, and a transaction FastNEAR lists before it can
   be read (too fresh, or missing from the batch) is read on a later pass instead of being skipped for good. */

const F = vi.hoisted(() => ({ docs: new Map<string, unknown>() }));
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getDoc: async (k: string) => F.docs.get(k) ?? null, putDoc: async (k: string, _kind: string, d: unknown) => { F.docs.set(k, structuredClone(d)); }, takeLease: async () => "t", releaseLease: async () => undefined }));
vi.mock("./near", () => ({ PETS: "pets.kibble.near", ARENA: "arena.kibble.near" }));
const { entriesOf, ledgerOf, refreshLedger, splitSettled } = await import("./ledger");

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const ev = (event: string, data: unknown) => `EVENT_JSON:${JSON.stringify({ standard: "kibble", version: "1.0.0", event, data })}`;
const tx = (hash: string, logs: string[], calls: Array<[string, unknown]> = []) => ({ transaction: { hash, signer_id: "x" }, receipts: [{
  receipt: { predecessor_id: "alice.near", receiver_id: "pets.kibble.near", receipt: { Action: { actions: calls.map(([m, a]) => ({ FunctionCall: { method_name: m, args: b64(a) } })) } } },
  execution_outcome: { outcome: { logs, status: { SuccessValue: "" } } },
}] });

beforeEach(() => { F.docs = new Map(); });

describe("ledger income and missed transactions", () => {
  it("records the mint's starting balance as the first bowl, counted with the feeds", async () => {
    const { entries } = entriesOf(tx("M", [ev("mint", { id: "1", balance: "145400000000000000000000" })], [["mint", { name: "Mochi" }]]) as never, 10);
    expect(entries).toEqual([["1", expect.objectContaining({ kind: "adopted", amount: "145400000000000000000000", dir: 1, who: "alice.near" })]]);
    F.docs.set("misc-ledger-v2", { done: ["M"], resume: null, pets: { "1": entries.map(([, e]) => e) }, owners: {}, at: 1, caught: true });
    expect((await ledgerOf("1")).totals.fed).toBe("145400000000000000000000");
  });

  it("keeps a fresh or unreturned transaction to read later, and serves the old book until caught up", async () => {
    const now = 10_000_000;
    expect(splitSettled([{ t: now - 1_000 }, { t: now - 600_000 }], now).todo).toEqual([{ t: now - 600_000 }]);
    F.docs.set("misc-ledger", { done: [], resume: null, pets: { "1": [{ t: 1, kind: "fed", amount: "5", dir: 1, note: "Fed", hash: "OLD" }] }, owners: {}, at: 1 });
    const listed = [{ transaction_hash: "A", tx_block_timestamp: String((now - 7_200_000) * 1e6) }, { transaction_hash: "B", tx_block_timestamp: String((now - 7_200_000) * 1e6) }, { transaction_hash: "C", tx_block_timestamp: String((now - 1_000) * 1e6) }];
    let returnB = false;
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { tx_hashes?: string[] };
      if (url.endsWith("/account")) return new Response(JSON.stringify({ account_txs: listed }));
      const all = { A: tx("A", [ev("thought", { pet_id: "1", cost: "7" })]), B: tx("B", [ev("thought", { pet_id: "1", cost: "8" })]), C: tx("C", [ev("thought", { pet_id: "1", cost: "9" })]) } as Record<string, unknown>;
      return new Response(JSON.stringify({ transactions: (body.tx_hashes ?? []).filter((h) => h !== "B" || returnB).map((h) => all[h]) }));
    });
    await refreshLedger(400, now);
    let book = F.docs.get("misc-ledger-v2") as { retry: Array<{ hash: string }>; caught?: boolean; pets: Record<string, Array<{ amount: string }>> };
    expect(book.pets["1"].map((e) => e.amount)).toEqual(["7"]);
    expect(book.retry.map((x) => x.hash).sort()).toEqual(["B", "C"]);
    // the whole listing is read and only a transaction FastNEAR didn't return (B) is left to retry: that no longer
    // holds the switch (5 Nov), so pages show the rebuilt book while B is read on a later pass
    expect(book.caught).toBe(true);
    expect((await ledgerOf("1")).entries.map((e) => e.hash)).toEqual(["A"]);
    returnB = true;
    await refreshLedger(400, now + 600_000);
    book = F.docs.get("misc-ledger-v2") as typeof book;
    expect(book.pets["1"].map((e) => e.amount).sort()).toEqual(["7", "8", "9"]);
    expect(book.retry).toEqual([]);
    expect(book.caught).toBe(true);
    expect((await ledgerOf("1")).entries).toHaveLength(3);
    vi.unstubAllGlobals();
  });
});
