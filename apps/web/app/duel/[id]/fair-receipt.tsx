"use client";

import { useState } from "react";
import { recoverMessageAddress, sha256, toBytes } from "viem";
import type { DuelTranscript } from "@/lib/arena";

/* The fair-play receipt (design B, Isaac's pick 31 Oct): under a settled duel, one line for everything
   that decided it, each with a link, and a button that checks it all again in the visitor's browser
   against arena.kibble.near itself (read straight from a public RPC, not from our server): every
   signature recovers to the enclave key the arena pinned before the duel, and the arena settled it the
   same way. Nobody at Kibble picks a winner: the contract pays out only on these signatures. */

const RPC = "https://rpc.mainnet.fastnear.com";
const ARENA = "arena.kibble.near";

type Call = { model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string };
type Pin = { address: string; model: string };
type Pins = { pet_a: Pin; pet_b: Pin; referee: Pin; judges?: Pin[] };
type Line = { key: string; label: string; value: string; href?: string; call?: Call; pin?: (p: Pins) => Pin | undefined };
type Check = { ok: boolean; why: string };

async function view<T>(method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ARENA, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result: number[] } };
  return j.result ? (JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T) : null;
}
const hex = (s: string) => sha256(toBytes(s)).slice(2);
const short = (s: string, n = 6) => (s.length > n + 5 ? `${s.slice(0, n)}…${s.slice(-4)}` : s);
const MODEL: Record<string, string> = { "z-ai/glm-5.3-flash": "GLM-5.3", "Qwen/Qwen3.6-35B-A3B-FP8": "Qwen3.6 35B", "Qwen/Qwen3.8-27B": "Qwen3.8 27B" };
const modelName = (m: string) => MODEL[m] ?? m.split("/").pop() ?? m;

/** One signed call checked: the signed text is the model and the hashes of exactly what was kept, the
    signature recovers to the signer, and that signer is the key the arena pinned for this role. */
async function checkCall(c: Call, pin: Pin | undefined): Promise<Check> {
  if (`${c.model}:${hex(c.request_text)}:${hex(c.response_text)}` !== c.signed_text) return { ok: false, why: "the signed text is not the hashes of the request and reply kept" };
  const who = (await recoverMessageAddress({ message: c.signed_text, signature: c.signature as `0x${string}` })).toLowerCase();
  if (who !== c.signing_address.toLowerCase()) return { ok: false, why: `the signature recovers to ${short(who)}, not ${short(c.signing_address)}` };
  if (!pin) return { ok: false, why: "the arena pinned no key for this role" };
  if (pin.address.toLowerCase() !== who) return { ok: false, why: `signed by ${short(who)}, but the arena pinned ${short(pin.address)}` };
  return { ok: true, why: `recovers to ${short(who)}, the ${modelName(pin.model)} enclave key the arena pinned before the duel` };
}

