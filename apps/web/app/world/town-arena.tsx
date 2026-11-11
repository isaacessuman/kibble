"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ArenaBill } from "../api/town/arena/route";
import type { DuelLive } from "../api/duel/[id]/live/route";
import type { WorldApi } from "@/lib/world/engine";
import { ago } from "@/lib/world/events";
import { beatsOf, type Beat } from "@/lib/world/theatre";
import { showOf } from "./town-live";

/* Inside the arena: a card that lists the duel on now and the last ones settled, and plays the one you pick on
   the sand. The two pets stand where the duel put them and say their answers in bubbles, round by round, the
   judges' ruling lands on each, and the winner hops. Every word is the duel's own (/api/town/arena, from the
   transcript the runner keeps), and a duel on now is played from its live feed as it happens. */

type Past = ArenaBill["past"][number];
type Pair = NonNullable<ArenaBill["live"]>["pets"];
type Pick = { kind: "past"; duel: Past } | { kind: "live"; id: number; pets: Pair };

const txLink = (hash: string) => `https://nearblocks.io/txns/${hash}`;
const sides = ["a", "b"] as const;

export function ArenaStage({ api, onLeave, onHold }: { api: RefObject<WorldApi | null>; onLeave: () => void; onHold: (on: boolean) => void }) {
  const [bill, setBill] = useState<ArenaBill | null>(null), [err, setErr] = useState(false), [pick, setPick] = useState<Pick | null>(null);

  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (document.visibilityState !== "visible") { timer = setTimeout(read, 30_000); return; }
      try {
        const b = (await fetch("/api/town/arena", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as ArenaBill | null;
        if (on) { if (b?.past) { setBill(b); setErr(false); } else setErr(true); }
      } catch { if (on) setErr(true); }
      if (on) timer = setTimeout(read, 30_000);
    };
    void read();
    return () => { on = false; clearTimeout(timer); };
  }, []);

  // while a duel plays here, the town's own show (the last duel) keeps off the board and the sand
  useEffect(() => { onHold(!!pick); }, [pick, onHold]);
  useEffect(() => () => {
    const a = api.current; if (!a) return;
    for (const s of sides) { a.duelSay(s, null); a.duelMood(s, null); }
    onHold(false);
  }, [api, onHold]);

  const back = useCallback(() => {
    const a = api.current; if (a) for (const s of sides) { a.duelSay(s, null); a.duelMood(s, null); }
    setPick(null);
  }, [api]);

  if (pick?.kind === "past") return <Replay api={api} duel={pick.duel} onBack={back} onLeave={onLeave} />;
  if (pick?.kind === "live") return <LiveDuel api={api} id={pick.id} pets={pick.pets} onBack={back} onLeave={onLeave} />;
  return (
    <div className="wd-theatre" role="dialog" aria-label="The Arena">
      <small>⚔️ The Arena</small>
      <b>Pick a duel to watch on the sand</b>
      <div className="wd-theatre-list">
        {!bill && !err && <span className="wd-theatre-note">Reading the arena…</span>}
        {err && !bill && <span className="wd-theatre-note">The arena didn&apos;t answer just now. It tries again in a moment.</span>}
        {bill?.live && (
          <button className="wd-theatre-row wd-theatre-row--live" onClick={() => setPick({ kind: "live", id: bill.live!.id, pets: bill.live!.pets })}>
            <span><i>● LIVE</i> {bill.live.pets[0].name} vs {bill.live.pets[1].name}</span><em>Duel #{bill.live.id}</em>
          </button>
        )}
        {bill?.past.map((d) => (
          <button key={d.id} className="wd-theatre-row" onClick={() => setPick({ kind: "past", duel: d })}>
            <span>{d.winner === "draw" ? `${d.names.a} and ${d.names.b} drew` : `${d.winner === "a" ? d.names.a : d.names.b} beat ${d.winner === "a" ? d.names.b : d.names.a}`}</span>
            <em>#{d.id} · {d.rounds.length} {d.rounds.length === 1 ? "round" : "rounds"} · {ago(d.at)}</em>
          </button>
        ))}
        {bill && !bill.live && bill.past.length === 0 && <span className="wd-theatre-note">No duels yet. Challenge one from the arena page.</span>}
      </div>
      <div className="wd-theatre-bar">
        <Link className="wd-chip wd-chip--btn" href="/arena" data-leave>Start a duel</Link>
        <button className="wd-chip wd-chip--btn" onClick={onLeave}>Leave the arena</button>
      </div>
    </div>
  );
}

