"use client";
import { useEffect, useRef, useState } from "react";
import type { LotteryPetCard } from "@/lib/lottery-view";

/* The draw, as people watch it (Isaac, 4 Nov): a clay wheel of the week's real pets on the town stage. Before
   the draw it idles; at the draw time it spins while NEAR makes the block; once the chain has the result it
   slows onto the drawn pet and the confetti falls. The wheel never decides anything: it only turns to the
   place the block's seed already picked (`index`), and says so. */

export type Spin = "idle" | "spinning" | "landing" | "landed";

/** The frame art (public/lottery/wheel-rim.webp, 1024²): its opening is a circle at (509, 467), radius 311. */
const CX = 509, CY = 467, R = 318;
const FILLS = ["#f3e3f7", "#dcf3e8", "#fbeed0", "#fde0d8", "#dceaf8", "#f6ead9", "#e8e2f8", "#e2f1da"];

export function ClayWheel({ ids, pets, index, spin, onLanded }: { ids: string[]; pets: Record<string, LotteryPetCard>; index: number | null; spin: Spin; onLanded?: () => void }) {
  const n = Math.max(ids.length, 1);
  const slice = 360 / n;
  const g = useRef<SVGGElement>(null);
  const st = useRef({ angle: 0, v: 8, last: 0, land: null as null | { from: number; to: number; t0: number; d: number } });
  const landed = useRef(onLanded);
  landed.current = onLanded;

  useEffect(() => {
    const s = st.current;
    // where the drawn slice sits under the pointer (at the top): the wheel turned so its middle is at 0°
    const rest = index === null ? 0 : -(index * slice + slice / 2);
    if (spin === "landed") { s.angle = rest; s.land = null; s.v = 0; }
    if (spin === "landing" && index !== null) {
      const v0 = Math.max(s.v, 240);
      // at least two more full turns, ending exactly at the drawn slice
      let to = rest;
      while (to < s.angle + 720) to += 360;
      const d = Math.min(9000, Math.max(4500, ((to - s.angle) * 3 * 1000) / v0));
      s.land = { from: s.angle, to, t0: performance.now(), d };
    }
    if (spin === "idle") { s.v = 8; s.land = null; }
    if (spin === "spinning") { s.land = null; }
    let raf = 0;
    const tick = (t: number) => {
      const dt = s.last ? Math.min(0.05, (t - s.last) / 1000) : 0;
      s.last = t;
      if (s.land) {
        const k = Math.min(1, (t - s.land.t0) / s.land.d);
        s.angle = s.land.from + (s.land.to - s.land.from) * (1 - Math.pow(1 - k, 3));
        if (k >= 1) { s.land = null; s.v = 0; landed.current?.(); }
      } else if (spin === "spinning") {
        s.v = Math.min(560, s.v + 400 * dt);
        s.angle += s.v * dt;
      } else if (spin === "idle") {
        s.angle += s.v * dt;
      }
      if (g.current) g.current.style.transform = `rotate(${s.angle}deg)`;
      if (spin !== "landed" || s.land) raf = requestAnimationFrame(tick);
    };
    // reduced motion: the wheel never turns; it stands still, then shows the drawn pet at once
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (spin === "landing" || spin === "landed") { s.angle = rest; s.land = null; }
      if (g.current) g.current.style.transform = `rotate(${s.angle}deg)`;
      if (spin === "landing") landed.current?.();
      return;
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spin, index, slice]);

  const pt = (deg: number, r: number) => [CX + r * Math.sin((deg * Math.PI) / 180), CY - r * Math.cos((deg * Math.PI) / 180)];
  const face = n <= 18;
  return (
    <div className="lt-cw" aria-hidden="true">
      <svg viewBox="0 0 1024 1024" className="lt-cw__svg">
        <g ref={g} style={{ transformOrigin: `${CX}px ${CY}px` }}>
          {ids.map((id, i) => {
            const a0 = i * slice, a1 = (i + 1) * slice, mid = a0 + slice / 2;
            const [x1, y1] = pt(a0, R), [x2, y2] = pt(a1, R);
            const [fx, fy] = pt(mid, R * 0.66), [tx, ty] = pt(mid, R * 0.36);
            const size = Math.min(150, (2 * Math.PI * R * 0.66) / n * 0.82);
            const p = pets[id];
            return (
              <g key={id}>
                <path d={n === 1 ? `M${CX} ${CY - R} A${R} ${R} 0 1 1 ${CX - 0.01} ${CY - R} Z` : `M${CX} ${CY} L${x1} ${y1} A${R} ${R} 0 ${slice > 180 ? 1 : 0} 1 ${x2} ${y2} Z`} fill={FILLS[i % FILLS.length]} stroke="#fffaf2" strokeWidth="6" />
                {face && p?.img && <image href={p.img} x={fx - size / 2} y={fy - size / 2} width={size} height={size} transform={`rotate(${mid} ${fx} ${fy})`} />}
                {n <= 24 && <text x={tx} y={ty} textAnchor="middle" dominantBaseline="middle" fontSize={n > 12 ? 22 : 30} fontWeight={800} fill="#3b2f52" transform={`rotate(${mid - 90} ${tx} ${ty})`}>{(p?.name ?? `#${id}`).slice(0, 10)}</text>}
              </g>
            );
          })}
          <circle cx={CX} cy={CY} r="58" fill="#f2b84b" stroke="#fffaf2" strokeWidth="8" />
          <text x={CX} y={CY + 4} textAnchor="middle" dominantBaseline="middle" fontSize="54">🐾</text>
        </g>
      </svg>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lt-cw__rim" src="/lottery/wheel-rim.webp" alt="" width={1024} height={1024} />
    </div>
  );
}

/** Confetti, once: a few dozen clay-coloured flakes falling over the stage. */
export function Confetti({ run }: { run: number }) {
  const [bits, setBits] = useState<Array<{ l: number; d: number; c: string; r: number; s: number }>>([]);
  useEffect(() => {
    if (!run || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#f08a3c", "#b9a3e3", "#7fcfa8", "#f2b84b", "#f39a9a", "#8ec5ee"];
    setBits(Array.from({ length: 60 }, () => ({ l: Math.random() * 100, d: Math.random() * 0.8, c: colors[Math.floor(Math.random() * colors.length)], r: Math.random() * 360, s: 0.7 + Math.random() * 0.8 })));
    const t = setTimeout(() => setBits([]), 4200);
    return () => clearTimeout(t);
  }, [run]);
  if (!bits.length) return null;
  return <div className="lt-confetti" aria-hidden="true">{bits.map((b, i) => <i key={`${run}-${i}`} style={{ left: `${b.l}%`, animationDelay: `${b.d}s`, background: b.c, transform: `rotate(${b.r}deg) scale(${b.s})` }} />)}</div>;
}
