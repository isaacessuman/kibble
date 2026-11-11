"use client";
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import type { RaceView, WorldApi, WorldPet } from "@/lib/world/engine";
import { ITEMS, LEVELS, type Level, type RaceEvent } from "@/lib/world/race";

/* The Kibble Grand Prix, as the page shows it: the card at the paddock where a race is set up, the dials while it is
   run, and the result. The race itself is lib/world/race.ts, drawn by the engine; nothing here decides anything
   about it. Nothing is on chain, nothing is staked and nothing is won but the place: best times and cups are kept in
   this browser. */

export type RaceSetup = { rivals: number; laps: 2 | 3; level: Level; assist: boolean };
export type Guest = { pet: WorldPet; owner: string; /** its owner said they would drive it themselves, live */ drives?: boolean };
type Ask = "asking" | "yes" | "live" | "no" | "quiet";

const KEY = "kibble.town.race", read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(`${KEY}.${k}`); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, write = (k: string, v: unknown) => { try { localStorage.setItem(`${KEY}.${k}`, JSON.stringify(v)); } catch { /* a private window keeps nothing */ } };
export const loadSetup = (phone: boolean): RaceSetup => ({ rivals: 5, laps: 3, level: 0, assist: phone, ...read<Partial<RaceSetup>>("setup", {}) });
const bestKey = (s: RaceSetup) => `best.${s.laps}.${s.level}`;
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;
const nth = (n: number) => (n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th");
const shuffled = <T,>(l: T[]) => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** The card at the paddock: how many to race, how far, how hard, and who. */
export function RaceCard({ house, phone, online, canLive, asks, gathering, onAsk, onStart, onClose }: {
  house: WorldPet[]; phone: boolean;
  /** other players in town now, whose pets can be asked for (null: not online yourself) */
  online: Guest[] | null; /** whether going online is switched on at all */ canLive: boolean; asks: Record<string, Ask>; /** the players who said they would drive are being called to the grid */ gathering: boolean; onAsk: (g: Guest) => void;
  onStart: (s: RaceSetup, rivals: WorldPet[], guests: Guest[]) => void; onClose: () => void;
}) {
  const [s, setS] = useState<RaceSetup>(() => loadSetup(phone)), [deal, setDeal] = useState(0);
  const set = (p: Partial<RaceSetup>) => setS((c) => { const n = { ...c, ...p }; write("setup", n); return n; });
  const guests = useMemo(() => (online ?? []).filter((g) => asks[g.pet.id] === "yes" || asks[g.pet.id] === "live"), [online, asks]);
  const most = Math.min(7, house.length + guests.length), count = Math.max(1, Math.min(s.rivals, most));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a fresh draw only when asked for, or when the cast changes
  const pool = useMemo(() => shuffled(house), [house, deal]);
  const field = [...guests.map((g) => g.pet), ...pool.filter((p) => !guests.some((g) => g.pet.id === p.id))].slice(0, count);
  const best = read<number | null>(bestKey(s), null), cups = read<number[]>("cups", [0, 0, 0]);
  if (!most) return (<aside className="wd-panel wd-racecard"><h2>🏁 The Kibble Grand Prix</h2><p>The house pets couldn&apos;t be found just now, so there is nobody to race. Try again in a moment.</p><button className="wd-link" onClick={onClose}>Close</button></aside>);
  return (
    <aside className="wd-panel wd-racecard" aria-label="Set up a race">
      <h2>🏁 The Kibble Grand Prix</h2>
      <p className="wd-race-fine">Go-karts round Kartwheel Cay. Free, just for fun: nothing is staked, and your times and cups are kept in this browser.</p>
      <div className="wd-race-set">
        <span>Rivals</span>
        <div className="wd-seg">{Array.from({ length: most }, (_, i) => i + 1).map((n) => <button key={n} className={n === count ? "on" : ""} aria-pressed={n === count} onClick={() => set({ rivals: n })}>{n}</button>)}</div>
        <span>Laps</span>
        <div className="wd-seg">{([2, 3] as const).map((n) => <button key={n} className={n === s.laps ? "on" : ""} aria-pressed={n === s.laps} onClick={() => set({ laps: n })}>{n}</button>)}</div>
        <span>Pace</span>
        <div className="wd-seg">{LEVELS.map((l, i) => <button key={l.name} className={i === s.level ? "on" : ""} aria-pressed={i === s.level} title={l.note} onClick={() => set({ level: i as Level })}>{cups[i] ? "🏆 " : ""}{l.name}</button>)}</div>
      </div>
      <label className="wd-race-check"><input type="checkbox" checked={s.assist} onChange={(e) => set({ assist: e.target.checked })} /> Steering help <small>nudges you back when you run wide; the last stage of drift boost needs it off</small></label>
      <div className="wd-race-field">
        <small>On the grid with you</small>
        <div>{field.map((p) => <span key={p.id} className={guests.some((g) => g.pet.id === p.id) ? "guest" : ""}>{guests.some((g) => g.pet.id === p.id && g.drives) ? "🎮 " : ""}{p.name}</span>)}{house.length > count - guests.length && <button className="wd-link" onClick={() => setDeal((d) => d + 1)}>Shuffle</button>}</div>
        <small className="wd-race-note">House pets are the town's own: the computer drives them, and they race straight away.</small>
      </div>
      <div className="wd-race-ask">
        <small>Race another player&apos;s pet</small>
        {!canLive ? <p className="wd-race-fine">A pet with an owner only races if its owner says yes, and asking them isn&apos;t switched on here yet. The house pets are always up for it.</p>
          : online === null ? <p className="wd-race-fine">Go online (top right) to ask players who are in town. A pet with an owner only races if its owner says yes.</p>
          : online.length === 0 ? <p className="wd-race-fine">Nobody else is online in town right now.</p>
            : <ul>{online.map((g) => { const a = asks[g.pet.id]; return (<li key={g.pet.id}><span><b>{g.pet.name}</b></span>{a === "live" ? <em className="yes">🎮 Said yes · driving it themselves</em> : a === "yes" ? <em className="yes">Said yes · the computer drives</em> : a === "asking" ? <em>Asked… waiting for an answer</em> : <><button className="wd-btn wd-btn--2" onClick={() => onAsk(g)}>{a ? "Ask again" : "Ask to race"}</button>{a === "no" && <em>Said no</em>}{a === "quiet" && <em>Didn&apos;t answer</em>}</>}</li>); })}</ul>}
        {online !== null && online.length > 0 && <small className="wd-race-note">Their owner has to say yes. A yes lasts 15 minutes. They drive their own pet (🎮), or let the computer drive it and carry on.</small>}
      </div>
      {best !== null && <p className="wd-race-fine">Your best over {s.laps} laps at {LEVELS[s.level].name}: <b>{clock(best)}</b></p>}
      <div className="wd-row"><button className="wd-btn" disabled={gathering} onClick={() => onStart({ ...s, rivals: count }, field, guests.filter((g) => field.some((p) => p.id === g.pet.id)))}>{gathering ? "Calling the drivers to the grid…" : "Start the race"}</button><button className="wd-btn wd-btn--2" onClick={onClose}>Not now</button></div>
      <p className="wd-race-keys">{phone ? "The kart goes by itself: pull the stick back to brake. Steer with the stick, hold Drift through a bend and let go for a boost, tap the treat to use it." : "W to go, A and D to steer, S to brake. Hold Space through a bend to drift, let go for a boost. E uses what you pick up."}</p>
    </aside>
  );
}

/** What the owner of an asked-for pet sees, with a clock on it: race them yourself, let the computer drive your pet,
    or no. Saying nothing is a no. */
export function RaceAsk({ asker, pet, until, onAnswer }: { asker: string; pet: string; until: number; onAnswer: (say: "drive" | "computer" | "no" | null) => void }) {
  const [left, setLeft] = useState(() => Math.max(0, until - Date.now()));
  useEffect(() => { const t = setInterval(() => { const l = until - Date.now(); if (l <= 0) { clearInterval(t); onAnswer(null); } else setLeft(l); }, 200); return () => clearInterval(t); }, [until, onAnswer]);
  return (
    <aside className="wd-panel wd-raceask" role="alertdialog" aria-label="A race invitation">
      <h2>🏁 {asker} would like to race {pet}</h2>
      <p>A go-kart race on Kartwheel Cay, just for fun. Drive {pet} yourself and you&apos;ll be taken to the grid when they start; or let the computer drive {pet} and carry on as you are. Either way it&apos;s good for the next 15 minutes.</p>
      <div className="wd-raceask-bar"><i style={{ width: `${Math.round((left / 20_000) * 100)}%` }} /></div>
      <div className="wd-row"><button className="wd-btn" onClick={() => onAnswer("drive")}>🎮 I&apos;ll drive {pet}</button><button className="wd-btn wd-btn--2" onClick={() => onAnswer("computer")}>Let the computer drive</button><button className="wd-btn wd-btn--2" onClick={() => onAnswer("no")}>No thanks</button></div>
    </aside>
  );
}

/** The kart's engine: one low note that climbs with speed, so the ears know how fast it is going. Off with the music. */
function useEngine(on: boolean, speed: number, boosting: boolean) {
  const eng = useRef<{ ctx: AudioContext; osc: OscillatorNode; gain: GainNode } | null>(null);
  useEffect(() => {
    if (!on) return;
    try { const ctx = new AudioContext(), osc = ctx.createOscillator(), low = ctx.createBiquadFilter(), gain = ctx.createGain(); osc.type = "sawtooth"; osc.frequency.value = 60; low.type = "lowpass"; low.frequency.value = 480; gain.gain.value = 0; osc.connect(low).connect(gain).connect(ctx.destination); osc.start(); void ctx.resume(); eng.current = { ctx, osc, gain }; } catch { /* no sound is fine */ }
    return () => { const e = eng.current; eng.current = null; if (e) try { e.osc.stop(); void e.ctx.close(); } catch { /* already gone */ } };
  }, [on]);
  useEffect(() => { const e = eng.current; if (!e) return; const t = e.ctx.currentTime; e.osc.frequency.setTargetAtTime(58 + Math.min(1.5, speed) * 92 + (boosting ? 24 : 0), t, 0.09); e.gain.gain.setTargetAtTime(0.014 + Math.min(1, speed) * 0.026, t, 0.12); }, [speed, boosting]);
}

type Flash = { text: string; tone: "big" | "good" | "bad" | "note"; until: number };
/** The dials while a race is on, the lights' count, and the result when it is over. */
export function RaceHud({ api, sink, phone, setup, guests, sound, hum, live, host, kinds, note, onOver, onAgain, onSetup, onLeave }: {
  api: RefObject<WorldApi | null>; sink: MutableRefObject<((e: RaceEvent) => void) | null>; phone: boolean; setup: RaceSetup; guests: Guest[];
  sound: (freq: number, len?: number, type?: OscillatorType, vol?: number) => void; /** whether the engine is heard (it goes quiet with the music) */ hum: boolean;
  /** other players are driving in it; whether this player called it; and who drives each kart (by its id in the race) */ live: boolean; host: boolean; kinds: Record<string, "house" | "player" | "proxy">; /** something to say as it starts (a driver who couldn't come) */ note: string | null; /** once, when everyone is home: who came where */ onOver: (order: RaceView["order"]) => void; onAgain: () => void; onSetup: () => void; onLeave: () => void;
}) {
  const [v, setV] = useState<RaceView | null>(null), [flash, setFlash] = useState<Flash | null>(null), [count, setCount] = useState<string | null>(null), [record, setRecord] = useState<"time" | "cup" | null>(null), [won, setWon] = useState<number[]>([0, 0, 0]), [hint, setHint] = useState(() => !read("drifted", false));
  const saved = useRef(false), was = useRef(0), told = useRef(false);
  useEngine(hum && !!v && v.state !== "done" && v.time === null, Math.round((v?.speed ?? 0) * 40) / 40, (v?.boost ?? 0) > 0);
  useEffect(() => { if (v?.state === "done" && !told.current) { told.current = true; onOver(v.order); } }, [v, onOver]);
  useEffect(() => { const t = setInterval(() => setV(api.current?.race.view() ?? null), 80); return () => clearInterval(t); }, [api]);
  // (whatever button started the race keeps the keyboard's focus otherwise, and Space, the drift key, would press it again)
  useEffect(() => { (document.activeElement as HTMLElement | null)?.blur?.(); }, []);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), Math.max(0, flash.until - Date.now())); return () => clearTimeout(t); }, [flash]);
  useEffect(() => {
    const say = (text: string, tone: Flash["tone"], ms = 1500) => setFlash({ text, tone, until: Date.now() + ms });
    sink.current = (e) => {
      if (e.k === "count") { setCount(String(e.n)); sound(392, 0.16, "square", 0.1); }
      else if (e.k === "go") { setCount("GO!"); sound(784, 0.5, "square", 0.12); setTimeout(() => setCount(null), 900); }
      else if (e.k === "over" || e.k === "haz" || e.k === "hazgone") return;
      else if (e.k === "hit") { if (e.who === "me") { say(e.with === "puddle" ? "Splash!" : "Tangled!", "bad", 1100); sound(140, 0.4, "sawtooth", 0.12); } else if (e.by === "me") { say("Got one!", "good", 900); sound(600, 0.14); } }
      else if (e.who !== "me") return; // the rest is only the player's own news
      else if (e.k === "start") { if (e.ok) { say("Flying start!", "good"); sound(988, 0.25); } }
      else if (e.k === "boost") { say(["", "Boost!", "Big boost!", "Mega boost!"][e.stage], "good", 900); sound(520 + e.stage * 140, 0.22, "sawtooth", 0.07); if (hint) { write("drifted", true); setHint(false); } }
      else if (e.k === "pad") sound(700, 0.2, "sawtooth", 0.07);
      else if (e.k === "got") { say(`${ITEMS[e.item].icon} ${ITEMS[e.item].name}`, "note", 1300); sound(660, 0.12); setTimeout(() => sound(880, 0.14), 90); }
      else if (e.k === "use") sound(e.item === "zoomies" || e.item === "rocket" ? 740 : 330, 0.2, "sawtooth", 0.07);
      else if (e.k === "pop") { say("The bubble took it", "note", 1100); sound(900, 0.1); }
      else if (e.k === "final") { say("Final lap!", "big", 1900); [0, 120, 240].forEach((d, i) => setTimeout(() => sound(660 + i * 110, 0.16, "square", 0.1), d)); }
      else if (e.k === "lap") say(`Lap ${clock(e.time)}${e.best && e.lap > 1 ? " · your best" : ""}`, "note", 1700);
      else if (e.k === "rescue") say("Back on the road", "note", 1000);
      else if (e.k === "finish") { say(e.place === 1 ? "You win!" : `${e.place}${nth(e.place)} place`, "big", 2600); [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => sound(f, 0.3), i * 110)); }
    };
    return () => { sink.current = null; };
  }, [sink, sound, hint]);
  // a place gained or lost has its own little sound
  useEffect(() => { if (!v || v.state !== "run" || v.time !== null) return; if (was.current && v.place !== was.current) sound(v.place < was.current ? 880 : 300, 0.1, "triangle", 0.08); was.current = v.place; }, [v, sound]);
  // over: the best time for this kind of race, and a cup for a win at this pace. Kept when the result is final (in a
  // live race that is the host's table, which can put a late finisher ahead), not at the moment of crossing the line.
  useEffect(() => {
    if (!v || v.state !== "done" || v.time === null || saved.current) return; saved.current = true;
    const old = read<number | null>(bestKey(setup), null), cups = read<number[]>("cups", [0, 0, 0]); let got: "time" | "cup" | null = null;
    if (old === null || v.time < old) { write(bestKey(setup), +v.time.toFixed(2)); if (old !== null) got = "time"; }
    if (v.place === 1) { if (!cups[setup.level]) got = "cup"; cups[setup.level] = (cups[setup.level] ?? 0) + 1; write("cups", cups); }
    setWon(cups); setRecord(got);
  }, [v, setup]);
  if (!v) return null;
  const done = v.state === "done", me = v.order.find((r) => r.you), win = v.order[0], stageInk = ["#ffffff", "#5fc8ff", "#ffa23c", "#ff5fd0"][v.stage];
  return (
    <div className={`wd-race${done ? " wd-race--done" : ""}`}>
      {!done && (<>
        <div className="wd-race-top" aria-live="off">
          <div className="wd-race-place"><b>{v.place}</b><sup>{nth(v.place)}</sup><span>of {v.of}</span></div>
          <div className="wd-race-lap"><span>Lap {v.lap}/{v.laps}</span><span>{clock(Math.max(0, v.time ?? v.t))}</span></div>
        </div>
        <ol className="wd-race-order">{v.order.slice(0, 8).map((r) => <li key={r.id} className={r.you ? "you" : ""}><i>{r.place}</i>{r.name}</li>)}</ol>
        <button className={`wd-race-item${v.item ? " has" : ""}${v.rolling ? " roll" : ""}`} onClick={(e) => { api.current?.race.item(); e.currentTarget.blur(); }} disabled={!v.item} aria-label={v.item ? `Use ${ITEMS[v.item].name}` : "No treat in hand"} title={v.item ? ITEMS[v.item].tip : undefined}>
          <span>{v.rolling ? "🎁" : v.item ? ITEMS[v.item].icon : ""}</span>{v.item && !phone && <kbd>E</kbd>}
        </button>
        {(v.drifting || v.boost > 0) && <div className="wd-race-drift" style={{ ["--ink" as string]: v.boost > 0 && !v.drifting ? "#ffb347" : stageInk }}><i style={{ width: `${Math.round((v.drifting ? (v.stage + v.charge) / 3 : Math.min(1, v.boost / 2.3)) * 100)}%` }} /></div>}
        {phone && <button className="wd-race-driftbtn" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); api.current?.race.drift(true); }} onPointerUp={() => api.current?.race.drift(false)} onPointerCancel={() => api.current?.race.drift(false)} onContextMenu={(e) => e.preventDefault()}>Drift</button>}
        {count && <div className={`wd-race-count${count === "GO!" ? " go" : ""}`} key={count}>{count}</div>}
        {v.state === "count" && v.t > -3.2 && v.t < -1.2 && <div className="wd-race-tip">{note ? <>{note}<br /></> : null}{phone ? "It goes by itself on green. Push the stick forward just after the last light comes on for a flying start. Too early and you spin" : "Press W just after the last light comes on for a flying start. Hold it too early and you spin"}</div>}
        {v.wrong && <div className="wd-race-flash bad">Wrong way!</div>}
        {!v.wrong && flash && <div className={`wd-race-flash ${flash.tone}`} key={flash.text + flash.until}>{flash.text}</div>}
        {hint && v.state === "run" && v.t > 5 && v.t < 24 && !v.drifting && v.time === null && <div className="wd-race-tip">{phone ? "Hold Drift" : "Hold Space"} while turning through a bend, then let go for a boost</div>}
        {v.time !== null && <div className="wd-race-tip">Home! Waiting for the others…</div>}
        <button className="wd-race-quit" onClick={onLeave}>Leave the race</button>
      </>)}
      {done && me && (
        <aside className="wd-panel wd-raceend" aria-label="The result">
          <h2>{me.place === 1 ? "🏆 You won the Kibble Grand Prix!" : me.place <= 3 ? `${me.place === 2 ? "🥈" : "🥉"} ${me.place}${nth(me.place)} place` : `${me.place}${nth(me.place)} of ${v.of}`}</h2>
          {record === "cup" && <p className="wd-race-new">A cup for winning at {LEVELS[setup.level].name} pace{won.every(Boolean) ? ". That's all three paces." : setup.level < 2 && !won[setup.level + 1] ? `. Next: ${LEVELS[setup.level + 1].name}.` : "."}</p>}
          {record === "time" && <p className="wd-race-new">A new best time for you.</p>}
          <ol className="wd-race-table">{v.order.map((r) => (
            <li key={r.id} className={r.you ? "you" : ""}><i>{r.place}</i><span>{kinds[r.id] === "player" && !r.you ? "🎮 " : ""}{r.name}{r.left ? <small> · left the race</small> : kinds[r.id] === "proxy" || (!live && guests.some((g) => g.pet.name === r.name) && !r.you) ? <small> · its owner said yes</small> : null}</span><b>{r.time !== null ? clock(r.time) : "–"}</b><em>{r.time !== null && win?.time != null && r.place > 1 ? `+${(r.time - win.time).toFixed(2)}` : ""}</em></li>
          ))}</ol>
          <p className="wd-race-fine">{v.bestLap !== null ? <>Your best lap: <b>{clock(v.bestLap)}</b> · </> : null}{live ? "Karts marked 🎮 were driven live by their owners, the rest by the computer." : "Every other kart was driven by the computer."}</p>
          {live && !host ? <><p className="wd-race-fine">The player who called the race can call another: you&apos;ll be taken to the grid again if you stay in town.</p><div className="wd-row"><button className="wd-btn" onClick={onLeave}>Back to the paddock</button></div></>
            : <div className="wd-row"><button className="wd-btn" onClick={onAgain}>Race again</button><button className="wd-btn wd-btn--2" onClick={onSetup}>Change the race</button><button className="wd-btn wd-btn--2" onClick={onLeave}>Leave</button></div>}
        </aside>
      )}
    </div>
  );
}
