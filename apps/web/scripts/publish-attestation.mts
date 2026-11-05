// Publish the evidence behind an enclave key, for pets.kibble.near's key history (add_enclave_key, 4 Nov).
//   node --experimental-strip-types scripts/publish-attestation.mts <model> [<signing address>]
// Fetches NEAR AI Cloud's attestation report for <model> with a fresh random nonce, checks it with our own
// verifier (lib/tee-attest.ts: Intel's quote, debug off, the quote binding the key and the nonce, the measured
// configuration, the event log, NVIDIA's verdict), and stores the exact report on NEARFS from
// brain.kibble.near's fs_store key. Prints the evidence's sha256 and CID and the add_enclave_key call for the
// admin. Reads NEAR_AI_API_KEY and BRAIN_NEARFS_KEY from apps/web/.env, never printing them.
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { InMemoryKeyStore, Near } from "near-kit";
import { checkReport } from "../lib/tee-attest.ts";

const env = Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }));
const model = process.argv[2];
const want = process.argv[3]?.toLowerCase();
if (!model) throw new Error("usage: publish-attestation.mts <model> [<signing address>]");
const key = env.NEAR_AI_API_KEY ?? process.env.NEAR_AI_API_KEY;
if (!key) throw new Error("NEAR_AI_API_KEY is not set");

const nonce = randomBytes(32).toString("hex");
const res = await fetch(`https://cloud-api.near.ai/v1/attestation/report?${new URLSearchParams({ model, provider: "near", signing_algo: "ecdsa", nonce })}`, { headers: { authorization: `Bearer ${key}`, "x-no-aliasing": "true" } });
if (!res.ok) throw new Error(`attestation report: HTTP ${res.status}`);
const report = (await res.json()) as { model_attestations?: Array<{ signing_address: string } & Record<string, unknown>> };
const machines = report.model_attestations ?? [];
const passed: string[] = [];
for (const m of machines) {
  const c = await checkReport(m as never, nonce, "model");
  console.log(`${c.ok ? "✓" : "✗"} ${m.signing_address}`);
  for (const k of c.checks) console.log(`   ${k.ok ? "✓" : "✗"} ${k.name}${k.detail ? ` (${k.detail})` : ""}`);
  if (c.ok) passed.push(m.signing_address.toLowerCase());
}
const target = want ?? passed[0];
if (!target || !passed.includes(target)) throw new Error(`no machine for ${model}${want ? ` with key ${want}` : ""} passed every check: nothing published`);

// the evidence: the exact report as NEAR AI returned it, with the nonce we asked with and when
const bytes = Buffer.from(JSON.stringify({ kind: "kibble-enclave-evidence", version: 1, model, signing_address: target, nonce, fetched_at: new Date().toISOString(), report }), "utf8");
const sha = createHash("sha256").update(bytes).digest("hex");
// CIDv1, raw codec, sha2-256, base32 (as the pets contract's cid_of_root)
const raw = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), Buffer.from(sha, "hex")]);
const A = "abcdefghijklmnopqrstuvwxyz234567";
let bits = 0, acc = 0, cid = "b";
for (const b of raw) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; cid += A[(acc >> bits) & 31]; } }
if (bits > 0) cid += A[(acc << (5 - bits)) & 31];

const account = env.NEARFS_ACCOUNT ?? "brain.kibble.near";
const near = new Near({ network: { networkId: "mainnet", rpcUrl: env.NEAR_RPC_URL || "https://rpc.mainnet.fastnear.com" }, keyStore: new InMemoryKeyStore({ [account]: env.BRAIN_NEARFS_KEY }), defaultSignerId: account });
const tx = near.transaction(account).functionCall(account, "fs_store", new Uint8Array(bytes), { gas: "5 Tgas" });
await tx.sign();
const hash = tx.getHash();
try { await tx.send(); } catch (e) { if (!/CodeDoesNotExist|Cannot find contract code|MethodNotFound|Contract method is not found|CompilationError/i.test(e instanceof Error ? e.message : String(e))) throw e; }
console.log(`\nevidence: ${bytes.length} bytes, sha256 ${sha}\nCID ${cid}\nstored in tx ${hash} (read it at https://ipfs.web4.near.page/ipfs/${cid})\n`);
console.log(`near contract call-function as-transaction pets.kibble.near add_enclave_key json-args '${JSON.stringify({ model, address: target, evidence_sha256: sha, evidence_cid: cid, evidence_tx: hash })}' prepaid-gas '30.0 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send`);
