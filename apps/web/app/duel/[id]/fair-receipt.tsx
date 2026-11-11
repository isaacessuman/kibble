"use client";

import { useState } from "react";
import type { DuelTranscript } from "@/lib/arena";
import { ARENA, arenaView, checkCall, checkDraws, modelName, short, type Call, type Check, type Pin, type Pins } from "@/lib/duel-proof-check";

/* The fair-play receipt (design B, Isaac's pick 31 Oct): under a settled duel, one line for everything
   that decided it, each with a link, and a button that checks it all again in the visitor's browser
   against arena.kibble.near itself (read straight from a public RPC, not from our server): every
   signature recovers to the enclave key the arena pinned before the duel, and the arena settled it the
   same way. Nobody at Kibble picks a winner: the contract pays out only on these signatures. */

/** The rule the arena pinned this duel to, in a sentence (transcripts carry it from 3 Nov). */
const RULE_LINE: Record<number, string> = {
  3: "Played under rule 3: both right plays a harder riddle, up to three rounds; both wrong is a draw.",
  4: "Played under rule 4: each pet answers as its personality, and a tied round (both right or both wrong) plays another, up to three; three ties are a draw.",
  5: "Played under rule 5: each pet answers as its personality, in a mood each round's seed gives it (never the same for both); a tied round plays another, up to three; three ties are a draw.",
  7: "Played under rule 7: as rule 5, but three tied rounds go to an estimate round: each pet answers its own distance question, drawn on chain, and the contract reads both numbers and gives it to the proportionally closer one, with no judge. The same error, or no number from either, is a draw.",
};

