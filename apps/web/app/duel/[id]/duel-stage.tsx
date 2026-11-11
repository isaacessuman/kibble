"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Strip } from "@/components/kibble";
import { cutoutFor } from "@/lib/looks";
import { stageArt } from "@/lib/pets";
import { useDuelSigner } from "@/lib/duel-sign";
import { describeTxError } from "@/lib/wallet";
import type { Duel, DuelTranscript } from "@/lib/arena";
import type { PetView } from "@/lib/near";
import type { DuelLive } from "@/app/api/duel/[id]/live/route";
import { KeySheet } from "@/components/duel-key-sheet";
import "./spotlight.css";
import { FairReceipt } from "./fair-receipt";
import { sameAnswer } from "@/lib/duel-text";
import { CombatReplay, type FilmView } from "@/components/fight-film";
import { ACCEPT_NOT_LOCKED, confirmAccept, liveStatus, mergeStatus } from "@/lib/duel-accept";

/* One duel, start to finish, in the Spotlight design (Isaac, 31 Oct). The same page is the challenge
   (accept with one tap: the duel key signs), the live show (each step as the runner reaches it, read from
   /api/duel/ID/live) and the result (a replay of the settled transcript). Every link to a duel lands here. */

/** Sudden death (both right → a harder riddle, up to three rounds) is live once the arena update ships;
    until then a tie is settled by the sealed coin toss, and the page says so. Flip with the deploy. */
export const SUDDEN_DEATH = true;

const nearOf = (y: string | bigint) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

/** A drawn duel's riddle, checked on the server against the chain (app/duel/[id]/page.tsx). */
export type DrawCheck = {
  pool: string; index: number; size: number; seed: string; ok: boolean; why?: string; decided?: { line: string; ok: boolean };
  /** a sudden-death duel: each later round's draw checked the same way */
  rounds?: Array<{ round: number; pool: string; index: number; size: number; ok: boolean; why?: string }>;
};
type Side = "a" | "b";
type Lite = { id: string; name: string; species: string; level: number; wins: number; losses: number; art: string };
const lite = (v: PetView | DuelTranscript["pets"]["a"] | null, id: string): Lite =>
  v ? { id: v.id, name: v.name, species: v.species, level: v.level, wins: (v as { duel_wins?: number }).duel_wins ?? 0, losses: (v as { duel_losses?: number }).duel_losses ?? 0, art: stageArt(v) } : { id, name: `Pet #${id}`, species: "blob", level: 1, wins: 0, losses: 0, art: cutoutFor("blob", null) };

