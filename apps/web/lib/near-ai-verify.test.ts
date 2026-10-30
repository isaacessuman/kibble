import { describe, expect, it } from "vitest";
import { nearAiVerifyUrl } from "./near-ai-verify";

// Biscuit's reply of 30 Oct 2026: NEAR AI's Verification Center showed "Verified ECDSA signature, Model TEE" for this link
const biscuit = {
  chatId: "b81aa84924164799af2406f98f451596",
  model: "Qwen/Qwen3.8-27B",
  kind: "provider_tee",
  signing_address: "0x835ab53d20294ef795906dff21ae4c045336aa26",
  text: "Qwen/Qwen3.8-27B:7c4be03bbd8eda137ed142ff37e55e30d5a16ea15663439878643ef2de99622b:1840b64fa15bba13f92b077ebbafc10b05f9f7f58028e63d2cc04060a29c9fd9",
  signature: "0xd18e4a38aad69eb28e49d15da9e5238df525405ff331baa2aa163e37e1c2ae2714a4c3ab54878d4d237a465f6319616c1217103f0647f02429dd594ccd52bb371b",
};

describe("verify on NEAR AI", () => {
  it("builds the Verification Center link NEAR AI verified", () => {
    expect(nearAiVerifyUrl(biscuit)).toBe("https://cloud.near.ai/verify?model=Qwen%2FQwen3.8-27B#receipt=eyJjb21wbGV0aW9uSWQiOiJiODFhYTg0OTI0MTY0Nzk5YWYyNDA2Zjk4ZjQ1MTU5NiIsIm1vZGVsIjoiUXdlbi9Rd2VuMy44LTI3QiIsInNpZ25hdHVyZUtpbmQiOiJwcm92aWRlcl90ZWUiLCJzaWduaW5nQWxnbyI6ImVjZHNhIiwic2lnbmluZ0FkZHJlc3MiOiIweDgzNWFiNTNkMjAyOTRlZjc5NTkwNmRmZjIxYWU0YzA0NTMzNmFhMjYiLCJzaWduZWRUZXh0IjoiUXdlbi9Rd2VuMy44LTI3Qjo3YzRiZTAzYmJkOGVkYTEzN2VkMTQyZmYzN2U1NWUzMGQ1YTE2ZWExNTY2MzQzOTg3ODY0M2VmMmRlOTk2MjJiOjE4NDBiNjRmYTE1YmJhMTNmOTJiMDc3ZWJiYWZjMTBiMDVmOWY3ZjU4MDI4ZTYzZDJjYzA0MDYwYTI5YzlmZDkiLCJzaWduYXR1cmUiOiIweGQxOGU0YTM4YWFkNjllYjI4ZTQ5ZDE1ZGE5ZTUyMzhkZjUyNTQwNWZmMzMxYmFhMmFhMTYzZTM3ZTFjMmFlMjcxNGE0YzNhYjU0ODc4ZDRkMjM3YTQ2NWY2MzE5NjE2YzEyMTcxMDNmMDY0N2YwMjQyOWRkNTk0Y2NkNTJiYjM3MWIifQ");
  });
  it("gives no link for a reply without a signature", () => {
    expect(nearAiVerifyUrl({ ...biscuit, signature: null })).toBeNull();
  });
});
