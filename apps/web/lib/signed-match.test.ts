import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiddleReveal } from "./riddle-pool-math";
import { nextSlot } from "./signed-rules";
import { askPanel, duelAnswerKey, duelVerdictKey, panelPick, permanent, playSignedDuel, playSignedMatch, withRetry, type Keep, type Signers, type Verdict } from "./signed-match";
import type { AnswerProof } from "./referee";

/* The signed Sunday path against a flaky enclave: bounded retries, every signed answer and verdict kept
   once given, and a bracket (12 pets, 11 matches, like W44) that still finishes across knocks, on riddles
   drawn on chain after the close (upgrade 14). The runner, the draw and the proofs are the real ones; the
   store, the chain and the enclaves are fakes. */

const signer = { address: "0xabc", model: "m", prompt_sha256: "p" };
const memKeep = (): Keep & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return { m, get: async <T,>(k: string) => (m.get(k) as T) ?? null, insert: async (k, d) => (m.has(k) ? false : (m.set(k, structuredClone(d)), true)) };
};

describe("withRetry", () => {
  const nap = async () => undefined;
  it("tries a transient failure again, at most `tries` times", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error("the pet did not answer (502)"); }, { tries: 3, sleep: nap })).rejects.toThrow("502");
    expect(n).toBe(3);
    n = 0;
    expect(await withRetry(async () => (++n < 3 ? Promise.reject(new Error("no signature from the enclave")) : "ok"), { tries: 3, sleep: nap })).toBe("ok");
  });
  it("gives up at once on what another try can't fix", async () => {
    for (const msg of ["the pet did not answer (401)", "the pet-answer prompt registered on chain is not this app's (re-register it)", "the match verdict was signed by another enclave than the one pinned for this market"]) {
      let n = 0;
      await expect(withRetry(async () => { n++; throw new Error(msg); }, { tries: 3, sleep: nap })).rejects.toThrow();
      expect(n).toBe(1);
    }
    expect(permanent(new Error("the pet did not answer (429)"))).toBe(false);
    expect(permanent(new Error("The operation was aborted due to timeout"))).toBe(false);
  });
  it("backs off 1×, 3×, 9× and never waits past `until`", async () => {
    const waits: number[] = [];
    await expect(withRetry(async () => { throw new Error("x (503)"); }, { tries: 5, baseMs: 100, until: Date.now() + 1_000, sleep: async (ms) => { waits.push(ms); } })).rejects.toThrow();
    expect(waits).toEqual([100, 300, 900]);
  });
});

describe("playSignedMatch", () => {
  const riddle: RiddleReveal = { id: "r1", text: "What has keys?", answer: "piano", accepted: ["piano"], salt: "" };
  const m = { week: "2026-W44", slot: "odds.kibble.near:22:1:0", pet: signer, referee: signer, a: "3", b: "8", riddle };
  it("keeps the answer that came back when the other fails, and never asks that pet again", async () => {
    const keep = memKeep();
    const asked: string[] = [];
    let bDown = true, k = 0;
    const sign: Signers = {
      answer: async (_s, slot, pet) => { asked.push(pet); if (pet === "8" && bDown) throw new Error("the pet did not answer (502)"); return { market: slot, pet, answer: `${pet}-${k++}`, signature: `sig-${pet}-${k}`, model: "m", request_text: "", response_text: "", signing_address: "0xabc", signed_text: "" }; },
      verdict: async (_s, slot, _a, _b, _r, ra, rb) => ({ winner: "a", reason: `${ra} vs ${rb}`, proof: { slot, model: "m", request_text: "", response_text: "", signature: "v", signing_address: "0xabc", signed_text: "" } }),
    };
    const retry = { tries: 2, sleep: async () => undefined };
    await expect(playSignedMatch({ keep, sign, retry }, m)).rejects.toThrow("502");
    expect(asked).toEqual(["3", "8", "8"]);
    bDown = false;
    const out = await playSignedMatch({ keep, sign, retry }, m);
    expect(asked).toEqual(["3", "8", "8", "8"]); // pet 3 answered once, its first answer stands
    expect(out.pa.answer).toBe("3-0");
    expect(out.v.reason).toBe(`3-0 vs ${out.pb.answer}`);
    // a third run reuses everything: no calls at all
    const again = await playSignedMatch({ keep, sign: { answer: () => { throw new Error("asked again"); }, verdict: () => { throw new Error("judged again"); } }, retry }, m);
    expect(again).toEqual(out);
  });
});

