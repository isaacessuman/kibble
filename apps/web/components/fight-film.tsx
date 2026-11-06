"use client";
/* A combat duel's replay (Isaac, 6 Nov). With a finished fight film (lib/fight-film.ts) it plays the four shots
   back to back with what fighting games use to sell a hit: the health bars from the arena's record, a held frame
   on each impact (hit-stop), a flash and a shake, slow motion into the knockout and the call-outs. Without one
   (most duels, or a film still rendering) it plays the same record as a 2D bout with the pets' battle designs.
   Either way the result shown is the chain's; the pictures only show it. */

import { useEffect, useMemo, useRef, useState } from "react";
import { CRIT, GUARD, MEND, MISS, BLOCKED, SPECIAL, SPECIAL_NAMES, WAKE, RULE_NAMES, fight, type Fighter, type Step } from "@/lib/fight";
import type { Beat } from "@/lib/film-plan";
import "./fight-film.css";

export type FilmView = { status: string; shots: string[]; beats: Beat[]; maxHp: [number, number] } | null;
export type CombatRecord = { rules: number; seed: string; fighters: [Fighter, Fighter]; knockout: boolean; turns: number; digest: string };

type Tg = { WebApp?: { HapticFeedback?: { impactOccurred: (s: string) => void; notificationOccurred: (s: string) => void } } };
function buzz(kind: "hit" | "big" | "ko") {
  const tg = (globalThis as unknown as { Telegram?: Tg }).Telegram?.WebApp?.HapticFeedback;
  if (tg) { if (kind === "ko") tg.notificationOccurred("success"); else tg.impactOccurred(kind === "big" ? "heavy" : "medium"); return; }
  navigator.vibrate?.(kind === "ko" ? [60, 40, 120] : kind === "big" ? 70 : 30);
}
let ac: AudioContext | null = null;
function thump(power = 1) {
  try {
    ac ??= new AudioContext();
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    g.gain.setValueAtTime(0.6 * power, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.4);
  } catch { /* no sound is fine */ }
}

function Hud({ names, hp, max, trail }: { names: [string, string]; hp: [number, number]; max: [number, number]; trail: [number, number] }) {
  return (
    <div className="ff-hud">
      {[0, 1].map((i) => (
        <div key={i} className={`ff-side ff-side--${i ? "b" : "a"}`}>
          <div className="ff-bar">
            <i className="ff-trail" style={{ width: `${(100 * trail[i]) / max[i]}%` }} />
            <i className="ff-fill" style={{ width: `${(100 * hp[i]) / max[i]}%` }} />
          </div>
          <span className="ff-name">{names[i]}</span>
        </div>
      ))}
    </div>
  );
}

/** The trail eases down to the health it follows, like a fighting game's damage trail. */
function useTrail(hp: [number, number]): [number, number] {
  const [trail, setTrail] = useState(hp);
  useEffect(() => {
    const id = setInterval(() => setTrail((t) => [t[0] > hp[0] ? Math.max(hp[0], t[0] - Math.max(1, (t[0] - hp[0]) * 0.15)) : hp[0], t[1] > hp[1] ? Math.max(hp[1], t[1] - Math.max(1, (t[1] - hp[1]) * 0.15)) : hp[1]]), 40);
    return () => clearInterval(id);
  }, [hp]);
  return trail;
}

export function CombatReplay({ record, film, names, winner }: { record: CombatRecord; film: FilmView; names: [string, string]; winner: "a" | "b" }) {
  const ready = film?.status === "done" && film.shots.length === 4;
  return (
    <section className="ff">
      <div className="ff-meta">
        <span className="sp-label">{RULE_NAMES[record.rules] ?? "Open"} rules · fought on NEAR</span>
        <span className="ff-note">{ready ? "Fight film of the arena's fight" : film && film.status !== "failed" ? "Fight film rendering… here is the fight in the meantime" : "The arena's fight, move by move"}</span>
      </div>
      {ready ? <FilmPlayer film={film!} names={names} /> : <Bout2D record={record} names={names} />}
      <p className="ff-proof">
        {names[winner === "a" ? 0 : 1]} won{record.knockout ? ` by knockout in ${record.turns} turns` : ` on health left after ${record.turns} turns`}. The result is the arena contract&apos;s:
        anyone can replay this fight from its seed <code>{record.seed.slice(0, 12)}…</code> (digest <code>{record.digest}</code>).
      </p>
    </section>
  );
}

