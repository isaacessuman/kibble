import { describe, expect, it, vi } from "vitest";

/* 5 Nov scan: a pool too full for a market's planned stake opens it shallower, at what fits under every
   cap the contract checks (contracts/odds open_market), instead of skipping it. And a Sunday's bracket
   order read strictly: a failed read throws, only a missing view means "no order". */

// the chain's answer to a view, set per test (a plain function, not a spy)
const V = vi.hoisted(() => ({ answer: (async () => null) as () => Promise<unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("./near", () => ({
  ARENA: "arena.kibble.near", NETWORK: "mainnet", forget: () => undefined,
  cached: <T,>(_k: string, _t: number, load: () => Promise<T>) => load(),
  near: () => ({ view: () => V.answer() }),
}));
import { MIN_STAKE_NEAR, STORAGE_ALLOWANCE_NEAR, bracketOrderOf, fitB, poolRoom, reserveOf, stakedToday } from "./odds";

const Y = (near: number) => (BigInt(Math.round(near * 1e6)) * 10n ** 18n).toString();
const B = (near: number) => BigInt(Math.round(near * 1e6)) * 10n ** 18n;
// the contract's own checks, in NEAR, exactly as open_market makes them
const contractTakes = (bk: { pool: number; reserved: number }, today: number, reserve: number) => {
  const value = bk.pool + bk.reserved;
  return reserve >= MIN_STAKE_NEAR && reserve <= bk.pool && reserve * 10 <= value * 4 && (bk.reserved + reserve) * 10 <= value * 9 && (today + reserve) <= value * 4;
};

// the pool on 5 Nov: 11.22 NEAR, 9.64 reserved (season 2.48, Sunday W45 5.14, riddle markets 48 and 49)
const live = { pool: 11.22 - 9.64, reserved: 9.64 };
const liveBook = { pool: Y(live.pool), reserved: Y(live.reserved) };
const yesNo = [400_000, 600_000];

/** the storage a market books at its open (lib/odds.ts STORAGE_ALLOWANCE_NEAR) */
const S = STORAGE_ALLOWANCE_NEAR;

describe("the room under the caps", () => {
  it("is the 90% cap's 0.46 NEAR on 5 Nov", () => {
    // the room leaves the market's own storage (STORAGE_ALLOWANCE_NEAR, 5 Nov upgrade) out of the value
    expect(poolRoom(liveBook, 2.02)).toBeCloseTo(0.9 * (11.22 - S) - 9.64, 6);
  });
  it("is the tightest of free pool, 40% per market, 90% in all and four times the value a day", () => {
    expect(poolRoom({ pool: Y(1), reserved: Y(0) }, 0)).toBeCloseTo(0.4 * (1 - S), 6); // 40% of a 1 NEAR pool, less storage
    expect(poolRoom({ pool: Y(10), reserved: Y(0) }, 39.5)).toBeCloseTo(4 * (10 - S) - 39.5, 6); // the day's cap
    expect(poolRoom({ pool: Y(10), reserved: Y(0) }, null)).toBeCloseTo(0.4 * (10 - S), 6); // unread: left to the contract
    expect(poolRoom({ pool: Y(1), reserved: Y(9.5) }, 0)).toBe(0); // over 90% already
  });
  it("counts only markets opened this UTC day, at what they reserve", () => {
    const now = Date.UTC(2026, 10, 5, 12);
    const at = (ms: number) => (BigInt(ms) * 1_000_000n).toString();
    const list = [
      { created_at: at(Date.UTC(2026, 10, 5, 0, 1)), max_house_loss: Y(1.01) },
      { created_at: at(Date.UTC(2026, 10, 5, 11)), max_house_loss: Y(0.69) },
      { created_at: at(Date.UTC(2026, 10, 4, 23, 59)), max_house_loss: Y(5.14) },
    ];
    expect(stakedToday(list, now)).toBeCloseTo(1.7, 6);
  });
});

describe("fitting a market to the room", () => {
  it("keeps b when the planned stake fits", () => {
    const b = B(1);
    expect(fitB(b, 2, yesNo, 5)).toBe(b);
  });
  it("shrinks the third riddle market of 5 Nov to the 0.46 NEAR left, inside every cap", () => {
    const room = poolRoom(liveBook, 2.02);
    const b = B(1.01 / Math.log(1 / 0.4)); // a riddle market planned at about 1.01 NEAR
    expect(reserveOf(b, 2, yesNo)).toBeGreaterThan(room);
    const fit = fitB(b, 2, yesNo, room)!;
    expect(fit).toBeLessThan(b);
    const stake = reserveOf(fit, 2, yesNo);
    expect(stake).toBeLessThanOrEqual(room);
    expect(stake).toBeGreaterThan(0.99 * room - 0.001);
    expect(contractTakes(live, 2.02, stake)).toBe(true);
  });
  it("fits a three-way duel market at measured odds the same way", () => {
    const ppm = [450_000, 450_000, 100_000];
    const fit = fitB(B(0.6), 3, ppm, 0.3)!;
    const stake = reserveOf(fit, 3, ppm);
    expect(stake).toBeLessThanOrEqual(0.3);
    expect(stake).toBeGreaterThanOrEqual(MIN_STAKE_NEAR);
    // the contract's tilt is b·ln(p_i/p_min) and its reserve C(tilt) = b·ln Σ exp(tilt/b)
    const bn = Number(fit / 10n ** 18n) / 1e6, min = Math.min(...ppm);
    const c = bn * Math.log(ppm.map((p) => Math.exp(Math.log(p / min))).reduce((x, y) => x + y, 0));
    expect(c).toBeLessThanOrEqual(stake);
  });
  it("uses b·ln n at even odds", () => {
    const fit = fitB(B(1), 2, undefined, 0.2)!;
    expect(reserveOf(fit, 2)).toBeLessThanOrEqual(0.2);
    expect(Number(fit / 10n ** 18n) / 1e6).toBeCloseTo((0.2 * 0.995) / Math.log(2), 3);
  });
  it("refuses a room under the contract's least stake (0.05 NEAR), so the market is skipped", () => {
    expect(fitB(B(1), 2, yesNo, 0.05)).toBeNull();
    expect(fitB(B(1), 2, yesNo, 0.03)).toBeNull();
    expect(fitB(B(1), 2, yesNo, 0)).toBeNull();
    const just = fitB(B(1), 2, yesNo, 0.052)!;
    expect(reserveOf(just, 2, yesNo)).toBeGreaterThanOrEqual(MIN_STAKE_NEAR);
  });
  it("fits a Showtime market to half the room, so the stake·2 check holds", () => {
    const room = 0.46;
    const fit = fitB(B(1), 2, yesNo, room / 2)!;
    expect(2 * reserveOf(fit, 2, yesNo)).toBeLessThanOrEqual(room);
  });
});

describe("a Sunday's bracket order", () => {
  it("is the chain's order when it answers", async () => {
    V.answer = async () => [2, 0, 1, 3];
    expect(await bracketOrderOf("50", true)).toEqual([2, 0, 1, 3]);
  });
  it("throws on a failed read when strict, never null", async () => {
    V.answer = async () => { throw new Error("429 Too Many Requests"); };
    await expect(bracketOrderOf("50", true)).rejects.toThrow(/429/);
    expect(await bracketOrderOf("50")).toBeNull(); // pages read it loosely
  });
  it("is null only when the contract has no such view (before upgrade 13)", async () => {
    V.answer = async () => { throw new Error("MethodNotFound"); };
    expect(await bracketOrderOf("50", true)).toBeNull();
  });
});
