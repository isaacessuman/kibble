"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { TownFeed } from "../api/town/events/route";
import type { DuelLive } from "../api/duel/[id]/live/route";
import type { WorldApi } from "@/lib/world/engine";
import { ago, freshEvents, type TownEvent } from "@/lib/world/events";
import type { ArenaShow } from "@/lib/world/show";

const txLink = (hash: string) => `https://nearblocks.io/txns/${hash}`;
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/** A duel's live feed as the arena's scoreboard shows it: the round being played, or the last round of a settled one. */
export function showOf(d: DuelLive, live: boolean, a: string, b: string): ArenaShow {
  const last = d.rounds[d.rounds.length - 1];
  const settled = d.settled || d.step === "settled" || d.step === "over";
  return {
    id: d.id, live: live && !settled, a, b, step: d.step, round: d.round,
    riddle: d.riddle?.text ?? last?.riddle ?? null,
    answers: { a: d.answers.a ?? last?.answers.a ?? null, b: d.answers.b ?? last?.answers.b ?? null },
    correct: d.verdict?.correct ?? last?.correct ?? null,
    // a tied round with another to come carries a "draw" ruling for that round only: not the duel's result
    verdict: d.verdict && !(d.step === "drawing" && !settled) ? { winner: d.verdict.winner, reason: d.verdict.reason } : null,
  };
}

/* What just happened on NEAR, shown in the town: fireworks where it happened, a card for a moment, and the arena's
   scoreboard playing the duel on now (or the last one) with the two pets on the sand. Polls /api/town/events. */
/** `hold`: the arena is playing a duel someone picked, so the town's own show keeps off its board and sand. */
export function useTownFeed(api: RefObject<WorldApi | null>, ready: boolean, quiet: boolean, hold = false) {
  const [feed, setFeed] = useState<TownFeed | null>(null), [flash, setFlash] = useState<TownEvent | null>(null);
  const seen = useRef(new Set<string>()), first = useRef(true), quietRef = useRef(quiet);
  quietRef.current = quiet;

  useEffect(() => {
    if (!ready) return;
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    const shows: Array<ReturnType<typeof setTimeout>> = [];
    const read = async () => {
      if (visible()) {
        try {
          const f = (await fetch("/api/town/events", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as TownFeed | null;
          if (on && f?.events) {
            setFeed(f);
            const fresh = freshEvents(f.events, seen.current, first.current);
            first.current = false;
            // the newest two at most: a burst of adoptions is one show, not ten
            fresh.slice(0, 2).forEach((e, i) => shows.push(setTimeout(() => api.current?.celebrate(e.place, e.palette, e.kind === "duel" ? 5 : 3), i * 2200)));
            if (fresh[0] && !quietRef.current) setFlash(fresh[0]);
          }
        } catch { /* the next pass tries again */ }
      }
      if (on) timer = setTimeout(read, 20_000);
    };
    void read();
    return () => { on = false; clearTimeout(timer); shows.forEach(clearTimeout); };
  }, [ready, api]);

  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 9000); return () => clearTimeout(t); }, [flash]);

  // the arena's scoreboard: every few seconds while a duel is being played, once for the last one
  const arena = feed?.arena ?? null, arenaKey = arena ? `${arena.id}:${arena.live}` : "";
  useEffect(() => {
    if (!ready || hold) return;
    if (!arena) { api.current?.setArenaShow(null); return; }
    let on = true, timer: ReturnType<typeof setTimeout> | undefined, won = false;
    const [pa, pb] = arena.pets;
    const read = async () => {
      if (visible()) {
        try {
          const d = (await fetch(`/api/duel/${arena.id}/live`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as DuelLive | null;
          if (on && d && typeof d.step === "string") {
            const show = showOf(d, arena.live, pa.name, pb.name);
            api.current?.setArenaShow(show, { a: pa, b: pb });
            // the verdict landing while you watch: fireworks for the winner
            if (arena.live && show.verdict && !won) { won = true; api.current?.celebrate("arena", show.verdict.winner === "draw" ? "blue" : "gold", 6); }
            if (!show.live) return; // settled: nothing more to read
          }
        } catch { /* again shortly */ }
      }
      if (on) timer = setTimeout(read, arena.live ? 3000 : 30_000);
    };
    void read();
    return () => { on = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the duel or its liveness changes
  }, [ready, arenaKey, hold]);

  return { feed, flash, dismiss: () => setFlash(null) };
}

/** The moment something happens: a card that links to it. */
export function FeedCard({ e, onClose }: { e: TownEvent; onClose: () => void }) {
  return (
    <div key={e.id} className="wd-now wd-chain" role="status">
      <small>On NEAR · {ago(e.at)}</small>
      <b>{e.text}</b>
      <span className="wd-chain-links"><Link href={e.href} data-leave>See it</Link>{e.tx && <a href={txLink(e.tx)} target="_blank" rel="noreferrer">Transaction ↗</a>}<button onClick={onClose} aria-label="Dismiss">✕</button></span>
    </div>
  );
}

/** Everything the town showed lately, each with its link and transaction. */
export function FeedPanel({ feed, onClose }: { feed: TownFeed | null; onClose: () => void }) {
  const list = feed?.events ?? [];
  return (
    <div className="wd-panel" role="dialog" aria-label="What just happened on NEAR">
      <h2>📡 Just now on NEAR</h2>
      <p>Duels and adoptions from the Kibble contracts in the last day. A new one sets off fireworks: over the Arena for a duel, the Shelter for an adoption.</p>
      <div className="wd-list">
        {!feed && <div className="wd-item wd-item--plain"><b>Reading the chain…</b><span>A moment.</span></div>}
        {feed && list.length === 0 && <div className="wd-item wd-item--plain"><b>Quiet for now</b><span>Nothing on chain in the last day yet.</span></div>}
        {list.map((e) => (
          <div key={e.id} className="wd-item wd-item--plain wd-chain-row">
            <b>{e.text}</b>
            <span>{ago(e.at)} · <Link href={e.href} data-leave>See it</Link>{e.tx && <> · <a href={txLink(e.tx)} target="_blank" rel="noreferrer">Transaction ↗</a></>}</span>
          </div>
        ))}
      </div>
      {feed?.arena && <p className="wd-small">The board over the Arena is playing duel #{feed.arena.id}{feed.arena.live ? ", live now" : ", the last one settled"}.</p>}
      <div className="wd-row"><button className="wd-btn wd-btn--2" onClick={onClose}>Close</button></div>
    </div>
  );
}
