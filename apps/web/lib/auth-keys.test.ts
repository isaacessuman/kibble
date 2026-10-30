import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// near-kit's own check (the one handed `near`) takes full-access keys only; the plain signature check passes
vi.mock("./nep413", () => ({
  normalSigned: (s: unknown) => s,
  nep413Ok: async (_s: unknown, _p: unknown, o?: { near?: unknown }) => !o?.near,
}));
let permission: unknown = "FullAccess";
let owner = "a.near";
let views = 0;
let viewFails = false;
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  getPetView: async () => ({ level: 1 }),
  near: () => ({
    getAccessKey: async () => ({ permission }),
    view: async (_c: string, m: string, a: { account_id: string }) => {
      views++;
      if (viewFails) throw new Error("rpc down");
      return m === "is_owner" ? a.account_id === owner : null;
    },
  }),
}));
vi.mock("./db", () => ({ bumpDoc: async () => 1, getDoc: async () => null, putDoc: async () => undefined, insertDoc: async () => true }));
process.env.SESSION_SECRET = "test-secret";
const { issueToken, requireOwner, verifySigned } = await import("./auth");

const petsKey = { FunctionCall: { receiver_id: "pets.kibble.near", method_names: [] } };
const sign = (accountId: string) => verifySigned({ accountId, publicKey: "ed25519:x", signature: "s" }, "m", Buffer.alloc(32));

describe("which keys prove an account (verifySigned)", () => {
  it("a guest's or player's pets key proves the guest", async () => {
    permission = petsKey;
    await expect(sign("bun-1.guests.kibble.near")).resolves.toMatchObject({ accountId: "bun-1.guests.kibble.near" });
    await expect(sign("tg-7.players.kibble.near")).resolves.toBeTruthy();
  });
  it("a wallet account's pets function-call key proves nothing: wallets sign with full access", async () => {
    permission = petsKey;
    await expect(sign("alice.near")).rejects.toThrow(/did not match/);
    await expect(sign("guests.kibble.near")).rejects.toThrow(/did not match/);
    await expect(sign("x.guests.kibble.near.evil.near")).rejects.toThrow(/did not match/);
  });
  it("a key for another contract proves nothing, even for a guest", async () => {
    permission = { FunctionCall: { receiver_id: "other.near", method_names: [] } };
    await expect(sign("bun-1.guests.kibble.near")).rejects.toThrow(/did not match/);
  });
  it("a full-access key proves any account", async () => {
    permission = "FullAccess";
    await expect(sign("alice.near")).resolves.toBeTruthy();
  });
});

describe("is_owner in requireOwner", () => {
  beforeEach(() => {
    views = 0;
    viewFails = false;
  });
  it("re-checks a yes on every call, so a sale takes effect at once", async () => {
    owner = "seller.near";
    const t = issueToken({ petId: "*", accountId: "seller.near", kind: "account", exp: Date.now() + 60_000 });
    await expect(requireOwner(t, "11")).resolves.toBeTruthy();
    await expect(requireOwner(t, "11")).resolves.toBeTruthy();
    expect(views).toBe(2);
    owner = "buyer.near"; // sold
    await expect(requireOwner(t, "11")).rejects.toThrow(/no longer owns/);
  });
  it("remembers a no for a minute", async () => {
    owner = "someone.near";
    const t = issueToken({ petId: "*", accountId: "knocker.near", kind: "account", exp: Date.now() + 60_000 });
    await expect(requireOwner(t, "12")).rejects.toThrow(/no longer owns/);
    await expect(requireOwner(t, "12")).rejects.toThrow(/no longer owns/);
    expect(views).toBe(1);
  });
  it("a failed view refuses but isn't remembered as a no", async () => {
    owner = "o.near";
    const t = issueToken({ petId: "*", accountId: "o.near", kind: "account", exp: Date.now() + 60_000 });
    viewFails = true;
    await expect(requireOwner(t, "13")).rejects.toThrow();
    viewFails = false;
    await expect(requireOwner(t, "13")).resolves.toBeTruthy();
  });
});
