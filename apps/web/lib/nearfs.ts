import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { InMemoryKeyStore, Near } from "near-kit";
import { cidOfRoot, sha256hex } from "kibble-kit";
import { BRAIN, NETWORK } from "./near";
import { deleteDoc, getDoc, listPrefix, putDoc } from "./db";

/* Diary snapshots on NEARFS (github.com/vgrichina/nearfs): a block is stored by putting its bytes in
   the args of an `fs_store` function call, here brain.kibble.near calling itself. The account has no
   contract, so the call fails on chain, but the bytes stay in the transaction for good and the NEARFS
   indexer serves them as an IPFS block under its CIDv1 (raw codec, sha256). The CID is built from the
   bytes' sha256, which is the pet's memory root, so the contract can check the two belong together. */

export const NEARFS_GATEWAY = NETWORK === "mainnet" ? "https://ipfs.web4.near.page" : "https://ipfs.web4.testnet.page";
/** The account that stores snapshots (by calling `fs_store` on itself). */
export const NEARFS_ACCOUNT = process.env.NEARFS_ACCOUNT ?? BRAIN;
export const snapshotUrl = (cid: string) => `${NEARFS_GATEWAY}/ipfs/${cid}`;

let fs: Near | undefined;
/** A function-call key on NEARFS_ACCOUNT for receiver NEARFS_ACCOUNT, method fs_store, and nothing else. */
function signer(): Near {
  const key = process.env.BRAIN_NEARFS_KEY;
  if (!key) throw new Error("BRAIN_NEARFS_KEY is not set in .env");
  if (!fs) fs = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [NEARFS_ACCOUNT]: key }), defaultSignerId: NEARFS_ACCOUNT });
  return fs;
}

/** A failed call on an account with no contract is how NEARFS stores a block: that failure is success. */
export const storedAnyway = (message: string) => /CodeDoesNotExist|Cannot find contract code|MethodNotFound|Contract method is not found|CompilationError/i.test(message);

const pendingKey = (cid: string) => `misc-nearfs-pending-${cid}`;

/** Store `bytes` on NEARFS. Returns its CID; throws if the transaction did not go through. The
    transaction's hash is kept by CID ("misc-nearfs-tx-<cid>"): the bytes live in that transaction for good,
    so anyone can read them from any NEAR RPC node even when no gateway serves them (fetchSnapshot). */
export async function storeBlock(bytes: Uint8Array): Promise<string> {
  const cid = cidOfRoot(sha256hex(bytes));
  // the gas is burnt for the args bytes only (no code runs); a little prepaid spends less of the key's allowance
  const tx = signer().transaction(NEARFS_ACCOUNT).functionCall(NEARFS_ACCOUNT, "fs_store", bytes, { gas: "5 Tgas" });
  await tx.sign();
  const hash = tx.getHash();
  try {
    await tx.send();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!storedAnyway(message)) throw e;
  }
  if (hash) await putDoc(txKey(cid), "misc", { hash, signer: NEARFS_ACCOUNT, at: Date.now() }).catch(() => undefined);
  return cid;
}

const txKey = (cid: string) => `misc-nearfs-tx-${cid}`;
/** The transaction that stored a CID, if this server sent it (or recorded it later). */
export const nearfsTx = (cid: string) => getDoc<{ hash: string; signer: string }>(txKey(cid)).catch(() => null);
export const rememberNearfsTx = (cid: string, hash: string) => putDoc(txKey(cid), "misc", { hash, signer: NEARFS_ACCOUNT, at: Date.now() });

/** The bytes a stored transaction carries, read from an RPC node: the args of its fs_store call. */
export async function bytesFromChain(hash: string, signerId = NEARFS_ACCOUNT): Promise<Uint8Array | null> {
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  for (const url of [rpc, "https://archival-rpc.mainnet.fastnear.com"]) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "EXPERIMENTAL_tx_status", params: { tx_hash: hash, sender_account_id: signerId, wait_until: "NONE" } }), signal: AbortSignal.timeout(10_000) });
      const j = (await r.json()) as { result?: { transaction?: { actions?: Array<{ FunctionCall?: { method_name: string; args: string } }> } } };
      const call = j.result?.transaction?.actions?.find((a) => a.FunctionCall?.method_name === "fs_store")?.FunctionCall;
      if (call) return new Uint8Array(Buffer.from(call.args, "base64"));
    } catch {
      /* the next node */
    }
  }
  return null;
}

/** Publish a snapshot; if it can't go now, keep its bytes so `republishPending` sends it later (the
    charge has already committed its CID, so the block must reach NEARFS). */
export async function publishSnapshot(bytes: Uint8Array): Promise<{ cid: string; published: boolean }> {
  const cid = cidOfRoot(sha256hex(bytes));
  try {
    await storeBlock(bytes);
    return { cid, published: true };
  } catch (e) {
    console.error("nearfs: snapshot not stored yet", cid, e instanceof Error ? e.message.slice(0, 200) : e);
    await putDoc(pendingKey(cid), "misc", { at: Date.now(), bytes: Buffer.from(bytes).toString("base64") }).catch(() => undefined);
    return { cid, published: false };
  }
}

/** Hourly: send snapshots that failed to publish. */
export async function republishPending(): Promise<string | null> {
  const rows = await listPrefix<{ at: number; bytes: string; done?: boolean }>("misc-nearfs-pending-", 20).catch(() => []);
  let sent = 0;
  for (const { key, data } of rows) {
    if (data.done) continue;
    try {
      await storeBlock(Buffer.from(data.bytes, "base64"));
      // gone from the list once sent: a kept row would push older failures out of the twenty read here
      await deleteDoc(key).catch(() => putDoc(key, "misc", { ...data, done: true }));
      sent++;
    } catch {
      /* next hour */
    }
  }
  return sent ? `nearfs: ${sent} snapshot${sent === 1 ? "" : "s"} published` : null;
}

/** The snapshot bytes behind a CID: the gateway; else the chain itself (the transaction that stored it,
    checked against the CID); else the pending copy if it hasn't been sent yet. */
export async function fetchSnapshot(cid: string): Promise<Uint8Array | null> {
  return (await fetchSnapshotFrom(cid))?.bytes ?? null;
}
/** The same, saying where the bytes came from: the NEARFS gateway, the NEAR transaction that stored them
    (with its hash, so anyone can read it with EXPERIMENTAL_tx_status), or only Kibble's pending copy (not
    published yet: nobody else can fetch those bytes, so the prover must not call them proven). */
export async function fetchSnapshotFrom(cid: string): Promise<{ bytes: Uint8Array; source: "gateway" | "chain" | "pending"; tx: string | null; signer: string | null } | null> {
  const tx = await nearfsTx(cid);
  try {
    const r = await fetch(snapshotUrl(cid), { signal: AbortSignal.timeout(6_000) });
    if (r.ok) return { bytes: new Uint8Array(await r.arrayBuffer()), source: "gateway", tx: tx?.hash ?? null, signer: tx?.signer ?? null };
  } catch {
    /* fall through */
  }
  if (tx) {
    const bytes = await bytesFromChain(tx.hash, tx.signer);
    if (bytes && cidOfRoot(sha256hex(bytes)) === cid) return { bytes, source: "chain", tx: tx.hash, signer: tx.signer };
  }
  const pending = await getDoc<{ bytes: string }>(pendingKey(cid)).catch(() => null);
  return pending ? { bytes: Buffer.from(pending.bytes, "base64"), source: "pending", tx: null, signer: null } : null;
}
