import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { generateKey } from "near-kit";
import { functionCallTx, signedTxBytes } from "./guest-tx";

// near-kit's own borsh schema (not in its public exports): the bytes must match what near-kit would send
const schemaPath = createRequire(import.meta.url).resolve("near-kit").replace(/index\.js$/, "core/schema.js");
const { serializeTransaction, serializeSignedTransaction } = (await import(pathToFileURL(schemaPath).href)) as {
  serializeTransaction: (tx: unknown) => Uint8Array;
  serializeSignedTransaction: (tx: unknown) => Uint8Array;
};

describe("a guest call signed at a chosen nonce (guestCall fallback)", () => {
  const key = generateKey();
  const blockHash = Uint8Array.from({ length: 32 }, (_, i) => i * 7);
  const args = new TextEncoder().encode(JSON.stringify({ pet_id: "12", outfit: "hat" }));
  const base = {
    signerId: "bun-1.guests.kibble.near",
    publicKey: key.publicKey,
    nonce: 123_456_789_012_345n,
    receiverId: "pets.kibble.near",
    blockHash,
    actions: [{ functionCall: { methodName: "set_outfit", args, gas: 60_000_000_000_000n, deposit: 0n } }],
  };
  const mine = functionCallTx({
    signerId: base.signerId,
    publicKey: key.publicKey.data,
    nonce: base.nonce,
    receiverId: base.receiverId,
    blockHash,
    methodName: "set_outfit",
    args,
    gas: 60_000_000_000_000n,
    deposit: 0n,
  });

  it("encodes the transaction byte for byte as near-kit does", () => {
    expect(Buffer.from(mine).toString("hex")).toBe(Buffer.from(serializeTransaction(base)).toString("hex"));
  });
  it("and the signed transaction", () => {
    const signature = key.sign(new Uint8Array(32).fill(9));
    expect(Buffer.from(signedTxBytes(mine, signature.data)).toString("hex")).toBe(Buffer.from(serializeSignedTransaction({ transaction: base, signature })).toString("hex"));
  });
  it("carries exactly the nonce it is given", () => {
    const other = functionCallTx({ signerId: "a", publicKey: key.publicKey.data, nonce: 5n, receiverId: "b", blockHash, methodName: "m", args: new Uint8Array(), gas: 1n, deposit: 0n });
    // signer "a" (4+1 bytes), key tag + 32 bytes, then the u64 nonce
    expect(Buffer.from(other.subarray(5 + 33, 5 + 33 + 8)).readBigUInt64LE()).toBe(5n);
  });
});
