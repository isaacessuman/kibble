/* One function call as a NEAR transaction (borsh, V0), signed at a nonce the caller chooses.
   guestCall's fallback needs this: near-kit's builder always takes its own next nonce, and on an
   InvalidNonce it re-signs at a fresh one, so it can't promise "this nonce or nothing". Sent at the
   relayed delegate action's nonce, the direct call and the delegate can never both land. */

export type FunctionCallTx = {
  signerId: string;
  publicKey: Uint8Array; // ed25519, 32 bytes
  nonce: bigint;
  receiverId: string;
  blockHash: Uint8Array; // 32 bytes
  methodName: string;
  args: Uint8Array;
  gas: bigint;
  deposit: bigint;
};

const le = (n: bigint, bytes: number) => {
  const out = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) out[i] = Number((n >> BigInt(8 * i)) & 0xffn);
  return out;
};
const u32 = (n: number) => le(BigInt(n), 4);
const vec = (b: Uint8Array) => [u32(b.length), b];
const str = (s: string) => vec(new TextEncoder().encode(s));
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** borsh(Transaction) with a single FunctionCall action: what the key signs (as its sha256). */
export function functionCallTx(t: FunctionCallTx): Uint8Array {
  if (t.publicKey.length !== 32 || t.blockHash.length !== 32) throw new Error("Bad key or block hash");
  return concat([
    ...str(t.signerId),
    Uint8Array.of(0), t.publicKey, // PublicKey::ED25519
    le(t.nonce, 8),
    ...str(t.receiverId),
    t.blockHash,
    u32(1), Uint8Array.of(2), // one action: Action::FunctionCall
    ...str(t.methodName),
    ...vec(t.args),
    le(t.gas, 8),
    le(t.deposit, 16),
  ]);
}

/** borsh(SignedTransaction): the transaction bytes followed by its ed25519 signature. */
export function signedTxBytes(tx: Uint8Array, signature: Uint8Array): Uint8Array {
  if (signature.length !== 64) throw new Error("Bad signature");
  return concat([tx, Uint8Array.of(0), signature]);
}
