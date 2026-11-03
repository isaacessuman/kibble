"use client";
import { useState } from "react";
import type { Outcome, PetPath, Way } from "@/lib/stats";

const WAYS: Array<[Way, string]> = [["sponsored", "Through the shelter (a code, Telegram Stars or another chain)"], ["wallet", "With their own wallet"], ["born", "Born by breeding"], ["kibble", "Made by Kibble (house pets, tests)"]];
const OUTS: Array<[Outcome, string]> = [["moved", "Moved to a wallet"], ["back", "Came back another day"], ["asleep", "Asleep"], ["quiet", "Not back yet"]];
const W = 760, H = 300, NODE = 14, PAD = 10;

/* Every way in: a Sankey from how each pet arrived to what has happened since, with Kibble's own pets
   shown or left out. Drawn with plain SVG; the same numbers are in a table under it. */
export function WaysIn({ paths }: { paths: PetPath[] }) {
  const [who, setWho] = useState<"all" | "outside">("all");
  const list = who === "all" ? paths : paths.filter((p) => !p.team);
  const total = list.length;
  const left = WAYS.map(([k, l]) => ({ k, l, n: list.filter((p) => p.way === k).length })).filter((x) => x.n > 0);
  const right = OUTS.map(([k, l]) => ({ k, l, n: list.filter((p) => p.outcome === k).length })).filter((x) => x.n > 0);
  const unit = total ? (H - PAD * (Math.max(left.length, right.length) - 1)) / total : 0;
  const place = <T extends { n: number }>(xs: T[]) => { let y = 0; return xs.map((x) => { const o = { ...x, y, h: x.n * unit }; y += x.n * unit + PAD; return o; }); };
  const L = place(left), R = place(right);
  const lOff = new Map(L.map((x) => [x.k, x.y])), rOff = new Map(R.map((x) => [x.k, x.y]));
  const flows: Array<{ a: Way; b: Outcome; n: number; y1: number; y2: number; h: number }> = [];
  for (const a of L) for (const b of R) {
    const n = list.filter((p) => p.way === a.k && p.outcome === b.k).length;
    if (!n) continue;
    const h = n * unit, y1 = lOff.get(a.k)!, y2 = rOff.get(b.k)!;
    lOff.set(a.k, y1 + h); rOff.set(b.k, y2 + h);
    flows.push({ a: a.k, b: b.k, n, y1, y2, h });
  }
  const x1 = 250, x2 = W - 250;
  return (
    <div className="st-sankey">
      <div className="st-toggle" role="group" aria-label="Whose pets">
        <button type="button" aria-pressed={who === "all"} onClick={() => setWho("all")}>Everyone ({paths.length})</button>
        <button type="button" aria-pressed={who === "outside"} onClick={() => setWho("outside")}>Outside Kibble ({paths.filter((p) => !p.team).length})</button>
      </div>
      {total === 0 ? (
        <p className="st-sankey__none">No pet has been made for anyone outside Kibble yet. The first one will show here within the hour.</p>
      ) : (
        <svg className="st-sankey__svg" viewBox={`0 0 ${W} ${H + 4}`} role="img" aria-label={`${total} pets: ${left.map((x) => `${x.n} ${x.l.toLowerCase()}`).join(", ")}; since then ${right.map((x) => `${x.n} ${x.l.toLowerCase()}`).join(", ")}.`}>
          {flows.map((f) => (
            <path key={`${f.a}-${f.b}`} className={`st-flow st-flow--${f.a}`} d={`M${x1 + NODE},${f.y1 + f.h / 2 + 2} C${(x1 + x2) / 2},${f.y1 + f.h / 2 + 2} ${(x1 + x2) / 2},${f.y2 + f.h / 2 + 2} ${x2},${f.y2 + f.h / 2 + 2}`} strokeWidth={Math.max(2, f.h)}><title>{`${f.n}: ${WAYS.find((w) => w[0] === f.a)![1]} → ${OUTS.find((o) => o[0] === f.b)![1]}`}</title></path>
          ))}
          {L.map((x) => (
            <g key={x.k}>
              <rect x={x1} y={x.y + 2} width={NODE} height={Math.max(2, x.h)} rx={4} className={`st-node st-node--${x.k}`} />
              <text x={x1 - 10} y={x.y + 2 + x.h / 2} textAnchor="end" dominantBaseline="middle" className="st-node__t"><tspan className="st-node__n">{x.n}</tspan> {x.l.replace(/ \(.*\)$/, "")}</text>
            </g>
          ))}
          {R.map((x) => (
            <g key={x.k}>
              <rect x={x2} y={x.y + 2} width={NODE} height={Math.max(2, x.h)} rx={4} className="st-node st-node--out" />
              <text x={x2 + NODE + 10} y={x.y + 2 + x.h / 2} dominantBaseline="middle" className="st-node__t"><tspan className="st-node__n">{x.n}</tspan> {x.l}</text>
            </g>
          ))}
        </svg>
      )}
      {total > 0 && (
        <div className="st-sankey__phone">
          {[["Arrived", left], ["Since then", right]].map(([h, xs]) => (
            <div key={h as string}>
              <b className="st-sankey__ph">{h as string}</b>
              <ul>{(xs as Array<{ k: string; l: string; n: number }>).map((x) => <li key={x.k}><span className="st-sankey__bar" style={{ width: `${(x.n / total) * 100}%` }} /><span><b>{x.n}</b> {x.l}</span></li>)}</ul>
            </div>
          ))}
        </div>
      )}
      <details className="st-sankey__table">
        <summary>The same as a table</summary>
        <div className="st-tblwrap">
          <table>
            <thead><tr><th scope="col">Arrived</th>{OUTS.map(([, l]) => <th key={l} scope="col">{l}</th>)}<th scope="col">All</th></tr></thead>
            <tbody>
              {WAYS.map(([k, l]) => (
                <tr key={k}><th scope="row">{l}</th>{OUTS.map(([o]) => <td key={o}>{list.filter((p) => p.way === k && p.outcome === o).length}</td>)}<td>{list.filter((p) => p.way === k).length}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="st-muted st-small">“Came back” means the owner signed something for the pet, or talked to it or fed it, on a later day than it arrived. “Moved to a wallet” means a guest linked the pet to a wallet of their own.</p>
    </div>
  );
}
