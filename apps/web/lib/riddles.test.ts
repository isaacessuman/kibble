import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { isCorrect } from "./riddles";

const fire = { answer: "fire", accepted: ["flames", "a fire"] };

describe("isCorrect, strict (Odds riddle markets)", () => {
  it("takes the answer with a few words around it", () => {
    expect(isCorrect("It is fire!", fire, { strict: true })).toBe(true);
    expect(isCorrect("flames", fire, { strict: true })).toBe(true);
  });
  it("refuses an answer buried in a longer reply or a list of guesses", () => {
    expect(isCorrect("It's not fire, it's a shadow", fire, { strict: true })).toBe(false);
    expect(isCorrect("water, fire, earth or wind", fire, { strict: true })).toBe(false);
  });
  it("the loose rule, for practice races, still takes a short sentence", () => {
    expect(isCorrect("It's not fire, it's a shadow", fire)).toBe(true);
  });
});