function FilmPlayer({ film, names }: { film: NonNullable<FilmView>; names: [string, string] }) {
  const vids = useRef<Array<HTMLVideoElement | null>>([]);
  const [shot, setShot] = useState(-1);
  const [hp, setHp] = useState<[number, number]>(film.maxHp);
  const trail = useTrail(hp);
  const [call, setCall] = useState<{ text: string; ko?: boolean; key: number } | null>(null);
  const [fx, setFx] = useState<"" | "hit" | "big">("");
  const fired = useRef(new Set<number>());
  const beats = film.beats;

  const flash = (k: "hit" | "big") => { setFx(k); thump(k === "big" ? 1.2 : 0.8); buzz(k); setTimeout(() => setFx(""), k === "big" ? 520 : 320); };
  const say = (text: string, ko?: boolean) => { setCall({ text, ko, key: Date.now() }); if (ko) buzz("ko"); };
  const apply = (b: Beat) => { if (b.hp) setHp(b.hp); if (b.call) say(b.call, b.ko); if (b.impact) flash(b.impact); };

  const start = (i: number) => {
    setShot(i);
    const v = vids.current[i];
    if (!v) return;
    v.currentTime = 0;
    const slow = beats.find((b) => b.shot === i && b.slowUntil);
    v.playbackRate = slow ? 0.5 : 1;
    void v.play().catch(() => undefined);
  };
  const onTime = (i: number) => {
    const v = vids.current[i];
    if (!v) return;
    beats.forEach((b, k) => {
      if (b.shot !== i || b.at === "end" || fired.current.has(k) || v.currentTime < b.at) return;
      fired.current.add(k);
      apply(b);
    });
    const slow = beats.find((b) => b.shot === i && b.slowUntil);
    if (slow && v.currentTime >= (slow.slowUntil ?? 0) && v.playbackRate !== 1) v.playbackRate = 1;
  };
  const onEnd = (i: number) => {
    // the impact frame is the shot's last: hold it (hit-stop), then cut to the next shot
    const ends = beats.map((b, k) => ({ b, k })).filter(({ b, k }) => b.shot === i && b.at === "end" && !fired.current.has(k));
    ends.forEach(({ b, k }) => { fired.current.add(k); apply(b); });
    const hold = ends.some(({ b }) => b.impact === "big") ? 520 : ends.length ? 320 : 0;
    if (i < 3) setTimeout(() => start(i + 1), hold);
    else setShot(4);
  };
  const play = () => {
    fired.current.clear(); setHp(film.maxHp); setCall(null);
    beats.forEach((b, k) => { if (b.shot === 0 && b.at === 0) { fired.current.add(k); if (b.hp) setHp(b.hp); } });
    start(0);
  };
  // the next shot is fetched while this one plays, so the cut is clean
  useEffect(() => { if (shot >= 0 && shot < 3) vids.current[shot + 1]?.load(); }, [shot]);

  return (
    <div className={`ff-stage ${fx ? `ff-stage--${fx}` : ""}`}>
      {film.shots.map((src, i) => (
        <video key={src} ref={(el) => { vids.current[i] = el; }} className="ff-video" style={{ opacity: shot === i || (shot === 4 && i === 3) || (shot === -1 && i === 0) ? 1 : 0 }}
          src={src} playsInline preload={i === 0 ? "auto" : "metadata"} muted={false} onTimeUpdate={() => onTime(i)} onEnded={() => onEnd(i)} />
      ))}
      <Hud names={names} hp={hp} max={film.maxHp} trail={trail} />
      {call && <div key={call.key} className={`ff-call ${call.ko ? "ff-call--ko" : ""}`}>{call.text}</div>}
      {(shot === -1 || shot === 4) && <button className="ff-play" onClick={play}>{shot === 4 ? "↻ Watch again" : "▶ Watch the fight"}</button>}
    </div>
  );
}

