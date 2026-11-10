/* Our own check of NEAR AI Cloud's hardware proofs (30 Oct), as docs.near.ai/cloud/verification describes.
   For a model we ask for a fresh attestation report with our own random nonce, then for the gateway and for
   every machine serving the model ("candidate"):
   - the Intel TDX quote verifies against Intel's collateral (@phala/dcap-qvl), with an accepted TCB status;
   - TDX debug mode is off;
   - the quote's report data binds that machine's signing address and our nonce, so the report is fresh and
     the key that signs replies lives inside that very enclave;
   - the measured configuration (MRCONFIGID) is the sha256 of the app_compose the report shows;
   - the event log replays to the quote's RTMR3;
   - the GPU evidence carries our nonce and NVIDIA's attestation service (NRAS) returns an overall pass, in
     tokens NVIDIA signed, that carry our nonce, with every GPU's measurements matched, secure boot on, debug off.
   A reply's signer is then accepted only when it is one of the candidates that passed.
   No `server-only` import and no path aliases: scripts/attest.mts runs this file directly with Node. */
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { getCollateralAndVerify } from "@phala/dcap-qvl";

export const NRAS_URL = "https://nras.attestation.nvidia.com/v3/attest/gpu";
/** Intel TCB statuses we accept: only "UpToDate", the strict policy NEAR AI's docs use. */
export const ACCEPTED_TCB = ["UpToDate"];

export type Check = { name: string; ok: boolean; detail?: string };
export type Candidate = { role: "gateway" | "model"; signingAddress: string; checks: Check[]; ok: boolean; tcb?: string; /** the key behind signingAddress, hex: sealed chats encrypt to it */ publicKey?: string };
export type AttestationResult = { model: string; nonce: string; at: number; candidates: Candidate[]; ok: boolean; error?: string };

type Report = {
  signing_address: string;
  signing_public_key?: string;
  signing_algo: string;
  request_nonce?: string;
  intel_quote: string;
  nvidia_payload?: string;
  event_log: unknown;
  info: { tcb_info: unknown };
  tls_cert_fingerprint?: string;
};

const hex = (v: string) => Buffer.from(v.replace(/^0x/i, ""), "hex");
const parse = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
const digest = (alg: string, ...parts: (Buffer | string)[]) => {
  const h = createHash(alg);
  for (const p of parts) h.update(p);
  return h.digest();
};

export function replayRtmr3(eventLog: unknown): Buffer {
  let rtmr3 = Buffer.alloc(48);
  for (const e of parse(eventLog) as Array<{ imr: number; event_type: number; event: string; event_payload?: string; digest?: string }>) {
    if (e.imr !== 3) continue;
    const type = Buffer.alloc(4);
    type.writeUInt32LE(e.event_type);
    const d = digest("sha384", type, ":", Buffer.from(e.event, "utf8"), ":", hex(e.event_payload ?? ""));
    if (e.digest && !hex(e.digest).equals(d)) throw new Error(`digest mismatch for event ${e.event}`);
    rtmr3 = digest("sha384", rtmr3, d);
  }
  return rtmr3;
}

const b64urlJson = (part: string) => JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

/* NRAS's verdict is a signed token, not just an answer over HTTPS: the overall token and one per GPU, each
   ES384 under a key NVIDIA publishes. We check the signatures, that the tokens are current and carry our nonce,
   and that every GPU reports its measurements matched, secure boot on and debug off. */
export const NRAS_JWKS_URL = "https://nras.attestation.nvidia.com/.well-known/jwks.json";
type Jwk = { kid: string; kty: string; crv?: string; x?: string; y?: string };
let jwksCache: { at: number; keys: Jwk[] } | null = null;
async function nvidiaKeys(fresh = false): Promise<Jwk[]> {
  if (!fresh && jwksCache && Date.now() - jwksCache.at < 10 * 60_000) return jwksCache.keys;
  const r = await fetch(NRAS_JWKS_URL, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`NVIDIA keys: HTTP ${r.status}`);
  jwksCache = { at: Date.now(), keys: ((await r.json()) as { keys: Jwk[] }).keys ?? [] };
  return jwksCache.keys;
}

