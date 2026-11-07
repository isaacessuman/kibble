import { describe, expect, it } from "vitest";
import bank from "@content/estimates.json";
import { closest, estimateLine, guessOf, guessWords } from "./estimate";

// the arena's own table (contracts/arena/src/tests.rs, the estimate round)
describe("the estimate round is the arena's", () => {
  it("reads the number on the answer line, else the last one", () => {
    const table: Array<[string, bigint | null]> = [
      ["I'd say about 5,895 metres!", 5_895_000n],
      ["Somewhere between 100 and 200, so 150.", 150_000n],
      ["Hmm, 1.5 million of them", 1_500_000_000n],
      ["Two thousand? No: 2 thousand exactly", 2_000_000n],
      ["pi is 3.14159", 3_141n],
      ["12,345,678 grains", 12_345_678_000n],
      ["1,23 is not a group", 23_000n],
      ["R2D2 has no number I trust", null],
      ["no idea at all", null],
      ["206", 206_000n],
      ["0.5", 500n],
      ["99999999999999999999999", null],
      ["Far, far away.\nAnswer: 5,100 km (3,169 miles)", 5_100_000n],
      ["I said 40 before. Answer: about 7.5 thousand", 7_500_000n],
      ["Answer: 12. No wait. answer: 30", 30_000n],
      ["Answer: a lot", null],
    ];
    for (const [text, want] of table) expect(guessOf(text), text).toBe(want);
    expect([guessWords(1_500n), guessWords(2_400_000_000n), guessWords(206_000n), guessWords(50n)]).toEqual(["1.5", "2,400,000", "206", "0.05"]);
  });

  it("gives it to the closer guess, then any guess, then the seed", () => {
    expect(closest(150_000n, 120_000n, 200_000n, true)).toEqual({ winner: "a", by: "closer" });
    expect(closest(150_000n, 90_000n, 200_000n, false)).toEqual({ winner: "b", by: "closer" });
    expect(closest(150_000n, 140_000n, 160_000n, true)).toEqual({ winner: "b", by: "seed" });
    expect(closest(150_000n, 150_000n, 150_000n, false)).toEqual({ winner: "a", by: "seed" });
    expect(closest(150_000n, null, 9_000_000n, false)).toEqual({ winner: "b", by: "only_guess" });
    expect(closest(150_000n, 1n, null, true)).toEqual({ winner: "a", by: "only_guess" });
    expect(closest(150_000n, null, null, true)).toEqual({ winner: "b", by: "seed" });
    const n = { a: "Maple", b: "Judge" };
    expect(estimateLine("a", "closer", n, { a: 120_000n, b: 200_000n }, 150_000n)).toBe("Tied in all 3 rounds; closest guess: Maple said 120, Judge said 200, the answer is 150; Maple wins.");
    expect(estimateLine("b", "seed", n, { a: 140_000n, b: 160_000n }, 150_000n)).toBe("Tied in all 3 rounds; closest guess: Maple said 140, Judge said 160, the answer is 150; an exact tie, so the draw picked Judge.");
    expect(estimateLine("b", "only_guess", n, { a: null, b: 1_000n }, 150_000n)).toBe("Tied in all 3 rounds; closest guess: Maple said no number, Judge said 1, the answer is 150; Judge wins.");
  });

  it("has a readable number for every question in the bank, and stable ids", () => {
    const qs = bank.questions;
    expect(qs.length).toBeGreaterThan(100);
    for (const q of qs) {
      expect(guessOf(q.answer), q.id).not.toBeNull();
      expect(q.text.endsWith("Give one number."), q.id).toBe(true);
    }
    expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
  });
});
