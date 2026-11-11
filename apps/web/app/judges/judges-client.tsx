"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BriefLine } from "./brief";
import { Badge, Button } from "@/components/kibble";

export type Cost = "free" | "wallet" | "funds";
export type Stop = {
  n: number;
  chapter: 0 | 1 | 2;
  title: string;
  short: string;
  why?: string;
  do: string;
  check: string;
  href: string;
  cta: string;
  live?: string;
  tone?: "money" | "private" | "chain" | "rare" | "warn" | "neutral";
  cost: Cost;
  costNote?: string;
  tracks: string[];
};
export type Track = { key: string; label: string; icon: string; claim: string; where?: string; brief?: BriefLine[]; repo?: string };
const STATUS = { yes: "Yes", partly: "Partly", no: "Not yet" } as const;

/** The picked track's brief, line by line (Isaac's pick A, 10 Nov). */
function Brief({ track }: { track: Track | undefined }) {
  if (!track?.brief?.length) return <p className="small muted jd-brief__hint">Pick a track to see its brief, line by line, with what answers each line and where to check it.</p>;
  const href = (h: string) => (h.startsWith("repo:") ? `${track.repo}/blob/main/${h.slice(5)}` : h);
  return (
    <div className="jd-brief">
      <h3 className="jd-brief__title">The brief, line by line</h3>
      <ul className="jd-brief__list">
        {track.brief.map((b) => (
          <li key={b.line} className={`jd-brief__row is-${b.status}`}>
            <span className={`jd-brief__pill is-${b.status}`}>{STATUS[b.status]}</span>
            <div className="jd-brief__body">
              <b>&ldquo;{b.line}&rdquo;</b>
              <span className="small">{b.answer}</span>
              {b.proof.length > 0 && (
                <span className="jd-brief__proof small">
                  {b.proof.map((p) => {
                    const h = href(p.href);
                    return <a key={p.label} href={h} {...(h.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{p.label} ↗</a>;
                  })}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const CHAPTERS = ["Meet a pet", "Watch it live", "Own it, check it"] as const;
const COST: Record<Cost, string> = { free: "Free, no wallet", wallet: "Needs a wallet", funds: "Needs real funds" };
const DONE_KEY = "kb-judges-done";
const AT_KEY = "kb-judges-at";

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private window: the tour still works, it just won't remember */
  }
}

/* The tracks and the tour. Pick a prize track and the stops that prove it light up; the tour is a
   rail of every stop in three chapters with ticks this browser remembers, and one stop at a time. */
export function JudgesTour({ stops, tracks }: { stops: Stop[]; tracks: Track[] }) {
  const [track, setTrack] = useState<string | null>(null);
  const [at, setAt] = useState(1);
  const [done, setDone] = useState<number[]>([]);
  const [all, setAll] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const total = stops.length;

  useEffect(() => {
    // whatever is stored is checked: a tampered or old value must not break the page
    const kept = load<unknown>(DONE_KEY, []);
    setDone(Array.isArray(kept) ? kept.filter((n): n is number => typeof n === "number" && n >= 1 && n <= total) : []);
    const fromHash = () => { const h = /^#stop-(\d{1,2})$/.exec(location.hash); const n = h ? Number(h[1]) : NaN; return n >= 1 && n <= total ? n : null; };
    const savedAt = Number(load<unknown>(AT_KEY, 1));
    const linked = fromHash();
    const want = linked ?? (savedAt >= 1 && savedAt <= total ? savedAt : 1);
    setAt(want);
    // a link to a stop opens the tour there, scrolled into view (the browser can't: the card is drawn after load)
    if (linked) requestAnimationFrame(() => document.getElementById("stops")?.scrollIntoView({ block: "start" }));
    const onHash = () => { const n = fromHash(); if (n) { setAll(false); setAt(n); requestAnimationFrame(() => document.getElementById("stops")?.scrollIntoView({ behavior: "smooth", block: "start" })); } };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [total]);

  const lit = useMemo(() => new Set(track ? stops.filter((s) => s.tracks.includes(track)).map((s) => s.n) : []), [track, stops]);
  const cur = stops.find((s) => s.n === at) ?? stops[0];
  const picked = tracks.find((t) => t.key === track);

  const go = (n: number, focus = true) => {
    setAt(n);
    save(AT_KEY, n);
    if (focus) requestAnimationFrame(() => cardRef.current?.focus({ preventScroll: false }));
  };
  const toggle = (n: number) => {
    const next = done.includes(n) ? done.filter((d) => d !== n) : [...done, n].sort((a, b) => a - b);
    setDone(next);
    save(DONE_KEY, next);
  };
  const markAndNext = () => {
    if (!done.includes(cur.n)) toggle(cur.n);
    if (cur.n < total) go(cur.n + 1);
  };

  return (
    <>
      <section className="jd-tracks" aria-labelledby="jd-tracks-h">
        <div className="jd-sec-head">
          <h2 id="jd-tracks-h" className="display-md">Pick your track</h2>
          <span className="small muted">One submission, six tracks. Pick one and the stops that prove it light up.</span>
        </div>
        <div className="jd-tracks__grid" role="group" aria-label="Prize tracks">
          {tracks.map((t) => (
            <button key={t.key} type="button" className="jd-trk" aria-pressed={track === t.key} onClick={() => setTrack(track === t.key ? null : t.key)}>
              <span className="jd-trk__icon" aria-hidden="true">{t.icon}</span>
              <span className="jd-trk__label">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="jd-lights">
          <ol className="jd-lights__row" aria-label={picked ? `Stops for ${picked.label}` : "All stops"}>
            {stops.map((s) => (
              <li key={s.n}>
                <a href={`#stop-${s.n}`} className={`jd-light${lit.has(s.n) ? " is-lit" : ""}${track && !lit.has(s.n) ? " is-dim" : ""}`} onClick={(e) => { e.preventDefault(); go(s.n, !all); requestAnimationFrame(() => document.getElementById(all ? `stop-${s.n}` : "stops")?.scrollIntoView({ behavior: "smooth", block: "start" })); }} aria-label={`Stop ${s.n}: ${s.title}${lit.has(s.n) ? " (proves this track)" : ""}`}>{s.n}</a>
              </li>
            ))}
          </ol>
          <p className="small jd-lights__claim" aria-live="polite">
            {picked ? <><b>{picked.label}.</b> {picked.claim}{picked.where ? <> Also: {picked.where}.</> : null}</> : "Each stop has one thing to do and one thing to check. Pick a track to light the stops that answer its brief."}
          </p>
          <Brief track={picked} />
        </div>
      </section>

      <section id="stops" className="jd-tour" aria-labelledby="jd-tour-h">
        <div className="jd-sec-head">
          <h2 id="jd-tour-h" className="display-md">The tour</h2>
          <button type="button" className="jd-linkbtn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Back to one stop at a time" : "Show every stop on one page"}</button>
        </div>
        {all ? (
          <ol className="jd-all">
            {stops.map((s) => (
              <li key={s.n} id={`stop-${s.n}`}><StopCard s={s} total={total} done={done.includes(s.n)} onToggle={() => toggle(s.n)} open /></li>
            ))}
          </ol>
        ) : (
          <div className="jd-tour__grid">
            <nav className="jd-rail" aria-label="Tour stops">
              <div className="jd-rail__progress">
                <span className="small"><b>Done {done.length} of {total}</b></span>
                <span className="jd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done.length} aria-label="Stops done"><span style={{ width: `${(done.length / total) * 100}%` }} /></span>
              </div>
              {CHAPTERS.map((c, ci) => (
                <div key={c} className="jd-rail__chapter">
                  <span className="jd-rail__ch label">{c}</span>
                  <ol className="jd-rail__list">
                    {stops.filter((s) => s.chapter === ci).map((s) => (
                      <li key={s.n}>
                        <button type="button" className={`jd-rail__item${s.n === at ? " is-on" : ""}${track && !lit.has(s.n) ? " is-dim" : ""}${lit.has(s.n) ? " is-lit" : ""}`} aria-current={s.n === at ? "step" : undefined} onClick={() => go(s.n)}>
                          <span className="jd-rail__n" aria-hidden="true">{s.n}</span>
                          <span className="jd-rail__t">{s.title}</span>
                          <span className={`jd-tick${done.includes(s.n) ? " is-done" : ""}`} aria-label={done.includes(s.n) ? "done" : "not done"}>{done.includes(s.n) ? "✓" : ""}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
              {done.length > 0 && <button type="button" className="jd-linkbtn small" onClick={() => { setDone([]); save(DONE_KEY, []); }}>Clear my ticks</button>}
            </nav>
            <div className="jd-tour__main">
              <div ref={cardRef} tabIndex={-1} className="jd-tour__focus" id={`stop-${cur.n}`} aria-live="polite">
                <StopCard s={cur} total={total} done={done.includes(cur.n)} onToggle={() => toggle(cur.n)} />
              </div>
              <div className="jd-tour__nav">
                {cur.n > 1 ? <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => go(cur.n - 1)}>← Stop {cur.n - 1}</button> : <span />}
                <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={markAndNext}>{cur.n < total ? `Done, next: stop ${cur.n + 1}` : done.includes(cur.n) ? "All done" : "Mark the last stop done"}</button>
              </div>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function StopCard({ s, total, done, onToggle, open = false }: { s: Stop; total: number; done: boolean; onToggle: () => void; open?: boolean }) {
  return (
    <article className="jd-card">
      <div className="jd-card__top">
        <span className="jd-card__eyebrow label">Stop {s.n} of {total} · {CHAPTERS[s.chapter]}</span>
        <label className="jd-card__done small"><input type="checkbox" checked={done} onChange={onToggle} /> Done</label>
      </div>
      <h3 className="jd-card__title">{s.title}</h3>
      <div className="jd-card__chips">
        {s.live && <Badge tone={s.tone ?? "neutral"}>{s.live}</Badge>}
        <span className={`jd-cost jd-cost--${s.cost}`}>{COST[s.cost]}{s.costNote ? ` · ${s.costNote}` : ""}</span>
      </div>
      <p className="jd-card__short">{s.short}</p>
      <div className="jd-card__grid">
        <p><b>Do</b> {s.do}</p>
        <p><b>Check</b> {s.check}</p>
      </div>
      {s.why && (
        <details className="jd-card__why" open={open || undefined}>
          <summary>Why it matters</summary>
          <p className="small muted">{s.why}</p>
        </details>
      )}
      <div className="jd-card__cta">
        {s.href.startsWith("#") ? <a href={s.href} className="kb-btn kb-btn--secondary kb-btn--sm">{s.cta}</a> : <Button href={s.href} size="sm">{s.cta}</Button>}
      </div>
    </article>
  );
}
