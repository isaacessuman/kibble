import { LAP, ROAD_HW, TRACK, VERGE, besideTrack, placeOn, trackAt } from "./track";

/* The Kibble Grand Prix: a go-kart race round Kartwheel Cay, as plain numbers. Nothing of three.js or the page in
   here: the engine draws what this says (lib/world/engine.ts) and a test drives whole races through it with nobody
   at the wheel (race.test.ts).
   How it drives is the genre's own grammar, with our own numbers and our own items:
   - a kart turns in a circle that widens with speed, so the hairpin can't be taken flat out without a drift;
   - holding the drift button through a bend slides the kart round a tighter circle and charges a boost in three
     stages (blue, orange, pink sparks), paid out when the button is let go;
   - the road is quick, the sand beside it slower, the grass slow; a boost carries a kart over grass, which is what
     makes a short cut a gamble;
   - treat boxes hand out an item weighted by place: the leaders get things to defend with, the back gets speed;
   - the house pets drive the same kart by the same rules. They are held to a pace a little under the player's top
     speed and eased back when far ahead, never sped up past it: catching up is done by driving, not by magic.
   Other players can be in it too, each driving their own kart on their own machine. Here they are "remote": this
   machine only draws them where they last said they were (and a little on from there). The player who called the
   race (the host) drives the house pets for everyone and says when it is over; a guest's machine takes its word
   for both. Nobody's machine decides whether somebody else's kart was hit: each says so for its own. */

export type ItemId = "zoomies" | "yarn" | "puddle" | "bubble" | "rocket";
export const ITEMS: Record<ItemId, { name: string; icon: string; tip: string }> = {
  zoomies: { name: "Zoomies", icon: "⚡", tip: "A burst of speed" },
  yarn: { name: "Yarn ball", icon: "🧶", tip: "Rolls up the road and spins the first kart it meets" },
  puddle: { name: "Puddle", icon: "💧", tip: "Left behind you: whoever drives through it spins" },
  bubble: { name: "Bubble", icon: "🫧", tip: "Shrugs off the next thing that hits you" },
  rocket: { name: "Rocket bone", icon: "🦴", tip: "A long burst of speed, over grass and all" },
};
export type Level = 0 | 1 | 2;
export const LEVELS = [{ name: "Easy", note: "A gentle pace to learn the track" }, { name: "Quick", note: "A proper race" }, { name: "Fierce", note: "They drift every bend" }] as const;

// ---- the kart
export const TOP = 22;                 // metres a second flat out on the road
const ACCEL = 13, BRAKE = 26, COAST = 5, REVERSE = 6;
const SAND = 0.8, GRASS = 0.46;        // how much of its top speed a kart keeps off the road
const turnRadius = (v: number) => 4.5 + 13.5 * Math.min(1.3, Math.abs(v) / TOP) ** 1.3; // 4.5 m at a crawl, 18 m flat out: wider than the hairpin
const DRIFT_MIN = 9, DRIFT_TIGHT = 0.62; // a drift needs this much speed, and turns in this much tighter (11 m flat out: the hairpin, just)
/** Seconds of committed drifting for each stage of boost, how long each boost lasts, and how hard it pushes. */
export const STAGES = [0.75, 1.6, 2.5], STAGE_BOOST = [0.7, 1.4, 2.3], BOOST = 1.24, BIG_BOOST = 1.36;
const SPIN = 1.05;                     // seconds out of control after a hit: long enough to sting, short enough to shrug off
const RESCUE = 1.3;                    // seconds to be lifted back onto the road
const LOST_AT = ROAD_HW + VERGE + 10;  // this far from the road, a kart is set back on it

// ---- what lies on the track
/** Rows of treat boxes: how far round, and each box's place across the road. */
export const BOX_ROWS = [78, 204, 318].flatMap((d) => [-4.2, -1.4, 1.4, 4.2].map((off) => ({ d, off })));
/** Boost pads: flat arrows on the road that fire a kart forward. */
export const PADS = [{ d: 148, off: 3.2 }, { d: 258, off: -1 }, { d: 372, off: 2.6 }];
const BOX_BACK = 2.6;                  // seconds before a taken box is back
/** Tyre walls stand along the outside of every real bend, just past the sand: a kart that runs wide scrapes along
    one instead of sailing off over the grass. And along both sides of the start straight, where the grandstand is on
    one side and the shore close on the other. For each step of the track: 0 none, 1 on the right, 2 on the left, 3 both. */
export const WALL_OFF = ROAD_HW + VERGE + 1;
export const WALLS = Uint8Array.from(TRACK, (s, i) => { let big = 0; for (let k = -9; k <= 9; k++) { const t = TRACK[(i + k + TRACK.length) % TRACK.length].turn; if (Math.abs(t) > Math.abs(big)) big = t; } return (Math.abs(big) > 1 / 44 ? (big > 0 ? 2 : 1) : 0) | (s.d > LAP - 48 || s.d < 27 ? 3 : 0); });
const KART_HALF = 0.95;

