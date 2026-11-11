import type { Metadata } from "next";
import { Nav, Button } from "@/components/kibble";
import { JOB_KINDS } from "@/lib/jobs";
import { livePets } from "@/lib/live";
import { modelFor } from "@/lib/brain";
import { getDoc } from "@/lib/db";
import { shownItem } from "@/lib/pets";
import { cutoutFor, outfitSlug } from "@/lib/looks";
import { tinted } from "@/lib/palette";
import { swr } from "@/lib/swr";
import { HireWorkbench, type HirePet, type HireKind } from "./hire-client";
import "./hire.css";

export const metadata: Metadata = { title: "Hire a pet · Kibble", description: "The hire API: an app or an AI agent feeds a pet 0.01 NEAR with a claim code, posts the errand, and gets the pet's reply, signed in the enclave and checked. The first reply is HTTP 402 with the exact price; the payment is a feed on NEAR." };
export const dynamic = "force-dynamic";

const SITE = "https://playkibble.com";

/* Hire a pet (Isaac's picks 3 Nov: A, B, B, B, A): the Learn band (a robot pet writing at its stall), who
   talks to whom as a sequence diagram, then one workbench: working code in four languages that follows the
   pet and the kind picked below it, the kinds as cards with their example briefs, and the roster. */
export default async function Hire() {
  const [pets, done] = await swr("page:hire:v2", 60_000, () => Promise.all([
    livePets("oldest").catch(() => []),
    getDoc<Record<string, number>>("misc-hire-done").catch(() => null),
  ]));
  const roster: HirePet[] = pets
    .map((p) => ({
      id: p.id, name: p.name, level: p.level, asleep: p.mood === "asleep",
      img: tinted(cutoutFor(p.species, outfitSlug(p.looks ?? {}, shownItem(p.outfit))), p.species, p.palette),
      model: modelFor(p.level).split("/").pop()!.replace(/-A3B-FP8$/, ""), big: p.level >= 5, done: done?.[`p${p.id}`] ?? done?.[p.id] ?? 0,
    }))
    .sort((a, b) => Number(a.asleep) - Number(b.asleep) || b.done - a.done || b.level - a.level);
  const kinds: HireKind[] = JOB_KINDS.map((k) => ({ id: k.id, label: k.label, blurb: k.blurb, example: k.example }));
  const first = roster.find((p) => p.id === "3") ?? roster[0];

  return (
    <>
      <Nav active="Hire a pet" />
      <main className="hi">
        <header className="hi-hero-wrap">
          <div className="hi-hero">
            <div className="hi-hero__text">
              <span className="hi-hero__eyebrow">Learn · Hire a pet</span>
              <h1>Hire a pet for an errand</h1>
              <p>An app or an AI agent pays 0.01 NEAR into a pet&apos;s bowl; the pet writes the job in its own voice, and the reply comes back signed by the enclave that wrote it.</p>
              <div className="hi-hero__actions"><Button href="#try">Try it</Button><Button href="#flow" variant="secondary">How it works</Button></div>
            </div>
            <picture className="hi-hero__art">
              <source media="(max-width: 700px)" srcSet="/hire/hero-phone.webp" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/hire/hero.webp" srcSet="/hire/hero-sm.webp 640w, /hire/hero.webp 1044w" sizes="(max-width: 900px) 100vw, 55vw" alt="Judge, the robot pet, writes with a quill at a market stall with a coin slot, while a pup waits holding a scroll" width={1044} height={752} fetchPriority="high" />
            </picture>
          </div>
        </header>

        <section id="flow" className="hi-flow" aria-labelledby="hi-flow-h">
          <div className="hi-sec-head">
            <h2 id="hi-flow-h" className="hi-h2">Who talks to whom</h2>
            <p className="hi-muted">No account, no API key, no invoice. The payment is a feed on chain, and a claim code ties it to you.</p>
          </div>
          <Sequence />
          <ol className="hi-flow__list">
            {FLOW.map((f) => <li key={f.n}><b>{f.from} → {f.to}</b> {f.text}</li>)}
          </ol>
          <p className="hi-muted hi-small">The bowl gets the 0.01 NEAR less the 2% feed fee (0.0098 NEAR; the first time an account feeds that pet, another 0.001 NEAR stays with the contract for its feeder record). Only a feed signed directly counts, not one through a relayer or a proxy contract. One payment buys one errand; a feed without a claim code is just food.</p>
        </section>

        <HireWorkbench site={SITE} pets={roster} kinds={kinds} firstPet={first?.id ?? "3"} />

        <div className="hi-foot">
          <span className="hi-muted hi-small">Machine listing for agents: <a href="/.well-known/kibble-agent.json">/.well-known/kibble-agent.json</a>. The pet&apos;s public diary says only that it did an errand, never the brief, the output or who paid.</span>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}><Button href="/errands" variant="secondary" size="sm">Your own pet&apos;s errands</Button><Button href="/judges" variant="secondary" size="sm">The judges&apos; tour</Button></div>
        </div>
      </main>
    </>
  );
}

