import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const owners: Record<string, string> = { "1": "kibble.near", "5": "kibble.near", "9": "someone.near" };
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  cached: (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  getPetView: async () => ({ level: 1 }),
  near: () => ({ view: async (_c: string, m: string, a: { pet_id: string; account_id: string }) => (m === "is_owner" ? owners[a.pet_id] === a.account_id : null) }),
}));
vi.mock("./db", () => ({ bumpDoc: async () => 1, getDoc: async () => null, putDoc: async () => undefined, insertDoc: async () => true }));
process.env.SESSION_SECRET = "test-secret";
const { issueToken, readToken, requireOwner, spendMessage } = await import("./auth");

describe("one wallet-wide sign-in (29 Oct)", () => {
  const token = issueToken({ petId: "*", accountId: "kibble.near", kind: "account", exp: Date.now() + 60_000 });
  it("opens every pet the account owns", async () => {
    await expect(requireOwner(token, "1")).resolves.toMatchObject({ accountId: "kibble.near", kind: "account" });
    await expect(requireOwner(token, "5")).resolves.toMatchObject({ accountId: "kibble.near" });
    await expect(spendMessage("5", token)).resolves.toMatchObject({ left: -1 });
  });
  it("opens no pet the account doesn't own: ownership is read from the chain each time", async () => {
    await expect(requireOwner(token, "9")).rejects.toThrow(/no longer owns/);
    await expect(spendMessage("9", token)).rejects.toThrow(/no longer owns/);
  });
  it("a per-pet owner pass still opens only its pet", async () => {
    const one = issueToken({ petId: "1", accountId: "kibble.near", kind: "owner", exp: Date.now() + 60_000 });
    await expect(requireOwner(one, "1")).resolves.toBeTruthy();
    await expect(requireOwner(one, "5")).rejects.toThrow(/Only the pet's owner/);
  });
  it("a forged or expired pass opens nothing", async () => {
    const [body] = token.split(".");
    expect(readToken(`${body}.forged`)).toBeNull();
    const old = issueToken({ petId: "*", accountId: "kibble.near", kind: "account", exp: Date.now() - 1 });
    await expect(requireOwner(old, "1")).rejects.toThrow();
  });
});

describe("a sale in the middle of a session (1 Nov, the transfer threat model)", () => {
  it("the seller's live session stops opening the pet the moment the chain says it was sold", async () => {
    const seller = issueToken({ petId: "*", accountId: "kibble.near", kind: "account", exp: Date.now() + 60 * 60_000 });
    const pass = issueToken({ petId: "5", accountId: "kibble.near", kind: "owner", exp: Date.now() + 60 * 60_000 });
    await expect(requireOwner(seller, "5")).resolves.toBeTruthy();
    await expect(spendMessage("5", pass)).resolves.toMatchObject({ left: -1 });
    owners["5"] = "buyer.near"; // the pet is sold on chain; both sessions are still unexpired
    await expect(requireOwner(seller, "5")).rejects.toThrow(/no longer owns/);
    await expect(requireOwner(pass, "5")).rejects.toThrow(/no longer owns/);
    await expect(spendMessage("5", pass)).rejects.toThrow(/no longer owns/);
    // the buyer signs in and is the owner at once
    const buyer = issueToken({ petId: "*", accountId: "buyer.near", kind: "account", exp: Date.now() + 60_000 });
    await expect(requireOwner(buyer, "5")).resolves.toMatchObject({ accountId: "buyer.near" });
  });
});