/** Whether `jwt` is an ES384 token signed by one of `keys` (by kid). */
export function jwtSignedBy(jwt: string, keys: Jwk[]): boolean {
  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) return false;
  const head = b64urlJson(h) as { alg?: string; kid?: string };
  const jwk = keys.find((k) => k.kid === head.kid);
  if (head.alg !== "ES384" || !jwk) return false;
  try {
    return verify("sha384", Buffer.from(`${h}.${p}`), { key: createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  } catch { return false; }
}

export async function nrasTokenChecks(jwt: string, gpus: Record<string, string>, nonce: string, now = Date.now()): Promise<Check[]> {
  const tokens = [jwt, ...Object.values(gpus)];
  let keys: Jwk[] = [];
  try {
    keys = await nvidiaKeys();
    // a key NVIDIA rotated in since our last fetch
    if (!tokens.every((t) => keys.some((k) => k.kid === (b64urlJson(t.split(".")[0]) as { kid?: string }).kid))) keys = await nvidiaKeys(true);
  } catch (e) {
    return [{ name: "NVIDIA's signature on the verdict", ok: false, detail: e instanceof Error ? e.message.slice(0, 120) : "keys unreachable" }];
  }
  const claims = (t: string) => b64urlJson(t.split(".")[1]) as Record<string, unknown>;
  const current = (c: Record<string, unknown>) => typeof c.exp === "number" && c.exp * 1000 > now - 60_000;
  const all = tokens.map(claims);
  const gpu = Object.values(gpus).map(claims);
  return [
    { name: "NVIDIA's signature on the verdict and on each GPU's token", ok: tokens.every((t) => jwtSignedBy(t, keys)), detail: `${tokens.length} token(s), ES384` },
    { name: "The tokens are current and carry our nonce", ok: all.every((c) => current(c) && String(c.eat_nonce ?? "").toLowerCase() === nonce.toLowerCase()) },
    { name: "Every GPU: measurements match, secure boot on, debug off", ok: gpu.length > 0 && gpu.every((c) => c.measres === "success" && c.secboot === true && c.dbgstat === "disabled"), detail: gpu.map((c) => String(c.hwmodel ?? "GPU")).join(", ") },
  ];
}

async function gpuChecks(r: Report, nonce: string): Promise<Check[]> {
  if (!r.nvidia_payload) return [{ name: "GPU evidence present", ok: false, detail: "no nvidia_payload in this report" }];
  const payload = JSON.parse(r.nvidia_payload) as { nonce?: string };
  const nonceOk = typeof payload.nonce === "string" && payload.nonce.toLowerCase() === nonce.toLowerCase();
  const out: Check[] = [{ name: "GPU evidence carries our nonce", ok: nonceOk }];
  if (!nonceOk) return out;
  try {
    const res = await fetch(NRAS_URL, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: r.nvidia_payload, signal: AbortSignal.timeout(30_000) });
    const body = (await res.json()) as unknown[];
    const jwt = (body.find((x) => Array.isArray(x) && x[0] === "JWT") as [string, string] | undefined)?.[1];
    const claims = jwt ? b64urlJson(jwt.split(".")[1]) : null;
    const pass = claims?.["x-nvidia-overall-att-result"] === true;
    const gpus = (body.find((x) => x && typeof x === "object" && !Array.isArray(x)) ?? {}) as Record<string, string>;
    out.push({ name: "NVIDIA NRAS verdict: overall pass", ok: pass, detail: pass ? `${Object.keys(gpus).length || "?"} GPU(s)` : `HTTP ${res.status}` });
    if (jwt) out.push(...(await nrasTokenChecks(jwt, gpus, nonce)));
  } catch (e) {
    out.push({ name: "NVIDIA NRAS verdict: overall pass", ok: false, detail: e instanceof Error ? e.message.slice(0, 120) : "NRAS unreachable" });
  }
  return out;
}

