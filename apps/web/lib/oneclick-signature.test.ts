import { describe, expect, it } from "vitest";
import quotes from "./__fixtures__/oneclick-quotes.json";
import { quoteSigned } from "./oneclick-signature";

// two real 1-Click quotes (30 Oct 2026): a dry one, and a real one with its deposit address
describe("1-Click quote signatures", () => {
  it("accepts 1-Click's own quotes", () => {
    expect(quoteSigned(quotes.dry)).toBe(true);
    expect(quoteSigned(quotes.real)).toBe(true);
  });
  it("refuses a quote whose deposit address, recipient or amount changed", () => {
    expect(quoteSigned({ ...quotes.real, quote: { ...quotes.real.quote, depositAddress: "0x000000000000000000000000000000000000dEaD" } })).toBe(false);
    expect(quoteSigned({ ...quotes.real, quoteRequest: { ...quotes.real.quoteRequest, recipient: "attacker.near" } })).toBe(false);
    expect(quoteSigned({ ...quotes.dry, quote: { ...quotes.dry.quote, amountOut: "1" } })).toBe(false);
  });
  it("refuses a quote with no signature, or one signed by another key", () => {
    expect(quoteSigned({ ...quotes.real, signature: undefined })).toBe(false);
    expect(quoteSigned(quotes.real, "ed25519:11111111111111111111111111111111")).toBe(false);
  });
});
