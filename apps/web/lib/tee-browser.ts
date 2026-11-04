/* The enclave hardware checks, run in the visitor's browser (the /prove page's "Check it in this browser").
   The same checks as lib/tee-attest.ts checkReport, on the report published for a key on NEARFS:
   - the key's history (`enclave_keys`) is read from pets.kibble.near through a public RPC, not from Kibble;
   - the evidence bytes must hash to the sha256 the contract holds, so wherever they came from, they're the
     published ones;
   - Intel's quote verifies here with @phala/dcap-qvl against collateral signed by Intel's root CA;
   - debug off, the quote binding the key and the report's nonce, the measured configuration, the event log;
   - the GPU evidence carries the nonce. NVIDIA's own verdict needs NVIDIA's server, which a browser page
     can't call under its CSP: that one line says so and points at scripts/check-evidence.mts. */
import { verify, type Collateral } from "@phala/dcap-qvl";

const RPC = "https://rpc.mainnet.fastnear.com";
const PETS = "pets.kibble.near";
const ACCEPTED_TCB = ["UpToDate"];

export type Line = { name: string; ok: boolean | null; detail?: string };
export type KeyCheck = { address: string; activeFrom: number; retiredAt: number | null; lines: Line[]; ok: boolean };
type ChainKey = { address: string; evidence_sha256: string; active_from: string; retired_at: string | null };
type Report = { signing_address: string; signing_algo: string; request_nonce?: string; intel_quote: string; nvidia_payload?: string; event_log: unknown; info: { tcb_info: unknown }; tls_cert_fingerprint?: string };

const bytes = (h: string) => Uint8Array.from((h.replace(/^0x/i, "").match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const utf8 = (s: string) => new TextEncoder().encode(s);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const digest = async (alg: "SHA-256" | "SHA-384", ...parts: Uint8Array[]) => new Uint8Array(await crypto.subtle.digest(alg, join(...parts)));
const parse = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
const ns = (t: string | null) => (t ? Number(BigInt(t) / 1_000_000n) : null);

/** A model's key history, straight from the contract through a public RPC. */
export async function chainKeys(model: string): Promise<ChainKey[]> {
  const args = btoa(JSON.stringify({ model }));
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: "enclave_keys", args_base64: args } }) });
  const j = await r.json();
  if (!j.result?.result) throw new Error("The chain did not answer: try again");
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(j.result.result as number[])));
}

async function replayRtmr3(eventLog: unknown): Promise<Uint8Array> {
  let rtmr3: Uint8Array = new Uint8Array(48);
  for (const e of parse(eventLog) as Array<{ imr: number; event_type: number; event: string; event_payload?: string; digest?: string }>) {
    if (e.imr !== 3) continue;
    const type = new Uint8Array(4);
    new DataView(type.buffer).setUint32(0, e.event_type, true);
    const d = await digest("SHA-384", type, utf8(":"), utf8(e.event), utf8(":"), bytes(e.event_payload ?? ""));
    if (e.digest && !same(bytes(e.digest), d)) throw new Error(`digest mismatch for event ${e.event}`);
    rtmr3 = await digest("SHA-384", rtmr3, d);
  }
  return rtmr3;
}

/** Every hardware check on one machine's report, in this browser. */
async function checkMachine(r: Report, nonce: string, collateral: Collateral): Promise<Line[]> {
  const out: Line[] = [];
  const add = (name: string, ok: boolean | null, detail?: string) => out.push({ name, ok, ...(detail ? { detail } : {}) });
  try {
    const v = verify(bytes(r.intel_quote), collateral, Math.floor(Date.now() / 1000));
    add("Intel TDX quote verifies against Intel's collateral, here", true);
    add(`Platform patch level (TCB) is ${ACCEPTED_TCB.join(" or ")}`, ACCEPTED_TCB.includes(v.status), String(v.status));
    const q = v.report.asTd10();
    if (!q) throw new Error("not a TDX quote");
    add("TDX debug mode is off", (q.tdAttributes[0] & 1) === 0);
    const id = bytes(r.signing_address);
    const idOk = ({ ecdsa: 20, ed25519: 32 } as Record<string, number>)[r.signing_algo] === id.length;
    const bound = r.tls_cert_fingerprint ? await digest("SHA-256", id, bytes(r.tls_cert_fingerprint)) : join(id, new Uint8Array(32 - id.length));
    add("Quote binds this signing address and the report's nonce", idOk && same(Uint8Array.from(q.reportData), join(bound, bytes(nonce))));
    add("Report echoes the nonce", (r.request_nonce ?? "").toLowerCase() === nonce.toLowerCase());
    const compose = (parse(r.info.tcb_info) as { app_compose: string }).app_compose;
    const config = join(new Uint8Array([1]), await digest("SHA-256", utf8(compose)), new Uint8Array(15));
    add("Measured configuration matches app_compose (MRCONFIGID)", same(Uint8Array.from(q.mrConfigId), config));
    let rt = false, why: string | undefined;
    try { rt = same(await replayRtmr3(r.event_log), Uint8Array.from(q.rtMr3)); } catch (e) { why = e instanceof Error ? e.message : String(e); }
    add("Event log replays to RTMR3", rt, why);
  } catch (e) {
    add("Intel TDX quote verifies against Intel's collateral, here", false, e instanceof Error ? e.message.slice(0, 160) : String(e));
  }
  let gpuNonce = false;
  try { gpuNonce = String((JSON.parse(r.nvidia_payload ?? "{}") as { nonce?: string }).nonce ?? "").toLowerCase() === nonce.toLowerCase(); } catch { /* no payload */ }
  add("GPU evidence carries the nonce", gpuNonce);
  add("NVIDIA's verdict (NRAS)", null, "needs NVIDIA's server, which this page can't call: checked when the key was published; re-run it with scripts/check-evidence.mts");
  return out;
}

/** Check every key in a model's history: the chain's hash, then the hardware, all in this browser.
    `evidence` fetches one key's bytes and collateral (from /api/prove/evidence; neither needs trusting). */
export async function checkModelInBrowser(model: string, evidence: (address: string) => Promise<{ evidence_b64: string; collateral: Collateral }>): Promise<KeyCheck[]> {
  const keys = await chainKeys(model);
  const out: KeyCheck[] = [];
  for (const k of keys) {
    const lines: Line[] = [];
    try {
      const ev = await evidence(k.address);
      const raw = Uint8Array.from(atob(ev.evidence_b64), (c) => c.charCodeAt(0));
      const sha = toHex(await digest("SHA-256", raw));
      lines.push({ name: "The evidence hashes to the sha256 on chain", ok: sha === k.evidence_sha256, detail: `${sha.slice(0, 12)}…` });
      if (sha === k.evidence_sha256) {
        const doc = JSON.parse(new TextDecoder().decode(raw)) as { nonce: string; report: { model_attestations?: Report[] } };
        const m = doc.report.model_attestations?.find((x) => x.signing_address.toLowerCase() === k.address.toLowerCase());
        if (!m) lines.push({ name: "The report has a machine with this key", ok: false });
        else lines.push(...(await checkMachine(m, doc.nonce, ev.collateral)));
      }
    } catch (e) {
      lines.push({ name: "The evidence could be read", ok: false, detail: e instanceof Error ? e.message.slice(0, 160) : String(e) });
    }
    out.push({ address: k.address, activeFrom: ns(k.active_from) ?? 0, retiredAt: ns(k.retired_at), lines, ok: lines.every((l) => l.ok !== false) });
  }
  return out;
}
