import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

/* The charged thought, end to end against fakes: the enclave's signature is checked before any charge,
   an unproven reply is free, and a proven one is charged with its receipt, the hash of the exact request
   and the NEARFS snapshot of the diary (28 Oct). */

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

const F = vi.hoisted(() => ({
  memory: { summary: "", messages: [] as Array<Record<string, unknown>>, events: [{ kind: "fed", at: 5, text: "Bob fed you." }], tricks: [] as unknown[] },
  calls: [] as Array<{ method: string; args: Record<string, unknown> }>,
  published: [] as Uint8Array[],
  docs: new Map<string, unknown>(),
  prompts: [] as Array<[string, string]>,
  sig: null as null | Record<string, string>,
  verdict: { verified: true, signedBy: "model" } as { verified: boolean; signedBy?: string; reason?: string },
  request: null as null | Uint8Array,
}));

vi.mock("server-only", () => ({}));
vi.mock("openai", () => ({ default: class {} }));
vi.mock("./care", () => ({ formsIndex: async () => ({}) }));
vi.mock("./db", () => ({
  insertDoc: async (k: string, _kind: string, d: unknown) => (F.docs.has(k) ? false : (F.docs.set(k, d), true)),
  takeLease: async () => "me",
  releaseLease: async () => undefined,
}));
vi.mock("./nearfs", () => ({ publishSnapshot: async (b: Uint8Array) => { F.published.push(b); return { cid: "x", published: true }; } }));
vi.mock("./verify", async () => {
  const { createHash: h } = await import("node:crypto");
  return {
    sha256hex: (b: Uint8Array | string) => h("sha256").update(b).digest("hex"),
    fetchSignature: async () => F.sig,
    verifyReply: async () => F.verdict,
  };
});
const pet = { id: "7", name: "Biscuit", species: "pup", personality_id: "sleepy", kibble: 8, balance: "1000000000000000000000000", mood: "content", age_days: 3, level: 1, last_active_at: 0, daily_spent: "0", memory_root: "aa".repeat(32) };
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  cached: async (_k: string, _ms: number, load: () => Promise<unknown>) => load(),
  forget: () => undefined,
  getPetView: async () => ({ ...pet }),
  yoctoToUsd: () => 5,
  near: () => ({ view: async (_c: string, method: string) => (method === "prompts" ? F.prompts : method === "get_policy" ? { daily_spent: "0" } : method === "thought_price_of" ? "1" : { owner_id: "alice.near" }) }),
  brainForPets: () => ({ call: async (_c: string, method: string, args: Record<string, unknown>) => { F.calls.push({ method, args }); return { status: { SuccessValue: Buffer.from(JSON.stringify(pet)).toString("base64") } }; } }),
}));
vi.mock("./store", () => ({
  FOLD_AT: 99, FOLD_COUNT: 14, ago: () => "now",
  memoryLease: () => "lease",
  syncEvents: async () => structuredClone(F.memory),
  loadMemory: async () => structuredClone(F.memory),
  saveMemory: async (_id: string, m: typeof F.memory) => { F.memory = structuredClone(m); },
  appendMessages: async (_id: string, msgs: Array<Record<string, unknown>>) => { F.memory.messages.push(...msgs); return structuredClone(F.memory); },
  addEvent: async () => undefined,
  withMemoryLease: async (_id: string, _ms: number, fn: () => Promise<unknown>) => fn(),
}));

const fullPrompts: Array<[string, string]> = [["shared", "You are {name}."], ["sleepy", "Personality: Sleepy."], ["mood:fed", "You are fed."], ["model:small", "Qwen/Qwen3.8-27B"], ["model:medium", "Qwen/Qwen3.6-35B-A3B-FP8"], ["model:large", "Qwen/Qwen3.6-35B-A3B-FP8"]];
const response = JSON.stringify({ id: "chatcmpl-abc", choices: [{ message: { content: "Mmm, hello." } }], usage: { prompt_tokens: 10, completion_tokens: 3 } });

