"use client";

import { useState } from "react";
import { recoverMessageAddress, sha256, toBytes } from "viem";
import type { Market, Note, Reveal } from "./shared";

/* Resolution (design B: Committed → Judged → Verified). Everything is re-checked
   here, in the visitor's browser, against odds.kibble.near itself (read straight from a public RPC,
   not from our server): the riddle against the hash locked before trading, the referee's request and
   reply against the hashes the contract stored, and the signature against the enclave key the
   contract trusts. */

const RPC = "https://rpc.mainnet.fastnear.com";
const ODDS = "odds.kibble.near";

type Proof = { market: string; model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string; salt?: string };
type ChainVerdict = { cracked: boolean; model: string; signer: string; signature: string; request_sha256: string; response_sha256: string; riddle_id: string; at: string };
type Referee = { address: string; model: string; prompt_sha256: string };
type Step = { ok: boolean; detail: string };

async function view<T>(method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ODDS, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result: number[] } };
  if (!j.result) return null;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T;
}

const hex = (s: string) => sha256(toBytes(s)).slice(2);
const short = (s: string, n = 10) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-6)}` : s);
const at = (ns: string | number) => new Date(Number(ns) / 1e6).toUTCString().slice(17, 22) + " UTC";

export function VerifyCard({ m, r, notes }: { m: Market; r: Reveal & { proof?: Proof }; notes: Note[] }) {
  const proof = r.proof!;
  const [steps, setSteps] = useState<[Step, Step, Step] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lockedNote = notes.find((n) => n.text.startsWith("Riddle committed"));

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const [commitment, verdict, referee] = await Promise.all([
        view<string | null>("riddle_commitment", { market_id: m.id }),
        view<ChainVerdict | null>("verdict_of", { market_id: m.id }),
        // the referee this market was judged by, not whoever is registered today (a key rotation would fail old markets)
        view<Referee | null>("referee_of", { market_id: m.id }),
      ]);
      if (!verdict || !referee) throw new Error("The contract has no signed verdict for this market yet.");
      const lock = (commitment ?? m.sealed_hash ?? "").toLowerCase();
      const riddleHash = r.preimage ? hex(r.preimage) : "";
      const reqHash = hex(proof.request_text);
      const resHash = hex(proof.response_text);
      const signer = (await recoverMessageAddress({ message: proof.signed_text, signature: proof.signature as `0x${string}` })).toLowerCase();
      const winner = m.winner === null ? null : m.winner === 0;
      setSteps([
        { ok: Boolean(lock) && riddleHash === lock, detail: `sha256 of the riddle, its answers and salt = ${short(riddleHash)}; locked on chain: ${short(lock)}` },
        { ok: reqHash === verdict.request_sha256 && (proof.request_text.includes(r.text) || proof.request_text.includes(JSON.stringify(r.text).slice(1, -1))) && proof.request_text.includes(referee.model), detail: `the question asked ${referee.model} about this riddle; its sha256 ${short(reqHash)} is the one the contract stored` },
        { ok: resHash === verdict.response_sha256 && proof.signed_text === `${referee.model}:${reqHash}:${resHash}` && signer === referee.address.toLowerCase() && (winner === null || winner === verdict.cracked), detail: `signature recovers to ${short(signer)}, the enclave key the contract trusts (${short(referee.address.toLowerCase())}); verdict: ${verdict.cracked ? "cracked" : "missed"}` },
      ]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The check did not finish");
    } finally {
      setBusy(false);
    }
  };

  const items = [
    { n: 1, t: "Committed", when: lockedNote ? `${at(lockedNote.at)} · before any bet` : "before any bet", tone: "peach", body: "The riddle's fingerprint (a hash) went on chain when the market opened. Nobody, us included, can swap it now.", code: `sha256 ${short(m.sealed_hash ?? r.hash)}` },
    { n: 2, t: "Judged", when: `${at(m.close_at)} · market closed`, tone: "lilac", body: `The pet answered on its own. The referee AI, sealed inside NEAR AI Cloud (${proof.model}), judged the answer and signed its verdict.`, code: `sig ${short(proof.signature)}` },
    { n: 3, t: "Verified", when: "on chain", tone: "mint", body: "The contract matched the riddle to its fingerprint and the signature to the enclave's key before it would settle.", code: `signer ${short(proof.signing_address)}` },
  ];
  return (
    <div className="ko-card kv">
      <div className="kv-head">
        <div>
          <span className="ko-lbl">Resolution · {r.verdict} · from a signed verdict</span>
          <h3>Verify the resolution</h3>
        </div>
        <button type="button" className="kv-btn" onClick={run} disabled={busy}>{busy ? "Checking…" : steps ? "Check again" : "Re-check all three ✓"}</button>
      </div>
      <ol className="kv-steps">
        {items.map((s, i) => (
          <li key={s.n} className={steps ? (steps[i].ok ? "is-ok" : "is-bad") : ""}>
            <span className="kv-n">{steps ? (steps[i].ok ? "✓" : "✕") : s.n}</span>
            <div className="kv-t"><b>{s.t}</b><span className={`kv-pill kv-${s.tone}`}>{s.when}</span></div>
            <p>{s.body}</p>
            <code>{steps ? steps[i].detail : s.code}</code>
          </li>
        ))}
      </ol>
      {err && <p className="kv-err" role="alert">{err}</p>}
      <p className="kv-trust"><b>One trust step, said openly:</b> we register which enclave key is the referee, after checking NEAR AI&apos;s attestation report. Anyone can re-check that report. The checks above run in your browser against the contract, not our server.</p>
    </div>
  );
}
