import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { cidOfRoot, sha256hex } from "kibble-kit";
import { BRAIN, NETWORK } from "./near";
import { getDoc, listPrefix, putDoc } from "./db";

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
  if (!fs) fs = new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [NEARFS_ACCOUNT]: key }), defaultSignerId: NEARFS_ACCOUNT });
  return fs;
}

/** A failed call on an account with no contract is how NEARFS stores a block: that failure is success. */
export const storedAnyway = (message: string) => /CodeDoesNotExist|Cannot find contract code|MethodNotFound|Contract method is not found|CompilationError/i.test(message);

const pendingKey = (cid: string) => `misc-nearfs-pending-${cid}`;

/** Store `bytes` on NEARFS. Returns its CID; throws if the transaction did not go through. */
export async function storeBlock(bytes: Uint8Array): Promise<string> {
  const cid = cidOfRoot(sha256hex(bytes));
  try {
    // the gas is burnt for the args bytes only (no code runs); a little prepaid spends less of the key's allowance
    await signer().transaction(NEARFS_ACCOUNT).functionCall(NEARFS_ACCOUNT, "fs_store", bytes, { gas: "5 Tgas" }).send();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!storedAnyway(message)) throw e;
  }
  return cid;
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
      await putDoc(key, "misc", { ...data, done: true });
      sent++;
    } catch {
      /* next hour */
    }
  }
  return sent ? `nearfs: ${sent} snapshot${sent === 1 ? "" : "s"} published` : null;
}

/** The snapshot bytes behind a CID: the gateway, or the pending copy if it hasn't reached NEARFS yet. */
export async function fetchSnapshot(cid: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(snapshotUrl(cid), { signal: AbortSignal.timeout(10_000) });
    if (r.ok) return new Uint8Array(await r.arrayBuffer());
  } catch {
    /* fall through */
  }
  const pending = await getDoc<{ bytes: string }>(pendingKey(cid)).catch(() => null);
  return pending ? Buffer.from(pending.bytes, "base64") : null;
}
