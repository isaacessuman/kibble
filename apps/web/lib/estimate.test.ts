import { describe, expect, it } from "vitest";
import bank from "@content/estimates.json";
import { closerOf, estimateLine, estimatePicks, guessOf, guessWords } from "./estimate";
import { duelPick } from "./duel-pools";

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
      ["Answer: ~5k km", 5_000_000n],
      ["Answer: 3.5K", 3_500_000n],
      ["Answer: 2 thousands", 2_000_000n],
      ["Answer: 1.2 millions", 1_200_000_000n],
      ["Answer: 5 kilometres", 5_000n],
      ["route x12 then 40", 40_000n],
      ["x12", null],
      ["5kg", 5_000n],
      ["Answer: 5103 km (my answer: a guess)", 5_103_000n],
      ["Answer: 900. Final answer: I'm not sure", 900_000n],
      ["my answer: hmm. Answer: none", null],
    ];
    for (const [text, want] of table) expect(guessOf(text), text).toBe(want);
    expect([guessWords(1_500n), guessWords(2_400_000_000n), guessWords(206_000n), guessWords(50n)]).toEqual(["1.5", "2,400,000", "206", "0.05"]);
  });

  it("gives it to the smaller proportional error, then any guess, then a draw", () => {
    const k = (x: number) => BigInt(x) * 1000n;
    const p = (t: number, g: number | null) => ({ truth: k(t), guess: g === null ? null : g === 0 ? 0n : k(g) });
    expect(closerOf(p(100, 120), p(5000, 5500))).toEqual({ winner: "b", by: "closer" });
    expect(closerOf(p(100, 50), p(100, 200))).toEqual({ winner: "draw", by: "tie" });
    expect(closerOf(p(100, 50), p(100, 190))).toEqual({ winner: "b", by: "closer" });
    expect(closerOf(p(344, 344), p(5103, 5000))).toEqual({ winner: "a", by: "closer" });
    expect(closerOf(p(344, null), p(5103, 90_000))).toEqual({ winner: "b", by: "only_guess" });
    expect(closerOf(p(344, 0), p(5103, 90_000))).toEqual({ winner: "b", by: "only_guess" });
    expect(closerOf({ truth: k(344), guess: 1n }, p(5103, null))).toEqual({ winner: "a", by: "only_guess" });
    expect(closerOf(p(344, null), p(5103, null))).toEqual({ winner: "draw", by: "tie" });
    const n = { a: "Maple", b: "Judge" };
    expect(estimateLine("a", n, p(5103, 4500), p(4712, 9000))).toBe("Tied in all 3 rounds; own estimates: Maple said 4,500 (it is 5,103), Judge said 9,000 (it is 4,712); Maple was closer.");
    expect(estimateLine("draw", n, p(100, 50), p(100, 200))).toBe("Tied in all 3 rounds; own estimates: Maple said 50 (it is 100), Judge said 200 (it is 100); just as close; a draw, stakes back.");
    for (let x = 0; x < 256; x++) {
      const seed = x.toString(16).padStart(2, "0").repeat(32);
      const { a, b } = estimatePicks(seed, 7);
      expect(a).toBe(duelPick(seed, 7));
      expect(a !== b && b < 7).toBe(true);
    }
    expect(estimatePicks("09".repeat(32), 1)).toEqual({ a: 0, b: 0 });
    // the arena's own vectors (contracts/arena/src/tests.rs)
    expect([estimatePicks("07".repeat(32), 1540), estimatePicks("ab".repeat(32), 1540), estimatePicks("00".repeat(32), 5)]).toEqual([{ a: 1102, b: 1222 }, { a: 1032, b: 793 }, { a: 3, b: 4 }]);
  });

  it("has a readable number for every question in the bank, and stable ids", () => {
    const qs = bank.questions;
    expect(qs.length).toBeGreaterThan(100);
    for (const q of qs) {
      // every truth a number above 0 (a 0 or unreadable one would leave the duel unsettleable)
      expect(guessOf(q.answer) ?? 0n, q.id).toBeGreaterThan(0n);
      expect(q.text.endsWith("Give one number."), q.id).toBe(true);
    }
    expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
  });
});
