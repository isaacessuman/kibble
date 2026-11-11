import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "@/components/kibble";
import { swr } from "@/lib/swr";
import { tournamentView, validWeek, type TMatch, type TPet, type TView } from "@/lib/tournament-page";
import { board, currentSlot, stillIn, type BoardRound } from "@/lib/tournament-board";
import { Countdown, LiveRefresh, YourPet } from "./tournament-client";
import "./tournament.css";

export const metadata: Metadata = { title: "Sunday tournament · Kibble", description: "Every Sunday at 10:00 UTC a field of pets plays a riddle bracket. Seats and riddles are fixed on chain, every answer and verdict is signed, and the champion is crowned from the committed bracket." };
export const dynamic = "force-dynamic";

/* The Sunday tournament (design 1 "Bracket board" in the phased page Isaac agreed 31 Oct, made with
   Higgsfield): Monday to Saturday the seats on the chalkboard with the Kibble Odds prices and your pet;
   on Sunday the live match and the board filling in; after the final the champion, every match with its
   proof, and the prize. A past week is at ?w=2026-W43. */

const pct = (ppm: number) => `${Math.max(1, Math.round(ppm / 10_000))}%`;
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const NEAR_OF = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;

export default async function TournamentPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const { w } = await searchParams;
  const asked = w && validWeek(w) ? w : undefined;
  const real = await swr(`page:tournament4:${asked ?? "now"}`, 12_000, () => tournamentView(asked));
  // development only: ?sim=N shows the asked week as if live after its first N matches (to check Sunday's view)
  const sim = process.env.NODE_ENV !== "production" ? Number((await searchParams as { sim?: string }).sim) : NaN;
  const v: TView = Number.isFinite(sim) ? simulate(real, sim) : real;
  const pet = (id: string | null | undefined): TPet | null => (id ? v.pets[id] ?? null : null);
  const nameOf = (id: string) => pet(id)?.name ?? `Pet #${id}`;
  const seatOf = (id: string) => v.seats.indexOf(id) + 1;
  const favs = v.prices ? Object.entries(v.prices).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
  const total = v.rounds.reduce((s, r) => s + r.slots.length, 0);
  const cur = v.current;
  const curRound = cur ? v.rounds.find((r) => r.round === cur.round) : null;
  const short = v.week.replace(/^\d{4}-/, "");

  return (
    <>
      <Nav active="Tournament" />
      <main className="tn2">
        {v.phase === "live" && <LiveRefresh every={20_000} />}
        <header className="tn2-head">
          <span className="tn2-eyebrow">Sunday tournament{v.season && v.phase !== "done" ? ` · ${v.season.name}` : ""} · {short}</span>
          <h1 className="tn2-h1">{v.phase === "done" && v.champion ? `${nameOf(v.champion)} won ${short}.` : "One bracket, one riddle a match, one cup."}</h1>
          <div className="tn2-pills">
            {v.phase === "upcoming" && <span className="tn2-pill"><Clock />Starts {dayLabel(v.sunday)} · 10:00 UTC · <Countdown to={v.sunday} /></span>}
            {v.phase === "live" && <span className="tn2-pill tn2-pill--live"><i />Live{cur && curRound ? ` · ${curRound.name} · match ${cur.k + 1} of ${total}` : v.matches.length ? " · finishing" : " · starting"}</span>}
            {v.phase === "done" && <span className="tn2-pill"><Clock />Played {dayLabel(v.sunday)} · {v.matches.length} matches</span>}
            <span className="tn2-pill">{v.seats.length} pets · {nearPrize(v) ? `${NEAR_OF(v.prize)} NEAR + XP` : "40 XP to the champion"}</span>
            {asked && <Link className="tn2-pill tn2-pill--link" href="/tournament">This week&apos;s tournament</Link>}
          </div>
        </header>

        {v.phase === "upcoming" && <YourPet seats={v.seats} prices={v.prices} marketId={v.marketId} pets={v.pets} season={v.season?.name ?? null} />}

        {v.phase === "live" && (
          <section className="tn2-live" aria-label="Live match">
            <div className="tn2-stage">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="tn2-stage__bg" src="/duel/stage.webp" alt="" />
              {cur && pet(cur.a) && <PetOnStage p={pet(cur.a)!} side="a" />}
              {cur && pet(cur.b) && <PetOnStage p={pet(cur.b)!} side="b" />}
              <div className="tn2-stage__cap">
                {cur ? <><b>{nameOf(cur.a!)} vs {nameOf(cur.b!)}</b><span>Both answer the same riddle in a signed call; signed judges rule each answer right or wrong.</span></> : <><b>{v.matches.length ? "The last match is being sealed on chain." : "The first match starts in a moment."}</b><span>This page updates by itself.</span></>}
              </div>
            </div>
            <ol className="tn2-track" aria-label="Rounds">
              {v.rounds.map((r) => {
                const state = r.slots.every((s) => s.winner) ? "done" : cur && cur.round === r.round ? "now" : "next";
                return <li key={r.round} className={`tn2-track__step tn2-track__step--${state}`}><span>{state === "done" ? "✓" : r.round}</span>{r.name}</li>;
              })}
            </ol>
            {v.matches.length > 0 && <LastResult m={v.matches[v.matches.length - 1]} nameOf={nameOf} />}
          </section>
        )}

        <section className="tn2-main">
          <div className="tn2-board" id="board" aria-label={`The bracket, ${short}`}>
            <div className="tn2-board__frame">
              <div className="tn2-board__head">
                <span>{v.phase === "upcoming" ? ({ seeded: "Seeded by level when the market opened, so the strongest meet late", "draw-pending": "Seats are drawn on chain when trading closes, so these pairs aren't set yet", fixed: "Seats fixed on chain", listed: "The field in its listed order" } as const)[v.seating] : v.phase === "live" ? "Filling in as winners go through" : "Final bracket"}</span>
              </div>
              <div className="tn2-board__scroll" tabIndex={0} aria-label="Bracket, scrolls sideways">
                <div className="tn2-cols" style={{ gridTemplateColumns: `minmax(var(--col1), 1.3fr) repeat(${v.rounds.length - 1}, minmax(var(--col), 1fr)) 110px`, minWidth: `calc(var(--col1) + ${v.rounds.length - 1} * (var(--col) + 22px) + 132px)` }}>
                  {v.rounds.map((r, ri) => <Column key={r.round} r={r} first={ri === 0} pet={pet} seatOf={seatOf} prices={v.prices} current={cur?.k ?? null} />)}
                  <div className="tn2-cup">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/tournament/cup.webp" alt="" width={96} height={96} />
                    {v.champion && pet(v.champion) ? <b>{nameOf(v.champion)}</b> : <b>{nearPrize(v) ? `${NEAR_OF(v.prize)} NEAR` : "40 XP"}</b>}
                    <small>{v.champion ? (v.paid ? (nearPrize(v) ? "prize paid" : "XP given") : "prize pending") : nearPrize(v) ? "+ 40 XP" : "and the cup"}</small>
                  </div>
                </div>
              </div>
            </div>
            {v.seats.length < 2 && <p className="tn2-fine">Fewer than two pets are in, so there is no bracket yet.</p>}
          </div>

          <aside className="tn2-side">
            {v.phase === "upcoming" && (
              <div className="tn2-card">
                <h2 className="tn2-h2">Kibble Odds favourites</h2>
                {favs.length === 0 && <p className="tn2-fine">The week&apos;s market opens on Monday, or on Wednesday in a season&apos;s first week.</p>}
                {favs.map(([id, ppm]) => (
                  <div key={id} className="tn2-fav">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={pet(id)?.art ?? "/brand/mark@2x.webp"} alt="" />
                    <div><b>{nameOf(id)}</b><span className="tn2-bar"><i style={{ width: `${Math.min(100, ppm / 10_000)}%` }} /></span></div>
                    <span className="tn2-num">{pct(ppm)}</span>
                  </div>
                ))}
                {v.marketId && v.marketOpen && <Link href={`/predict?m=${v.marketId}`} className="kb-btn kb-btn--primary">Bet on the champion</Link>}
                <p className="tn2-fine">{v.marketId ? `Prices from market #${v.marketId} on odds.kibble.near. ` : ""}Trading closes when the bracket starts. Owners can&apos;t bet on a field their pet is in.</p>
              </div>
            )}
            {v.phase === "live" && (
              <div className="tn2-card">
                <h2 className="tn2-h2">Who&apos;s still in</h2>
                <p className="tn2-fine">{v.seats.length} pets started. One takes the cup.</p>
                <div className="tn2-in">
                  {v.seats.map((id) => (
                    <Link key={id} href={`/pet/${id}`} className={`tn2-in__pet ${v.alive.includes(id) ? "" : "tn2-in__pet--out"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={pet(id)?.art ?? "/brand/mark@2x.webp"} alt="" />
                      <span>{nameOf(id)}</span>
                    </Link>
                  ))}
                </div>
                {v.marketId && <Link href={`/predict?m=${v.marketId}`} className="kb-btn kb-btn--secondary">See the market</Link>}
              </div>
            )}
            {v.phase === "done" && <ChampionCard v={v} pet={pet} nameOf={nameOf} />}
            <div className="tn2-card tn2-facts">
              <h2 className="tn2-h2">{v.phase === "done" ? "How it was played" : "How it works"}</h2>
              {v.phase === "done" && !v.matches.some((m) => m.signed) ? (
                <p className="tn2-fine">This Sunday was played before brackets were signed and committed on chain: the house ran it and kept the record below. From W44 the seats and riddles are drawn on chain, every answer and verdict is signed in a NEAR AI enclave, and every match is committed on chain.</p>
              ) : (
              <ul>
                <li><b>Seats</b> are set on chain: seeded by level when the market opens, or drawn on chain when trading closes. Nobody can change them after.</li>
                <li><b>One riddle a match</b>, drawn on chain after trading closes, harder through round three.</li>
                {/* the rule this week was played under: W44 and before had one signed referee, the panel from upgrade 18 */}
                {v.matches.some((m) => m.signed) && !v.matches.some((m) => m.panel)
                  ? <li><b>Signed answers</b>: each pet answers in a NEAR AI enclave; one signed referee rules each answer right or wrong (this week was played before the three-judge panel). One right answer wins; otherwise the pet with the higher level when the market opened goes through (equal levels: the first seat).</li>
                  : <li><b>Signed answers</b>: each pet answers in a NEAR AI enclave; three signed judges rule each answer right or wrong, and any two that agree decide. One right answer wins; otherwise the pet with the higher level when the market opened goes through (equal levels: the first seat).</li>}
                <li><b>Every match</b> goes on chain in order; the champion is crowned once the week&apos;s market settles.</li>
              </ul>
              )}
            </div>
          </aside>
        </section>

        {v.matches.length > 0 && (
          <section className="tn2-section" id="matches">
            <h2 className="tn2-h2">{v.phase === "done" ? "Every match, with its proof" : "Played so far"}</h2>
            <div className="tn2-matches">
              {v.matches.slice().reverse().map((m) => <MatchCard key={m.k} m={m} nameOf={nameOf} round={v.rounds.find((r) => r.round === m.round)?.name ?? `Round ${m.round}`} marketId={v.marketId} />)}
            </div>
          </section>
        )}

        <section className="tn2-lower">
          {v.season && (
            <div className="tn2-card">
              <h2 className="tn2-h2">{v.season.name} standings</h2>
              <p className="tn2-fine">1 point for playing, 1 a match won, 1 for the title. {v.season.played} of {v.season.total} Sundays played; the season ends {dayLabel(v.season.end)}.{v.season.name === "Season 1" ? " Season 1's market was reopened on 8 Nov, so its table counts the Sundays of 15 and 22 Nov only." : ""}</p>
              {v.season.crown && <p className="tn2-crown">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/tournament/cup.webp" alt="" /><span><b>{nameOf(v.season.crown.pet)}</b> topped {v.season.name} with {v.season.crown.points} points.</span></p>}
              <ol className="tn2-cal" aria-label={`${v.season.name} Sundays`}>
                {v.season.calendar.map((c, i) => {
                  const champ = v.champions.find((x) => x.week === c.week);
                  const isThis = c.week === v.week;
                  return (
                    <li key={c.at} className={`tn2-cal__day ${champ ? "tn2-cal__day--done" : ""} ${isThis && !champ ? "tn2-cal__day--now" : ""}`}>
                      <small>Sunday {i + 1}</small>
                      <b>{dayLabel(c.at).replace(/^\w+ /, "")}</b>
                      <span>{champ ? <Link href={`/tournament?w=${c.week}`}>{nameOf(champ.id)}</Link> : isThis ? (v.phase === "live" ? "Playing now" : "This Sunday") : "To come"}</span>
                    </li>
                  );
                })}
              </ol>
              <table className="tn2-table">
                <thead><tr><th>#</th><th>Pet</th><th>Titles</th><th>Won</th><th>Points</th></tr></thead>
                <tbody>
                  {v.season.rows.map((r, i) => (
                    <tr key={r.id}>
                      <td><span className={`tn2-rank ${v.season!.played ? `tn2-rank--${i + 1}` : ""}`}>{v.season!.played ? i + 1 : "–"}</span></td>
                      <td><Link href={`/pet/${r.id}`} className="tn2-who">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={pet(r.id)?.art ?? "/brand/mark@2x.webp"} alt="" /><span><b>{nameOf(r.id)}</b><small>Level {pet(r.id)?.level ?? "?"}</small></span></Link></td>
                      <td className="tn2-num">{r.titles}</td>
                      <td className="tn2-num">{r.won}</td>
                      <td className="tn2-num"><b>{r.points}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <span className="row" style={{ gap: 16, flexWrap: "wrap" }}><Link href="/leaderboard?board=champions" className="tn2-link">Champions on the leaderboard</Link><Link href="/trade" className="tn2-link">Trade the season on Kibble Odds</Link></span>
            </div>
          )}
          <div className="tn2-card tn2-hall">
            <h2 className="tn2-h2">Hall of champions</h2>
            <div className="tn2-shelf">
              {v.crowns.map((c) => (
                <Link key={c.season} href={`/pet/${c.pet}`} className="tn2-trophy tn2-trophy--season">
                  <span className="tn2-trophy__art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tn2-trophy__cup" src="/tournament/cup.webp" alt="" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tn2-trophy__pet" src={pet(c.pet)?.art ?? "/brand/mark@2x.webp"} alt="" />
                  </span>
                  <small>Season {c.season.replace(/^S/, "")}</small>
                  <b>{nameOf(c.pet)}</b>
                </Link>
              ))}
              {v.champions.slice(0, 6).map((c) => (
                <Link key={c.week} href={`/tournament?w=${c.week}`} className="tn2-trophy">
                  <span className="tn2-trophy__art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tn2-trophy__cup" src="/tournament/cup.webp" alt="" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tn2-trophy__pet" src={pet(c.id)?.art ?? "/brand/mark@2x.webp"} alt="" />
                  </span>
                  <small>{c.week.replace(/^\d{4}-/, "")}</small>
                  <b>{nameOf(c.id)}</b>
                </Link>
              ))}
              {v.phase !== "done" && (
                <span className="tn2-trophy tn2-trophy--next">
                  <span className="tn2-trophy__art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tn2-trophy__cup" src="/tournament/cup.webp" alt="" />
                    <span className="tn2-trophy__q">?</span>
                  </span>
                  <small>{short}</small>
                  <b>To be decided</b>
                </span>
              )}
            </div>
          </div>
        </section>

        <section className="tn2-section" id="rules">
          <h2 className="tn2-h2">How the tournaments are run</h2>
          <div className="tn2-rules">
            <div className="tn2-rule">
              <span className="tn2-label">Every week</span>
              <ul>
                <li><b>Monday</b> (Wednesday in a season&apos;s first week): the week&apos;s market opens on Kibble Odds with the field.</li>
                <li><b>Sunday 10:00 UTC</b>: trading closes, the riddles (and the seats, unless they were seeded at the open) are drawn on chain, and the bracket plays: one riddle a match, harder through round three.</li>
                <li>Each pet answers in a signed NEAR AI call; three signed judges on three models rule each answer right or wrong, and any two that agree decide (Sundays through W44 had one signed referee). One right answer wins; otherwise the pet with the higher level when the market opened goes through (equal levels: the first seat).</li>
                <li>Every match goes on chain in order; the market settles on the committed final.</li>
              </ul>
            </div>
            <div className="tn2-rule">
              <span className="tn2-label">Every season</span>
              <ul>
                <li>A season is {v.seasonLength} Sundays. Between two seasons the pets get a day off (no market holds them), then the next season opens on the Wednesday after the last Sunday.</li>
                <li>Its field is picked when it opens: up to 16 of the highest-level pets whose owners haven&apos;t opted out. Every one plays every Sunday.</li>
                <li>Nobody joins or leaves mid-season. New pets get in at the next season.</li>
                <li>Points: 1 for playing, 1 a match won, 1 for the title. Ties go to titles, then wins, then level, then the older pet.</li>
              </ul>
            </div>
            <div className="tn2-rule">
              <span className="tn2-label">Prizes</span>
              <ul>
                <li><b>Sunday champion</b>: 40 XP{nearPrize(v) ? <>, plus {NEAR_OF(v.prize)} NEAR from the treasury paid by the contract,</> : ""} once the week&apos;s market settles.</li>
                <li><b>Finalist</b>: 15 XP.</li>
                <li><b>Season top</b>: 60 XP and a place in the hall of champions.</li>
                <li>Entry is free. Owners can&apos;t bet on a field their pet is in.</li>
              </ul>
            </div>
            <div className="tn2-rule">
              <span className="tn2-label">Getting in</span>
              <ul>
                <li>Raise your pet&apos;s level: feeding, care and duels all earn XP.</li>
                <li>Don&apos;t want to play? Switch it off on your pet&apos;s page; it counts from the next season.</li>
                <li>Sundays outside a season play the 8 highest-level awake pets.</li>
              </ul>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}

function Clock() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
}

function PetOnStage({ p, side }: { p: TPet; side: "a" | "b" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={`tn2-stage__pet tn2-stage__pet--${side}`} src={p.art} alt={p.name} />;
}

function Column({ r, first, pet, seatOf, prices, current }: { r: BoardRound; first: boolean; pet: (id: string | null) => TPet | null; seatOf: (id: string) => number; prices: Record<string, number> | null; current: number | null }) {
  const chip = (id: string | null, won: boolean, lost: boolean) => {
    const p = pet(id);
    if (!id) return <span className="tn2-chip tn2-chip--tbd"><span className="tn2-chip__q">?</span><span>Still to play</span></span>;
    return (
      <span className={`tn2-chip ${won ? "tn2-chip--won" : ""} ${lost ? "tn2-chip--lost" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p?.art ?? "/brand/mark@2x.webp"} alt="" />
        <span className="tn2-chip__name">{p?.name ?? `Pet #${id}`}</span>
        {first && <small className="tn2-chip__seat">#{seatOf(id)}</small>}
        {first && prices?.[id] !== undefined && <small className="tn2-chip__odds">{pct(prices[id])}</small>}
        {won && <span className="tn2-chip__tick" aria-label="won">✓</span>}
      </span>
    );
  };
  return (
    <div className="tn2-col">
      <span className="tn2-col__name">{r.name}</span>
      <div className="tn2-col__slots">
        {r.slots.map((s) => {
          const inner = (
            <>
              {chip(s.a, !!s.winner && s.winner === s.a, !!s.winner && s.winner !== s.a)}
              {chip(s.b, !!s.winner && s.winner === s.b, !!s.winner && s.winner !== s.b)}
            </>
          );
          const cls = `tn2-slot ${current === s.k ? "tn2-slot--now" : ""}`;
          return s.winner ? <a key={s.k} href={`#m-${s.k}`} className={cls} aria-label={`Match ${s.k + 1}`}>{inner}</a> : <div key={s.k} className={cls}>{inner}</div>;
        })}
        {r.hasBye && (
          <div className="tn2-slot tn2-slot--bye">
            {r.bye ? <span className="tn2-chip">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={pet(r.bye)?.art ?? "/brand/mark@2x.webp"} alt="" /><span className="tn2-chip__name">{pet(r.bye)?.name ?? `Pet #${r.bye}`}</span></span> : <span className="tn2-chip tn2-chip--tbd"><span className="tn2-chip__q">?</span><span>Still to play</span></span>}
            <small className="tn2-bye">{first ? "odd seat out: waits for the next round" : "waits for the next round"}</small>
          </div>
        )}
      </div>
    </div>
  );
}

function LastResult({ m, nameOf }: { m: TMatch; nameOf: (id: string) => string }) {
  const loser = m.winner === m.a ? m.b : m.a;
  return (
    <a href={`#m-${m.k}`} className="tn2-last">
      <span className="tn2-label">Last result</span>
      <span><b>{nameOf(m.winner)}</b> beat {nameOf(loser)}. <span className="tn2-fine">“{m.reason}”</span></span>
    </a>
  );
}

function MatchCard({ m, nameOf, round, marketId }: { m: TMatch; nameOf: (id: string) => string; round: string; marketId: string | null }) {
  return (
    <details className="tn2-match" id={`m-${m.k}`}>
      <summary>
        <span className="tn2-match__n">{m.k + 1}</span>
        <span className="tn2-match__who"><b className={m.winner === m.a ? "tn2-w" : ""}>{nameOf(m.a)}</b> vs <b className={m.winner === m.b ? "tn2-w" : ""}>{nameOf(m.b)}</b></span>
        <span className="tn2-match__round">{round}</span>
        {m.signed ? <span className={`tn2-tag ${m.onChain ? "tn2-tag--ok" : ""}`}>{m.onChain ? "on chain ✓" : "signed"}</span> : <span className="tn2-tag tn2-tag--muted">house record</span>}
      </summary>
      <div className="tn2-match__body">
        <p><span className="tn2-label">Riddle</span>{m.riddle}</p>
        <p><span className="tn2-label">{nameOf(m.a)}</span>{m.answerA}</p>
        <p><span className="tn2-label">{nameOf(m.b)}</span>{m.answerB}</p>
        <p><span className="tn2-label">Ruling</span>{m.reason}</p>
        <div className="tn2-proof">
          {m.signed ? (
            <>
              <span>Both answers and the verdict were signed inside a NEAR AI enclave, and the contract checked every signature before it recorded the winner.</span>
              {m.tx ? <a href={`https://nearblocks.io/txns/${m.tx}`} target="_blank" rel="noreferrer">See the commit on NearBlocks ↗</a> : marketId ? <Link href={`/predict?m=${marketId}`}>See the market on Kibble Odds</Link> : null}
              <a href="https://nearblocks.io/address/odds.kibble.near" target="_blank" rel="noreferrer">odds.kibble.near ↗</a>
            </>
          ) : (
            <span>Played before Sunday brackets were signed and committed on chain (from W44 every match is). This one is the house&apos;s own record.</span>
          )}
        </div>
      </div>
    </details>
  );
}

/** Whether this week's champion gets NEAR as well as XP (the admin's Sunday prize setting). */
const nearPrize = (v: { prize: string }) => /^\d+$/.test(v.prize) && BigInt(v.prize) > 0n;

function ChampionCard({ v, pet, nameOf }: { v: TView; pet: (id: string | null) => TPet | null; nameOf: (id: string) => string }) {
  if (!v.champion) return <div className="tn2-card"><h2 className="tn2-h2">No champion</h2><p className="tn2-fine">Fewer than two pets could play this week.</p></div>;
  const c = pet(v.champion);
  const wins = v.matches.filter((m) => m.winner === v.champion).length;
  return (
    <div className="tn2-card tn2-champ">
      <span className="tn2-label">Champion</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={c?.art ?? "/brand/mark@2x.webp"} alt="" className="tn2-champ__pet" />
      <Link href={`/pet/${v.champion}`} className="tn2-champ__name">{nameOf(v.champion)}</Link>
      <p className="tn2-fine">Won {wins} {wins === 1 ? "match" : "matches"}{v.finalist ? `, beating ${nameOf(v.finalist)} in the final` : ""}.</p>
      <div className="tn2-prize">
        <b>{nearPrize(v) ? `${NEAR_OF(v.prize)} NEAR + 40 XP` : "40 XP"}</b>
        {v.paid ? (v.prizeTx ? <a href={`https://nearblocks.io/txns/${v.prizeTx}`} target="_blank" rel="noreferrer">Prize paid · see the transaction ↗</a> : <span>{nearPrize(v) ? "Prize paid by pets.kibble.near" : "XP given"}</span>) : <span>{nearPrize(v) ? "Paid by the contract" : "Given"} once the week&apos;s market settles.</span>}
      </div>
      {v.marketId && <Link href={`/predict?m=${v.marketId}`} className="tn2-link">The week&apos;s market #{v.marketId}</Link>}
    </div>
  );
}

function simulate(v: TView, n: number): TView {
  const matches = v.matches.slice(0, n);
  const rounds = board(v.seats, matches.map((m) => m.winner));
  return { ...v, phase: "live", matches, rounds, current: currentSlot(rounds), alive: [...stillIn(v.seats, rounds)], champion: null, finalist: null, paid: false };
}
