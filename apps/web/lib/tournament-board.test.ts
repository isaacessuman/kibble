import { describe, expect, it } from "vitest";
import { board, currentSlot, seatsFromMatches, stillIn } from "./tournament-board";
import { slotPlan } from "./signed-rules";

const seats = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

describe("tournament board", () => {
  it("has the contract's slots for every field size", () => {
    for (let n = 2; n <= 16; n++) {
      const slots = board(seats(n), []).flatMap((r) => r.slots.map((s) => ({ round: s.round, index: s.index })));
      expect(slots).toEqual(slotPlan(n));
    }
  });
  it("names twelve pets' rounds and waits the odd pet to the end", () => {
    const r = board(seats(12), ["p0", "p2", "p4", "p6", "p8", "p10", "p0", "p4", "p8"]);
    expect(r.map((x) => x.name)).toEqual(["Round of 12", "Quarter-finals", "Semi-finals", "Final"]);
    expect(r[2].slots[0]).toMatchObject({ a: "p0", b: "p4" });
    expect(r[2].bye).toBe("p8");
    expect(r[3].slots[0]).toMatchObject({ a: null, b: "p8" });
    expect(currentSlot(r)).toMatchObject({ round: 3, a: "p0", b: "p4" });
    expect([...stillIn(seats(12), r)].sort()).toEqual(["p0", "p4", "p8"]);
  });
  it("ignores a winner that isn't in the pair", () => {
    expect(board(seats(4), ["p3"])[0].slots[0].winner).toBeNull();
  });
  it("reads the seats back from round 1", () => {
    expect(seatsFromMatches(["a", "b", "c"], [{ round: "1", a: "b", b: "a" }, { round: 2, a: "b", b: "c" }])).toEqual(["b", "a", "c"]);
  });
});
