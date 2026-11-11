import { describe, expect, it } from "vitest";
import { beatsOf, theatreOf } from "./theatre";

const base = {
  duelId: 111, settledAt: 1_700_000_000_000, tx: "HWZ",
  riddle: { text: "First riddle" }, answers: { a: "sundial", b: "sundial" },
  referee: { winner: "a" as const, reason: "Only Judge was right in round 2." },
  pets: { a: { name: "Judge" }, b: { name: "Paa Kofi" } },
};

describe("the arena's theatre", () => {
  it("plays every round a sudden-death duel kept, in order", () => {
    const d = theatreOf({ ...base, rounds: [
      { round: 1, riddle: { text: "First riddle" }, answers: { a: "sundial", b: "sundial" }, correct: { a: true, b: true }, reason: "both" },
      { round: 2, riddle: { text: "Second riddle" }, answers: { a: "spare tire", b: "umbrella" }, correct: { a: true, b: false }, reason: "a" },
    ] });
    expect(d.rounds.map((r) => r.riddle)).toEqual(["First riddle", "Second riddle"]);
    const beats = beatsOf(d);
    // riddle, thinking, two answers and the ruling for each round, then the result
    expect(beats).toHaveLength(11);
    expect(beats[3].say).toEqual({ a: null, b: "sundial" });
    expect(beats[9].tone).toEqual({ a: "right", b: "wrong" });
    expect(beats[4].caption).toContain("another riddle");
    expect(beats[9].caption).not.toContain("another riddle");
    expect(beats.at(-1)).toMatchObject({ end: true, caption: expect.stringContaining("Judge wins!") });
  });

  it("shows a one-round duel's ruling only when the record holds it", () => {
    const plain = beatsOf(theatreOf(base));
    expect(plain.some((b) => b.correct)).toBe(false);
    const signed = beatsOf(theatreOf({ ...base, signed: { decision: { correct: { a: true, b: false } } } }));
    expect(signed.find((b) => b.correct)?.say).toEqual({ a: "✓ right", b: "✗ wrong" });
  });

  it("calls a draw a draw", () => {
    const beats = beatsOf(theatreOf({ ...base, referee: { winner: "draw", reason: "" } }));
    expect(beats.at(-1)!.caption).toBe("A draw: both stakes go home");
  });

  it("gives every beat time to read, and none forever", () => {
    for (const b of beatsOf(theatreOf({ ...base, answers: { a: "x".repeat(2000), b: "y" } }))) { expect(b.ms).toBeGreaterThanOrEqual(1800); expect(b.ms).toBeLessThanOrEqual(9000); }
  });
});
