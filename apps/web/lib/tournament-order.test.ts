import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiddleReveal } from "./riddle-pool-math";
import type { AnswerProof } from "./referee";

/* 5 Nov scan: right after the draw, a rate-limited bracket_order_of read made the runner fall back to the
   listed seats and save the run, so the chain refused every match. A pinned bracket's order is now read
   strictly: a failed or wrong-length read throws before the run is saved, and the next knock reads it
   again. The fakes are those of lib/signed-match.test.ts. */

const W = vi.hoisted(() => ({
  pets: Array.from({ length: 12 }, (_, i) => String(i + 1)),
  db: new Map<string, unknown>(),
  market: null as null | Record<string, unknown>,
  winners: [] as number[],
  draw: { seed: null as string | null, picks: [] as number[], drawCalls: 0, pools: null as unknown },
  commits: [] as Array<{ round: number; index: number; proofOk: boolean }>,
  resolved: [] as string[],
  fail: (_kind: string, _key: string, _attempt: number): boolean => false,
  calls: new Map<string, number>(),
  ok: new Map<string, number>(),
  /** the chain's answer to bracket_order_of (strict: a failed read throws) */
  order: (async () => null) as () => Promise<number[] | null>,
  orderReads: [] as boolean[],
}));

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({
  getDoc: async (k: string) => structuredClone(W.db.get(k) ?? null),
  putDoc: async (k: string, _kind: string, d: unknown) => { W.db.set(k, structuredClone(d)); },
  insertDoc: async (k: string, _kind: string, d: unknown) => (W.db.has(k) ? false : (W.db.set(k, structuredClone(d)), true)),
  deleteDoc: async (k: string) => { W.db.delete(k); },
  listPrefix: async (p: string) => [...W.db].filter(([k]) => k.startsWith(p)).map(([key, data]) => ({ key, data })),
  takeLease: async (k: string, ms: number) => { const c = W.db.get(k) as { until: number } | undefined; if (c && c.until > Date.now()) return false; W.db.set(k, { until: Date.now() + ms, owner: "me" }); return "me"; },
  renewLease: async () => true,
  releaseLease: async (k: string) => { W.db.delete(k); },
}));
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  brainForPets: () => ({ call: async () => ({}) }),
  forget: () => undefined,
  getPetView: async () => null,
  // award_of_market: nothing paid yet
  near: () => ({ view: async () => null }),
  getTotalPets: async () => 12,
  getPetsPage: async () => Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), name: `Pet ${i + 1}`, species: "cat", level: 12 - i, duel_wins: 0, mood: "happy", abandoned: false })),
}));
vi.mock("./compete", () => ({ optedOut: async () => new Set() }));
vi.mock("./season", () => ({ seasonFieldAt: async () => null }));
vi.mock("./store", () => ({ addEvent: async () => undefined }));
vi.mock("./arena", () => ({ petAnswer: async () => { throw new Error("not the signed path"); }, refereeVerdict: async () => { throw new Error("not the signed path"); } }));
vi.mock("./odds-snap", () => ({ snapKey: { week: (w: string) => `snap-${w}` }, snapLevels: async () => null }));
vi.mock("./shop", () => ({ looksOf: async () => ({ titles: 0 }), paySponsor: async () => undefined, grantPassRewards: async () => undefined }));
vi.mock("./riddles", () => {
  const pool = async () => [1, 2, 3].flatMap((d) => Array.from({ length: 5 }, (_, i) => ({ id: `d${d}-${i}`, difficulty: d, text: `Riddle ${d}.${i}?`, answer: `a${d}${i}`, accepted: [`a${d}${i}`], hint: "" })));
  return {
    freshRiddles: async () => undefined,
    pickRiddle: async () => { throw new Error("a signed bracket never picks its own riddle"); },
    riddlePool: pool,
    riddlesInPlay: pool,
  };
});
vi.mock("./odds", async () => {
  const PETS = W.pets;
  const { nextSlot: next } = await import("./signed-rules");
  const { merkleVerify: verify } = await import("./riddle-pool-math");
  const bracket = () => {
    const n = next(12, W.winners);
    return { bracket: { riddles_hash: "", levels: Array.from({ length: 12 }, (_, i) => 12 - i), season: null, winners: [...W.winners] }, next: n ? [n.round, n.index, PETS[n.a], PETS[n.b]] : null, champion: n ? null : PETS[W.winners[W.winners.length - 1]] };
  };
  return {
    ODDS: "odds.kibble.near",
    markets: async () => [W.market],
    market: async () => W.market,
    upgrade10: async () => ({ market: { pet_answer: { address: "0xpet", model: "pm", prompt_sha256: "x" }, match_referee: { address: "0xref", model: "rm", prompt_sha256: "y" }, bracket: bracket(), season: null } }),
    bracketOrderOf: async (_id: string, strict = false) => { W.orderReads.push(strict); return strict ? W.order() : W.order().catch(() => null); },
    riddleSeal3: () => "seal",
    resolveTournament: async (_id: string, champ: string) => { W.resolved.push(champ); },
    riddleDrawOf: async () => ({ pools: W.draw.pools, seed: W.draw.seed, picks: W.draw.picks, drawn_at: null }),
    drawRiddles: async () => {
      W.draw.drawCalls++;
      if (W.draw.seed) throw new Error("Already drawn");
      W.draw.seed = "s";
      const p = W.draw.pools as { sizes: number[]; plan: number[] };
      W.draw.picks = p.plan.map((pool, k) => (k * 7 + 3) % p.sizes[pool]);
      return W.draw.picks;
    },
    commitMatch: async (_id: string, round: number, index: number, riddle: RiddleReveal, _seals: string[], verdict: { response_text: string }, a: { request_text: string }, b: { request_text: string }, proof?: string[]) => {
      const n = next(12, W.winners)!;
      if (n.round !== round || n.index !== index) throw new Error("Not the next slot");
      const k = W.winners.length;
      const p = W.draw.pools as { roots: string[]; sizes: number[]; plan: number[] };
      const proofOk = !!proof && verify(riddle, W.draw.picks[k], p.sizes[p.plan[k]], proof, p.roots[p.plan[k]]);
      if (!proofOk) throw new Error("riddle not drawn for this slot");
      const aPet = a.request_text.split(":").pop()!, bPet = b.request_text.split(":").pop()!;
      if (aPet !== PETS[n.a] || bPet !== PETS[n.b]) throw new Error("wrong pets");
      W.winners.push(PETS.indexOf(verdict.response_text === "a" ? aPet : bPet));
      W.commits.push({ round, index, proofOk });
    },
  };
});
vi.mock("./referee", () => {
  const attempt = (kind: string, key: string) => {
    const n = (W.calls.get(key) ?? 0) + 1;
    W.calls.set(key, n);
    if (W.fail(kind, key, n)) throw new Error(`the ${kind} did not answer (${n % 2 ? 502 : 503})`);
    W.ok.set(key, (W.ok.get(key) ?? 0) + 1);
    return n;
  };
  return {
    signedPetAnswer: async (_s: unknown, slot: string, pet: string) => {
      const n = attempt("pet", `${slot}|${pet}`);
      // an answer differs every time it is asked, so asking twice would show
      return { market: slot, pet, answer: `pet ${pet} says ${n}`, model: "pm", request_text: `${slot}:${pet}`, response_text: "", signature: `sig-${slot}-${pet}-${n}`, signing_address: "0xpet", signed_text: "" } satisfies AnswerProof;
    },
    signedMatchVerdict: async (_s: unknown, slot: string, a: string, b: string, _r: unknown, ra: string, rb: string) => {
      attempt("match referee", `${slot}|verdict`);
      // the lower id always wins: a fixed, checkable result
      const winner = Number(a) < Number(b) ? "a" : "b";
      return { winner, reason: `${ra} / ${rb}`, proof: { slot, model: "rm", request_text: `${ra}|${rb}`, response_text: winner, signature: `v-${slot}`, signing_address: "0xref", signed_text: "" } };
    },
  };
});

