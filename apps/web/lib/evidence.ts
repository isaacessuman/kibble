import "server-only";
import { createHash } from "node:crypto";
import { getCollateral, PHALA_PCCS_URL, type Collateral } from "@phala/dcap-qvl";
import { near, PETS } from "./near";

/* The published evidence behind each enclave key (pets.kibble.near `enclave_keys`), served so a browser can
   re-run the hardware checks itself (lib/tee-browser.ts). Nothing here has to be trusted: the browser hashes
   the bytes against the sha256 it reads from the chain, and Intel's collateral is signed by Intel's root CA,
   which dcap-qvl checks. The server only saves the browser from fetching a 270 KB transaction and a PCCS it
   can't reach under the page's CSP. */

export type EnclaveKey = { address: string; evidence_sha256: string; evidence_cid: string; evidence_tx: string; announced_at: string; active_from: string; retired_at: string | null };
export type Evidence = { evidence_b64: string; collateral: Collateral };

const RPCS = () => [process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com", "https://archival-rpc.mainnet.fastnear.com"];
// evidence never changes (its sha256 is on chain); collateral is refreshed hourly
const bytesBySha = new Map<string, Buffer>();
const collateralBySha = new Map<string, { at: number; c: Collateral }>();

export const enclaveKeys = (model: string) => near().view(PETS, "enclave_keys", { model }) as Promise<EnclaveKey[]>;

/** The evidence bytes: from a NEARFS gateway, or else from the args of the transaction that stored them. */
async function evidenceBytes(k: EnclaveKey): Promise<Buffer> {
  const hit = bytesBySha.get(k.evidence_sha256);
  if (hit) return hit;
  // only bytes that hash to the sha256 on chain count (a gateway error page doesn't), at most 2 MB
  const good = (b: Buffer | null) => (b && b.length <= 2_000_000 && createHash("sha256").update(b).digest("hex") === k.evidence_sha256 ? b : null);
  let bytes: Buffer | null = null;
  const g = await fetch(`https://ipfs.web4.near.page/ipfs/${k.evidence_cid}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (g?.ok) bytes = good(Buffer.from(await g.arrayBuffer()));
  for (const url of RPCS()) {
    if (bytes) break;
    const t = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "EXPERIMENTAL_tx_status", params: { tx_hash: k.evidence_tx, sender_account_id: process.env.NEARFS_ACCOUNT ?? "brain.kibble.near", wait_until: "NONE" } }) }).then((x) => x.json()).catch(() => null);
    const args = t?.result?.transaction?.actions?.[0]?.FunctionCall?.args;
    if (args) bytes = good(Buffer.from(args, "base64"));
  }
  if (!bytes) throw new Error("The evidence could not be read from NEARFS or the chain");
  bytesBySha.set(k.evidence_sha256, bytes);
  return bytes;
}

/** One key's evidence and the Intel collateral for its quote. */
export async function evidenceFor(model: string, address: string): Promise<Evidence | null> {
  const k = (await enclaveKeys(model)).find((x) => x.address.toLowerCase() === address.toLowerCase());
  if (!k) return null;
  const bytes = await evidenceBytes(k);
  let c = collateralBySha.get(k.evidence_sha256);
  if (!c || Date.now() - c.at > 3_600_000) {
    const ev = JSON.parse(bytes.toString("utf8")) as { report: { model_attestations?: Array<{ signing_address: string; intel_quote: string }> } };
    const m = ev.report.model_attestations?.find((x) => x.signing_address.toLowerCase() === k.address.toLowerCase());
    if (!m) throw new Error("The evidence has no machine with this key");
    c = { at: Date.now(), c: await getCollateral(PHALA_PCCS_URL, Buffer.from(m.intel_quote.replace(/^0x/i, ""), "hex")) };
    collateralBySha.set(k.evidence_sha256, c);
  }
  return { evidence_b64: bytes.toString("base64"), collateral: c.c };
}
