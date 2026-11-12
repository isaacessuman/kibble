import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./swr", () => ({ swr: async (_k: string, _f: number, load: () => Promise<unknown>) => load() }));

/* 12 Nov: near-kit's fetch has no deadline, so an endpoint that hangs (rather than refusing) used to hold a page
   until the host cut it off. Now each endpoint gets a few seconds and the next one takes over. */
describe("a NEAR read", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); vi.useRealTimers(); });

  it("moves on from an endpoint that hangs", async () => {
    vi.stubEnv("NEAR_NETWORK", "mainnet");
    vi.stubEnv("NEAR_RPC_URL", "https://hang.example");
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url instanceof Request ? url.url : url);
      asked.push(u);
      if (u.startsWith("https://hang.example")) {
        // never answers, except to give up when its signal says so
        return new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { id?: unknown };
      const result = { result: [...Buffer.from(JSON.stringify(7))], logs: [], block_height: 1, block_hash: "x" };
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    const { near } = await import("./near");
    const t0 = Date.now();
    const v = await near().view("pets.kibble.near", "get_total", {});
    expect(v).toBe(7);
    expect(asked[0]).toMatch(/^https:\/\/hang\.example/);
    expect(asked.some((u) => !u.startsWith("https://hang.example"))).toBe(true);
    // the hanging endpoint was given up on after its deadline (6 s), not held for a minute
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 20_000);
});
