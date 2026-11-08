import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { rheaStatus, rheaSwapFor } from "./rhea-swap";

const NEAR = 10n ** 24n;
const ONE = 10n ** 18n;
const SENDER = "0x1111111111111111111111111111111111111111";
const ROUTER = "0x2222222222222222222222222222222222222222";
const DEP = "0x3333333333333333333333333333333333333333";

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
    if (path === "/api/v2/swap/swap") return new Response(JSON.stringify({ code: 0, msg: "ok", data: { chainType: "evm", router: "nearintents", tx: { to: DEP, data: "0x", value: body.amountIn, gasLimit: "21000", chainId: Number(body.fromChain) }, deposit: { depositAddress: DEP, orderId: DEP }, ...build } }));
    if (path === "/api/swap/order-status") return new Response(JSON.stringify({ code: 0, msg: "ok", data: { status: new URL(url).searchParams.get("orderId"), amountOut: new URL(url).searchParams.get("router") === "paid" ? "651278702180619402985074" : null, swapDetails: { amountOut: null } } }));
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
    expect(b).toMatchObject({ chainId: 43114, to: DEP, orderId: DEP, router: "nearintents", depositAddress: DEP });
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
    mockRhea(30n * NEAR, { tx: { to: DEP, data: "0x", value: "1", chainId: 1 } });
    await expect(rheaSwapFor(43114, NEAR, SENDER, "s.near")).rejects.toThrow(/didn't check out/);
    // a route that isn't a plain transfer to the deposit address (calldata to a router) is refused
    mockRhea(30n * NEAR, { tx: { to: ROUTER, data: "0xabcd", value: "__AMOUNT__", chainId: 43114 }, deposit: { depositAddress: DEP } });
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const r = await real(url as string, init);
      if (!String(url).endsWith("/swap/swap")) return r;
      const j = await r.json();
      j.data.tx.value = JSON.parse(String(init!.body)).amountIn;
      return new Response(JSON.stringify(j));
    });
    await expect(rheaSwapFor(43114, NEAR / 2n, SENDER, "s.near")).rejects.toThrow(/can't check/);
  });
  it("takes RHEA's real build: a hex value, a plain transfer to the NEAR Intents deposit address, and refuses one sent elsewhere", async () => {
    const DEP = "0xE62A3f846aaFD27bDc3Ba8e498640d5c74062906";
    mockRhea(30n * NEAR, { tx: { chainId: 43114, data: "0x", to: DEP.toLowerCase(), value: "__HEX__" }, deposit: { depositAddress: DEP, orderId: DEP } });
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const r = await real(url as string, init);
      if (!String(url).endsWith("/swap/swap")) return r;
      const j = await r.json();
      j.data.tx.value = `0x${BigInt(JSON.parse(String(init!.body)).amountIn).toString(16)}`;
      return new Response(JSON.stringify(j));
    });
    const b = await rheaSwapFor(43114, NEAR / 2n, SENDER, "s.near");
    expect(b.value).toBe(b.amountIn);
    expect(b.depositAddress).toBe(DEP);
    expect(b.orderId).toBe(DEP);
    mockRhea(30n * NEAR, { tx: { chainId: 43114, data: "0x", to: ROUTER, value: "0" }, deposit: { depositAddress: DEP } });
    await expect(rheaSwapFor(43114, NEAR / 2n, SENDER, "s.near")).rejects.toThrow(/didn't check out/);
  });
  it("reads RHEA's statuses in 1-Click's words", async () => {
    mockRhea(NEAR);
    const st = async (s: string, router = "x") => (await rheaStatus(s, router)).status;
    expect(await st("COMPLETED")).toBe("SUCCESS");
    expect(await st("FILLED")).toBe("SUCCESS");
    expect(await st("REFUNDED")).toBe("REFUNDED");
    expect(await st("PENDING")).toBe("PENDING_DEPOSIT");
    expect(await st("IN_PROGRESS")).toBe("PROCESSING");
    // a NEAR Intents order: 1-Click's own words come through as they are, with what arrived
    expect(await st("PENDING_DEPOSIT")).toBe("PENDING_DEPOSIT");
    expect(await st("KNOWN_DEPOSIT_TX")).toBe("KNOWN_DEPOSIT_TX");
    expect(await st("INCOMPLETE_DEPOSIT")).toBe("INCOMPLETE_DEPOSIT");
    expect(await rheaStatus("SUCCESS", "paid")).toEqual({ status: "SUCCESS", amountOut: "651278702180619402985074" });
    expect((await rheaStatus("SUCCESS", "x")).amountOut).toBeUndefined();
  });
});
