import { describe, expect, it } from "vitest";
import { sameAnswer } from "./duel-text";

describe("sameAnswer", () => {
  it("matches the same answer in other words", () => {
    expect(sameAnswer("I am a tailor.", "A tailor!")).toBe(true);
    expect(sameAnswer("I am a ton.", "I am a ton.")).toBe(true);
    expect(sameAnswer("It's an echo", "echo")).toBe(true);
  });
  it("keeps different answers apart", () => {
    expect(sameAnswer("I am a tailor.", "A tailor, of course! Pins and thread")).toBe(false);
    expect(sameAnswer("a river", "a road")).toBe(false);
  });
  it("needs both answers", () => {
    expect(sameAnswer("a river", null)).toBe(false);
    expect(sameAnswer("the", "a")).toBe(false);
  });
});
