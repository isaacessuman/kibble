import { describe, expect, it } from "vitest";
import { microShares, prices, sharesFor } from "./odds-math";

// market #22 (W44) as it opened on 28 Oct: tilt_of in micro-shares, b 1.647 NEAR, no trades yet
const tilt = ["0", "1720303", "4820542", "0", "4493863", "0", "2535498", "686090", "0", "0", "0", "0"];
const q = tilt.map(microShares), b = 1.646999;

describe("a tilted market's preview", () => {
  it("reads the tilt in micro-shares, so the prices match the contract's", () => {
    const p = prices(q, b);
    expect(p[2]).toBeCloseTo(0.373, 2); // Judge
    expect(p[11]).toBeCloseTo(0.02, 3); // Crumpet
  });
  it("pays far more for a long shot than for the favourite", () => {
    const spend = 0.1 * 0.94; // after a fee of about 6% at most
    const longShot = sharesFor(q, b, 11, spend), favourite = sharesFor(q, b, 2, spend);
    expect(longShot).toBeGreaterThan(1.5); // a 2% pet: about 2 NEAR if it wins
    expect(favourite).toBeLessThan(0.3); // a 37% pet: about 0.25 NEAR if it wins
  });
});