describe("a pinned bracket's seat order", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 1, 11) });
    W.db.clear(); W.winners = []; W.commits = []; W.resolved = []; W.calls.clear(); W.ok.clear(); W.orderReads = [];
    W.fail = () => false;
    W.draw = { seed: null, picks: [], drawCalls: 0, pools: null };
    W.market = { id: "22", kind: { kind: "tournament", week: "W44" }, outcomes: W.pets, status: "open", close_at: String(BigInt(Date.UTC(2026, 10, 1, 10)) * 1_000_000n), proposal: null };
  });
  afterEach(() => vi.useRealTimers());
  async function settle<T>(p: Promise<T>): Promise<T> {
    let done = false;
    p.then(() => (done = true), () => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(500);
    return p;
  }
  const runSaved = () => W.db.has("misc-tournament-run-2026-W44");

  it("throws on a failed read and saves no run; the next knock plays the chain's order", async () => {
    const { bracketPools, tournamentStep } = await import("./tournament");
    W.draw.pools = (await bracketPools("2026-W44", 12)).commit;
    W.order = async () => { throw new Error("429 Too Many Requests"); };
    await expect(settle(tournamentStep(false))).rejects.toThrow(/429/);
    expect(W.orderReads).toEqual([true]);
    expect(runSaved()).toBe(false);
    expect(W.commits).toHaveLength(0);
    // the chain answers on the next knock: its order is played, and its first match commits
    W.order = async () => Array.from({ length: 12 }, (_, i) => i);
    const step = await settle(tournamentStep(false));
    expect(runSaved()).toBe(true);
    expect(step.played).toBe(1);
    expect(W.commits).toHaveLength(1);
  }, 30_000);

  it("throws on an order that doesn't seat the field", async () => {
    const { bracketPools, tournamentStep } = await import("./tournament");
    W.draw.pools = (await bracketPools("2026-W44", 12)).commit;
    W.order = async () => [0, 1, 2];
    await expect(settle(tournamentStep(false))).rejects.toThrow(/does not seat/);
    W.order = async () => [0, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    await expect(settle(tournamentStep(false))).rejects.toThrow(/does not seat/);
    expect(runSaved()).toBe(false);
  }, 30_000);

  it("plays the listed seats only when the contract has no such view", async () => {
    const { bracketPools, tournamentStep } = await import("./tournament");
    W.draw.pools = (await bracketPools("2026-W44", 12)).commit;
    W.order = async () => null;
    await settle(tournamentStep(false));
    expect(runSaved()).toBe(true);
  }, 30_000);
});
