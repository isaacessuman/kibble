import { describe, expect, it } from "vitest";
import { savingsRefusal, wantsAnotherTick, type SavingsRun } from "./savings-pages";

const run = (stage: SavingsRun["stage"]): SavingsRun => ({ stage, cursor: 0, of: 400, planned: 0, jars_frozen: stage === "Weighing" || stage === "Planning", to_pay: "0", started_at: 0 });

describe("savings pages", () => {
  it("keeps ticking while jars are weighed, planned or paid", () => {
    expect(wantsAnotherTick(run("Weighing"), false)).toBe(true);
    expect(wantsAnotherTick(run("Planning"), false)).toBe(true);
    expect(wantsAnotherTick(run("Paying"), false)).toBe(true);
  });
  it("stops while the pool holds the cycle, with nothing running, or with a promise in flight", () => {
    expect(wantsAnotherTick(run("Waiting"), false)).toBe(false);
    expect(wantsAnotherTick(null, false)).toBe(false);
    expect(wantsAnotherTick(run("Paying"), true)).toBe(false);
  });
  it("puts the count's refusal in plain words", () => {
    expect(savingsRefusal(new Error("Smart contract panicked: The savings jars are being counted for this cycle's payout; try again in a few minutes"))).toMatch(/being counted/);
    expect(savingsRefusal(new Error("User rejected the request"))).toBeNull();
  });
});
