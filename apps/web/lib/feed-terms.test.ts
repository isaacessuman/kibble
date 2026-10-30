import { describe, expect, it } from "vitest";
import { feedTierTerms } from "./feed-terms";

const near = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 18n;

describe("a paid session priced at the level before the feed", () => {
  it("gives the messages the visitor paid for when their feed lifted the pet from level 4 to 5", () => {
    // 10 messages at 0.002; after the feed the price is 0.003 and paidSession gave 6
    expect(feedTierTerms(near(0.02), 4, 5, 200)).toEqual({ messages: 10, paid: 0.003 });
    expect(feedTierTerms(near(0.1), 4, 5, 200)).toEqual({ messages: 50, paid: 0.003 });
  });
  it("leaves the price alone when the level didn't cross a tier", () => {
    expect(feedTierTerms(near(0.02), 3, 4, 200)).toBeNull();
    expect(feedTierTerms(near(0.02), 5, 5, 200)).toBeNull();
  });
  it("keeps the price after the feed when the old price wouldn't cover the bigger brain's thought", () => {
    // level 10 thinks at 0.003, and 0.003 less the 2% fee is short of it: the pet would pay the difference
    expect(feedTierTerms(near(0.03), 9, 10, 200)).toBeNull();
    // a fee high enough eats the margin at level 5 too
    expect(feedTierTerms(near(0.02), 4, 5, 1500)).toBeNull();
  });
});
