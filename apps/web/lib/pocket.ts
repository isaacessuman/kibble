import "server-only";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, keccak256, serializeTransaction, type Hex } from "viem";
import { base } from "viem/chains";
import { PETS, cached, near } from "./near";
import { getDoc, putDoc } from "./db";

/* The pocket: a Base address every pet owns through NEAR Chain Signatures. The MPC network
   (v1.signer) holds one root key; the pet's key is derived from pets.kibble.near and the path
   `pet-<id>`, so the address belongs to the token and moves with it. Only the owner can ask the
   contract to sign, and only a transaction hash they built here; the signature comes back from
   the MPC through the contract and the app broadcasts it on Base. Every spend gets a stamp. */

export const SIGNER = "v1.signer";
export const USDC_BASE = getAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
const RPC = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";
export const EXPLORER = "https://basescan.org";

export const client = () => createPublicClient({ chain: base, transport: http(RPC) });
export const pocketPath = (petId: string) => `pet-${petId}`;

/** The uncompressed secp256k1 key the MPC derives for this pet, as a hex string without 04. */
async function derivedKey(petId: string): Promise<string> {
  return cached(`pocket-key:${petId}`, 24 * 60 * 60 * 1000, async () => {
    const k = (await near().view(SIGNER, "derived_public_key", { path: pocketPath(petId), predecessor: PETS, domain_id: 0 })) as string;
    // "secp256k1:<base58 of 64 bytes>"
    const raw = k.replace(/^secp256k1:/, "");
    const bytes = base58decode(raw);
    if (bytes.length !== 64) throw new Error("Unexpected key length from the signer");
    return Buffer.from(bytes).toString("hex");
  });
}

/** The pet's Base address: keccak of the uncompressed key, last twenty bytes. */
export async function pocketAddress(petId: string): Promise<Hex> {
  const key = await derivedKey(petId);
  const h = keccak256(`0x${key}`);
  return getAddress(`0x${h.slice(-40)}`);
}

/** How many transactions the pocket has landed on Base: every signature below it is spent. */
export const baseNonce = (address: Hex) => client().getTransactionCount({ address, blockTag: "latest" });

export type PocketState = { address: Hex; usdc: string; eth: string; path: string; explorer: string };

export async function pocketState(petId: string): Promise<PocketState> {
  const address = await pocketAddress(petId);
  const c = client();
  const [usdc, eth] = await Promise.all([
    c.readContract({ address: USDC_BASE, abi: ERC20, functionName: "balanceOf", args: [address] }).catch(() => 0n),
    c.getBalance({ address }).catch(() => 0n),
  ]);
  return { address, usdc: formatUnits(usdc, 6), eth: formatUnits(eth, 18), path: pocketPath(petId), explorer: `${EXPLORER}/address/${address}` };
}

const ERC20 = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;

export type Unsigned = { to: Hex; data: Hex; value: string; nonce: number; gas: string; maxFeePerGas: string; maxPriorityFeePerGas: string; chainId: number };

/* Two contract versions. v10's pocket_sign takes the 32-byte hash (`payload`). v11 takes the whole
   transaction, hashes it itself, counts nonces, and names the pocket epoch the request was built
   in (it moves on every change of hands, so a request built for one owner never signs for the
   next). Which one is deployed is read from the chain: v10 has no pocket_of. */

/** What pocket_of shows on v11; v10 answers nothing. */
export type PocketView = { path: string; epoch: number; next_nonce: number; inherited_below: number; issued_below?: number };

/** The transaction as v11's pocket_sign takes it: numbers as decimal strings, hex as 0x. */
export type ContractTx = { chain_id: number; nonce: number; max_priority_fee_per_gas: string; max_fee_per_gas: string; gas_limit: string; to: string; value: string; data: string };

/** v11's pocket_of. v11 is what's deployed, so any failure (MethodNotFound included) is an error:
    guessing v10 from a failed read would send the contract a call it would refuse. */
