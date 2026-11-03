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
