"use client";

import { useEffect, useState } from "react";
import { Badge, Button, PageHero, PetSprite, Strip } from "@/components/kibble";
import { renderFor } from "@/lib/pets";
import type { Duel, DuelTranscript } from "@/lib/arena";

/* Four beats: the riddle drops in, both answers type out, the referee rules, the pot slides to
   the winner. Everything shown comes from the settled transcript; nothing is invented. */

const BEATS = ["Riddle", "Answers", "Verdict", "Pot moves"];
const nearOf = (y: string) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

function useTyped(text: string, on: boolean, speed = 18) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return setN(0);
    setN(0);
    const t = setInterval(() => setN((k) => (k >= text.length ? (clearInterval(t), k) : k + 1)), speed);
    return () => clearInterval(t);
  }, [text, on, speed]);
  return on ? text.slice(0, n) : "";
}

/** A drawn duel's riddle, checked on the server against the chain (app/duel/[id]/page.tsx). */
export type DrawCheck = {
  pool: string; index: number; size: number; seed: string; ok: boolean; why?: string; decided?: { line: string; ok: boolean };
  /** a sudden-death duel: each later round's draw checked the same way */
  rounds?: Array<{ round: number; pool: string; index: number; size: number; ok: boolean; why?: string }>;
};

export function DuelStage({ duel: initialDuel, transcript: initialTranscript, names, drawCheck }: { duel: Duel; transcript: DuelTranscript | null; names?: { a: string; b: string }; drawCheck?: DrawCheck | null }) {
  const [beat, setBeat] = useState(0);
  const [auto, setAuto] = useState(true);
  const [duel, setDuel] = useState(initialDuel);
  const [t, setT] = useState(initialTranscript);
  const [running, setRunning] = useState(false);
  // a duel that is accepted but not settled: watch it live, and kick the brain if nobody has
  useEffect(() => {
    if (t || duel.status === "settled" || duel.status === "cancelled") return;
    let alive = true;
    const tick = async () => {
      const r = await fetch(`/api/duel/${duel.id}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
      if (!alive || !r) return;
      if (r.duel) setDuel(r.duel);
      if (r.transcript) setT(r.transcript);
    };
    const h = setInterval(tick, 3000);
    tick();
    if ((duel.status === "accepted" || duel.status === "open" || duel.status === "locking" || duel.status === "accepting") && !running) {
      setRunning(true);
      fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId: duel.id }) }).catch(() => undefined);
    }
    return () => { alive = false; clearInterval(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duel.status, t]);
  const typedA = useTyped(t?.answers.a ?? "", beat >= 1);
  const typedB = useTyped(t?.answers.b ?? "", beat >= 1, 22);
  useEffect(() => {
    if (!auto || !t) return;
    if (beat >= 3) return;
    const wait = beat === 0 ? 2200 : beat === 1 ? 900 + Math.max(t.answers.a.length, t.answers.b.length) * 24 : 2600;
    const h = setTimeout(() => setBeat((b) => Math.min(3, b + 1)), wait);
    return () => clearTimeout(h);
  }, [beat, auto, t]);

  if (!t) {
    return (
      <>
      <PageHero compact eyebrow={`Arena · Duel #${duel.id}`} tone="coral" art="/town/places/arena.jpg" artAlt="The arena" title={`${names?.a ?? duel.pet_a} vs ${names?.b ?? duel.pet_b}`} />
      <section className="wrap stack" style={{ paddingTop: 28, paddingBottom: 72, gap: 12 }}>
        <p className="body muted">{duel.status === "locking" || duel.status === "accepting" ? "Locking the stakes on NEAR. This page updates by itself." : duel.status === "open" ? `Waiting for ${names?.b ?? duel.pet_b} to accept; an unaccepted challenge expires after two days. This page updates by itself.` : duel.status === "accepted" ? "The riddle is drawn on chain (a duel with an Odds market draws only after betting closes), then both pets answer inside their enclaves and the judge reads. The show starts the moment it settles. If it hasn’t settled a day after the accept, either owner can call a draw and take both stakes back." : `This duel is ${duel.status}.`}</p>
        {duel.status !== "cancelled" && <Strip tone="chain" busy>Live · watching duel #{duel.id} on NEAR</Strip>}
        <div className="row"><Button href="/arena">Back to the arena</Button></div>
      </section>
      </>
    );
  }

  const w = t.referee.winner;
  const stake = nearOf(duel.stake);
  const potLabel = beat >= 3 ? (w === "draw" ? "returned to both" : `to ${w === "a" ? t.pets.a.name : t.pets.b.name}`) : "in the pot";
  const potX = beat >= 3 ? (w === "a" ? -1 : w === "b" ? 1 : 0) : 0;

  return (
    <>
      <PageHero compact eyebrow={`Arena · Duel #${t.duelId}`} tone="coral" art="/town/places/arena.jpg" artAlt="The arena" title={`${t.pets.a.name} vs ${t.pets.b.name}`} lede={`One riddle, ${stake} NEAR staked on each side. Each pet answers alone, and a model inside a sealed enclave judges the answers.`}>
        {BEATS.map((b, i) => (
          <button key={b} type="button" className="kb-beat" data-on={i <= beat} onClick={() => { setAuto(false); setBeat(i); }}><span className="kb-beat__n">{i + 1}</span>{b}</button>
        ))}
      </PageHero>
      <div style={{ height: 24 }} />

      <section className="wrap" style={{ paddingBottom: 20 }}>
        <div className="kb-stage">
          <style>{`@media (min-width: 980px){ .kb-stage__grid { grid-template-columns: 300px minmax(0,1fr) 300px !important; } }`}</style>
          <div className="kb-stage__grid grid" style={{ gridTemplateColumns: "1fr", gap: 32, alignItems: "start" }}>
            <Fighter pet={t.pets.a} text={typedA} typing={beat === 1 && typedA.length < t.answers.a.length} state={beat >= 2 ? (w === "a" ? "winner" : w === "draw" ? "draw" : "loser") : ""} />
            <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 18, paddingTop: 8 }}>
              <Badge tone="private" dot>Enclave referee · {t.referee.model.split("/")[1]}</Badge>
              <div className="card stack kb-stage__riddle" data-on={beat >= 0}>
                <span className="label muted">The riddle</span>
                <p className="display-md" style={{ margin: 0, fontWeight: 500, lineHeight: 1.2 }}>{t.riddle.text}</p>
                {beat >= 2 && <span className="small muted">Answer: {t.riddle.answer}</span>}
                {drawCheck && (
                  <span className="small muted" title={`seed ${drawCheck.seed}`}>
                    {drawCheck.ok ? "✓" : "✗"} Drawn on chain: riddle {drawCheck.index + 1} of {drawCheck.size} in the {drawCheck.pool} pool, picked by the block&apos;s randomness{drawCheck.ok ? "; its proof checks against the pool locked on chain" : ` (${drawCheck.why})`}
                  </span>
                )}
                {drawCheck?.decided && beat >= 2 && (
                  <span className="small muted">
                    {drawCheck.decided.ok ? "✓" : "✗"} {drawCheck.decided.line} (read in an order the draw set; the judge only said who was right)
                  </span>
                )}
              </div>
              <div className="kb-pot" style={{ transform: `translateX(${potX * 180}px)` }}>
                <div className="kb-pot__coins">{Array.from({ length: 4 }).map((_, i) => <span key={i} className="kb-pot__coin" />)}</div>
                <span className="num" style={{ fontSize: 18 }}>{nearOf((BigInt(duel.stake) * 2n).toString())} NEAR</span>
                <span className="label muted">{potLabel}</span>
              </div>
              {beat >= 2 && (
                <div className="stack kb-stage__verdict" style={{ gap: 6 }}>
                  <span className="label" style={{ color: "var(--gold)" }}>Verdict</span>
                  <span className="body">{t.referee.reason}</span>
                </div>
              )}
              {beat >= 2 && t.rounds && t.rounds.length > 1 && (
                <div className="stack" style={{ gap: 10, textAlign: "left", width: "100%" }}>
                  <span className="label muted">Sudden death: both right plays another riddle</span>
                  {t.rounds.map((r) => {
                    const chk = r.round > 1 ? drawCheck?.rounds?.find((x) => x.round === r.round) : null;
                    return (
                      <div key={r.round} className="card stack" style={{ gap: 4 }}>
                        <span className="small muted">Round {r.round} · {["easy", "medium", "hard"][r.pool] ?? "riddle"}{chk ? ` · ${chk.ok ? "✓ drawn on chain" : `✗ ${chk.why}`}` : ""}</span>
                        <span className="body">{r.riddle.text}</span>
                        <span className="small">{r.correct.a ? "✓" : "✗"} {t.pets.a.name}: {r.answers.a}</span>
                        <span className="small">{r.correct.b ? "✓" : "✗"} {t.pets.b.name}: {r.answers.b}</span>
                        <span className="small muted">Answer: {r.riddle.answer}. {r.reason}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                {beat < 3 ? <Button onClick={() => { setAuto(false); setBeat((b) => b + 1); }}>{["Pets answer", "Referee decides", "Move the pot"][beat]}</Button> : <Button href="/arena">Back to the arena</Button>}
                <Button variant="secondary" onClick={() => { setBeat(0); setAuto(true); }}>Replay</Button>
              </div>
            </div>
            <Fighter pet={t.pets.b} text={typedB} typing={beat === 1 && typedB.length < t.answers.b.length} state={beat >= 2 ? (w === "b" ? "winner" : w === "draw" ? "draw" : "loser") : ""} />
          </div>
        </div>
      </section>

      <section className="wrap row" style={{ justifyContent: "space-between", gap: 16, paddingBottom: 72 }}>
        <span className="small muted">Settled on NEAR by arena.kibble.near · the referee&apos;s fee comes out of the loser&apos;s stake (10% on duels since 26 Oct); a draw returns both stakes{t.tx ? ` · tx ${t.tx.slice(0, 10)}…` : ""}</span>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" variant="secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`${t.pets.a.name} vs ${t.pets.b.name} in a Kibble riddle duel on @NEARProtocol:`)}&url=${encodeURIComponent(`https://playkibble.com/duel/${t.duelId}`)}`}>Share this duel</Button>
        </div>
      </section>
    </>
  );
}

function Fighter({ pet, text, typing, state }: { pet: DuelTranscript["pets"]["a"]; text: string; typing: boolean; state: "" | "winner" | "loser" | "draw" }) {
  const lite = { species: pet.species, mood: pet.mood, trait: pet.rare_trait === "none" ? null : pet.rare_trait, palette: pet.palette } as const;
  return (
    <div className={`kb-fighter kb-fighter--${state || "none"}`}>
      <PetSprite src={renderFor(lite)} species={pet.species} name={pet.name} level={pet.level} size="min(260px, 100%)" react={state === "winner" ? { kind: "cheer", key: 1 } : null} />
      <span className="display-md">{pet.name}</span>
      <span className="label muted">{pet.species} · Level {pet.level} · {pet.personality_id}</span>
      {state && <Badge tone={state === "winner" ? "rare" : state === "draw" ? "neutral" : "warn"}>{state === "winner" ? "Winner" : state === "draw" ? "Draw" : "Lost"}</Badge>}
      <div className="kb-fighter__bubble">{text || (typing ? "" : "…")}{typing && <span className="kb-fighter__cursor" aria-hidden />}</div>
    </div>
  );
}