type Line = { key: string; label: string; value: string; href?: string; call?: Call; pin?: (p: Pins) => Pin | undefined };
const view = arenaView;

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
    if (r.draw) lines.push({ key: `riddle-${r.round}`, label: `${tag}Riddle`, value: `#${r.draw.index + 1} of ${r.draw.size}, block seed ${short(r.draw.seed, 4)}`, href: `/duel/${duelId}/proof#riddle-${r.round}` });
    lines.push({ key: `a-${r.round}`, label: `${tag}${names.a}'s answer`, value: `sig ${short(r.answers.a.signature)}`, call: r.answers.a, pin: (p) => p.pet_a });
    lines.push({ key: `b-${r.round}`, label: `${tag}${names.b}'s answer`, value: `sig ${short(r.answers.b.signature)}`, call: r.answers.b, pin: (p) => p.pet_b });
    // each verdict's judge is the one whose model it asked (any two of the panel may rule, 1 Nov)
    const seat = (v: { model: string }) => ("judges" in r ? r.judges?.find((j) => j.model === v.model)?.judge ?? 0 : 0);
    for (const [k, v] of [r.verdict, r.panel?.verdict_2, r.panel?.verdict_3].entries()) {
      if (!v) continue;
      const j = seat(v) || k + 1;
      lines.push({ key: `j${j}-${r.round}`, label: `${tag}Judge ${j} · ${modelName(v.model)}`, value: `sig ${short(v.signature)}`, call: v, pin: (p) => (p.judges?.length ? p.judges.find((x) => x.model === v.model) : p.referee) });
    }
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
      // the riddle draws, checked for real here: the pool rebuilds the root the arena locked and its seed picks this riddle
      const shown = rounds.filter((r) => r.draw).map((r) => ({ round: r.round, text: ("riddle" in r && r.riddle ? (r.riddle as { text: string }).text : s.riddle.text), ...("correct" in r && r.correct ? { correct: r.correct as { a: boolean; b: boolean } } : {}) }));
      const draws = shown.length ? await checkDraws(duelId, shown, "", (pins.rule ?? 1) >= 4).catch(() => shown.map((x) => ({ round: x.round, ok: false, why: "the draw could not be checked right now" }))) : [];
      for (const d of draws) out[`riddle-${d.round}`] = { ok: d.ok, why: d.why };
      const hw = proof?.hardware ?? [];
      const passed = hw.filter((h) => h.verified === true).length;
      const failedHw = hw.filter((h) => h.verified === false).length;
      // a machine that has rotated out since the duel (verified: null) can't be re-checked now; that isn't a failure
      const rotatedHw = hw.length - passed - failedHw;
      out.hardware = hw.length ? { ok: failedHw === 0 && passed > 0, why: `${passed} of ${hw.length} signing enclaves pass the hardware attestation (Intel TDX and NVIDIA)${rotatedHw ? `; ${rotatedHw} ha${rotatedHw === 1 ? "s" : "ve"} rotated out since and can't be re-checked now` : ""}: Kibble's server check, the one line not run in your browser` } : { ok: false, why: "the hardware check could not be fetched right now" };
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
          {href && (ext ? <a href={href} target="_blank" rel="noreferrer">See it on NearBlocks ↗</a> : <a href={href}>{lines.find((l) => l.key === k)?.call ? "See this step and its signature →" : "See how this was proved →"}</a>)}
        </div>
      )}
    </div>
  );

  return (
    <section className="sp-card sp-receipt" aria-labelledby="sp-rc-title">
      <div className="sp-rc-head">
        <span id="sp-rc-title" className="sp-rc-title">Duel #{duelId} · fair-play receipt</span>
        <span className="sp-rc-sub">Nobody at Kibble, and no owner, picks the winner. Each pet answers alone in a sealed NEAR AI enclave, {!s.rounds?.length && !s.decision ? "a referee model reads both answers and picks the winner" : "judge models say only whether each answer is right"}, and arena.kibble.near pays out only when every signature checks.{RULE_LINE[t.rule ?? 0] ? ` ${RULE_LINE[t.rule ?? 0]}` : ""}</span>
      </div>
      <div className="sp-rc-body">
        {lines.map((l) => row({ k: l.key, label: l.label, value: l.value, href: l.href ?? `/duel/${duelId}/proof#${l.key}` }))}
        {row({ k: "hardware", label: "Enclave hardware", value: `${new Set(lines.filter((l) => l.call).map((l) => l.call!.signing_address.toLowerCase())).size} enclaves`, href: `/duel/${duelId}/proof#hardware` })}
        {row({ k: "settled", label: "Paid by arena.kibble.near", value: t.tx ? `tx ${short(t.tx)}` : "on chain", href: t.tx ? `https://nearblocks.io/txns/${t.tx}` : `https://nearblocks.io/address/${ARENA}`, ext: true })}
      </div>
      <div className="sp-rc-foot">
        <span className="sp-rc-stamp">{checks ? (allOk ? `All ${signedCount} signatures and the riddle draws listed check against the arena` : "Something didn't check · see the ✗ lines") : "Change a line and its check fails"}</span>
        <div className="sp-rc-actions">
          <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={run} disabled={busy}>{busy ? "Checking on NEAR…" : checks ? "Check again" : "Check it in my browser"}</button>
          <a className="kb-btn kb-btn--secondary kb-btn--sm" href={`/duel/${duelId}/proof`}>How this duel was decided →</a>
          <a className="kb-btn kb-btn--ghost kb-btn--sm" href={`/api/duel/${duelId}/proof`} target="_blank" rel="noreferrer">Raw proof file ↗</a>
          <a className="kb-btn kb-btn--ghost kb-btn--sm" href={`https://nearblocks.io/address/${ARENA}`} target="_blank" rel="noreferrer">The arena contract ↗</a>
        </div>
        {err && <span className="sp-rc-err">{err}</span>}
        <span className="sp-rc-fine">Tap any line to see what it proves. The signatures and riddle draws are checked in your browser against NEAR itself; the hardware line is Kibble&apos;s server check. The arena clears a duel&apos;s record 30 days after it ends; to keep this proof, save the raw proof file before then.</span>
      </div>
    </section>
  );
}