export type Input = { steer: number; gas: boolean; brake: boolean; drift: boolean; use: boolean };
export type Entrant = { id: string; name: string; you?: boolean; /** driven on another machine (another player, or for a guest the host's house pets) */ remote?: boolean };
/** What one machine tells the others about a kart it drives, a dozen times a second. */
export type KartState = { x: number; z: number; h: number; v: number; drift: number; stage: number; boost: boolean; spin: boolean; bubble: boolean; rescue: boolean; lap: number; d: number };
export type Racer = {
  id: string; name: string; you: boolean; /** its place on the grid, the same on every machine in the race */ slot: number; remote: boolean; /** a remote kart's last word, and when it came */ net: (KartState & { at: number }) | null; /** a player who went away before the end: not waited for, and no time */ left: boolean;
  x: number; z: number; h: number; v: number;
  /** which way it is sliding (0 not drifting, 1 right, -1 left), how long it has been charged, and the stage reached */
  drift: number; charge: number; stage: number; hop: number;
  boost: number; boostK: number; spin: number; /** just been hit: nothing else can hit it for a moment */ safe: number; bubble: number; rescue: number; draft: number; /** against a tyre wall this frame */ scrape: boolean;
  item: ItemId | null; rolling: number; uses: number;
  /** the nearest step of the track, metres round this lap, laps done (-1 on the grid) and both together */
  i: number; d: number; lap: number; total: number; off: number;
  place: number; time: number | null; lapStart: number; bestLap: number | null; lastLap: number | null;
  wrong: number; lost: number; surface: 0 | 1 | 2; /** the furthest lap it has reached (a kart that rolls back over the line and forward again hasn't done a lap) */ high: number;
  // a house pet's own way of driving
  pace: number; base: number; lane: number; laneT: number; mood: number; think: number; nerve: number; startAt: number; gasAt: number | null;
};
export type Hazard = { /** the same number on every machine: the slot of whoever made it, then a count */ id: number; kind: "puddle" | "yarn"; x: number; z: number; d: number; off: number; life: number; by: string };
export type RaceEvent =
  | { k: "count"; n: number } | { k: "go" } | { k: "start"; who: string; ok: boolean } | { k: "lap"; who: string; lap: number; time: number; best: boolean } | { k: "final"; who: string }
  | { k: "got"; who: string; item: ItemId } | { k: "use"; who: string; item: ItemId } | { k: "hit"; who: string; by: string; with: "yarn" | "puddle" } | { k: "pop"; who: string }
  | { k: "boost"; who: string; stage: number } | { k: "pad"; who: string } | { k: "rescue"; who: string } | { k: "finish"; who: string; place: number; time: number } | { k: "over" }
  // for the other machines in a live race: something left on the road by a kart driven here, and something on the road used up by one
  | { k: "haz"; id: number; kind: "puddle" | "yarn"; d: number; off: number; by: number } | { k: "hazgone"; id: number; who: string; by: string };
