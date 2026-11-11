"use client";

import { useState } from "react";
import { recoverMessageAddress, sha256, toBytes } from "viem";
import { drawPicks, poolRoot, type PoolRiddle } from "@/lib/riddle-pool-browser";
import type { Market, Note, Reveal } from "./shared";
import { rpcPost } from "@/lib/browser-rpc";

/* Resolution (design B: Committed → Judged → Verified). Everything is re-checked
   here, in the visitor's browser, against odds.kibble.near itself (read straight from a public RPC,
   not from our server): the riddle against the hash locked before trading, the referee's request and
   reply against the hashes the contract stored, and the signature against the enclave key the
   contract trusts. */

const ODDS = "odds.kibble.near";

type Proof = { market: string; model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string; salt?: string };
type ChainVerdict = { cracked: boolean; model: string; signer: string; signature: string; request_sha256: string; response_sha256: string; riddle_id: string; at: string };
type Referee = { address: string; model: string; prompt_sha256: string };
type Step = { ok: boolean; detail: string };

async function view<T>(method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ODDS, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result: number[] } };
  if (!j.result) return null;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T;
}

const hex = (s: string) => sha256(toBytes(s)).slice(2);
const short = (s: string, n = 10) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-6)}` : s);
const at = (ns: string | number) => new Date(Number(ns) / 1e6).toUTCString().slice(17, 22) + " UTC";

/* Upgrade 14, checked here in the browser: rebuild the market's pool root from the published pool
   (leaf sha256(0x00 ‖ riddle3 preimage), node sha256(0x01 ‖ l ‖ r), an odd last node carried up),
   recompute the draw from the chain's seed (contracts/odds/src/draw.rs `picks`), and find the revealed
   riddle at the drawn place. */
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
      const [commitment, verdict, single, u10, panel] = await Promise.all([
        view<string | null>("riddle_commitment", { market_id: m.id }),
        view<ChainVerdict | null>("verdict_of", { market_id: m.id }),
        // the referee this market was judged by, not whoever is registered today (a key rotation would fail old markets)
        view<Referee | null>("referee_of", { market_id: m.id }),
        view<{ market?: { riddle_judges?: Referee[] | null } | null }>("upgrade_10", { market_id: m.id }).catch(() => null),
        view<Array<[number, ChainVerdict]>>("panel_verdicts_of", { market_id: m.id }).catch(() => null),
      ]);
      // upgrade 19: a market ruled by three riddle judges is checked against the judge whose verdict stands,
      // and at least two of the judges kept on chain must have said the same
      const judges = u10?.market?.riddle_judges?.length === 3 ? u10.market.riddle_judges : null;
      const referee = judges ? judges.find((j) => j.model === proof.model) ?? null : single;
      const agreeing = judges ? (panel ?? []).filter(([, v]) => v.cracked === verdict?.cracked).length : 1;
      if (!verdict || !referee) throw new Error("The contract has no signed verdict for this market yet.");
      const lock = (commitment ?? m.sealed_hash ?? "").toLowerCase();
      const riddleHash = r.preimage ? hex(r.preimage) : "";
      const reqHash = hex(proof.request_text);
      const resHash = hex(proof.response_text);
      const signer = (await recoverMessageAddress({ message: proof.signed_text, signature: proof.signature as `0x${string}` })).toLowerCase();
      const winner = m.winner === null ? null : m.winner === 0;
      // a market opened on a pool (upgrade 14): its first check is the draw, rebuilt here
      let first = { ok: Boolean(lock) && riddleHash === lock, detail: `sha256 of the riddle, its answers and salt = ${short(riddleHash)}; locked on chain: ${short(lock)}` };
      if (r.draw) {
        const pool = (await fetch(`/api/odds/riddle-pool/${m.id}`).then((x) => x.json())) as { chain?: { pools: { roots: string[]; sizes: number[]; plan: number[] }; seed: string | null; picks: number[] }; pools?: PoolRiddle[][] | null };
        const d = await view<{ pools: { roots: string[]; sizes: number[]; plan: number[] }; seed: string | null; picks: number[] } | null>("riddle_draw_of", { market_id: m.id });
        const list = d && pool.pools ? pool.pools[d.pools.plan[0]] : null;
        const root = list ? await poolRoot(list) : "";
        const picks = d?.seed ? await drawPicks(d.seed, d.pools.sizes, d.pools.plan) : [];
        const got = list?.[picks[0]];
        first = { ok: Boolean(d && list && root === d.pools.roots[d.pools.plan[0]] && picks[0] === d.picks[0] && got?.text === r.text), detail: `the pool of ${list?.length ?? 0} rebuilds to root ${short(root)} (on chain ${short(d?.pools.roots[d.pools.plan[0]] ?? "")}); the seed draws riddle ${picks[0] + 1}, and that is this riddle` };
      }
      setSteps([
        first,
        { ok: reqHash === verdict.request_sha256 && (proof.request_text.includes(r.text) || proof.request_text.includes(JSON.stringify(r.text).slice(1, -1))) && proof.request_text.includes(referee.model), detail: `the question asked ${referee.model} about this riddle; its sha256 ${short(reqHash)} is the one the contract stored` },
        { ok: resHash === verdict.response_sha256 && proof.signed_text === `${referee.model}:${reqHash}:${resHash}` && signer === referee.address.toLowerCase() && (winner === null || winner === verdict.cracked) && (!judges || agreeing * 2 > (panel?.length ?? 0)), detail: `signature recovers to ${short(signer)}, the enclave key the contract trusts (${short(referee.address.toLowerCase())}); verdict: ${verdict.cracked ? "cracked" : "missed"}${judges ? `, by ${agreeing} of the ${panel?.length ?? 0} judges kept on chain` : ""}` },
      ]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The check did not finish");
    } finally {
      setBusy(false);
    }
  };

  const items = [
    { n: 1, t: "Committed", when: lockedNote ? `${at(lockedNote.at)} · before any bet` : "before any bet", tone: "peach", body: r.draw ? `The fingerprint of the whole pool of ${r.draw.size} hard riddles went on chain when the market opened. After the close the contract drew riddle ${r.draw.index + 1} with on-chain randomness: nobody, us included, could know it while trading was open.` : "The riddle's fingerprint (a hash) went on chain when the market opened. Nobody, us included, can swap it now.", code: `sha256 ${short(m.sealed_hash ?? r.hash)}` },
    { n: 2, t: "Judged", when: `${at(m.close_at)} · market closed`, tone: "lilac", body: `The pet answered on its own. AI judges sealed inside NEAR AI Cloud judged the answer and signed their verdicts (on markets from 2 Nov three judges on three models, any two that agree deciding; shown: ${proof.model}).`, code: `sig ${short(proof.signature)}` },
    { n: 3, t: "Verified", when: "on chain", tone: "mint", body: r.draw ? "The contract checked the riddle against the drawn place in the pool (a Merkle proof) and the signature against the enclave's key before it would settle." : "The contract matched the riddle to its fingerprint and the signature to the enclave's key before it would settle.", code: `signer ${short(proof.signing_address)}` },
  ];
  return (
    <div className="ko-card kv">
      <div className="kv-head">
        <div>
          <span className="ko-lbl">Resolution · {r.verdict} · from a signed verdict</span>
          <h3>Verify the resolution</h3>
        </div>
        <button type="button" className="kv-btn" onClick={run} disabled={busy}>{busy ? "Checking…" : steps ? "Check again" : "Check all three"}</button>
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
      <p className="kv-trust"><b>One trust step, said openly:</b> Kibble registers which enclave keys are the judges, after checking NEAR AI&apos;s attestation report. Anyone can re-check that report. The checks above run in your browser against the contract, not Kibble&apos;s server.</p>
    </div>
  );
}
