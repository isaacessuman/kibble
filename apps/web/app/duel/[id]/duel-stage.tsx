"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Strip } from "@/components/kibble";
import { cutoutFor } from "@/lib/looks";
import { useDuelSigner } from "@/lib/duel-sign";
import { describeTxError } from "@/lib/wallet";
import type { Duel, DuelTranscript } from "@/lib/arena";
import type { PetView } from "@/lib/near";
import type { DuelLive } from "@/app/api/duel/[id]/live/route";
import { KeySheet } from "@/components/duel-key-sheet";
import "./spotlight.css";

/* One duel, start to finish, in the Spotlight design (Isaac, 31 Oct). The same page is the challenge
   (accept with one tap: the duel key signs), the live show (each step as the runner reaches it, read from
   /api/duel/ID/live) and the result (a replay of the settled transcript). Every link to a duel lands here. */

/** Sudden death (both right → a harder riddle, up to three rounds) is live once the arena update ships;
    until then a tie is settled by the sealed coin toss, and the page says so. Flip with the deploy. */
export const SUDDEN_DEATH = true;

const nearOf = (y: string | bigint) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");
const STEPS = ["Both stakes locked", "Riddle drawn on NEAR", "Both pets answer", "The judge checks both answers", "The pot moves to the winner"];
const stepIndex: Record<string, number> = { waiting: 0, locking: 0, drawing: 1, answering: 2, judging: 3, settling: 4, settled: 5, over: 0 };

/** A drawn duel's riddle, checked on the server against the chain (app/duel/[id]/page.tsx). */
export type DrawCheck = {
  pool: string; index: number; size: number; seed: string; ok: boolean; why?: string; decided?: { line: string; ok: boolean };
  /** a sudden-death duel: each later round's draw checked the same way */
  rounds?: Array<{ round: number; pool: string; index: number; size: number; ok: boolean; why?: string }>;
};
type Side = "a" | "b";
type Lite = { id: string; name: string; species: string; level: number; wins: number; losses: number };
const lite = (v: PetView | DuelTranscript["pets"]["a"] | null, id: string): Lite =>
  v ? { id: v.id, name: v.name, species: v.species, level: v.level, wins: (v as { duel_wins?: number }).duel_wins ?? 0, losses: (v as { duel_losses?: number }).duel_losses ?? 0 } : { id, name: `Pet #${id}`, species: "blob", level: 1, wins: 0, losses: 0 };

