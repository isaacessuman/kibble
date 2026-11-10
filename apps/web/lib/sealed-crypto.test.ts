import { describe, expect, it } from "vitest";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { addressOf, clientKey, isSealed, openWith, sealFor, toHex } from "./sealed-crypto";

describe("sealed chat crypto", () => {
  it("round-trips a message to a key and back, and nobody else can open it", async () => {
    const enclave = clientKey();
    const sealed = await sealFor(enclave.publicHex.slice(2), "where did you hide the fly?");
    expect(isSealed(sealed)).toBe(true);
    expect(await openWith(enclave.secret, sealed)).toBe("where did you hide the fly?");
    await expect(openWith(clientKey().secret, sealed)).rejects.toThrow();
    const flipped = sealed.slice(0, -2) + (sealed.endsWith("00") ? "01" : "00");
    await expect(openWith(enclave.secret, flipped)).rejects.toThrow();
  });
  it("derives the signing address from the public key", () => {
    // a well-known test vector: secret key 1 → 0x7e5f4552091a69125d5dfcb7b8c2659029395bdf
    const pub = toHex(secp256k1.getPublicKey(Uint8Array.from([...new Array(31).fill(0), 1]), false));
    expect(addressOf(pub)).toBe("0x7e5f4552091a69125d5dfcb7b8c2659029395bdf");
    expect(addressOf(pub.slice(2))).toBe("0x7e5f4552091a69125d5dfcb7b8c2659029395bdf");
  });
});
