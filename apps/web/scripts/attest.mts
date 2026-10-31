// Check NEAR AI Cloud's hardware proofs for a Kibble pet brain yourself (Intel TDX + NVIDIA), no Kibble server.
//   NEAR_AI_API_KEY=... node --experimental-strip-types scripts/attest.mts [model]
// Models: Qwen/Qwen3.8-27B (small brains), Qwen/Qwen3.6-35B-A3B-FP8 (medium and big), z-ai/glm-5.3-flash (duel judge).
// A NEAR AI key is free to get (https://cloud.near.ai, or $10 of credits from https://nearbuilders.org/join);
// fetching an attestation report costs nothing.
import { attestModel } from "../lib/tee-attest.ts";

const model = process.argv[2] ?? "Qwen/Qwen3.8-27B";
const key = process.env.NEAR_AI_API_KEY;
if (!key) throw new Error("Set NEAR_AI_API_KEY");
const r = await attestModel(model, key);
console.log(`${model} · nonce ${r.nonce.slice(0, 16)}… · ${new Date(r.at).toISOString()}`);
if (r.error) console.log(`✗ ${r.error}`);
for (const c of r.candidates) {
  console.log(`\n${c.role === "gateway" ? "Gateway" : "Model machine"} ${c.signingAddress}${c.ok ? "  ✓ all checks" : "  ✗"}`);
  for (const k of c.checks) console.log(`  ${k.ok ? "✓" : "✗"} ${k.name}${k.detail ? ` (${k.detail})` : ""}`);
}
console.log(`\n${r.ok ? "VERIFIED" : "NOT VERIFIED"}: ${r.candidates.filter((c) => c.role === "model" && c.ok).length} of ${r.candidates.filter((c) => c.role === "model").length} model machine(s) passed every check.`);
process.exit(r.ok ? 0 : 1);