export type Race = {
  racers: Racer[]; laps: number; level: Level; assist: boolean;
  /** seconds since the lights went green; negative while they count down */
  t: number; state: "count" | "run" | "done"; over: number; /** when the first kart came home */ first: number | null;
  boxes: number[]; hazards: Hazard[]; events: RaceEvent[]; rnd: () => number;
  /** seconds since the race was made (the lights' count included): what a remote kart's last word is timed by */ clock: number; /** not the host's machine: the host says when it is over */ guest: boolean; made: number;
  /** the numbers of everything other machines' karts have left on the road, and when each last did */ seen: Set<number>; lastHaz: number[];
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** A time to the thousandth of a second: what is sent between machines, so every machine shows the same figure. */
const ms = (t: number) => Math.round(t * 1000) / 1000;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const hyp = (x: number, z: number) => Math.sqrt(x * x + z * z);
const mulberry = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** How far apart two places on the lap are, the short way round, signed (b ahead of a is positive). */
const ahead = (a: number, b: number) => { const d = (((b - a) % LAP) + LAP) % LAP; return d > LAP / 2 ? d - LAP : d; };

/** The grid: two abreast behind the line, the quickest house pets at the front and the player in the middle of it. */
export const gridSpot = (k: number) => besideTrack(LAP - 5 - Math.floor(k / 2) * 5.2 - (k % 2) * 2.2, k % 2 ? 2.6 : -2.6);

/** `grid`: the entrants are already in grid order (a live race, where every machine must line them up the same way);
    otherwise the house pets are lined up quickest first with the player put in the middle. */
export function createRace(o: { entrants: Entrant[]; laps: number; level: Level; assist: boolean; seed: number; grid?: boolean; guest?: boolean }): Race {
  const rnd = mulberry(o.seed), pets = o.entrants.filter((e) => !e.you), me = o.entrants.filter((e) => e.you), mid = Math.floor(pets.length / 2);
  const order = o.grid ? o.entrants : [...pets.slice(0, mid), ...me, ...pets.slice(mid)], house = order.filter((e) => !e.you && !e.remote);
  const racers: Racer[] = order.map((e, k) => {
    const g = gridSpot(k), p = placeOn(g.x, g.z)!, base = paceOf(o.level, Math.max(0, house.indexOf(e)), house.length);
    return {
      id: e.id, name: e.name, you: !!e.you, slot: k, remote: !!e.remote, net: null, left: false, x: g.x, z: g.z, h: g.h, v: 0, drift: 0, charge: 0, stage: 0, hop: 0, boost: 0, boostK: 1, spin: 0, safe: 0, bubble: 0, rescue: 0, draft: 0, scrape: false,
      item: null, rolling: 0, uses: 0, i: p.i, d: p.d, lap: -1, high: -1, total: p.d - LAP, off: p.off, place: k + 1, time: null, lapStart: 0, bestLap: null, lastLap: null, wrong: 0, lost: 0, surface: 0,
      pace: base, base, lane: (rnd() - 0.5) * 6, laneT: 2 + rnd() * 4, mood: rnd() * 6.28, think: 0, nerve: 0.5 + rnd() * 0.5,
      // some get a flying start (more of them on the harder levels), the rest are a blink late; none stalls
      startAt: rnd() < [0.15, 0.45, 0.8][o.level] ? -0.6 : -0.02 - rnd() * 0.1, gasAt: null,
    };
  });
  return { racers, laps: o.laps, level: o.level, assist: o.assist, t: -3.6, state: "count", over: 0, first: null, boxes: BOX_ROWS.map(() => 0), hazards: [], events: [], rnd, clock: 0, guest: !!o.guest, made: 0, seen: new Set(), lastHaz: [] };
}

/** A house pet's pace as a share of the player's top speed: the quickest of them a touch under the level's pace, the
    slowest a few hundredths under that. A spread, not a line. */
const paceOf = (level: Level, k: number, n: number) => [0.875, 0.94, 0.985][level] - (n > 1 ? (k / (n - 1)) * 0.045 : 0);

/** Which item a box gives: by how far down the field the kart is (0 leading, 1 last). */
export function rollItem(back: number, r: number): ItemId {
  const rows: Array<[number, Array<[ItemId, number]>]> = [
    [0.12, [["puddle", 42], ["bubble", 30], ["yarn", 20], ["zoomies", 8]]],
    [0.5, [["yarn", 34], ["zoomies", 28], ["puddle", 20], ["bubble", 18]]],
    [0.85, [["zoomies", 44], ["yarn", 28], ["rocket", 16], ["bubble", 12]]],
    [2, [["zoomies", 42], ["rocket", 42], ["yarn", 16]]],
  ];
  const row = rows.find(([upTo]) => back <= upTo)![1], sum = row.reduce((a, [, w]) => a + w, 0); let x = r * sum;
  for (const [id, w] of row) { if ((x -= w) < 0) return id; }
  return row[0][0];
}

const NONE: Input = { steer: 0, gas: false, brake: false, drift: false, use: false };
/** One step of the race. `you` is what the player's hands are doing. */
export function stepRace(R: Race, dt: number, you: Input) {
  if (dt <= 0) return;
  const was = R.t; R.t += dt; R.clock += dt;
  if (R.state === "count") {
    for (const n of [3, 2, 1]) if (was < -n && R.t >= -n) R.events.push({ k: "count", n });
    // the start: gas pressed in the last beat before green is a flying start; held from too early, a stall
    for (const r of R.racers) { if (r.remote) continue; const gas = r.you ? you.gas : R.t >= r.startAt; if (gas && r.gasAt === null) r.gasAt = R.t; if (!gas) r.gasAt = null; }
    if (R.t < 0) { for (const r of R.racers) if (r.remote) stepRemote(R, r, dt); return; }
    R.state = "run"; R.events.push({ k: "go" });
    for (const r of R.racers) {
      if (r.remote) continue;
      const at = r.gasAt, fly = at !== null && at >= -0.95 && at <= -0.2, early = at !== null && at < -1.6;
      if (fly) { r.boost = 1.1; r.boostK = BOOST; r.v = TOP * 0.55; } else if (early) r.spin = 0.45;
      if (r.you) R.events.push({ k: "start", who: r.id, ok: fly });
      r.lapStart = 0;
    }
    dt = R.t;
  }
  const player = R.racers.find((r) => r.you), live = R.racers.some((r) => r.remote && !R.guest), done = !R.racers.some((r) => (r.you || (r.remote && !R.guest)) && r.time === null && !r.left);
  // it is over a few seconds after the player is home (every player, in a live race), or half a minute after the
  // winner if they never get there. A guest's machine waits to be told, and gives up waiting after a long while.
  if (R.state === "run" && !R.guest && done) { R.over += dt; if (R.over > (live ? 4 : 8) || R.racers.every((r) => r.time !== null)) finishAll(R); }
  if (R.state === "run" && R.first !== null && R.t - R.first > (R.guest ? 50 : 30)) finishAll(R);
  if (you.use && player) useItem(R, player);
  // (the house pets pace themselves against the leading player still racing: in a live race that may be a guest)
  let pacer = player; for (const r of R.racers) if ((r.you || r.remote) && !r.left && r.time === null && (!pacer || pacer.time !== null || r.total > pacer.total)) pacer = r;
  for (const r of R.racers) { if (r.remote) stepRemote(R, r, dt); else stepRacer(R, r, dt, r.you && r.time === null ? (R.assist ? assisted(r, you) : you) : drive(R, r, pacer, dt)); }
  bump(R, dt); things(R, dt); places(R);
}

/** The racers who haven't crossed the line are given the time their pace so far would have brought them home in. */
function finishAll(R: Race) {
  if (R.state === "done") return;
  const need = R.laps * LAP;
  for (const r of R.racers) if (r.time === null && !r.left) { const pace = Math.max(6, (r.total + 25) / Math.max(1, R.t)); r.time = ms(R.t + Math.max(0.2, (need - r.total) / pace)); }
  places(R); R.state = "done"; R.events.push({ k: "over" });
}

/** A kart driven on another machine: where its last word put it, carried on at the speed and heading it gave, and
    eased towards rather than jumped to, so a late or lost word shows as a glide and not a twitch. */
function stepRemote(R: Race, r: Racer, dt: number) {
  const n = r.net; if (!n) return;
  // (its word was about a tenth of a second on the way, and the easing itself trails by about as much again: both are allowed for)
  const age = Math.min(0.42, R.clock - n.at + 0.09 + 1 / 13), px = n.x + Math.sin(n.h) * n.v * age, pz = n.z + Math.cos(n.h) * n.v * age, far = hyp(px - r.x, pz - r.z), k = far > 14 ? 1 : 1 - Math.exp(-dt * 13);
  r.x += (px - r.x) * k; r.z += (pz - r.z) * k; r.h = wrap(r.h + wrap(n.h - r.h) * (far > 14 ? 1 : 1 - Math.exp(-dt * 11))); r.v = n.v;
  if (n.drift && !r.drift) r.hop = 0.26; r.hop = Math.max(0, r.hop - dt);
  r.drift = n.drift; r.stage = n.stage; r.boost = n.boost ? 0.3 : 0; r.bubble = n.bubble ? 1 : 0;
  r.spin = n.spin ? (r.spin > 0.06 ? r.spin - dt : SPIN) : 0; r.rescue = n.rescue ? (r.rescue > 0.06 ? r.rescue - dt : RESCUE) : 0;
  // how far round it is, read off where it is drawn (which is a little on from its last word), so the places and the
  // gaps are those of the karts on the screen: over the line a moment before its own word says so, if need be
  const p = placeOn(r.x, r.z, r.i);
  if (p && Math.abs(ahead(n.d, p.d)) < 30) { r.i = p.i; r.off = p.off; r.d = p.d; r.lap = n.lap + (n.d > LAP * 0.75 && p.d < LAP * 0.25 ? 1 : n.d < LAP * 0.25 && p.d > LAP * 0.75 ? -1 : 0); r.surface = Math.abs(p.off) <= ROAD_HW ? 0 : Math.abs(p.off) <= ROAD_HW + VERGE ? 1 : 2; }
  else { r.lap = n.lap; r.d = n.d; }
  if (r.time === null) r.total = r.lap * LAP + r.d;
}
/** What this machine tells the others about a kart it drives. */
export const kartState = (r: Racer): KartState => ({ x: r.x, z: r.z, h: r.h, v: r.v, drift: r.drift, stage: r.stage, boost: r.boost > 0, spin: r.spin > 0, bubble: r.bubble > 0, rescue: r.rescue > 0, lap: r.lap, d: r.d });
/** A remote kart's word arrives. (Only for a kart that is remote here: nobody else moves a kart this machine drives.)
    Still listened to once it is home, so it is seen rolling on round the track and not parked on the line. */
export function setRemote(R: Race, slot: number, s: KartState) { const r = R.racers[slot]; if (!r?.remote || r.left) return; if (!r.net) { r.x = s.x; r.z = s.z; r.h = s.h; } r.net = { ...s, at: R.clock }; }
/** A remote kart says it is home, and in what time by its own clock. Believed only if this machine has seen it
    about to be: the race on, the kart on its last lap and most of the way round it (or over the line). And its time
    is taken only if it is near this machine's own clock: a machine that stalled (a hidden tab, a slow phone) has a
    clock that stopped with it, and one that lies can say anything. Otherwise the time is this machine's own. */
export function remoteFinished(R: Race, slot: number, time: number) {
  const r = R.racers[slot]; if (!r?.remote || r.left || r.time !== null || R.state !== "run" || R.t < 8) return;
  if (!(r.lap >= R.laps || (r.lap === R.laps - 1 && r.d > LAP * 0.55))) return;
  r.time = ms(Math.abs(time - R.t) <= 2.5 ? time : R.t); r.total = R.laps * LAP; R.first ??= R.t; places(R);
}
/** The host's word that it is over, with everyone's time (by slot). A guest's machine takes it as the result. */
export function closeRace(R: Race, times: Array<number | null>) {
  if (R.state === "done") return;
  // (its table is the result for everyone, this player's own row included: a finish that crossed the host's last word
  // must not leave two machines showing two results)
  R.racers.forEach((r, i) => { const t = times[i]; if (t != null && t > 0) { r.time = t; r.left = false; } else if (!r.you || r.time === null) { r.left = true; r.time = null; } });
  finishAll(R);
}
/** Something another machine's kart left on the road, and something on the road another machine's kart used up. */
/* Believed only as far as a real kart could do it: left where that kart is (a puddle just behind it, yarn just ahead),
   on the road, with a number of its own that hasn't been used before, no more often than a kart can pick treats up,
   and never more than a few of one kart's lying about at once. */
export function addHazard(R: Race, h: { id: number; kind: "puddle" | "yarn"; d: number; off: number; by: number }) {
  const r = R.racers[h.by]; if (!r?.remote || r.left || R.state !== "run" || Math.floor(h.id / 1000) !== h.by || R.seen.has(h.id)) return;
  const gap = ahead(r.d, h.d); if (gap < -12 || gap > 14 || Math.abs(h.off - r.off) > 4.5 || Math.abs(h.off) > ROAD_HW + VERGE) return;
  if (R.clock - (R.lastHaz[h.by] ?? -9) < 1 || R.hazards.filter((q) => q.by === r.id).length >= 5) return;
  R.seen.add(h.id); R.lastHaz[h.by] = R.clock;
  const q = besideTrack(h.d, h.off); R.hazards.push({ id: h.id, kind: h.kind, x: q.x, z: q.z, d: ((h.d % LAP) + LAP) % LAP, off: h.off, life: h.kind === "yarn" ? 3.2 : 25, by: r.id });
}
/** Used up by a remote kart: only one that is there to have driven through it. */
export function dropHazard(R: Race, id: number, slot: number) { const r = R.racers[slot], h = R.hazards.find((q) => q.id === id); if (!r?.remote || !h || hyp(r.x - h.x, r.z - h.z) > 9) return; R.hazards = R.hazards.filter((q) => q !== h); }
/** A player went away before the end: their kart stops where it is, and nobody waits for it. */
export function remoteLeft(R: Race, slot: number) { const r = R.racers[slot]; if (!r?.remote || r.time !== null) return; r.left = true; r.net = r.net ? { ...r.net, v: 0, drift: 0, boost: false } : null; }

function stepRacer(R: Race, r: Racer, dt: number, inp: Input) {
  if (r.rescue > 0) { r.rescue -= dt; r.v = 0; if (r.rescue <= 0) r.spin = 0; return; }
  const finished = r.time !== null;
  r.hop = Math.max(0, r.hop - dt); r.bubble = Math.max(0, r.bubble - dt); r.safe = Math.max(0, r.safe - dt); r.scrape = false;
  let steer = clamp(inp.steer, -1, 1), gas = inp.gas, brake = inp.brake; const wantDrift = inp.drift && !finished;
  if (r.spin > 0) { r.spin -= dt; steer = 0; gas = false; brake = false; r.drift = 0; r.charge = 0; r.stage = 0; }
  // ---- drifting: begins with a hop while steering at speed, holds its side until the button is let go
  if (r.spin <= 0) {
    if (wantDrift && !r.drift && Math.abs(steer) > 0.25 && r.v > DRIFT_MIN && r.surface < 2) { r.drift = Math.sign(steer); r.charge = 0; r.stage = 0; r.hop = 0.26; }
    if (r.drift && (!wantDrift || r.v < DRIFT_MIN * 0.75 || r.surface === 2)) {
      if (r.stage > 0 && !wantDrift) { r.boostK = r.boost > 0 ? Math.max(r.boostK, BOOST) : BOOST; r.boost = Math.max(r.boost, STAGE_BOOST[r.stage - 1]); R.events.push({ k: "boost", who: r.id, stage: r.stage }); }
      r.drift = 0; r.charge = 0; r.stage = 0;
    }
    if (r.drift) {
      // steering into the slide charges it faster than holding it out wide
      const into = steer * r.drift, top = R.assist && r.you ? 2 : 3;
      r.charge += dt * (0.45 + 0.55 * clamp(into, 0, 1));
      const st = r.charge >= STAGES[2] ? 3 : r.charge >= STAGES[1] ? 2 : r.charge >= STAGES[0] ? 1 : 0; r.stage = Math.min(st, top);
      steer = r.drift * (0.55 + 0.45 * into); // full lock into it to nearly straight against it: it never turns the other way
    }
  }
  // ---- how fast
  const here = Math.abs(r.off); r.surface = here <= ROAD_HW ? 0 : here <= ROAD_HW + VERGE ? 1 : 2;
  r.boost = Math.max(0, r.boost - dt);
  const boosting = r.boost > 0, ground = r.surface === 0 ? 1 : r.surface === 1 ? SAND : GRASS;
  // a boost keeps most of its speed over sand and grass (the rocket bone all of it): that is what a short cut costs
  const grip = boosting ? (r.boostK > BIG_BOOST ? 1 : Math.max(ground, 0.86)) : ground;
  const top = TOP * (r.you ? 1 : r.pace) * (boosting ? r.boostK : 1) * grip * (1 + r.draft * 0.07) * (r.drift ? 0.97 : 1);
  if (finished) r.v += (TOP * 0.45 - r.v) * Math.min(1, dt * 1.2);
  else if (gas && !brake) r.v += r.v < top ? Math.min(top - r.v, ACCEL * (boosting ? 2.2 : 1) * (1 - 0.55 * clamp(r.v / top, 0, 1)) * dt) : -Math.min(r.v - top, (r.surface ? 22 : 9) * dt);
  else if (brake) r.v = r.v > 0.5 ? Math.max(0, r.v - BRAKE * dt) : Math.max(-REVERSE, r.v - ACCEL * 0.6 * dt);
  else r.v -= Math.sign(r.v) * Math.min(Math.abs(r.v), (COAST + (r.surface ? 8 : 0)) * dt);
  if (r.spin > 0) r.v -= Math.sign(r.v) * Math.min(Math.abs(r.v), 16 * dt);
  // ---- which way
  const R0 = turnRadius(r.v) * (r.drift ? DRIFT_TIGHT : 1);
  r.h = wrap(r.h - steer * (r.v / R0) * dt);
  r.x += Math.sin(r.h) * r.v * dt; r.z += Math.cos(r.h) * r.v * dt;
  // ---- where that is on the track
  const p = placeOn(r.x, r.z, r.i), jump = p ? Math.abs(ahead(TRACK[r.i].d, TRACK[p.i].d)) : 999;
  if (!p || jump > 34 || Math.abs(p.off) > LOST_AT) { r.lost += dt; if (r.lost > (p && jump <= 34 ? 0.9 : 0.35)) rescue(R, r); }
  else {
    r.lost = 0;
    // a tyre wall on the outside of the bend: the kart is held to it and scrapes along, keeping most of its speed
    const side = p.off > 0 ? 1 : -1, out = WALLS[p.i] & (side > 0 ? 1 : 2) ? p.off * side - (WALL_OFF - KART_HALF) : 0;
    if (out > 0) {
      const s = TRACK[p.i]; r.x += s.tz * out * side; r.z -= s.tx * out * side; p.off -= out * side;
      const along = Math.atan2(s.tx, s.tz), d = wrap(along - r.h); r.h = wrap(r.h + d * Math.min(1, dt * 5)); r.v *= 1 - Math.min(0.5, dt * 1.6); r.scrape = true;
      if (r.drift) { r.drift = 0; r.charge = 0; r.stage = 0; }
    }
    const before = r.d; r.i = p.i; r.d = p.d; r.off = p.off;
    if (before > LAP * 0.75 && p.d < LAP * 0.25) crossed(R, r); else if (before < LAP * 0.25 && p.d > LAP * 0.75) r.lap--;
    r.total = r.lap * LAP + r.d;
    const s = trackAt(r.d), along = Math.sin(r.h) * s.tx + Math.cos(r.h) * s.tz;
    r.wrong = along < -0.45 && r.v > 3 ? r.wrong + dt : 0;
  }
}

function crossed(R: Race, r: Racer) {
  r.lap++;
  if (r.lap <= r.high) return; r.high = r.lap;
  // (the first lap is timed from the green light, the rest from the line)
  if (r.lap > 0) { const lapTime = R.t - r.lapStart, best = r.bestLap === null || lapTime < r.bestLap; r.lastLap = lapTime; if (best) r.bestLap = lapTime; if (r.time === null) R.events.push({ k: "lap", who: r.id, lap: r.lap, time: lapTime, best }); r.lapStart = R.t; }
  if (r.time !== null) return;
  if (r.lap >= R.laps) { r.time = ms(R.t); R.first ??= R.t; places(R); R.events.push({ k: "finish", who: r.id, place: r.place, time: r.time }); }
  else if (r.lap === R.laps - 1 && R.laps > 1) R.events.push({ k: "final", who: r.id });
}

function rescue(R: Race, r: Racer) {
  const back = besideTrack(TRACK[r.i].d, 0);
  r.x = back.x; r.z = back.z; r.h = back.h; r.v = 0; r.drift = 0; r.charge = 0; r.stage = 0; r.boost = 0; r.spin = 0; r.lost = 0; r.off = 0; r.d = TRACK[r.i].d; r.rescue = RESCUE; r.wrong = 0;
  R.events.push({ k: "rescue", who: r.id });
}

/** Karts shoulder each other aside rather than stop dead: half the overlap each, and a little speed lost. */
function bump(R: Race, dt: number) {
  const L = R.racers;
  for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) {
    const p = L[a], q = L[b]; if (p.rescue > 0 || q.rescue > 0 || (p.remote && q.remote)) continue;
    const dx = q.x - p.x, dz = q.z - p.z, d = hyp(dx, dz), min = 1.9;
    if (d >= min || d < 1e-4) continue;
    // (a remote kart isn't moved from here: only the one this machine drives gives way, so contact with another
    // player is soft, the two machines never having quite the same idea of where the other is)
    const push = (min - d) / 2, nx = dx / d, nz = dz / d;
    if (!p.remote) { p.x -= nx * push; p.z -= nz * push; if (R.state === "run") p.v *= 0.985; }
    if (!q.remote) { q.x += nx * push; q.z += nz * push; if (R.state === "run") q.v *= 0.985; }
  }
  // slipstream: tucked in close behind another kart for a moment, the air is easier
  for (const r of L) {
    let tow = false;
    if (r.v > TOP * 0.6) for (const o of L) { if (o === r || o.v < TOP * 0.5) continue; const dx = o.x - r.x, dz = o.z - r.z, d = hyp(dx, dz); if (d > 2.5 && d < 11 && (dx * Math.sin(r.h) + dz * Math.cos(r.h)) / d > 0.94) { tow = true; break; } }
    r.draft = clamp(r.draft + (tow ? 0.9 : -1.6) * dt, 0, 1);
  }
}

