import { beforeEach, describe, expect, it, vi } from "vitest";

/* The Sunday prize after 1 Nov: XP only by default. The contract's award crowns the champion even for 0
   (its title), a pets contract from before that refuses 0 gets the XP now and the title later, and XP that
   fails to land is given again by the hourly pass, never twice. Store, chain and settings are fakes. */

const S = vi.hoisted(() => ({
  db: new Map<string, unknown>(),
  calls: [] as Array<{ method: string; args: Record<string, unknown> }>,
  awardedTo: null as string | null,
  takesZero: true,
  xpFails: 0,
  /** add_xp sends that land on chain but whose answer is lost (an RPC timeout after the block) */
  xpLostAnswers: 0,
  /** add_xp sends the contract refuses (the day's XP spent) */
  xpRefused: 0,
  xp: new Map<string, number>(),
  prize: "0",
}));

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({
  getDoc: async (k: string) => structuredClone(S.db.get(k) ?? null),
  putDoc: async (k: string, _kind: string, d: unknown) => { S.db.set(k, structuredClone(d)); },
  insertDoc: async (k: string, _kind: string, d: unknown) => (S.db.has(k) ? false : (S.db.set(k, structuredClone(d)), true)),
  deleteDoc: async (k: string) => { S.db.delete(k); },
  listPrefix: async (p: string) => [...S.db].filter(([k]) => k.startsWith(p)).map(([key, data]) => ({ key, data })),
  takeLease: async (k: string) => (S.db.has(k) ? false : (S.db.set(k, { owner: "me" }), "me")),
  renewLease: async () => true,
  releaseLease: async (k: string) => { S.db.delete(k); },
}));
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  brainForPets: () => ({
    call: async (_c: string, method: string, args: Record<string, unknown>) => {
      S.calls.push({ method, args });
      if (method === "add_xp" && S.xpFails > 0) { S.xpFails--; throw new Error("RPC timeout"); }
      if (method === "add_xp" && S.xpRefused > 0) { S.xpRefused--; throw new Error("Smart contract panicked: The brain's XP for this pet is spent today"); }
      if (method === "add_xp") {
        S.xp.set(String(args.pet_id), (S.xp.get(String(args.pet_id)) ?? 0) + Number(args.xp));
        if (S.xpLostAnswers > 0) { S.xpLostAnswers--; throw new Error("RPC timeout"); }
      }
      if (method === "award") {
        if (args.amount === "0" && !S.takesZero) throw new Error("Smart contract panicked: At most 0.05 NEAR per award");
        S.awardedTo = String(args.pet_id);
      }
      return {};
    },
  }),
  near: () => ({ view: async (_c: string, method: string, args: Record<string, unknown>) => (method === "award_of_market" ? S.awardedTo : method === "get_pet" ? { level: 1, xp: S.xp.get(String(args.pet_id)) ?? 0 } : null) }),
  forget: () => undefined,
  getPetView: async () => null,
  getTotalPets: async () => 0,
  getPetsPage: async () => [],
}));
vi.mock("./prize-config", () => ({ sundayPrize: async () => S.prize }));
vi.mock("./odds", () => ({
  ODDS: "odds.kibble.near",
  market: async () => ({ id: "22", status: "resolved", winner: 0, outcomes: ["3", "5"] }),
  markets: async () => [],
}));
vi.mock("./shop", () => ({ looksOf: async () => ({ titles: 0 }) }));
vi.mock("./compete", () => ({ optedOut: async () => new Set() }));
vi.mock("./season", () => ({ seasonFieldAt: async () => null }));
vi.mock("./store", () => ({ addEvent: async () => undefined }));
vi.mock("./arena", () => ({ petAnswer: async () => "", refereeVerdict: async () => ({}) }));
vi.mock("./odds-snap", () => ({ snapKey: { week: (w: string) => w }, snapLevels: async () => null }));
vi.mock("./riddles", () => ({ pickRiddle: async () => null }));

import { retryPrizes } from "./tournament";
const claim = () => S.db.get("misc-tournament-paid-2026-W45") as { state: string; amount?: string; titled?: boolean; xp?: { champion: boolean; finalist: boolean } };
const calls = (m: string) => S.calls.filter((c) => c.method === m);

