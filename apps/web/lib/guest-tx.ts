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
  return transactionBytes({ ...t, actions: [{ kind: "functionCall", methodName: t.methodName, args: t.args, gas: t.gas, deposit: t.deposit }] });
}

/** The actions a NEAR Auth (MPC) signed transaction can carry (lib/near-auth.ts): the ones lib/wallet.ts sends. */
export type TxAction =
  | { kind: "functionCall"; methodName: string; args: Uint8Array; gas: bigint; deposit: bigint }
  | { kind: "transfer"; deposit: bigint }
  | { kind: "addKey"; publicKey: Uint8Array; permission: "fullAccess" | { receiverId: string; methodNames: string[]; allowance: bigint | null } };

export type Tx = Omit<FunctionCallTx, "methodName" | "args" | "gas" | "deposit"> & { actions: TxAction[] };

const action = (a: TxAction): Uint8Array[] => {
  if (a.kind === "functionCall") return [Uint8Array.of(2), ...str(a.methodName), ...vec(a.args), le(a.gas, 8), le(a.deposit, 16)];
  if (a.kind === "transfer") return [Uint8Array.of(3), le(a.deposit, 16)];
  if (a.publicKey.length !== 32) throw new Error("Bad key");
  const p = a.permission;
  const permission = p === "fullAccess"
    ? [Uint8Array.of(1)]
    : [Uint8Array.of(0), ...(p.allowance === null ? [Uint8Array.of(0)] : [Uint8Array.of(1), le(p.allowance, 16)]), ...str(p.receiverId), u32(p.methodNames.length), ...p.methodNames.flatMap(str)];
  return [Uint8Array.of(5), Uint8Array.of(0), a.publicKey, le(0n, 8), ...permission];
};

/** borsh(Transaction), V0: what the key signs (as its sha256). */
export function transactionBytes(t: Tx): Uint8Array {
  if (t.publicKey.length !== 32 || t.blockHash.length !== 32) throw new Error("Bad key or block hash");
  if (!t.actions.length) throw new Error("No actions");
  return concat([
    ...str(t.signerId),
    Uint8Array.of(0), t.publicKey, // PublicKey::ED25519
    le(t.nonce, 8),
    ...str(t.receiverId),
    t.blockHash,
    u32(t.actions.length),
    ...t.actions.flatMap(action),
  ]);
}

/** borsh(SignedTransaction): the transaction bytes followed by its ed25519 signature. */
export function signedTxBytes(tx: Uint8Array, signature: Uint8Array): Uint8Array {
  if (signature.length !== 64) throw new Error("Bad signature");
  return concat([tx, Uint8Array.of(0), signature]);
}
