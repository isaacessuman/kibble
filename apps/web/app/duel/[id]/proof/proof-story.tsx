"use client";

import { Fragment, useEffect, useState } from "react";
import { arenaView, checkCall, modelName, pinFor, type Call, type Check, type Pins, type Role } from "@/lib/duel-proof-check";

export type Step = {
  key: string;
  /** ms since 1970, or null when the chain doesn't keep a time for it */
  at: number | null;
  icon: "flag" | "lock" | "dice" | "scale" | "coin" | "chip";
  title: string;
  quote?: string;
  body: string;
  details?: Array<[string, string]>;
  links?: Array<{ href: string; label: string; ext?: boolean }>;
  call?: Call;
  role?: Role;
};

const ICON: Record<Step["icon"], string> = {
  flag: "M5 21V4m0 0h11l-2 4 2 4H5",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v10H6z",
  dice: "M5 5h14v14H5zM9 9h.01M15 15h.01M15 9h.01M9 15h.01",
  scale: "M12 4v16M6 8h12M6 8l-3 7h6zM18 8l-3 7h6z",
  coin: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 12h6M12 9v6",
  chip: "M8 8h8v8H8zM4 10h4M4 14h4M16 10h4M16 14h4M10 4v4M14 4v4M10 16v4M14 16v4",
};

/* The duel as a story: each step with what proves it, opened at the step a receipt line points to (#key),
   and one button that checks every signature again in this browser against the arena itself. */
export function ProofStory({ duelId, names, steps, signed, settled, note }: { duelId: number; names: { a: string; b: string }; steps: Step[]; signed: boolean; settled: boolean; note: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Check> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // times show in the visitor's own time zone, so only once in the browser (the server's would differ)
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    let k = "";
    try { k = decodeURIComponent(window.location.hash.slice(1)); } catch { k = ""; } // a malformed #… is just ignored
    if (k && steps.some((s) => s.key === k)) {
      setOpen(k);
      requestAnimationFrame(() => document.getElementById(k)?.scrollIntoView({ block: "center" }));
    }
  }, [steps]);

  const signedSteps = steps.filter((s) => s.call && s.role);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const pins = await arenaView<Pins>("duel_signers", { duel_id: duelId });
      if (!pins) throw new Error("The arena has no pinned keys for this duel.");
      const out: Record<string, Check> = {};
      for (const s of signedSteps) out[s.key] = await checkCall(s.call!, pinFor(pins, s.role!)).catch((e: unknown) => ({ ok: false, why: e instanceof Error ? e.message : "could not check" }));
      setChecks(out);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach NEAR right now.");
    } finally {
      setBusy(false);
    }
  };
  const allOk = checks && Object.values(checks).every((c) => c.ok);
  const time = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const checker = signed && (
    <div className="pf-check">
      <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={run} disabled={busy}>{busy ? "Checking on NEAR…" : checks ? "Check again" : `Check all ${signedSteps.length} signatures in my browser`}</button>
      {checks && <span className={`pf-verdict ${allOk ? "ok" : "bad"}`}>{allOk ? `All ${signedSteps.length} signatures check against the keys the arena pinned. Nothing was changed.` : "Something didn't check: see the ✗ steps."}</span>}
      {err && <span className="pf-verdict bad">{err}</span>}
    </div>
  );

  return (
    <main className="sp">
      <div className="sp-wrap pf">
        <header className="pf-head">
          <span className="sp-label sp-label--hot">Duel #{duelId} · {names.a} vs {names.b}</span>
          <h1 className="sp-h1">How this duel was decided</h1>
          <p className="pf-lede">Nobody at Kibble, and no owner, picks the winner. Each step below says what happened and what proves it. Open a step to see its signature; the button checks them all again in your browser, against NEAR itself.</p>
          {note && <p className="pf-lede">{note}</p>}
          {checker}
        </header>

        <ol className="pf-steps">
          {steps.map((s) => {
            const c = checks?.[s.key];
            const isOpen = open === s.key;
            const expandable = !!(s.call || s.details?.length || s.links?.length);
            return (
              <li key={s.key} id={s.key} className={`pf-step ${isOpen ? "pf-step--open" : ""}`}>
                <span className="pf-dot" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[s.icon]} /></svg></span>
                <div className="pf-card">
                  <button type="button" className="pf-top" onClick={() => expandable && setOpen(isOpen ? null : s.key)} aria-expanded={expandable ? isOpen : undefined} disabled={!expandable}>
                    {s.at && mounted && <time className="pf-time" dateTime={new Date(s.at).toISOString()}>{time(s.at)}</time>}
                    <span className="pf-title">{c && <span className={`pf-mark ${c.ok ? "ok" : "bad"}`}>{c.ok ? "✓" : "✗"}</span>}{s.title}</span>
                    {expandable && <span className="pf-more" aria-hidden="true">{isOpen ? "Hide" : "Proof"}</span>}
                  </button>
                  {s.quote && <blockquote className="pf-quote">“{s.quote}”</blockquote>}
                  <p className="pf-body">{s.body}</p>
                  {isOpen && (
                    <div className="pf-detail">
                      {c && <p className={`pf-verdict ${c.ok ? "ok" : "bad"}`}>{c.ok ? "Checked in your browser: " : "Not verified: "}{c.why}.</p>}
                      {s.call && (
                        <dl className="pf-dl">
                          <dt>Signed by</dt><dd>{modelName(s.call.model)} enclave · {s.call.signing_address}</dd>
                          <dt>What it signed</dt><dd>{s.call.signed_text}</dd>
                          <dt>Signature</dt><dd>{s.call.signature}</dd>
                        </dl>
                      )}
                      {s.details && <dl className="pf-dl">{s.details.map(([k, v], i) => <Fragment key={`${i}-${k}`}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>}
                      {s.call && (
                        <details className="pf-raw">
                          <summary>The exact question and reply it signed</summary>
                          <pre>{pretty(s.call.request_text)}</pre>
                          <pre>{pretty(s.call.response_text)}</pre>
                        </details>
                      )}
                      {s.links?.map((l) => <a key={l.href} className="pf-link" href={l.href} target="_blank" rel="noreferrer">{l.label} ↗</a>)}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <footer className="pf-foot">
          {checker}
          <a className="pf-link" href={`/api/duel/${duelId}/proof`} target="_blank" rel="noreferrer">The raw proof file, to check with your own tools ↗</a>
          <span className="pf-fine">{settled ? "Times: the chain's own clock for the challenge and each riddle draw, each enclave's own clock for its reply, and the payout as Kibble recorded it, seconds after it landed (the exact block is on NearBlocks)." : "This duel isn't finished, so there is nothing more to prove yet."}</span>
        </footer>
      </div>
    </main>
  );
}

/** A signed request or reply, indented for reading (shown as text: React escapes it). */
function pretty(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}
