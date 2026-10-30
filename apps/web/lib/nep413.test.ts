import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateKey, generateNonce } from "near-kit";
import { nep413Ok } from "./nep413";

// a NEP-413 signature made the way a wallet makes it
const key = generateKey();
const str = (s: string) => { const b = Buffer.from(s); const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return Buffer.concat([l, b]); };
const tag = Buffer.alloc(4); tag.writeUInt32LE(2 ** 31 + 413);
const sign = (message: string, nonce: Uint8Array, recipient: string) => {
  const hash = createHash("sha256").update(Buffer.concat([tag, str(message), Buffer.from(nonce), str(recipient), Buffer.from([0])])).digest();
  return Buffer.from(key.sign(new Uint8Array(hash)).data).toString("base64");
};
const pub = String(key.publicKey);

describe("signed messages (NEP-413)", () => {
  it("accepts a signature over a timestamped nonce", async () => {
    const nonce = generateNonce();
    expect(await nep413Ok({ accountId: "a.near", publicKey: pub, signature: sign("hi", nonce, "playkibble.com") }, { message: "hi", recipient: "playkibble.com", nonce })).toBe(true);
  });
  it("accepts a key reported without its ed25519: prefix", async () => {
    const nonce = generateNonce();
    expect(await nep413Ok({ accountId: "a.near", publicKey: pub.replace("ed25519:", ""), signature: sign("hi", nonce, "playkibble.com") }, { message: "hi", recipient: "playkibble.com", nonce })).toBe(true);
  });
  it("accepts a signature sent as plain base58, however it reads", async () => {
    const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    // base58 writes each leading zero byte as "1" (about one signature in 256 starts with one)
    const b58 = (buf: Buffer) => { let n = BigInt("0x" + buf.toString("hex")), out = ""; while (n > 0n) { out = A[Number(n % 58n)] + out; n /= 58n; } let z = 0; while (z < buf.length && buf[z] === 0) z++; return "1".repeat(z) + out; };
    for (let i = 0; i < 25; i++) {
      const nonce = generateNonce();
      const sig = b58(Buffer.from(sign("hi", nonce, "playkibble.com"), "base64"));
      expect(await nep413Ok({ accountId: "a.near", publicKey: pub, signature: sig }, { message: "hi", recipient: "playkibble.com", nonce })).toBe(true);
    }
  });
  it("refuses a plain random nonce (signers must use generateNonce)", async () => {
    const nonce = new Uint8Array(randomBytes(32));
    expect(await nep413Ok({ accountId: "a.near", publicKey: pub, signature: sign("hi", nonce, "playkibble.com") }, { message: "hi", recipient: "playkibble.com", nonce })).toBe(false);
  });
  it("refuses a signature made for another site", async () => {
    const nonce = generateNonce();
    expect(await nep413Ok({ accountId: "a.near", publicKey: pub, signature: sign("hi", nonce, "playkibble.netlify.app") }, { message: "hi", recipient: "playkibble.com", nonce })).toBe(false);
  });
});
