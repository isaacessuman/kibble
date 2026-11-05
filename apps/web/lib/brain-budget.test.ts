import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

/* A chat thought inside the request's time (5 Nov scan): the visitor's credit is checked holding the lease
   and spent only once the charge lands; a charge that fails takes back only this thought's turns. */

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const F = vi.hoisted(() => ({
  memory: { summary: "", messages: [] as Array<Record<string, unknown>>, events: [] as unknown[], tricks: [] as unknown[] },
  order: [] as string[],
  chargeFails: false,
  undone: null as null | unknown[],
  restored: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("openai", () => ({ default: class {} }));
vi.mock("./care", () => ({ formsIndex: async () => ({}) }));
vi.mock("./db", () => ({ insertDoc: async () => true, takeLease: async () => "me", releaseLease: async () => undefined, renewLease: async () => true }));
vi.mock("./nearfs", () => ({ publishSnapshot: async () => ({ cid: "x", published: true }) }));
vi.mock("./verify", async () => {
  const { createHash: h } = await import("node:crypto");
  return { sha256hex: (b: Uint8Array | string) => h("sha256").update(b).digest("hex"), fetchSignature: async () => ({ ...sigOf() }), verifyReply: async () => ({ verified: true, signedBy: "model" }) };
});
let lastBody: Uint8Array | null = null;
const response = JSON.stringify({ id: "chatcmpl-x", choices: [{ message: { content: "Hello." } }] });
const sigOf = () => ({ text: `Qwen/Qwen3.8-27B:${sha(lastBody!)}:${sha(response)}`, signature: "0x" + "11".repeat(65), signing_address: "0xabc", signature_kind: "model" });
const pet = { id: "7", name: "Biscuit", species: "pup", personality_id: "sleepy", kibble: 8, balance: "1000000000000000000000000", mood: "content", age_days: 3, level: 1, last_active_at: 0, daily_spent: "0", memory_root: "aa".repeat(32) };
vi.mock("./near", () => ({
  PETS: "pets.kibble.near",
  cached: async (_k: string, _ms: number, load: () => Promise<unknown>) => load(),
  forget: () => undefined,
  getPetView: async () => ({ ...pet }),
  yoctoToUsd: () => 5,
  near: () => ({ view: async (_c: string, method: string) => (method === "prompts" ? [["shared", "You are {name}."], ["sleepy", "Sleepy."], ["model:small", "Qwen/Qwen3.8-27B"]] : method === "get_policy" ? { daily_spent: "0" } : method === "thought_price_of" ? "1" : { owner_id: "alice.near" }) }),
  brainForPets: () => ({ call: async () => { F.order.push("charge"); if (F.chargeFails) throw new Error("RPC down"); return { status: { SuccessValue: Buffer.from(JSON.stringify(pet)).toString("base64") } }; } }),
}));
vi.mock("./store", () => ({
  FOLD_AT: 99, FOLD_COUNT: 14, ago: () => "now",
  memoryLease: () => "lease",
  drainDiaryQueue: async () => undefined,
  syncEvents: async () => structuredClone(F.memory),
  loadMemory: async () => structuredClone(F.memory),
  saveMemory: async (_id: string, m: typeof F.memory) => { F.memory = structuredClone(m); },
  appendMessages: async (_id: string, msgs: Array<Record<string, unknown>>) => { F.memory.messages.push(...msgs); return structuredClone(F.memory); },
  undoTurns: async (_id: string, turns: unknown[]) => { F.undone = turns; },
  addEvent: async () => undefined,
  withMemoryLease: async (_id: string, _ms: number, fn: () => Promise<unknown>) => fn(),
}));

beforeEach(() => {
  vi.stubEnv("NEAR_AI_API_KEY", "test-key");
  F.memory = { summary: "", messages: [], events: [], tricks: [] };
  F.order = []; F.chargeFails = false; F.undone = null;
  vi.stubGlobal("fetch", async (_url: string, init: { body: Uint8Array }) => { lastBody = init.body; F.order.push("enclave"); return new Response(response, { status: 200 }); });
});

describe("think within a budget", async () => {
  const { think, signatureTries } = await import("./brain");

  it("checks the credit before the enclave and spends it after the charge", async () => {
    const r = await think("7", "hi", "7", "visitor", { budgetMs: 45_000, gate: async () => { F.order.push("gate"); }, onCharged: async () => { F.order.push("spent"); } });
    expect(r.proven).toBe(true);
    expect(F.order).toEqual(["gate", "enclave", "charge", "spent"]);
  });

  it("asks nothing of the enclave when the credit is gone", async () => {
    await expect(think("7", "hi", "7", "visitor", { budgetMs: 45_000, gate: async () => { throw new Error("Your paid messages are used up."); } })).rejects.toThrow(/used up/);
    expect(F.order).toEqual([]);
  });

  it("doesn't start a thought the request has no time left for", async () => {
    await expect(think("7", "hi", "7", "owner", { budgetMs: 10_000 })).rejects.toThrow(/still answering/);
    expect(F.order).toEqual([]);
  });

  it("a failed charge takes back this thought's two turns, and spends nothing", async () => {
    F.chargeFails = true;
    F.memory.messages = [{ role: "user", content: "older", at: 1 }];
    const spent = vi.fn();
    await expect(think("7", "hi", "7", "owner", { budgetMs: 45_000, onCharged: spent })).rejects.toThrow(/RPC down/);
    expect((F.undone as Array<{ content: string }>).map((x) => x.content)).toEqual(["hi", "Hello."]);
    expect(spent).not.toHaveBeenCalled();
  });

  it("fits the signature's retries in the time left", () => {
    expect([1_000, 13_000, 15_000, 40_000].map(signatureTries)).toEqual([1, 1, 2, 4]);
  });
});
