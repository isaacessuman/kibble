import { describe, expect, it } from "vitest";
import { dryRefundFor } from "./dry-refund";

describe("a dry run's placeholder refund address", () => {
  it("is well formed for the source chain's family, and missing for chains it doesn't know", () => {
    expect(dryRefundFor("nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near")).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(dryRefundFor("nep141:eth.omft.near")).toMatch(/^0x/);
    expect(dryRefundFor("nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near")).toMatch(/^0x/);
    expect(dryRefundFor("nep245:v2_1.omni.hot.tg:137_qiStmoQJDQPTebaPjgx5VBxZv6L")).toMatch(/^0x/);
    expect(dryRefundFor("nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near")).toBe("So11111111111111111111111111111111111111112");
    expect(dryRefundFor("nep141:btc.omft.near")).toMatch(/^bc1/);
    expect(dryRefundFor("nep141:usdt.tether-token.near")).toBe("dry-run.near");
    expect(dryRefundFor("nep141:doge.omft.near")).toBeNull();
  });
});
