import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./arena", () => ({ recentDuelTranscripts: async () => [] }));
import { DRAW_CEIL, DRAW_FLOOR, measuredDraw } from "./draw-rate";
import { duelOpening3 } from "./opening-odds";

/* The arena's results on 3 Nov: same-size pets drew 6 of 6, different sizes 2 of 7. */
const stats = { same: { draws: 6, duels: 6 }, mixed: { draws: 2, duels: 7 } };

describe("measured draw rate", () => {
  it("pulls a short record toward the model and keeps it in bounds", () => {
    expect(measuredDraw(stats, 1, 2, 0.36)).toBe(DRAW_CEIL); // (6 + 4·0.36)/10 = 0.744, capped at 0.7
    expect(measuredDraw(stats, 2, 8, 0.36)).toBeCloseTo((2 + 4 * 0.36) / 11, 6); // 0.313
    expect(measuredDraw({ same: { draws: 0, duels: 20 }, mixed: { draws: 0, duels: 0 } }, 1, 1, 0.3)).toBe(DRAW_FLOOR);
    expect(measuredDraw({ same: { draws: 0, duels: 0 }, mixed: { draws: 0, duels: 0 } }, 1, 1, 0.36)).toBeCloseTo(0.36, 6); // no record: the model
  });
  it("sets Draw's opening price and keeps the winners' split", () => {
    const plain = duelOpening3(1, 2);
    const fixed = duelOpening3(1, 2, undefined, (m) => measuredDraw(stats, 1, 2, m));
    expect(fixed[2]).toBeGreaterThan(plain[2]);
    expect(fixed[2] / 1_000_000).toBeCloseTo(0.7, 2);
    expect(fixed[0] + fixed[1] + fixed[2]).toBeGreaterThan(990_000);
    expect(fixed[0] / fixed[1]).toBeCloseTo(plain[0] / plain[1], 1);
  });
});

describe("personal duels (rule 4) are counted apart", () => {
  it("by brain size and personality, the model leading until some are played", () => {
    const stats = { same: { draws: 6, duels: 6 }, mixed: { draws: 2, duels: 7 }, personal: { same: { draws: 3, duels: 3 }, mixed: { draws: 0, duels: 6 } } };
    // a same-size pair with different personalities is "mixed" among personal duels
    expect(measuredDraw(stats, 1, 2, 0.3, { sameMind: false })).toBeCloseTo(Math.max(DRAW_FLOOR, (0 + 4 * 0.3) / 10), 6);
    expect(measuredDraw(stats, 1, 2, 0.3, { sameMind: true })).toBeCloseTo((3 + 4 * 0.3) / 7, 6);
    // no personal duels yet: the model
    expect(measuredDraw({ same: stats.same, mixed: stats.mixed }, 1, 1, 0.3, { sameMind: false })).toBeCloseTo(0.3, 6);
  });
});
