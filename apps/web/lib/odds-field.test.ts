import { describe, expect, it } from "vitest";
import { BARRED_CAP, fitBarred } from "./odds-field";

const house = ["players.kibble.near", "relayer.kibble.near", "brain.kibble.near"];

describe("a season field fits the contract's barred list", () => {
  it("keeps the whole field when its owners fit", () => {
    const ranked = Array.from({ length: 16 }, (_, i) => ({ id: String(i + 1), owner: `o${i % 5}.near` }));
    expect(fitBarred(ranked, house)).toHaveLength(16);
  });
  it("drops the lowest-ranked pets whose owners would add new names", () => {
    // 16 pets, 16 different owners: with the 3 house accounts only 13 owners fit
    const ranked = Array.from({ length: 16 }, (_, i) => ({ id: String(i + 1), owner: `o${i}.near` }));
    const kept = fitBarred(ranked, house);
    expect(kept).toEqual(ranked.slice(0, BARRED_CAP - house.length).map((p) => p.id));
    expect(new Set([...house, ...kept.map((id) => ranked.find((p) => p.id === id)!.owner)]).size).toBe(BARRED_CAP);
  });
  it("still keeps a lower pet whose owner is already barred", () => {
    const ranked = [
      ...Array.from({ length: 13 }, (_, i) => ({ id: String(i + 1), owner: `o${i}.near` })),
      { id: "14", owner: "new.near" },
      { id: "15", owner: "o2.near" },
      { id: "16", owner: "players.kibble.near" },
    ];
    expect(fitBarred(ranked, house)).toEqual([...Array.from({ length: 13 }, (_, i) => String(i + 1)), "15", "16"]);
  });
});
