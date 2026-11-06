import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

/* A signed duel run end to end (arena, verifiability 28 Oct): the runner reads the duel's pins, commits a
   salted riddle on the arena before either pet answers, asks each pet with its own brain size's pinned
   enclave, keeps every signed call, and sends settle_duel_signed with exactly the kept proofs. An
   unpinned duel keeps the old settle_duel. The chain, the store and the enclaves are fakes. */

const S = vi.hoisted(() => ({
  db: new Map<string, unknown>(),
  duel: null as null | Record<string, unknown>,
  pins: null as null | Record<string, unknown>,
  draw: null as null | Record<string, unknown>,
  roundDraws: [] as Array<Record<string, unknown>>,
  /** sudden death: per round label, each pet's correctness (default: only pet 5's candle is right) */
  rule3: {} as Record<string, { a: boolean; b: boolean }>,
  /** a judge panel: per judge address, per round label, its ruling (overrides rule3) */
  byJudge: {} as Record<string, Record<string, { a: boolean; b: boolean }>>,
  judged: [] as string[][],
  drawEarly: false,
  calls: [] as Array<{ method: string; args: Record<string, unknown> }>,
  asked: [] as Array<[string, string]>,
  /** each answer's pet and the personality it was asked as (a personal duel, rule 4), and its mood (rule 5) */
  minds: [] as Array<[string, string | null]>,
  moods: [] as Array<[string, string, string | null]>,
  markets: [] as string[],
  failSettle: 0,
  failRound: 0,
  oldPath: { answers: 0 },
}));

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({
  getDoc: async (k: string) => structuredClone(S.db.get(k) ?? null),
  putDoc: async (k: string, _kind: string, d: unknown) => { S.db.set(k, structuredClone(d)); },
  insertDoc: async (k: string, _kind: string, d: unknown) => (S.db.has(k) ? false : (S.db.set(k, structuredClone(d)), true)),
  deleteDoc: async (k: string) => { S.db.delete(k); },
  listDocs: async () => [],
  takeLease: async () => "me",
  releaseLease: async () => undefined,
}));
vi.mock("./near", () => ({
  ARENA: "arena.kibble.near",
  NETWORK: "mainnet",
  PETS: "pets.kibble.near",
  cached: async (_k: string, _ms: number, f: () => Promise<unknown>) => f(),
  getPetView: async (id: string) => ({ id, name: `Pet ${id}`, species: "cat", level: id === "5" ? 3 : 11, personality_id: "x", balance: "0" }),
  near: () => ({
    view: async (_c: string, method: string) => {
      if (method === "get_duel") return structuredClone(S.duel);
      if (method === "duel_signers") return structuredClone(S.pins);
      if (method === "duel_draw") return structuredClone(S.draw);
      if (method === "duel_round_draws") return structuredClone(S.draw ? [{ ...S.draw, round: 1 }, ...S.roundDraws] : []);
      if (method === "get_config") return { referee_fee_bps: 1000 };
      // a riddle duel: no combat record (lib/arena.ts duelFight)
      if (method === "duel_fight") return null;
      if (method === "pool_set") { const { duelPools } = await import("./duel-pools"); const p = duelPools(); return { roots: p.roots, sizes: p.sizes }; }
      throw new Error(`no view ${method}`);
    },
  }),
  brainForArenaPrev: () => null,
  brainForArena: () => ({
    call: async (_c: string, method: string, args: Record<string, unknown>) => {
      S.calls.push({ method, args: structuredClone(args) });
      if (method === "commit_duel_riddle") {
        if (S.draw) throw new Error("This duel's riddle is drawn on chain: call draw_duel_riddle");
        (S.pins as Record<string, unknown>).riddle_hash = args.riddle_hash;
      }
      if (method === "draw_duel_riddle" && (args.round as number) > 1) {
        const round = args.round as number;
        // a pass that can't draw round 2 now (not retried within the run): the next pass does
        if (S.failRound-- > 0) throw new Error("Smart contract panicked: Draw in a block after the accept");
        if (S.roundDraws.some((d) => d.round === round)) throw new Error("Smart contract panicked: Already drawn");
        const { duelPools, roundPick, roundPool } = await import("./duel-pools");
        const p = duelPools(), pool = roundPool(S.draw!.pool as number, round);
        const seed = (round === 2 ? "cd" : "ef").repeat(32);
        // a personal duel (rule 4): only the seed is drawn, the pool following the rounds before
        if (((S.pins as { rule?: number } | null)?.rule ?? 0) >= 4) {
          S.roundDraws.push({ duel_id: "31", pools_version: 1, pool: S.draw!.pool, root: S.draw!.root, size: S.draw!.size, seed, index: null, drawn_at: String(2000 + round), not_before: null, round });
          return { transaction: { hash: "tx-draw" } };
        }
        const taken = [{ ...S.draw!, round: 1 }, ...S.roundDraws].filter((d) => d.pool === pool).map((d) => d.index as number);
        S.roundDraws.push({ duel_id: "31", pools_version: 1, pool, root: p.roots[pool], size: p.sizes[pool], seed, index: roundPick(seed, p.sizes[pool], taken), drawn_at: String(2000 + round), not_before: null, round });
      } else if (method === "draw_duel_riddle") {
        if (S.drawEarly) throw new Error("Smart contract panicked: This duel has an Odds market: its riddle is drawn only after betting closes");
        if (S.draw!.seed) throw new Error("Smart contract panicked: Already drawn");
        const { duelPick } = await import("./duel-pools");
        const seed = "ab".repeat(32);
        Object.assign(S.draw!, { seed, index: duelPick(seed, S.draw!.size as number), drawn_at: "2000" });
      }
      if (method === "settle_duel_signed" || method === "settle_duel") {
        if (S.failSettle-- > 0) throw new Error("Server error");
        (S.duel as Record<string, unknown>).status = "settled";
      }
      return { transaction: { hash: `tx-${method}` } };
    },
  }),
}));
vi.mock("./odds", () => ({
  markets: async () => [],
  riddleSeal: () => "plain",
  riddleSeal3: (r: { id: string; text: string; answer: string; accepted: string[] }, salt: string) => {
    const lp = (x: string) => `${Buffer.byteLength(x, "utf8")}:${x}`;
    return createHash("sha256").update(`riddle3:${lp(r.id)}${lp(r.text)}${lp(r.answer)}${r.accepted.length}:${r.accepted.map(lp).join("")}${lp(salt)}`).digest("hex");
  },
  clarify: async () => undefined, notes: async () => [], notesStrict: async () => [], resolveDuel: async () => undefined, sealHeld: () => true, sealRiddle: async () => "sealed",
}));
vi.mock("./riddles", () => ({
  pickRiddle: async () => ({ id: "r7", difficulty: 2, text: "What has a wick?", answer: "candle", accepted: ["candle", "a candle"], hint: "light" }),
  isCorrect: () => false,
}));
vi.mock("./odds-snap", () => ({ snapKey: { duel: (id: number) => `snap-${id}` }, snapLevels: async () => null }));
vi.mock("./store", () => ({ addEvent: async () => undefined }));
vi.mock("./ratelimit", () => ({ rateLimit: async () => undefined }));
vi.mock("./brain", () => ({ modelFor: () => "m" }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: async () => { S.oldPath.answers++; return { choices: [{ message: { content: '{"winner":"a","reason":"old path"}' } }] }; } } };
  },
}));
vi.mock("./referee", () => ({
  signedPetAnswer: async (signer: { address: string; model: string }, market: string, pet: string, riddle: string, personality?: string, mood?: string) => {
    S.asked.push([pet, signer.address]);
    S.minds.push([pet, personality ?? null]);
    S.moods.push([market, pet, mood ?? null]);
    S.markets.push(market);
    const r = /:round:(\d)$/.exec(market)?.[1];
    return { market, pet, answer: pet === "5" ? "A candle." : "A snowman.", model: signer.model, request_text: `req-${pet}-${riddle}`, response_text: `res-${pet}`, signature: r ? `sig-${pet}-r${r}` : `sig-${pet}`, signing_address: signer.address, signed_text: "t" };
  },
  signedDuelJudgement: async (signer: { address: string; model: string }, duel: string, _r: unknown, pet1: string, reply1: string, pet2: string, reply2: string) => {
    S.judged.push([pet1, reply1, pet2, reply2, duel]);
    // only pet 5's candle is right, unless a sudden-death round says otherwise (by pet: 5 is A, 12 is B)
    const set = S.byJudge[signer.address]?.[duel] ?? S.rule3[duel];
    const right = (pet: string) => (set ? (pet === "5" ? set.a : set.b) : pet === "5");
    return { correct1: right(pet1), correct2: right(pet2), reason: set ? `Ruled on ${duel.split(":").slice(-1)[0]}.` : "Only the candle fits.", proof: { slot: duel, model: signer.model, request_text: set ? `jreq-${duel}` : "jreq", response_text: set ? `jres-${duel}` : "jres", signature: set ? `jsig-${duel}${signer.address === "0xref" ? "" : `-${signer.address}`}` : "jsig", signing_address: signer.address, signed_text: "t" } };
  },
  signedMatchVerdict: async (signer: { address: string; model: string }, slot: string, _a: string, _b: string, _r: unknown, ra: string, rb: string) => ({
    winner: "a", reason: `A named it (${ra} / ${rb})`, proof: { slot, model: signer.model, request_text: "vreq", response_text: "vres", signature: "vsig", signing_address: signer.address, signed_text: "t" },
  }),
}));