describe("playSignedDuel", () => {
  // arena signed duels: a small pet and a big one, each answering with its own brain size's enclave
  const small = { address: "0xsmall", model: "Qwen/Qwen3.8-27B", prompt_sha256: "p" };
  const big = { address: "0xbig", model: "qwen/qwen3.5-397b-a17b", prompt_sha256: "p" };
  const referee = { address: "0xref", model: "z-ai/glm-5.3-flash", prompt_sha256: "r" };
  const riddle: RiddleReveal = { id: "r9", text: "What melts?", answer: "candle", accepted: ["candle"], salt: "5a17" };
  const d = { duelId: 31, label: "arena.kibble.near:duel:31", a: "5", b: "12", signerA: small, signerB: big, referee, riddle };
  it("asks each pet with its own pinned signer, keeps every call once, and the referee judges exactly those answers", async () => {
    const keep = memKeep();
    const used: Array<[string, string]> = [];
    let refDown = true;
    const sign: Signers = {
      answer: async (s, slot, pet, text) => { used.push([pet, s.address]); return { market: slot, pet, answer: `${pet} says ${text}`, signature: `sig-${pet}`, model: s.model, request_text: "", response_text: "", signing_address: s.address, signed_text: "" }; },
      verdict: async (s, slot, a, b, _r, ra, rb) => {
        if (refDown) throw new Error("no signature from the enclave");
        return { winner: "b", reason: `${a}:${ra} | ${b}:${rb} by ${s.address}`, proof: { slot, model: s.model, request_text: "", response_text: "", signature: "v", signing_address: s.address, signed_text: "" } };
      },
    };
    const retry = { tries: 2, sleep: async () => undefined };
    await expect(playSignedDuel({ keep, sign, retry }, d)).rejects.toThrow("no signature");
    expect(used.sort()).toEqual([["12", "0xbig"], ["5", "0xsmall"]]);
    expect(keep.m.has(duelAnswerKey(31, "5")) && keep.m.has(duelAnswerKey(31, "12"))).toBe(true);
    expect(keep.m.has(duelVerdictKey(31))).toBe(false);
    refDown = false;
    const out = await playSignedDuel({ keep, sign, retry }, d);
    expect(used).toHaveLength(2); // the kept answers were not asked again
    expect(out.v.winner).toBe("b");
    expect(out.v.reason).toBe("5:5 says What melts? | 12:12 says What melts? by 0xref");
    expect(out.v.proof.slot).toBe(d.label);
  });
});