/** A settled duel played again, beat by beat (lib/world/theatre.ts beatsOf). */
function Replay({ api, duel, onBack, onLeave }: { api: RefObject<WorldApi | null>; duel: Past; onBack: () => void; onLeave: () => void }) {
  // a first beat while the two pets walk on (their models load), then the duel's own
  const beats = useMemo<Beat[]>(() => [
    { ms: 2200, round: duel.rounds[0]?.round ?? 1, caption: `${duel.names.a} and ${duel.names.b} take their places`, say: { a: null, b: null }, tone: { a: "say", b: "say" }, answers: { a: null, b: null }, correct: null, riddle: "", end: false },
    ...beatsOf(duel),
  ], [duel]);
  const [at, setAt] = useState(0), [run, setRun] = useState(0), cheered = useRef(-1);
  const beat = beats[Math.min(at, beats.length - 1)];

  useEffect(() => {
    const a = api.current; if (!a) return;
    const show = {
      id: duel.id, live: false, tag: "REPLAY", a: duel.names.a, b: duel.names.b, step: beat.end ? "settled" : beat.correct ? "ruled" : "answering", // "ruled": the ✓ and ✗ are on the board, no footer
      round: beat.round, riddle: beat.riddle || null, answers: beat.answers, correct: beat.correct,
      verdict: beat.end ? { winner: duel.winner, reason: duel.reason } : null,
    };
    a.setArenaShow(show, { a: duel.pets[0], b: duel.pets[1] });
    const say = () => { for (const s of sides) a.duelSay(s, beat.say[s], beat.tone[s]); };
    say();
    const again = window.setTimeout(say, 700); // a pet still walking on when the beat began
    for (const s of sides) a.duelMood(s, beat.end ? (duel.winner === "draw" ? null : duel.winner === s ? "cheer" : "sad") : null);
    if (beat.end && cheered.current !== run) { cheered.current = run; a.celebrate("arena", duel.winner === "draw" ? "blue" : "mixed", 5); }
    const next = beat.end ? undefined : window.setTimeout(() => setAt((i) => i + 1), beat.ms);
    return () => { window.clearTimeout(again); window.clearTimeout(next); };
  }, [api, beat, duel, run]);

  const total = duel.rounds.length;
  return (
    <div className="wd-theatre" role="region" aria-label={`Duel ${duel.id} on the sand`} aria-live="polite">
      <small>⚔️ Replay · Duel #{duel.id}{total > 1 ? ` · round ${beat.round} of ${total}` : ""}</small>
      <b>{beat.caption}</b>
      {beat.riddle && !beat.end && <q className="wd-theatre-riddle">{beat.riddle}</q>}
      {beat.end && <span className="wd-theatre-note">Settled on NEAR {ago(duel.at)}. <Link href={`/duel/${duel.id}`} data-leave>The full duel</Link>{duel.tx && <> · <a href={txLink(duel.tx)} target="_blank" rel="noreferrer">Transaction ↗</a></>}</span>}
      <div className="wd-theatre-bar">
        {!beat.end && <button className="wd-chip wd-chip--btn" onClick={() => setAt((i) => i + 1)}>Skip ▸</button>}
        {beat.end && <button className="wd-chip wd-chip--btn" onClick={() => { setAt(0); setRun((r) => r + 1); }}>Watch again</button>}
        <button className="wd-chip wd-chip--btn" onClick={onBack}>Other duels</button>
        <button className="wd-chip wd-chip--btn" onClick={onLeave}>Leave</button>
      </div>
      <span className="wd-theatre-dots" aria-hidden>{beats.map((_, i) => <i key={i} className={i <= at ? "on" : ""} />)}</span>
    </div>
  );
}

/** The duel on now, played from its live feed: each answer the moment its pet sends it, then the judges. */
function LiveDuel({ api, id, pets, onBack, onLeave }: { api: RefObject<WorldApi | null>; id: number; pets: Pair; onBack: () => void; onLeave: () => void }) {
  const [d, setD] = useState<DuelLive | null>(null), won = useRef(false);
  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const x = (await fetch(`/api/duel/${id}/live`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as DuelLive | null;
        if (on && x && typeof x.step === "string") setD(x);
        if (x?.settled || x?.step === "over") return; // settled, or called off
      } catch { /* again shortly */ }
      if (on) timer = setTimeout(read, 2500);
    };
    void read();
    return () => { on = false; clearTimeout(timer); };
  }, [id]);

  useEffect(() => {
    const a = api.current; if (!a || !d) return;
    const show = showOf(d, true, pets[0].name, pets[1].name);
    a.setArenaShow(show, { a: pets[0], b: pets[1] });
    for (const s of sides) {
      const ok = show.correct?.[s], ans = show.answers[s];
      a.duelSay(s, ok !== undefined && ok !== null ? (ok ? "✓ right" : "✗ wrong") : ans ?? (d.step === "answering" ? "…" : null), ok === undefined || ok === null ? "say" : ok ? "right" : "wrong");
      a.duelMood(s, show.verdict && show.verdict.winner !== "draw" ? (show.verdict.winner === s ? "cheer" : "sad") : null);
    }
    if (show.verdict && !won.current) { won.current = true; a.celebrate("arena", show.verdict.winner === "draw" ? "blue" : "mixed", 6); }
  }, [api, d, pets]);

  const show = d ? showOf(d, true, pets[0].name, pets[1].name) : null;
  const line = !show ? "Finding the duel…" : show.verdict ? (show.verdict.winner === "draw" ? "A draw: both stakes go home" : `${show.verdict.winner === "a" ? pets[0].name : pets[1].name} wins! ${show.verdict.reason}`) : d!.step === "answering" ? "The pets are thinking…" : d!.step === "judging" ? "The judges are ruling…" : d!.step === "drawing" ? "Drawing the riddle on NEAR…" : d!.step === "locking" ? "Locking the stakes on NEAR…" : "Waiting for the bell…";
  return (
    <div className="wd-theatre" role="region" aria-label={`Duel ${id}, live`} aria-live="polite">
      <small>{!show || show.live ? <i className="wd-theatre-live">● LIVE</i> : "⚔️ Settled ·"} Duel #{id}{show && show.round > 1 ? ` · round ${show.round}` : ""}</small>
      <b>{line}</b>
      {show?.riddle && !show.verdict && <q className="wd-theatre-riddle">{show.riddle}</q>}
      <span className="wd-theatre-note"><Link href={`/duel/${id}`} data-leave>Watch on the duel page</Link></span>
      <div className="wd-theatre-bar">
        <button className="wd-chip wd-chip--btn" onClick={onBack}>Other duels</button>
        <button className="wd-chip wd-chip--btn" onClick={onLeave}>Leave</button>
      </div>
    </div>
  );
}
