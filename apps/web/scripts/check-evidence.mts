// Re-check the evidence behind an enclave key yourself: no Kibble server, no NEAR AI key.
//   node --experimental-strip-types scripts/check-evidence.mts <model>
// Reads the model's key history from pets.kibble.near (enclave_keys), fetches each key's evidence from
// NEARFS by its CID, checks its sha256 is the one on chain, and re-runs the hardware checks on the report it
// holds (lib/tee-attest.ts checkReport, with the nonce the report was asked with): Intel's quote and
// collateral, debug off, the quote binding that key and that nonce, the measured configuration, the event
// log, and NVIDIA's verdict (fetched from NVIDIA).
import { createHash } from "node:crypto";
import { checkReport } from "../lib/tee-attest.ts";

const model = process.argv[2];
if (!model) throw new Error("usage: check-evidence.mts <model>");
const RPC = process.env.NEAR_RPC ?? "https://rpc.mainnet.fastnear.com";
// a busy public RPC answers 429: try the next one
let view: { result?: { result: number[] } } | null = null;
// two rounds: when every endpoint is busy, wait a few seconds and try them all again
for (const url of [RPC, "https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org", "WAIT", RPC, "https://free.rpc.fastnear.com"]) {
  if (url === "WAIT") { await new Promise((ok) => setTimeout(ok, 5000)); continue; }
  view = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: "pets.kibble.near", method_name: "enclave_keys", args_base64: Buffer.from(JSON.stringify({ model })).toString("base64") } }) }).then((x) => x.json()).catch(() => null);
  if (view?.result) break;
}
if (!view?.result) throw new Error("no RPC answered; set NEAR_RPC to another mainnet endpoint");
const keys = JSON.parse(Buffer.from(view.result.result).toString()) as Array<{ address: string; evidence_sha256: string; evidence_cid: string; evidence_tx: string; active_from: string; retired_at: string | null }>;
/** The evidence bytes: from a NEARFS gateway, or else from the args of the transaction that stored them. */
async function evidence(k: { evidence_cid: string; evidence_tx: string }): Promise<Buffer> {
  const g = await fetch(`https://ipfs.web4.near.page/ipfs/${k.evidence_cid}`).catch(() => null);
  if (g?.ok) return Buffer.from(await g.arrayBuffer());
  for (const url of [RPC, "https://archival-rpc.mainnet.fastnear.com"]) {
    const t = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "EXPERIMENTAL_tx_status", params: { tx_hash: k.evidence_tx, sender_account_id: "brain.kibble.near", wait_until: "NONE" } }) }).then((x) => x.json()).catch(() => null);
    const args = t?.result?.transaction?.actions?.[0]?.FunctionCall?.args;
    if (args) return Buffer.from(args, "base64");
  }
  throw new Error(`the evidence for ${k.evidence_cid} could not be read`);
}
if (!keys.length) { console.log(`no keys in ${model}'s history`); process.exit(1); }
let ok = true;
for (const k of keys) {
  const bytes = await evidence(k);
  const sha = createHash("sha256").update(bytes).digest("hex");
  console.log(`\n${k.address} · active from ${new Date(Number(BigInt(k.active_from) / 1_000_000n)).toISOString()}${k.retired_at ? ` · retired ${new Date(Number(BigInt(k.retired_at) / 1_000_000n)).toISOString()}` : ""}`);
  console.log(`  ${sha === k.evidence_sha256 ? "✓" : "✗"} the evidence's sha256 is the one on chain`);
  if (sha !== k.evidence_sha256) { ok = false; continue; }
  const ev = JSON.parse(bytes.toString("utf8")) as { nonce: string; report: { model_attestations?: Array<{ signing_address: string }> } };
  const m = ev.report.model_attestations?.find((x) => x.signing_address.toLowerCase() === k.address);
  if (!m) { console.log("  ✗ the report has no machine with this key"); ok = false; continue; }
  const c = await checkReport(m as never, ev.nonce, "model");
  for (const x of c.checks) console.log(`  ${x.ok ? "✓" : "✗"} ${x.name}${x.detail ? ` (${x.detail})` : ""}`);
  ok &&= c.ok;
}
console.log(ok ? "\nEVERY KEY'S EVIDENCE CHECKS OUT" : "\nNOT ALL EVIDENCE CHECKS OUT");
process.exit(ok ? 0 : 1);