describe("the judge panel: any two judges (1 Nov, after W44 stalled on one model)", () => {
  const ruling = (a: boolean, b: boolean): Verdict => ({ winner: a === b ? "draw" : a ? "a" : "b", reason: "", proof: { slot: "s", model: "m", request_text: "", response_text: "", signature: "x", signing_address: "", signed_text: "" }, round: { order: "a_first", correct: { a, b } } });
  const T = ruling(true, false), F = ruling(false, true);
  it("takes two that agree, any two, or all three; waits otherwise", () => {
    expect(panelPick([T, T, undefined])?.map((r) => r.judge)).toEqual([1, 2]);
    expect(panelPick([undefined, T, T])?.map((r) => r.judge)).toEqual([2, 3]);
    expect(panelPick([T, undefined, T])?.map((r) => r.judge)).toEqual([1, 3]);
    expect(panelPick([T, T, F])?.map((r) => r.judge)).toEqual([1, 2]);
    expect(panelPick([T, F, T])?.map((r) => r.judge)).toEqual([1, 2, 3]); // all three answered: the majority is the agreeing pair's
    expect(panelPick([T, F, ruling(true, true)])?.map((r) => r.judge)).toEqual([1, 2, 3]); // all differ: each pet's majority
    expect(panelPick([T, F, undefined])).toBeNull();
    expect(panelPick([T, undefined, undefined])).toBeNull();
    expect(panelPick([undefined, undefined, undefined])).toBeNull();
  });

  const pet = { address: "0xpet", model: "z-ai/glm-5.3-flash", prompt_sha256: "p" };
  const j = [1, 2, 3].map((n) => ({ address: `0xj${n}`, model: `judge-${n}`, prompt_sha256: "j" }));
  const riddle: RiddleReveal = { id: "r1", text: "What has hands but can't clap?", answer: "a clock", accepted: ["clock"], salt: "" };
  const signers = (down: Set<string>, says: Record<string, [boolean, boolean]>): Signers => ({
    answer: async (s, slot, p, text) => ({ market: slot, pet: p, answer: `${p}: ${text}`, signature: `sig-${p}`, model: s.model, request_text: "", response_text: "", signing_address: s.address, signed_text: "" }),
    verdict: async (s, slot) => {
      if (down.has(s.address)) throw new Error("the judge did not answer (504)");
      const [a, b] = says[s.address];
      return { ...ruling(a, b), proof: { slot, model: s.model, request_text: "", response_text: "", signature: `v-${s.address}`, signing_address: s.address, signed_text: "" } };
    },
  });
  const m = { week: "2026-W45", slot: "odds.kibble.near:40:1:0", pet, referee: j[0], a: "3", b: "5", riddle, panel: { second: j[1], third: j[2] } };
  const retry = { tries: 2, sleep: async () => undefined };

  it("settles a Sunday match on judges 2 and 3 while judge 1's model is down", async () => {
    const keep = memKeep();
    const out = await playSignedMatch({ keep, sign: signers(new Set(["0xj1"]), { "0xj2": [true, false], "0xj3": [true, false] }), retry }, m);
    expect(out.rulings?.map((r) => r.judge)).toEqual([2, 3]);
    expect([out.v.proof.signing_address, out.v2?.proof.signing_address]).toEqual(["0xj2", "0xj3"]);
    expect(out.v3).toBeUndefined();
  });

  it("asks judge 3 when judge 1 hangs, and settles on 2 and 3 without waiting for it", async () => {
    const keep = memKeep();
    const sign = signers(new Set(), { "0xj2": [false, true], "0xj3": [false, true] }), verdict = sign.verdict;
    sign.verdict = async (s, ...x) => (s.address === "0xj1" ? new Promise<never>(() => undefined) : verdict(s, ...x));
    const out = await playSignedMatch({ keep, sign, retry: { ...retry, panelWaitMs: 5 } }, m);
    expect(out.rulings?.map((r) => r.judge)).toEqual([2, 3]);
  });

  it("asks judge 3 only when 1 and 2 differ, and waits when the third is down too", async () => {
    const keep = memKeep();
    const says = { "0xj1": [true, false], "0xj2": [false, false], "0xj3": [true, false] } as Record<string, [boolean, boolean]>;
    await expect(playSignedMatch({ keep, sign: signers(new Set(["0xj3"]), says), retry }, m)).rejects.toThrow("504");
    // the next knock asks only judge 3 (1 and 2 are kept) and sends all three: the majority is 1 and 3's ruling
    let asked = 0;
    const sign = signers(new Set(), says), verdict = sign.verdict;
    sign.verdict = async (...x) => { asked++; return verdict(...x); };
    const out = await playSignedMatch({ keep, sign, retry }, m);
    expect(asked).toBe(1);
    expect(out.rulings?.map((r) => r.judge)).toEqual([1, 2, 3]);
  });
});

