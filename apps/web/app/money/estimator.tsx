"use client";

import { useMemo, useState } from "react";
import { estimate, type EstimateIn, type Range } from "@/lib/earn-estimate";

/* The sliders card (Isaac's pick A, 12 Nov): every way on one card, each with a slider, and a year as a range
   from a bad run to a good one, split into what lands in your wallet and what lands in your pet's bowl. */
const f = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n) < 0.1 && n !== 0 ? Math.abs(n).toFixed(3) : Math.abs(n).toFixed(2)}`;
const range = (r: Range) => (Math.abs(r.high - r.low) < 0.0005 ? `${f(r.mid)} NEAR` : `${f(r.low)} to ${f(r.high)} NEAR`);

type Knob = { key: keyof EstimateIn; label: string; min: number; max: number; step: number; show: (v: number) => string; note?: string };
const GROUPS: Array<{ title: string; to: string; knobs: Knob[] }> = [
  { title: "Staking", to: "the safest", knobs: [
    { key: "wallet", label: "rNEAR from your wallet", min: 0, max: 100, step: 1, show: (v) => `${v} NEAR` },
    { key: "jar", label: "In its savings jar", min: 0, max: 50, step: 1, show: (v) => `${v} NEAR`, note: "from 1 NEAR" },
  ] },
  { title: "Riddle duels", to: "into its bowl", knobs: [
    { key: "duelsPerWeek", label: "Duels a week", min: 0, max: 30, step: 1, show: (v) => `${v}` },
    { key: "stake", label: "Stake", min: 0.01, max: 0.05, step: 0.01, show: (v) => `${v.toFixed(2)} NEAR` },
    { key: "duelWin", label: "It wins", min: 0.3, max: 0.8, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, note: "break-even is about 53%" },
  ] },
  { title: "Kibble Odds", to: "into your wallet", knobs: [
    { key: "betsPerWeek", label: "Bets a week", min: 0, max: 30, step: 1, show: (v) => `${v}` },
    { key: "betSize", label: "Each bet", min: 0.01, max: 1, step: 0.01, show: (v) => `${v.toFixed(2)} NEAR` },
    { key: "betWin", label: "You're right", min: 0.3, max: 0.8, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, note: "at even odds; a coin flip loses the fee" },
  ] },
  { title: "Breeding", to: "into its bowl", knobs: [
    { key: "studFee", label: "Your stud fee", min: 0, max: 1, step: 0.01, show: (v) => `${v.toFixed(2)} NEAR` },
    { key: "studsPerMonth", label: "Chosen a month", min: 0, max: 15, step: 1, show: (v) => `${v}`, note: "it rests 2 days after each" },
  ] },
  { title: "What it spends", to: "from its bowl", knobs: [
    { key: "thoughtsPerDay", label: "Thoughts a day", min: 0, max: 50, step: 1, show: (v) => `${v}` },
    { key: "level", label: "Its level", min: 1, max: 12, step: 1, show: (v) => `${v}`, note: "a bigger brain costs more a thought" },
  ] },
];

export function Estimator({ apy }: { apy: number | null }) {
  const [v, setV] = useState<EstimateIn>({ apy, wallet: 10, jar: 2, duelsPerWeek: 5, stake: 0.01, duelWin: 0.55, betsPerWeek: 2, betSize: 0.1, betWin: 0.55, studFee: 0, studsPerMonth: 0, thoughtsPerDay: 3, level: 3 });
  const e = useMemo(() => estimate(v), [v]);
  const week = (r: Range): Range => ({ low: r.low / 52, mid: r.mid / 52, high: r.high / 52 });
  const spent = e.lines.find((l) => l.id === "thoughts")!.year.mid;
  const earned: Range = { low: e.total.low - spent, mid: e.total.mid - spent, high: e.total.high - spent };
  return (
    <div className="mn-est">
      <div className="mn-est__knobs">
        {GROUPS.map((g) => (
          <fieldset key={g.title} className="mn-group">
            <legend><b>{g.title}</b> <span>{g.to}</span></legend>
            {g.knobs.map((k) => (
              <label key={k.key} className="mn-knob">
                <span className="mn-knob__label">{k.label}{k.note && <small>{k.note}</small>}</span>
                <input type="range" min={k.min} max={k.max} step={k.step} value={v[k.key] as number} onChange={(ev) => setV((s) => ({ ...s, [k.key]: Number(ev.target.value) }))} />
                <output className="mn-knob__val">{k.show(v[k.key] as number)}</output>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <aside className="mn-est__out" aria-live="polite">
        <span className="mn-eyebrow">A year, bad run to good run</span>
        <strong className={`mn-total${e.total.mid < 0 ? " is-down" : ""}`}>{range(e.total)}</strong>
        <span className="mn-week">About {range(week(e.total))} a week, after its thoughts</span>
        <dl className="mn-split">
          <div><dt>Earned</dt><dd className={earned.mid < 0 ? "is-down" : ""}>{range(earned)}</dd></div>
          <div><dt>Its thoughts</dt><dd className="is-down">{range({ low: spent, mid: spent, high: spent })}</dd></div>
        </dl>
        <dl className="mn-split">
          <div><dt>Your wallet</dt><dd>{range(e.wallet)}</dd></div>
          <div><dt>Its bowl</dt><dd>{range(e.bowl)}</dd></div>
        </dl>
        <ul className="mn-lines">
          {e.lines.filter((l) => Math.abs(l.year.mid) > 0.00001 || Math.abs(l.year.high) > 0.00001).map((l) => <li key={l.id}><span>{l.label}</span><b className={l.year.mid < 0 ? "is-down" : ""}>{range(l.year)}</b></li>)}
        </ul>
        <p className="mn-fine">
          {apy === null ? "rNEAR's rate couldn't be read just now, so staking counts as nothing here. " : `Staking uses rNEAR's rate now, ${apy.toFixed(2)}% a year (the jar keeps 90% of it). `}
          The bad and good runs move each win rate 10 points down and up. Not counted: backing the pool, the lottery, selling a pet, and fees your pet earns from markets.
          An estimate, not a promise: duels and bets can lose all they stake.
        </p>
      </aside>
    </div>
  );
}
