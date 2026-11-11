import { describe, expect, it } from "vitest";
import { parseErrand, planErrand, type Purse } from "./errand-plan";

const purse: Purse = { petName: "Pickle", bowlNear: 0.8, jarNear: 2.1, pocketUsdc: 5, owner: "isaac.near", isGuest: false, rate: 0.05, thoughtNear: 0.0012 };

describe("a sentence becomes an errand (2 Nov)", () => {
  it("reads save, top-up, cash-out, swap, gift and sunday", () => {
    expect(parseErrand("save half my kibble", purse)).toEqual({ kind: "save", args: { amount: 0.4 } });
    expect(parseErrand("Put 0.5 NEAR in the jar", purse)).toEqual({ kind: "save", args: { amount: 0.5 } });
    expect(parseErrand("top up the bowl from the jar", purse)).toEqual({ kind: "unsave", args: { amount: 1.05 } });
    expect(parseErrand("cash out 1 near to me", purse)).toEqual({ kind: "cashout", args: { amount: 1 } });
    expect(parseErrand("swap the pocket usdc into the bowl", purse)).toEqual({ kind: "pocket_swap", args: { amountUsdc: "5" } });
    expect(parseErrand("swap 2 usdc from your pocket", purse)).toEqual({ kind: "pocket_swap", args: { amountUsdc: "2" } });
    expect(parseErrand("feed Dozer 0.05", purse)).toEqual({ kind: "gift", args: { to: "dozer", amount: 0.05 } });
    expect(parseErrand("sit out sunday", purse)?.kind).toBe("sunday");
    expect(parseErrand("how are you today?", purse)).toBeNull();
  });
});

describe("the plan the owner signs", () => {
  it("saves with the contract's minimums and keeps thoughts in the bowl", () => {
    const p = planErrand("save", { amount: 0.4 }, purse);
    expect("error" in p).toBe(false);
    if ("error" in p) return;
    expect(p.call).toMatchObject({ method: "save", args: { amount: "400000000000000000000000" }, deposit: "1" });
    expect(p.rows.map(([k]) => k)).toEqual(["From", "Stays for thoughts", "Earns about", "Undo", "Signature"]);
    expect(p.facts).toMatch(/0\.4 NEAR goes from the bowl/);
    expect("error" in planErrand("save", { amount: 0.79 }, purse)).toBe(false);
    expect(planErrand("save", { amount: 0.9 }, purse)).toMatchObject({ error: expect.stringMatching(/up to 0\.79/) });
    expect(planErrand("save", { amount: 0.05 }, purse)).toMatchObject({ error: expect.stringMatching(/at least 0\.1/) });
    expect(planErrand("save", { amount: 0.5 }, { ...purse, jarNear: 0 })).toMatchObject({ error: expect.stringMatching(/starts at 1/) });
  });
  it("withdraws to the bowl or the wallet, never leaving a jar under 1 NEAR", () => {
    const toBowl = planErrand("unsave", { amount: 1 }, purse);
    if ("error" in toBowl) throw new Error(toBowl.error);
    expect(toBowl.call).toMatchObject({ method: "unsave", args: { to_wallet: false } });
    const toWallet = planErrand("cashout", { amount: 2.1 }, purse);
    if ("error" in toWallet) throw new Error(toWallet.error);
    expect(toWallet.call?.args).toMatchObject({ amount: "ALL", to_wallet: true });
    expect(toWallet.title).toContain("isaac.near");
    expect(planErrand("cashout", { amount: 1.5 }, purse)).toMatchObject({ error: expect.stringMatching(/at least 1 NEAR/) });
    expect(planErrand("cashout", { amount: 3 }, purse)).toMatchObject({ error: expect.stringMatching(/holds 2\.1/) });
  });
  it("a guest owner is told to link a wallet when the contract can't be read; a pocket swap is bounded", () => {
    expect(planErrand("save", { amount: 0.4 }, { ...purse, isGuest: true })).toMatchObject({ error: expect.stringMatching(/link a wallet/) });
    const swap = planErrand("pocket_swap", { amountUsdc: "2.5" }, purse);
    if ("error" in swap) throw new Error(swap.error);
    expect(swap.pocket).toEqual({ amountUsdc: "2.5" });
    expect(swap.call).toBeUndefined();
    expect(planErrand("pocket_swap", { amountUsdc: "9" }, purse)).toMatchObject({ error: expect.stringMatching(/holds 5/) });
    expect(planErrand("pocket_swap", { amountUsdc: "0.5" }, purse)).toMatchObject({ error: expect.stringMatching(/at least about 1/) });
    expect(planErrand("gift", { to: "dozer", amount: 0.05 }, purse)).toMatchObject({ error: expect.stringMatching(/read the pet's contract/) });
    // on v18: a guest saves with no deposit, never cashes out; a gift names the friend's pet id
    const g = planErrand("save", { amount: 0.4 }, { ...purse, isGuest: true, v18: true });
    if ("error" in g) throw new Error(g.error);
    expect(g.call?.deposit).toBe("0");
    expect(planErrand("cashout", { amount: 1 }, { ...purse, isGuest: true, v18: true })).toMatchObject({ error: expect.stringMatching(/can't cash out/) });
    const gift = planErrand("gift", { to: "dozer", toId: "10", toName: "Dozer", amount: 0.05 }, { ...purse, v18: true });
    if ("error" in gift) throw new Error(gift.error);
    expect(gift.call).toMatchObject({ method: "gift_from_bowl", args: { to_pet: "10", amount: "50000000000000000000000" } });
    expect(planErrand("gift", { to: "dozer", toId: "10", amount: 2 }, { ...purse, v18: true })).toMatchObject({ error: expect.stringMatching(/1 NEAR a day/) });
  });
});