/** Every check on one report (gateway or model candidate); never throws. */
export async function checkReport(r: Report, nonce: string, role: Candidate["role"]): Promise<Candidate> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, ...(detail ? { detail } : {}) });
  let tcb: string | undefined;
  try {
    const v = await getCollateralAndVerify(hex(r.intel_quote));
    tcb = v.status;
    add("Intel TDX quote verifies against Intel's collateral", true);
    add(`Platform patch level (TCB) is ${ACCEPTED_TCB.join(" or ")}`, ACCEPTED_TCB.includes(v.status), `${v.status}${v.advisory_ids?.length ? ` · ${v.advisory_ids.join(", ")}` : ""}`);
    const q = v.report.asTd10();
    if (!q) throw new Error("not a TDX quote");
    add("TDX debug mode is off", (q.tdAttributes[0] & 1) === 0);
    const id = hex(r.signing_address);
    const idOk = ({ ecdsa: 20, ed25519: 32 } as Record<string, number>)[r.signing_algo] === id.length;
    const bound = r.tls_cert_fingerprint ? digest("sha256", id, hex(r.tls_cert_fingerprint)) : Buffer.concat([id, Buffer.alloc(32 - id.length)]);
    add("Quote binds this signing address and our nonce", idOk && Buffer.from(q.reportData).equals(Buffer.concat([bound, hex(nonce)])));
    add("Report echoes our nonce", (r.request_nonce ?? "").toLowerCase() === nonce.toLowerCase());
    const compose = (parse(r.info.tcb_info) as { app_compose: string }).app_compose;
    const config = Buffer.concat([Buffer.from([1]), digest("sha256", Buffer.from(compose, "utf8")), Buffer.alloc(15)]);
    add("Measured configuration matches app_compose (MRCONFIGID)", Buffer.from(q.mrConfigId).equals(config));
    let rtOk = false, rtDetail: string | undefined;
    try { rtOk = replayRtmr3(r.event_log).equals(Buffer.from(q.rtMr3)); } catch (e) { rtDetail = e instanceof Error ? e.message : String(e); }
    add("Event log replays to RTMR3", rtOk, rtDetail);
  } catch (e) {
    add("Intel TDX quote verifies against Intel's collateral", false, e instanceof Error ? e.message.slice(0, 160) : String(e));
  }
  if (role === "model") checks.push(...(await gpuChecks(r, nonce)));
  return { role, signingAddress: r.signing_address, checks, ok: checks.every((c) => c.ok), tcb, ...(r.signing_public_key ? { publicKey: r.signing_public_key } : {}) };
}

/** Fetch a fresh report for `model` with our own nonce and check the gateway and every model candidate. */
export async function attestModel(model: string, apiKey: string, baseUrl = "https://cloud-api.near.ai/v1"): Promise<AttestationResult> {
  const nonce = randomBytes(32).toString("hex");
  const at = Date.now();
  try {
    const url = `${baseUrl}/attestation/report?${new URLSearchParams({ model, provider: "near", signing_algo: "ecdsa", nonce })}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${apiKey}`, "x-no-aliasing": "true" }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`attestation report: HTTP ${res.status}`);
    const body = (await res.json()) as { gateway_attestation?: Report; model_attestations?: Report[] };
    const models = body.model_attestations ?? [];
    if (!models.length) throw new Error("no model evidence returned");
    const candidates = await Promise.all([
      ...(body.gateway_attestation ? [checkReport(body.gateway_attestation, nonce, "gateway")] : []),
      ...models.map((m) => checkReport(m, nonce, "model")),
    ]);
    return { model, nonce, at, candidates, ok: candidates.some((c) => c.role === "model" && c.ok) && candidates.filter((c) => c.role === "gateway").every((c) => c.ok) };
  } catch (e) {
    return { model, nonce, at, candidates: [], ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Whether a reply signed by `signer` came from a machine that passed every check. */
export const signerVerified = (a: AttestationResult, signer: string): boolean =>
  a.candidates.some((c) => c.role === "model" && c.ok && c.signingAddress.toLowerCase() === signer.toLowerCase());
