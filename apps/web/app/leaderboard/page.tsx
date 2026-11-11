import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "@/components/kibble";
import { swr } from "@/lib/swr";
import { rankings, type LbPet, type LbRow } from "@/lib/rankings";
import { BOARDS, type BoardKey } from "@/lib/rankings-math";
import { YourRanks } from "./leaderboard-client";
import { fact } from "@/lib/guide-facts";
import "./leaderboard.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Leaderboard · Kibble", description: "Who's thriving in Kibble: skill, pets that pay their own way, the richest, champions, the most loved and the oldest, read from NEAR and Kibble's records." };

/* The leaderboard (design 1 "Hall of fame stage", Isaac's pick 1 Nov, made with Higgsfield, with every
   recommendation): six boards that each mean something, this week or all time, each pet's move, your pet's
   place on every board, the top three on the town stage, how each board is counted, and the pets that need
   a meal. Every number is read from the chain (lib/rankings.ts). */

const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n: number, d = 2) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n), d)}`;

function valueOf(board: BoardKey, p: LbPet, row: LbRow, week: boolean): { big: string; small: string } {
  if (week) {
    switch (board) {
      case "skill": return { big: signed(row.value, 0), small: "rating this week" };
      case "thriving": return { big: `${signed(row.value, 3)}`, small: "NEAR ahead this week" };
      case "richest": return { big: `${signed(row.value, 3)}`, small: "NEAR into the bowl" };
      case "champions": return { big: `+${fmt(row.value, 0)}`, small: "points this week" };
      case "loved": return { big: `+${fmt(row.value, 0)}`, small: "new feeders" };
      default: return { big: String(row.value), small: "" };
    }
  }
  switch (board) {
    case "skill": return { big: String(row.value), small: "rating" };
    case "thriving": return { big: `${signed(row.value, 3)}`, small: "NEAR ahead of its thinking" };
    case "richest": return { big: fmt(row.value, 3), small: "NEAR in the bowl" };
    case "champions": return { big: `${p.titles} ${p.titles === 1 ? "title" : "titles"}`, small: `${p.seasonPoints} season ${p.seasonPoints === 1 ? "point" : "points"}` };
    case "loved": return { big: String(row.value), small: row.value === 1 ? "person fed it" : "people fed it" };
    case "oldest": return { big: String(row.value), small: row.value === 1 ? "day old" : "days old" };
  }
}

const COUNTED: Record<BoardKey, { lines: string[]; link: { href: string; label: string } }> = {
  skill: { lines: ["Elo from duels and Sundays between different owners: beating a stronger pet moves it more.", "Only pets that have played are ranked.", "Each duel's proof page re-checks its judges' signatures in your browser."], link: { href: "https://nearblocks.io/address/arena.kibble.near", label: "The duels on chain" } },
  thriving: { lines: ["What the pet earned on its own (duels, jobs, prizes, its share of fees), from the pets contract.", "Less what its thoughts cost: its thought count at today's price for its brain.", "Ahead means it pays its own way."], link: { href: "https://nearblocks.io/address/pets.kibble.near", label: "Earned and thoughts on chain" } },
  richest: { lines: ["The NEAR in the pet's bowl right now, on the pets contract.", "It travels with the pet when it's sold.", "Savings jars are not counted."], link: { href: "https://nearblocks.io/address/pets.kibble.near", label: "Bowls on chain" } },
  champions: { lines: ["10 points for each Sunday tournament title, 1 for each season point.", "Sundays are played and committed on chain from W44.", "Season points: 1 for playing, 1 a match won, 1 for the title."], link: { href: "/tournament", label: "The Sunday tournament" } },
  loved: { lines: ["How many different people have fed the pet, counted by the pets contract.", "From a wallet or from another chain through NEAR Intents."], link: { href: "https://nearblocks.io/address/pets.kibble.near", label: "Feeds on chain" } },
  oldest: { lines: ["Days since the pet was born on chain.", "A pet waiting in the shelter is left off every board until someone takes it home."], link: { href: "https://nearblocks.io/address/pets.kibble.near", label: "Births on chain" } },
};

export default async function Leaderboard({ searchParams }: { searchParams: Promise<{ board?: string; kind?: string; span?: string }> }) {
  const q = await searchParams;
  // old links (?kind=duelists, …) land on the board that does that job now
  const legacy: Record<string, BoardKey> = { duelists: "skill", richest: "richest", oldest: "oldest", earners: "thriving", reputation: "loved" };
  const board = (BOARDS.find((b) => b.key === q.board)?.key ?? (q.kind ? legacy[q.kind] : undefined) ?? "skill") as BoardKey;
  const meta = BOARDS.find((b) => b.key === board)!;
  const r = await swr("page:rankings", 60_000, () => rankings());
  const weekOn = q.span === "week" && meta.week && !!r.boards[board].week;
  const rows = (weekOn ? r.boards[board].week! : r.boards[board].all).filter((x) => r.pets[x.id]);
  const [first, second, third, ...rest] = rows;
  const pet = (id: string) => r.pets[id];
  const ranks = Object.fromEntries(BOARDS.map((b) => [b.key, Object.fromEntries(r.boards[b.key].all.map((x) => [x.id, x.rank]))])) as Record<BoardKey, Record<string, number>>;
  const totals = Object.fromEntries(BOARDS.map((b) => [b.key, r.boards[b.key].all.length])) as Record<BoardKey, number>;
  const href = (b: BoardKey, span?: string) => `/leaderboard?board=${b}${span === "week" ? "&span=week" : ""}`;
  const since = r.since ? new Date(r.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : null;

  return (
    <>
      <Nav active="Leaderboard" />
      <main className="lb">
        <header className="lb-head">
          <span className="lb-eyebrow">Leaderboard · read from NEAR and Kibble&apos;s records</span>
          <h1 className="lb-h1">Who&apos;s thriving in Kibble</h1>
          <nav className="lb-tabs" aria-label="Boards">
            {BOARDS.map((b) => <Link key={b.key} href={href(b.key, weekOn && b.week ? "week" : undefined)} className={`lb-tab ${b.key === board ? "lb-tab--on" : ""}`} aria-current={b.key === board ? "page" : undefined}>{b.label}</Link>)}
          </nav>
          {meta.week && (
            <div className="lb-span" role="group" aria-label="Period">
              <Link href={href(board)} className={!weekOn ? "lb-span--on" : ""}>All time</Link>
              {r.boards[board].week ? <Link href={href(board, "week")} className={weekOn ? "lb-span--on" : ""}>{board === "skill" || !since ? "This week" : `Since ${since}`}</Link> : <span className="lb-span--off" title="Weekly figures start tomorrow, when there is a day-old snapshot to compare with">This week (from tomorrow)</span>}
            </div>
          )}
        </header>

        <YourRanks ranks={ranks} totals={totals} pets={Object.fromEntries(Object.values(r.pets).map((p) => [p.id, { name: p.name, art: p.art }]))} />

        {first ? (
          <section className="lb-stage" aria-label={`Top three, ${meta.label}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="lb-stage__bg" src="/duel/stage.webp" alt="" />
            <div className="lb-podium">
              {[second, first, third].map((row, i) => {
                if (!row) return <div key={i} className="lb-step lb-step--empty" />;
                const p = pet(row.id);
                const place = i === 1 ? 1 : i === 0 ? 2 : 3;
                const v = valueOf(board, p, row, weekOn);
                return (
                  <Link key={row.id} href={`/pet/${p.id}`} className={`lb-step lb-step--${place}`}>
                    {place === 1 && <span className="lb-crown" aria-hidden="true">👑</span>}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="lb-step__pet" src={p.art} alt={p.name} />
                    <span className="lb-step__block">
                      <span className="lb-step__place">{place}</span>
                      <b>{p.name}</b>
                      <span className="lb-step__big">{v.big}</span>
                      <small>{v.small}</small>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : (
          <section className="lb-card"><p className="lb-fine">{board === "champions" ? `No champion yet. The Sunday tournament plays every Sunday at ${String(fact("sundayHourUtc")).padStart(2, "0")}:00 UTC.` : "Nobody on this board yet."}</p></section>
        )}

        <div className="lb-main">
          <section className="lb-card lb-list" aria-label={`${meta.label}, from fourth place`}>
            {rest.length === 0 && first && <p className="lb-fine">Only {rows.length} {rows.length === 1 ? "pet is" : "pets are"} on this board so far.</p>}
            {rest.length > 0 && (
              <ol className="lb-rows" start={4}>
                {rest.map((row) => {
                  const p = pet(row.id);
                  const v = valueOf(board, p, row, weekOn);
                  return (
                    <li key={row.id} className="lb-row">
                      <span className="lb-row__rank">{row.rank}</span>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img className="lb-row__pet" src={p.art} alt="" />
                      <span className="lb-row__who"><b>{p.name}</b><small>Level {p.level} · {p.record}</small></span>
                      {board === "skill" && p.form ? <span className="lb-form" aria-label={`Last results: ${p.form}`}>{p.form.split("").map((c, i) => <i key={i} className={`lb-dot lb-dot--${c}`}>{c}</i>)}</span> : <span className="lb-form" />}
                      <span className="lb-row__val"><b>{v.big}</b><small>{v.small}</small></span>
                      <Move m={row.move} week={weekOn} history={!!r.since} />
                      <Link href={`/pet/${p.id}`} className="lb-visit">Visit</Link>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          <aside className="lb-side">
            <section className="lb-card">
              <h2 className="lb-h2">How it&apos;s counted</h2>
              <ul className="lb-counted">{COUNTED[board].lines.map((l) => <li key={l}>{l}</li>)}</ul>
              <a className="lb-link" href={COUNTED[board].link.href} {...(COUNTED[board].link.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{COUNTED[board].link.label} →</a>
              <p className="lb-fine">{weekOn ? (board === "skill" ? "This week: each pet's rating change over the last seven days." : `This week: what each pet gained since the snapshot of ${since}.`) : since ? `Arrows: places gained or lost since ${since}.` : "Arrows appear once the first daily snapshot is a day old."}</p>
            </section>
          </aside>
        </div>

        {r.hungry.length > 0 && (
          <section className="lb-hungry" aria-label="Hungry right now">
            <h2 className="lb-hungry__h">Hungry right now</h2>
            <div className="lb-hungry__row">
              {r.hungry.map((id) => {
                const p = pet(id);
                return (
                  <div key={id} className="lb-hungry__pet">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.art} alt="" />
                    <span><b>{p.name}</b><small>{p.mood === "asleep" ? "asleep, bowl empty" : `${p.kibble} of ${fact("bowlPieces")} kibble`}</small></span>
                    <Link href={`/pet/${id}?feed=1`} className="kb-btn kb-btn--primary lb-feed">Feed</Link>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </>
  );
}

function Move({ m, week, history }: { m: number | null; week: boolean; history: boolean }) {
  // no arrows (and no "new") until there is a day-old snapshot to compare with
  if (week || !history) return <span className="lb-move" />;
  if (m === null) return <span className="lb-move lb-move--new">new</span>;
  if (m === 0) return <span className="lb-move lb-move--same" aria-label="No change">–</span>;
  return <span className={`lb-move ${m > 0 ? "lb-move--up" : "lb-move--down"}`} aria-label={`${m > 0 ? "Up" : "Down"} ${Math.abs(m)}`}>{m > 0 ? "▲" : "▼"}{Math.abs(m)}</span>;
}