const MOVE = ["Strike", "Heavy blow", "Guard", "Special", "Mend", "Wakes up", "Combo"];

/** The fight as a 2D bout: the arena's record, step by step, with both pets' battle designs. */
function Bout2D({ record, names }: { record: CombatRecord; names: [string, string] }) {
  const bout = useMemo(() => fight(record.fighters[0], record.fighters[1], record.seed, record.rules), [record]);
  const [k, setK] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const steps = bout.steps;
  const s: Step | null = k >= 0 && k < steps.length ? steps[k] : null;
  const hp: [number, number] = k < 0 ? bout.max_hp : steps[Math.min(k, steps.length - 1)].hp;
  const trail = useTrail(hp);
  const done = k >= steps.length;
  useEffect(() => {
    if (!playing) return;
    if (k >= steps.length) { setPlaying(false); return; }
    const st = k >= 0 ? steps[k] : null;
    if (st && st.dmg > 0) { thump(st.outcome === CRIT || st.mv === SPECIAL ? 1.2 : 0.7); buzz(st.outcome === CRIT || st.mv === SPECIAL ? "big" : "hit"); }
    if (k === steps.length - 1 && bout.knockout) setTimeout(() => buzz("ko"), 400);
    const id = setTimeout(() => setK((x) => x + 1), k < 0 ? 700 : st && (st.outcome === CRIT || st.mv === SPECIAL) ? 1300 : 950);
    return () => clearTimeout(id);
  }, [k, playing, steps, bout.knockout]);
  const label = s ? (s.mv === SPECIAL ? `${SPECIAL_NAMES[record.fighters[s.actor].rare] ?? "Special"}!` : s.mv === WAKE ? "Wakes up" : MOVE[s.mv]) : "";
  const hitSide = s && s.dmg > 0 ? 1 - s.actor : -1;
  const loser = 1 - bout.winner;
  return (
    <div className="ff-stage ff-stage--2d">
      <div className="ff-arena" />
      {[0, 1].map((i) => (
        <img key={i} alt={names[i]} src={`/pets/battle/${/^[a-z]+$/.test(record.fighters[i].species) ? record.fighters[i].species : "blob"}.webp`}
          className={`ff-pet ff-pet--${i ? "b" : "a"} ${s?.actor === i && s.mv !== GUARD && s.mv !== MEND && s.mv !== WAKE ? "ff-pet--lunge" : ""} ${hitSide === i ? "ff-pet--hit" : ""} ${s?.actor === i && s.mv === GUARD ? "ff-pet--guard" : ""} ${done && bout.knockout && loser === i ? "ff-pet--ko" : ""}`} />
      ))}
      <Hud names={names} hp={hp} max={bout.max_hp} trail={trail} />
      {s && <div key={k} className={`ff-call ${s.outcome === CRIT || s.mv === SPECIAL ? "" : "ff-call--small"}`}>{s.outcome === MISS ? `${label} · missed` : s.outcome === BLOCKED ? `${label} · blocked` : s.outcome === CRIT ? `CRITICAL! ${s.dmg}` : s.dmg ? `${label} · ${s.dmg}` : label}</div>}
      {done && <div className="ff-call ff-call--ko">{bout.knockout ? "K.O.!" : "TIME!"}</div>}
      {!playing && <button className="ff-play" onClick={() => { setK(-1); setPlaying(true); }}>{done ? "↻ Watch again" : "▶ Watch the fight"}</button>}
    </div>
  );
}
