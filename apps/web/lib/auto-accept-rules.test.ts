import { describe, expect, it } from "vitest";
import { autoAcceptRefusal } from "./auto-accept-rules";

/* The arena's auto_accept checks (contracts/arena/src/tests.rs an_owners_rules_accept_for_them_within_the_limits). */
describe("auto-accept rules", () => {
  const duel = { id: 9, pet_a: "1", pet_b: "2", owner_a: "alice.near", stake: "10000000000000000000000", status: "open" };
  const rules = { owner: "bob.near", max_stake: "10000000000000000000000", max_level_gap: 2, enabled: true, deposit: "0" };
  it("accepts within the limits and says why not otherwise", () => {
    expect(autoAcceptRefusal(duel, rules, { a: 3, b: 5 }, 0)).toBeNull();
    expect(autoAcceptRefusal(duel, rules, { a: 3, b: 6 }, 0)).toBe("level gap above the limit");
    expect(autoAcceptRefusal({ ...duel, stake: "10000000000000000000001" }, rules, { a: 3, b: 3 }, 0)).toBe("stake above the limit");
    expect(autoAcceptRefusal(duel, { ...rules, enabled: false }, { a: 3, b: 3 }, 0)).toBe("rules off");
    expect(autoAcceptRefusal(duel, { ...rules, owner: "alice.near" }, { a: 3, b: 3 }, 0)).toBe("the same owner on both sides");
    expect(autoAcceptRefusal(duel, rules, { a: 3, b: 3 }, 3)).toBe("the pair duelled three times this week");
    expect(autoAcceptRefusal(duel, null, { a: 3, b: 3 }, 0)).toBe("no rules");
  });
});