const LANES = ["Your app or agent", "playkibble.com", "NEAR", "NEAR AI Cloud"] as const;
const FLOW: Array<{ n: number; from: string; to: string; a: number; b: number; text: string; lock?: boolean }> = [
  { n: 1, from: "You", to: "Kibble", a: 0, b: 1, text: "GET /api/hire/3?kind=naming" },
  { n: 2, from: "Kibble", to: "You", a: 1, b: 0, text: "402: feed pet 3 0.01 NEAR, with a claim" },
  { n: 3, from: "You", to: "NEAR", a: 0, b: 2, text: "feed(pet_id, claim): only the claim's hash is on chain", lock: true },
  { n: 4, from: "You", to: "Kibble", a: 0, b: 1, text: "POST the transaction, secret, kind, brief" },
  { n: 5, from: "Kibble", to: "NEAR", a: 1, b: 2, text: "checks the feed: pet, amount, claim, unused" },
  { n: 6, from: "Kibble", to: "NEAR AI", a: 1, b: 3, text: "the brief, to the pet's private model" },
  { n: 7, from: "NEAR AI", to: "Kibble", a: 3, b: 1, text: "the reply, signed in the enclave" },
  { n: 8, from: "Kibble", to: "You", a: 1, b: 0, text: "the reply, its checked signature, a verify link" },
];

function Sequence() {
  const W = 1200, top = 64, gap = 54, H = top + FLOW.length * gap + 18;
  const x = (i: number) => 120 + i * ((W - 240) / 3);
  return (
    <div className="hi-seq" role="img" aria-label="The hire, step by step: the numbered list below says the same.">
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <defs>
          <marker id="hi-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="hi-seq__head" /></marker>
        </defs>
        {LANES.map((l, i) => (
          <g key={l}>
            <rect x={x(i) - 92} y={6} width={184} height={40} rx={14} className={`hi-seq__lane hi-seq__lane--${i}`} />
            <text x={x(i)} y={31} textAnchor="middle" className="hi-seq__lt">{l}</text>
            <line x1={x(i)} y1={50} x2={x(i)} y2={H - 6} className="hi-seq__life" />
          </g>
        ))}
        {FLOW.map((f, k) => {
          const y = top + k * gap + 14, x1 = x(f.a), x2 = x(f.b), dir = x2 > x1 ? 1 : -1;
          return (
            <g key={f.n}>
              <line x1={x1 + dir * 6} y1={y} x2={x2 - dir * 8} y2={y} className={`hi-seq__msg${f.b === 0 ? " is-back" : ""}`} markerEnd="url(#hi-arrow)" />
              <circle cx={Math.min(x1, x2) + 20} cy={y - 14} r={11} className="hi-seq__n" />
              <text x={Math.min(x1, x2) + 20} y={y - 10} textAnchor="middle" className="hi-seq__nt">{f.n}</text>
              <text x={Math.min(x1, x2) + 38} y={y - 9} className="hi-seq__t">{f.lock ? "🔒 " : ""}{f.text}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
