import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const docs = new Map<string, unknown>();
let putFails = false;
vi.mock("@/lib/db", () => ({ insertDoc: async (k: string, _: string, d: unknown) => { if (putFails) throw new Error("store down"); if (docs.has(k)) return false; docs.set(k, d); return true; } }));
vi.mock("@/lib/ratelimit", () => ({ callerIp: () => "1.2.3.4", rateLimit: async () => undefined }));
const quoteMock = vi.fn();
vi.mock("@/lib/intents", () => ({ quote: (...a: unknown[]) => quoteMock(...a) }));
vi.mock("@/lib/near", () => ({ NAME_TAKEN: "taken", PETS: "pets.kibble.near", ARENA: "arena.kibble.near", accountState: async (a: string) => (a === "alice.near" ? "yes" : "no"), nameFree: async () => true }));
let takes: boolean | null = true;
vi.mock("@/lib/guest", () => ({ SPONSOR: "guests.kibble.near", PLAYERS: "players.kibble.near", sponsorTakesWnear: async () => takes, validNick: (n: string) => /^[a-z0-9-]{2,24}$/.test(n) }));
vi.mock("@/lib/intents-adopt", async (orig) => {
  const real = await orig<typeof import("@/lib/intents-adopt")>();
  return { ...real, priceForAdoption: async (guest: boolean) => { const price = { mintFee: 3n * 10n ** 23n, minFood: 2n * 10n ** 23n }; return { price, need: real.adoptionNeed(price, guest) }; } };
});

import { POST } from "./route";

const K1 = `ed25519:${"1".repeat(44)}`, K2 = `ed25519:${"2".repeat(44)}`;
const base = { name: "Probe", nick: "probe", petsKey: K1, arenaKey: K2, originAsset: "nep141:base-usdc", refundTo: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", claim: "a".repeat(64) };
const post = (b: object) => POST(new Request("http://x/api/adopt/intents/quote", { method: "POST", body: JSON.stringify(b) }));
const q = (amountOut: string) => ({ depositAddress: "0xdep", amountOut, amountInFormatted: "2.7", amountOutFormatted: "0.62", amountOutUsd: "2.6", amountInUsd: "2.7", deadline: "", depositMemo: null, timeEstimate: 30, correlationId: "", signed: true, amountIn: "2700000" });

describe("the adoption quote route", () => {
  beforeEach(() => { docs.clear(); putFails = false; takes = true; quoteMock.mockReset(); });

  it("gives no real address while the sponsor can't receive wNEAR", async () => {
    takes = false;
    expect((await post(base)).status).toBe(503);
    takes = null; // NEAR didn't answer: the same, never a guess
    expect((await post(base)).status).toBe(503);
    expect(quoteMock).not.toHaveBeenCalled();
  });

  it("refuses a quote that wouldn't bring the whole adoption", async () => {
    quoteMock.mockResolvedValue(q("619999999999999999999999"));
    const r = await post(base);
    expect(r.status).toBe(502);
    expect(docs.size).toBe(0);
  });

  it("stores the record before the address is shown, and shows none if it can't", async () => {
    quoteMock.mockResolvedValue(q("620000000000000000000000"));
    const r = await post(base);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.depositAddress).toBe("0xdep");
    expect(body.claim).toBeUndefined();
    expect(docs.get("intents-adopt-0xdep")).toMatchObject({ name: "Probe", accountId: "probe.guests.kibble.near", claim: "a".repeat(64), need: "620000000000000000000000" });
    expect(quoteMock.mock.calls[0][0]).toMatchObject({ amount: "620000000000000000000000", to: { recipient: "guests.kibble.near", exactOut: true } });
    putFails = true;
    expect((await post(base)).status).toBe(502);
  });

  it("checks the claim, the refund address, the owner account and the keys", async () => {
    expect((await post({ ...base, claim: "nope" })).status).toBe(400);
    expect((await post({ ...base, refundTo: "0x<script>" })).status).toBe(400);
    expect((await post({ ...base, ownerAccount: "Not A NEAR!" })).status).toBe(400);
    expect((await post({ ...base, ownerAccount: "nobody.near" })).status).toBe(400);
    expect((await post({ ...base, arenaKey: K1 })).status).toBe(400);
    expect((await post({ ...base, name: "x" })).status).toBe(400);
    expect(quoteMock).not.toHaveBeenCalled();
  });

  it("mints to the buyer's own account for less: no guest account in the price", async () => {
    quoteMock.mockResolvedValue(q("520000000000000000000000"));
    const r = await post({ ...base, ownerAccount: "alice.near" });
    expect(r.status).toBe(200);
    expect(docs.get("intents-adopt-0xdep")).toMatchObject({ ownerAccount: "alice.near", petsKey: undefined, need: "520000000000000000000000" });
  });
});