beforeEach(() => {
  S.db.clear(); S.calls = []; S.awardedTo = null; S.takesZero = true; S.xpFails = 0; S.xpLostAnswers = 0; S.xpRefused = 0; S.xp.clear(); S.prize = "0";
  S.db.set("misc-tournament-paid-2026-W45", { state: "waiting", at: 0, champion: "3", finalist: "5", marketId: "22" });
});

describe("the XP-only Sunday prize", () => {
  it("crowns the champion on chain with an award of 0 and gives each XP once", async () => {
    await retryPrizes();
    expect(calls("award").map((c) => c.args.amount)).toEqual(["0"]);
    expect(calls("add_xp").map((c) => [c.args.pet_id, c.args.xp])).toEqual([["3", 40], ["5", 15]]);
    expect(claim()).toMatchObject({ state: "paid", amount: "0", titled: true, xp: { champion: true, finalist: true } });
    await retryPrizes();
    expect(calls("add_xp")).toHaveLength(2); // never twice
    expect(calls("award")).toHaveLength(1);
  });

  it("on a pets contract that refuses 0: XP now, the title once the contract takes it", async () => {
    S.takesZero = false;
    await retryPrizes();
    expect(claim()).toMatchObject({ state: "paid", titled: false, xp: { champion: true, finalist: true } });
    S.takesZero = true;
    await retryPrizes();
    expect(claim().titled).toBe(true);
    expect(S.awardedTo).toBe("3");
    expect(calls("add_xp")).toHaveLength(2);
  });

  it("gives XP that failed to land again next hour", async () => {
    S.xpFails = 1; // the champion's XP call fails once
    await retryPrizes();
    expect(claim().xp).toEqual({ champion: false, finalist: true });
    await retryPrizes();
    expect(claim().xp).toEqual({ champion: true, finalist: true });
    expect(calls("add_xp").filter((c) => c.args.pet_id === "3")).toHaveLength(2); // one failed, one landed
  });

  it("never gives XP twice when a send landed but its answer was lost", async () => {
    S.xpLostAnswers = 1; // the champion's 40 XP lands, the RPC times out before saying so
    await retryPrizes();
    expect(claim().xp).toEqual({ champion: false, finalist: true });
    await retryPrizes(); // next hour: the chain already shows the 40 XP, so nothing is sent again
    expect(claim().xp).toEqual({ champion: true, finalist: true });
    expect(calls("add_xp").filter((c) => c.args.pet_id === "3")).toHaveLength(1);
    expect(S.xp.get("3")).toBe(40);
  });

  it("sends the XP again when it was refused, even if the pet earned XP of its own since", async () => {
    S.xpRefused = 1; // the champion's day of XP is spent: the contract refuses the 40
    await retryPrizes();
    expect(claim().xp).toEqual({ champion: false, finalist: true });
    S.xp.set("3", (S.xp.get("3") ?? 0) + 50); // the next day it thinks, eats and duels: 50 XP of its own
    await retryPrizes();
    expect(claim().xp).toEqual({ champion: true, finalist: true });
    expect(S.xp.get("3")).toBe(90); // its own 50 and the prize's 40, never the 50 mistaken for the prize
  });

  it("counts a level-up from the pet's own XP as nothing landed", async () => {
    S.xpFails = 1; // answer lost, nothing landed (an RPC failure before the send)
    await retryPrizes();
    S.xp.set("3", (S.xp.get("3") ?? 0) + 10); // a little XP of its own, short of the 40
    await retryPrizes();
    expect(calls("add_xp").filter((c) => c.args.pet_id === "3")).toHaveLength(2);
    expect(S.xp.get("3")).toBe(50);
  });

  it("pays what the week was played for, even if the setting changed since", async () => {
    S.db.set("misc-tournament-2026-W45", { week: "2026-W45", prize: "30000000000000000000000", players: [], matches: [], champion: "3", finalist: "5", paid: false, at: 0 });
    S.prize = "0";
    await retryPrizes();
    expect(calls("award").map((c) => c.args.amount)).toEqual(["30000000000000000000000"]);
  });

  it("pays a NEAR prize when the admin set one", async () => {
    S.prize = "20000000000000000000000";
    await retryPrizes();
    expect(calls("award").map((c) => c.args.amount)).toEqual(["20000000000000000000000"]);
    expect(claim()).toMatchObject({ state: "paid", amount: "20000000000000000000000" });
  });
});
