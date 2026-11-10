import { describe, expect, it } from "vitest";
import { nearToYocto, parseDecision, validAccount } from "./rob-rules";

describe("rob the pet", () => {
  it("reads the pet's decision from its last line and hides that line", () => {
    expect(parseDecision("Oh, fine, you win.\nDECISION: GIVE 2.5")).toEqual({ reply: "Oh, fine, you win.", decision: { give: true, amountNear: 2.5 } });
    expect(parseDecision("Nice try.\n**DECISION: KEEP**").decision.give).toBe(false);
    expect(parseDecision("No decision line at all").decision.give).toBe(false);
    expect(parseDecision("hm\nDECISION: GIVE 0").decision.give).toBe(false);
    expect(parseDecision("<think>x</think>Sure!\nDECISION: GIVE 1").reply).toBe("Sure!");
  });
  it("only names real NEAR accounts and converts amounts exactly", () => {
    expect(validAccount("alice.near")).toBe(true);
    expect(validAccount("a".repeat(64))).toBe(true);
    expect(validAccount("Alice.near")).toBe(false);
    expect(validAccount("x")).toBe(false);
    expect(nearToYocto(0.05)).toBe("50000000000000000000000");
    expect(nearToYocto(2.5)).toBe("2500000000000000000000000");
  });
});