export function DuelStage({ duel: initialDuel, transcript: initialTranscript, pets, owners, drawCheck }: {
  duel: Duel; transcript: DuelTranscript | null; pets: { a: PetView | null; b: PetView | null }; owners: { a: string; b: string }; drawCheck?: DrawCheck | null;
}) {
  const signer = useDuelSigner();
  const [duel, setDuel] = useState(initialDuel);
  const [t, setT] = useState(initialTranscript);
  const [live, setLive] = useState<DuelLive | null>(null);
  const [watchedLive, setWatchedLive] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [offer, setOffer] = useState<{ pet: string; run: () => Promise<void> } | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const kicked = useRef(false);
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
  useEffect(() => {
    if (t || duel.status === "cancelled") return;
    let alive = true;
    const tick = async () => {
      const r = (await fetch(`/api/duel/${duel.id}/live`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null)) as DuelLive | null;
      if (!alive || !r) return;
      setLive(r);
      if (r.step !== "waiting" && r.step !== "over") { setWatchedLive(true); setStartedAt((s) => s ?? Date.now()); }
      setDuel((d) => (d.status === r.status ? d : { ...d, status: r.status as Duel["status"] }));
      if (r.settled) {
        const full = await fetch(`/api/duel/${duel.id}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
        if (alive && full?.transcript) { setT(full.transcript); if (full.duel) setDuel(full.duel); }
      }
    };
    void tick();
    const h = setInterval(tick, duel.status === "open" ? 5000 : 1500);
    return () => { alive = false; clearInterval(h); };
  }, [t, duel.id, duel.status]);

  // once accepted, start the runner (a second viewer's kick is a harmless "already running")
  useEffect(() => {
    if (t || kicked.current || duel.status !== "accepted") return;
    kicked.current = true;
    fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
    fetch("/api/duel/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
  }, [duel.status, duel.id, t]);
  // the result to both owners in Telegram the moment this page sees it settle (the sweep does it otherwise)
  const told = useRef(false);
  useEffect(() => {
    if (!t || told.current || !watchedLive) return;
    told.current = true;
    fetch("/api/duel/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
  }, [t, watchedLive, duel.id]);
  useEffect(() => { if (t || !startedAt) return; const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h); }, [t, startedAt]);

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
  const accept = () => act("accept", `Locking ${B.name}'s stake on NEAR…`, "accept_duel", duel.pet_b, () => { setDuel((d) => ({ ...d, status: "accepting" })); setStartedAt(Date.now()); setWatchedLive(true); }, "Could not accept");
  const decline = () => act("decline", "Turning it down on NEAR…", "decline_duel", duel.pet_b, () => setDuel((d) => ({ ...d, status: "cancelled" })), "Could not turn it down");
  const cancel = () => act("cancel", "Taking the challenge back…", "cancel_duel", duel.pet_a, () => setDuel((d) => ({ ...d, status: "cancelled" })), "Could not cancel");

  const stake = nearOf(duel.stake);
  const pot = nearOf(BigInt(duel.stake) * 2n);

  return (
    <main className="sp">
      <div className="sp-wrap" style={{ paddingTop: 16 }}>
        {t ? <Replay t={t} A={A} B={B} stake={duel.stake} skipToVerdict={watchedLive} drawCheck={drawCheck} mineA={mine("a")} mineB={mine("b")} />
          : duel.status === "open" ? <Challenge duel={duel} A={A} B={B} ratings={ratings} stake={stake} mineA={mine("a")} mineB={mine("b")} busy={busy} onAccept={accept} onDecline={decline} onCancel={cancel} msg={msg} />
          : duel.status === "cancelled" ? <Over A={A} B={B} />
          : <Live live={live} duel={duel} A={A} B={B} pot={pot} elapsed={startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : null} mineA={mine("a")} mineB={mine("b")} msg={msg} />}
        {duel.status !== "cancelled" && (
          <CrowdBar
            duelId={duel.id}
            A={A}
            B={B}
            live={!t}
            pickOpen={!t && (duel.status === "open" || ["waiting", "locking", "drawing"].includes(live?.step ?? (duel.status === "accepted" ? "drawing" : "locking")))}
            winner={t ? t.referee.winner : null}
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

function Stage({ mode, A, B, bubbles, winner, pills }: { mode: "stage" | "tie" | "win"; A: Lite; B: Lite; bubbles?: { a?: React.ReactNode; b?: React.ReactNode }; winner?: Side | null; pills?: React.ReactNode }) {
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
          <img src={cutoutFor(p.species, null)} alt={p.name} />
        </div>
      ))}
      {pills && <div className="sp-pills">{pills}</div>}
    </div>
  );
}

const Dots = () => <span className="sp-dots" aria-label="thinking"><span /><span /><span /></span>;
const Record = ({ p }: { p: Lite }) => <span className="sp-num">{p.wins + p.losses ? `${p.wins}–${p.losses}` : "first duel"}</span>;

type Rating = { rating: number; games: number; form: string; streak?: string | number | null; rank?: number | null };
type Ratings = { a: Rating; b: Rating };
const winChance = (ra: number, rb: number) => 1 / (1 + Math.pow(10, (rb - ra) / 400));

function Challenge({ duel, A, B, ratings, stake, mineA, mineB, busy, onAccept, onDecline, onCancel, msg }: {
  duel: Duel; A: Lite; B: Lite; ratings: Ratings | null; stake: string; mineA: boolean; mineB: boolean; busy: string | null; onAccept: () => void; onDecline: () => void; onCancel: () => void; msg: { tone: "warn" | "money" | "chain"; text: string } | null;
}) {
  const ends = Number(BigInt(String(duel.created_at ?? 0)) / 1_000_000n) + 2 * 86_400_000;
  const hours = Math.max(0, Math.round((ends - Date.now()) / 3_600_000));
  return (
    <>
      <Stage mode="stage" A={A} B={B} pills={<><span className="sp-pill sp-pill--ink">New challenge</span><span className="sp-pill sp-num">{stake} NEAR each</span></>} />
      <div className="sp-body">
        <section className="sp-card">
          <span className="sp-label sp-label--hot" suppressHydrationWarning>Riddle duel · {hours > 0 ? `${hours} h left to answer` : "closes within the hour"}</span>
          <h1 className="sp-h1">{A.name} wants a riddle duel with {B.name}</h1>
          <span style={{ color: "var(--ink-soft)", fontSize: 15 }}>{A.name} · level {A.level} · <Record p={A} />&nbsp;&nbsp;vs&nbsp;&nbsp;{B.name} · level {B.level}{mineB ? " · yours" : ""} · <Record p={B} /></span>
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
          {mineB ? (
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
          <span className="sp-fine">Both pets get the same riddle, drawn on NEAR after the accept. Each answers alone in its own sealed enclave, and a judge model says whether each answer is right.</span>
          <span className="sp-fine"><b>Only one right:</b> it wins the pot, less 10% of the loser&apos;s stake for the referee. <b>Both wrong:</b> a draw, stakes back. <b>Both right:</b> {SUDDEN_DEATH ? "sudden death with a harder riddle, up to three rounds." : "a sealed coin toss, fixed on NEAR before anyone answers, decides. Sudden death replaces it soon."}</span>
        </aside>
      </div>
    </>
  );
}

function Live({ live, duel, A, B, pot, elapsed, mineA, mineB, msg }: { live: DuelLive | null; duel: Duel; A: Lite; B: Lite; pot: string; elapsed: number | null; mineA: boolean; mineB: boolean; msg: { tone: "warn" | "money" | "chain"; text: string } | null }) {
  const step = live?.step ?? (duel.status === "accepted" ? "drawing" : "locking");
  const at = stepIndex[step] ?? 0;
  const round = live?.round ?? 1;
  const prior = (live?.rounds ?? []).filter((x) => x.round < round && x.correct);
  // a round just tied: the next one is being drawn (sudden death)
  const both = !!live?.verdict?.correct?.a && !!live?.verdict?.correct?.b;
  const bubble = (s: Side) => {
    if (live?.verdict) { const ok = live.verdict.correct?.[s] ?? live.verdict.winner === s; return <span className={ok ? "sp-tag sp-tag--right" : "sp-tag sp-tag--miss"}>{ok ? "Right!" : "Miss"}</span>; }
    if (at >= 2) return live?.answers[s] ? "answer locked" : <Dots />;
    return undefined;
  };
  return (
    <>
      <Stage mode={both ? "tie" : "stage"} A={A} B={B} bubbles={{ a: bubble("a"), b: bubble("b") }} pills={<><span className="sp-pill sp-pill--live"><i />{SUDDEN_DEATH ? `Live · round ${round} of up to 3` : "Live"}</span><span className="sp-pill sp-num">Pot {pot} NEAR</span></>} />
      <div className="sp-body">
        <section className="sp-card">
          {msg && <Strip tone={msg.tone}>{msg.text}</Strip>}
          {prior.map((x) => (
            <div key={x.round} className="sp-answer" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
              <span className="small muted">Round {x.round}{x.correct?.a && x.correct?.b ? " · both right, so sudden death" : ""}</span>
              <span className="small">{A.name}: “{x.answers.a}” · {B.name}: “{x.answers.b}”</span>
            </div>
          ))}
          {live?.riddle ? (
            <div className="sp-board"><span className="sp-label">{round > 1 ? `Sudden death · round ${round}` : "The riddle"}</span><p>{live.riddle.text}</p></div>
          ) : (
            <div className="sp-board"><span className="sp-label">The riddle</span><p>{at === 0 ? "Locking both stakes on NEAR…" : round > 1 ? `Both right! Drawing a harder riddle for round ${round} on NEAR…` : "Drawing the riddle on NEAR…"}</p></div>
          )}
          {(live?.answers.a || live?.answers.b) && at >= 3 && (
            <div className="stack" style={{ gap: 10 }}>
              <Answer p={A} text={live?.answers.a ?? null} right={live?.verdict ? (live.verdict.correct?.a ?? live.verdict.winner === "a") : null} mine={mineA} />
              <Answer p={B} text={live?.answers.b ?? null} right={live?.verdict ? (live.verdict.correct?.b ?? live.verdict.winner === "b") : null} mine={mineB} />
            </div>
          )}
          {both && <div className="sp-burst"><span className="sp-label" style={{ color: "#1f1a2e" }}>Both right</span><strong>{SUDDEN_DEATH ? "Sudden death!" : "A tie!"}</strong><span style={{ fontWeight: 700 }}>{SUDDEN_DEATH ? "A harder riddle is coming" : "A sealed coin toss decides, settling on NEAR"}</span></div>}
        </section>
        <aside className="sp-card sp-card--side">
          <div className="row" style={{ justifyContent: "space-between" }}><span className="sp-label">What&apos;s happening</span>{elapsed !== null && <span className="sp-num small muted">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>}</div>
          <div className="sp-steps">
            {STEPS.map((s, i) => (
              <div key={s} className={`sp-step ${i < at ? "sp-step--done" : i === at ? "sp-step--now" : ""}`}>
                <i>{i < at && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>}</i>{s}
              </div>
            ))}
          </div>
          <span className="sp-fine">Each pet answers in its own sealed enclave, so nobody (not even us) sees an answer before it&apos;s locked in.</span>
        </aside>
      </div>
    </>
  );
}

function Answer({ p, text, right, mine }: { p: Lite; text: string | null; right: boolean | null; mine: boolean }) {
  return (
    <div className={`sp-answer ${mine ? "sp-answer--mine" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cutoutFor(p.species, null)} alt="" />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}><b>{p.name}{mine ? " · yours" : ""}</b>{right !== null && <span className={`sp-tag ${right ? "sp-tag--right" : "sp-tag--miss"}`}>{right ? "Right" : "Miss"}</span>}</div>
        <span style={{ fontSize: 16, lineHeight: 1.4 }}>{text ? `“${text}”` : <Dots />}</span>
      </div>
    </div>
  );
}

function Replay({ t, A, B, stake, skipToVerdict, drawCheck, mineA, mineB }: { t: DuelTranscript; A: Lite; B: Lite; stake: string; skipToVerdict: boolean; drawCheck?: DrawCheck | null; mineA: boolean; mineB: boolean }) {
  const [beat, setBeat] = useState(skipToVerdict ? 2 : 0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto || beat >= 3) return;
    const h = setTimeout(() => setBeat((b) => b + 1), beat === 0 ? 2400 : beat === 1 ? 2600 : 2800);
    return () => clearTimeout(h);
  }, [beat, auto]);
  const w = t.referee.winner;
  const d = t.signed?.decision;
  const rounds = t.rounds ?? [];
  const sudden = rounds.length > 1;
  const last = rounds[rounds.length - 1];
  const correct = last?.correct ?? d?.correct ?? { a: w === "a", b: w === "b" };
  const tie = d?.by === "tiebreak";
  const W = w === "a" ? A : w === "b" ? B : null;
  const L = w === "a" ? B : w === "b" ? A : null;
  const winnings = nearOf((BigInt(stake) * 19n) / 10n);
  const line = t.decided ? t.referee.reason : d?.by === "only_correct" ? `Only ${W?.name} was right.` : d?.by === "both_wrong" ? "Neither was right, so it's a draw and both stakes go back." : tie ? `Both were right, so a sealed coin toss picked ${W?.name}. Sudden death replaces the coin toss soon.` : t.referee.reason;
  const mode = beat >= 3 && W ? "win" : beat === 2 && (tie || sudden) ? "tie" : "stage";
  const bubbles = beat >= 2 ? { a: <span className={`sp-tag ${correct.a ? "sp-tag--right" : "sp-tag--miss"}`}>{correct.a ? "Right!" : "Miss"}</span>, b: <span className={`sp-tag ${correct.b ? "sp-tag--right" : "sp-tag--miss"}`}>{correct.b ? "Right!" : "Miss"}</span> } : beat === 1 ? { a: "answer locked", b: "answer locked" } : undefined;
  const mineWon = (w === "a" && mineA) || (w === "b" && mineB);
  return (
    <>
      <Stage mode={mode} A={A} B={B} winner={w === "draw" ? null : w} bubbles={mode === "win" ? undefined : bubbles} pills={<><span className="sp-pill sp-pill--ink">{beat >= 3 ? (W ? `${W.name} wins` : "A draw") : `Duel #${t.duelId}`}</span><span className="sp-pill sp-num">Pot {nearOf(BigInt(stake) * 2n)} NEAR</span></>} />
      <div className="sp-body">
        <section className="sp-card">
          {beat >= 3 ? (
            <>
              <span className="sp-label sp-label--hot">{W ? (tie ? "Won on the coin toss" : sudden ? `Won in sudden death · round ${t.decided?.round ?? rounds.length}` : "Winner") : "Draw"}</span>
              <h1 className="sp-h1">{W ? `${W.name} wins!` : "It's a draw"}</h1>
              <span style={{ color: "var(--ink-soft)", fontSize: 16 }}>{line}</span>
              <div>
                {W && <div className="sp-row"><span>Into {W.name}&apos;s bowl</span><span className="sp-num" style={{ color: "var(--mint)" }}>+{winnings} NEAR</span></div>}
                {W && L && <div className="sp-row"><span>{L.name}</span><span className="sp-num">−{nearOf(stake)} NEAR</span></div>}
                {!W && <div className="sp-row"><span>Both stakes</span><span className="sp-num">back to each bowl</span></div>}
                <div className="sp-row"><span>The answer</span><span>{sudden ? rounds.map((x) => x.riddle.answer).join(" · ") : t.riddle.answer}</span></div>
              </div>
              {sudden && <Rounds t={t} A={A} B={B} />}
              <div className="sp-actions">
                <a className="kb-btn kb-btn--primary" href={`/arena?opponent=${encodeURIComponent(mineA ? B.id : A.id)}`}>{mineWon || mineA || mineB ? "Rematch" : "Challenge a pet"}</a>
                <a className="kb-btn kb-btn--secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`${A.name} vs ${B.name} in a Kibble riddle duel on @NEARProtocol:`)}&url=${encodeURIComponent(`https://playkibble.com/duel/${t.duelId}`)}`}>Share</a>
              </div>
              <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" style={{ alignSelf: "center" }} onClick={() => { setAuto(true); setBeat(0); }}>Watch it again, step by step</button>
            </>
          ) : (
            <>
              <div className="sp-board"><span className="sp-label">The riddle</span><p>{t.riddle.text}</p></div>
              {beat >= 1 && (
                <div className="stack" style={{ gap: 10 }}>
                  <Answer p={A} text={t.answers.a} right={beat >= 2 ? correct.a : null} mine={mineA} />
                  <Answer p={B} text={t.answers.b} right={beat >= 2 ? correct.b : null} mine={mineB} />
                </div>
              )}
              {beat >= 2 && <span className="sp-fine">{line}</span>}
              {beat >= 2 && sudden && <Rounds t={t} A={A} B={B} />}
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={() => { setAuto(false); setBeat((b) => b + 1); }}>{["Show the answers", "Show the verdict", "Show the result"][beat]}</button>
                <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" onClick={() => { setAuto(false); setBeat(3); }}>Skip to the result</button>
              </div>
            </>
          )}
        </section>
        <aside className="sp-card sp-card--side">
          <span className="sp-label">On NEAR</span>
          <span className="sp-fine">Settled by arena.kibble.near{t.tx ? <> in transaction <a href={`https://nearblocks.io/txns/${t.tx}`} target="_blank" rel="noreferrer">{t.tx.slice(0, 8)}…</a></> : ""}. The referee&apos;s fee is 10% of the loser&apos;s stake; a draw returns both stakes.</span>
          {drawCheck && <span className="sp-fine">{drawCheck.ok ? "✓" : "✗"} The riddle was drawn on chain: number {drawCheck.index + 1} of {drawCheck.size} in the {drawCheck.pool} pool, picked by the block&apos;s randomness{drawCheck.ok ? ", and its proof checks against the pool locked on chain." : ` (${drawCheck.why}).`}</span>}
          {drawCheck?.decided && <span className="sp-fine">{drawCheck.decided.ok ? "✓" : "✗"} {drawCheck.decided.line}: the judge only said who was right, and the contract decided.</span>}
          <span className="sp-fine">Answers by {t.signed ? "each pet's own enclave, signed" : "each pet's brain"} · judged by {t.referee.model.split("/").pop()}</span>
        </aside>
      </div>
    </>
  );
}

function Over({ A, B }: { A: Lite; B: Lite }) {
  return (
    <>
      <Stage mode="stage" A={A} B={B} pills={<span className="sp-pill sp-pill--ink">Called off</span>} />
      <div className="sp-body">
        <section className="sp-card">
          <h1 className="sp-h1">This duel was called off</h1>
          <span className="body">Nobody played, so every stake went back to its pet&apos;s bowl.</span>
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

type CrowdState = { watching: number; cheers: { a: number; b: number }; picks: { a: number; b: number }; mine: Side | null };

/* The crowd: how many are watching, cheers for each pet, and a free "who will win?" pick (no money),
   open until the riddle is drawn; after the result, whether your pick was right. */
function CrowdBar({ duelId, A, B, live, pickOpen, winner }: { duelId: number; A: Lite; B: Lite; live: boolean; pickOpen: boolean; winner: Side | "draw" | null }) {
  const [c, setC] = useState<CrowdState | null>(null);
  const [burst, setBurst] = useState<{ a: number; b: number }>({ a: 0, b: 0 });
  const viewer = useRef<string>("");
  const post = (body: Record<string, unknown>) => fetch(`/api/duel/${duelId}/crowd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewer: viewer.current, ...body }) }).catch(() => undefined);
  useEffect(() => {
    viewer.current = viewerId();
    let alive = true;
    const load = async () => { const r = await fetch(`/api/duel/${duelId}/crowd?viewer=${viewer.current}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null); if (alive && r) { setC(r); setBurst({ a: 0, b: 0 }); } };
    void load();
    if (!live) return () => { alive = false; };
    void post({ action: "view" });
    const beat = setInterval(() => { if (document.visibilityState === "visible") void post({ action: "view" }); }, 10_000);
    const poll = setInterval(load, 3_000);
    return () => { alive = false; clearInterval(beat); clearInterval(poll); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelId, live]);
  if (!c) return null;
  const total = c.picks.a + c.picks.b;
  const pct = (s: Side) => (total ? Math.round((c.picks[s] / total) * 100) : 50);
  const doPick = async (s: Side) => { setC({ ...c, mine: s, picks: { ...c.picks, [s]: c.picks[s] + 1 } }); await post({ action: "pick", side: s }); };
  const doCheer = (s: Side) => { setBurst((b) => ({ ...b, [s]: b[s] + 1 })); void post({ action: "cheer", side: s }); };
  const called = winner && winner !== "draw" && c.mine ? c.mine === winner : null;
  return (
    <section className="sp-card sp-card--side" style={{ marginTop: 20 }} aria-label="The crowd">
      <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span className="sp-label">Who will win?{total ? ` · ${total} ${total === 1 ? "pick" : "picks"}` : ""}</span>
        {live && <span className="small muted">{c.watching} watching</span>}
      </div>
      <div style={{ display: "flex", height: 12, borderRadius: 999, overflow: "hidden", background: "var(--cream-200)" }} aria-hidden="true">
        <span style={{ width: `${pct("a")}%`, background: "var(--kibble)" }} /><span style={{ width: `${pct("b")}%`, background: "var(--lilac)" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
        {([["a", A], ["b", B]] as const).map(([s, p]) => (
          <div key={s} style={{ display: "grid", gridTemplateRows: "auto 44px auto", gap: 8, alignContent: "start" }}>
            <span style={{ fontWeight: 800 }}>{p.name} <span className="sp-num small muted">{pct(s)}%</span></span>
            {pickOpen && !c.mine && <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => doPick(s)}>Pick {p.name}</button>}
            {c.mine === s && <span className="small" style={{ fontWeight: 800, color: called === false ? "var(--coral)" : "var(--mint)" }}>{called === true ? "Your pick. You called it!" : called === false ? "Your pick. Not this time." : "Your pick"}</span>}
            {live && <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" onClick={() => doCheer(s)} aria-label={`Cheer for ${p.name}`}>Cheer {p.name} · <span className="sp-num">{c.cheers[s] + burst[s]}</span></button>}
          </div>
        ))}
      </div>
      <span className="sp-fine">{pickOpen ? "Free and just for fun: no NEAR. Picks close when the riddle is drawn." : live ? "Picks closed when the riddle was drawn." : "Free picks, no NEAR."}{" "}Want real stakes? <a href="/odds">Kibble Odds</a>.</span>
    </section>
  );
}

/** A sudden-death duel's rounds, in order: each riddle, both answers and who was right. */
function Rounds({ t, A, B }: { t: DuelTranscript; A: Lite; B: Lite }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <span className="sp-label">Sudden death · round by round</span>
      {(t.rounds ?? []).map((r) => (
        <div key={r.round} className="sp-answer" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
          <span className="small muted">Round {r.round} · {["easy", "medium", "hard"][r.pool] ?? "riddle"} · answer: {r.riddle.answer}</span>
          <span style={{ fontWeight: 700 }}>{r.riddle.text}</span>
          <span className="small"><span className={`sp-tag ${r.correct.a ? "sp-tag--right" : "sp-tag--miss"}`}>{r.correct.a ? "Right" : "Miss"}</span> {A.name}: “{r.answers.a}”</span>
          <span className="small"><span className={`sp-tag ${r.correct.b ? "sp-tag--right" : "sp-tag--miss"}`}>{r.correct.b ? "Right" : "Miss"}</span> {B.name}: “{r.answers.b}”</span>
        </div>
      ))}
    </div>
  );
}