function hit(R: Race, r: Racer, by: string, w: "yarn" | "puddle") {
  if (r.rescue > 0 || r.time !== null) return false;
  if (r.bubble > 0) { r.bubble = 0; R.events.push({ k: "pop", who: r.id }); return true; }
  if (r.spin > 0 || r.safe > 0) return true;
  r.spin = w === "puddle" ? SPIN * 0.85 : SPIN; r.safe = r.spin + 2; r.boost = 0; r.drift = 0; r.charge = 0; r.stage = 0;
  R.events.push({ k: "hit", who: r.id, by, with: w }); return true;
}

/** Boxes, pads, puddles and rolling yarn. */
function things(R: Race, dt: number) {
  for (let k = 0; k < R.boxes.length; k++) if (R.boxes[k] > 0) R.boxes[k] = Math.max(0, R.boxes[k] - dt);
  if (R.state !== "run") return;
  const n = R.racers.length;
  for (const r of R.racers) {
    if (r.time !== null || r.rescue > 0) continue;
    if (r.remote) continue; // (a remote kart's treats are its own machine's business)
    // a box, if it has nothing in hand
    for (let k = 0; k < BOX_ROWS.length; k++) {
      const b = BOX_ROWS[k]; if (R.boxes[k] > 0 || Math.abs(ahead(b.d, r.d)) > 1.7 || Math.abs(b.off - r.off) > 1.5) continue;
      R.boxes[k] = BOX_BACK; if (!r.item && r.rolling <= 0) r.rolling = 1.1;
    }
    if (r.rolling > 0) { r.rolling -= dt; if (r.rolling <= 0) { r.item = rollItem(n > 1 ? (r.place - 1) / (n - 1) : 0.5, R.rnd()); r.uses = 1; R.events.push({ k: "got", who: r.id, item: r.item }); } }
    for (const p of PADS) if (Math.abs(ahead(p.d, r.d)) < 2.4 && Math.abs(p.off - r.off) < 2 && !(r.boost > 0.9 && r.boostK >= BIG_BOOST)) { r.boostK = r.boost > 0 ? Math.max(r.boostK, BIG_BOOST) : BIG_BOOST; r.boost = Math.max(r.boost, 1.0); r.v = Math.max(r.v, TOP * 1.12); R.events.push({ k: "pad", who: r.id }); }
  }
  for (const h of R.hazards) {
    h.life -= dt;
    if (h.kind === "yarn") { h.d = (h.d + 40 * dt) % LAP; h.off *= 1 - Math.min(1, dt * 0.6); const q = besideTrack(h.d, h.off); h.x = q.x; h.z = q.z; }
    // (only karts driven here are hit here; when one is, the other machines are told the thing is gone)
    for (const r of R.racers) { if (r.remote || (r.id === h.by && h.kind === "yarn")) continue; if (h.kind === "puddle" && r.id === h.by && h.life > 23.5) continue; if (hyp(r.x - h.x, r.z - h.z) < (h.kind === "yarn" ? 1.9 : 1.7) && hit(R, r, h.by, h.kind)) { h.life = 0; R.events.push({ k: "hazgone", id: h.id, who: r.id, by: h.by }); break; } }
  }
  R.hazards = R.hazards.filter((h) => h.life > 0);
}

