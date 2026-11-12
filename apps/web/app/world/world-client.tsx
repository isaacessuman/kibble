"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { markSeen } from "../pet/[id]/first-day";
import type { Nft } from "@/lib/visitors";
import type { Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { useWallet } from "@/lib/wallet";
import { lookOf, LOOKS, type LookId } from "@/lib/world/looks";
import { ownModel } from "@/lib/world/models";
import type { Prompt, WorldApi, WorldPet, WorldState, WorldVisitor } from "@/lib/world/engine";
import { rememberSpot, takeSpot } from "@/lib/world/town-return";
import { reactionFor } from "@/lib/town-map";
import { DOORS, ISLANDS, LANDMARKS, WORLD_BOUNDS, placeNear, type WorldPlaceId } from "@/lib/world/layout";
import { PADDOCK } from "@/lib/world/track";
import { DASH, DASH_SECONDS, LAP, LAP_RADIUS, saveBest } from "@/lib/world/arcade";
import { createMusic, type Track } from "@/lib/world/music";
import { accountToken, cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { newClaim } from "@/lib/claim-code";
import { PETS } from "@/lib/guest-sign";
import { nearToYocto } from "@/lib/wallet";
import type { Board } from "../api/town/board/route";
import { FeedCard, FeedPanel, useTownFeed } from "./town-live";
import { ArenaStage } from "./town-arena";
import { RoomStage } from "./town-room";
import { ROOMS, isRoomPlace } from "@/lib/world/rooms";
import { PhotoMode } from "./town-photo";
import { RaceAsk, RaceCard, RaceHud, loadSetup, type Guest, type RaceSetup } from "./town-race";
import { decodeGp, encodeGp, idHash, type Slot } from "@/lib/world/race-net";
import type { RaceEvent } from "@/lib/world/race";
import type { RaceMsg } from "@/lib/world/live";
import { FeedSheet } from "../pet/[id]/feed-sheet";
import { BringNft, Diner, Fountain, NoticeBoard, Postcard, VisitorPanel } from "./town-panels";
import type { LivePlayer, LiveSession } from "@/lib/world/live-client";
import { EMBERS, RIDDLES, chapterOf, clean, current, finished, fire, isLit, speak, type Line, type WorldEvent } from "@/lib/world/campaign";

const HREF: Record<WorldPlaceId, string> = { arena: "/arena", trophy: "/tournament", exchange: "/odds", library: "/guide", townhall: "/leaderboard", shelter: "/shelter", workshop: "/errands", diner: "/town", lawn: "/town", market: "/market", shop: "/shop", nursery: "/breed", predict: "/predict", trade: "/trade", earn: "/earn", lottery: "/odds/lottery", hire: "/hire", stats: "/stats", prove: "/prove", judges: "/judges", my: "/my", adopt: "/adopt" };
const LANDMARK_LINE: Record<string, [string, string]> = {
  lighthouse: ["Its lamp has gone out.", "The long gold beam is sweeping the bay again."],
  stones: ["Seven stones in a ring, each carved with half a riddle.", "The stones are humming, quite pleased with themselves."],
  beacon: ["Cold ash. It burned for as long as anyone here remembers.", "It burns low and steady, warm from here."],
  shrine: ["Put your ear to the shell and it nearly remembers a tune.", "The shell is singing to itself."],
  summit: ["The highest spot in Kibble. On a clear day you can count every island.", "The highest spot in Kibble. On a clear day you can count every island."],
  willow: ["Somebody keeps the lanterns lit in this tree. Nobody admits to it.", "Somebody keeps the lanterns lit in this tree. Nobody admits to it."],
  wreck: ["She ran aground long ago, and the crabs have kept her tidy since.", "She ran aground long ago, and the crabs have kept her tidy since."],
  mill: ["It grinds the grain for the Diner's kibble, or says it does.", "It grinds the grain for the Diner's kibble, or says it does."],
};
type Say = { text: string; title?: string; who?: string; tag?: string };
type Arcade = { kind: "dash"; score: number; left: number } | { kind: "lap"; at: number; time: number };
/** A landmark's name after a verb: "Relight the Old Lighthouse". */
const the = (name: string) => name.replace(/^The /, "the ");
const POSTCARD_AT = new Set(["diner", "arena", "workshop", "market", "shelter", "lawn"]);
const foundKey = (id: string) => `kibble.isles.found.${id}`;
const loadFound = (id: string): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(foundKey(id)) ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
const saveKey = (id: string) => `kibble.isles.v1.${id}`;
const loadDone = (id: string) => { try { return clean(JSON.parse(localStorage.getItem(saveKey(id)) ?? "[]")); } catch { return []; } };
const saveDone = (id: string, d: string[]) => { try { localStorage.setItem(saveKey(id), JSON.stringify(d)); } catch { /* private window: the story just won't be remembered */ } };

/* Small sounds made on the spot: no audio files. Only after a key or tap, as browsers require. */
let audio: AudioContext | null = null;
function tone(freq: number, len = 0.32, type: OscillatorType = "triangle", vol = 0.16) {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
  } catch { /* no sound is fine */ }
}
const NOTES = [392, 494, 587, 740];
const ROUNDS = [3, 4, 5];

function Riddles({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [n, setN] = useState(0), [wrong, setWrong] = useState(false), r = RIDDLES[n];
  return (
    <aside className="wd-panel">
      <h2>The Riddle Stones</h2><p className="wd-fine">Riddle {n + 1} of {RIDDLES.length}</p>
      <p className="wd-say">“{r.q}”</p>
      {wrong && <p className="wd-note">The stones say nothing. Try another.</p>}
      <div className="wd-row">
        {r.options.map((o, i) => <button key={o} className="wd-btn wd-btn--2" onClick={() => {
          if (i !== r.a) { tone(150, 0.3, "sawtooth", 0.08); setWrong(true); return; }
          tone(NOTES[n + 1]); setWrong(false);
          if (n + 1 === RIDDLES.length) onDone(); else setN(n + 1);
        }}>{o}</button>)}
      </div>
      <button className="wd-link" onClick={onClose}>Come back later</button>
    </aside>
  );
}

function Song({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [seq] = useState(() => Array.from({ length: ROUNDS[ROUNDS.length - 1] }, () => Math.floor(Math.random() * 4)));
  const [round, setRound] = useState(0), [at, setAt] = useState(0), [lit, setLit] = useState<number | null>(null), [listening, setListening] = useState(true), [wrong, setWrong] = useState(false), [replay, setReplay] = useState(0);
  const len = ROUNDS[round];
  useEffect(() => {
    let on = true;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      setListening(true); await wait(700);
      for (let i = 0; i < len && on; i++) { setLit(seq[i]); tone(NOTES[seq[i]], 0.42); await wait(430); setLit(null); await wait(130); }
      if (on) { setAt(0); setListening(false); }
    })();
    return () => { on = false; };
  }, [round, replay, len, seq]);
  const press = (i: number) => {
    if (listening) return;
    tone(NOTES[i], 0.3); setLit(i); setTimeout(() => setLit(null), 160);
    if (seq[at] !== i) { tone(150, 0.3, "sawtooth", 0.08); setWrong(true); setReplay((r) => r + 1); return; }
    setWrong(false);
    if (at + 1 < len) { setAt(at + 1); return; }
    if (round + 1 === ROUNDS.length) onDone(); else setRound(round + 1);
  };
  return (
    <aside className="wd-panel">
      <h2>The Moonshell Shrine</h2><p className="wd-fine">Verse {round + 1} of {ROUNDS.length}</p>
      <p>{listening ? "Listen…" : wrong ? "Not quite. Your turn again." : "Your turn. Play it back."}</p>
      <div className="wd-shells">{NOTES.map((_, i) => <button key={i} aria-label={`Shell ${i + 1}`} disabled={listening} className={`wd-shell s${i}${lit === i ? " on" : ""}`} onClick={() => press(i)} />)}</div>
      <button className="wd-link" onClick={onClose}>Come back later</button>
    </aside>
  );
}

function People({ list, reported, onMute, onReport, onLeave, onClose }: { list: LivePlayer[]; reported: string[]; onMute: (id: string, on: boolean) => void; onReport: (id: string) => void; onLeave: () => void; onClose: () => void }) {
  return (
    <aside className="wd-panel">
      <h2>Online now</h2>
      {list.length === 0 ? <p>Nobody else is here yet. Your pet is on the map for anyone who comes along.</p> : (
        <div className="wd-list">{list.map((p) => (
          <div key={p.id} className="wd-person">
            <b>{p.talking && <i className="wd-dot" aria-label="talking" />}{p.name}</b>
            <button className="wd-mini" onClick={() => onMute(p.id, !p.muted)}>{p.muted ? "Unmute" : "Mute"}</button>
            <button className="wd-mini" disabled={reported.includes(p.id)} onClick={() => onReport(p.id)}>{reported.includes(p.id) ? "Reported" : "Report"}</button>
          </div>
        ))}</div>
      )}
      <div className="wd-row"><button className="wd-btn wd-btn--2" onClick={onLeave}>Go offline</button><button className="wd-btn wd-btn--2" onClick={onClose}>Close</button></div>
    </aside>
  );
}

/** The whole map: a place's pin takes you there. */
function WorldMap({ api, onGo, onClose }: { api: WorldApi; onGo: (x: number, z: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), B = WORLD_BOUNDS, W = B.x1 - B.x0, D = B.z1 - B.z0, s = api.stats(), ways = api.travel();
  const at = (x: number, z: number) => ({ left: `${((x - B.x0) / W) * 100}%`, top: `${((z - B.z0) / D) * 100}%` });
  useEffect(() => { const c = ref.current, img = api.mapImage(); if (!c) return; c.width = img.width; c.height = img.height; c.getContext("2d")!.drawImage(img, 0, 0); }, [api]);
  return (
    <div className="wd-bigmap" onClick={onClose}>
      <div className="wd-bigmap__in" style={{ "--ar": W / D } as React.CSSProperties} onClick={(e) => e.stopPropagation()}>
        <canvas ref={ref} aria-hidden />
        <span className="wd-region" style={at(0, -9)}>Kibble Harbour</span>
        {ISLANDS.map((i) => <span key={i.id} className="wd-region" style={at(i.cx, i.cz - i.rz * 0.72)}>{i.name}</span>)}
        {DOORS.map((d) => <button key={d.place.id} className="wd-pin wd-pin--door" title={d.place.name} aria-label={`Go to ${d.place.name}`} style={at(d.x, d.z)} onClick={() => onGo(d.x, d.z)}>{d.place.icon}</button>)}
        {LANDMARKS.map((l) => <button key={l.id} className="wd-pin" title={l.name} aria-label={`Go to ${the(l.name)}`} style={at(l.x, l.z)} onClick={() => onGo(l.x, l.z + l.r + 3)}>⭐</button>)}
        {ways.docks.map((d) => <button key={d.id} className="wd-pin wd-pin--way" title={d.plane ? `Ferry and seaplane, ${d.name}` : `Ferry pier, ${d.name}`} aria-label={`Go to the ${d.plane ? "ferry and seaplane" : "ferry"} pier on ${d.name}`} style={at(d.x, d.z)} onClick={() => onGo(d.x, d.z)}>{d.plane ? "✈️" : "⛵"}</button>)}
        {ways.karts.map((k, i) => <button key={i} className="wd-pin wd-pin--kart" title="Go-kart" aria-label="Go to this go-kart" style={at(k.x, k.z)} onClick={() => onGo(k.sx, k.sz)}>🏎️</button>)}
        <button className="wd-pin wd-pin--race" title="The Kibble Grand Prix: go-kart racing" aria-label="Go to the go-kart race on Kartwheel Cay" style={at(PADDOCK.x, PADDOCK.z)} onClick={() => onGo(PADDOCK.x, PADDOCK.z + 2)}>🏁</button>
        <i className="wd-pin wd-pin--me" style={at(s.x, s.z)} aria-label="You are here" />
      </div>
      <div className="wd-bigmap__foot"><span>⛵ ferry · ✈️ seaplane<i className="wd-legend-kart"> · 🏎️ go-kart</i> · ⭐ landmark · 🏁 Grand Prix. Tap any to go there.</span><button className="wd-chip wd-chip--btn" onClick={onClose}>Close</button></div>
    </div>
  );
}

/* /town?fps: what the town is doing on this device, written on the screen. A phone has no console, and a real phone
   is the one place the town has never been measured; it reads the same on a computer. Read once a second from the
   engine's own counters: the pace now, the worst second and how much of the time was under 50 (the first seconds
   after opening and any time in the background left out), the level and picture size, what is drawn, the graphics
   chip as the browser names it, how long the town took to open, how many times this tab has loaded the page (a
   phone short of memory reloads it without a word) and how many times the graphics were taken away. */
let loadCounted = false;
function Readout({ api, canvas, lost }: { api: RefObject<WorldApi | null>; canvas: RefObject<HTMLCanvasElement | null>; lost: RefObject<number> }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const t0 = performance.now();
    let low = Infinity, under = 0, n = 0, chip = "", loads = 1;
    try { loads = Number(sessionStorage.getItem("kibble.town.loads") ?? 0) + (loadCounted ? 0 : 1); sessionStorage.setItem("kibble.town.loads", String(loads)); } catch { /* a private window: counted as one */ }
    loadCounted = true;
    const read = () => {
      const a = api.current, c = canvas.current; if (!a || !c) return;
      const s = a.stats(), secs = (performance.now() - t0) / 1000;
      if (!chip) try { const gl = c.getContext("webgl2"), x = gl?.getExtension("WEBGL_debug_renderer_info"); chip = String((gl && (x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))) || "unnamed").replace(/^ANGLE \((?:[^,]+, )?(?:ANGLE Metal Renderer: )?([^,)]+).*$/, "$1").slice(0, 34); } catch { chip = "unnamed"; }
      if (secs > 6 && !document.hidden) { n++; low = Math.min(low, s.fps); if (s.fps < 50) under++; }
      const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
      setText([
        `${Math.round(s.fps)} a second · worst ${n ? Math.round(low) : "-"} · under 50 for ${n ? Math.round((under / n) * 100) : 0}%`,
        `${s.phone ? "phone" : `level ${s.rung}`} ×${s.ratio} · ${c.width}×${c.height} px`,
        `${s.calls} draws · ${(s.tris / 1e6).toFixed(2)}M triangles`,
        chip,
        `opened at ${(t0 / 1000).toFixed(1)} s · ${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")} in · loads ${loads} · lost ${lost.current}${heap ? ` · ${Math.round(heap / 1048576)} MB` : ""}`,
      ].join("\n"));
    };
    read(); const t = setInterval(read, 1000);
    return () => clearInterval(t);
  }, [api, canvas, lost]);
  return <pre className="wd-readout" aria-hidden>{text}</pre>;
}

