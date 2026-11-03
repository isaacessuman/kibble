"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

/* The interactive parts of How it works (design B, Isaac 3 Nov): the day on the dial, the anatomy card, the
   harbour map with its legend, and the answers. Every number arrives as a prop from the server page, which
   reads it from lib/guide-facts.ts or a contract's live config. */

export type Moment = { key: string; time: string; label: string; icon: string; tone: string; title: string; text: string; chips: string[]; href: string; cta: string; img: string; machinery: Array<{ who: string; what: string }> };

/** Arrow keys move along a row of radio-like buttons, as a radiogroup should. */
function arrows(e: KeyboardEvent, i: number, n: number, go: (i: number) => void) {
  const k = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (e.key === "Home") { e.preventDefault(); go(0); } else if (e.key === "End") { e.preventDefault(); go(n - 1); } else if (k) { e.preventDefault(); go((i + k + n) % n); }
}

export function DayDial({ moments, initial = 1 }: { moments: Moment[]; initial?: number }) {
  const [on, setOn] = useState(initial);
  const [machine, setMachine] = useState(false);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const go = (i: number) => { setOn(i); refs.current[i]?.focus(); refs.current[i]?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); };
  const m = moments[on];
  // the beads sit on an arc: x across, y following a gentle curve that peaks mid-afternoon
  const pos = (i: number) => { const t = moments.length === 1 ? 0.5 : i / (moments.length - 1); return { left: `${6 + t * 88}%`, top: `${62 - Math.sin(Math.PI * t) * 46}%` }; };
  return (
    <div className="g2-dial">
      <div className="g2-arc" role="radiogroup" aria-label="A day in a pet's life">
        <span className="g2-arc__sun" aria-hidden="true">☀️</span><span className="g2-arc__moon" aria-hidden="true">🌙</span>
        <svg className="g2-arc__path" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M6 25 Q50 -12 94 25" /></svg>
        {moments.map((x, i) => (
          <button key={x.key} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={i === on} tabIndex={i === on ? 0 : -1}
            className={`g2-bead is-${x.tone} ${i === on ? "is-on" : ""}`} style={pos(i)} onClick={() => setOn(i)} onKeyDown={(e) => arrows(e, i, moments.length, go)}>
            <span className="g2-clay" aria-hidden="true">{x.icon}</span><b>{x.label}</b><small>{x.time}</small>
          </button>
        ))}
      </div>
      <div className="g2-stage">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={m.img} className="g2-stage__art" src={m.img} srcSet={`${m.img.replace(".webp", "-sm.webp")} 720w, ${m.img} 1280w`} sizes="(max-width: 900px) 100vw, 60vw" alt="" width={1280} height={720} />
        <div className={`card g2-moment is-${m.tone}`} aria-live="polite">
          <span className="g2-moment__time"><span className="g2-clay g2-clay--xs" aria-hidden="true">{m.icon}</span>{m.time}</span>
          <h3>{m.title}</h3>
          <p>{m.text}</p>
          <ul className="g2-chips">{m.chips.map((c) => <li key={c}>{c}</li>)}</ul>
          <a className="kb-btn kb-btn--primary" href={m.href}>{m.cta}</a>
        </div>
      </div>
      <div className="g2-machine">
        <button type="button" className="g2-machine__toggle" aria-expanded={machine} onClick={() => setMachine(!machine)}>⚙️ {machine ? "Hide" : "Show"} the machinery</button>
        {machine && <ol className="g2-machine__flow">{m.machinery.map((s) => <li key={s.who + s.what}><b>{s.who}</b><span>{s.what}</span></li>)}</ol>}
      </div>
    </div>
  );
}

export type Callout = { key: string; label: string; value: string; icon: string; side: "l" | "r"; rows: Array<{ name: string; pct?: string; note?: string; swatch?: string; img?: string }>; foot: string };
export function Anatomy({ pet, callouts }: { pet: { name: string; img: string; href: string; caption: string }; callouts: Callout[] }) {
  const [open, setOpen] = useState(callouts[1]?.key ?? callouts[0].key);
  const c = callouts.find((x) => x.key === open)!;
  const btn = (x: Callout) => (
    <button key={x.key} type="button" aria-pressed={x.key === open} aria-controls="g2-odds" className={`g2-callout ${x.key === open ? "is-on" : ""}`} onClick={() => setOpen(x.key)}>
      <span className="g2-clay g2-clay--sm" aria-hidden="true">{x.icon}</span><span><b>{x.label}</b><small>{x.value}</small></span>
    </button>
  );
  return (
    <div className="g2-anatomy">
      <div className="card g2-passport">
        <div className="g2-passport__col">{callouts.filter((x) => x.side === "l").map(btn)}</div>
        <a className="g2-passport__pet" href={pet.href}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={pet.img} alt={`${pet.name}, a live pet on NEAR`} width={320} height={320} />
          <span>{pet.caption}</span>
        </a>
        <div className="g2-passport__col">{callouts.filter((x) => x.side === "r").map(btn)}</div>
      </div>
      <div className="card g2-odds" id="g2-odds">
        <h3>{c.label}</h3>
        <ul>{c.rows.map((r) => (
          <li key={r.name}>
            {r.img ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={r.img} alt="" width={40} height={40} /> : r.swatch ? <i style={{ background: r.swatch }} aria-hidden="true" /> : null}
            <b>{r.name}</b>{r.note && <span>{r.note}</span>}{r.pct && <em>{r.pct}</em>}
          </li>
        ))}</ul>
        <p className="small muted">{c.foot}</p>
      </div>
    </div>
  );
}

