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
  judged: [] as string[][],
  drawEarly: false,
  calls: [] as Array<{ method: string; args: Record<string, unknown> }>,
  asked: [] as Array<[string, string]>,
  failSettle: 0,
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
      if (method === "get_config") return { referee_fee_bps: 1000 };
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
      if (method === "draw_duel_riddle") {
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
  marketForDuel: async () => null,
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
  signedPetAnswer: async (signer: { address: string; model: string }, market: string, pet: string, riddle: string) => {
    S.asked.push([pet, signer.address]);
    return { market, pet, answer: pet === "5" ? "A candle." : "A snowman.", model: signer.model, request_text: `req-${pet}-${riddle}`, response_text: `res-${pet}`, signature: `sig-${pet}`, signing_address: signer.address, signed_text: "t" };
  },
  signedDuelJudgement: async (signer: { address: string; model: string }, duel: string, _r: unknown, pet1: string, reply1: string, pet2: string, reply2: string) => {
    S.judged.push([pet1, reply1, pet2, reply2]);
    // only pet 5's candle is right
    return { correct1: pet1 === "5", correct2: pet2 === "5", reason: "Only the candle fits.", proof: { slot: duel, model: signer.model, request_text: "jreq", response_text: "jres", signature: "jsig", signing_address: signer.address, signed_text: "t" } };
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
  S.failSettle = 0;
  S.oldPath.answers = 0;
  S.draw = null;
  S.drawEarly = false;
  S.judged = [];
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
    expect(S.judged[0]).toEqual(bFirst ? ["12", "A snowman.", "5", "A candle."] : ["5", "A candle.", "12", "A snowman."]);
    expect(t.referee.winner).toBe("a");
    expect(t.referee.reason).toBe("Only Pet 5 was right. Only the candle fits.");
    expect(t.signed?.decision).toMatchObject({ by: "only_correct", order: bFirst ? "b_first" : "a_first", correct: { a: true, b: false }, words: { a: 2, b: 2 } });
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
