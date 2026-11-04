import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./near", () => ({ getPetView: async () => null }));
vi.mock("./brief-check", () => ({ checkBrief: async () => ({ ok: true }) }));
vi.mock("./db", () => ({ bumpDoc: async () => 0, getDoc: async () => null, putDoc: async () => undefined, releaseLease: async () => undefined, takeLease: async () => "x" }));
vi.mock("./store", () => ({ addEvent: async () => undefined }));
vi.mock("./pet-work", () => ({ doPetWork: async () => null, outputSha256: () => "ab".repeat(32) }));

describe("an Agent Market delivery", () => {
  it("is the work, then how to check the pet's enclave wrote it", async () => {
    const { deliverable } = await import("./agent-market");
    const md = deliverable("Judge", "3", { output: "Three names: Ember, Quill, Moss.", model: "Qwen/Qwen3.6-35B-A3B-FP8", chatId: "chat-1", request: "{}", response: "{}", signature: { verified: true, signing_address: "0xfdbd" }, verifyAt: "https://example/verify" }, "https://playkibble.com");
    expect(md.startsWith("Three names: Ember, Quill, Moss.\n\n---")).toBe(true);
    expect(md).toContain("`0xfdbd`");
    expect(md).toContain("ab".repeat(32));
    expect(md).toContain("https://playkibble.com/pet/3");
  });
  it("does nothing until the listing's token is set", async () => {
    const { agentMarketTick } = await import("./agent-market");
    delete process.env.AGENT_MARKET_TOKEN;
    expect(await agentMarketTick()).toEqual({ skipped: "AGENT_MARKET_TOKEN is not set" });
  });
});
