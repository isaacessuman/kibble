"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { arenaView, checkCall, checkDraws, modelName, pinFor, type Call, type Check, type DrawCheck, type Pins, type Role } from "@/lib/duel-proof-check";
import { tinted } from "@/lib/palette";

export type Step = {
  key: string;
  /** which section it sits in: before, round-N, payout, hardware */
  group: string;
  /** a riddle-draw step: its round, checked in the browser */
  draw?: number;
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

/* How a duel was decided (Isaac's pick 3 Nov, "the verdict seal"): the verdict first, a ring that fills as
   this browser checks every signature and riddle draw against the arena itself, then each part of the duel
   (before it, each round, the payout, the hardware) as a section that opens. A receipt line's #key opens its
   section at that step. */
type Pet = { id: string; species: string; palette?: string };
const GROUP_TITLE = (g: string) => (g === "before" ? "Before the duel" : g === "payout" ? "The payout" : g === "hardware" ? "The hardware" : `Round ${g.split("-")[1]}`);

export function ProofStory({ duelId, names, steps, signed, settled, note, pets, verdict, draws }: { duelId: number; names: { a: string; b: string }; steps: Step[]; signed: boolean; settled: boolean; note: string | null; pets: { a: Pet; b: Pet }; verdict: { winner: "a" | "b" | "draw" | null; reason: string | null }; draws: Array<{ round: number; text: string; correct?: { a: boolean; b: boolean } }> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [groupsOpen, setGroupsOpen] = useState<Record<string, boolean>>({});
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [drawChecks, setDrawChecks] = useState<Record<number, DrawCheck>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const ran = useRef(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    let k = "";
    try { k = decodeURIComponent(window.location.hash.slice(1)); } catch { k = ""; }
    const st = steps.find((x) => x.key === k);
    if (st) {
      setOpen(k);
      setGroupsOpen((g) => ({ ...g, [st.group]: true }));
      requestAnimationFrame(() => document.getElementById(k)?.scrollIntoView({ block: "center" }));
    }
  }, [steps]);

  const signedSteps = steps.filter((x) => x.call && x.role);
  const total = signedSteps.length + draws.length;
  const run = async () => {
    setBusy(true); setErr(null); setChecks({}); setDrawChecks({});
    try {
      const pins = await arenaView<Pins>("duel_signers", { duel_id: duelId });
      if (!pins) throw new Error("The arena has no pinned keys for this duel.");
      for (const st of signedSteps) {
        const c = await checkCall(st.call!, pinFor(pins, st.role!)).catch((e: unknown) => ({ ok: false, why: e instanceof Error ? e.message : "could not check" }));
        setChecks((x) => ({ ...x, [st.key]: c }));
      }
      if (draws.length) {
        const ds = await checkDraws(duelId, draws, "", (pins.rule ?? 1) >= 4).catch((e: unknown) => draws.map((d) => ({ round: d.round, ok: false, why: e instanceof Error ? e.message : "could not check" })));
        setDrawChecks(Object.fromEntries(ds.map((d) => [d.round, d])));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach NEAR right now.");
    } finally {
      setBusy(false);
    }
  };
  // a played, signed duel checks itself on arrival: the ring fills as each signature and draw is checked
  useEffect(() => { if (signed && settled && !ran.current) { ran.current = true; void run(); } }, [signed, settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = Object.keys(checks).length + Object.keys(drawChecks).length;
  const failed = Object.values(checks).filter((c) => !c.ok).length + Object.values(drawChecks).filter((c) => !c.ok).length;
  const finished = total > 0 && done >= total && !busy;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const time = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const W = verdict.winner === "a" ? names.a : verdict.winner === "b" ? names.b : null;
  const headline = !settled ? `Duel #${duelId} isn't decided yet` : W ? `${W} won duel #${duelId}` : verdict.winner === "draw" ? `Duel #${duelId} was a draw` : `Duel #${duelId}`;
  const groups = Array.from(new Set(steps.map((x) => x.group)));
  const drawOk = draws.length > 0 && draws.every((d) => drawChecks[d.round]?.ok);
  const sigOk = signedSteps.length > 0 && signedSteps.every((x) => checks[x.key]?.ok);
  const chip = (label: string, ok: boolean | null) => <span className={`pf-chip ${ok === true ? "ok" : ok === false ? "bad" : ""}`}>{ok === true ? "✓" : ok === false ? "✗" : "…"} {label}</span>;

  return (
    <main className="sp">
      <div className="sp-wrap pf">
        <section className="pf-verdict-card" aria-labelledby="pf-h">
          <div className="pf-pets">
            {(["a", "b"] as const).map((k) => (
              <a key={k} href={`/pet/${pets[k].id}`} className={`pf-pet ${verdict.winner === k ? "is-win" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={tinted(`/pets/${pets[k].species}-fed.webp`, pets[k].species, pets[k].palette)} alt="" width={96} height={96} />
                <b>{names[k]}</b>{verdict.winner === k && <span>winner</span>}
              </a>
            ))}
          </div>
          <div className="pf-verdict-text">
            <span className="sp-label sp-label--hot">How this duel was decided</span>
            <h1 id="pf-h" className="sp-h1">{headline}</h1>
            {verdict.reason && settled && <p className="pf-lede">{verdict.reason}</p>}
            <p className="pf-lede">Nobody at Kibble, and no owner, picks the winner. Your browser checks each signature against the keys the arena pinned, and each riddle draw of rounds 1 to 3 against the seed and pool the arena holds, straight from NEAR.</p>
            {note && <p className="pf-lede pf-note">{note}</p>}
            {signed && <div className="pf-chips">{draws.length > 0 && chip("riddles drawn on chain", finished || drawOk ? drawOk : null)}{chip("answers and rulings signed in enclaves", finished || sigOk ? sigOk : null)}{settled && chip("settled on arena.kibble.near", true)}</div>}
          </div>
          {signed && (
            <div className="pf-ring-wrap">
              <div className={`pf-ring ${finished ? (failed ? "bad" : "ok") : ""}`} style={{ ["--p" as string]: `${pct}%` }} role="img" aria-label={`${done} of ${total} checked${failed ? `, ${failed} failed` : ""}`}>
                <div><b>{done}/{total}</b><span>{finished ? (failed ? `${failed} didn't check` : "checked in your browser") : busy ? "checking on NEAR…" : "not checked yet"}</span></div>
              </div>
              <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => void run()} disabled={busy}>{busy ? "Checking…" : done ? "Check again" : "Check it in my browser"}</button>
              {err && <span className="pf-verdict bad" role="alert">{err}</span>}
              <p className="sr-only" aria-live="polite">{finished ? (failed ? `${failed} of ${total} did not check` : `All ${total} checks passed in your browser`) : ""}</p>
            </div>
          )}
        </section>

        <div className="pf-groups">
          {groups.map((g) => {
            const gs = steps.filter((x) => x.group === g);
            const isOpen = !!groupsOpen[g];
            const gChecks = gs.map((x) => (x.draw ? drawChecks[x.draw] : checks[x.key])).filter(Boolean) as Array<{ ok: boolean }>;
            const gWant = gs.filter((x) => (x.call && x.role) || x.draw).length;
            const ruling = gs.find((x) => x.key.startsWith("ruling-"))?.title.replace(/^Round \d+: /, "");
            return (
              <section key={g} className={`pf-group ${isOpen ? "is-open" : ""}`}>
                <button type="button" className="pf-group__head" aria-expanded={isOpen} onClick={() => setGroupsOpen((x) => ({ ...x, [g]: !isOpen }))}>
                  <b>{GROUP_TITLE(g)}{ruling ? `: ${ruling}` : ""}</b>
                  <span className="pf-group__meta">{gWant ? (gChecks.length < gWant ? `${gChecks.length}/${gWant} checked` : gChecks.every((c) => c.ok) ? `✓ ${gWant} checked` : `✗ ${gChecks.filter((c) => !c.ok).length} failed`) : `${gs.length} ${gs.length === 1 ? "step" : "steps"}`}</span>
                  <span className="pf-group__chev" aria-hidden="true">{isOpen ? "▴" : "▾"}</span>
                </button>
                {isOpen && (
                  <ol className="pf-steps">
                    {gs.map((st) => {
                      const c = st.draw ? drawChecks[st.draw] : checks[st.key];
                      const stOpen = open === st.key;
                      const expandable = !!(st.call || st.details?.length || st.links?.length);
                      return (
                        <li key={st.key} id={st.key} className={`pf-step ${stOpen ? "pf-step--open" : ""}`}>
                          <span className="pf-dot" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[st.icon]} /></svg></span>
                          <div className="pf-card">
                            <button type="button" className="pf-top" onClick={() => expandable && setOpen(stOpen ? null : st.key)} aria-expanded={expandable ? stOpen : undefined} disabled={!expandable}>
                              {st.at && mounted && <time className="pf-time" dateTime={new Date(st.at).toISOString()}>{time(st.at)}</time>}
                              <span className="pf-title">{c && <span className={`pf-mark ${c.ok ? "ok" : "bad"}`} aria-label={c.ok ? "checked" : "failed"}>{c.ok ? "✓" : "✗"}</span>}{st.title}</span>
                              {expandable && <span className="pf-more" aria-hidden="true">{stOpen ? "Hide" : "Proof"}</span>}
                            </button>
                            {st.quote && <blockquote className="pf-quote">“{st.quote}”</blockquote>}
                            <p className="pf-body">{st.body}</p>
                            {c && !stOpen && <p className={`pf-verdict ${c.ok ? "ok" : "bad"}`}>{c.ok ? "Checked in your browser: " : "Not verified: "}{c.why}.</p>}
                            {stOpen && (
                              <div className="pf-detail">
                                {c && <p className={`pf-verdict ${c.ok ? "ok" : "bad"}`}>{c.ok ? "Checked in your browser: " : "Not verified: "}{c.why}.</p>}
                                {st.call && (
                                  <dl className="pf-dl">
                                    <dt>Signed by</dt><dd>{modelName(st.call.model)} enclave · {st.call.signing_address}</dd>
                                    <dt>What it signed</dt><dd>{st.call.signed_text}</dd>
                                    <dt>Signature</dt><dd>{st.call.signature}</dd>
                                  </dl>
                                )}
                                {st.details && <dl className="pf-dl">{st.details.map(([k, v], i) => <Fragment key={`${i}-${k}`}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>}
                                {st.call && (
                                  <details className="pf-raw">
                                    <summary>The exact question and reply it signed</summary>
                                    <pre>{pretty(st.call.request_text)}</pre>
                                    <pre>{pretty(st.call.response_text)}</pre>
                                  </details>
                                )}
                                {st.links?.map((l) => <a key={l.href} className="pf-link" href={l.href} target="_blank" rel="noreferrer">{l.label} ↗</a>)}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            );
          })}
        </div>

        <footer className="pf-foot">
          <span className="pf-fine">The browser checks above cover each signature (the signed text is the model and the hashes of the exact question and reply kept, it recovers to the key the arena pinned for that role and model) and each riddle draw of rounds 1 to 3. The arena itself checked all of this, and the request bytes, before it paid; the payout transaction is on NearBlocks.</span>
          <a className="pf-link" href={`/api/duel/${duelId}/proof`} target="_blank" rel="noreferrer">The raw proof file, to check with your own tools ↗</a>
          <a className="pf-link" href="/prove?tab=duel">Prove another duel</a>
          <span className="pf-fine">{settled ? "Times: the chain's own clock for the challenge and each riddle draw, each enclave's own clock for its reply, and the payout as Kibble recorded it, seconds after it landed." : "This duel isn't finished, so there is nothing more to prove yet."}</span>
        </footer>
      </div>
    </main>
  );
}

/** A signed request or reply, indented for reading (shown as text: React escapes it). */
function pretty(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}