export type Pin = { id: string; n: number; name: string; icon: string; about: string; href: string; x: number; y: number };
export function MapLegend({ pins, map }: { pins: Pin[]; map: { src: string; w: number; h: number } }) {
  const [hot, setHot] = useState<string | null>(null);
  return (
    <div className="g2-map">
      <div className="g2-map__art">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={map.src} alt="The Kibble Harbour map" width={map.w} height={map.h} loading="lazy" />
        {pins.map((p) => <a key={p.id} href={p.href} className={`g2-pin ${hot === p.id ? "is-hot" : ""}`} style={{ left: `${(p.x / map.w) * 100}%`, top: `${(p.y / map.h) * 100}%` }} onMouseEnter={() => setHot(p.id)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(p.id)} onBlur={() => setHot(null)} aria-label={`${p.n}. ${p.name}`}>{p.n}</a>)}
      </div>
      <ol className="g2-legend">
        {pins.map((p) => (
          <li key={p.id} className={hot === p.id ? "is-hot" : ""} onMouseEnter={() => setHot(p.id)} onMouseLeave={() => setHot(null)}>
            <a href={p.href} onFocus={() => setHot(p.id)} onBlur={() => setHot(null)}><span className="g2-legend__n" aria-hidden="true">{p.n}</span><span><b>{p.icon} {p.name}</b><small>{p.about}</small></span></a>
          </li>
        ))}
      </ol>
    </div>
  );
}

export type QA = { id: string; topic: string; q: string; big?: string; bigLabel?: string; a: string[]; links: Array<{ label: string; href: string }> };
export function Answers({ qa, topics }: { qa: QA[]; topics: Array<{ key: string; icon: string }> }) {
  const [topic, setTopic] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(qa[0].id);
  // a link to /guide#q-<id> opens that answer
  useEffect(() => {
    // and scrolls to it: the browser can't, the answer is drawn after load
    const read = () => { const h = window.location.hash.replace(/^#q-/, ""); if (qa.some((x) => x.id === h)) { setSel(h); setTopic(null); setQ(""); requestAnimationFrame(() => document.getElementById("answers")?.scrollIntoView({ block: "start" })); } };
    read(); window.addEventListener("hashchange", read); return () => window.removeEventListener("hashchange", read);
  }, [qa]);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return qa.filter((x) => (!topic || x.topic === topic) && words.every((w) => (x.q + " " + x.a.join(" ")).toLowerCase().includes(w)));
  }, [qa, topic, q]);
  const cur = list.find((x) => x.id === sel) ?? list[0] ?? null;
  return (
    <div className="g2-answers">
      <div className="g2-answers__bar">
        <label className="g2-search"><span aria-hidden="true">🔎</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the answers" aria-label="Search the answers" /></label>
        <div className="g2-topics" role="group" aria-label="Topics">
          <button type="button" aria-pressed={topic === null} className={topic === null ? "is-on" : ""} onClick={() => setTopic(null)}>All</button>
          {topics.map((t) => <button key={t.key} type="button" aria-pressed={topic === t.key} className={topic === t.key ? "is-on" : ""} onClick={() => setTopic(topic === t.key ? null : t.key)}><span aria-hidden="true">{t.icon}</span> {t.key}</button>)}
        </div>
      </div>
      <div className="g2-answers__cols">
        <ul className="card g2-qlist">
          {list.length === 0 && <li className="small muted" style={{ padding: 12 }}>No answer matches that. Try fewer words.</li>}
          {list.map((x) => <li key={x.id}><button type="button" aria-current={cur?.id === x.id} className={cur?.id === x.id ? "is-on" : ""} onClick={() => setSel(x.id)}>{x.q}</button></li>)}
        </ul>
        {cur && (
          <article className="card g2-answer" id={`q-${cur.id}`} aria-live="polite">
            <span className="g2-answer__topic">{topics.find((t) => t.key === cur.topic)?.icon} {cur.topic}</span>
            <h3>{cur.q}</h3>
            {cur.big && <div className="g2-answer__big"><b>{cur.big}</b>{cur.bigLabel && <span>{cur.bigLabel}</span>}</div>}
            {cur.a.map((p) => <p key={p}>{p}</p>)}
            {cur.links.length > 0 && <div className="g2-answer__links">{cur.links.map((l) => <a key={l.href + l.label} href={l.href} target={l.href.startsWith("http") ? "_blank" : undefined} rel={l.href.startsWith("http") ? "noreferrer" : undefined}>{l.label} →</a>)}</div>}
          </article>
        )}
      </div>
    </div>
  );
}