/** Uses whatever is in hand. */
export function useItem(R: Race, r: Racer) {
  const it = r.item; if (!it || r.spin > 0 || r.rescue > 0 || R.state !== "run" || r.time !== null) return;
  r.item = null; R.events.push({ k: "use", who: r.id, item: it });
  if (it === "zoomies") { r.boostK = r.boost > 0 ? Math.max(r.boostK, BIG_BOOST) : BIG_BOOST; r.boost = Math.max(r.boost, 1.5); r.v = Math.max(r.v, TOP * 1.1); }
  else if (it === "rocket") { r.boost = 3.2; r.boostK = BIG_BOOST + 0.06; r.v = Math.max(r.v, TOP * 1.15); }
  else if (it === "bubble") r.bubble = 9;
  else if (it === "puddle" || it === "yarn") {
    const d = (r.d + (it === "yarn" ? 3 : -3) + LAP) % LAP, q = besideTrack(d, r.off), id = r.slot * 1000 + (R.made++ % 1000);
    R.hazards.push({ id, kind: it, x: q.x, z: q.z, d, off: r.off, life: it === "yarn" ? 3.2 : 25, by: r.id }); R.events.push({ k: "haz", id, kind: it, d, off: r.off, by: r.slot });
  }
}

/** Who is where: by laps and metres for those still racing, by the clock for those who are home. */
function places(R: Race) {
  const order = [...R.racers].sort((a, b) => (a.time !== null && b.time !== null ? a.time - b.time : a.time !== null ? -1 : b.time !== null ? 1 : b.total - a.total));
  order.forEach((r, k) => { r.place = k + 1; });
}