/* The way to the next thing: an arrow that turns to point along the paths from where the camera is looking, and how
   far it is by road. The engine works the route out and lays the same route on the ground as a line of arrows; this
   reads it nine times a second and writes straight to the page, so nothing else is drawn again. */
function Wayfinder({ api }: { api: RefObject<WorldApi | null> }) {
  const box = useRef<HTMLDivElement>(null), arrow = useRef<HTMLSpanElement>(null), far = useRef<HTMLElement>(null), to = useRef<HTMLElement>(null);
  useEffect(() => {
    const read = () => {
      const g = api.current?.guide() ?? null, el = box.current; if (!el) return;
      el.hidden = !g || g.dist < 10; if (!g) return;
      if (arrow.current) arrow.current.style.transform = `rotate(${(-g.turn).toFixed(2)}rad)`;
      if (far.current) far.current.textContent = g.dist >= 995 ? `${(g.dist / 1000).toFixed(1)} km` : `${Math.max(5, Math.round(g.dist / 5) * 5)} m`;
      if (to.current) to.current.textContent = !g.joined ? "over the water: take a ferry or the seaplane" : g.name ? `to ${g.name}` : "follow the arrows";
    };
    read(); const t = setInterval(read, 110);
    return () => clearInterval(t);
  }, [api]);
  return <div ref={box} className="wd-way" hidden aria-hidden><span ref={arrow} className="wd-way-arrow"><svg viewBox="0 0 24 24"><path d="M12 2 20 21 12 16 4 21Z" /></svg></span><b ref={far} /><small ref={to} /></div>;
}

/* The quick ways round the islands, in one place, each with a button that points the way to the nearest. */
function Travel({ phone, guiding, onShow, onStop, onMap, onRace, onClose }: { phone: boolean; guiding: boolean; onShow: (what: "kart" | "ferry" | "plane") => void; onStop: () => void; onMap: () => void; onRace: () => void; onClose: () => void }) {
  return (
    <aside className="wd-panel wd-travel">
      <h2>🧭 Getting around</h2>
      <ul className="wd-ways">
        <li><b>🐾 On foot</b><span>{phone ? "Push the stick right out to run. ⤒ jumps. Drag the picture to look round." : "Hold Shift to run. Space jumps. Drag to look round, scroll to zoom."}</span></li>
        <li><b>🏎️ Go-karts</b><span>Parked beside the paths, under an orange sign. {phone ? "Tap the button" : "Press E"} beside one to hop in, then drive it the way you walk. Faster than running on a road, about the same off it.</span><button className="wd-btn wd-btn--2" onClick={() => onShow("kart")}>Show me the nearest</button></li>
        <li><b>⛵ Ferries</b><span>At every pier with a blue sign. Choose an island and the boat takes you there.</span><button className="wd-btn wd-btn--2" onClick={() => onShow("ferry")}>Show me the nearest pier</button></li>
        <li><b>✈️ Seaplanes</b><span>At the piers signed Seaplane. Fly one yourself, or let it take you to another pier.</span><button className="wd-btn wd-btn--2" onClick={() => onShow("plane")}>Show me the nearest</button></li>
        <li><b>🏁 The Kibble Grand Prix</b><span>Go-kart racing on Kartwheel Cay: against the house pets, or another player&apos;s pet if they say yes. Free, just for fun.</span><button className="wd-btn wd-btn--2" onClick={onRace}>Take me to the track</button></li>
        <li><b>🗺️ The map</b><span>{phone ? "Tap" : "Click"} the round map, then any place on it, to go straight there.</span><button className="wd-btn wd-btn--2" onClick={onMap}>Open the map</button></li>
      </ul>
      {guiding && <button className="wd-link" onClick={onStop}>Stop showing the way</button>}
      <button className="wd-link" onClick={onClose}>Close</button>
    </aside>
  );
}

function Consent({ busy, onYes, onNo }: { busy: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <aside className="wd-panel">
      <h2>Go online?</h2>
      <p>Other players online will see your pet&apos;s name, where it is, and your NEAR account name. Hold Talk and players near your pet hear you. Your microphone is only on while you hold it.</p>
      <p className="wd-small">Your voice travels through LiveKit, our voice provider, and isn&apos;t recorded. Be kind, and keep personal details to yourself. You can mute or report anyone: three reports in a day keep a player offline for a day. Stand still for 15 minutes and you go offline.</p>
      <div className="wd-row" style={{ marginTop: 12 }}><button className="wd-btn" disabled={busy} onClick={onYes}>{busy ? "Joining…" : "Go online"}</button><button className="wd-btn wd-btn--2" onClick={onNo}>Not now</button></div>
    </aside>
  );
}

/** Which thing a prompt is about, so a panel can tell it still belongs to the prompt on screen. */
const keyOf = (p: Prompt) => p.kind === "dock" ? `dock:${p.dock.id}` : p.kind === "door" ? `door:${p.door.place.id}` : p.kind === "pet" ? `pet:${p.pet.id}` : p.kind === "player" ? `player:${p.player.id}` : p.kind === "visitor" ? `visitor:${p.visitor.account}` : p.kind === "landmark" ? `landmark:${p.landmark.id}` : p.kind;

