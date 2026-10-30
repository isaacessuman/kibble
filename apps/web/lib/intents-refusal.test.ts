import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { quoteRefusal } from "./intents";

describe("1-Click refusals in a player's words", () => {
  it("names a temporary per-chain minimum and a chain that takes small feeds", () => {
    expect(quoteRefusal("Temporary swap limits: minimum swap amount is $1,000")).toBe(
      "This chain needs at least $1,000 per swap for now (a temporary 1-Click limit). USDC on Base or Solana works from about $1.",
    );
  });
  it("passes any other message through", () => {
    expect(quoteRefusal("Amount is too low for bridge, try at least 8300")).toBe("Amount is too low for bridge, try at least 8300");
    expect(quoteRefusal(undefined)).toBeUndefined();
  });
});
