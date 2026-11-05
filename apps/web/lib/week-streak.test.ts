import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./store", () => ({ loadMemory: vi.fn() }));
vi.mock("./db", () => ({ deleteDoc: vi.fn(), getDoc: vi.fn(), insertDoc: vi.fn(), putDoc: vi.fn() }));
vi.mock("./near", () => ({ PETS: "pets.test", brainForPets: vi.fn(), forget: vi.fn() }));

import { carriedStreak } from "./week";

/* The streak's start survives the memory forgetting its first days (5 Nov scan: a long streak seemed to
   start a day later every day, and each day was a fresh 3-day milestone). */
const DAY = 86_400_000;
const now = 20_000 * DAY + 3_600_000; // day 20000, 01:00 UTC

describe("carriedStreak", () => {
  it("counts from the memory alone without a run", () => {
    expect(carriedStreak({ streak: 3, today: true }, null, now)).toEqual({ start: 19998, end: 20000, streak: 3 });
    expect(carriedStreak({ streak: 0, today: false }, null, now)).toBeNull();
  });
  it("carries a run back to where it began when the memory lost its first days", () => {
    // the memory shows 3 days, but the run kept since day 19995 was active through yesterday
    expect(carriedStreak({ streak: 3, today: true }, { start: 19995, last: 19999 }, now)).toEqual({ start: 19995, end: 20000, streak: 6 });
  });
  it("starts a new streak after a gap", () => {
    // the last run ended on day 19990: the memory's streak from 19998 is a new one
    expect(carriedStreak({ streak: 3, today: true }, { start: 19985, last: 19990 }, now)).toEqual({ start: 19998, end: 20000, streak: 3 });
  });
  it("counts yesterday as the end when today has nothing yet", () => {
    expect(carriedStreak({ streak: 2, today: false }, { start: 19996, last: 19999 }, now)).toEqual({ start: 19996, end: 19999, streak: 4 });
  });
});
