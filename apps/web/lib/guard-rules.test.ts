import { describe, expect, it } from "vitest";
import { NO_CHANGE, buyProblem, dressProblem, duelIdFromOutcome, ipGroup, orderNeedsReview, prizeAction, prizeStep, retryGate, wearProblem } from "./guard-rules";

const MIN = 60_000;

describe("ipGroup", () => {
  it("keeps IPv4 as it is, mapped or not", () => {
    expect(ipGroup("203.0.113.7")).toBe("203.0.113.7");
    expect(ipGroup("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
  it("groups IPv6 by its /64", () => {
    expect(ipGroup("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipGroup("2001:DB8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(ipGroup("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipGroup("[2001:db8:0001:0002::9]")).toBe("2001:db8:1:2::/64");
  });
  it("leaves anything else alone", () => {
    expect(ipGroup("local")).toBe("local");
  });
});

describe("retryGate", () => {
  it("lets the first try through and caps attempts", () => {
    expect(retryGate(0, 0, 0).ok).toBe(true);
    expect(retryGate(3, 0, 10 * MIN)).toEqual({ ok: false, waitMs: 0, spent: true });
  });
  it("backs off 1, 2, 4 minutes", () => {
    expect(retryGate(1, 0, 30_000).ok).toBe(false);
    expect(retryGate(1, 0, MIN).ok).toBe(true);
    expect(retryGate(2, 0, MIN).ok).toBe(false);
    expect(retryGate(2, 0, 2 * MIN).ok).toBe(true);
  });
});

describe("prizeAction", () => {
  const now = 100 * MIN;
  it("never pays twice", () => {
    expect(prizeAction({ state: "paid", at: 0 }, 1, now)).toBe("done");
    expect(prizeAction({ state: "paying", at: now - MIN, titlesBefore: 0 }, 0, now)).toBe("wait");
    expect(prizeAction({ state: "paying", at: 0, titlesBefore: 0 }, 1, now)).toBe("mark-paid");
    expect(prizeAction({ state: "failed", at: 0, titlesBefore: 2 }, 3, now)).toBe("mark-paid");
  });
  it("pays again only when the chain shows no prize", () => {
    expect(prizeAction({ state: "failed", at: 0, titlesBefore: 2 }, 2, now)).toBe("pay");
    expect(prizeAction({ state: "failed", at: now - 10 * MIN, titlesBefore: 2 }, 2, now)).toBe("wait");
  });
  it("asks a person when it can't tell", () => {
    expect(prizeAction({ state: "paying", at: 0 }, 1, now)).toBe("review");
    expect(prizeAction({ state: "failed", at: 0, titlesBefore: 1 }, null, now)).toBe("review");
  });
});

describe("duelIdFromOutcome", () => {
  it("reads the id from the callback's log", () => {
    expect(duelIdFromOutcome({ receipts_outcome: [{ outcome: { logs: [] } }, { outcome: { logs: ["duel 42 open"] } }] })).toEqual({ id: 42, dropped: false });
    expect(duelIdFromOutcome({ receipts_outcome: [{ outcome: { logs: ["duel 42 dropped: challenger stake not locked"] } }] })).toEqual({ id: null, dropped: true });
    expect(duelIdFromOutcome(undefined)).toEqual({ id: null, dropped: false });
  });
});

describe("orderNeedsReview", () => {
  it("counts review and stale paid orders", () => {
    expect(orderNeedsReview({ status: "review", at: 0 }, 0)).toBe(true);
    expect(orderNeedsReview({ status: "paid", at: 0, paidAt: 10 * MIN }, 12 * MIN)).toBe(false);
    expect(orderNeedsReview({ status: "paid", at: 0, paidAt: 10 * MIN }, 16 * MIN)).toBe(true);
    expect(orderNeedsReview({ status: "delivered", at: 0 }, 60 * MIN)).toBe(false);
  });
});

describe("looks checks", () => {
  const looks = { owned: ["beanie-red", "lawn"], worn: { room: "lawn" }, titles: 0 };
  const hat = { kind: "outfit", slot: "head", price: "20000000000000000000000", until: null, champions_only: false };
  const pet = { mood: "content", balance: "50000000000000000000000" };
  it("wear refuses what would fail and skips what changes nothing", () => {
    expect(wearProblem(looks, "head", "crown", hat)).toBe("Buy it first");
    expect(wearProblem(looks, "neck", "beanie-red", hat)).toBe("That look goes in another slot");
    expect(wearProblem(looks, "room", "lawn", { ...hat, slot: "room" })).toBe(NO_CHANGE);
    expect(wearProblem(looks, "head", null, null)).toBe(NO_CHANGE);
    expect(wearProblem(looks, "head", "beanie-red", hat)).toBeNull();
    expect(wearProblem(looks, "room", null, null)).toBeNull();
  });
  it("buy refuses owned, champion-only and unaffordable looks", () => {
    expect(buyProblem("beanie-red", hat, looks, pet, 0)).toBe("Already owned");
    expect(buyProblem("crown", { ...hat, champions_only: true }, looks, pet, 0)).toBe("Only for Sunday champions");
    expect(buyProblem("crown", { ...hat, price: "60000000000000000000000" }, looks, pet, 0)).toBe("Not enough kibble in the bowl for that");
    expect(buyProblem("crown", hat, looks, { ...pet, mood: "asleep" }, 0)).toBe("Pet is asleep");
    expect(buyProblem("crown", { ...hat, until: "1000000" }, looks, pet, 2)).toBe("That look has left the shop");
    expect(buyProblem("crown", null, looks, pet, 0)).toBe("No such look");
    expect(buyProblem("crown", hat, looks, pet, 0)).toBeNull();
    expect(buyProblem("rename", { ...hat, kind: "rename", slot: null }, { ...looks, owned: ["rename"] }, pet, 0)).toBeNull();
  });
  it("dress refuses a no-op and what the bowl can't pay", () => {
    const items = [{ slug: "beanie", slot: "head", price: "20000000000000000000000" }, { slug: "scarf", slot: "neck", price: "20000000000000000000000" }, { slug: "bow", slot: "neck", price: "15000000000000000000000" }];
    const p = { ...pet, outfit: ["beanie"], wardrobe: ["beanie"] };
    expect(dressProblem(["beanie"], items, p)).toBe(NO_CHANGE);
    expect(dressProblem(["beanie"], items, { ...p, looks: [["head", "pumpkin"]] })).toBeNull();
    expect(dressProblem(["scarf", "bow"], items, p)).toBe("One thing per slot: head, neck or face");
    expect(dressProblem(["cape"], items, p)).toBe("No such item");
    expect(dressProblem(["beanie", "scarf"], items, { ...p, balance: "10000000000000000000000" })).toBe("Not enough kibble in the bowl for that");
    expect(dressProblem(["beanie", "scarf"], items, p)).toBeNull();
  });
});

describe("prizeStep (the prize follows the chain)", () => {
  const now = 1_000_000_000;
  const MIN = 60_000;
  const chain = (over: Partial<Parameters<typeof prizeStep>[1]> = {}) => ({ status: "resolved" as const, winner: "5", awardedTo: null, titlesNow: 0, ...over });
  it("waits while the Odds market is not final", () => {
    expect(prizeStep({ state: "waiting", at: 0, marketId: "7" }, chain({ status: "open", winner: null }), now)).toBe("wait");
  });
  it("pays a final market's winner once, and notes a prize already paid", () => {
    expect(prizeStep({ state: "waiting", at: 0, marketId: "7" }, chain(), now)).toBe("pay");
    expect(prizeStep({ state: "paying", at: now - MIN, marketId: "7" }, chain(), now)).toBe("wait");
    expect(prizeStep({ state: "failed", at: now - MIN, marketId: "7" }, chain(), now)).toBe("pay");
    expect(prizeStep({ state: "paying", at: 0, marketId: "7" }, chain({ awardedTo: "5" }), now)).toBe("mark-paid");
    expect(prizeStep({ state: "paid", at: 0 }, chain(), now)).toBe("done");
  });
  it("gives no prize for a void market", () => {
    expect(prizeStep({ state: "waiting", at: 0, marketId: "7" }, chain({ status: "void", winner: null }), now)).toBe("no-prize");
  });
  it("falls back on the titles when the contract can't say", () => {
    expect(prizeStep({ state: "failed", at: 0, titlesBefore: 1, marketId: "7" }, chain({ awardedTo: undefined, titlesNow: 2 }), now)).toBe("mark-paid");
    expect(prizeStep({ state: "failed", at: 0, titlesBefore: 1, marketId: "7" }, chain({ awardedTo: undefined, titlesNow: 1 }), now)).toBe("pay");
    expect(prizeStep({ state: "failed", at: 0, marketId: "7" }, chain({ awardedTo: undefined }), now)).toBe("review");
  });
});
