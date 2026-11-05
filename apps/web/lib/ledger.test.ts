import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getDoc: vi.fn(), putDoc: vi.fn(), takeLease: vi.fn(async () => "t"), releaseLease: vi.fn() }));
vi.mock("./near", () => ({ PETS: "pets.kibble.near", ARENA: "arena.kibble.near" }));
const { entriesOf } = await import("./ledger");

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const receipt = (from: string, to: string, logs: string[], calls: Array<[string, unknown]> = [], ok = true) => ({
  receipt: { predecessor_id: from, receiver_id: to, receipt: { Action: { actions: calls.map(([m, a]) => ({ FunctionCall: { method_name: m, args: b64(a) } })) } } },
  execution_outcome: { outcome: { logs, status: ok ? { SuccessValue: "" } : { Failure: {} } } },
});
const ev = (standard: string, event: string, data: unknown) => `EVENT_JSON:${JSON.stringify({ standard, version: "1.0.0", event, data })}`;

describe("pet ledger from the chain", () => {
  it("reads feeds, thoughts, duel results and changes of hands from the pets contract only", () => {
    const tx = { transaction: { hash: "H", signer_id: "x" }, receipts: [
      receipt("alice.near", "pets.kibble.near", [ev("kibble", "feed", { pet_id: "2", from: "alice.near", via: "near", amount: "100" })]),
      receipt("brain.kibble.near", "pets.kibble.near", [ev("kibble", "thought", { pet_id: "2", thinker: null, cost: "12" })], [["charge_inference", { pet_id: "2", cost: "12" }]]),
      receipt("arena.kibble.near", "pets.kibble.near", [], [["pay_from_locked", { from_pet: "1", amount: "9", to: { kind: "pet", pet_id: "2", reason: "duel_win" } }]]),
      receipt("seller.near", "pets.kibble.near", [ev("nep171", "nft_transfer", [{ old_owner_id: "seller.near", new_owner_id: "buyer.near", token_ids: ["2"] }])]),
      // another contract's NFT event that names our account must be ignored
      receipt("spam.near", "spam-nft.near", [ev("nep171", "nft_transfer", [{ old_owner_id: "a", new_owner_id: "pets.kibble.near", token_ids: ["2"] }])]),
      // a failed receipt adds nothing
      receipt("alice.near", "pets.kibble.near", [ev("kibble", "feed", { pet_id: "2", amount: "999" })], [], false),
    ] };
    const { entries, owners } = entriesOf(tx as never, 1000);
    const two = entries.filter(([p]) => p === "2").map(([, e]) => [e.kind, e.amount, e.dir]);
    expect(two).toEqual([["fed", "100", 1], ["thought", "12", -1], ["won", "9", 1]]);
    expect(entries.find(([p, e]) => p === "1" && e.kind === "paid")?.[1].amount).toBe("9");
    expect(owners).toEqual([["2", { owner: "buyer.near", since: 1000, how: "from seller.near", hash: "H" }]]);
  });
  it("falls back to the call for thoughts charged before the event existed, and to the caller for early mints", () => {
    const tx = { transaction: { hash: "H2", signer_id: "x" }, receipts: [
      receipt("brain.kibble.near", "pets.kibble.near", [], [["charge_inference", { pet_id: "3", cost: "7" }]]),
      receipt("kibble.near", "pets.kibble.near", [ev("kibble", "mint", { id: "4" })], [["mint", { name: "Mochi" }]]),
    ] };
    const { entries, owners } = entriesOf(tx as never, 5);
    expect(entries.map(([p, e]) => [p, e.kind, e.amount])).toEqual([["3", "thought", "7"]]);
    expect(owners.map(([p, o]) => [p, o.owner])).toEqual([["4", "kibble.near"]]);
  });
});