export async function pocketOf(petId: string): Promise<PocketView> {
  try {
    return (await near().view(PETS, "pocket_of", { pet_id: petId })) as PocketView;
  } catch (e) {
    throw new Error(`Couldn't read this pet's pocket from the chain: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export const toContractTx = (tx: Unsigned): ContractTx => ({
  chain_id: tx.chainId,
  nonce: tx.nonce,
  max_priority_fee_per_gas: tx.maxPriorityFeePerGas,
  max_fee_per_gas: tx.maxFeePerGas,
  gas_limit: tx.gas,
  to: tx.to.toLowerCase(),
  value: tx.value,
  data: tx.data,
});

export type Prepared = { tx: Unsigned; hash: Hex; serialized: Hex; version: 10 | 11; epoch?: number; contractTx?: ContractTx };

/** A USDC transfer from the pocket, with gas and nonce filled in, and the hash the MPC must sign.
    On v11 it also carries the epoch and the transaction in the contract's shape, and the
    contract's own hash of it is checked against viem's before anyone is asked to sign. */
export async function prepareUsdcTransfer(petId: string, to: Hex, amountUsdc: string): Promise<Prepared> {
  const from = await pocketAddress(petId);
  const c = client();
  const units = BigInt(Math.round(Number(amountUsdc) * 1e6));
  if (units <= 0n) throw new Error("Amount must be more than zero");
  const data = encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [getAddress(to), units] });
  const balance = await c.readContract({ address: USDC_BASE, abi: ERC20, functionName: "balanceOf", args: [from] });
  if (units > balance) throw new Error(`The pocket holds ${formatUnits(balance, 6)} USDC, less than ${amountUsdc}`);
  const [nonce, fees, gas, view] = await Promise.all([
    c.getTransactionCount({ address: from, blockTag: "pending" }),
    c.estimateFeesPerGas(),
    // a transfer that would revert fails to estimate: that is the answer, not a reason to guess at gas
    c.estimateGas({ account: from, to: USDC_BASE, data }).catch((e: unknown) => { throw new Error(`Base would refuse this transfer: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "unknown"}`); }),
    pocketOf(petId),
  ]);
  const tx = {
    chainId: base.id,
    to: USDC_BASE,
    data,
    value: 0n,
    nonce,
    gas: (gas * 12n) / 10n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    type: "eip1559" as const,
  };
  const serialized = serializeTransaction(tx);
  const hash = keccak256(serialized);
  const unsigned: Unsigned = { to: tx.to, data: tx.data, value: "0", nonce: tx.nonce, gas: tx.gas.toString(), maxFeePerGas: tx.maxFeePerGas.toString(), maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString(), chainId: tx.chainId };
  const contractTx = toContractTx(unsigned);
  const theirs = String(await near().view(PETS, "pocket_hash", { tx: contractTx })).replace(/^0x/, "").toLowerCase();
  if (theirs !== hash.slice(2)) throw new Error("The contract and the app hash this transaction differently; not signing it");
  return { tx: unsigned, hash, serialized, version: 11, epoch: view.epoch, contractTx };
}

/** The MPC's signature, as the contract returns it, turned into r, s and yParity. */
export function toRsv(sig: { big_r?: { affine_point?: string }; s?: { scalar?: string }; recovery_id?: number }): { r: Hex; s: Hex; yParity: 0 | 1 } {
  const point = sig.big_r?.affine_point;
  const s = sig.s?.scalar;
  if (!point || !s || sig.recovery_id === undefined) throw new Error("That is not a signature from the signer");
  return { r: `0x${point.slice(2).padStart(64, "0")}`, s: `0x${s.padStart(64, "0")}`, yParity: (sig.recovery_id % 2) as 0 | 1 };
}

/** Put the signature on the transaction, send it to Base and wait for it to be mined. Returns the transaction
    hash once Base holds it as a success; a reverted transfer (the ETH for gas is still burned) throws. */
export async function broadcast(tx: Unsigned, rsv: { r: Hex; s: Hex; yParity: 0 | 1 }): Promise<Hex> {
  const signed = serializeTransaction(
    { chainId: tx.chainId, to: tx.to, data: tx.data, value: BigInt(tx.value), nonce: tx.nonce, gas: BigInt(tx.gas), maxFeePerGas: BigInt(tx.maxFeePerGas), maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas), type: "eip1559" },
    { r: rsv.r, s: rsv.s, yParity: rsv.yParity },
  );
  const c = client();
  const hash = await c.sendRawTransaction({ serializedTransaction: signed });
  // Base blocks come every two seconds; a minute is plenty, and a slow one is reported rather than stamped
  const receipt = await c.waitForTransactionReceipt({ hash, timeout: 60_000, confirmations: 1 }).catch(() => null);
  if (!receipt) throw new Error(`Sent to Base as ${hash}, not yet mined; look it up before trying again`);
  if (receipt.status !== "success") throw new Error(`Base reverted the transfer (${hash}); nothing moved but the gas`);
  return hash;
}

export type Stamp = { at: number; chain: "base"; txHash: Hex; to: Hex; amount: string; what: string; by: string };

export const stampsOf = async (petId: string): Promise<Stamp[]> => ((await getDoc<{ items: Stamp[] }>(`pocket-stamps-${petId}`).catch(() => null))?.items ?? []).slice().reverse();

export async function addStamp(petId: string, stamp: Stamp) {
  const items = (await getDoc<{ items: Stamp[] }>(`pocket-stamps-${petId}`).catch(() => null))?.items ?? [];
  if (items.some((s) => s.txHash === stamp.txHash)) return;
  await putDoc(`pocket-stamps-${petId}`, "misc", { items: [...items, stamp].slice(-100) });
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("Bad base58");
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const body = Buffer.from(hex, "hex");
  let zeros = 0;
  for (const c of s) { if (c === "1") zeros++; else break; }
  return Buffer.concat([Buffer.alloc(zeros), body]);
}