// ------------------------------------------------------------------ a house pet at the wheel
/* It looks a little way up the road and steers for a spot there, a lane of its own off the centre line, cutting in
   towards the inside of a bend. It lifts off when the bend ahead is tighter than the kart can turn at this speed, and
   on the better levels drifts the long bends for the boost, as a player learns to. */
function drive(R: Race, r: Racer, player: Racer | undefined, dt: number): Input {
  if (r.time !== null) return cruise(r); // home, and rolling on (the player's own kart too)
  if (r.you || R.state !== "run") return NONE;
  // its lane wanders, so the pack isn't a queue
  if ((r.laneT -= dt) <= 0) { r.laneT = 2.5 + R.rnd() * 5; r.lane = (R.rnd() - 0.5) * 7.5; }
  const look = 5 + r.v * 0.42, s1 = trackAt(r.d + look), s2 = trackAt(r.d + look * 2.2);
  // the bend coming: the tightest of the next stretch
  let tight = 0, sign = 0; for (let k = 1; k <= 6; k++) { const t = trackAt(r.d + (k * (8 + r.v * 0.9)) / 6).turn; if (Math.abs(t) > tight) { tight = Math.abs(t); sign = Math.sign(t); } }
  const inside = clamp(sign * tight * 70, -3.6, 3.6), aim = clamp(r.lane * (1 - Math.min(1, tight * 26)) + inside, -ROAD_HW + 1.6, ROAD_HW - 1.6);
  // round a puddle, or a slower kart dead ahead
  let dodge = 0;
  for (const h of R.hazards) if (h.kind === "puddle") { const a = ahead(r.d, h.d); if (a > 0 && a < 16 && Math.abs(h.off - r.off) < 2.2) dodge = h.off > r.off ? -2.6 : 2.6; }
  for (const o of R.racers) if (o !== r) { const a = ahead(r.d, o.d); if (a > 1 && a < 9 && Math.abs(o.off - r.off) < 1.9 && o.v < r.v + 1) dodge = o.off > r.off ? -2.4 : 2.4; }
  const q = besideTrack(s1.d, clamp(aim + dodge, -ROAD_HW + 1.2, ROAD_HW - 1.2)), want = Math.atan2(q.x - r.x, q.z - r.z), err = wrap(r.h - want);
  let steer = clamp(err * 2.6, -1, 1);
  // how fast the bend ahead can be taken: the speed at which this kart's own circle is as tight as the road's
  const drifts = R.level > 0 && r.nerve > (R.level === 2 ? 0.2 : 0.62), canR = (v: number) => turnRadius(v) * (drifts ? DRIFT_TIGHT * 1.08 : 1.02);
  let safe = TOP * 1.4; if (tight > 1e-4) { const need = 1 / tight + 2.5; safe = TOP * 1.4; for (let v = TOP * 1.4; v > 5; v -= 1) { safe = v; if (canR(v) <= need) break; } }
  const brake = r.v > safe + 2.5, gas = r.v <= safe + 0.4;
  // a drift through a long bend, let go as the road straightens
  const bendHere = trackAt(r.d + 3).turn, long = Math.abs(s2.turn) > 1 / 30 && Math.sign(s2.turn) === Math.sign(bendHere);
  let drift = false;
  if (drifts) drift = r.drift ? Math.abs(bendHere) > 1 / 34 && Math.sign(bendHere) === r.drift && !(r.stage >= (R.level === 2 ? 3 : 2) && Math.abs(s1.turn) < 1 / 26) : Math.abs(bendHere) > 1 / 24 && long && r.v > DRIFT_MIN + 2 && Math.abs(steer) > 0.25 && Math.sign(steer) === Math.sign(bendHere);
  if (r.drift) steer = clamp(err * 2.2, -1, 1);
  // what's in hand: speed on a straight, yarn at a kart ahead, a puddle for a kart behind, a bubble straight away
  r.think -= dt;
  if (r.item && r.think <= 0) {
    const straight = tight < 1 / 55; let go = false;
    if (r.item === "zoomies" || r.item === "rocket") go = straight && r.boost <= 0;
    else if (r.item === "bubble") go = true;
    else if (R.t < 8) go = false; // nothing thrown or dropped in the scramble off the line
    else if (r.item === "yarn") go = R.racers.some((o) => o !== r && ahead(r.d, o.d) > 4 && ahead(r.d, o.d) < 45 && Math.abs(o.off - r.off) < 3.5);
    else go = R.racers.some((o) => o !== r && ahead(o.d, r.d) > 2 && ahead(o.d, r.d) < 14) || R.rnd() < 0.004;
    if (go) { useItem(R, r); r.think = 0.6 + R.rnd() * 1.6; }
  } else if (!r.item) r.think = 0.5 + r.nerve;
  // ---- its pace against the player: eased back when well ahead, its own best when behind, and left alone at the
  // start and over the last fifth of the race, where the result should be the driving's
  if (player && player.time === null) {
    const gap = r.total - player.total, raced = clamp(player.total / (R.laps * LAP), 0, 1), on = R.t > 8 && raced < 0.8 ? 1 : 0;
    const ease = gap > 18 ? clamp((gap - 18) / 80, 0, 1) * 0.13 : 0, tired = 0.028 * Math.max(0, Math.sin(R.t / 7 + r.mood));
    r.pace = clamp(r.pace + (r.base - ease * on - tired - r.pace) * dt * 1.5, 0.7, 1);
  }
  return { steer, gas, brake, drift, use: false };
}
/** Home and rolling on round the track at an easy pace, so the finish line isn't a car park. */
function cruise(r: Racer): Input { const s = trackAt(r.d + 9), q = besideTrack(s.d, clamp(r.off, -4, 4)), err = wrap(r.h - Math.atan2(q.x - r.x, q.z - r.z)); return { steer: clamp(err * 2.4, -1, 1), gas: true, brake: false, drift: false, use: false }; }

/** With steering help on, the kart is nudged back towards the road when it strays onto the grass. */
export function assisted(r: Racer, inp: Input): Input {
  if (Math.abs(r.off) < ROAD_HW - 0.8) return inp;
  const s = trackAt(r.d + 6 + r.v * 0.3), q = besideTrack(s.d, clamp(r.off, -ROAD_HW + 2, ROAD_HW - 2)), err = wrap(r.h - Math.atan2(q.x - r.x, q.z - r.z)), k = clamp((Math.abs(r.off) - (ROAD_HW - 0.8)) / 3, 0, 1);
  return { ...inp, steer: clamp(inp.steer * (1 - k * 0.7) + clamp(err * 2.4, -1, 1) * k, -1, 1) };
}