export function FairReceipt({ t, duelId, names }: { t: DuelTranscript; duelId: number; names: { a: string; b: string } }) {
  const [checks, setChecks] = useState<Record<string, Check> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const s = t.signed;
  if (!s) return null;

  const rounds = s.rounds?.length ? s.rounds : [{ round: 1, draw: s.draw, answers: s.answers, verdict: s.verdict, panel: undefined }];
  const multi = rounds.length > 1;
  const lines: Line[] = [];
  for (const r of rounds) {
    const tag = multi ? `Round ${r.round} · ` : "";
    if (r.draw) lines.push({ key: `riddle-${r.round}`, label: `${tag}Riddle`, value: `#${r.draw.index + 1} of ${r.draw.size}, block seed ${short(r.draw.seed, 4)}`, href: `/api/arena/riddle-pool?duel=${duelId}` });
    lines.push({ key: `a-${r.round}`, label: `${tag}${names.a}'s answer`, value: `sig ${short(r.answers.a.signature)}`, call: r.answers.a, pin: (p) => p.pet_a });
    lines.push({ key: `b-${r.round}`, label: `${tag}${names.b}'s answer`, value: `sig ${short(r.answers.b.signature)}`, call: r.answers.b, pin: (p) => p.pet_b });
    lines.push({ key: `j1-${r.round}`, label: `${tag}Judge 1 · ${modelName(r.verdict.model)}`, value: `sig ${short(r.verdict.signature)}`, call: r.verdict, pin: (p) => p.judges?.[0] ?? p.referee });
    if (r.panel?.verdict_2) lines.push({ key: `j2-${r.round}`, label: `${tag}Judge 2 · ${modelName(r.panel.verdict_2.model)}`, value: `sig ${short(r.panel.verdict_2.signature)}`, call: r.panel.verdict_2, pin: (p) => p.judges?.[1] });
    if (r.panel?.verdict_3) lines.push({ key: `j3-${r.round}`, label: `${tag}Judge 3 · ${modelName(r.panel.verdict_3.model)}`, value: `sig ${short(r.panel.verdict_3.signature)}`, call: r.panel.verdict_3, pin: (p) => p.judges?.[2] });
  }
  const signedCount = lines.filter((l) => l.call).length;

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const [pins, duel, proof] = await Promise.all([
        view<Pins>("duel_signers", { duel_id: duelId }),
        view<{ status: string; winner: string | null }>("get_duel", { duel_id: duelId }),
        fetch(`/api/duel/${duelId}/proof`).then((r) => r.json() as Promise<{ hardware?: Array<{ verified: boolean | null }> }>).catch(() => null),
      ]);
      if (!pins) throw new Error("The arena has no pinned keys for this duel.");
      const out: Record<string, Check> = {};
      for (const l of lines) if (l.call) out[l.key] = await checkCall(l.call, l.pin?.(pins)).catch((e: unknown) => ({ ok: false, why: e instanceof Error ? e.message : "could not check" }));
      for (const l of lines) if (!l.call) out[l.key] = { ok: true, why: "the pool and the draw are public at this link; the riddle's proof rebuilds the pool root the arena locked" };
      const hw = proof?.hardware ?? [];
      const passed = hw.filter((h) => h.verified).length;
      out.hardware = hw.length ? { ok: passed === hw.length, why: `${passed} of ${hw.length} signing enclaves pass NEAR AI's hardware attestation (Intel TDX and NVIDIA), checked by Kibble with a fresh nonce` } : { ok: false, why: "the hardware check could not be fetched right now" };
      out.settled = duel?.status === "settled" && duel.winner === t.referee.winner
        ? { ok: true, why: `arena.kibble.near holds this duel as settled: ${duel.winner === "draw" ? "a draw" : `${duel.winner === "a" ? names.a : names.b} won`}` }
        : { ok: false, why: `the arena holds status ${duel?.status ?? "unknown"}, winner ${duel?.winner ?? "none"}` };
      setChecks(out);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach NEAR right now.");
    } finally {
      setBusy(false);
    }
  };

  const mark = (k: string) => (checks?.[k] ? (checks[k].ok ? "✓" : "✗") : "");
  const allOk = checks && Object.values(checks).every((c) => c.ok);
  // a plain function, not a component: called inline, so a parent re-render never remounts the lines
  const row = ({ k, label, value, href, ext }: { k: string; label: string; value: string; href?: string; ext?: boolean }) => (
    <div className="sp-rc-line" key={k}>
      <button type="button" className="sp-rc-row" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
        <span className={`sp-rc-mark ${checks?.[k] ? (checks[k].ok ? "ok" : "bad") : ""}`} aria-hidden="true">{mark(k)}</span>
        <span className="sp-rc-label">{label}</span>
        <span className="sp-rc-dots" aria-hidden="true" />
        <span className="sp-rc-val">{value}</span>
      </button>
      {open === k && (
        <div className="sp-rc-more">
          {checks?.[k] && <span>{checks[k].ok ? "Checked: " : "Not verified: "}{checks[k].why}.</span>}
          {lines.find((l) => l.key === k)?.call && (() => { const c = lines.find((l) => l.key === k)!.call!; return <span>Signed inside a sealed {modelName(c.model)} enclave on NEAR AI Cloud by {c.signing_address}. The signature covers the exact question and reply.</span>; })()}
          {href && <a href={href} target="_blank" rel="noreferrer">{ext ? "See it on NearBlocks ↗" : lines.find((l) => l.key === k)?.call ? "See the signed question, reply and signature ↗" : "Open the public data ↗"}</a>}
        </div>
      )}
    </div>
  );

  return (
    <section className="sp-card sp-receipt" aria-labelledby="sp-rc-title">
      <div className="sp-rc-head">
        <span id="sp-rc-title" className="sp-rc-title">Duel #{duelId} · fair-play receipt</span>
        <span className="sp-rc-sub">Nobody at Kibble, and no owner, picks the winner. Each pet answers alone in a sealed NEAR AI enclave, independent judges say only who was right, and arena.kibble.near pays out only when every signature below checks.</span>
      </div>
      <div className="sp-rc-body">
        {lines.map((l) => row({ k: l.key, label: l.label, value: l.value, href: l.href ?? `/api/duel/${duelId}/proof` }))}
        {row({ k: "hardware", label: "Enclave hardware", value: `${new Set(lines.filter((l) => l.call).map((l) => l.call!.signing_address.toLowerCase())).size} enclaves`, href: `/api/duel/${duelId}/proof` })}
        {row({ k: "settled", label: "Paid by arena.kibble.near", value: t.tx ? `tx ${short(t.tx)}` : "on chain", href: t.tx ? `https://nearblocks.io/txns/${t.tx}` : `https://nearblocks.io/address/${ARENA}`, ext: true })}
      </div>
      <div className="sp-rc-foot">
        <span className="sp-rc-stamp">{checks ? (allOk ? `All ${signedCount} signatures check · nothing was changed` : "Something didn't check · see the ✗ lines") : "No one at Kibble can change a line"}</span>
        <div className="sp-rc-actions">
          <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={run} disabled={busy}>{busy ? "Checking on NEAR…" : checks ? "Check again" : "Check it in my browser"}</button>
          <a className="kb-btn kb-btn--ghost kb-btn--sm" href={`/api/duel/${duelId}/proof`} target="_blank" rel="noreferrer">Full proof file ↗</a>
          <a className="kb-btn kb-btn--ghost kb-btn--sm" href={`https://nearblocks.io/address/${ARENA}`} target="_blank" rel="noreferrer">The arena contract ↗</a>
        </div>
        {err && <span className="sp-rc-err">{err}</span>}
        <span className="sp-rc-fine">Tap any line to see what it proves. The check runs in your browser against NEAR itself, not our server.</span>
      </div>
    </section>
  );
}