const signer = (address: string, model: string, version: number) => ({ address, model, prompt_sha256: "p", version });

beforeEach(() => {
  S.db.clear();
  S.calls = [];
  S.asked = [];
  S.minds = [];
  S.moods = [];
  S.markets = [];
  S.failSettle = 0;
  S.failRound = 0;
  S.oldPath.answers = 0;
  S.draw = null;
  S.drawEarly = false;
  S.judged = [];
  S.roundDraws = [];
  S.rule3 = {};
  S.byJudge = {};
  S.duel = { id: 31, pet_a: "5", pet_b: "12", owner_a: "alice.near", owner_b: "bob.near", stake: "10000000000000000000000", status: "accepted", created_at: 0, riddle_hash: null, referee: null, winner: null, reason: null };
  S.pins = { level_a: 3, level_b: 11, tier_a: "pet_small", tier_b: "pet_big", pet_a: signer("0xsmall", "Qwen/Qwen3.8-27B", 1), pet_b: signer("0xbig", "qwen/qwen3.5-397b-a17b", 3), referee: signer("0xref", "z-ai/glm-5.3-flash", 4), riddle_hash: null, label: "arena.kibble.near:duel:31" };
});

describe("runDuel on a signed duel", () => {
  it("commits the riddle first, asks each pet with its own enclave and settles on the proofs alone", async () => {
    const { runDuel } = await import("./arena");
    // the owner's whisper is ignored: a signed duel's pets answer alone
    const t = await runDuel(31, { pet: "5", answer: "candle" });
    expect(S.calls.map((c) => c.method)).toEqual(["commit_duel_riddle", "settle_duel_signed"]);
    expect(S.asked.sort()).toEqual([["12", "0xbig"], ["5", "0xsmall"]]);
    const commit = S.calls[0].args.riddle_hash as string;
    const settle = S.calls[1].args as { duel_id: number; riddle: { id: string; text: string; answer: string; accepted: string[]; salt: string }; answer_a: Record<string, string>; answer_b: Record<string, string>; verdict: Record<string, string> };
    expect(settle.duel_id).toBe(31);
    // the revealed riddle opens the commitment, and each proof goes on chain exactly as signed
    const { riddleSeal3 } = await import("./odds");
    expect(riddleSeal3(settle.riddle, settle.riddle.salt)).toBe(commit);
    expect(Object.keys(settle.riddle).sort()).toEqual(["accepted", "answer", "id", "salt", "text"]);
    expect(settle.answer_a).toEqual({ request_text: "req-5-What has a wick?", response_text: "res-5", signature: "sig-5" });
    expect(settle.answer_b).toEqual({ request_text: "req-12-What has a wick?", response_text: "res-12", signature: "sig-12" });
    expect(settle.verdict).toEqual({ request_text: "vreq", response_text: "vres", signature: "vsig" });
    expect(S.oldPath.answers).toBe(0);
    expect(t.owner).toBeUndefined();
    expect(t.referee.winner).toBe("a");
    expect(t.signed?.tiers).toEqual({ a: "pet_small", b: "pet_big" });
    expect(t.signed?.riddleHash).toBe(commit);
  });

  it("sends the same proofs again after a failed settle, with no new model calls", async () => {
    const { runDuel } = await import("./arena");
    S.failSettle = 1;
    await expect(runDuel(31)).rejects.toThrow("Server error");
    const first = S.calls.find((c) => c.method === "settle_duel_signed")!.args;
    const asked = S.asked.length;
    // the retry gate waits a while after a failure: let it pass
    const pending = S.db.get("misc-duel-settle-31") as { lastAt: number };
    pending.lastAt = 0;
    await runDuel(31);
    const sent = S.calls.filter((c) => c.method === "settle_duel_signed");
    expect(sent).toHaveLength(2);
    expect(sent[1].args).toEqual(first);
    expect(S.asked.length).toBe(asked);
    expect(S.calls.filter((c) => c.method === "commit_duel_riddle")).toHaveLength(1);
  });

  it("won't settle a duel whose arena commitment isn't this server's riddle", async () => {
    const { runDuel } = await import("./arena");
    (S.pins as Record<string, unknown>).riddle_hash = "f".repeat(64);
    await expect(runDuel(31)).rejects.toThrow("another riddle commitment");
    expect(S.asked).toHaveLength(0);
    expect(S.calls).toHaveLength(0);
  });

  it("takes a drawn duel's riddle from the chain's draw and sends its Merkle proof", async () => {
    const { runDuel } = await import("./arena");
    const { duelPools, duelPick } = await import("./duel-pools");
    const { merkleVerify } = await import("./riddle-pool-math");
    const p = duelPools();
    expect(p.sizes).toEqual([48, 51, 49]); // the bank in content/riddles.json, nothing else
    S.draw = { duel_id: "31", pools_version: 1, pool: 1, root: p.roots[1], size: p.sizes[1], seed: null, index: null, drawn_at: null, not_before: null };
    const t = await runDuel(31);
    expect(S.calls.map((c) => c.method)).toEqual(["draw_duel_riddle", "settle_duel_signed"]);
    const index = duelPick("ab".repeat(32), 51);
    const settle = S.calls[1].args as { riddle: { id: string; text: string; answer: string; accepted: string[]; salt: string }; riddle_proof: string[] };
    expect(settle.riddle.id).toBe(p.lists[1][index].id);
    expect(settle.riddle.salt).toBe("");
    expect(merkleVerify(settle.riddle, index, 51, settle.riddle_proof, p.roots[1])).toBe(true);
    // both pets were asked exactly the drawn riddle
    expect(S.asked.map(([pet]) => pet).sort()).toEqual(["12", "5"]);
    expect(t.riddle.text).toBe(p.lists[1][index].text);
    expect(t.signed?.draw?.index).toBe(index);
  });

  it("asks the duel judge in the seed's order and settles on the contract's rule", async () => {
    const { runDuel } = await import("./arena");
    const { duelPools } = await import("./duel-pools");
    const { seedBit } = await import("./duel-rule");
    const p = duelPools();
    (S.pins as Record<string, unknown>).rule = 2;
    S.draw = { duel_id: "31", pools_version: 1, pool: 0, root: p.roots[0], size: p.sizes[0], seed: null, index: null, drawn_at: null, not_before: null };
    const t = await runDuel(31);
    const bFirst = seedBit("ab".repeat(32), "order");
    expect(S.judged).toHaveLength(1);
    expect(S.judged[0].slice(0, 4)).toEqual(bFirst ? ["12", "A snowman.", "5", "A candle."] : ["5", "A candle.", "12", "A snowman."]);
    expect(t.referee.winner).toBe("a");
    expect(t.referee.reason).toBe("Only Pet 5 was right. Only the candle fits.");
    expect(t.signed?.decision).toMatchObject({ by: "only_correct", order: bFirst ? "b_first" : "a_first", correct: { a: true, b: false } });
    // settle sends the judge's signed call as the verdict, nothing else changes
    const settle = S.calls.find((c) => c.method === "settle_duel_signed")!.args as { verdict: Record<string, string> };
    expect(settle.verdict).toEqual({ request_text: "jreq", response_text: "jres", signature: "jsig" });
  });

  it("doesn't run a drawn duel whose draw is still held, or whose pools aren't this server's", async () => {
    const { runDuel } = await import("./arena");
    const { duelPools } = await import("./duel-pools");
    const p = duelPools();
    S.draw = { duel_id: "31", pools_version: 1, pool: 0, root: p.roots[0], size: p.sizes[0], seed: null, index: null, drawn_at: null, not_before: "9" };
    S.drawEarly = true;
    await expect(runDuel(31)).rejects.toThrow("can't be drawn yet");
    expect(S.calls.map((c) => c.method)).toEqual(["draw_duel_riddle"]);
    S.drawEarly = false;
    S.draw = { ...S.draw, root: "0".repeat(64) };
    S.calls = [];
    await expect(runDuel(31)).rejects.toThrow("not the ones the duel pinned");
    expect(S.calls.map((c) => c.method)).toEqual(["draw_duel_riddle"]);
    expect(S.asked).toHaveLength(0);
  });

  /** A sudden-death duel (rule 3) on the easy pool, its rounds' rulings set per round label. */
  const suddenDeath = async (rulings: Array<{ a: boolean; b: boolean }>) => {
    const { duelPools } = await import("./duel-pools");
    const p = duelPools();
    Object.assign(S.pins!, { rule: 3, names: ["Mochi", "Biscuit"] });
    S.draw = { duel_id: "31", pools_version: 1, pool: 0, root: p.roots[0], size: p.sizes[0], seed: null, index: null, drawn_at: null, not_before: null };
    rulings.forEach((r, i) => { S.rule3[i === 0 ? "arena.kibble.near:duel:31" : `arena.kibble.near:duel:31:round:${i + 1}`] = r; });
    return p;
  };
  type SettleArgs = { riddle: { id: string }; riddle_proof: string[]; answer_a: Record<string, string>; verdict: Record<string, string>; sudden_death?: Array<{ riddle: { id: string; text: string; answer: string; accepted: string[]; salt: string }; riddle_proof: string[]; answer_a: Record<string, string>; answer_b: Record<string, string>; verdict: Record<string, string> }> };

  it("sudden death: both right in round 1 draws round 2 on chain from the harder pool, and round 2 decides", async () => {
    const { runDuel } = await import("./arena");
    const { merkleVerify } = await import("./riddle-pool-math");
    const p = await suddenDeath([{ a: true, b: true }, { a: false, b: true }]);
    const t = await runDuel(31);
    expect(S.calls.map((c) => [c.method, c.args.round ?? null])).toEqual([["draw_duel_riddle", null], ["draw_duel_riddle", 2], ["settle_duel_signed", null]]);
    // every call of round 2 names round 2: both answers and the judge
    expect(S.markets).toEqual(["arena.kibble.near:duel:31", "arena.kibble.near:duel:31", "arena.kibble.near:duel:31:round:2", "arena.kibble.near:duel:31:round:2"]);
    expect(S.judged.map((j) => j[4])).toEqual(["arena.kibble.near:duel:31", "arena.kibble.near:duel:31:round:2"]);
    const settle = S.calls[2].args as SettleArgs;
    expect(settle.verdict.signature).toBe("jsig-arena.kibble.near:duel:31");
    expect(settle.sudden_death).toHaveLength(1);
    const r2 = settle.sudden_death![0], d2 = S.roundDraws[0];
    expect(d2.pool).toBe(1);
    expect(r2.riddle.id).toBe(p.lists[1][d2.index as number].id);
    expect(merkleVerify(r2.riddle, d2.index as number, d2.size as number, r2.riddle_proof, p.roots[1])).toBe(true);
    expect(r2.answer_a).toEqual({ request_text: `req-5-${r2.riddle.text}`, response_text: "res-5", signature: "sig-5-r2" });
    expect(r2.verdict.signature).toBe("jsig-arena.kibble.near:duel:31:round:2");
    // the result is the contract's, said with the pets' names; the transcript has both rounds for the stage
    expect(t.referee.winner).toBe("b");
    expect(t.referee.reason).toBe("Both right in round 1; only Biscuit was right in round 2. Ruled on 2.");
    expect(t.decided).toEqual({ winner: "b", by: "only_correct", round: 2 });
    expect(t.rounds?.map((r) => [r.round, r.pool, r.correct])).toEqual([[1, 0, { a: true, b: true }], [2, 1, { a: false, b: true }]]);
    expect(t.rounds?.[1].riddle.text).toBe(p.lists[1][d2.index as number].text);
    expect(t.signed?.rounds?.map((r) => r.label)).toEqual(["arena.kibble.near:duel:31", "arena.kibble.near:duel:31:round:2"]);
    expect(t.signed?.rounds?.[1].draw.seed).toBe("cd".repeat(32));
  });

  it("sudden death: both right three times is a draw, and both wrong in round 2 is a draw", async () => {
    const { runDuel } = await import("./arena");
    await suddenDeath([{ a: true, b: true }, { a: true, b: true }, { a: true, b: true }]);
    const t = await runDuel(31);
    expect(S.calls.filter((c) => c.method === "draw_duel_riddle").map((c) => c.args.round ?? 1)).toEqual([1, 2, 3]);
    expect(S.roundDraws.map((d) => d.pool)).toEqual([1, 2]);
    expect((S.calls.at(-1)!.args as SettleArgs).sudden_death).toHaveLength(2);
    expect(t.referee).toMatchObject({ winner: "draw", reason: "Both right in all 3 rounds; a draw, stakes back. Ruled on 3." });

    S.db.clear(); S.calls = []; S.roundDraws = []; S.rule3 = {}; S.markets = [];
    (S.duel as Record<string, unknown>).status = "accepted";
    await suddenDeath([{ a: true, b: true }, { a: false, b: false }]);
    const u = await runDuel(31);
    expect(S.calls.map((c) => c.args.round ?? null)).toEqual([null, 2, null]);
    expect(u.referee).toMatchObject({ winner: "draw", reason: "Both right in round 1; neither was right in round 2; stakes back. Ruled on 2." });
    expect(u.decided?.by).toBe("both_wrong");
  }, 20_000);

  it("a personal duel (rule 4): each pet is asked as its personality, and both wrong plays an easier round", async () => {
    const { runDuel } = await import("./arena");
    const { duelPick, duelPools, pathPick } = await import("./duel-pools");
    const { merkleVerify } = await import("./riddle-pool-math");
    const p = duelPools();
    Object.assign(S.pins!, { rule: 4, names: ["Mochi", "Biscuit"], minds: ["sage", "detective"] });
    S.draw = { duel_id: "31", pools_version: 1, pool: 1, root: p.roots[1], size: p.sizes[1], seed: null, index: null, drawn_at: null, not_before: null };
    S.rule3 = { "arena.kibble.near:duel:31": { a: false, b: false }, "arena.kibble.near:duel:31:round:2": { a: false, b: true } };
    const t = await runDuel(31);
    expect(S.calls.map((c) => [c.method, c.args.round ?? null])).toEqual([["draw_duel_riddle", null], ["draw_duel_riddle", 2], ["settle_duel_signed", null]]);
    expect(S.minds.sort()).toEqual([["12", "detective"], ["12", "detective"], ["5", "sage"], ["5", "sage"]]);
    // round 2's chain draw is a seed only; its riddle is the easier pool's pick, as the contract works it out
    expect(S.roundDraws[0].index).toBeNull();
    const want = pathPick([{ pool: 1, index: duelPick("ab".repeat(32), p.sizes[1]), correct: { a: false } }], "cd".repeat(32), p.sizes);
    expect(want.pool).toBe(0);
    const r2 = (S.calls[2].args as SettleArgs).sudden_death![0];
    expect(r2.riddle.id).toBe(p.lists[0][want.index].id);
    expect(merkleVerify(r2.riddle, want.index, p.sizes[0], r2.riddle_proof, p.roots[0])).toBe(true);
    expect(t.referee).toMatchObject({ winner: "b", reason: "Round 1 tied; only Biscuit was right in round 2. Ruled on 2." });
    expect(t.rounds?.map((r) => [r.round, r.pool])).toEqual([[1, 1], [2, 0]]);
    expect(t.signed?.rounds?.[1].draw).toMatchObject({ pool: 0, index: want.index, root: p.roots[0], seed: "cd".repeat(32) });
    expect([t.rule, t.minds]).toEqual([4, { a: "sage", b: "detective" }]);
  }, 20_000);

  it("moods (rule 5): two sages are asked in the moods each round's seed gives them", async () => {
    const { runDuel } = await import("./arena");
    const { duelPools } = await import("./duel-pools");
    const { seedMoods } = await import("./duel-rule");
    const p = duelPools();
    Object.assign(S.pins!, { rule: 5, names: ["Mochi", "Biscuit"], minds: ["sage", "sage"] });
    S.draw = { duel_id: "31", pools_version: 1, pool: 1, root: p.roots[1], size: p.sizes[1], seed: null, index: null, drawn_at: null, not_before: null };
    S.rule3 = { "arena.kibble.near:duel:31": { a: true, b: true }, "arena.kibble.near:duel:31:round:2": { a: true, b: false } };
    const t = await runDuel(31);
    const m1 = seedMoods("ab".repeat(32)), m2 = seedMoods("cd".repeat(32));
    expect(S.moods.sort()).toEqual([
      ["arena.kibble.near:duel:31", "12", m1.b], ["arena.kibble.near:duel:31", "5", m1.a],
      ["arena.kibble.near:duel:31:round:2", "12", m2.b], ["arena.kibble.near:duel:31:round:2", "5", m2.a],
    ]);
    expect(t.rounds?.map((r) => r.moods)).toEqual([m1, m2]);
    expect(t.referee).toMatchObject({ winner: "a", reason: "Round 1 tied; only Mochi was right in round 2. Ruled on 2." });
    expect(t.rule).toBe(5);
  }, 20_000);

  it("sudden death: one right in round 1 draws no more rounds, and a run cut off at round 2 resumes there", async () => {
    const { runDuel } = await import("./arena");
    await suddenDeath([{ a: true, b: false }]);
    const t = await runDuel(31);
    expect(S.calls.map((c) => c.method)).toEqual(["draw_duel_riddle", "settle_duel_signed"]);
    expect((S.calls[1].args as SettleArgs).sudden_death).toBeUndefined();
    expect(t.referee.reason).toBe("Only Mochi was right. Ruled on 31.");

    S.db.clear(); S.calls = []; S.roundDraws = []; S.rule3 = {}; S.asked = []; S.judged = [];
    (S.duel as Record<string, unknown>).status = "accepted";
    await suddenDeath([{ a: true, b: true }, { a: true, b: false }]);
    // round 2 can't be drawn this pass: round 1's calls are kept
    S.failRound = 1;
    await expect(runDuel(31)).rejects.toThrow("can't be drawn yet");
    expect(S.judged).toHaveLength(1);
    const u = await runDuel(31);
    // round 1 is not asked again; round 2 is played and settles
    expect(S.judged.map((j) => j[4])).toEqual(["arena.kibble.near:duel:31", "arena.kibble.near:duel:31:round:2"]);
    expect(S.asked).toHaveLength(4);
    expect(u.referee.winner).toBe("a");
  }, 20_000);

  it("a judge panel: judges 1 and 2 at once, judge 3 only when they differ, the majority counts", async () => {
    const { runDuel } = await import("./arena");
    await suddenDeath([]);
    (S.pins as Record<string, unknown>).judges = [signer("0xref", "z-ai/glm-5.3-flash", 4), signer("0xj2", "Qwen/Qwen3.6-35B-A3B-FP8", 5), signer("0xj3", "Qwen/Qwen3.8-27B", 6)];
    const r1 = "arena.kibble.near:duel:31", r2 = `${r1}:round:2`;
    // round 1: judge 1 says only A, judge 2 both: judge 3 says both, so both right and round 2 is played
    // round 2: judges 1 and 2 agree only B is right, no judge 3
    S.byJudge = {
      "0xref": { [r1]: { a: true, b: false }, [r2]: { a: false, b: true } },
      "0xj2": { [r1]: { a: true, b: true }, [r2]: { a: false, b: true } },
      "0xj3": { [r1]: { a: true, b: true } },
    };
    const t = await runDuel(31);
    expect(S.judged.map((j) => j[4])).toEqual([r1, r1, r1, r2, r2]);
    const settle = S.calls.at(-1)!.args as { panel?: { verdict_2: Record<string, string>; verdict_3?: Record<string, string> }; sudden_death?: Array<{ panel?: { verdict_2: Record<string, string>; verdict_3?: Record<string, string> } }> };
    expect(settle.panel?.verdict_2.signature).toBe(`jsig-${r1}-0xj2`);
    expect(settle.panel?.verdict_3?.signature).toBe(`jsig-${r1}-0xj3`);
    expect(settle.sudden_death?.[0].panel?.verdict_2.signature).toBe(`jsig-${r2}-0xj2`);
    expect(settle.sudden_death?.[0].panel?.verdict_3).toBeUndefined();
    expect(t.referee.winner).toBe("b");
    expect(t.rounds?.[0].correct).toEqual({ a: true, b: true });
    expect(t.rounds?.[0].judges?.map((j) => [j.judge, j.model, j.correct])).toEqual([[1, "z-ai/glm-5.3-flash", { a: true, b: false }], [2, "Qwen/Qwen3.6-35B-A3B-FP8", { a: true, b: true }], [3, "Qwen/Qwen3.8-27B", { a: true, b: true }]]);
    expect(t.rounds?.[1].judges).toHaveLength(2);
    // every verdict was kept on its own key
    expect(S.db.has("misc-duel-signed-31-verdict-j3")).toBe(true);
    expect(S.db.has("misc-duel-signed-31-r2-verdict-j2")).toBe(true);
    expect(S.db.has("misc-duel-signed-31-r2-verdict-j3")).toBe(false);
  }, 20_000);

  it("keeps the old path for a duel accepted before signed duels", async () => {
    const { runDuel } = await import("./arena");
    S.pins = null;
    vi.stubEnv("NEAR_AI_API_KEY", "test");
    await runDuel(31);
    expect(S.calls.map((c) => c.method)).toEqual(["settle_duel"]);
    expect(S.asked).toHaveLength(0);
    expect(S.oldPath.answers).toBeGreaterThan(0);
  });
});