beforeEach(() => {
  vi.stubEnv("NEAR_AI_API_KEY", "test-key");
  F.memory = { summary: "", messages: [], events: [{ kind: "fed", at: 5, text: "Bob fed you." }], tricks: [] };
  F.calls = []; F.published = []; F.docs = new Map(); F.prompts = fullPrompts;
  F.verdict = { verified: true, signedBy: "model" };
  vi.stubGlobal("fetch", async (_url: string, init: { body: Uint8Array }) => {
    F.request = init.body;
    F.sig = { text: `Qwen/Qwen3.8-27B:${sha(init.body)}:${sha(response)}`, signature: "0x" + "11".repeat(65), signing_address: "0xabc", signature_kind: "model" };
    return new Response(response, { status: 200 });
  });
});

describe("think", async () => {
  const { think, chainWords, modelPrompts, thoughtCostYocto } = await import("./brain");
  const { cidOfRoot, checkMessages, checkSnapshot } = await import("kibble-kit");

  it("charges a proven thought with its receipt, the request's hash and the diary snapshot's CID", async () => {
    const r = await think("7", "hi");
    expect(r.proven).toBe(true);
    const charge = F.calls.find((c) => c.method === "charge_inference")!;
    expect(charge.args.cost).toBe("1200000000000000000000");
    expect(charge.args.receipt).toBe(sha(F.sig!.text));
    expect(charge.args.chat_id).toBe("chatcmpl-abc");
    expect(charge.args.prompt_root).toBe(sha(F.request!));
    // the request body names the model the contract holds for the tier
    expect(JSON.parse(Buffer.from(F.request!).toString("utf8")).model).toBe("Qwen/Qwen3.8-27B");
    // the published snapshot hashes to the committed root, links to the root before it and holds the events
    expect(F.published).toHaveLength(1);
    const check = checkSnapshot(F.published[0], charge.args.memory_root as string);
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.snapshot.prev_root).toBe("aa".repeat(32));
      expect(check.snapshot.events[0].text).toBe("Bob fed you.");
      // the conversation is committed by hash only, and the stored turns (with the receipt) match it
      expect(Buffer.from(F.published[0]).toString("utf8")).not.toContain("Mmm, hello.");
      expect(checkMessages(check.snapshot, F.memory as never)).toBe(true);
      expect(F.memory.messages[1]).toMatchObject({ content: "Mmm, hello.", verified: true, receipt: sha(F.sig!.text) });
    }
    expect(charge.args.memory_cid).toBe(cidOfRoot(charge.args.memory_root as string));
    // the exact bytes are kept, so sha256(request):sha256(response) can be recomputed
    const kept = F.docs.get("misc-thought-chatcmpl-abc") as { request: string; response: string };
    expect(`Qwen/Qwen3.8-27B:${sha(kept.request)}:${sha(kept.response)}`).toBe(F.sig!.text);
  });

  it("doesn't charge a reply whose signature does not check out, and marks it unproven", async () => {
    F.verdict = { verified: false, reason: "that address is not in the model's attestation report" };
    const r = await think("7", "hi");
    expect(r.proven).toBe(false);
    expect(r.cost).toBe("0");
    expect(F.calls.filter((c) => c.method === "charge_inference")).toHaveLength(0);
    expect(F.published).toHaveLength(0);
    expect(F.memory.messages[1]).toMatchObject({ verified: false, cost: "0" });
  });

  it("doesn't count a gateway signature as proof of the model", async () => {
    F.verdict = { verified: true, signedBy: "gateway" };
    expect((await think("7", "hi")).proven).toBe(false);
  });

  it("refuses to think without the words and the model on chain (no file fallback)", async () => {
    F.prompts = fullPrompts.filter(([k]) => k !== "model:small");
    await expect(think("7", "hi")).rejects.toThrow(/no model:small prompt/);
    expect(() => chainWords({}, 1, "sleepy")).toThrow(/shared, sleepy, model:small/);
  });

  it("prices and names models exactly as the contract's tiers", () => {
    expect(modelPrompts()).toEqual({ "model:small": "Qwen/Qwen3.8-27B", "model:medium": "Qwen/Qwen3.6-35B-A3B-FP8", "model:large": "Qwen/Qwen3.6-35B-A3B-FP8" });
    // contracts/pets/src/proof.rs THOUGHT_TIERS
    expect([1, 4, 5, 9, 10, 30].map((l) => thoughtCostYocto(l).toString())).toEqual(["1200000000000000000000", "1200000000000000000000", "1800000000000000000000", "1800000000000000000000", "3000000000000000000000", "3000000000000000000000"]);
  });
});
