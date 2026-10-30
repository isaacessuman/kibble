import { describe, expect, it } from "vitest";
import { coinProblem, fountainOf } from "./fountain";

const pet = (id: string, balance: string, last_active_at: number) => ({ id, balance, last_active_at });

describe("the fountain of wishes", () => {
  const town = [pet("1", "5000", 10), pet("2", "0", 300), pet("3", "0", 200), pet("4", "0", 400)];
  it("is for the pet asleep with an empty bowl the longest", () => {
    expect(fountainOf(town)?.id).toBe("3");
    expect(fountainOf([pet("1", "1", 1)])).toBeNull();
  });
  it("takes a coin only for that pet, as the town was before the coin", () => {
    expect(coinProblem("3", "9", town)).toBeNull();
    // an owner topping up their own (or any other) pet's bowl buys no wish
    expect(coinProblem("1", "9", town)).toMatch(/asleep at the fountain/);
    expect(coinProblem("2", "9", town)).toMatch(/asleep at the fountain/);
    expect(coinProblem("3", "9", [])).toMatch(/asleep at the fountain/);
  });
  it("won't let a pet wish on its own coin", () => {
    expect(coinProblem("3", "3", town)).toMatch(/its own bowl/);
  });
});
