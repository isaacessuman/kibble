import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { keepTicking } = await import("./savings");

describe("savings ticks follow the contract's own answer", () => {
  it("goes on through a count, a weighing and a plan, and stops when there is nothing to do", () => {
    for (const s of ["counting", "weighed 3 of 9 jars", "weighed all 1 of 1 jars", "planned 4 of 9 jars", "planned; nothing to unstake, paying", "paid 3 of 9 jars"]) expect(keepTicking(s)).toBe(true);
    for (const s of ["nothing to unstake yet", "paid", "paid 9 of 9 jars", "busy", "waiting for the pool", "the pool did not answer"]) expect(keepTicking(s)).toBe(false);
  });
});
