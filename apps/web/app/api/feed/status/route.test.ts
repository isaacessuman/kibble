import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const docs = new Map<string, Record<string, unknown>>();
vi.mock("@/lib/db", () => ({
  getDoc: async (k: string) => docs.get(k) ?? null,
  putDoc: async (k: string, _kind: string, v: Record<string, unknown>) => void docs.set(k, { ...v }),
  insertDoc: async (k: string, _kind: string, v: Record<string, unknown>) => (docs.has(k) ? false : (docs.set(k, { ...v }), true)),
  bumpDoc: async (k: string, _kind: string, f: string, by: number, b: { min?: number; max?: number } = {}) => {
    const next = Number(docs.get(k)?.[f] ?? 0) + by;
    if ((b.min !== undefined && next < b.min) || (b.max !== undefined && next > b.max)) return null;
    docs.set(k, { ...(docs.get(k) ?? {}), [f]: next });
    return next;
  },
}));
const pet = { level: 4 };
vi.mock("@/lib/near", () => ({
  PETS: "pets.kibble.near",
  cached: (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  getPetView: async () => ({ ...pet, name: "Pip" }),
  near: () => ({ view: async () => null }),
}));
vi.mock("@/lib/intents", () => ({ status: async () => ({ status: "SUCCESS", swapDetails: { amountOut: (2n * 10n ** 22n).toString(), amountOutFormatted: "0.02", amountInFormatted: "0.1" } }) }));
vi.mock("@/lib/store", () => ({ addEvent: async () => undefined }));
vi.mock("@/lib/claim-code", () => ({ claimMatches: async () => true }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: async () => undefined, callerIp: () => "1.2.3.4", validPetId: (id: string) => /^\d+$/.test(id) }));
process.env.SESSION_SECRET = "test-secret";
const { GET } = await import("./route");
const { spendMessage } = await import("@/lib/auth");

describe("a 1-Click feed's talk grant", () => {
  it("keeps the price paid, so a pet whose price rises later charges more credits a message", async () => {
    const dep = "0x1234567890abcdef1234567890abcdef12345678";
    docs.set(`intents-quote-${dep}`, { petId: "7", claim: "c".repeat(64) });
    const r = await GET(new Request(`https://playkibble.com/api/feed/status?depositAddress=${dep}`, { headers: { "x-claim": "s".repeat(64) } }));
    const body = (await r.json()) as { talk?: { token: string; messages: number } };
    expect(body.talk?.messages).toBe(10); // 0.02 NEAR at 0.002 a message (level 4)
    expect(docs.get(`talk-i${dep.slice(2, 16)}`)).toEqual({ remaining: 10, paid: 0.002 });
    // the pet reaches level 5 (0.003 a message): a message now takes two of the 0.002 credits
    pet.level = 5;
    await expect(spendMessage("7", body.talk!.token)).resolves.toMatchObject({ cost: 2, left: 8 });
  });
});
