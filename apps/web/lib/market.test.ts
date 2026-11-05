import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./arena", () => ({ listings: async () => [] }));
vi.mock("./near", () => ({ getPetsPage: async () => [], getTotalPets: async () => 0, near: () => ({ view: async () => [] }), PETS: "pets.kibble.near" }));
vi.mock("./elo", () => ({ eloTable: async () => null, unrated: () => ({}) }));

const pet = (rare: string) => ({ id: "1", species: "cat", level: 3, duel_wins: 1, age_days: 4, rare_trait: rare }) as never;

describe("the market's offers", () => {
  it("are open only before expires_at, which is block time in nanoseconds", async () => {
    const { openOffer } = await import("./market");
    const now = 1_762_300_000_000; // ms
    const ns = (ms: number) => (BigInt(ms) * 1_000_000n).toString();
    expect(openOffer({ expires_at: ns(now + 1) }, now)).toBe(true);
    expect(openOffer({ expires_at: ns(now) }, now)).toBe(false);
    expect(openOffer({ expires_at: ns(now - 86_400_000) }, now)).toBe(false);
  });

  it("match on rare_trait both ways, like the contract", async () => {
    const { matches } = await import("./market");
    expect(matches({ rare_trait: true }, pet("crown"))).toBe(true);
    expect(matches({ rare_trait: true }, pet("none"))).toBe(false);
    expect(matches({ rare_trait: false }, pet("crown"))).toBe(false);
    expect(matches({ rare_trait: false }, pet("none"))).toBe(true);
    expect(matches({ rare_trait: null }, pet("halo"))).toBe(true);
  });
});