describe("askPanel for a riddle market's yes/no judges (odds upgrade 19)", () => {
  const same = (x: boolean, y: boolean) => x === y;
  it("settles on the first two that agree, bringing in judge 3 when one fails or hangs", async () => {
    expect((await askPanel(async () => true, same, 5)).map((r) => r.judge)).toEqual([1, 2]);
    expect((await askPanel(async (k) => { if (k === 0) throw new Error("504"); return false; }, same, 5)).map((r) => r.judge)).toEqual([2, 3]);
    expect((await askPanel((k) => (k === 1 ? new Promise<boolean>(() => undefined) : Promise.resolve(true)), same, 5)).map((r) => r.judge)).toEqual([1, 3]);
    const all = await askPanel(async (k) => k !== 1, same, 5); // 1 and 2 differ: all three, the majority is yes
    expect(all.map((r) => r.judge)).toEqual([1, 2, 3]);
    await expect(askPanel(async (k) => { if (k === 2) throw new Error("judge 3 down"); return k === 0; }, same, 5)).rejects.toThrow("judge 3 down");
  });
});

/* ---- the live runner, end to end ---- */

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
    bracketOrderOf: async () => null,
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

describe("the Sunday runner on a flaky enclave (upgrade 14 riddles)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 1, 11) }); // Sunday 1 Nov 2026, an hour after the close
    W.db.clear(); W.winners = []; W.commits = []; W.resolved = []; W.calls.clear(); W.ok.clear();
    W.draw = { seed: null, picks: [], drawCalls: 0, pools: null };
    W.market = { id: "22", kind: { kind: "tournament", week: "W44" }, outcomes: W.pets, status: "open", close_at: String(BigInt(Date.UTC(2026, 10, 1, 10)) * 1_000_000n), proposal: null };
  });
  afterEach(() => vi.useRealTimers());

  /** Run `p` while the fake clock moves, so the retries' backoff passes. */
  async function settle<T>(p: Promise<T>): Promise<T> {
    let done = false;
    p.then(() => (done = true), () => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(500);
    return p;
  }

  it("finishes the bracket across knocks, every pet answering each slot once", async () => {
    const { bracketPools, tournamentStep } = await import("./tournament");
    // at the open: the pools are fixed and committed with the market
    W.draw.pools = (await bracketPools("2026-W44", 12)).commit;
    // about half the calls fail (34 of 74 on 28 Oct); some keys stay down past a whole step's tries
    const h = (s: string) => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7);
    W.fail = (_kind, key, n) => n <= h(key) % 5; // 0 to 4 failures before a call passes
    let knocks = 0, errors = 0, step: Awaited<ReturnType<typeof tournamentStep>> | null = null;
    while (!step?.done && knocks < 60) {
      knocks++;
      try { step = await settle(tournamentStep(false)); } catch { errors++; }
      await vi.advanceTimersByTimeAsync(20_000); // the background clock waits 20 s after a failed knock
    }
    expect(step?.done).toBe(true);
    expect(errors).toBeGreaterThan(0); // some steps did give up for now, and the next carried on
    // the riddles came from the chain's draw, drawn once, and every match was committed with its pool proof
    expect(W.draw.drawCalls).toBe(1);
    expect(W.commits).toHaveLength(11);
    expect(W.commits.every((c) => c.proofOk)).toBe(true);
    // no pet answered a slot twice, no slot was judged twice
    expect([...W.ok.values()].every((n) => n === 1)).toBe(true);
    expect(W.ok.size).toBe(11 * 3);
    // the record holds the kept answers, and the market settles on the chain's champion
    const t = step!.t;
    expect(t.matches).toHaveLength(11);
    for (const m of t.matches) expect(m.reason).toBe(`${m.answerA} / ${m.answerB}`);
    expect(t.champion).toBe("1");
    expect(W.resolved).toEqual(["1"]);
    // with the lowest id always winning, the drawn riddles are the chain's picks in commit order
    const draft = W.db.get("misc-tournament-riddles-2026-W44") as { riddles: RiddleReveal[]; proofs: string[][] };
    expect(t.matches.map((m) => m.riddle)).toEqual(draft.riddles.map((r) => r.text));
    expect(nextSlot(12, W.winners)).toBeNull();
  }, 30_000);
});