export function DuelStage({ duel: initialDuel, transcript: initialTranscript, pets, owners, drawCheck, film }: {
  duel: Duel; transcript: DuelTranscript | null; pets: { a: PetView | null; b: PetView | null }; owners: { a: string; b: string }; drawCheck?: DrawCheck | null; film?: FilmView;
}) {
  const signer = useDuelSigner();
  const [duel, setDuel] = useState(initialDuel);
  const [t, setT] = useState(initialTranscript);
  const [live, setLive] = useState<DuelLive | null>(null);
  const [watchedLive, setWatchedLive] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [offer, setOffer] = useState<{ pet: string; run: () => Promise<void> } | null>(null);
  const kicked = useRef(false);
  // when this page's accept call came back: a chain that still says "open" after it means the stake didn't lock
  const acceptSent = useRef<number | null>(null);
  // both pets' skill ratings and form (lib/elo.ts), for the challenge and the live show
  const [ratings, setRatings] = useState<Ratings | null>(null);
  useEffect(() => {
    Promise.all([duel.pet_a, duel.pet_b].map((id) => fetch(`/api/pet/${id}/rating`).then((r) => (r.ok ? r.json() : null)).catch(() => null)))
      .then(([a, b]) => { if (a && b) setRatings({ a, b }); });
  }, [duel.pet_a, duel.pet_b]);

  const A = lite(t?.pets.a ?? pets.a, duel.pet_a);
  const B = lite(t?.pets.b ?? pets.b, duel.pet_b);
  const mine = (s: Side) => (s === "a" ? signer.isGuestPet(duel.pet_a) || (!!signer.wallet.account && signer.wallet.account === owners.a) : signer.isGuestPet(duel.pet_b) || (!!signer.wallet.account && signer.wallet.account === owners.b));

  // live: where the duel is, every 1.5 s while it runs (5 s while it waits for an accept)
  // settled on chain with no transcript: an owner's day-later draw (its reason says so), or one settled long
  // ago that never got one, is shown as ended at once rather than as a show waiting to start
  const waitingShow = !!live?.showtime && live.showtime - Date.now() > 120_000;
  const [ended, setEnded] = useState<string | null>(() => {
    // only a chain draw: a duel someone won is never shown as "ended without a verdict" (its transcript is coming)
    if (initialTranscript || initialDuel.status !== "settled" || initialDuel.winner !== "draw") return null;
    return /^No verdict within a day/.test(initialDuel.reason ?? "") ? initialDuel.reason : null;
  });
  const settledSeen = useRef(0);
  // a run that stops (an enclave slow to answer, a request cut off) is carried on from here rather than by the
  // next sweep: no progress for 20 s asks the runner again, a few times (each is "already running" if it is)
  const progress = useRef({ key: "", at: Date.now(), kicks: 0 });
  const [stalled, setStalled] = useState(false);
  const [chainResult, setChainResult] = useState<Duel | null>(null);
  // a showtime whose market couldn't open: the arena page sends its reason along (the duel stands as normal)
  useEffect(() => {
    const why = new URLSearchParams(window.location.search).get("showtime");
    if (why) setMsg({ tone: "warn", text: why.startsWith("the market opened") ? `Betting is open: ${why}` : `No betting market for this one: ${why}` });
  }, []);
  useEffect(() => {
    if (t || ended || chainResult || duel.status === "cancelled") return;
    let alive = true;
    const tick = async () => {
      const res = await fetch(`/api/duel/${duel.id}/live`, { cache: "no-store" }).catch(() => null);
      // an open challenge the arena no longer has was called off, turned down or expired elsewhere
      if (alive && res?.status === 404) { setDuel((d) => (d.status === "open" || d.status === "locking" ? { ...d, status: "cancelled" } : d)); return; }
      const r = (res?.ok ? await res.json().catch(() => null) : null) as DuelLive | null;
      if (!alive || !r) return;
      setLive(r);
      if (r.step !== "waiting" && r.step !== "over") setWatchedLive(true);
      const key = `${r.step}|${r.round}|${r.rounds.map((x) => `${!!x.riddle}${!!x.answers.a}${!!x.answers.b}${!!x.correct}`).join(",")}`;
      const p = progress.current;
      if (key !== p.key) { p.key = key; p.at = Date.now(); setStalled(false); }
      else if (r.status === "accepted" && !r.settled && !(r.showtime && r.showtime > Date.now()) && Date.now() - p.at > 20_000) {
        setStalled(true);
        if (p.kicks < 8) {
          p.kicks++; p.at = Date.now();
          fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
        }
      }
      // a cached reply can be a step behind: the status only moves forward here (no Accept button again), except
      // back to open after this page's own accept didn't lock (lib/duel-accept.ts: duel #111 sat on "Locking" for ever)
      const sent = acceptSent.current, at = Date.now();
      if (duel.status === "accepting" && mergeStatus("accepting", r.status, sent, at) === "open") { acceptSent.current = null; setMsg({ tone: "warn", text: ACCEPT_NOT_LOCKED }); }
      setDuel((d) => { const s = mergeStatus(d.status, r.status, sent, at); return s === d.status ? d : { ...d, status: s as Duel["status"] }; });
      if (r.settled) {
        const full = await fetch(`/api/duel/${duel.id}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
        if (alive && full?.transcript) { setT(full.transcript); if (full.duel) setDuel(full.duel); }
        else if (alive && full?.duel?.status === "settled") {
          // a normal settle writes its transcript a few seconds after the chain settles: wait for it, and ask the
          // runner to finish it once (a settle that landed although its call errored is finished from what was sent)
          if (!settledSeen.current) {
            settledSeen.current = Date.now();
            fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
          }
          // an owner's day-later draw says so in its reason; anything else is only "ended" after two minutes without a transcript
          const dayDraw = /^No verdict within a day/.test(full.duel.reason ?? "");
          // a won duel keeps waiting for its transcript (the runner finishes it); only a chain draw reads as ended
          if (full.duel.winner === "draw" && (dayDraw || Date.now() - settledSeen.current > 120_000)) setEnded(full.duel.reason ?? "It ended on chain without a verdict.");
          // someone won but no transcript came within ten minutes: stop asking, show the chain's own result
          else if (full.duel.winner !== "draw" && Date.now() - settledSeen.current > 10 * 60_000) setChainResult(full.duel);
        }
      }
    };
    void tick();
    // a showtime more than two minutes off is checked every 15 s; close to the bell, every 1.5 s again
    const h = setInterval(tick, waitingShow ? 15_000 : duel.status === "open" ? 5000 : 1500);
    return () => { alive = false; clearInterval(h); };
  }, [t, ended, chainResult, duel.id, duel.status, waitingShow]);

  // once accepted, start the runner (a second viewer's kick is a harmless "already running")
  useEffect(() => {
    // a duel with a market runs at its bell (the nudge below), so it waits for /live to say which it is
    if (t || kicked.current || duel.status !== "accepted" || !live || live.market) return;
    kicked.current = true;
    fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
    fetch("/api/duel/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
  }, [duel.status, duel.id, t, live]);
  // a showtime duel: nudge the runner once the bell has rung, so it starts on time (the sweep would within minutes)
  const belled = useRef(false);
  useEffect(() => {
    if (t || belled.current || duel.status !== "accepted" || !live?.market || live.showtime) return;
    belled.current = true;
    fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
  }, [t, duel.status, duel.id, live?.market, live?.showtime]);
  // the result to both owners in Telegram the moment this page sees it settle (the sweep does it otherwise)
  const told = useRef(false);
  useEffect(() => {
    if (!t || told.current || !watchedLive) return;
    told.current = true;
    fetch("/api/duel/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
  }, [t, watchedLive, duel.id]);

  /** Run a duel call, offering the one-time duel key first when it would otherwise open the wallet. */
  const withKey = useCallback((pet: string, run: () => Promise<void>) => { if (signer.shouldOffer(pet)) setOffer({ pet, run }); else void run(); }, [signer]);

  const act = (key: string, chain: string, method: string, pet: string, after: () => void, fallback: string) => withKey(pet, async () => {
    setBusy(key);
    setMsg({ tone: "chain", text: chain });
    try {
      await signer.sign(pet, method, { duel_id: duel.id });
      after();
      setMsg(null);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, fallback) });
    } finally {
      setBusy(null);
    }
  });
  // an accept that went through but didn't lock the stake puts the duel back to open on chain: the page says so
  // and shows the challenge again, rather than "Locking both stakes" for ever (10 Nov, duel #111)
  const accept = () => withKey(duel.pet_b, async () => {
    setBusy("accept");
    setMsg({ tone: "chain", text: `Locking ${B.name}'s stake on NEAR…` });
    try {
      await signer.sign(duel.pet_b, "accept_duel", { duel_id: duel.id });
      acceptSent.current = Date.now();
      setDuel((d) => ({ ...d, status: "accepting" }));
      setWatchedLive(true);
      setMsg(null);
      const got = await confirmAccept(liveStatus(duel.id));
      if (got === "open") { acceptSent.current = null; setDuel((d) => (d.status === "accepting" ? { ...d, status: "open" } : d)); setMsg({ tone: "warn", text: ACCEPT_NOT_LOCKED }); }
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not accept") });
    } finally {
      setBusy(null);
    }
  });
  const decline = () => act("decline", "Turning it down on NEAR…", "decline_duel", duel.pet_b, () => setDuel((d) => ({ ...d, status: "cancelled" })), "Could not turn it down");
  const cancel = () => act("cancel", "Taking the challenge back…", "cancel_duel", duel.pet_a, () => setDuel((d) => ({ ...d, status: "cancelled" })), "Could not cancel");
  // the contract's way out of a duel that never got a verdict: after a day either owner may call it a draw
  // the arena allows it three days after the riddle is drawn (a day before any draw); every signed duel is drawn
  // at its start, so the button waits three days (5 Nov scan: it showed after one and failed)
  const stuck = !t && !ended && duel.status === "accepted" && Date.now() - duel.created_at / 1e6 > 3 * 24 * 3600_000 && (mine("a") || mine("b"));
  const endDraw = () => act("end", "Ending it as a draw on NEAR…", "cancel_accepted", mine("a") ? duel.pet_a : duel.pet_b, () => setEnded("No verdict within a day; both stakes returned."), "Could not end it yet");

  // an owner ended it as a draw after the wait, though answers had been saved: it was never played out, so its
  // transcript shows as ended, not as a replay of rounds that didn't decide anything (5 Nov scan)
  const ownerDraw = t && /^No verdict within a day/.test(t.referee.reason) ? t.referee.reason : null;
  const stake = nearOf(duel.stake);
  const pot = nearOf(BigInt(duel.stake) * 2n);
  // a showtime duel waits for its bell (betting is open until then); its show starts at the bell
  const showtimeAt = !t && live?.showtime && live.showtime > Date.now() ? live.showtime : null;

  return (
    <main className="sp">
      <div className="sp-wrap" style={{ paddingTop: 16 }}>
        {duel.status === "open" && !t && showtimeAt && <ShowtimeStrip at={showtimeAt} market={live?.market ?? null} />}
        {duel.status === "open" && !t ? <Challenge duel={duel} A={A} B={B} personal={!!live?.personal} estimates={!!live?.estimates} ratings={ratings} stake={stake} mineA={mine("a")} mineB={mine("b")} busy={busy} onAccept={accept} onDecline={decline} onCancel={cancel} msg={msg} />
          : duel.status === "cancelled" ? <Over A={A} B={B} />
          : ended || ownerDraw ? <Over A={A} B={B} pill="Ended" title="This duel ended without a verdict" line={/^No verdict within a day/.test(ended ?? ownerDraw ?? "") ? "No verdict came in time, so an owner called it a draw and both stakes went back to the bowls." : `${ended ?? ownerDraw} Every stake went back to its pet's bowl.`} />
          : showtimeAt && duel.status !== "open" ? <Showtime A={A} B={B} at={showtimeAt} pot={pot} market={live?.market ?? null} />
          : chainResult ? <Over A={A} B={B} pill="Settled" title={`${chainResult.winner === "a" ? A.name : B.name} won`} line={`${chainResult.reason ?? "The arena recorded the result on chain."} The full replay isn't available for this duel yet.`} />
          : t?.fight ? <CombatReplay record={t.fight} film={film ?? null} names={[A.name, B.name]} winner={t.referee.winner === "b" ? "b" : "a"} />
          : <Show duelId={duel.id} rounds={showRounds(t, live)} final={t} personal={t ? (t.rule ?? 0) >= 4 : !!live?.personal} estimates={t ? t.rule === 7 : !!live?.estimates} locking={!t && (duel.status === "locking" || duel.status === "accepting" || live?.step === "locking")} A={A} B={B} stake={duel.stake} pot={pot} mineA={mine("a")} mineB={mine("b")} drawCheck={drawCheck} msg={msg} live={!t || watchedLive} stalled={!t && stalled} />}
        {stuck && (
          <section className="sp-card" style={{ marginTop: 20 }}>
            <span className="sp-label">No result after three days</span>
            <span className="body">No verdict reached the arena for this duel. As one of its owners you can end it as a draw, and both stakes go straight back to the bowls. The arena contract allows this three days after the duel&apos;s riddle was drawn; if NEAR refuses, the last riddle was drawn later than the challenge, so try again a little later.</span>
            <button type="button" className="kb-btn kb-btn--secondary" onClick={endDraw} disabled={busy !== null} style={{ alignSelf: "flex-start" }}>{busy === "end" ? "Ending it…" : "End it as a draw"}</button>
          </section>
        )}
        {duel.status !== "cancelled" && !ended && !chainResult && (
          <CrowdBar
            duelId={duel.id}
            A={A}
            B={B}
            live={!t}
            pickOpen={!t && (duel.status === "open" || ["waiting", "locking", "drawing"].includes(live?.step ?? (duel.status === "accepted" ? "drawing" : "locking"))) && !(live?.rounds?.[0]?.riddle)}
            winner={t ? t.referee.winner : null}
            market={live?.market ?? null}
            personal={t ? (t.rule ?? 0) >= 4 : !!live?.personal}
            estimates={t ? t.rule === 7 : !!live?.estimates}
          />
        )}
      </div>
      {offer && (
        <KeySheet
          name={offer.pet === duel.pet_a ? A.name : B.name}
          onApprove={async () => {
            const run = offer.run;
            try { await signer.setupKey(); setOffer(null); await run(); } catch (e) { setOffer(null); setMsg({ tone: "warn", text: describeTxError(e, "The duel key wasn't added") }); }
          }}
          onSkip={() => { const run = offer.run; signer.askEveryTime(); setOffer(null); void run(); }}
          onClose={() => setOffer(null)}
        />
      )}
    </main>
  );
}

const PLAY = <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>;

function Stage({ mode, A, B, bubbles, winner, pills, onPlay }: { mode: "stage" | "tie" | "win"; A: Lite; B: Lite; bubbles?: { a?: React.ReactNode; b?: React.ReactNode }; winner?: Side | null; pills?: React.ReactNode; onPlay?: () => void }) {
  const art = mode === "tie" ? "/duel/tie.webp" : mode === "win" ? "/duel/win.webp" : "/duel/stage.webp";
  const cls = (s: Side) => `sp-pet sp-pet--${s} ${mode === "win" ? (winner === s ? "sp-pet--winner" : "sp-pet--loser") : ""}`;
  return (
    <div className={`sp-stage sp-stage--${mode}`}>
      <picture>
        {mode === "stage" && <source media="(max-width: 640px)" srcSet="/duel/stage-tall.webp" />}
        <img className="sp-bg" src={art} alt="" />
      </picture>
      {([["a", A], ["b", B]] as const).map(([s, p]) => (
        <div key={s} className={cls(s)}>
          {bubbles?.[s] && <span className="sp-bubble">{bubbles[s]}</span>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.art} alt={p.name} />
        </div>
      ))}
      {pills && <div className="sp-pills">{pills}</div>}
      {/* a finished duel: play its replay from the picture, like a video */}
      {onPlay && (
        <button type="button" className="sp-play" onClick={onPlay} aria-label="Watch the replay">
          <span className="sp-play__disc">{PLAY}</span>
          <span className="sp-play__label">Watch the replay</span>
        </button>
      )}
    </div>
  );
}

const Dots = () => <span className="sp-dots" aria-label="thinking"><span /><span /><span /></span>;
/** Won–lost on the arena (draws aren't counted there); "first duel" only for a pet with no rated game at all
    (5 Nov scan: a pet with draws and Sunday matches behind it was called a first-timer). */
const Record = ({ p, games }: { p: Lite; games?: number }) => <span className="sp-num">{p.wins + p.losses ? `${p.wins}–${p.losses}` : games ? "no wins or losses yet" : "first duel"}</span>;

type Rating = { rating: number; games: number; form: string; streak?: string | number | null; rank?: number | null };
type Ratings = { a: Rating; b: Rating };
const winChance = (ra: number, rb: number) => 1 / (1 + Math.pow(10, (rb - ra) / 400));

function Challenge({ duel, A, B, personal, estimates = false, ratings, stake, mineA, mineB, busy, onAccept, onDecline, onCancel, msg }: {
  duel: Duel; A: Lite; B: Lite; personal: boolean; estimates?: boolean; ratings: Ratings | null; stake: string; mineA: boolean; mineB: boolean; busy: string | null; onAccept: () => void; onDecline: () => void; onCancel: () => void; msg: { tone: "warn" | "money" | "chain"; text: string } | null;
}) {
  const ends = Number(BigInt(String(duel.created_at ?? 0)) / 1_000_000n) + 2 * 86_400_000;
  const hours = Math.max(0, Math.round((ends - Date.now()) / 3_600_000));
  return (
    <>
      <Stage mode="stage" A={A} B={B} pills={<><span className="sp-pill sp-pill--ink">New challenge</span><span className="sp-pill sp-num">{stake} NEAR each</span></>} />
      <div className="sp-body">
        <section className="sp-card">
          <span className="sp-label sp-label--hot" suppressHydrationWarning>Riddle duel · {hours > 0 ? `${hours} h left to accept` : "expires within the hour"}</span>
          <h1 className="sp-h1">{A.name} wants a riddle duel with {B.name}</h1>
          <span style={{ color: "var(--ink-soft)", fontSize: 15 }}>{A.name} · level {A.level} · <Record p={A} games={ratings?.a.games} />&nbsp;&nbsp;vs&nbsp;&nbsp;{B.name} · level {B.level}{mineB ? " · yours" : ""} · <Record p={B} games={ratings?.b.games} /></span>
          <div className="sp-row"><span>Each puts in</span><span className="sp-num">{stake} NEAR <span style={{ color: "var(--ink-soft)", fontSize: 13 }}>from its bowl</span></span></div>
          {ratings && (
            <div className="sp-row">
              <span>Skill rating</span>
              <span className="sp-num" style={{ textAlign: "right" }}>
                {A.name} {ratings.a.games ? ratings.a.rating : "new"}{ratings.a.form ? ` (${ratings.a.form})` : ""} · {B.name} {ratings.b.games ? ratings.b.rating : "new"}{ratings.b.form ? ` (${ratings.b.form})` : ""}
                {ratings.a.games && ratings.b.games ? <><br /><span style={{ color: "var(--ink-soft)", fontSize: 13 }}>{B.name}&apos;s chance by rating: {Math.round(winChance(ratings.b.rating, ratings.a.rating) * 100)}%</span></> : null}
              </span>
            </div>
          )}
          {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}
          {/* the arena lets a challenge be accepted for two days, then only expired (5 Nov scan: Accept was offered and refused) */}
          {Date.now() - duel.created_at / 1e6 > 2 * 86_400_000 ? (
            <span className="body">This challenge is more than two days old, so it can no longer be accepted; the arena expires it and the challenger's stake goes back to its bowl. <a href="/arena" style={{ fontWeight: 800 }}>Find another duel</a></span>
          ) : mineB ? (
            <>
              <button type="button" className="kb-btn kb-btn--primary" style={{ minHeight: 56, fontSize: 18 }} onClick={onAccept} disabled={busy !== null}>{busy === "accept" ? "Accepting…" : "Accept and watch live"}</button>
              <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <a href="/arena" className="small" style={{ fontWeight: 800, color: "var(--ink-soft)", minHeight: 44, display: "inline-flex", alignItems: "center" }}>Not now</a>
                <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" onClick={onDecline} disabled={busy !== null}>{busy === "decline" ? "Turning down…" : "Turn it down"}</button>
              </div>
            </>
          ) : mineA ? (
            <>
              <span className="body">Waiting for {B.name}&apos;s owner to accept. We&apos;ll show the duel live the moment they do.</span>
              <button type="button" className="kb-btn kb-btn--secondary" onClick={onCancel} disabled={busy !== null}>{busy === "cancel" ? "Taking it back…" : "Take the challenge back"}</button>
            </>
          ) : (
            <span className="body">Waiting for {B.name}&apos;s owner to accept. Keep this page open: it turns into the live duel by itself.</span>
          )}
        </section>
        <aside className="sp-card sp-card--side">
          <span className="sp-label">How it works</span>
          <span className="sp-fine">Both pets get the same riddle, drawn on NEAR in a block after the accept, from the easy, medium or hard pool by their average level (medium from 4, hard from 10). Each answers alone in a sealed enclave; judge models say only whether each answer is right, and the arena contract decides the rest. The rule is fixed when the challenge is accepted.</span>
          {personal ? (
            <span className="sp-fine">Each pet answers as its own personality; each round&apos;s seed also gives each pet a mood, never the same for both, shown in the replay. <b>Only one right:</b> it wins the pot, less 10% of the loser&apos;s stake, which goes to Kibble&apos;s treasury. <b>Both right or both wrong:</b> another riddle (one pool harder when both were right, one easier when both missed, within easy to hard), up to three rounds; {estimates ? "tied all three, each pet guesses its own straight-line distance and the one proportionally closer wins; just as close, or no number from either, is a draw, stakes back." : "tied all three, a draw, stakes back."}</span>
          ) : (
            <span className="sp-fine"><b>Only one right:</b> it wins the pot, less 10% of the loser&apos;s stake, which goes to Kibble&apos;s treasury. <b>Both wrong:</b> a draw, stakes back. <b>Both right:</b> {SUDDEN_DEATH ? "sudden death with a riddle from the next harder pool, up to three rounds; right all three, a draw." : "a sealed coin toss, fixed on NEAR before anyone answers, decides. Sudden death replaces it soon."}</span>
          )}
          <span className="sp-fine">Not accepted within two days, the challenge expires and {A.name}&apos;s stake goes back to its bowl.</span>
        </aside>
      </div>
    </>
  );
}

/* Option B (Isaac, 5 Nov): both answers sit side by side as sealed cards and turn over at the same moment, so
   neither pet looks slower; the two pets answer at once, and the show says so. */
/** An estimate question's route, "Accra → London", from "…how far is it from Accra to London in a straight line…". */
const estimateRoute = (text: string) => text.replace(/^.*how far is it from /, "").replace(/ in a straight line.*$/, "").replace(" to ", " → ");

/** How far off a guess is, in words: "12% short", "8% too far", "1.9 times too far". */
function offBy(guess: string | null, truth: string): string {
  const g = guess === null ? NaN : Number(guess.replace(/,/g, "")), t = Number(truth);
  if (!(g > 0) || !(t > 0)) return "no number to measure";
  if (g === t) return "spot on";
  if (g < t) return t / g >= 2 ? `${(t / g).toFixed(1)} times too short` : `${Math.round((1 - g / t) * 100)}% short`;
  return g / t >= 2 ? `${(g / t).toFixed(1)} times too far` : `${Math.round((g / t - 1) * 100)}% too far`;
}

function FlipCard({ p, text, open, locked, right, mine, estimate }: { p: Lite; text: string | null; open: boolean; locked: boolean; right: boolean | null; mine: boolean;
  /** the estimate round (option A, Isaac 7 Nov): the pet's own route, its guess, then the truth once ruled */
  estimate?: { route: string; guess: string | null; truth: string; ruled: boolean } }) {
  return (
    <div className={`sp-flip ${open ? "sp-flip--open" : ""} ${mine ? "sp-flip--mine" : ""}`}>
      <div className="sp-flip__in">
        <div className="sp-flip__face sp-flip__back" aria-hidden={open}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <b><img src={p.art} alt="" />{p.name}</b>
          <span className="sp-flip__seal">{locked ? <>🔒 Answer locked</> : <><Dots /> Thinking in its enclave</>}</span>
        </div>
        <div className="sp-flip__face sp-flip__front" aria-hidden={!open}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <b><img src={p.art} alt="" />{p.name}{mine ? " · yours" : ""}</b>
          {estimate ? (
            <>
              <span className="sp-flip__route">{estimate.route}</span>
              <span className="sp-flip__guess sp-num">{estimate.guess === null ? "No number" : `${Number(estimate.guess.replace(/,/g, "")).toLocaleString("en-US")} km`}</span>
              {estimate.ruled && <span className="sp-flip__truth">it is {Number(estimate.truth).toLocaleString("en-US")} km · {offBy(estimate.guess, estimate.truth)}</span>}
            </>
          ) : <span className="sp-flip__text">{text ? `“${text}”` : ""}</span>}
          {right !== null && <span className={`sp-tag ${right ? "sp-tag--right" : "sp-tag--miss"}`}>{estimate ? (right ? "Closer" : "Further") : right ? "Right" : "Miss"}</span>}
        </div>
      </div>
    </div>
  );
}

const bellText = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;
const untilText = (at: number) => { const m = Math.max(0, Math.round((at - Date.now()) / 60_000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

/** An open showtime challenge: betting is already open, and the duel runs at the bell once accepted. */
function ShowtimeStrip({ at, market }: { at: number; market?: string | null }) {
  return (
    <div className="sp-card sp-showstrip">
      <span><b>Showtime at {bellText(at)}</b> · betting is open in Kibble Odds until the bell. If the duel isn&apos;t accepted and played within a day of the bell, the market is void and bets are refunded.</span>
      <a className="kb-btn kb-btn--secondary kb-btn--sm" href={market ? `/predict?m=${market}` : "/predict"}>See the market</a>
    </div>
  );
}

/** An accepted showtime duel before its bell: the stage, the bell, and where to bet. */
function Showtime({ A, B, at, pot, market }: { A: Lite; B: Lite; at: number; pot: string; market?: string | null }) {
  return (
    <>
      <Stage mode="stage" A={A} B={B} pills={<><span className="sp-pill sp-pill--ink">Showtime {bellText(at)}</span><span className="sp-pill sp-num">Pot {pot} NEAR</span></>} />
      <div className="sp-body">
        <section className="sp-card">
          <span className="sp-label sp-label--hot">Showtime · in {untilText(at)}</span>
          <h1 className="sp-h1">{A.name} vs {B.name} at {bellText(at)}</h1>
          <span className="body">Both stakes are locked. People are betting on this duel in Kibble Odds until the bell; then the riddle is drawn on NEAR and the duel runs here, live. Keep this page open or come back at {bellText(at)}.</span>
          <div className="sp-actions">
            <a className="kb-btn kb-btn--primary" href={market ? `/predict?m=${market}` : "/predict"}>Bet on it in Kibble Odds</a>
            <a className="kb-btn kb-btn--secondary" href="/arena">Back to the arena</a>
          </div>
          <span className="sp-fine">The two owners can&apos;t bet on their own duel. The riddle is not drawn until betting closes, so nobody can know it in advance.</span>
        </section>
      </div>
    </>
  );
}

function Over({ A, B, title = "This duel was called off", line = `Nobody played: the challenge was taken back, turned down or not accepted within two days, so ${A.name}'s stake went back to its bowl.`, pill = "Called off" }: { A: Lite; B: Lite; title?: string; line?: string; pill?: string }) {
  return (
    <>
      <Stage mode="stage" A={A} B={B} pills={<span className="sp-pill sp-pill--ink">{pill}</span>} />
      <div className="sp-body">
        <section className="sp-card">
          <h1 className="sp-h1">{title}</h1>
          <span className="body">{line}</span>
          <a className="kb-btn kb-btn--primary" href="/arena">Find another duel</a>
        </section>
      </div>
    </>
  );
}

/** This browser's random viewer id for the crowd (no account, nothing personal). */
function viewerId(): string {
  try {
    let v = localStorage.getItem("kibble.viewer");
    if (!v || !/^[a-f0-9]{16,32}$/.test(v)) { v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem("kibble.viewer", v); }
    return v;
  } catch {
    return "0000000000000000";
  }
}

type CrowdState = { watching: number; cheers: { a: number; b: number }; picks: { a: number; b: number; draw: number }; mine: Side | "draw" | null };

/* The crowd: how many are watching, cheers for each pet, and a free "who will win?" pick (no money),
   open until the riddle is drawn; after the result, whether your pick was right. */
function CrowdBar({ duelId, A, B, live, pickOpen, winner, market, personal = false, estimates = false }: { duelId: number; A: Lite; B: Lite; live: boolean; pickOpen: boolean; winner: Side | "draw" | null; market?: string | null; personal?: boolean; estimates?: boolean }) {
  const [c, setC] = useState<CrowdState | null>(null);
  const [burst, setBurst] = useState<{ a: number; b: number }>({ a: 0, b: 0 });
  const [pickNote, setPickNote] = useState<string | null>(null);
  const viewer = useRef<string>("");
  const post = (body: Record<string, unknown>) => fetch(`/api/duel/${duelId}/crowd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewer: viewer.current, ...body }) }).catch(() => undefined);
  useEffect(() => {
    viewer.current = viewerId();
    let alive = true;
    const load = async () => { const r = await fetch(`/api/duel/${duelId}/crowd?viewer=${viewer.current}`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null); if (alive && r?.picks) { setC(r); setBurst({ a: 0, b: 0 }); } };
    void load();
    if (!live) return () => { alive = false; };
    void post({ action: "view" });
    const beat = setInterval(() => { if (document.visibilityState === "visible") void post({ action: "view" }); }, 10_000);
    const poll = setInterval(load, 3_000);
    return () => { alive = false; clearInterval(beat); clearInterval(poll); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelId, live]);
  if (!c) return null;
  const draws = c.picks.draw ?? 0;
  const total = c.picks.a + c.picks.b + draws;
  const pct = (s: Side | "draw") => (total ? Math.round(((s === "draw" ? draws : c.picks[s]) / total) * 100) : s === "draw" ? 0 : 50);
  const doPick = async (s: Side | "draw") => {
    const before = c;
    setC({ ...c, mine: s, picks: { ...c.picks, draw: draws, [s]: (s === "draw" ? draws : c.picks[s]) + 1 } });
    // one pick per connection: a refused pick is taken back and says why
    const r = await fetch(`/api/duel/${duelId}/crowd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewer: viewer.current, action: "pick", side: s }) }).catch(() => null);
    if (r && r.status === 409) { const d = (await r.json().catch(() => ({}))) as { error?: string }; setC(before); setPickNote(d.error ?? "Picks are closed."); }
  };
  const doCheer = (s: Side) => { setBurst((b) => ({ ...b, [s]: b[s] + 1 })); void post({ action: "cheer", side: s }); };
  const called = winner && c.mine ? c.mine === winner : null;
  // a finished duel nobody picked on: nothing to show (it used to ask "Who will win?" at 50/50)
  if (!pickOpen && !live && total === 0) return null;
  return (
    <section className="sp-card sp-card--side" style={{ marginTop: 20 }} aria-label="The crowd">
      <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span className="sp-label">{pickOpen || live ? "Who will win?" : "The crowd's picks"}{total ? ` · ${total} ${total === 1 ? "pick" : "picks"}` : ""}</span>
        {live && <span className="small muted">{c.watching} watching</span>}
      </div>
      <div style={{ display: "flex", height: 12, borderRadius: 999, overflow: "hidden", background: "var(--cream-200)" }} aria-hidden="true">
        <span style={{ width: `${pct("a")}%`, background: "var(--kibble)" }} /><span style={{ width: `${pct("draw")}%`, background: "var(--ink-soft)" }} /><span style={{ width: `${pct("b")}%`, background: "var(--lilac)" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
        {([["a", A], ["b", B]] as const).map(([s, p]) => (
          <div key={s} style={{ display: "grid", gridTemplateRows: "auto 44px auto", gap: 8, alignContent: "start" }}>
            <span style={{ fontWeight: 800 }}>{p.name} <span className="sp-num small muted">{pct(s)}%</span></span>
            {pickOpen && !c.mine && <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => doPick(s)}>Pick {p.name}</button>}
            {c.mine === s && <span className="small" style={{ fontWeight: 800, color: called === false ? "var(--coral)" : "var(--mint)" }}>{called === true ? "Your pick. You called it!" : called === false ? "Your pick. Not this time." : "Your pick"}</span>}
            {live && <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" onClick={() => doCheer(s)} aria-label={`Cheer for ${p.name}`} style={{ whiteSpace: "nowrap" }}>Cheer · <span className="sp-num">{c.cheers[s] + burst[s]}</span></button>}
          </div>
        ))}
      </div>
      {(pickOpen || draws > 0 || c.mine === "draw") && (
        <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 800 }}>Draw <span className="sp-num small muted">{pct("draw")}%</span></span>
          {pickOpen && !c.mine && <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => doPick("draw")}>Pick a draw</button>}
          {c.mine === "draw" && <span className="small" style={{ fontWeight: 800, color: called === false ? "var(--coral)" : "var(--mint)" }}>{called === true ? "Your pick. You called it!" : called === false ? "Your pick. Not this time." : "Your pick"}</span>}
          <span className="small muted">{estimates ? "only if, after three ties, both estimates are just as close: rare" : personal ? "three tied rounds in a row" : "both miss a round, or both right three times"}</span>
        </div>
      )}
      {pickNote && <span className="sp-fine" role="status">{pickNote}</span>}
      <span className="sp-fine">{pickOpen ? "Free and just for fun: no NEAR. Picks close when the riddle is drawn." : live ? "Picks closed when the riddle was drawn." : "The picks were free, no NEAR."}{" "}To bet NEAR on duels, see <a href={market ? `/predict?m=${market}` : "/predict"}>Kibble Odds</a>.</span>
    </section>
  );
}

/** A sudden-death duel's rounds, in order: each riddle, both answers and who was right. */
function Rounds({ t, A, B }: { t: DuelTranscript; A: Lite; B: Lite }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <span className="sp-label">{(t.rule ?? 0) >= 4 ? "Round by round" : "Sudden death · round by round"}</span>
      {(t.rounds ?? []).map((r) => (
        <div key={r.round} className="sp-answer" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
          <span className="small muted">Round {r.round} · {["easy", "medium", "hard"][r.pool] ?? "riddle"} pool{r.moods ? ` · moods: ${A.name} ${r.moods.a}, ${B.name} ${r.moods.b}` : ""} · answer: {r.riddle.answer}</span>
          <span style={{ fontWeight: 700 }}>{r.riddle.text}</span>
          <span className="small"><span className={`sp-tag ${r.correct.a ? "sp-tag--right" : "sp-tag--miss"}`}>{r.correct.a ? "Right" : "Miss"}</span> {A.name}: “{r.answers.a}”</span>
          <span className="small"><span className={`sp-tag ${r.correct.b ? "sp-tag--right" : "sp-tag--miss"}`}>{r.correct.b ? "Right" : "Miss"}</span> {B.name}: “{r.answers.b}”</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- the show: a duel played at a pace people can enjoy (Isaac, 31 Oct: "it's too fast, no 3, 2, 1")

   The chain settles a duel in well under a minute; the show never goes faster than its beats, whatever the
   runner's speed. Each round: a 3-2-1 countdown, the riddle with time to read it, the pets thinking, each
   answer revealed in turn, the judges reading, the ruling; both right counts down into the next round
   (sudden death); then the result. A beat moves on only when its minimum time has passed and the next
   beat's data is in (live), so a slow runner shows "drawing…" or "thinking…" rather than skipping ahead.
   A finished duel opens on its result; the same show replays it on "Watch it again", with a skip button. */

/** A rule-7 duel's estimate round: each pet's own question (its route), its guess, the true distance and who
    was proportionally closer. */
type EstimateShow = { route: { a: string; b: string }; guess: { a: string | null; b: string | null }; truth: { a: string; b: string }; winner: "a" | "b" | "draw" };
type ShowRound = { round: number; riddle: string | null; answer?: string; answers: { a: string | null; b: string | null }; correct: { a: boolean; b: boolean } | null;
  estimate?: EstimateShow;
  /** a duel from before the judges (the first rule): one referee picked the winner and said nothing of who was right */
  legacy?: boolean };
type Beat = "count" | "riddle" | "thinking" | "reveal" | "judging" | "ruling" | "result";
// both answers turn over together (5 Nov), and a replay doesn't wait for thinking it already has
const MIN: Record<Beat, number> = { count: 3000, riddle: 6000, thinking: 4000, reveal: 3800, judging: 3000, ruling: 3800, result: 0 };

/** Said when a live duel stands still: who is slow, and that it is being asked again (never silent dots). */
const slowLine = (r: ShowRound | undefined, A: Lite, B: Lite) =>
  r?.answers.a && !r.answers.b ? `${B.name}'s enclave is slow to answer; asking it again…`
  : r?.answers.b && !r.answers.a ? `${A.name}'s enclave is slow to answer; asking it again…`
  : "The enclaves are slow to answer; asking them again…";

/** The rounds the show plays: the transcript's when settled, else what the live feed has so far. */
function showRounds(t: DuelTranscript | null, live: DuelLive | null): ShowRound[] {
  if (t) {
    if (t.rounds?.length) {
      const out: ShowRound[] = t.rounds.map((r) => ({ round: r.round, riddle: r.riddle.text, answer: r.riddle.answer, answers: r.answers, correct: r.correct }));
      const e = t.estimate;
      if (e) {
        const route = (q: { text: string }) => estimateRoute(q.text);
        const km = (x: string | null) => (x === null ? null : `${Number(x.replace(/,/g, "")).toLocaleString("en-US")} km`);
        out.push({ round: 4, riddle: "Each pet guesses the straight-line distance between two cities, its own pair. The smaller proportional error wins.", answers: { a: km(e.guesses.a) ?? "no number", b: km(e.guesses.b) ?? "no number" },
          correct: { a: e.winner === "a", b: e.winner === "b" },
          estimate: { route: { a: route(e.questions.a), b: route(e.questions.b) }, guess: e.guesses, truth: { a: e.questions.a.answer, b: e.questions.b.answer }, winner: e.winner } });
      }
      return out;
    }
    const w = t.referee.winner;
    const legacy = !t.signed?.decision;
    return [{ round: 1, riddle: t.riddle.text, answer: t.riddle.answer, answers: t.answers, correct: t.signed?.decision?.correct ?? { a: w === "a", b: w === "b" }, legacy }];
  }
  return (live?.rounds ?? []).map((r) => ({ round: r.round, riddle: r.riddle, answers: r.answers, correct: r.correct }));
}

function Show({ duelId, rounds, final, personal, estimates = false, locking, A, B, stake, pot, mineA, mineB, drawCheck, msg, live, stalled }: {
  duelId: number; rounds: ShowRound[]; final: DuelTranscript | null; personal: boolean; locking: boolean; A: Lite; B: Lite; stake: string; pot: string;
  /** a rule-7 duel: three tied rounds go to the estimate round */
  estimates?: boolean;
  mineA: boolean; mineB: boolean; drawCheck?: DrawCheck | null; msg: { tone: "warn" | "money" | "chain"; text: string } | null; live: boolean;
  /** live, and nothing has moved for a while: the page has asked the runner to carry on */
  stalled?: boolean;
}) {
  // a duel already finished when the page opens shows its result; "Watch it again" plays the show.
  // One watched live (no transcript at first) plays out as it happens.
  const [ri, setRi] = useState(() => (final && !live ? Math.max(0, rounds.length - 1) : 0));
  const [beat, setBeat] = useState<Beat>(() => (final && !live ? "result" : "count"));
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(h); }, []);
  // the countdown starts once the stakes are locked, never while they still are
  useEffect(() => { if (!locking) setSince(Date.now()); }, [locking]);
  const go = (b: Beat, r = ri) => { setRi(r); setBeat(b); setSince(Date.now()); };
  const r = rounds[ri];
  const est = r?.estimate;
  // a tied round plays on: both right, or (a personal duel, arena rule 4) both wrong too
  const bothRight = !!r?.correct?.a && !!r?.correct?.b;
  const tied = bothRight || (personal && !!r?.correct && !r.correct.a && !r.correct.b);
  // an older rule-2 duel: both right was settled by the seed's coin toss, with no round 2 to play
  const coinToss = !!final && !final.rounds?.length && final.signed?.decision?.by === "tiebreak";
  const elapsed = now - since;
  // the riddle gets reading time by its length
  const min = beat === "riddle" ? Math.max(MIN.riddle, (r?.riddle?.length ?? 0) * 55) : beat === "thinking" && final && !live ? 2000 : MIN[beat];
  const ready = elapsed >= min;
  useEffect(() => {
    if (!ready || locking) return;
    if (beat === "count" && r?.riddle) go("riddle");
    else if (beat === "riddle") go("thinking");
    else if (beat === "thinking" && r?.answers.a && r?.answers.b) go("reveal");
    else if (beat === "reveal") go("judging");
    else if (beat === "judging" && r?.correct) go("ruling");
    else if (beat === "ruling") {
      if (tied && rounds[ri + 1]) go("riddle", ri + 1); // the ruling's own 3-2-1 led into it (round 4: the estimates)
      else if (!tied || ri >= 2 || coinToss) { if (final) go("result"); }
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = () => { if (final) go("result", Math.max(0, rounds.length - 1)); };
  const countdown = (from: number) => Math.max(1, from - Math.floor(elapsed / 1000));
  const waiting = elapsed > min + 400;
  // round 4 is the estimate round, live (before the result knows it) as well as after (8 Nov scan)
  const estRound = !!est || r?.round === 4;
  const roundPill = estRound ? "round 4 · own estimates" : rounds.length > 1 || ri > 0 ? `round ${r?.round ?? ri + 1} of up to ${estimates ? 4 : 3}` : `round 1 of up to ${estimates ? 4 : 3}`;
  const w = final?.referee.winner ?? null;
  const W = w === "a" ? A : w === "b" ? B : null;
  const tag = (ok: boolean) => <span className={`sp-tag ${ok ? "sp-tag--right" : "sp-tag--miss"}`}>{ok ? "Right!" : "Miss"}</span>;
  const open = ["reveal", "judging", "ruling"].includes(beat);
  const same = open && !est && sameAnswer(r?.answers.a, r?.answers.b);
  const bubbles: { a?: React.ReactNode; b?: React.ReactNode } =
    beat === "riddle" || beat === "thinking" ? { a: r?.answers.a && beat === "thinking" ? "answer locked" : <Dots />, b: r?.answers.b && beat === "thinking" ? "answer locked" : <Dots /> }
    : beat === "reveal" ? { a: "here's mine!", b: "here's mine!" }
    : beat === "judging" ? { a: "…", b: "…" }
    : beat === "ruling" && est ? { a: est.winner === "a" ? "closer!" : est.winner === "draw" ? "just as close" : "further…", b: est.winner === "b" ? "closer!" : est.winner === "draw" ? "just as close" : "further…" }
    : beat === "ruling" && r?.correct && !r.legacy ? { a: tag(r.correct.a), b: tag(r.correct.b) } : {};
  const mode = beat === "result" && W ? "win" : beat === "ruling" && tied ? "tie" : "stage";
  const STEPS: Array<[Beat[], string]> = [[["count"], "Countdown"], [["riddle"], "The riddle"], [["thinking"], "Both pets think"], [["reveal"], "Both answers"], [["judging"], "The judges read"], [["ruling"], "The ruling"], [["result"], "The result"]];
  const stepAt = STEPS.findIndex(([bs]) => bs.includes(beat));

  return (
    <>
      <Stage mode={mode} A={A} B={B} winner={w === "draw" ? null : w} bubbles={mode === "win" ? undefined : bubbles} onPlay={beat === "result" && final ? () => go("count", 0) : undefined}
        pills={<>{beat === "result" ? <span className="sp-pill sp-pill--ink">{W ? `${W.name} wins` : "A draw"}</span> : <span className={`sp-pill ${live ? "sp-pill--live" : "sp-pill--ink"}`}>{live && <i />}{live ? "Live" : "Replay"} · {roundPill}</span>}<span className="sp-pill sp-num">Pot {pot} NEAR</span></>} />
      <div className="sp-body">
        <section className="sp-card" aria-live="polite">
          {msg && <Strip tone={msg.tone}>{msg.text}</Strip>}
          {locking ? (
            <div className="sp-burst"><span className="sp-label" style={{ color: "#1f1a2e" }}>Get ready</span><strong>Locking both stakes</strong><span style={{ fontWeight: 700 }}>The duel starts in a moment</span></div>
          ) : beat === "count" ? (
            <div className="sp-burst" style={{ minHeight: 190, justifyContent: "center" }}>
              <span className="sp-label" style={{ color: "#1f1a2e" }}>{ri === 0 ? `${A.name} vs ${B.name}` : personal ? `Round ${r?.round ?? ri + 1}` : `Sudden death · round ${r?.round ?? ri + 1}`}</span>
              {ready && !r?.riddle ? <><strong style={{ fontSize: 30 }}>Drawing the riddle on NEAR…</strong><span style={{ fontWeight: 700 }}>Picked by the block&apos;s randomness, so nobody knows it yet</span></>
                : <><span style={{ fontWeight: 700 }}>The riddle appears in</span><strong className="sp-num" style={{ fontSize: 96 }}>{countdown(3)}</strong></>}
            </div>
          ) : beat === "result" && final ? (
            <ResultCard t={final} A={A} B={B} stake={stake} mineA={mineA} mineB={mineB} onReplay={() => go("count", 0)} />
          ) : (
            <>
              <div className="sp-board"><span className="sp-label">{est ? "Round 4 · own estimates" : (r?.round ?? 1) > 1 ? (personal ? `Round ${r?.round}` : `Sudden death · round ${r?.round}`) : "The riddle"}</span><p>{r?.riddle}</p></div>
              {(beat === "riddle" || beat === "thinking") && (
                <div className="stack" style={{ gap: 6 }}>
                  <span style={{ fontWeight: 800 }}>{beat === "riddle" ? "Read it with them…" : waiting && stalled ? slowLine(r, A, B) : waiting ? "Both pets are still thinking…" : "Both pets are thinking, each in a sealed enclave"}</span>
                  <div style={{ height: 8, borderRadius: 9, background: "var(--cream-200)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.min(100, (elapsed / min) * 100)}%`, background: "var(--kibble)", transition: "width .25s linear" }} /></div>
                </div>
              )}
              {["thinking", "reveal", "judging", "ruling"].includes(beat) && (
                <div className="sp-cards">
                  {same && <span className="sp-same">Same answer!</span>}
                  <FlipCard p={A} text={r?.answers.a ?? null} open={open} locked={!!r?.answers.a} right={beat === "ruling" && r?.correct && !r.legacy && (!est || est.winner !== "draw") ? r.correct.a : null} mine={mineA}
                    estimate={est ? { route: est.route.a, guess: est.guess.a, truth: est.truth.a, ruled: beat === "ruling" } : undefined} />
                  <FlipCard p={B} text={r?.answers.b ?? null} open={open} locked={!!r?.answers.b} right={beat === "ruling" && r?.correct && !r.legacy && (!est || est.winner !== "draw") ? r.correct.b : null} mine={mineB}
                    estimate={est ? { route: est.route.b, guess: est.guess.b, truth: est.truth.b, ruled: beat === "ruling" } : undefined} />
                </div>
              )}
              {beat === "judging" && estRound && <span style={{ fontWeight: 800 }}>No judge this round: the contract reads each number and measures how many times too high or too low it is</span>}
              {beat === "judging" && !estRound && <span style={{ fontWeight: 800 }}>{waiting ? "The judges are still reading…" : final && !final.rounds?.[ri]?.judges?.length ? (final.rounds?.length || final.signed?.decision ? "The judge reads both answers and says only whether each is right" : "The referee reads both answers and picks the winner (the duels' first rule)") : "Three judge models (GLM-5.3, Qwen3.6 35B, Qwen3.8 27B) read both answers; for each pet, the ruling two of them agree on counts"}</span>}
              {beat === "ruling" && est && (
                <span style={{ fontWeight: 800 }}>{est.winner === "draw" ? "Just as close: a draw, and both stakes go back." : `${est.winner === "a" ? A.name : B.name} was closer!`}{!final && ready ? " Settling on NEAR…" : ""}</span>
              )}
              {beat === "ruling" && r?.correct && !est && (
                tied && ri === 2 && estimates && !coinToss ? (
                  <div className="sp-burst"><span className="sp-label" style={{ color: "#1f1a2e" }}>Tied three rounds running</span><strong>The estimate round</strong><span style={{ fontWeight: 700 }}>{rounds[ri + 1] ? `Each pet gets its own distance in ${countdown(4)}…` : "Drawing each pet its own distance on NEAR…"}</span></div>
                ) : tied && ri < 2 && !coinToss ? (
                  <div className="sp-burst"><span className="sp-label" style={{ color: "#1f1a2e" }}>{bothRight ? "Both right" : "Both missed"}</span><strong>{bothRight && !personal ? "Sudden death!" : "Another round!"}</strong><span style={{ fontWeight: 700 }}>{rounds[ri + 1] || ready ? (rounds[ri + 1] ? `Another riddle in ${countdown(4)}…` : "Drawing another riddle on NEAR…") : "Another riddle is coming"}</span></div>
                ) : (
                  <span style={{ fontWeight: 800 }}>{r.legacy ? (w === "a" ? `The referee picked ${A.name}.` : w === "b" ? `The referee picked ${B.name}.` : "The referee called it a draw, and both stakes went back.") : tied ? (coinToss ? "Both right: the sealed coin toss, fixed on NEAR before anyone answered, decides." : personal ? "Tied three rounds running: a draw, and both stakes go back." : "Both right three times: a draw, and both stakes go back.") : r.correct.a && !r.correct.b ? `Only ${A.name} was right!` : r.correct.b && !r.correct.a ? `Only ${B.name} was right!` : "Neither was right: a draw, and both stakes go back."}{!final && ready ? " Settling on NEAR…" : ""}</span>
                )
              )}
              {final && <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" style={{ alignSelf: "flex-start" }} onClick={skip}>Skip to the result</button>}
            </>
          )}
        </section>
        <aside className="sp-card sp-card--side">
          <span className="sp-label">{beat === "result" ? "On NEAR" : "What's happening"}</span>
          {beat !== "result" ? (
            <div className="sp-steps">
              {STEPS.map(([, label], i) => (
                <div key={label} className={`sp-step ${i < stepAt ? "sp-step--done" : i === stepAt ? "sp-step--now" : ""}`}>
                  <i>{i < stepAt && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>}</i>{label}
                </div>
              ))}
            </div>
          ) : final ? (
            <>
              <span className="sp-fine">Settled by arena.kibble.near{final.tx ? <> in transaction <a href={`https://nearblocks.io/txns/${final.tx}`} target="_blank" rel="noreferrer">{final.tx.slice(0, 8)}…</a></> : ""}. The winner gets both stakes less the fee on the loser&apos;s (10% today), which goes to Kibble&apos;s treasury; a draw returns both stakes.</span>
              {drawCheck && <span className="sp-fine">{drawCheck.ok ? "✓" : "✗"} The riddle was drawn on chain: number {drawCheck.index + 1} of {drawCheck.size} in the {drawCheck.pool} pool, picked by the block&apos;s randomness{drawCheck.ok ? ", and its proof checks against the pool locked on chain." : ` (${drawCheck.why}).`}</span>}
              {drawCheck?.rounds?.map((x) => <span key={x.round} className="sp-fine">{x.ok ? "✓" : "✗"} Round {x.round}&apos;s riddle was drawn on chain too ({x.pool} pool){x.ok ? "" : `: ${x.why}`}.</span>)}
              {drawCheck?.decided && <span className="sp-fine">{drawCheck.decided.ok ? "✓" : "✗"} {drawCheck.decided.line.replace(/[.\s]+$/, "")}{final.estimate ? ": no judge on the estimates; the contract read both numbers." : ": the judges only said who was right, and the contract decided."}</span>}
            </>
          ) : null}
          <span className="sp-fine">Duel #{duelId} · each pet answers alone in a sealed enclave.</span>
        </aside>
      </div>
      {beat === "result" && final?.signed && <FairReceipt t={final} duelId={duelId} names={{ a: A.name, b: B.name }} />}
    </>
  );
}

function ResultCard({ t, A, B, stake, mineA, mineB, onReplay }: { t: DuelTranscript; A: Lite; B: Lite; stake: string; mineA: boolean; mineB: boolean; onReplay: () => void }) {
  const w = t.referee.winner;
  const d = t.signed?.decision;
  const rounds = t.rounds ?? [];
  const sudden = rounds.length > 1;
  const tie = d?.by === "tiebreak";
  const W = w === "a" ? A : w === "b" ? B : null;
  const L = w === "a" ? B : w === "b" ? A : null;
  const line = t.decided ? t.referee.reason.split(". ")[0].replace(/\.$/, "") + "." : d?.by === "only_correct" ? `Only ${W?.name} was right.` : d?.by === "both_wrong" ? "Neither was right, so it's a draw and both stakes go back." : tie ? `Both were right, so a sealed coin toss picked ${W?.name} (before sudden death).` : t.referee.reason;
  const mineWon = (w === "a" && mineA) || (w === "b" && mineB);
  return (
    <>
      <span className="sp-label sp-label--hot">{t.estimate ? (W ? "Won on the estimates, after 3 tied rounds" : "A draw: the estimates were just as close") : W ? (tie ? "Won on the coin toss" : sudden ? ((t.rule ?? 0) >= 4 ? `Won in round ${t.decided?.round ?? rounds.length}` : `Won in sudden death · round ${t.decided?.round ?? rounds.length}`) : "Winner") : sudden ? `A draw after ${rounds.length} rounds` : "Draw"}</span>
      <h1 className="sp-h1">{W ? `${W.name} wins!` : "It's a draw"}</h1>
      <span style={{ color: "var(--ink-soft)", fontSize: 16 }}>{line}</span>
      <div>
        {W && <div className="sp-row"><span>Won by {W.name}</span><span className="sp-num" style={{ color: "var(--mint)" }}>{t.signed ? `+${nearOf((BigInt(stake) * 9n) / 10n)} NEAR` : "the other stake, less the arena's fee"}</span></div>}
        {W && <div className="sp-row"><span>{W.name}&apos;s own stake</span><span className="sp-num">{nearOf(stake)} NEAR back</span></div>}
        {W && L && <div className="sp-row"><span>{L.name}</span><span className="sp-num">−{nearOf(stake)} NEAR</span></div>}
        {!W && <div className="sp-row"><span>Both stakes</span><span className="sp-num">back to each bowl</span></div>}
        <div className="sp-row"><span>{sudden ? "The answers" : "The answer"}</span><span>{sudden ? rounds.map((x) => x.riddle.answer).join(" · ") : t.riddle.answer}</span></div>
        {t.minds && <div className="sp-row"><span>Personalities</span><span>{A.name} {t.minds.a} · {B.name} {t.minds.b}</span></div>}
        {!sudden && rounds[0]?.moods && <div className="sp-row"><span>Moods</span><span>{A.name} {rounds[0].moods.a} · {B.name} {rounds[0].moods.b}</span></div>}
        {t.estimate && ([["a", A], ["b", B]] as const).map(([k, P]) => (
          <div key={k} className="sp-row"><span>{P.name}&apos;s estimate</span><span>{estimateRoute(t.estimate!.questions[k].text)}: {t.estimate!.guesses[k] ? `${t.estimate!.guesses[k]} km` : "no number"} (it is {Number(t.estimate!.questions[k].answer).toLocaleString("en-US")})</span></div>
        ))}
      </div>
      {sudden && <Rounds t={t} A={A} B={B} />}
      <div className="sp-actions">
        <a className="kb-btn kb-btn--primary" href={`/arena?opponent=${encodeURIComponent(mineA ? B.id : A.id)}`}>{mineWon || mineA || mineB ? "Rematch" : "Challenge a pet"}</a>
        <button type="button" className="kb-btn kb-btn--secondary sp-replay" onClick={onReplay}>{PLAY}Watch the replay</button>
        <a className="kb-btn kb-btn--secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`${A.name} vs ${B.name} in a Kibble riddle duel on @NEARProtocol:`)}&url=${encodeURIComponent(`https://playkibble.com/duel/${t.duelId}`)}`}>Share</a>
      </div>
    </>
  );
}

