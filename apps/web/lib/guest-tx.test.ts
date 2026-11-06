import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { generateKey } from "near-kit";
import { functionCallTx, signedTxBytes, transactionBytes } from "./guest-tx";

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

describe("a NEAR Auth transaction with any of the wallet's actions (lib/near-auth.ts)", () => {
  const key = generateKey();
  const other = generateKey();
  const blockHash = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
  const args = new TextEncoder().encode(JSON.stringify({ pet_id: "7" }));
  it("encodes function calls with a deposit, transfers and both kinds of AddKey as near-kit does", () => {
    const mine = transactionBytes({
      signerId: "fern.guests.kibble.near",
      publicKey: key.publicKey.data,
      nonce: 42n,
      receiverId: "fern.guests.kibble.near",
      blockHash,
      actions: [
        { kind: "functionCall", methodName: "feed", args, gas: 30_000_000_000_000n, deposit: 10n ** 23n },
        { kind: "transfer", deposit: 5n },
        { kind: "addKey", publicKey: other.publicKey.data, permission: { receiverId: "pets.kibble.near", methodNames: ["save", "unsave"], allowance: 250_000_000_000_000_000_000_000n } },
        { kind: "addKey", publicKey: key.publicKey.data, permission: "fullAccess" },
      ],
    });
    const theirs = serializeTransaction({
      signerId: "fern.guests.kibble.near",
      publicKey: key.publicKey,
      nonce: 42n,
      receiverId: "fern.guests.kibble.near",
      blockHash,
      actions: [
        { functionCall: { methodName: "feed", args, gas: 30_000_000_000_000n, deposit: 10n ** 23n } },
        { transfer: { deposit: 5n } },
        { addKey: { publicKey: { ed25519Key: { data: other.publicKey.data } }, accessKey: { nonce: 0n, permission: { functionCall: { allowance: 250_000_000_000_000_000_000_000n, receiverId: "pets.kibble.near", methodNames: ["save", "unsave"] } } } } },
        { addKey: { publicKey: { ed25519Key: { data: key.publicKey.data } }, accessKey: { nonce: 0n, permission: { fullAccess: {} } } } },
      ],
    });
    expect(Buffer.from(mine).toString("hex")).toBe(Buffer.from(theirs).toString("hex"));
  });
  it("and an AddKey with no allowance", () => {
    const t = { signerId: "a", nonce: 1n, receiverId: "a", blockHash };
    const mine = transactionBytes({ ...t, publicKey: key.publicKey.data, actions: [{ kind: "addKey", publicKey: other.publicKey.data, permission: { receiverId: "arena.kibble.near", methodNames: [], allowance: null } }] });
    const theirs = serializeTransaction({ ...t, publicKey: key.publicKey, actions: [{ addKey: { publicKey: { ed25519Key: { data: other.publicKey.data } }, accessKey: { nonce: 0n, permission: { functionCall: { allowance: null, receiverId: "arena.kibble.near", methodNames: [] } } } } }] });
    expect(Buffer.from(mine).toString("hex")).toBe(Buffer.from(theirs).toString("hex"));
  });
});
