import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { rheaStatus, rheaSwapFor } from "./rhea-swap";

const NEAR = 10n ** 24n;
const ONE = 10n ** 18n;
const SENDER = "0x1111111111111111111111111111111111111111";
const ROUTER = "0x2222222222222222222222222222222222222222";

/** RHEA's API as the docs describe it: a quote gives `rate` yocto of wNEAR per whole coin (99% of it guaranteed),
    a build returns `build`. */
function mockRhea(rate: bigint, build: Record<string, unknown> = {}) {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, body });
    if (path === "/api/v2/swap/quote") {
      const out = (BigInt(body.amountIn) * rate) / ONE;
      return new Response(JSON.stringify({ code: 0, msg: "ok", data: { isCrossChain: true, bestQuote: { router: "nearintents", amountOut: out.toString(), minAmountOut: ((out * 99n) / 100n).toString(), preSwap: null, bridge: { route: "intents" } } } }));
    }
    if (path === "/api/v2/swap/swap") return new Response(JSON.stringify({ code: 0, msg: "ok", data: { chainType: "evm", router: "nearintents", tx: { to: ROUTER, data: "0xabcd", value: body.amountIn, gasLimit: "250000", chainId: Number(body.fromChain) }, deposit: { depositAddress: "dep-1", orderId: "order-1" }, ...build } }));
    if (path === "/api/swap/order-status") return new Response(JSON.stringify({ code: 0, msg: "ok", data: { status: new URL(url).searchParams.get("orderId") } }));
    return new Response(JSON.stringify({ code: 1, msg: "unknown" }), { status: 404 });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("a RHEA adoption swap", () => {
  it("asks for enough coin that RHEA's guaranteed minimum covers the adoption, and sends it to the sponsor", async () => {
    const calls = mockRhea(30n * NEAR); // 1 AVAX ≈ 30 NEAR
    const b = await rheaSwapFor(43114, NEAR / 2n, SENDER, "guests.kibble.near");
    expect(BigInt(b.minOut) >= NEAR / 2n).toBe(true);
    expect(b).toMatchObject({ chainId: 43114, to: ROUTER, orderId: "order-1", router: "nearintents", depositAddress: "dep-1" });
    expect(b.value).toBe(b.amountIn);
    const build = calls.find((c) => c.path === "/api/v2/swap/swap")!.body;
    expect(build).toMatchObject({ fromChain: "43114", toChain: "near", tokenIn: "0x0000000000000000000000000000000000000000", tokenOut: "wrap.near", recipient: "guests.kibble.near", sender: SENDER, router: "nearintents" });
    expect(build.quoteWaitingTimeMs).toBeUndefined();
  });
  it("refuses a chain not offered, a bad sender, an approval or a signed-order route, and a transaction to another chain", async () => {
    mockRhea(30n * NEAR);
    await expect(rheaSwapFor(1, NEAR, SENDER, "s.near")).rejects.toThrow(/isn't offered/);
    await expect(rheaSwapFor(43114, NEAR, "nope", "s.near")).rejects.toThrow(/EVM wallet/);
    mockRhea(30n * NEAR, { approve: { tx: {} } });
    await expect(rheaSwapFor(43114, NEAR, SENDER, "s.near")).rejects.toThrow(/can't sign/);
    mockRhea(30n * NEAR, { executionType: "signature" });
    await expect(rheaSwapFor(43114, NEAR, SENDER, "s.near")).rejects.toThrow(/can't sign/);
    mockRhea(30n * NEAR, { tx: { to: ROUTER, data: "0x", value: "1", chainId: 1 } });
    await expect(rheaSwapFor(43114, NEAR, SENDER, "s.near")).rejects.toThrow(/didn't check out/);
  });
  it("reads RHEA's statuses in 1-Click's words", async () => {
    mockRhea(NEAR);
    expect(await rheaStatus("COMPLETED", "nearintents")).toBe("SUCCESS");
    expect(await rheaStatus("FILLED", "x")).toBe("SUCCESS");
    expect(await rheaStatus("REFUNDED", "x")).toBe("REFUNDED");
    expect(await rheaStatus("PENDING", "x")).toBe("PENDING_DEPOSIT");
    expect(await rheaStatus("IN_PROGRESS", "x")).toBe("PROCESSING");
  });
});
