import { describe, expect, it } from "vitest";
import { claimMatches, newClaim } from "./claim-code";

describe("claim codes bind a payment to its payer", () => {
  it("opens with the right secret only", async () => {
    const c = await newClaim();
    expect(c.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(c.code).toMatch(/^[0-9a-f]{64}$/);
    expect(await claimMatches({ claim: c.code }, c.secret)).toBe(true);
    const other = await newClaim();
    expect(await claimMatches({ claim: c.code }, other.secret)).toBe(false);
  });
  it("refuses a payment with no code, a malformed code, or no secret", async () => {
    const c = await newClaim();
    expect(await claimMatches({}, c.secret)).toBe(false);
    expect(await claimMatches({ claim: "abc" }, c.secret)).toBe(false);
    expect(await claimMatches({ claim: c.code }, undefined)).toBe(false);
    expect(await claimMatches({ claim: c.code }, c.code)).toBe(false);
  });
});