export function WorldClient({ pets, liveVoice }: { pets: Pet[]; liveVoice: boolean }) {
  const router = useRouter();
  const q = useSearchParams(), look = lookOf(q.get("look")), debug = q.get("debug") === "1", showFps = q.has("fps");
  // for testing only: two tabs of one browser standing in for two players, with no sign-in and no voice server (lib/world/live-fake.ts)
  const fake = q.has("debug") && q.has("fakelive");
  const canvas = useRef<HTMLCanvasElement>(null), map = useRef<HTMLCanvasElement>(null), api = useRef<WorldApi | null>(null), lostTotal = useRef(0);
  const wallet = useWallet();
  const [progress, setProgress] = useState(0), [failed, setFailed] = useState(false), [ready, setReady] = useState(false), [state, setState] = useState<WorldState>({ area: "Kibble Harbour", prompt: null });
  const [panel, setPanel] = useState<Prompt | null>(null), [hello, setHello] = useState(""), [mine, setMine] = useState<Pet | null | undefined>(undefined), [phone, setPhone] = useState(false);
  const [done, setDone] = useState<string[]>([]), [say, setSay] = useState<Say[]>([]), [game, setGame] = useState<"riddles" | "song" | null>(null), [embers, setEmbers] = useState(0);
  const [feeding, setFeeding] = useState<Pet | null>(null), [board, setBoard] = useState<Board | null>(null), [wishing, setWishing] = useState<string | null>(null), [wishErr, setWishErr] = useState<string | null>(null), [chat, setChat] = useState<string | null>(null), [arcade, setArcade] = useState<Arcade | null>(null), [musicOn, setMusicOn] = useState(true), [reward, setReward] = useState<{ state: "idle" | "busy" | "done"; note?: string }>({ state: "idle" }), [askMemory, setAskMemory] = useState(false);
  const [live, setLive] = useState<"off" | "asking" | "joining" | "on">("off"), [livePlayers, setLivePlayers] = useState<LivePlayer[]>([]), [liveNote, setLiveNote] = useState<string | null>(null), [micOn, setMicOn] = useState(false), [people, setPeople] = useState(false), [reported, setReported] = useState<string[]>([]);
  const session = useRef<LiveSession | null>(null), joinNo = useRef(0);
  // the go-kart race on Kartwheel Cay: who is in the one being run, and where the engine's news of it is sent
  const [race, setRace] = useState<{ setup: RaceSetup; rivals: WorldPet[]; guests: Guest[]; no: number; /** something to tell the player as it starts (who couldn't come) */ note?: string | null; /** other players are driving in it, and whether this player called it */ live: boolean; host: boolean; /** each pet's kart in the race, and who drives each kart */ ids: Record<string, string>; kinds: Record<string, "house" | "player" | "proxy"> } | null>(null), raceSink = useRef<((e: RaceEvent) => void) | null>(null), [asks, setAsks] = useState<Record<string, "asking" | "yes" | "live" | "no" | "quiet">>({});
  // a live race: its number, who called it, who drives each grid slot (null: the computer, on the host's machine) and the other players in it
  const liveRace = useRef<{ nonce: number; host: boolean; hostId: string; ids: Array<string | null>; others: string[] } | null>(null), calling = useRef<{ waiting: Set<string>; ready: Set<string>; go: () => void } | null>(null), called = useRef<{ from: string; at: number } | null>(null), [gathering, setGathering] = useState(false);
  const raceData = useRef<(topic: "kart" | "gp", from: string, data: Uint8Array) => void>(() => undefined), raceTell = useRef<(e: RaceEvent) => void>(() => undefined), raceNo = useRef(0), sentAsk = useRef(new Map<string, number>());
  // asking another player to race their pet: what I've asked (by player), who has asked me, and whom I've said yes to
  const asked = useRef(new Map<string, { nonce: number; pet: string }>()), [invite, setInvite] = useState<{ from: string; name: string; nonce: number; until: number } | null>(null), inviteRef = useRef(invite), lastAsk = useRef(new Map<string, number>()), granted = useRef(new Map<string, { nonce: number; drive: boolean }>()), raceMsg = useRef<(from: string, m: RaceMsg) => void>(() => undefined);
  inviteRef.current = invite;
  const [myPets, setMyPets] = useState<Pet[]>([]), [bring, setBring] = useState<null | { nfts: Nft[] | null; busy: string | null; err: string | null }>(null), [vnote, setVnote] = useState<string | null>(null), [showMap, setShowMap] = useState(false), [found, setFound] = useState<string[]>([]);
  const readVisitors = useRef<() => void>(() => undefined);
  const doneRef = useRef(done), sayRef = useRef(say), gameRef = useRef(game), embersRef = useRef(0), feedingRef = useRef(feeding), arcadeRef = useRef(arcade), walletRef = useRef(wallet), beats = useRef(new Map<number, string>()), beatsLoading = useRef(new Set<number>()); doneRef.current = done; sayRef.current = say; gameRef.current = game; feedingRef.current = feeding; arcadeRef.current = arcade; walletRef.current = wallet;

  useEffect(() => {
    setPhone(window.matchMedia("(pointer: coarse)").matches);
    const accounts = [wallet.account, loadSession()?.accountId].filter(Boolean) as string[];
    // no account yet: only "you have no pet" once the wallet has said who you are (it restores a moment after the page
    // loads, and an owner was being handed a neighbour's pet for the whole visit); it gets 2.5 s to say
    if (fake) { setMine((c) => c ?? pets[Number(q.get("fakelive")) % Math.max(1, pets.length)] ?? null); return; } // (testing: a pet to stand in as this tab's own)
    if (!accounts.length) { if (wallet.ready) { setMine(null); return; } const t = window.setTimeout(() => setMine((c) => (c === undefined ? null : c)), 2500); return () => window.clearTimeout(t); }
    let on = true, late = 0;
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])))
      .then((l) => {
        if (!on) return; const all = l.flat(), want = q.get("as"); setMyPets(all); const pick = all.find((p) => p.id === want) ?? all[0] ?? null;
        // no pet found, and the wallet still restoring: it may name the account that has one, so it gets its 2.5 s too
        if (!pick && !wallet.ready) { late = window.setTimeout(() => setMine((c) => (c === undefined ? null : c)), 2500); return; }
        setMine((c) => (c === undefined ? pick : c));
      });
    return () => { on = false; window.clearTimeout(late); };
  }, [wallet.account, wallet.ready, q]);
  const me = useMemo(() => (mine === undefined ? null : mine ?? pets[0] ?? null), [mine, pets]);
  const borrowed = mine === null;
  // nobody to walk as (no pet of your own, and the town's own pets couldn't be read): the painted town, not a loader that never ends
  useEffect(() => { if (mine === null && !pets.length) setFailed(true); }, [mine, pets]);
  const voice = useCallback((l: Line) => speak(l, me?.personality), [me?.personality]);
  const names = useMemo(() => new Map(pets.map((p) => [p.id, p.name])), [pets]);

  /** The pet's owner token, without a wallet prompt unless the player has just asked for something that needs one. */
  const tokenFor = useCallback(async (petId: string, ask: boolean): Promise<string | null> => {
    const c = cachedToken(petId); if (c?.kind === "owner") return c.token;
    const g = await guestOwnerToken(petId).catch(() => null); if (g) return g;
    const w = walletRef.current; if (!w.account) return null;
    return accountToken(w.account) ?? (ask ? walletOwnerToken(w.account, w.signMessage) : null);
  }, []);
  /** Fetched while a chapter plays, so its end never waits on the model; if it isn't ready the story just goes on. */
  const loadBeat = useCallback(async (chapter: number, ask = false) => {
    if (!mine || beats.current.has(chapter) || beatsLoading.current.has(chapter)) return;
    beatsLoading.current.add(chapter);
    try {
    const token = await tokenFor(mine.id, ask).catch(() => null);
    if (!token) { if (walletRef.current.account) setAskMemory(true); return; }
    setAskMemory(false);
    const d = await fetch("/api/world/story", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "beat", token, petId: mine.id, chapter }) }).then((r) => r.json() as Promise<{ text?: string | null }>).catch(() => null);
    if (d?.text) beats.current.set(chapter, d.text);
    } finally { beatsLoading.current.delete(chapter); }
  }, [mine, tokenFor]);

  // what the story has changed in the world, worked out afresh from the finished steps
  const applyStory = useCallback((d: string[], instant: boolean) => {
    const a = api.current; if (!a) return;
    const step = current(d);
    a.setLit(isLit(d)); a.setObjective(step?.at ?? null);
    const over = finished(d); a.setLamps(over); a.setEvening(over, instant);
    if (step?.trigger.kind === "embers") { if (embersRef.current === 0) a.setPickups(EMBERS); } else a.setPickups([]);
  }, []);

  const emit = useCallback((e: WorldEvent) => {
    if (!me || arcadeRef.current) return false;
    const r = fire(doneRef.current, e);
    if (!r.finished) return false;
    if (mine && !doneRef.current.length) void fetch("/api/world/story", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "begin", petId: mine.id }) }).catch(() => undefined);
    doneRef.current = r.done; setDone(r.done); saveDone(me.id, r.done);
    const lines: Say[] = r.finished.say.map((l) => ({ text: voice(l) }));
    const ends = r.opens !== null || finished(r.done), own = ends ? beats.current.get(r.finished.chapter) : undefined;
    if (own && mine) lines.push({ text: own, tag: `In ${mine.name}'s own words, from its private memory` });
    if (r.opens) { r.opens.intro.forEach((l, i) => lines.push({ text: voice(l), title: i === 0 ? `Chapter ${r.opens!.n} · ${r.opens!.title}` : undefined })); void loadBeat(r.opens.n); }
    NOTES.forEach((f, i) => setTimeout(() => tone(f, 0.5), i * 110));
    setSay(lines); applyStory(r.done, false);
    return true;
  }, [me, mine, voice, applyStory, loadBeat]);

  const onAct = useCallback((p: Prompt) => {
    if (sayRef.current.length || gameRef.current || feedingRef.current) return;
    if (p.kind === "landmark") {
      const t = current(doneRef.current)?.trigger;
      if (t && (t.kind === "relight" || t.kind === "riddles" || t.kind === "song") && t.landmark === p.landmark.id) {
        if (t.kind === "relight") emit({ kind: "relight", landmark: t.landmark }); else setGame(t.kind);
        return;
      }
    }
    if (p.kind === "pet") { if (emit({ kind: "talk" })) return; setHello(reactionFor(p.pet, me?.name ?? "friend")); }
    setPanel((c) => (c ? null : p));
  }, [emit, me?.name]);
  const actRef = useRef(onAct); actRef.current = onAct;

  // your own pet's model is the big one (1.5 to 2 MB): asked for the moment we know who you are, not once the town is built
  useEffect(() => { if (!me) return; const l = document.createElement("link"); l.rel = "preload"; l.as = "fetch"; l.crossOrigin = "anonymous"; l.href = ownModel(me.species); document.head.appendChild(l); return () => l.remove(); }, [me?.species]); // eslint-disable-line react-hooks/exhaustive-deps -- the species is all it needs
  // a fresh canvas and world each time the browser takes the old one's graphics away (see onLost)
  const [gen, setGen] = useState(0), lostAt = useRef<ReturnType<WorldApi["view"]> | null>(null), losses = useRef<number[]>([]);
  useEffect(() => {
    if (!me || !canvas.current) return;
    let on = true, w: WorldApi | null = null;
    import("@/lib/world/engine").then(({ createWorld }) => createWorld(canvas.current!, {
      look, cast: pets, me, phone: window.matchMedia("(pointer: coarse)").matches, onProgress: (n) => on && setProgress(n),
      onState: (s) => on && setState(s), onAct: (p) => on && actRef.current(p), onRace: (e) => { if (on) { raceTell.current(e); raceSink.current?.(e); } },
      onPickup: (left) => { if (!on) return;
        const ar = arcadeRef.current;
        if (ar?.kind === "dash") { tone(660 + (DASH.length - left) * 14, 0.14); setArcade({ ...ar, score: DASH.length - left }); return; }
        tone(740 - left * 60, 0.25); embersRef.current = EMBERS.length - left; setEmbers(embersRef.current); if (left === 0) emit({ kind: "embers", got: EMBERS.length }); },
      onLost: () => {
        if (!on) return;
        // three times in a minute and this device can't keep a 3D picture: the painted town, not a loop of rebuilding
        const t = Date.now(); losses.current = [...losses.current.filter((x) => t - x < 60_000), t]; lostTotal.current++;
        if (losses.current.length >= 3) { setFailed(true); return; }
        lostAt.current = api.current?.view() ?? null;
        if (session.current) setLiveNote("The town had to redraw itself, so you're offline. Go online again to rejoin.");
        joinNo.current++; // a join still on its way is for a town that is gone
        if (arcadeRef.current) { arcadeRef.current = null; setArcade(null); } // a race can't be picked up half-way in a rebuilt town
        { const lr = liveRace.current, sn = session.current; if (lr && sn) sn.send("gp", lr.others, encodeGp({ k: "left", nonce: lr.nonce, slot: lr.ids.indexOf(sn.id) })); liveRace.current = null; }
        setRace(null);
        setReady(false); setProgress(0); setLive("off"); setPeople(false); setPhoto(false); setShowFeed(false); setShowTravel(false); setGuiding(false); setGen((g) => g + 1);
      },
    })).then((x) => {
      if (!on) { x.dispose(); return; }
      w = x; api.current = x; setReady(true);
      // a handle for checking the world from the browser console: /town?debug only
      if (new URLSearchParams(window.location.search).has("debug")) { (window as unknown as { kibbleWorld?: WorldApi }).kibbleWorld = x; void import("@/lib/world/track").then((t) => { (window as unknown as { kibbleTrack?: unknown }).kibbleTrack = t; }); void import("@/lib/world/layout").then((l) => { (window as unknown as { kibbleLayout?: unknown }).kibbleLayout = l; }); } // (the track's shape and the town's plan too, so a test can drive a lap or stand in front of every door)
      const back = takeSpot() ?? lostAt.current; lostAt.current = null; if (back) x.resume(back);
      const d = loadDone(me.id); doneRef.current = d; setDone(d); applyStory(d, true);
      const ch = current(d)?.chapter; if (ch) void loadBeat(ch);
      try { if (localStorage.getItem(`kibble.isles.reward.${me.id}`)) setReward({ state: "done" }); if (localStorage.getItem("kibble.isles.music") === "off") setMusicOn(false); } catch { /* no saved settings */ }
      // the opening lines once a visit: a reload in the same tab goes straight to the town (12 Nov), the goal card still says what to do
      let heard = false; try { heard = sessionStorage.getItem(`kibble.isles.intro.${me.id}`) === "1"; sessionStorage.setItem(`kibble.isles.intro.${me.id}`, "1"); } catch { /* private mode: play it */ }
      if (!d.length && !back && !heard) setSay(chapterOf(1).intro.map((l, i) => ({ text: voice(l), title: i === 0 ? "Chapter 1 · The Lamps Go Out" : undefined })));
      if (debug) (window as unknown as { __world: WorldApi }).__world = x;
    }).catch((e) => { console.error(e); if (on) setFailed(true); });
    return () => { on = false; joinNo.current++; session.current?.leave(); session.current = null; w?.dispose(); api.current = null; };
    // one world per load: changing look or pet reloads the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, look.id, gen]);

  useEffect(() => { markSeen("town"); }, []);
  useEffect(() => { if (failed) router.replace(`/town/painted${window.location.search}`); }, [failed, router]);
  // a link to a place (the guide's map pins and others) starts you at its door
  const startedAt = useRef(false);
  useEffect(() => {
    if (!ready || startedAt.current) return;
    startedAt.current = true;
    const d = DOORS.find((x) => x.place.id === q.get("place")), a = api.current;
    if (d && a) { a.teleport(d.x, d.z); setPanel({ kind: "door", door: d }); }
  }, [ready, q]);
  // places found, kept in this browser
  useEffect(() => { if (me) setFound(loadFound(me.id)); }, [me]);
  const nearLandmark = state.prompt?.kind === "landmark" ? state.prompt.landmark : null;
  useEffect(() => {
    if (!nearLandmark || !me) return;
    setFound((f) => {
      if (f.includes(nearLandmark.id)) return f;
      const next = [...f, nearLandmark.id];
      try { localStorage.setItem(foundKey(me.id), JSON.stringify(next)); } catch { /* just for this visit */ }
      setLiveNote(`Found ${the(nearLandmark.name)} (${next.length} of ${LANDMARKS.length})`); tone(880, 0.35);
      return next;
    });
  }, [nearLandmark, me]);
  useEffect(() => {
    if (!ready) return;
    let n = 0;
    const t = setInterval(() => {
      const c = map.current, a = api.current; if (!a) return;
      if (c) a.drawMap(c.getContext("2d")!, c.width, c.height);
      if (++n % 2 === 0 && !sayRef.current.length) { const s = a.stats(); if (!s.flying && !s.sailing && !s.racing) emit({ kind: "pos", x: s.x, z: s.z }); }
    }, 90);
    return () => clearInterval(t);
  }, [ready, emit]);
  useEffect(() => {
    const p = state.prompt; if (!panel) return;
    if (!p || keyOf(p) !== keyOf(panel)) setPanel(null);
    else if (p.kind === "dock" && panel.kind === "dock" && (p.ready !== panel.ready || p.plane !== panel.plane)) setPanel(p); // the boat or the plane came home while the card was open
  }, [state.prompt, panel]);
  // Escape closes whatever is open
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key !== "Escape") return; setPanel(null); setShowMap(false); setPeople(false); setBring(null); setShowTravel(false); setShowFeed(false); setGame(null); }; // (the Riddle Stones and the shrine's song too: a game is always there to come back to)
    window.addEventListener("keydown", esc); return () => window.removeEventListener("keydown", esc);
  }, []);

  // the pet talking: everything stops, a key or tap moves it on
  // (a story line that arrives during a race waits until the race is over: nothing stops a kart mid-lap)
  const narrating = say.length > 0 && !state.racing;
  useEffect(() => { api.current?.freeze(narrating || !!game || !!feeding); }, [narrating, game, feeding, ready]);
  const next = useCallback(() => { tone(620, 0.1, "sine", 0.05); setSay((s) => s.slice(1)); }, []);
  useEffect(() => {
    if (!narrating) return;
    const k = (e: KeyboardEvent) => { if (e.code === "Space" || e.code === "Enter" || e.code === "KeyE") { e.preventDefault(); next(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [narrating, next]);

  // the board, the fountain and today's visitors, read when someone is standing there
  useEffect(() => {
    if (!ready) return;
    let on = true;
    const read = () => fetch("/api/town/board", { cache: "no-store" }).then((r) => r.json() as Promise<Board>).then((b) => {
      if (!on) return;
      setBoard(b);
    }).catch(() => undefined);
    void read();
    const t = setInterval(read, 30_000);
    return () => { on = false; clearInterval(t); };
  }, [ready, names]);
  useEffect(() => {
    if (!ready) return;
    let seen = "";
    const read = () => fetch("/api/town/visitors", { cache: "no-store" }).then((r) => r.json() as Promise<{ visitors?: WorldVisitor[] }>).then((d) => { const k = (d.visitors ?? []).map((v) => v.account).join(); if (d.visitors && k !== seen) { seen = k; api.current?.setVisitors(d.visitors); } }).catch(() => undefined);
    readVisitors.current = () => { seen = "\0"; void read(); };
    void read();
    const t = setInterval(read, 60_000);
    return () => clearInterval(t);
  }, [ready]);

  // NFTs from other collections, brought in by their owners (lib/visitors.ts)
  const openBring = async () => {
    setPanel(null);
    if (!walletRef.current.account) { try { await walletRef.current.connect(); } catch { return; } }
    setBring({ nfts: null, busy: null, err: null });
    const account = walletRef.current.account; if (!account) { setBring(null); setLiveNote("Connect a wallet to bring an NFT."); return; }
    try { const d = (await fetch(`/api/town/visitors?nfts=${encodeURIComponent(account)}`, { cache: "no-store" }).then((r) => r.json())) as { nfts?: Nft[]; error?: string }; setBring({ nfts: d.nfts ?? [], busy: null, err: d.error ?? null }); }
    catch { setBring({ nfts: [], busy: null, err: "Could not read your NFTs" }); }
  };
  const visitorPost = async (body: Record<string, string>) => {
    const w = walletRef.current, token = await walletOwnerToken(w.account, w.signMessage);
    const r = await fetch("/api/town/visitors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) });
    const d = (await r.json()) as { error?: string };
    if (!r.ok) throw new Error(d.error ?? "Could not do that");
  };
  const bringIn = async (n: Nft) => {
    setBring((b) => b && { ...b, busy: `${n.contract}:${n.tokenId}`, err: null });
    try { await visitorPost({ action: "arrive", contract: n.contract, tokenId: n.tokenId }); readVisitors.current(); setBring(null); setLiveNote("It's on the lawn now, for a day."); }
    catch (e) { setBring((b) => b && { ...b, busy: null, err: e instanceof Error ? e.message : "Could not bring it" }); }
  };
  const visitorAct = async (body: Record<string, string>) => { setVnote(null); try { await visitorPost(body); setPanel(null); readVisitors.current(); } catch (e) { setVnote(e instanceof Error ? e.message : "Could not do that"); } };
  const callPet = (p: Pet) => { const a = api.current, s = a?.stats(); if (!a || !s || p.id === me?.id) return; a.callPet(p, s.x, s.z); };
  const hrefOf = (id: WorldPlaceId) => {
    if (id === "arena" && mine) { const opp = pets.find((x) => x.owner === "players.kibble.near" && x.mood !== "asleep"); return `/arena?mine=${mine.id}${opp ? `&opponent=${opp.id}` : ""}`; }
    if (id === "workshop" && mine) return `/pet/${mine.id}/errands`;
    return HREF[id];
  };
  const postcardFor = (id: string) => (me && POSTCARD_AT.has(id) ? `/api/postcard/${me.id}?at=${id}` : undefined);

  const sayHi = async (other: { id: string; name: string }) => {
    if (!mine || chat) return;
    setChat("They're talking…"); setHello("");
    try {
      const token = await tokenFor(mine.id, true);
      if (!token) throw new Error("Connect the wallet that owns this pet to let it talk");
      const s = api.current?.stats();
      const r = await fetch("/api/meet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petA: mine.id, petB: other.id, where: s ? placeNear(s.x, s.z) : "the path" }) });
      const d = (await r.json()) as { lines?: Array<{ pet: string; name: string; text: string }>; error?: string; repeat?: boolean };
      if (!r.ok || !d.lines) throw new Error(d.error ?? "They did not get a word out");
      setPanel(null);
      setSay(d.lines.map((l, i) => ({ text: l.text, who: l.name, tag: d.repeat && i === 0 ? "They met within the hour. This is what they said." : "Thought in the enclave, and kept in both pets' diaries" })));
    } catch (e) { setHello(e instanceof Error ? e.message : "They nodded and moved on."); }
    setChat(null);
  };

  const dropCoin = async () => {
    const target = board?.fountain, w = walletRef.current;
    if (!target || !mine) return;
    setWishErr(null); setWishing("Paying the coin…");
    try {
      if (!w.account) throw new Error("Connect a wallet to pay the coin: guest keys can't carry NEAR.");
      const claim = await newClaim();
      const out = (await w.call(PETS, "feed", { pet_id: target.id, claim: claim.code }, nearToYocto(0.01), "30000000000000")) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
      const txHash = out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
      if (!txHash) throw new Error("The coin went in but its transaction hash didn't come back; check the diary");
      setWishing("Making a wish in the enclave…");
      const token = await tokenFor(mine.id, true);
      const r = await fetch("/api/town/wish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petId: mine.id, txHash, claimSecret: claim.secret }) });
      const d = (await r.json()) as { text?: string; error?: string };
      if (!r.ok) throw new Error(d.error ?? "No wish came out");
      setPanel(null); setSay([{ text: d.text ?? "", title: "A wish", tag: `${target.name} got the coin` }]);
    } catch (e) { setWishErr(e instanceof Error ? e.message : "The coin missed the water."); }
    setWishing(null);
  };

  const claimReward = async () => {
    if (!mine || reward.state === "busy") return;
    setReward({ state: "busy" });
    try {
      const token = await tokenFor(mine.id, true);
      if (!token) throw new Error("Connect the wallet that owns this pet first");
      let d = await fetch("/api/world/story", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "claim", token, petId: mine.id }) }).then((r) => r.json() as Promise<{ granted?: boolean; error?: string }>);
      if (d.error && /hasn.t started/.test(d.error)) {
        await fetch("/api/world/story", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "begin", petId: mine.id }) });
        d = { error: "Your start is recorded now. Claim the frame in 3 minutes." };
      }
      if (!d.granted) throw new Error(d.error ?? "It didn't take. Try again in a moment.");
      try { localStorage.setItem(`kibble.isles.reward.${mine.id}`, "1"); } catch { /* it's on the NFT either way */ }
      setReward({ state: "done" }); NOTES.forEach((f, i) => setTimeout(() => tone(f * 2, 0.4), i * 90));
    } catch (e) { setReward({ state: "idle", note: e instanceof Error ? e.message : "It didn't take." }); }
  };

  // other people online, and their voices
  const joinLive = async () => {
    if (!mine) return;
    const my = ++joinNo.current, off = () => joinNo.current !== my; // "Not now", or leaving the page, calls a join off wherever it has got to
    setLive("joining"); setLiveNote(null);
    try {
      const token = await tokenFor(mine.id, true);
      if (off()) return;
      if (!token) throw new Error("Connect the wallet that owns this pet first");
      const r = await fetch("/api/world/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "join", token, petId: mine.id }) });
      const d = (await r.json()) as { url?: string; token?: string; error?: string };
      if (off()) return;
      if (!r.ok || !d.url || !d.token) throw new Error(d.error ?? "Couldn't go online. Try again in a moment.");
      const a = api.current; if (!a) { setLive("off"); return; }
      const { goLive } = await import("@/lib/world/live-client");
      const joined = await goLive(d.url, d.token, a, {
        onPlayers: setLivePlayers, onMic: setMicOn, onNote: setLiveNote, onRace: (from, m) => raceMsg.current(from, m), onData: (topic, from, data) => raceData.current(topic, from, data),
        onEnded: (why) => { if (off()) return; session.current = null; setLive("off"); setPeople(false); setLiveNote(why); liveGone(); },
      });
      if (off()) { joined.leave(); return; }
      session.current = joined; setLive("on");
      try { localStorage.setItem("kibble.isles.live-ok", "1"); } catch { /* it asks again next visit */ }
    } catch (e) { if (off()) return; setLive("off"); setLiveNote(e instanceof Error && !/^(could not|failed|websocket)/i.test(e.message) ? e.message : "Couldn't go online. Try again in a moment."); }
  };
  const openLive = () => {
    if (live === "on") { setPanel(null); setShowTravel(false); setShowFeed(false); setPeople((v) => !v); return; }
    if (live !== "off") return;
    setPanel(null); setShowTravel(false); setShowFeed(false);
    if (!mine) { setLiveNote("Only pet owners can go online. Adopt a pet to join in."); return; }
    let ok = false; try { ok = !!localStorage.getItem("kibble.isles.live-ok"); } catch { /* asks */ }
    if (ok) void joinLive(); else setLive("asking");
  };
  /** Offline (by choice or not): every question asked or answered, and any call to a grid, is put away with it. */
  const liveGone = () => { setInvite(null); calling.current = null; called.current = null; setGathering(false); asked.current.clear(); granted.current.clear(); sentAsk.current.clear(); setAsks({}); };
  const leaveLive = () => { session.current?.leave(); session.current = null; setLive("off"); setPeople(false); liveGone(); };
  // testing only: this tab goes "online" to the other tabs of this browser as soon as the town is up
  useEffect(() => {
    if (!fake || !ready || !mine || session.current) return; let on = true;
    void import("@/lib/world/live-fake").then(({ goFake }) => {
      const a = api.current; if (!on || !a || session.current) return;
      session.current = goFake(a, { onPlayers: setLivePlayers, onMic: setMicOn, onNote: setLiveNote, onEnded: () => undefined, onRace: (from, m) => raceMsg.current(from, m), onData: (topic, from, data) => raceData.current(topic, from, data) }, mine);
      setLive("on");
    });
    return () => { on = false; };
  }, [fake, ready, mine]);
  const talk = useCallback((on: boolean) => session.current?.talk(on), []);
  const muteLive = (id: string, on: boolean) => session.current?.setMuted(id, on);
  const reportLive = async (id: string) => {
    if (!mine) return;
    muteLive(id, true); setReported((r) => [...r, id]);
    try {
      const token = await tokenFor(mine.id, true);
      if (!token) throw new Error();
      const r = await fetch("/api/world/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "report", token, petId: mine.id, target: id }) });
      if (!r.ok) throw new Error();
      setLiveNote("Reported, and muted for you.");
    } catch { setReported((r) => r.filter((x) => x !== id)); setLiveNote("Muted for you, but the report didn't go through. Try again."); }
  };
  useEffect(() => {
    if (live !== "on") return;
    const inField = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? "");
    const down = (e: KeyboardEvent) => { if (e.code === "KeyT" && !e.repeat && !inField(e) && !sayRef.current.length && !gameRef.current && !feedingRef.current && !api.current?.race.view()) talk(true); }; // (not in a race: the sign that the microphone is open isn't on screen there)
    const up = (e: KeyboardEvent) => { if (e.code === "KeyT") talk(false); };
    const blur = () => talk(false), hidden = () => { if (document.hidden) talk(false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", blur); document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); document.removeEventListener("visibilitychange", hidden); talk(false); };
  }, [live, talk]);
  useEffect(() => { if (!liveNote) return; const t = setTimeout(() => setLiveNote(null), 7000); return () => clearTimeout(t); }, [liveNote]);

  // the free games on the notice board
  const startGame = (kind: "dash" | "lap") => {
    const a = api.current; if (!a) return;
    setPanel(null); embersRef.current = 0; setEmbers(0);
    a.setKarts(false); a.guideTo(null); setGuiding(false); // the races are run on foot
    a.setObjective(null); a.setPickups([]);
    setRound((r) => r + 1); // a fresh clock, also when the same game is started again half-way through
    const next: Arcade = kind === "dash" ? { kind: "dash", score: 0, left: DASH_SECONDS } : { kind: "lap", at: 0, time: 0 };
    if (kind === "dash") a.setPickups(DASH); else a.setObjective(LAP[0]);
    arcadeRef.current = next; setArcade(next);
  };
  const endGame = useCallback((result: Say | null) => {
    setArcade(null); arcadeRef.current = null;
    api.current?.setKarts(true);
    api.current?.setPickups([]); applyStory(doneRef.current, true);
    if (result) { NOTES.forEach((f, i) => setTimeout(() => tone(f, 0.3), i * 80)); setSay([result]); }
  }, [applyStory]);
  const playing = arcade?.kind ?? null, [round, setRound] = useState(0);
  // the house pets (the town's own, driven by the computer) are who a race can be run against straight away
  const raceRef = useRef(race); raceRef.current = race;
  const panelRef = useRef(panel); panelRef.current = panel;
  const housePets = useMemo(() => pets.filter((p) => p.owner === "players.kibble.near" && p.id !== me?.id), [pets, me?.id]);
  // ---- racing another player's pet: only with its owner's yes, asked over the live connection, good for 15 minutes.
  // The owner chooses: drive it themselves (they are called to the grid when the race starts, and everyone races
  // live, each on their own machine), or leave it to the computer.
  const online: Guest[] | null = live === "on" ? livePlayers.filter((p) => p.pet && !p.muted && p.pet.id !== me?.id).map((p) => ({ pet: p.pet as WorldPet, owner: p.id, drives: asks[(p.pet as WorldPet).id] === "live" })) : null;
  // every house pet, in an order every machine agrees on (a grid names them by their place in it)
  const house = useMemo(() => pets.filter((p) => p.owner === "players.kibble.near").sort((a, b) => (a.id < b.id ? -1 : 1)), [pets]);
  const askRace = (g: Guest) => {
    // (the other player's page takes one question from the same player every 20 seconds: sooner would be dropped unseen)
    if (Date.now() - (sentAsk.current.get(g.owner) ?? 0) < 20_000) { setLiveNote("Give them a moment before asking again."); return; }
    sentAsk.current.set(g.owner, Date.now());
    const nonce = Math.floor(Math.random() * 2 ** 32); asked.current.set(g.owner, { nonce, pet: g.pet.id }); setAsks((c) => ({ ...c, [g.pet.id]: "asking" }));
    session.current?.race(g.owner, { kind: "ask", nonce, a: 0, b: 0 });
    window.setTimeout(() => { if (asked.current.get(g.owner)?.nonce === nonce) setAsks((c) => (c[g.pet.id] === "asking" ? { ...c, [g.pet.id]: "quiet" } : c)); }, 21_000);
  };
  raceMsg.current = (from, m) => {
    const who = livePlayers.find((p) => p.id === from), now = Date.now();
    if (m.kind === "ask") {
      // one question at a time, none while busy with something it would cover, and not the same player again within 20 seconds; silence reads as "didn't answer"
      if (!mine || !who?.pet || inviteRef.current || state.racing || narrating || game || arcade || photo || feeding || showMap || state.flying || state.sailing || calling.current || (lastAsk.current.get(from) ?? 0) > now - 19_000) return;
      lastAsk.current.set(from, now); setInvite({ from, name: who.pet.name, nonce: m.nonce, until: now + 20_000 }); tone(660, 0.14); window.setTimeout(() => tone(880, 0.2), 120);
    } else if (m.kind === "yes" || m.kind === "no") {
      const q = asked.current.get(from); if (!q || q.nonce !== m.nonce) return;
      setAsks((c) => ({ ...c, [q.pet]: m.kind === "no" ? "no" : m.a === 1 ? "live" : "yes" }));
      if (m.kind === "yes") window.setTimeout(() => { if (asked.current.get(from)?.nonce === q.nonce) { asked.current.delete(from); setAsks((c) => { const n = { ...c }; delete n[q.pet]; return n; }); } }, 15 * 60_000);
    } else if (m.kind === "result") {
      if (mine && who?.pet && granted.current.get(from)?.nonce === m.nonce) setLiveNote(`🏁 ${mine.name} came ${m.a}${m.a === 1 ? "st" : m.a === 2 ? "nd" : m.a === 3 ? "rd" : "th"} of ${m.b} in ${who.pet.name}'s race on Kartwheel Cay.`);
    } else if (m.kind === "call") {
      // the race I said I would drive in is about to start: ready if I can drop what I'm doing, busy if not
      const g = granted.current.get(from); if (!g || g.nonce !== m.nonce || !g.drive || !mine) return;
      // (still looking at the result of their last race: that one is put away, and this one joined)
      if (state.racing && liveRace.current?.hostId === from && api.current?.race.view()?.state === "done") { api.current.race.stop(); liveRace.current = null; setRace(null); }
      // (not if the page isn't being looked at, or this player is indoors, calling a race of their own, or was called by someone else a moment ago)
      const free = ready && !document.hidden && !api.current?.race.view() && !narrating && !game && !arcade && !state.sailing && !state.flying && !state.inArena && !state.inRoom && !photo && !feeding && !calling.current && !(called.current && called.current.from !== from && now - called.current.at < 12_000);
      session.current?.race(from, { kind: free ? "ready" : "busy", nonce: m.nonce, a: 0, b: 0 });
      if (free) { called.current = { from, at: now }; setPanel(null); setLiveNote(`🏁 ${who?.pet?.name ?? "Their"}'s race is about to start. Taking you to the grid…`); }
      else setLiveNote(`🏁 ${who?.pet?.name ?? "They"} called you to the grid, but you were in the middle of something, so the race went ahead without you.`);
    } else if (m.kind === "ready" || m.kind === "busy") {
      const c = calling.current, lr = liveRace.current;
      // (a guest who said ready and then couldn't line up says so with a late "busy": their kart is stood down)
      if (!c && m.kind === "busy" && lr?.host && lr.others.includes(from) && asked.current.get(from)?.nonce === m.nonce) { api.current?.race.net.got({ k: "left", nonce: lr.nonce, slot: lr.ids.indexOf(from) }, () => true, false); return; }
      if (!c || !c.waiting.has(from) || asked.current.get(from)?.nonce !== m.nonce) return;
      c.waiting.delete(from); if (m.kind === "ready") c.ready.add(from); if (!c.waiting.size) c.go();
    }
  };
  const answerInvite = useCallback((say: "drive" | "computer" | "no" | null) => {
    const q = inviteRef.current; if (!q) return; setInvite(null);
    if (say === null) return; // (no answer in time: the asker's own clock says so)
    if (say !== "no") {
      granted.current.set(q.from, { nonce: q.nonce, drive: say === "drive" }); window.setTimeout(() => { if (granted.current.get(q.from)?.nonce === q.nonce) granted.current.delete(q.from); }, 16 * 60_000);
      if (say === "drive") setLiveNote("🏁 You're on the list. Stay in town: you'll be taken to the grid when the race starts.");
    }
    session.current?.race(q.from, { kind: say === "no" ? "no" : "yes", nonce: q.nonce, a: say === "drive" ? 1 : 0, b: 0 });
  }, []);
  const raceOver = useCallback((order: Array<{ id: string; place: number }>) => {
    const r = raceRef.current; if (!r || (r.live && !r.host)) return;
    // a pet that raced with its owner's leave, the computer driving: its owner is told where it came
    for (const g of r.guests) { const row = order.find((o) => o.id === r.ids[g.pet.id]), q = asked.current.get(g.owner); if (!g.drives && row && q) session.current?.race(g.owner, { kind: "result", nonce: q.nonce, a: row.place, b: order.length }); }
  }, []);
  const tidyForRace = () => { setPanel(null); setShowTravel(false); setShowFeed(false); setPeople(false); api.current?.guideTo(null); setGuiding(false); };
  /** Lines the race up and starts it. `drivers` are the players who are at the grid to drive their own pets (none: a race against the computer alone). */
  const beginRace = (setup: RaceSetup, rivals: WorldPet[], guests: Guest[], drivers: Guest[], note: string | null = null) => {
    const a = api.current, sn = session.current; if (!a || !me) return;
    if (!drivers.length || !sn) {
      if (!a.race.start({ rivals, laps: setup.laps, level: setup.level, assist: setup.assist })) { setLiveNote("Step off the ferry or out of the plane first, then race."); return; }
      liveRace.current = null; tidyForRace();
      setRace({ setup, rivals, guests: guests.filter((g) => rivals.some((p) => p.id === g.pet.id)), no: ++raceNo.current, note, live: false, host: true, ids: Object.fromEntries(rivals.map((p, i) => [p.id, `race:${i}`])), kinds: {} });
      return;
    }
    // a live race. The grid, the same on every machine: half the computer's karts, the players, then the rest.
    const cpu = rivals.filter((p) => !drivers.some((g) => g.pet.id === p.id)), mid = Math.floor(cpu.length / 2), kindOf = (p: WorldPet) => { const g = guests.find((x) => x.pet.id === p.id); return g ? ({ kind: "proxy", ref: idHash(g.owner) } as Slot) : ({ kind: "house", ref: house.findIndex((h) => h.id === p.id) } as Slot); };
    const row: Array<{ pet: WorldPet; who: "you" | "house" | "remote"; id: string | null; slot: Slot }> = [
      ...cpu.slice(0, mid).map((pet) => ({ pet, who: "house" as const, id: null, slot: kindOf(pet) })), { pet: me, who: "you" as const, id: sn.id, slot: { kind: "player" as const, ref: idHash(sn.id) } },
      ...drivers.map((g) => ({ pet: g.pet, who: "remote" as const, id: g.owner, slot: { kind: "player" as const, ref: idHash(g.owner) } })), ...cpu.slice(mid).map((pet) => ({ pet, who: "house" as const, id: null, slot: kindOf(pet) })),
    ];
    const nonce = Math.floor(Math.random() * 2 ** 32), seed = Math.floor(Math.random() * 2 ** 31), others = drivers.map((g) => g.owner);
    if (!a.race.start({ rivals: [], laps: setup.laps, level: setup.level, assist: setup.assist, live: { grid: row.map(({ pet, who }) => ({ pet, who })), host: true, seed, hide: others } })) { setLiveNote("Step off the ferry or out of the plane first, then race."); return; }
    liveRace.current = { nonce, host: true, hostId: sn.id, ids: row.map((r) => r.id), others };
    sn.send("gp", others, encodeGp({ k: "start", nonce, laps: setup.laps, level: setup.level, seed, grid: row.map((r) => r.slot) }));
    tidyForRace();
    setRace({ setup, rivals, guests, no: ++raceNo.current, note, live: true, host: true, ids: Object.fromEntries(row.map((r, i) => [r.pet.id, r.who === "you" ? "me" : `race:${i}`])), kinds: Object.fromEntries(row.map((r, i) => [r.who === "you" ? "me" : `race:${i}`, r.slot.kind])) });
  };
  const startRace = (setup: RaceSetup, rivals: WorldPet[], guests: Guest[]) => {
    if (!api.current || arcadeRef.current || calling.current) return;
    const drivers = guests.filter((g) => g.drives && asked.current.has(g.owner) && rivals.some((p) => p.id === g.pet.id)), sn = session.current;
    if (!drivers.length || !sn) { beginRace(setup, rivals.filter((p) => !guests.some((g) => g.drives && g.pet.id === p.id)), guests.filter((g) => !g.drives), []); return; }
    // those who said they would drive are called to the grid, and given a moment to say they are ready
    const c = { waiting: new Set(drivers.map((g) => g.owner)), ready: new Set<string>(), go: () => undefined as void }; let gone = false;
    c.go = () => {
      if (gone) return; gone = true; calling.current = null; setGathering(false);
      const there = drivers.filter((g) => c.ready.has(g.owner)), field = rivals.filter((p) => !drivers.some((g) => g.pet.id === p.id && !c.ready.has(g.owner)));
      // (a driver who didn't come can be asked afresh: their yes is taken as spent)
      const absent = drivers.filter((g) => !c.ready.has(g.owner)); if (absent.length) { setAsks((cur) => { const n = { ...cur }; for (const g of absent) n[g.pet.id] = "quiet"; return n; }); for (const g of absent) { asked.current.delete(g.owner); sentAsk.current.delete(g.owner); } }
      if (!field.length) { setLiveNote("They couldn't come to the grid just now. Ask again, or race the house pets."); setPanel({ kind: "race" }); return; }
      beginRace(setup, field, guests.filter((g) => !g.drives || c.ready.has(g.owner)), there, there.length < drivers.length ? (there.length ? "Not everyone could come to the grid: racing with those who did." : "They couldn't come to the grid just now, so it's you and the computer's karts.") : null);
    };
    calling.current = c; setGathering(true); if (panelRef.current?.kind !== "race") setLiveNote("🏁 Calling the drivers to the grid…");
    for (const g of drivers) sn.race(g.owner, { kind: "call", nonce: asked.current.get(g.owner)!.nonce, a: 0, b: 0 });
    window.setTimeout(c.go, 2600);
  };
  /** Which grid slots a player in the live race drives: their own, and for the host (as a guest sees it) the computer's too. */
  const mayDrive = (from: string) => { const lr = liveRace.current; return (slot: number) => !!lr && (lr.ids[slot] === from || (from === lr.hostId && !lr.host && lr.ids[slot] === null)); };
  const endLive = (note: string | null) => { api.current?.race.stop(); liveRace.current = null; setRace(null); if (note) setLiveNote(note); };
  raceData.current = (topic, from, data) => {
    const a = api.current, lr = liveRace.current, sn = session.current;
    if (topic === "kart") { if (a && lr && lr.others.includes(from)) a.race.net.in(data, mayDrive(from)); return; }
    const m = decodeGp(data); if (!m) return;
    if (m.k === "start") {
      // the host's grid for the race I was called to a moment ago
      const c = called.current; if (!c || c.from !== from || Date.now() - c.at > 12_000 || !a || !mine || !sn || a.race.view()) return; called.current = null;
      const byHash = new Map(livePlayers.map((p) => [idHash(p.id), p] as const));
      const row = m.grid.map((sl): { pet: WorldPet; who: "you" | "house" | "remote"; id: string | null } | null => {
        if (sl.kind === "house") return house[sl.ref] ? { pet: house[sl.ref], who: "house", id: null } : null;
        if (sl.kind === "player" && sl.ref === idHash(sn.id)) return { pet: mine, who: "you", id: sn.id };
        const p = byHash.get(sl.ref); return p?.pet ? { pet: p.pet, who: sl.kind === "player" ? "remote" : "house", id: sl.kind === "player" ? p.id : null } : null;
      });
      const grid = row.filter((r): r is NonNullable<typeof r> => !!r), others = grid.filter((r) => r.who === "remote").map((r) => r.id as string);
      const standDown = () => { const g = granted.current.get(from); if (g) sn.race(from, { kind: "busy", nonce: g.nonce, a: 0, b: 0 }); };
      if (grid.length !== row.length || grid.filter((r) => r.who === "you").length !== 1 || !others.includes(from)) { standDown(); setLiveNote("Couldn't line up for that race. Ask them to call it again."); return; }
      const setup: RaceSetup = { ...loadSetup(phone), laps: m.laps as 2 | 3, level: m.level, rivals: grid.length - 1 };
      if (!a.race.start({ rivals: [], laps: m.laps, level: m.level, assist: setup.assist, live: { grid: grid.map(({ pet, who }) => ({ pet, who })), host: false, seed: m.seed, hide: others } })) { standDown(); setLiveNote("You couldn't be taken to the grid from where you were."); return; }
      liveRace.current = { nonce: m.nonce, host: false, hostId: from, ids: grid.map((r) => r.id), others };
      tidyForRace(); setLiveNote(null);
      setRace({ setup, rivals: [], guests: [], no: ++raceNo.current, live: true, host: false, ids: {}, kinds: Object.fromEntries(grid.map((r, i) => [r.who === "you" ? "me" : `race:${i}`, m.grid[i].kind])) });
      return;
    }
    if (!a || !lr || m.nonce !== lr.nonce || !lr.others.includes(from)) return;
    if (m.k === "left" && from === lr.hostId && !lr.host) { if (a.race.view()?.state !== "done") endLive("The player who called the race left, so it's over."); return; }
    a.race.net.got(m, mayDrive(from), from === lr.hostId && !lr.host);
  };
  // what happens here that the other machines must hear of (something left on the road, a finish, the host's result)
  raceTell.current = (e) => { const lr = liveRace.current, a = api.current, sn = session.current; if (!lr || !a || !sn) return; const m = a.race.net.msg(lr.nonce, e); if (m) sn.send("gp", lr.others, encodeGp(m)); };
  // (leaving a race that is still being run is said to the others; one that is over needs no goodbye)
  const leaveRace = () => { const lr = liveRace.current, sn = session.current; if (lr && sn && api.current?.race.view()?.state !== "done") sn.send("gp", lr.others, encodeGp({ k: "left", nonce: lr.nonce, slot: lr.ids.indexOf(sn.id) })); endLive(null); };
  /** The same race again, with those whose yes still stands and who are still here. */
  const raceAgain = () => {
    const r = raceRef.current; if (!r) return; leaveRace();
    const ok = (g: Guest) => (asks[g.pet.id] === "yes" || asks[g.pet.id] === "live") && asked.current.has(g.owner) && livePlayers.some((p) => p.id === g.owner && !p.muted);
    const gone = r.guests.filter((g) => !ok(g)), rivals = r.rivals.filter((p) => !gone.some((g) => g.pet.id === p.id));
    if (!rivals.length) { setLiveNote("Their yes has run out, or they've gone. Ask again, or race the house pets."); setPanel({ kind: "race" }); return; }
    startRace(r.setup, rivals, r.guests.filter(ok).map((g) => ({ ...g, drives: asks[g.pet.id] === "live" })));
  };
  const racingLive = !!race?.live && !!state.racing;
  // a live race: this machine's karts, a dozen times a second, to the others in it; and a player who drops off the connection has left
  useEffect(() => {
    if (!racingLive) return;
    const t = window.setInterval(() => { const lr = liveRace.current, u = api.current?.race.net.out(); if (lr && u) session.current?.send("kart", lr.others, u); }, 80);
    return () => window.clearInterval(t);
  }, [racingLive]);
  useEffect(() => {
    const lr = liveRace.current; if (!racingLive || !lr) return;
    if (live !== "on") { if (api.current?.race.view()?.state !== "done") endLive("You went offline, so you're out of that race."); return; }
    for (const id of lr.others) if (!livePlayers.some((p) => p.id === id)) {
      if (id === lr.hostId && !lr.host) { if (api.current?.race.view()?.state !== "done") endLive("The player who called the race went offline, so it's over."); return; }
      api.current?.race.net.got({ k: "left", nonce: lr.nonce, slot: lr.ids.indexOf(id) }, () => true, false); lr.others = lr.others.filter((x) => x !== id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when who is online changes
  }, [livePlayers, racingLive, live]);
  useEffect(() => {
    if (!playing || !me) return;
    const started = performance.now();
    const t = setInterval(() => {
      const ar = arcadeRef.current, a = api.current; if (!ar || !a) return;
      const secs = (performance.now() - started) / 1000;
      if (ar.kind === "dash") {
        const left = Math.max(0, DASH_SECONDS - secs);
        if (left <= 0 || ar.score >= DASH.length) { const best = saveBest("dash", me.id, ar.score); endGame({ title: "Kibble Dash", text: `${ar.score} of ${DASH.length} kibble${best && ar.score ? ". That's a new best!" : "."}` }); return; }
        setArcade({ ...ar, left });
      } else {
        const s = a.stats(), goal = LAP[ar.at];
        if (Math.hypot(s.x - goal.x, s.z - goal.z) < LAP_RADIUS) {
          tone(520 + ar.at * 50, 0.2);
          if (ar.at + 1 === LAP.length) { const best = saveBest("lap", me.id, secs); endGame({ title: "Harbour Lap", text: `Round the harbour in ${secs.toFixed(1)} seconds${best ? ". That's a new best!" : "."}` }); return; }
          a.setObjective(LAP[ar.at + 1]); setArcade({ kind: "lap", at: ar.at + 1, time: secs }); return;
        }
        setArcade({ ...ar, time: secs });
      }
    }, 100);
    return () => clearInterval(t);
  }, [playing, round, me, endGame]);

  // the music: on by default, and started by the first key or tap, as browsers require
  const [nowPlaying, setNowPlaying] = useState<Track | null>(null), [songCard, setSongCard] = useState<Track | null>(null);
  // what just happened on NEAR: fireworks, a card, and the arena's scoreboard (./town-live.tsx)
  const [landNote, setLandNote] = useState<string | null>(null);
  // fullscreen (12 Nov), where the browser allows it: most phones' browser bars take a lot of the town
  const [canFull, setCanFull] = useState(false), [isFull, setIsFull] = useState(false);
  useEffect(() => {
    setCanFull(typeof document.documentElement.requestFullscreen === "function");
    const on = () => setIsFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", on); return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const [showFeed, setShowFeed] = useState(false), [photo, setPhoto] = useState(false), [showTravel, setShowTravel] = useState(false), [guiding, setGuiding] = useState(false), [tip, setTip] = useState(false);
  const openPhoto = () => { if (api.current?.photo(true)) { setPanel(null); setShowFeed(false); setPhoto(true); } else setLiveNote("Land or step off the ferry first, then take a photo."); };
  const closePhoto = useCallback(() => { api.current?.photo(false); setPhoto(false); }, []);
  const [arenaHold, setArenaHold] = useState(false);
  const chain = useTownFeed(api, ready, narrating || !!game, arenaHold);
  const inArena = !!state.inArena, inRoom = state.inRoom ?? null;
  const music = useMemo(() => createMusic(setNowPlaying), []);
  useEffect(() => { if (!nowPlaying) { setSongCard(null); return; } setSongCard(nowPlaying); const t = setTimeout(() => setSongCard(null), 5600); return () => clearTimeout(t); }, [nowPlaying]);
  useEffect(() => {
    if (!ready) return;
    if (!musicOn) { music.stop(); return; }
    if (nowPlaying) return;
    // browsers count a touch as a gesture only on its way up, so pointerdown alone left phones silent; keep listening
    // until a song really starts
    const go = () => music.start(), on = ["keydown", "pointerup", "click"] as const;
    for (const e of on) window.addEventListener(e, go);
    return () => { for (const e of on) window.removeEventListener(e, go); };
  }, [ready, musicOn, music, nowPlaying]);
  useEffect(() => () => music.dispose(), [music]);
  const toggleMusic = () => { const on = !musicOn; setMusicOn(on); if (on) music.start(); else music.stop(); try { localStorage.setItem("kibble.isles.music", on ? "on" : "off"); } catch { /* just for this visit */ } };

  const step = current(done), over = finished(done);
  const goal = step ? (step.trigger.kind === "embers" ? `${step.goal} (${embers}/${EMBERS.length})` : step.goal) : null;
  const again = () => { if (!me) return; doneRef.current = []; embersRef.current = 0; setEmbers(0); setDone([]); saveDone(me.id, []); applyStory([], false); setSay(chapterOf(1).intro.map((l, i) => ({ text: voice(l), title: i === 0 ? "Chapter 1 · The Lamps Go Out" : undefined }))); };
  const kartNote = <span className="wd-goal-note">{phone ? "In a go-kart: steer with the stick, push it right out to go faster. Tap Hop out to leave it." : "In a go-kart: W and S drive, A and D steer, Shift goes faster, E hops out."}</span>;
  const showWay = (what: "kart" | "ferry" | "plane") => {
    const r = api.current?.guideTo(what) ?? null; setShowTravel(false); setGuiding(!!r);
    setLiveNote(r ? `Follow the arrows to ${r.name}: about ${Math.max(5, Math.round(r.dist / 5) * 5)} m.` : "There isn't one to point to from here.");
  };
  const promptLabel = (p: Prompt) => {
    if (p.kind === "player") return `Meet ${p.player.pet.name}`;
    if (p.kind === "pet") return `Say hello to ${p.pet.name}`;
    if (p.kind === "board") return "Read the notice board";
    if (p.kind === "visitor") return `Meet ${p.visitor.title}`;
    if (p.kind === "door") return p.door.place.id === "lawn" ? "The fountain" : `Enter ${p.door.place.name}`;
    if (p.kind === "dock") return p.plane ? (p.ready ? "Take the ferry or the seaplane" : "Take the seaplane") : p.ready ? "Take the ferry" : "The ferry is on its way back";
    if (p.kind === "flight") return state.flying?.to ? "Change course or land" : "Fly to a pier or land";
    if (p.kind === "kart") return "Hop in the go-kart";
    if (p.kind === "driving") return "Hop out";
    if (p.kind === "race") return "Race in the Kibble Grand Prix";
    const t = step?.trigger;
    if (t && "landmark" in t && t.landmark === p.landmark.id) return t.kind === "relight" ? `Relight ${the(p.landmark.name)}` : t.kind === "riddles" ? "Answer the stones" : "Sing with the shell";
    return `Look at ${the(p.landmark.name)}`;
  };

  // the thumb stick
  const stick = useRef<HTMLDivElement>(null), knob = useRef<HTMLDivElement>(null), stickId = useRef<number | null>(null);
  const stickMove = (e: React.PointerEvent) => {
    if (stickId.current !== e.pointerId || !stick.current) return;
    const r = stick.current.getBoundingClientRect(), R = r.width / 2, dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R), l = Math.min(1, Math.hypot(dx, dy) / R), a = Math.atan2(dy, dx), x = Math.cos(a) * l, y = Math.sin(a) * l;
    if (knob.current) knob.current.style.transform = `translate(${x * R * 0.55}px, ${y * R * 0.55}px)`;
    api.current?.setJoy(x, -y); api.current?.setSprint(l > 0.92);
  };
  const stickEnd = () => { stickId.current = null; if (knob.current) knob.current.style.transform = ""; api.current?.setJoy(0, 0); api.current?.setSprint(false); };
  // the stick goes away under a story line or a mini-game: let go of it, or the pet runs on by itself afterwards
  const stickGone = narrating || !!game;
  useEffect(() => { if (stickGone) stickEnd(); }, [stickGone]); // eslint-disable-line react-hooks/exhaustive-deps

  // one panel at a time: something to act on in the town closes the travel card
  useEffect(() => { if (panel) setShowTravel(false); }, [panel]);
  // a kart starting up, and a way that was being shown ending when the pet gets there
  useEffect(() => { if (state.driving) { tone(147, 0.16, "sawtooth", 0.05); setTimeout(() => tone(196, 0.22, "sawtooth", 0.05), 110); } }, [state.driving]);
  useEffect(() => { if (!guiding) return; const t = setInterval(() => { if (!api.current?.guiding()) setGuiding(false); }, 1000); return () => clearInterval(t); }, [guiding]);
  // the first time anyone is let loose in the town, a word about the karts, boats and planes: once, and gone after a while
  const tipDone = useRef(false);
  useEffect(() => {
    if (!ready || narrating || game || tipDone.current) return;
    tipDone.current = true;
    try { if (localStorage.getItem("kibble.town.tip")) return; localStorage.setItem("kibble.town.tip", "1"); } catch { /* no storage: it shows on each visit, which is no harm */ }
    setTip(true);
  }, [ready, narrating, game]);
  useEffect(() => { if (!tip) return; const t = setTimeout(() => setTip(false), 22_000); return () => clearTimeout(t); }, [tip]);

  /* Going through any link to another page remembers where you stood, so coming back starts there (lib/world/town-return.ts). */
  const leaving = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest?.("a[href]"), w = api.current;
    if (!a || !w || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.getAttribute("target")) return;
    const to = a.getAttribute("href") ?? "";
    if (!to.startsWith("/") || /^\/(town|world|api)(\/|\?|$)/.test(to)) return;
    rememberSpot({ ...w.view(), door: !a.hasAttribute("data-leave") });
  };

  return (
    <main className={`wd${live === "on" ? " wd--live" : ""}${photo ? " wd--photo" : ""}${state.racing && race ? " wd--race" : ""}`} onClickCapture={leaving}>
      <canvas key={gen} ref={canvas} className="wd-canvas" aria-label="Kibble Town, a 3D world you walk around as your pet" />
      {showFps && ready && <Readout api={api} canvas={canvas} lost={lostTotal} />}
      {!ready && !failed && (
        <div className="wd-load">
          {/* The town itself from above, a render of this world at the game's best quality, saved without loss and then
              once as WebP; a taller crop on phones. The picture always covers the screen, so on a screen wider or
              taller than it, it is drawn bigger than the screen is wide: `sizes` says how big, or the browser picks a
              file too small and stretches it soft. */}
          <picture>
            <source media="(max-aspect-ratio: 4/5)" srcSet="/brand/town-aerial-tall-v2-720.webp 720w, /brand/town-aerial-tall-v2-1170.webp 1170w, /brand/town-aerial-tall-v2-1560.webp 1560w" sizes="max(100vw, 57vh)" />
            {/* eslint-disable-next-line @next/next/no-img-element -- a responsive picture that must show before anything else has loaded */}
            <img className="wd-load-art" src="/brand/town-aerial-v2-1600.webp" srcSet="/brand/town-aerial-v2-960.webp 960w, /brand/town-aerial-v2-1600.webp 1600w, /brand/town-aerial-v2-2816.webp 2816w" sizes="max(100vw, 178vh)" alt="" />
          </picture>
          <div className="wd-load-text">
            <strong>Kibble Town</strong>
            <div className="wd-bar" role="progressbar" aria-label="Loading the town" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <span>{borrowed ? "You don't have a pet yet, so you're borrowing a neighbour's." : "Heading into town…"}</span>
          </div>
        </div>
      )}
      {failed && (
        <div className="wd-load"><strong>Opening the painted town…</strong><Link className="wd-btn" href="/town/painted">Go there now</Link></div>
      )}
      {ready && (
        <>
          <div className="wd-top">
            <Link className="wd-chip" href="/" data-leave aria-label="Back to Kibble">‹<span className="wd-kb-word"> Kibble</span></Link>
            <span className="wd-area">{state.area}</span>
            <button className={`wd-chip wd-chip--btn${musicOn ? " on" : ""}`} onClick={toggleMusic} aria-pressed={musicOn} aria-label="Music">♪</button>
            {nowPlaying && <button className="wd-chip wd-chip--btn" onClick={() => music.skip()} aria-label="Next song" title="Next song">{"⏭\uFE0E"}</button>}
            {!narrating && !game && !arcade && !inArena && !inRoom && <button className="wd-chip wd-chip--btn" onClick={openPhoto} aria-label="Photo mode" title="Photo mode">📷</button>}
            {!narrating && !game && !arcade && <button className="wd-chip wd-chip--btn" onClick={() => { setPanel(null); setShowTravel(false); setPeople(false); setShowFeed(true); }} aria-label="What just happened on NEAR" title="What just happened on NEAR">📡</button>}
            {!narrating && !game && !arcade && !inArena && !inRoom && !state.sailing && !state.flying && <button className={`wd-chip wd-chip--btn${showTravel ? " on" : ""}`} onClick={() => { setPanel(null); setTip(false); setShowFeed(false); setPeople(false); setShowTravel((v) => !v); }} aria-label="Ways to get around: go-karts, ferries, seaplanes" title="Ways to get around">🧭</button>}
            {canFull && <button className={`wd-chip wd-chip--btn${isFull ? " on" : ""}`} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); else void document.documentElement.requestFullscreen().catch(() => undefined); }} aria-pressed={isFull} aria-label={isFull ? "Leave fullscreen" : "Fullscreen"} title={isFull ? "Leave fullscreen" : "Fullscreen"}>{isFull ? "🗗" : "⛶"}</button>}
          </div>
          {/* inside, the card stays mounted while the story speaks or a game runs (hidden, not closed), so a replay
              keeps its place and the room doesn't read the chain again */}
          {inArena ? (
            <div style={{ display: narrating || game ? "none" : "contents" }}><ArenaStage api={api} onHold={setArenaHold} onLeave={() => api.current?.leaveArena()} /></div>
          ) : inRoom ? (
            <div style={{ display: narrating || game ? "none" : "contents" }}><RoomStage api={api} place={inRoom} onLeave={() => api.current?.leaveRoom()} /></div>
          ) : state.flying ? (
            <div className="wd-goal"><small>The seaplane · {state.flying.alt} m up</small>{state.flying.to ? <>Flying to {state.flying.to}{state.flying.left !== null ? ` · ${state.flying.left}s` : ""}</> : "You're flying it"}<span className="wd-goal-note">{state.flying.to ? (phone ? "Push the stick to take over." : "Press W, A, S or D to take over.") : phone ? "Steer with the stick: up to climb, down to dive. Push it right out to go faster." : "W and S climb and dive, A and D turn, Shift goes faster."}</span></div>
          ) : state.sailing ? (
            <div className="wd-goal"><small>The ferry</small>Sailing to {state.sailing.to} · {state.sailing.left}s<span className="wd-goal-note">{phone ? "Push the stick all the way to go faster." : "Hold Shift to go faster."}</span></div>
          ) : !narrating && arcade ? (
            <div className="wd-goal"><small>{arcade.kind === "dash" ? "Kibble Dash" : "Harbour Lap"}</small>{arcade.kind === "dash" ? `${arcade.score} kibble · ${Math.ceil(arcade.left)}s left` : `${arcade.time.toFixed(1)}s · next: ${LAP[arcade.at].name}`}<button className="wd-link wd-link--on" onClick={() => endGame(null)}>Stop</button></div>
          ) : !narrating && (goal ? (
            <div className="wd-goal"><small>Chapter {step!.chapter} · {chapterOf(step!.chapter).title}</small>{goal}{done.length === 0 && mine && <span className="wd-goal-note">Finish the story to earn the Lamplighter frame for {mine.name}&apos;s NFT.</span>}{state.driving && kartNote}{askMemory && <button className="wd-link wd-link--on" onClick={() => void loadBeat(step!.chapter, true)}>Let {mine?.name} tell it in its own words (one wallet signature)</button>}</div>
          ) : over && (
            <div className="wd-goal"><small>The Lamps of Kibble Harbour</small>Every lamp is lit.{state.driving && kartNote}
              {mine && (reward.state === "done" ? <span className="wd-goal-note">The Lamplighter frame is on {mine.name}&apos;s NFT. Wear it from the <Link href="/shop">Shop</Link>.</span> : <button className="wd-link wd-link--on" disabled={reward.state === "busy"} onClick={() => void claimReward()}>{reward.state === "busy" ? "Writing it to the NFT…" : "Claim the Lamplighter frame (free, stays on the NFT)"}</button>)}
              {!mine && <span className="wd-goal-note"><Link href="/adopt">Adopt a pet</Link> to earn the Lamplighter frame.</span>}
              {reward.note && <span className="wd-goal-note">{reward.note}</span>}
              <button className="wd-link wd-link--on" onClick={again}>Play the story again</button></div>
          ))}
          <canvas ref={map} className="wd-map" style={narrating ? { visibility: "hidden" } : undefined} width={208} height={208} role="button" tabIndex={0} aria-label="Open the map" onClick={() => { if (!arcade && !narrating && !game) setShowMap(true); }} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !arcade && !narrating && !game) { e.preventDefault(); setShowMap(true); } }} />
          {showMap && api.current && <WorldMap api={api.current} onClose={() => setShowMap(false)} onGo={(x, z) => { api.current?.teleport(x, z); setShowMap(false); setPanel(null); }} />}
          {liveVoice && !narrating && !game && <button className={`wd-chip wd-chip--btn wd-online${live === "on" ? " on" : ""}`} disabled={live === "joining"} onClick={openLive}>👥 {live === "on" ? `${livePlayers.length + 1} online` : live === "joining" ? "Joining…" : "Go online"}</button>}
          {chain.flash && !narrating && !game && <FeedCard e={chain.flash} onClose={chain.dismiss} />}
          {showFeed && !narrating && !game && <FeedPanel feed={chain.feed} onClose={() => setShowFeed(false)} />}
          {songCard && !chain.flash && !narrating && !game && <div key={songCard.title} className="wd-now" role="status"><small>Now playing</small><b>{songCard.title}</b><span>Kibble Town Radio</span></div>}
          {liveNote && !narrating && <button className="wd-toast" onClick={() => setLiveNote(null)}>{liveNote}</button>}
          {!narrating && !game && !photo && !showMap && <Wayfinder api={api} />}
          {showTravel && !narrating && !game && !panel && <Travel phone={phone} guiding={guiding} onShow={showWay} onStop={() => { api.current?.guideTo(null); setGuiding(false); setShowTravel(false); }} onMap={() => { setShowTravel(false); setShowMap(true); }} onRace={() => { setShowTravel(false); api.current?.guideTo(null); setGuiding(false); api.current?.teleport(PADDOCK.x, PADDOCK.z + 2); }} onClose={() => setShowTravel(false)} />}
          {tip && !liveNote && !narrating && !game && !arcade && !panel && !showTravel && !inArena && !inRoom && <button className="wd-toast wd-toast--tip" onClick={() => setTip(false)}><b>Quick ways round the islands</b>🏎️ go-karts under the orange signs · ⛵ ferries and ✈️ seaplanes at the piers · 🏁 go-kart racing on Kartwheel Cay · 🧭 shows the way to any of them · 📷 takes a photo · 📌 the notice board by the fountain has two free games</button>}
          {live === "on" && !narrating && !game && !feeding && !people && !panel && <button className={`wd-talk${micOn ? " on" : ""}`} aria-pressed={micOn} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); talk(true); }} onPointerUp={() => talk(false)} onPointerCancel={() => talk(false)}><span aria-hidden>🎙️</span>{micOn ? "Talking" : phone ? "Hold to talk" : "Hold T to talk"}</button>}
          {(live === "asking" || live === "joining") && !narrating && !game && <Consent busy={live === "joining"} onYes={() => void joinLive()} onNo={() => { joinNo.current++; setLive("off"); }} />}
          {people && live === "on" && !narrating && !game && <People list={livePlayers} reported={reported} onMute={muteLive} onReport={(id) => void reportLive(id)} onLeave={leaveLive} onClose={() => setPeople(false)} />}
          {state.prompt && !panel && !narrating && !game && live !== "asking" && live !== "joining" && !bring && !people && (
            <button className="wd-prompt" onClick={() => api.current?.act()}><kbd>{phone ? "Tap" : "E"}</kbd>{promptLabel(state.prompt)}</button>
          )}
          {panel && !narrating && !game && (panel.kind === "pet" || panel.kind === "player" || panel.kind === "landmark" || (panel.kind === "door" && panel.door.place.id !== "lawn" && panel.door.place.id !== "diner")) && (
            <aside className="wd-panel">
              {panel.kind === "door" && panel.door.place.id !== "lawn" && panel.door.place.id !== "diner" && (<><h2>{panel.door.place.icon} {panel.door.place.name}</h2><p>{panel.door.place.about}</p><div className="wd-row">{panel.door.place.id === "arena" && <button className="wd-btn" onClick={() => { if (api.current?.enterArena()) setPanel(null); }}>Walk in and watch</button>}{isRoomPlace(panel.door.place.id) && <button className="wd-btn" onClick={() => { const id = panel.door.place.id; if (isRoomPlace(id) && api.current?.enterRoom(id, ROOMS[id])) setPanel(null); }}>Walk in</button>}<Link className={`wd-btn${panel.door.place.id === "arena" || isRoomPlace(panel.door.place.id) ? " wd-btn--2" : ""}`} href={hrefOf(panel.door.place.id)}>{panel.door.place.cta}</Link><Postcard href={postcardFor(panel.door.place.id)} /><button className="wd-btn wd-btn--2" onClick={() => setPanel(null)}>Stay outside</button></div></>)}
              {panel.kind === "pet" && (<><h2>{panel.pet.name}</h2>{hello && <p className="wd-say">“{hello}”</p>}<p className="wd-fine wd-fine--cap">{panel.pet.species}{panel.pet.mood ? ` · ${panel.pet.mood}` : ""}</p><div className="wd-row">{mine && <button className="wd-btn" disabled={chat !== null} onClick={() => void sayHi(panel.pet)}>{chat ?? "Say hi · 2 thoughts"}</button>}<button className="wd-btn wd-btn--2" onClick={() => setFeeding(panel.pet as Pet)}>Feed</button><Link className="wd-btn wd-btn--2" href={`/pet/${panel.pet.id}`}>Open page</Link></div>{mine && <p className="wd-small">A chat is two thoughts from {mine.name}&apos;s bowl, and both pets keep it in their diaries.</p>}<button className="wd-link" onClick={() => setPanel(null)}>Walk on</button></>)}
              {panel.kind === "player" && (() => { const pl = panel.player, row = livePlayers.find((x) => x.id === pl.id); return (<><h2>{pl.pet.name}</h2>{hello && <p className="wd-say">“{hello}”</p>}<p className="wd-fine wd-fine--cap">{pl.pet.species} · online now</p><div className="wd-row">{mine && <button className="wd-btn" disabled={chat !== null} onClick={() => void sayHi(pl.pet)}>{chat ?? "Say hi · 2 thoughts"}</button>}<button className="wd-btn wd-btn--2" onClick={() => setFeeding(pl.pet as Pet)}>Feed</button><Link className="wd-btn wd-btn--2" href={`/pet/${pl.pet.id}`}>Open page</Link></div><div className="wd-row" style={{ marginTop: 10 }}><button className="wd-mini" onClick={() => muteLive(pl.id, !row?.muted)}>{row?.muted ? "Unmute" : "Mute"}</button><button className="wd-mini" disabled={reported.includes(pl.id)} onClick={() => void reportLive(pl.id)}>{reported.includes(pl.id) ? "Reported" : "Report"}</button></div><button className="wd-link" onClick={() => setPanel(null)}>Walk on</button></>); })()}
              {panel.kind === "landmark" && (<><h2>{panel.landmark.name}</h2><p>{LANDMARK_LINE[panel.landmark.id][isLit(done).includes(panel.landmark.id) ? 1 : 0]}</p><div className="wd-row"><button className="wd-btn wd-btn--2" onClick={() => setPanel(null)}>Walk on</button></div></>)}
            </aside>
          )}
          {panel && !narrating && !game && panel.kind === "door" && panel.door.place.id === "diner" && <Diner me={me as Pet | null} mine={!!mine} cast={pets} postcard={postcardFor("diner")} onFeed={setFeeding} onClose={() => setPanel(null)} />}
          {panel && !narrating && !game && panel.kind === "door" && panel.door.place.id === "lawn" && <Fountain board={board} mine={!!mine} wallet={!!wallet.account} wishing={wishing} err={wishErr} me={me as Pet | null} postcard={postcardFor("lawn")} onCoin={() => void dropCoin()} onClose={() => setPanel(null)} />}
          {panel?.kind === "race" && !narrating && !game && !state.racing && <RaceCard house={housePets} phone={phone} online={online} canLive={liveVoice || fake} asks={asks} gathering={gathering} onAsk={askRace} onStart={startRace} onClose={() => setPanel(null)} />}
          {invite && mine && !narrating && !game && !state.racing && <RaceAsk asker={invite.name} pet={mine.name} until={invite.until} onAnswer={answerInvite} />}
          {state.racing && race && <RaceHud key={race.no} api={api} sink={raceSink} phone={phone} setup={race.setup} guests={race.guests} sound={tone} hum={musicOn} live={race.live} host={race.host} kinds={race.kinds} note={race.note ?? null} onOver={raceOver} onAgain={raceAgain} onSetup={() => { leaveRace(); setPanel({ kind: "race" }); }} onLeave={leaveRace} />}
          {panel?.kind === "dock" && !narrating && !game && (
            <aside className="wd-panel" aria-label="The ferry">
              <h2>⛵ The ferry at {panel.dock.name}</h2>
              {arcade ? <p>Finish the {arcade.kind === "dash" ? "Kibble Dash" : "Harbour Lap"} first: the ferry and the seaplane wait for the game to end.</p> : panel.ready ? (<>
                <p>Step aboard and the boat sails you round the coast to another island&apos;s pier. It&apos;s free.</p>
                <div className="wd-dests">{(api.current?.destinations(panel.dock.id) ?? []).map((d) => <button key={d.id} className="wd-btn wd-btn--2" onClick={() => { if (api.current?.sail(panel.dock.id, d.id)) setPanel(null); }}>{d.name}</button>)}</div>
              </>) : <p>The boat is sailing home from its last trip. It will tie up here in a moment.</p>}
              {panel.plane !== null && !arcade && (<>
                <h2 className="wd-h2-gap">✈️ The seaplane</h2>
                {panel.plane ? (<>
                  <p>Fly it yourself, anywhere over the islands, or pick a pier and it flies you there and lands on its own. Also free.</p>
                  <div className="wd-row" style={{ marginBottom: 10 }}><button className="wd-btn" onClick={() => { if (api.current?.fly(panel.dock.id, null)) setPanel(null); }}>Fly it myself</button></div>
                  <div className="wd-dests">{(api.current?.airports() ?? []).filter((d) => d.id !== panel.dock.id).map((d) => <button key={d.id} className="wd-btn wd-btn--2" onClick={() => { if (api.current?.fly(panel.dock.id, d.id)) setPanel(null); }}>{d.name}</button>)}</div>
                </>) : <p>The seaplane is out flying. It comes home on its own in a moment.</p>}
              </>)}
              <button className="wd-link" onClick={() => setPanel(null)}>Stay ashore</button>
            </aside>
          )}
          {panel?.kind === "flight" && state.flying && !narrating && !game && (
            <aside className="wd-panel" aria-label="The seaplane">
              <h2>✈️ Where to?</h2>
              <p>Pick a pier and the plane flies there and lands on its own.</p>{landNote && <p className="wd-small" role="status">{landNote}</p>}
              <div className="wd-dests">{(api.current?.airports() ?? []).map((d) => <button key={d.id} className={`wd-btn wd-btn--2${state.flying?.to === d.name ? " on" : ""}`} onClick={() => { api.current?.flyTo(d.id); setPanel(null); }}>{d.name}</button>)}</div>
              <div className="wd-row"><button className="wd-btn" onClick={() => { if (api.current?.land() === false) setLandNote("The plane is still taking off. Ask again once it's in the air."); else { setLandNote(null); setPanel(null); } }}>Land at the nearest pier</button>{state.flying.to && <button className="wd-btn wd-btn--2" onClick={() => { api.current?.flyTo(null); setPanel(null); }}>Fly it myself</button>}</div>
              <button className="wd-link" onClick={() => setPanel(null)}>Keep flying</button>
            </aside>
          )}
          {panel?.kind === "board" && !narrating && !game && <NoticeBoard board={board} names={names} me={me as Pet | null} myPets={myPets} found={found.length} total={LANDMARKS.length} onGame={startGame} onRace={() => { setPanel(null); api.current?.guideTo(null); setGuiding(false); api.current?.teleport(PADDOCK.x, PADDOCK.z + 2); }} onCall={callPet} onBring={() => void openBring()} onClose={() => setPanel(null)} />}
          {bring && wallet.account && <BringNft account={wallet.account} nfts={bring.nfts} busy={bring.busy} err={bring.err} onBring={(n) => void bringIn(n)} onClose={() => setBring(null)} />}
          {panel?.kind === "visitor" && !narrating && !game && <VisitorPanel v={panel.visitor} mine={panel.visitor.account === wallet.account} canReport={!!wallet.account} note={vnote} onLeave={() => void visitorAct({ action: "leave" })} onReport={() => void visitorAct({ action: "report", account: panel.visitor.account })} onClose={() => setPanel(null)} />}
          {feeding && <FeedSheet petId={feeding.id} petName={feeding.name} onClose={() => setFeeding(null)} onFed={() => { tone(784, 0.3); setHello("Thank you!"); }} />}
          {game === "riddles" && <Riddles onClose={() => setGame(null)} onDone={() => { setGame(null); emit({ kind: "riddles" }); }} />}
          {game === "song" && <Song onClose={() => setGame(null)} onDone={() => { setGame(null); emit({ kind: "song" }); }} />}
          {photo && <PhotoMode api={api} pet={me?.name ?? null} phone={phone} onClose={closePhoto} />}
          {phone && !narrating && !game ? (
            <>
              <div ref={stick} className="wd-stick" onPointerDown={(e) => { stickId.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); stickMove(e); }} onPointerMove={stickMove} onPointerUp={stickEnd} onPointerCancel={stickEnd}><div ref={knob} className="wd-knob" /></div>
              {!state.flying && <button className="wd-jump" onPointerDown={() => api.current?.jump()} aria-label="Jump">⤒</button>}
            </>
          ) : !phone && !narrating && !game && (
            <p className="wd-keys">{state.flying ? "W and S to climb and dive · A and D to turn · Shift to go faster · E for piers and landing" : state.sailing ? "Shift to go faster · drag to look" : state.driving ? "W and S to drive · A and D to steer · Shift to go faster · E to hop out" : "WASD to walk · Shift to run · Space to jump · drag to look · E to interact"}{live === "on" ? " · hold T to talk" : ""}</p>
          )}
          {narrating && (
            <button className="wd-say-box" onClick={next}>
              <span className="wd-bars" aria-hidden />
              {say[0].title && <span className="wd-title">{say[0].title}</span>}
              <span className="wd-sub"><b>{say[0].who ?? me?.name}</b>{say[0].text}{say[0].tag && <em>{say[0].tag}</em>}<small>{phone ? "Tap" : "Press E"} to go on</small></span>
            </button>
          )}
          {debug && !narrating && <div className="wd-looks">{(Object.keys(LOOKS) as LookId[]).map((l) => <a key={l} className={`wd-chip${l === look.id ? " on" : ""}`} href={`?look=${l}&debug=1`}>{LOOKS[l].name}</a>)}</div>}
        </>
      )}
    </main>
  );
}
