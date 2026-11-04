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
    expect(dryRefundFor("nep141:zec.omft.near")).toMatch(/^t1/);
    expect(dryRefundFor("nep141:usdt.tether-token.near")).toBe("odds.kibble.near");
    expect(dryRefundFor("nep141:wrap.near")).toBe("odds.kibble.near");
    expect(dryRefundFor("nep141:sol-0x4629c2e57ccb57f0a21e04f5b5449ef251932cec.omdep.near")).toBe("So11111111111111111111111111111111111111112");
    expect(dryRefundFor("nep141:abs.omdep.near")).toBeNull(); // 1Click refuses an EVM address for it
    expect(dryRefundFor("1cs_v1:btc:native:coin")).toMatch(/^bc1/);
    expect(dryRefundFor("1cs_v1:base:erc20:0x0382e3fee4a420bd446367d468a6f00225853420")).toMatch(/^0x/);
    expect(dryRefundFor("1cs_v1:near:nep141:prl.omft.near")).toBe("odds.kibble.near");
    expect(dryRefundFor("1cs_v1:aptos:aptos-fa:0x09b9")).toBeNull();
    expect(dryRefundFor("nep141:doge.omft.near")).toBeNull();
    expect(dryRefundFor("nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near")).toBeNull();
  });
});
