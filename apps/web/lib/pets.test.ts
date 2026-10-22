import { describe, expect, it } from "vitest";
import { kibbleFor, money, moodFor, renderFor } from "./pets";

/* The pure helpers every page leans on. The contract is the source of truth for the numbers:
   a full bar is 8 pieces, one piece per 1/32 NEAR, asleep at zero, hungry under three pieces. */

describe("moodFor", () => {
  it("is asleep at zero kibble whatever the visits", () => {
    expect(moodFor(0, 0)).toBe("asleep");
    expect(moodFor(0, 10)).toBe("asleep");
  });
  it("is sad after three days unvisited, before hunger is considered", () => {
    expect(moodFor(8, 3)).toBe("sad");
    expect(moodFor(1, 3)).toBe("sad");
  });
  it("is hungry under three pieces, content from three", () => {
    expect(moodFor(2)).toBe("hungry");
    expect(moodFor(3)).toBe("content");
    expect(moodFor(8)).toBe("content");
  });
});

describe("kibbleFor", () => {
  it("caps the bar at eight pieces and floors fractions", () => {
    expect(kibbleFor(0)).toBe(0);
    expect(kibbleFor(1000)).toBe(8);
    expect(kibbleFor(5 / 32 - 0.0001)).toBe(0); // just under one piece at $5 a NEAR
  });
});

describe("renderFor", () => {
  it("shows the trait only when content, the mood otherwise", () => {
    expect(renderFor({ species: "pup", mood: "content", trait: "crown" })).toBe("/pets/pup-crown.webp");
    expect(renderFor({ species: "pup", mood: "content", trait: null })).toBe("/pets/pup-fed.webp");
    expect(renderFor({ species: "cat", mood: "hungry", trait: "halo" })).toBe("/pets/cat-hungry.webp");
    expect(renderFor({ species: "blob", mood: "asleep", trait: null })).toBe("/pets/blob-asleep.webp");
  });
});

describe("money", () => {
  it("formats dollars to cents", () => {
    expect(money(0)).toBe("$0.00");
    expect(money(1.005)).toBe("$1.00");
    expect(money(12.3456)).toBe("$12.35");
  });
});
