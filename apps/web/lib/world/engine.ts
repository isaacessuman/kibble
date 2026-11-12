import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { loadModel } from "@/components/pet3d/pet3d";
import { BASE_HUE_3D, paletteTint } from "@/lib/palette";
import { patchTint } from "@/lib/pet3d-tint";
import { buildItem, cleanWear } from "@/lib/pet3d-items";
import { outfitsOf, type Worn } from "@/lib/looks";
import { BOXES, DOORS, FOUNTAIN, KART_SPOTS, LANDMARKS, NOTICE, SOLIDS, SPAWN, TOWN_Y, VISITOR_SPOTS, WORLD_BOUNDS as B, heightAt, insideBox, islandName, pathMask, pushOut, walkable, type Doorway, type Landmark, hyp, hyp3 } from "./layout";
import { makeGround, makeSea, makeSky, paintMap } from "./terrain";
import { Kit, makeTown } from "./buildings";
import { makeLife } from "./life";
import { makeClouds, makeForest, makeGrowth, makeLamps, makeLowClouds, type Patch } from "./props";
import { LOOKS, type Look } from "./looks";
import { makeBoard, makeFireworks, type ArenaShow, type Palette } from "./show";
import { DOCKS, along, destinations, route, smooth, type Dock } from "./ferry";
import { alongRoute, routeFrom, routeTo, type Route } from "./route";
import { makeCircuit } from "./circuit";
import { TOP, STAGES, createRace, stepRace, type ItemId, type Level, type Race, type RaceEvent } from "./race";
import { PADDOCK } from "./track";
import { gpIn, gpOut, netIn, netOut, type GpMsg } from "./race-net";
import { BOAT_LEN, BOAT_PAINT, DECK, boatGeometry, makeBoat } from "./boat";
import { clay, setClayLevel } from "./clay";
import { BOOST, HANGARS, PLANE_PAINT, SEAT, eta, nearestHangar, parked, planeGeometry, setAuto, step as flyStep, takeOff, visit, type Flight, type Hangar } from "./plane";
import type { LandmarkId } from "./campaign";
import { roomSpots, type RoomLook, type RoomPlace } from "./rooms";
import { modelSpecies as species, ownModel, townModel } from "./models";

/* The 3D world: a third-person walk around Kibble Town. Raw three.js, everything but the pets made in code, all
   assets from this site. The React page around it (app/world) draws the buttons and panels; this file only says what
   the player is standing next to. */

export type WorldPet = { id: string; name: string; species: string; palette?: string | null; mood?: string; personality?: string; owner?: string | null; looks?: Worn; outfit?: string[]; form?: string | null; trait?: string | null };
export type WorldVisitor = { account: string; title: string; collection: string; media: string | null; line: string | null; contract?: string; tokenId?: string };
export type WorldPlayer = { id: string; pet: WorldPet };
export type Prompt = { kind: "dock"; dock: Dock; ready: boolean; plane: boolean | null } | { kind: "flight" } | { kind: "player"; player: WorldPlayer } | { kind: "door"; door: Doorway } | { kind: "pet"; pet: WorldPet } | { kind: "landmark"; landmark: Landmark } | { kind: "board" } | { kind: "visitor"; visitor: WorldVisitor } | { kind: "kart"; kart: number } | { kind: "driving" } | { kind: "race" };
/** How a race stands, for the page's dials: read a dozen times a second while one is on. */
export type RaceView = {
  state: "count" | "run" | "done"; /** seconds since the green light (negative while the lights count down) */ t: number; lap: number; laps: number; place: number; of: number;
  item: ItemId | null; rolling: boolean; /** the drift: on or not, the stage reached (0 to 3) and how far towards the next (0 to 1) */ drifting: boolean; stage: number; charge: number;
  boost: number; /** speed as a share of top speed */ speed: number; wrong: boolean; rescue: boolean; lastLap: number | null; bestLap: number | null; time: number | null;
  order: Array<{ id: string; name: string; you: boolean; place: number; time: number | null; lap: number; gap: number; /** its place on the grid */ slot: number; /** a player who went away before the end */ left: boolean }>;
  /** other players are driving in it */ live: boolean;
};
/** A race with other players at the wheel: the grid in the order every machine lines it up (who drives each kart:
    this player, the computer, or another player), whether this machine called the race (the host drives the house
    pets for everyone), the number the race draws its luck from, and the players in it (hidden as walkers meanwhile). */
export type LiveGrid = { grid: Array<{ pet: WorldPet; who: "you" | "house" | "remote" }>; host: boolean; seed: number; hide: string[] };
export type WorldState = { area: string; prompt: Prompt | null; sailing?: { to: string; left: number } | null; flying?: { to: string | null; left: number | null; alt: number } | null; inArena?: boolean; inRoom?: RoomPlace | null; /** in a go-kart */ driving?: boolean; /** in a race on Kartwheel Cay */ racing?: boolean };
export type WorldApi = {
  setJoy: (x: number, y: number) => void; jump: () => void; setSprint: (on: boolean) => void; act: () => void;
  drawMap: (g: CanvasRenderingContext2D, w: number, h: number) => void; dispose: () => void; pose: (x: number, z: number, yaw: number, pitch: number, dist: number, heading?: number) => void;
  /** for /town?debug only: the scene and camera, to look at one thing up close */
  peek: () => { scene: THREE.Scene; camera: THREE.PerspectiveCamera; passes: { bloom: { enabled: boolean }; ao: { enabled: boolean }; rays: { enabled: boolean } }; /** read the quality rung, or hold the town on one (for checking each by eye and by the clock) */ rung: (n?: number) => number; /** read how hard the last pass is sharpening, or set the most it may (0 none to 1), to judge it by eye */ sharp: (n?: number) => number };
  setObjective: (at: { x: number; z: number } | null) => void; setPickups: (spots: Array<{ x: number; z: number }>) => void; setLit: (ids: LandmarkId[]) => void; setEvening: (on: boolean, instant?: boolean) => void; setLamps: (on: boolean) => void; freeze: (on: boolean) => void; setVisitors: (list: WorldVisitor[]) => void;
  addPlayer: (p: WorldPlayer) => void; removePlayer: (id: string) => void; movePlayer: (id: string, x: number, z: number, heading: number, moving: boolean, air?: number | null, kart?: boolean) => void; setTalking: (ids: string[]) => void; playerSpot: (id: string) => { x: number; z: number } | null;
  teleport: (x: number, z: number) => void;
  /** Go-karts: hop out of the one being driven, and switch them off or on (off for a race on foot). */
  park: () => void; setKarts: (on: boolean) => void;
  /** The Kibble Grand Prix on Kartwheel Cay (lib/world/race.ts): line up against these pets; hold the drift; use what
      is in hand; read how it stands; leave (back to the paddock). */
  race: {
    start: (o: { rivals: WorldPet[]; laps: number; level: Level; assist: boolean; live?: LiveGrid }) => boolean; stop: () => void; view: () => RaceView | null; drift: (on: boolean) => void; item: () => void;
    /** A live race's talk with the other machines (lib/world/race-net.ts): this machine's karts to send; another's
        karts arriving (`may`: the slots that sender drives); a happening here as a message for the others; one of
        theirs arriving. */
    net: { out: () => Uint8Array<ArrayBuffer> | null; in: (u: Uint8Array, may: (slot: number) => boolean) => void; msg: (nonce: number, e: RaceEvent) => GpMsg | null; got: (m: GpMsg, may: (slot: number) => boolean, fromHost: boolean) => void };
  };
  /** The way to wherever the story (or `guideTo`) points: how far along the paths, and which way to turn from where the
      camera is looking (radians, left positive). `name` is set when the way was asked for with `guideTo`; `joined` is
      false when no path leads there (an island reached by boat or plane). */
  guide: () => { dist: number; turn: number; name: string | null; joined: boolean } | null;
  /** Point the way to the nearest go-kart, ferry pier or seaplane; null stops pointing. */
  guideTo: (what: "kart" | "ferry" | "plane" | null) => { name: string; dist: number } | null;
  /** Every ferry pier (and whether a seaplane lives there) and every go-kart, for the map. */
  /** Whether a way asked for with `guideTo` is still being shown (it ends by itself on arriving). */
  guiding: () => boolean;
  /** The piers and the karts, for the map. A kart's `sx`, `sz` is a spot to stand beside it. */
  travel: () => { docks: Array<{ id: string; name: string; x: number; z: number; plane: boolean }>; karts: Array<{ x: number; z: number; sx: number; sz: number }> };
  /** The ferry: where a boat from this dock can sail, and setting off with the player aboard. */
  destinations: (dockId: string) => Array<{ id: string; name: string }>; sail: (fromId: string, toId: string) => boolean;
  /** The seaplane: take off from this pier (flying it yourself, or to a pier on its own), steer to a pier mid-air or take back the stick, land at the nearest. */
  fly: (dockId: string, toId: string | null) => boolean; flyTo: (dockId: string | null) => void; land: () => boolean; airports: () => Array<{ id: string; name: string }>; callPet: (p: WorldPet, x: number, z: number) => void; mapImage: () => HTMLCanvasElement;
  stats: () => { fps: number; calls: number; tris: number; tier: number; /** drawn the phone's way: one level, straight to the screen */ phone: boolean; /** the rung of the quality ladder (0 best), the picture's pixel ratio, and what a frame costs in ms */ rung: number; ratio: number; cost: number; x: number; z: number; y: number; flying: boolean; sailing: boolean; driving: boolean; /** in a race on Kartwheel Cay */ racing: boolean; heading: number; moving: boolean };
  view: () => { x: number; z: number; heading: number; yaw: number; pitch: number; dist: number };
  resume: (s: { x: number; z: number; heading: number; yaw: number; pitch: number; dist: number }) => void;
  /** Fireworks over a place in town (something just happened there on chain). */
  celebrate: (at: CelebrateAt, palette: Palette, count?: number) => void;
  /** The arena's scoreboard and the two pets on its sand: a duel on now or the last one, or nothing. */
  setArenaShow: (show: ArenaShow | null, pets?: { a: WorldPet; b: WorldPet } | null) => void;
  /** Photo mode: the camera comes loose from the pet (drag to turn, wheel or pinch to zoom, WASD to move it) and
      the pet stays put. `aim` sets the camera (debug and the shots for the site). */
  photo: (on: boolean) => boolean; photoZoom: (k: number) => void; photoAim: (x: number, y: number, z: number, yaw: number, pitch: number, dist: number) => void;
  /** The picture as it is on screen now, at the canvas's full size. */
  snap: () => Promise<Blob | null>;
  /** Inside the arena: on the sand with the two duellists, walled in, out again through the gate (or leaveArena). */
  enterArena: () => boolean; leaveArena: () => void;
  /** A duellist's speech bubble (null clears it), and how it takes the verdict: a winner's hop, a loser's slump. */
  duelSay: (side: "a" | "b", text: string | null, tone?: "say" | "right" | "wrong") => void;
  duelMood: (side: "a" | "b", mood: "cheer" | "sad" | null) => void;
  /** A room (the Cup, the shelter, the market, Kibble Odds: lib/world/rooms.ts): walk in, the place's pets
      standing in it with their badge over them; out again through its door (or leaveRoom). */
  enterRoom: (place: RoomPlace, look: RoomLook) => boolean; leaveRoom: () => void;
  setRoomPets: (spots: Array<{ pet: WorldPet; badge: string; title: string }>) => void;
  /** a room pet's bubble and mood, by its place in the list */
  roomSay: (i: number, text: string | null, tone?: "say" | "right" | "wrong") => void;
  roomMood: (i: number, mood: "cheer" | "sad" | null) => void;
};
export type CelebrateAt = "arena" | "shelter" | "fountain" | "diner" | "market" | "workshop" | "trophy";
type Opts = { look: Look; cast: WorldPet[]; me: WorldPet; phone: boolean; onState: (s: WorldState) => void; onAct: (p: Prompt) => void; onProgress: (n: number) => void; onPickup?: (left: number) => void; onLost?: () => void; onRace?: (e: RaceEvent) => void };

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const dampAngle = (a: number, b: number, k: number, dt: number) => a + angle(b - a) * (1 - Math.exp(-k * dt));
const hashOf = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const BUILDING_TOP = 13;

/** Stands a model on the ground at a given height, centred. */
function fit(model: THREE.Object3D, height: number) {
  const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()), s = height / size.y;
  model.scale.setScalar(s); model.position.set(-c.x * s, -box.min.y * s, -c.z * s);
}

/** Every pet walks the world in its natural birth colour: shop dyes stay on its home page and never show here. */
function tinted(mat: THREE.MeshStandardMaterial, species: string, palette?: string | null) {
  const t = paletteTint(species, palette, "model");
  if (!t) return;
  const u = { uHue: { value: (t.hue * Math.PI) / 180 }, uSat: { value: t.sat }, uBri: { value: t.bri }, uMask: { value: 1 }, uBase: { value: BASE_HUE_3D[species] ?? 0 } };
  mat.onBeforeCompile = (sh) => patchTint(sh, u);
  mat.customProgramCacheKey = () => "pet-tint";
}
/** What a pet has on, the same list its home page shows: shop outfits, its grown-up form, its rare trait. */
const wearOf = (p: WorldPet) => { const w = outfitsOf(p.looks ?? {}, p.outfit); return cleanWear([w.head, w.neck, w.face, p.form ? `form-${p.form}` : null, p.trait ? `trait-${p.trait}` : null].filter((x): x is string => !!x)); };

/* Sun rays: light from the bright sky round the sun smeared out towards the viewer, so trees, roofs, clouds and the
   plane's own wings cut dark shafts through it. Only the sky near the sun feeds it, so a bright white wall doesn't. */
const RAYS = {
  uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uOn: { value: 0 }, uAspect: { value: 1 }, uTint: { value: new THREE.Color(1, 0.92, 0.78) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uOn, uAspect; uniform vec3 uTint; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv);
      if (uOn > 0.001) {
        vec2 st = (uSun - vUv) / 30.0, p = vUv; float acc = 0.0, w = 1.0;
        for (int i = 0; i < 30; i++) { p += st; vec3 s = texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb; float l = max(dot(s, vec3(0.2126, 0.7152, 0.0722)) - 0.92, 0.0);
          vec2 q = (p - uSun) * vec2(uAspect, 1.0); acc += l * w * (1.0 - smoothstep(0.04, 0.42, length(q))); w *= 0.955; }
        c.rgb += uTint * acc * uOn * 0.05;
      }
      gl_FragColor = c; }`,
};

/* The scene's picture copied into the buffers the effects work in, with one check on the way. A pixel that isn't a
   number (one bad sum in a shader: the sky had one, on the line of sky straight towards the sun) or is brighter than
   anything real would be smeared by the glow across half the screen and come out see-through, the page's dark blue
   showing through the town. Here it is put out before any effect can touch it. */
const GUARD = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; bool ok = abs(c.r) < 60000.0 && abs(c.g) < 60000.0 && abs(c.b) < 60000.0;
      gl_FragColor = vec4(ok ? clamp(c, 0.0, 64.0) : vec3(0.0), 1.0); }`,
};
/* What glows. Only what is brighter than anything the sun does to a wall, eased in over a knee, and no pixel counts
   for more than a cap: a glint on a glossy cap lights its own neighbourhood, it can't wash the whole picture milky
   (which it did: three's own filter passes a glint at its full strength, and they run to hundreds). */
const GLOW = `uniform sampler2D tDiffuse; uniform float luminosityThreshold, uKnee, uCap; varying vec2 vUv;
  void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float v = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float k = v > 1e-4 ? smoothstep(luminosityThreshold, luminosityThreshold + uKnee, v) * min(v, uCap) / v : 0.0;
    gl_FragColor = vec4(c * k, 1.0); }`;
/* Crispness won back in the last pass. A computer that can't draw every pixel of a dense screen draws fewer and the
   browser stretches them, which is soft. Here e is this pixel and b d f h the ones above, left, right and below, all
   tone-mapped (0 to 1) and taken to roughly how the eye weighs them (a square root: the true screen curve is five
   times the sums for no gain). The pixel is pushed away from its neighbours by a lobe that the brightest and
   darkest of them cap, so nothing is driven past white or black and a flat colour stays exactly as flat. uSharp
   scales the lobe: 0 leaves the picture as it was, 1 is the filter's own limit. A lone speck (the grain of the clay
   catching the light) is not an edge, and gets half. (The sharpening half of AMD's FidelityFX Super Resolution 1,
   "RCAS", with its noise check, published under the MIT licence. It wants a picture already smoothed and
   tone-mapped, which is why it lives in the last pass and tone-maps each of its five pixels.) */
const SHARPEN = `e = sqrt(e);
  vec3 b = sqrt(toned(vUv - vec2(0.0, uPx.y))), d = sqrt(toned(vUv - vec2(uPx.x, 0.0))), f = sqrt(toned(vUv + vec2(uPx.x, 0.0))), h = sqrt(toned(vUv + vec2(0.0, uPx.y)));
  vec3 lo = min(min(b, d), min(f, h)), hi = max(max(b, d), max(f, h));
  vec3 lobes = max(-min(lo, e) / max(4.0 * hi, 1e-4), (1.0 - max(hi, e)) / min(4.0 * lo - 4.0, -1e-4));
  const vec3 Y = vec3(0.5, 1.0, 0.5); float bl = dot(b, Y), dl = dot(d, Y), el = dot(e, Y), fl = dot(f, Y), hl = dot(h, Y);
  float speck = clamp(abs(0.25 * (bl + dl + fl + hl) - el) / max(max(max(max(bl, dl), max(fl, hl)), el) - min(min(min(bl, dl), min(fl, hl)), el), 1e-4), 0.0, 1.0);
  float lobe = max(-0.1875, min(max(lobes.r, max(lobes.g, lobes.b)), 0.0)) * uSharp * (1.0 - 0.5 * speck);
  e = clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0); e *= e;`;
/** The layer of flat things that face the camera (name tags, speech bubbles, glows, the scoreboard): drawn, but left
    out of the soft shading, which took each for a solid slab and darkened the air under it. */
const FLAT = 1;
/** The layer of the town itself (land, sea, buildings, trees, boats). The camera and the sun's shadow camera stop looking
    at it while you are inside a room, where none of it can be seen and all of it was still being drawn. */
const OUT = 2;

export async function createWorld(canvas: HTMLCanvasElement, opts: Opts): Promise<WorldApi> {
  const { look, phone } = opts;
  // every model is asked for now, together, and arrives while the town is being built (they used to be asked for one
  // after another once it was, and the loading bar sat at 75% for as long as the connection took)
  for (const u of new Set([ownModel(opts.me.species), ...opts.cast.map((p) => townModel(p.species))])) void loadModel(u).catch(() => undefined);
  // What the picture costs, and what a machine that can't keep up gives up. A phone has one level and draws straight
  // to the screen. A computer draws through the composer on every rung, so the colour grade, the glow and the
  // vignette never change; going down the ladder it gives up, in this order: the soft shading and sun rays (the
  // dearest thing for the least seen), then picture size, and last of all the shadows. The rung is chosen behind the
  // loading screen by timing real frames (`settle`), a little on the safe side. A machine with room to spare steps
  // up once it has settled, which shows only as the picture getting crisper; one that turns out to be behind steps
  // down, and what changes fades over a second.
  const LADDER = [
    { fx: true, shade: true, ratio: 1.75, mp: 4.5 }, { fx: true, shade: true, ratio: 1.35, mp: 3 },
    { fx: false, shade: true, ratio: 1.5, mp: 3.2 }, { fx: false, shade: true, ratio: 1.2, mp: 2.2 }, { fx: false, shade: true, ratio: 1, mp: 1.6 },
    { fx: false, shade: false, ratio: 1, mp: 1.6 }, { fx: false, shade: false, ratio: 0.8, mp: 1.1 },
  ];
  // What a frame may cost, timed with the graphics card made to finish (so the page's work and the card's laid end to
  // end: more than the gap between frames, since in play the two overlap), and always a frame that draws the shadows
  // (they are drawn every other frame, and it is the dearer frames that have to fit). Measured on a MacBook: frames
  // timed under about 22 came 60 a second and evenly, at 24 to 28 they came unevenly, at 30 to 50 they came 30, at
  // 60 they came 20. So a rung holds at PLAY, and the shadows are only given up by a machine that can't hold about
  // 40 a second with them (KEEP_SHADOWS).
  // Behind the loading screen the same frame often reads cheaper than it will be, by as much as half: the page has
  // just been working flat out, a laptop's processor stays wound up for a second or two after that, and everything
  // is quick until it winds down (measured: 17 ms straight after 1.5 s of work, then 45, then 25 for good, the same
  // frame). Taken at face value that opened the town a rung or two too high about every other first visit, at 30 to
  // 45 a second, until the watch below stepped it down. Going down shows (a stutter first, then the change); going
  // up doesn't (the picture just gets crisper). So behind the loading screen a rung above the plainest one with
  // shadows is only taken if it would fit even at nearly twice its reading (FITS), and the watch steps the town up
  // from there on readings taken once things have settled.
  const PLAY = 22, FITS = 12, KEEP_SHADOWS = 40;
  // how hard a computer's last pass sharpens at most (0 none, 1 the filter's limit): see SHARPEN
  const SHARP = 0.8;
  let rung = 0, phoneRatio = 1.25;
  setClayLevel(phone ? 0 : 2); // the clay finish: colour only on a phone, the full surface on a computer
  // a computer's picture is smoothed in the scene's own buffer; smoothing the screen's too would be a second, wasted pass
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: phone, powerPreference: "high-performance" });
  // the graphics context can be taken away while the town is still being built (a phone switching apps mid-load): the
  // page is told at once and builds again, rather than lifting the loading screen onto an empty canvas
  let gone = false; const lostEarly = (e: Event) => { e.preventDefault(); if (gone) return; gone = true; opts.onLost?.(); };
  canvas.addEventListener("webglcontextlost", lostEarly);
  // the picture's size: the screen's own density up to the rung's cap, and never more pixels than the rung allows (a
  // 4K or 5K screen would otherwise draw several times a laptop's)
  const ratioAt = (L: (typeof LADDER)[number]) => { const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight; return Math.max(0.6, Math.min(window.devicePixelRatio || 1, L.ratio, Math.sqrt((L.mp * 1e6) / Math.max(1, w * h)))); };
  const pixelRatio = () => (phone ? Math.min(window.devicePixelRatio || 1, phoneRatio) : ratioAt(LADDER[rung]));
  renderer.setPixelRatio(pixelRatio());
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = look.exposure;
  renderer.shadowMap.enabled = !phone; renderer.shadowMap.autoUpdate = false; /* drawn when asked: every other frame, see `step` */ renderer.shadowMap.type = THREE.PCFShadowMap; // the soft mode is gone from three.js; shadow.radius still softens these
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(look.fog, look.fogD);
  const camera = new THREE.PerspectiveCamera(52, 1, 0.3, 2600); camera.layers.enable(FLAT); camera.layers.enable(OUT);
  // the light that fills every shadow comes from this world's own sky above and its warm ground below, not a studio
  const envScene = new THREE.Scene(); envScene.add(makeSky(look));
  { const g = new THREE.Mesh(new THREE.CircleGeometry(1500, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(look.grassA).lerp(new THREE.Color(look.sand), 0.45).multiplyScalar(0.55) })); g.rotation.x = -Math.PI / 2; g.position.y = -40; envScene.add(g); }
  const studio = new RoomEnvironment(); studio.scale.setScalar(0.04); envScene.add(studio); // a little studio light still, for the shine on the pets
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(envScene, 0.03).texture; scene.environment = env; scene.environmentIntensity = look.env * 1.15; pm.dispose(); studio.dispose();
  opts.onProgress(0.1);

  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiI); scene.add(hemi);
  const sun = new THREE.DirectionalLight(look.sun, look.sunI), sunDir = new THREE.Vector3(...look.sunDir).normalize();
  sun.castShadow = !phone; sun.shadow.camera.layers.enable(OUT); sun.shadow.mapSize.set(4096, 4096); sun.shadow.radius = 3; const sc = sun.shadow.camera; sc.left = -62; sc.right = 62; sc.top = 62; sc.bottom = -62; sc.near = 10; sc.far = 320; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; scene.add(sun, sun.target);

  // a breath between the heavy steps, so the loading bar can move. In a tab nobody is looking at, animation frames
  // never come: a timer stands in there, so a town opened in the background still loads
  const outside = <T extends THREE.Object3D>(o: T) => { o.traverse((c) => c.layers.set(OUT)); return o; };
  /** inside a room the town is neither drawn nor made to cast shadows; back outside, it is again */
  const showOutside = (on: boolean) => { if (on) { camera.layers.enable(OUT); sun.shadow.camera.layers.enable(OUT); } else { camera.layers.disable(OUT); sun.shadow.camera.layers.disable(OUT); } };
  const tick0 = () => new Promise<void>((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(go); window.setTimeout(go, document.hidden ? 0 : 150); });
  const sky = makeSky(look); scene.add(sky); await tick0(); opts.onProgress(0.2);
  const sea = makeSea(look); scene.add(outside(sea.mesh)); await tick0(); opts.onProgress(0.35);
  const ground = makeGround(look, { cell: phone ? 2.5 : 1.25, paint: phone ? 1024 : Math.min(4096, renderer.capabilities.maxTextureSize), aniso }); scene.add(outside(ground)); await tick0(); opts.onProgress(0.5);
  const town = makeTown(look); scene.add(outside(town)); await tick0(); opts.onProgress(0.65);
  const forest = makeForest(look, !phone); const lamps = makeLamps(look); const growth = makeGrowth(look, phone ? 0.35 : 1); scene.add(outside(forest.group), outside(lamps.group), outside(growth.group)); await tick0(); opts.onProgress(0.75);
  const life = makeLife(look, phone); scene.add(outside(life.group));
  const clouds = makeClouds(look); scene.add(outside(clouds.mesh));
  const lowClouds = makeLowClouds(look, B, phone ? 9 : 16); scene.add(outside(lowClouds.mesh));
  // inside a cloud: a white-out laid over the picture, thickest in the middle of one
  const mistMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(look.id === "lantern" ? 0x8a96bc : 0xf4f6fa), transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
  const mist = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), mistMat); mist.position.z = -0.9; mist.renderOrder = 999; mist.frustumCulled = false; mist.visible = false;
  camera.add(mist); scene.add(camera);
  let misty = 0; const fogD0 = look.fogD;
  // ------------------------------------------------------------------ the ferry: a boat at every pier
  const boatParts = boatGeometry(), boatMats = { base: clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }), { bump: 0.9, freq: 3 }), glow: town.userData.glow as THREE.Material, shiny: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.8 }) };
  type Ferry = { dock: Dock; boat: THREE.Group; x: number; z: number; ry: number; phase: number; away: null | { path: ReturnType<typeof smooth>; d: number } };
  const ferries: Ferry[] = DOCKS.map((d, i) => { const boat = makeBoat(boatParts, boatMats, BOAT_PAINT[i % BOAT_PAINT.length], !phone); scene.add(outside(boat)); return { dock: d, boat, x: d.berth.x, z: d.berth.z, ry: d.berth.ry, phase: i * 1.3, away: null }; });
  const dropOf = (d: Dock) => ({ x: d.berth.x + Math.sin(d.berth.ry) * (BOAT_LEN + 0.8), z: d.berth.z + Math.cos(d.berth.ry) * (BOAT_LEN + 0.8) });
  // a soft wake behind a moving boat
  const wakeCv = document.createElement("canvas"); wakeCv.width = 64; wakeCv.height = 128; { const g = wakeCv.getContext("2d")!; g.filter = "blur(5px)"; const gr = g.createLinearGradient(0, 128, 0, 0); gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.strokeStyle = gr; g.lineWidth = 9; g.beginPath(); g.moveTo(26, 124); g.lineTo(6, 4); g.moveTo(38, 124); g.lineTo(58, 4); g.stroke(); }
  const wakeGeo = new THREE.PlaneGeometry(3.4, 6.5); wakeGeo.rotateX(-Math.PI / 2); wakeGeo.translate(0, 0, -BOAT_LEN / 2 - 2.6);
  const wakeMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(wakeCv), transparent: true, depthWrite: false, opacity: 0, fog: true });
  const wake = new THREE.Mesh(wakeGeo, wakeMat); wake.visible = false; scene.add(wake);
  // ------------------------------------------------------------------ the seaplanes: one floating beside the ferry at most piers
  const planeParts = planeGeometry(), discMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
  const makePlane = (paint: number, shadows: boolean) => {
    const group = new THREE.Group(); group.rotation.order = "YXZ";
    const paintMat = clay(new THREE.MeshStandardMaterial({ color: paint, roughness: 0.45, vertexColors: true }), { bump: 0.6, freq: 2.6, mottle: 0.05 });
    for (const [geo, mat] of [[planeParts.base, boatMats.base], [planeParts.glow, boatMats.glow], [planeParts.shiny, boatMats.shiny], [planeParts.paint, paintMat]] as const) { const m = new THREE.Mesh(geo, mat); m.castShadow = shadows && mat !== boatMats.glow; group.add(m); }
    const prop = new THREE.Mesh(planeParts.prop, boatMats.base); prop.position.set(0, 1.25, 3.12); group.add(prop);
    const disc = new THREE.Mesh(planeParts.disc, discMat); disc.position.set(0, 1.25, 3.16); disc.visible = false; group.add(disc);
    return { group, prop, disc, paint: paintMat };
  };
  type Plane = { home: Hangar; at: Hangar; f: Flight; group: THREE.Group; prop: THREE.Mesh; disc: THREE.Mesh; busy: boolean; back: number; phase: number };
  const planes: Plane[] = HANGARS.map((h, i) => { const p = makePlane(PLANE_PAINT[(i * 3) % PLANE_PAINT.length], !phone); scene.add(outside(p.group)); return { home: h, at: h, f: parked(h), ...p, busy: false, back: 0, phase: i * 1.9 }; });
  const planeOf = (dockId: string) => planes.find((p) => p.home.dock.id === dockId);
  /** Where a plane lands at a pier: its own place if it lives there or the pier's plane is out, else the guest place beside it. */
  const landingAt = (h: Hangar, p: Plane) => { const own = planeOf(h.dock.id); return own && own !== p && own.at === own.home && own.f.stage === "park" ? visit(h) : h; };
  // a puff of smoke behind a plane in a hurry
  const PUFFS = phone ? 10 : 24, puffMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.7, 1), clay(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.8, depthWrite: false }), { mottle: 0.04 }), PUFFS);
  puffMesh.frustumCulled = false; scene.add(puffMesh);
  const puffs = Array.from({ length: PUFFS }, () => ({ x: 0, y: -99, z: 0, age: 9 })), puffO = new THREE.Object3D(); let puffAt = 0, puffNext = 0;
  // ------------------------------------------------------------------ go-karts
  // Little karts a pet can hop into and drive: quicker than running, and the roads are there to follow. Every kart in
  // the town (the parked ones, the one you're in, and those other players are driving) is one drawing instruction.
  const KART = 1.2, KART_PAINT = [0xff6b5a, 0x4fb3ff, 0xffc94d, 0x7bd66f, 0xc48bff, 0xff8fc7, 0x4fd6c8, 0xff9a3c];
  const kartGeo = (() => {
    // about 900 triangles: there are fifteen of them, and a phone draws every one
    const k = new Kit(), W = 0xffffff, D = 0x2c2e38, G = 0x9aa0ac, at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
    const soft = (w: number, h: number, d: number, c: number, x: number, y: number, z: number, r: number) => k.add(new RoundedBoxGeometry(w, h, d, 1, r), c, at(x, y + h / 2, z));
    const wheel = (x: number, z: number) => { k.add(new THREE.CylinderGeometry(0.38, 0.38, 0.32, 12).rotateZ(Math.PI / 2), D, at(x, 0.38, z)); k.add(new THREE.CylinderGeometry(0.17, 0.17, 0.35, 8).rotateZ(Math.PI / 2), G, at(x, 0.38, z)); };
    soft(1.24, 0.3, 2.5, W, 0, 0.24, 0, 0.13); soft(0.9, 0.36, 0.8, W, 0, 0.3, 1.02, 0.16); // the pan and the nose (white: each kart's own paint goes over it)
    k.box(0.26, 0.3, 1.1, W, 0.76, 0.28, -0.05); k.box(0.26, 0.3, 1.1, W, -0.76, 0.28, -0.05);
    k.box(1.5, 0.14, 0.2, D, 0, 0.22, 1.42); k.box(1.5, 0.14, 0.2, D, 0, 0.22, -1.32); // bumpers
    soft(0.92, 0.82, 0.2, D, 0, 0.46, -0.72, 0.09); k.box(0.86, 0.4, 0.46, G, 0, 0.44, -1.02); // the seat back and the engine behind it
    k.cyl(0.05, 0.05, 0.62, D, 0, 0.5, 0.52, 6); k.add(new THREE.TorusGeometry(0.25, 0.05, 6, 16), D, at(0, 1.12, 0.5)); // the wheel on its column
    wheel(0.86, 0.9); wheel(-0.86, 0.9); wheel(0.9, -0.86); wheel(-0.9, -0.86);
    k.cyl(0.025, 0.025, 1.5, D, -0.52, 0.5, -1.02, 5); k.add(new THREE.SphereGeometry(0.13, 8, 6), 0xffd27a, at(-0.52, 2.06, -1.02)); // a whip aerial with a ball on it, to spot a kart by over a hedge
    return k.merged("base")!.scale(KART, KART, KART); // drawn at a toy's size above, and made to fit a pet here
  })();
  type Kart = { x: number; z: number; y: number; h: number; v: number; pitch: number; roll: number };
  const karts: Kart[] = KART_SPOTS.map((q) => ({ x: q.x, z: q.z, y: heightAt(q.x, q.z), h: q.h, v: 0, pitch: 0, roll: 0 }));
  // the slots after the town's own karts are lent to other players' karts while they drive
  const KART_SLOTS = karts.length + (phone ? 12 : 24), kartFree: number[] = Array.from({ length: KART_SLOTS - karts.length }, (_, i) => KART_SLOTS - 1 - i), kartOut = new Set<number>();
  const kartMesh = new THREE.InstancedMesh(kartGeo, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.12 }), { bump: 0.5, freq: 4 }), KART_SLOTS);
  kartMesh.castShadow = !phone; kartMesh.frustumCulled = false; scene.add(outside(kartMesh));
  const kartO = new THREE.Object3D(), kartC = new THREE.Color();
  const placeKart = (i: number, k: { x: number; z: number; y: number; h: number; pitch: number; roll: number } | null) => {
    if (k) { kartO.position.set(k.x, k.y, k.z); kartO.rotation.set(k.pitch, k.h, k.roll, "YXZ"); kartO.scale.setScalar(1); } else { kartO.position.set(0, -60, 0); kartO.rotation.set(0, 0, 0); kartO.scale.setScalar(0); }
    kartO.updateMatrix(); kartMesh.setMatrixAt(i, kartO.matrix); kartMesh.instanceMatrix.needsUpdate = true;
  };
  for (let i = 0; i < KART_SLOTS; i++) { placeKart(i, karts[i] ?? null); kartMesh.setColorAt(i, kartC.setHex(KART_PAINT[i % KART_PAINT.length])); }
  kartMesh.count = karts.length; // the spare ones aren't drawn until someone is lent one
  // A sign over every ferry pier and every waiting kart. The boats, the seaplanes and the karts are the quick ways
  // round the islands, and nobody should have to find them by accident.
  const signOf = (icon: string, text: string, ink: string) => {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 128; const g = cv.getContext("2d")!;
    g.font = "800 44px 'Baloo 2', system-ui, sans-serif"; const tw = g.measureText(text).width; g.font = "52px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif"; const iw = g.measureText(icon).width, w = Math.min(500, iw + tw + 62), x0 = 256 - w / 2;
    g.fillStyle = "rgba(255,250,240,.96)"; g.strokeStyle = ink; g.lineWidth = 6; g.beginPath(); g.roundRect(x0, 8, w, 84, 30); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(240, 90); g.lineTo(256, 120); g.lineTo(272, 90); g.closePath(); g.fillStyle = ink; g.fill();
    g.textBaseline = "middle"; g.textAlign = "left"; g.fillStyle = "#111"; g.fillText(icon, x0 + 22, 52); g.font = "800 44px 'Baloo 2', system-ui, sans-serif"; g.fillStyle = ink; g.fillText(text, x0 + 22 + iw + 16, 54);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false, toneMapped: false })); sp.center.set(0.5, 0.06); sp.layers.set(FLAT); sp.visible = false; scene.add(sp);
    return sp;
  };
  const signs: Array<{ sp: THREE.Sprite; x: number; z: number; y: number; far: number; kart: number; w: number }> = [];
  for (const d of DOCKS) { const plane = HANGARS.some((q) => q.dock.id === d.id), sp = signOf(plane ? "⛵✈️" : "⛵", plane ? "Ferry · Seaplane" : "Ferry", "#1565a8"); signs.push({ sp, x: d.stand.x, z: d.stand.z, y: heightAt(d.stand.x, d.stand.z) + 4.6, far: phone ? 150 : 210, kart: -1, w: 14 }); }
  karts.forEach((k, i) => { const sp = signOf("🏎️", "Go-kart", "#b8430f"); signs.push({ sp, x: k.x, z: k.z, y: k.y + 2.7, far: phone ? 70 : 110, kart: i, w: 10 }); });
  signs.push({ sp: signOf("🏁", "Grand Prix", "#7a2bb8"), x: PADDOCK.x, z: PADDOCK.z - 1.2, y: heightAt(PADDOCK.x, PADDOCK.z) + 7.2, far: phone ? 150 : 210, kart: -1, w: 14 });
  const mapImg = paintMap(look, ground.userData.base as HTMLCanvasElement);
  // far things are only drawn once you are near enough to see them
  const streams: Array<[Patch[], number]> = [[growth.patches, phone ? 90 : 140], [forest.patches, phone ? 300 : 440], [town.userData.stream as Patch[], phone ? 320 : 520], [life.patches, phone ? 100 : 150]];
  const stream = () => { const k = flight ? 1.3 : 1; for (const [list, r] of streams) for (const p of list) p.obj.visible = (p.x - me.x) ** 2 + (p.z - me.z) ** 2 < r * r * k * k; };
  const spin = town.userData.spin as THREE.Object3D[];

  // ------------------------------------------------------------------ pets
  const blobCv = document.createElement("canvas"); blobCv.width = blobCv.height = 64; { const g = blobCv.getContext("2d")!, r = g.createRadialGradient(32, 32, 2, 32, 32, 32); r.addColorStop(0, "rgba(20,20,40,.42)"); r.addColorStop(1, "rgba(20,20,40,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const blobTex = new THREE.CanvasTexture(blobCv), blobGeo = new THREE.PlaneGeometry(2.2, 2.2); blobGeo.rotateX(-Math.PI / 2);
  const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });

  type Body = { root: THREE.Group; inner: THREE.Group; blob: THREE.Mesh; x: number; z: number; y: number; heading: number; phase: number };
  const makeBody = (model: THREE.Object3D, x: number, z: number): Body => {
    const root = new THREE.Group(), inner = new THREE.Group(); inner.add(model); root.add(inner);
    const blob = new THREE.Mesh(blobGeo, blobMat); scene.add(root, blob);
    return { root, inner, blob, x, z, y: heightAt(x, z), heading: 0, phase: Math.random() * 6 };
  };
  const moving: THREE.Object3D[] = [];
  /** The fitted pet with its outfit on, in the model's own units, so the pieces land where the pet's home page puts them. */
  /* An accessory as few draws as it has kinds of surface. A crown is some ninety little pieces of one gold: drawn piece
     by piece it was ninety draws in the picture, ninety more in the shadows and ninety more for the soft shading, for
     every pet wearing one (the player's own pet was half of everything the town drew). The pieces of one surface
     become one shape. Pieces that move by themselves (a bobbing halo, twinkling stars) are left as they are. */
  const flatten = (it: THREE.Object3D) => {
    it.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(it.matrixWorld).invert(), rel = new THREE.Matrix4();
    const kinds = new Map<string, { mat: THREE.Material; from: THREE.Mesh[] }>();
    const still = (o: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q && q !== it; q = q.parent) if (q.userData.anim || !q.visible) return false; return true; };
    it.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(m.material) || !still(m)) return;
      const t = m.material as THREE.MeshPhysicalMaterial;
      const key = [t.type, t.color?.getHex(), t.roughness, t.metalness, t.clearcoat, t.clearcoatRoughness, t.sheen, t.sheenRoughness, t.sheenColor?.getHex(), t.emissive?.getHex(), t.emissiveIntensity, t.side, t.transparent, t.opacity, t.map?.uuid, t.flatShading, t.depthWrite, t.toneMapped, t.blending, m.renderOrder, m.receiveShadow].join("|");
      const k = kinds.get(key); if (k) k.from.push(m); else kinds.set(key, { mat: t, from: [m] });
    });
    for (const { mat, from } of kinds.values()) {
      if (from.length < 2) continue;
      // what every piece carries (a piece without texture coordinates can't be joined to one with them, so those are dropped)
      const shared = ["position", "normal", "uv"].filter((a) => from.every((m) => m.geometry.getAttribute(a))); if (!shared.includes("position")) continue;
      const geos = from.map((m) => {
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const a of Object.keys(g.attributes)) if (!shared.includes(a)) g.deleteAttribute(a);
        g.morphAttributes = {}; rel.multiplyMatrices(inv, m.matrixWorld); g.applyMatrix4(rel);
        // a mirrored piece (the left of a pair) comes out inside out once its mirror is baked in: turn its triangles back
        if (rel.determinant() < 0) for (const a of Object.values(g.attributes)) { const arr = a.array as unknown as number[], n = a.itemSize; for (let i = 0; i + 3 * n <= arr.length; i += 3 * n) for (let c = 0; c < n; c++) { const x = arr[i + n + c]; arr[i + n + c] = arr[i + 2 * n + c]; arr[i + 2 * n + c] = x; } }
        return g;
      });
      const one = mergeGeometries(geos, false); for (const g of geos) g.dispose();
      if (!one) continue; // pieces that can't be joined after all stay as they were
      if (!shared.includes("normal")) one.computeVertexNormals();
      const mesh = new THREE.Mesh(one, mat); mesh.castShadow = from[0].castShadow; mesh.receiveShadow = from[0].receiveShadow; mesh.renderOrder = from[0].renderOrder; mesh.userData.joined = true;
      for (const m of from) m.parent?.remove(m);
      it.add(mesh);
    }
    return it;
  };
  const wearing = (model: THREE.Object3D, p: WorldPet, height: number, items: boolean, animate: boolean) => {
    const g = new THREE.Group(); g.add(model); fit(g, height);
    if (items) for (const sku of wearOf(p)) {
      const it = buildItem(p.species, sku); if (!it) continue;
      it.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = !phone; if (animate && o.userData.anim) moving.push(o); });
      g.add(flatten(it));
    }
    return g;
  };
  const dress = (model: THREE.Object3D, p: WorldPet, full: boolean) => {
    model.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const old = m.material as THREE.MeshStandardMaterial;
      const mat = full ? new THREE.MeshPhysicalMaterial({ map: old.map, roughness: 0.46, clearcoat: 0.32, clearcoatRoughness: 0.28, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color(0xffffff) }) : new THREE.MeshStandardMaterial({ map: old.map, roughness: 0.5 });
      if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = 4; }
      tinted(mat, p.species, p.palette); m.material = mat; m.castShadow = !phone;
    });
  };

  const meModel = await loadModel(ownModel(opts.me.species)); opts.onProgress(0.88);
  const meP = { ...opts.me, species: species(opts.me.species) };
  dress(meModel, meP, !phone);
  const me = makeBody(wearing(meModel, meP, 1.9, true, !phone), SPAWN.x, SPAWN.z); me.root.rotation.order = "YXZ";
  me.heading = Math.atan2(SPAWN.x - FOUNTAIN.x, SPAWN.z - FOUNTAIN.z) + Math.PI / 2; // side-on to the fountain, along the lawn: the first W no longer walks into it (12 Nov), and the camera behind stays out of the basin

  type Npc = Body & { pet: WorldPet; home: { x: number; z: number }; tx: number; tz: number; wait: number; moving: boolean; asleep: boolean };
  const npcs: Npc[] = [];
  const spots = DOORS.filter((d) => d.place.id !== "lawn");
  await Promise.all(opts.cast.filter((p) => p.id !== opts.me.id).slice(0, 28).map(async (p, i) => {
    const sp = species(p.species);
    const model = await loadModel(`/world/pets/${sp}.glb`).catch(() => null); if (!model) return;
    dress(model, { ...p, species: sp }, false);
    const h = hashOf(p.id), lawn = i % 2 === 0, a = (h % 628) / 100, r = 8 + (h % 70) / 10;
    const d = spots[(h >>> 4) % spots.length];
    let home = lawn ? { x: FOUNTAIN.x + Math.cos(a) * r, z: FOUNTAIN.z + Math.sin(a) * r } : { x: d.x + Math.cos(a) * 3.5, z: d.z + Math.sin(a) * 3.5 };
    home = pushOut(home.x, home.z, 1); if (!walkable(home.x, home.z)) home = { x: FOUNTAIN.x + 9, z: FOUNTAIN.z + (i - 14) * 0.9 };
    const b = makeBody(wearing(model, { ...p, species: sp }, 1.75, !phone, false), home.x, home.z);
    b.heading = (h % 628) / 100;
    npcs.push({ ...b, pet: p, home, tx: home.x, tz: home.z, wait: (h % 40) / 10, moving: false, asleep: p.mood === "asleep" });
  }));
  opts.onProgress(0.97);

  // other people online: the same pets as the neighbours, with a name over their head and a glow while they talk
  type Remote = Body & { player: WorldPlayer; tx: number; tz: number; th: number; moving: boolean; placed: boolean; tag: THREE.Sprite; talk: THREE.Sprite; air: number | null; kart: boolean; slot: number; base: number; mood: "cheer" | "sad" | null; bubble: THREE.Sprite | null };
  const remotes = new Map<string, Remote>(), loadingRemote = new Map<string, number>(), MAX_REMOTE = phone ? 12 : 24;
  // each load has its own number: an id removed and added again (a room re-dressed, the next duel) drops the older load
  let loadSeq = 0;
  const staged = (id: string) => id.startsWith("duel:") || id.startsWith("room:") || id.startsWith("race:"); // pets a show puts out, not people online
  const earlyPose = new Map<string, { x: number; z: number; h: number; m: boolean; air?: number | null; kart?: boolean }>();
  const liveNpc = new Map<string, number>(); // a neighbour who is online in person (or on the sand) is shown once: how many copies stand in for it
  const nameTag = (text: string) => {
    const cv = document.createElement("canvas"); cv.width = 320; cv.height = 72;
    const g = cv.getContext("2d")!; g.font = "800 36px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    const w = Math.min(304, g.measureText(text).width + 36); g.fillStyle = "rgba(20,24,44,.72)"; g.beginPath(); g.roundRect(160 - w / 2, 8, w, 56, 26); g.fill();
    g.fillStyle = "#fff"; g.fillText(text, 160, 38, 280);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, color: 0xa8a8a8, transparent: true, depthWrite: false, fog: false })); s.scale.set(3.4, 0.765, 1); s.position.y = 2.75; s.layers.set(FLAT);
    return s;
  };

  // today's visiting NFTs: a picture on a stand, on the lawn
  type Guest = { visitor: WorldVisitor; x: number; z: number; group: THREE.Group };
  const guests: Guest[] = [];
  const texLoader = new THREE.TextureLoader();
  const standGeo = new THREE.CylinderGeometry(0.75, 0.9, 0.34, 18), standMat = new THREE.MeshStandardMaterial({ color: 0xa9744a, roughness: 0.7 });
  const clearGuests = () => { for (const g of guests) { scene.remove(g.group); g.group.traverse((o) => { const s = o as THREE.Sprite; if (s.isSprite) { s.material.map?.dispose(); s.material.dispose(); } }); } guests.length = 0; };

  // ------------------------------------------------------------------ the story's marks on the world
  const glowCv = document.createElement("canvas"); glowCv.width = glowCv.height = 128; { const g = glowCv.getContext("2d")!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.3, "rgba(255,255,255,.4)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }
  const glowTex = new THREE.CanvasTexture(glowCv);
  // the show for what happens on chain: fireworks, and the board over the arena (lib/world/show.ts)
  const fireworks = makeFireworks(scene, glowTex, phone), board = makeBoard(); board.sprite.layers.set(FLAT);
  const arenaBox = BOXES.find((b) => b.place === "arena")!, ARENA_C = { x: (arenaBox.x0 + arenaBox.x1) / 2, z: (arenaBox.z0 + arenaBox.z1) / 2 }, ARENA_FLOOR = TOWN_Y + 0.8;
  board.sprite.position.set(ARENA_C.x, TOWN_Y + 20, ARENA_C.z); scene.add(board.sprite);
  let duelPets: string | null = null;
  // inside the arena (lib/world/buildings.ts arena): the sand is an ellipse a little inside the lowest stand; the
  // ring wall is the outer one, and the gate is the gap at the south end, toward the door
  let inArena = false;
  const ARENA_DOOR = DOORS.find((d) => d.place.id === "arena")!, SAND = { rx: 7.1, rz: 5.5 }, RING = { rx: 12.6, rz: 9.9 };
  const inRing = (x: number, z: number, e: { rx: number; rz: number }) => ((x - ARENA_C.x) / e.rx) ** 2 + ((z - ARENA_C.z) / e.rz) ** 2 <= 1;
  /** how high the arena is under a spot inside its ring: the sand, then each stand going up and back */
  const standAt = (x: number, z: number) => {
    const q = hyp(x - ARENA_C.x, (z - ARENA_C.z) / 0.7956);
    return q < 8 ? ARENA_FLOOR : q < 9.5 ? TOWN_Y + 3.7 : q < 11 ? TOWN_Y + 5.2 : q < 12.4 ? TOWN_Y + 6.7 : TOWN_Y + 8;
  };
  /** the gatehouse at the south end, solid all the way up: the camera stays out of it */
  const inGatehouse = (x: number, z: number) => Math.abs(x - ARENA_C.x) < 5.6 && z - ARENA_C.z > 7.4;
  /** the ground under a spot: the arena's sand floor inside its ring, else the land */
  const groundAt = (x: number, z: number) => (inRing(x, z, { rx: 8, rz: 6.4 }) ? ARENA_FLOOR : heightAt(x, z));
  /** a spot kept on the sand; `out` is set when it pushes through the gate */
  const onSand = (x: number, z: number) => {
    const dx = (x - ARENA_C.x) / SAND.rx, dz = (z - ARENA_C.z) / SAND.rz, l = hyp(dx, dz);
    if (l <= 1) return { x, z, out: false };
    return { x: ARENA_C.x + (dx / l) * SAND.rx, z: ARENA_C.z + (dz / l) * SAND.rz, out: dz > 0.75 && Math.abs(x - ARENA_C.x) < 2.4 };
  };
  const bubbleOf = (text: string, tone: "say" | "right" | "wrong") => {
    const W = 512, cv = document.createElement("canvas"), g = cv.getContext("2d")!;
    g.font = "700 34px 'Baloo 2', system-ui, sans-serif";
    const words = text.split(/\s+/), lines: string[] = []; let line = "";
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > W - 64 && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line);
    if (lines.length > 3) { lines.length = 3; lines[2] = `${lines[2].replace(/\s+\S*$/, "")}…`; }
    // as wide as its longest line, so a short "…" or a badge is a small bubble, not a long empty bar
    const BW = Math.round(Math.min(W, Math.max(170, Math.max(...lines.map((l) => g.measureText(l).width)) + 72)));
    const H = 44 + lines.length * 42 + 22; cv.width = BW; cv.height = H;
    g.font = "700 34px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = tone === "right" ? "#e3ffe9" : tone === "wrong" ? "#ffe6e3" : "#fffaf0"; g.strokeStyle = tone === "right" ? "#2f9e5a" : tone === "wrong" ? "#d9534f" : "rgba(31,26,46,.35)"; g.lineWidth = 5;
    g.beginPath(); g.roundRect(6, 6, BW - 12, H - 30, 30); g.moveTo(BW / 2 - 18, H - 25); g.lineTo(BW / 2, H - 4); g.lineTo(BW / 2 + 18, H - 25); g.fill(); g.stroke();
    g.fillStyle = "#1f1a2e"; lines.forEach((l, i) => g.fillText(l, BW / 2, 30 + i * 42 + 14, BW - 40));
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, fog: false })); sp.renderOrder = 6; sp.layers.set(FLAT);
    const w = (phone ? 2.7 : 3.6) * (BW / W); sp.scale.set(w, w * (H / BW), 1); sp.center.set(0.5, 0); sp.position.y = 3.15;
    return sp;
  };

  // the rooms: one room high over the harbour (nothing of the town shows from in it), dressed for the place you
  // walked into, its pets on their spots. Built the first time you go in.
  let room: { place: RoomPlace; look: RoomLook; door: { x: number; z: number; h: number } } | null = null;
  const ROOM_C = { x: 0, y: 400, z: 0 }, ROOM_FLOOR = ROOM_C.y + 0.2;
  const roomG = new THREE.Group(); roomG.position.set(ROOM_C.x, ROOM_C.y, ROOM_C.z); roomG.visible = false; scene.add(roomG);
  let roomProps: THREE.Group | null = null, roomRects: Array<{ x0: number; x1: number; z0: number; z1: number; h: number }> = [];
  const roomMat = (c: number, e: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, emissive: new THREE.Color(c).multiplyScalar(e) });
  const roomM = { floor: roomMat(0x9a6b44, 0.16), wall: roomMat(0xf2ead8, 0.3), trim: roomMat(0x2f7f70, 0.25), ceil: roomMat(0xe8dcc6, 0.22), gold: new THREE.MeshStandardMaterial({ color: 0xffc94a, metalness: 0.85, roughness: 0.25, emissive: new THREE.Color(0x5a3a00) }) };
  const signCv = document.createElement("canvas"); signCv.width = 1024; signCv.height = 200;
  const signTex = new THREE.CanvasTexture(signCv); signTex.colorSpace = THREE.SRGBColorSpace;
  const boardCv = document.createElement("canvas"); boardCv.width = 1024; boardCv.height = 512;
  const boardTex = new THREE.CanvasTexture(boardCv); boardTex.colorSpace = THREE.SRGBColorSpace;
  let roomBuilt = false;
  const roomBox = (g: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
  const buildRoom = () => {
    if (roomBuilt) return; roomBuilt = true;
    const g = roomG, M = roomM;
    roomBox(g, 24.8, 0.4, 16.8, M.floor, 0, 0, 0);
    roomBox(g, 24.8, 8, 0.4, M.wall, 0, 4, -8.2); roomBox(g, 0.4, 8, 16.8, M.wall, -12.2, 4, 0); roomBox(g, 0.4, 8, 16.8, M.wall, 12.2, 4, 0);
    // the front wall, with the doorway you came in by; the town's daylight beyond it
    roomBox(g, 10.4, 8, 0.4, M.wall, -7.2, 4, 8.2); roomBox(g, 10.4, 8, 0.4, M.wall, 7.2, 4, 8.2); roomBox(g, 4, 3, 0.4, M.wall, 0, 6.5, 8.2);
    roomBox(g, 4, 5, 0.1, new THREE.MeshBasicMaterial({ color: 0xfff4d8 }), 0, 2.5, 8.7);
    roomBox(g, 24.8, 0.4, 16.8, M.ceil, 0, 8.2, 0);
    // a skirting and a band round the walls in the place's colour, and the room's name on the back wall
    roomBox(g, 24, 0.5, 0.12, M.trim, 0, 0.45, -7.95); roomBox(g, 0.12, 0.5, 16, M.trim, -11.95, 0.45, 0); roomBox(g, 0.12, 0.5, 16, M.trim, 11.95, 0.45, 0);
    roomBox(g, 24, 0.22, 0.12, M.trim, 0, 5.3, -7.95); roomBox(g, 0.12, 0.22, 16, M.trim, -11.95, 5.3, 0); roomBox(g, 0.12, 0.22, 16, M.trim, 11.95, 5.3, 0);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.76), new THREE.MeshBasicMaterial({ map: signTex, transparent: true })); sign.position.set(0, 6.55, -7.96); g.add(sign);
    // lamps along the side walls: warm, and lit day and night
    const lampM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd9a0).multiplyScalar(1.6) });
    for (const x of [-11.9, 11.9]) for (const z of [-4, 1.5]) { const o = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 8), lampM); o.position.set(x * 0.985, 4.4, z); g.add(o); }
  };
  const tint = (m: THREE.MeshStandardMaterial, c: number, e: number) => { m.color.setHex(c); m.emissive.setHex(c).multiplyScalar(e); };
  const drawSign = (look: RoomLook) => {
    const g = signCv.getContext("2d")!, W = signCv.width, H = signCv.height;
    g.clearRect(0, 0, W, H); g.fillStyle = `#${look.trim.toString(16).padStart(6, "0")}`; g.beginPath(); g.roundRect(6, 6, W - 12, H - 12, 40); g.fill();
    g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 6; g.stroke();
    g.fillStyle = "#fff"; g.font = "800 112px 'Baloo 2', 'Fredoka', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(look.title, W / 2, H / 2 + 6, W - 80);
    signTex.needsUpdate = true;
  };
  const drawBoard = (rows: Array<{ title: string; badge: string }>) => {
    const g = boardCv.getContext("2d")!, W = boardCv.width, H = boardCv.height;
    g.fillStyle = "#14182c"; g.fillRect(0, 0, W, H); g.strokeStyle = "#2a6f97"; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10);
    g.font = "800 46px 'Baloo 2', system-ui, sans-serif"; g.fillStyle = "#8fd6ff"; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText("OPEN MARKETS · ODDS NOW", 40, 52);
    g.font = "700 40px 'Baloo 2', system-ui, sans-serif";
    rows.slice(0, 7).forEach((r, i) => { const y = 118 + i * 54; g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(r.title, 40, y, 560); g.fillStyle = "#7cffb0"; g.textAlign = "right"; g.fillText(r.badge, W - 40, y); });
    if (!rows.length) { g.fillStyle = "rgba(255,255,255,.7)"; g.textAlign = "center"; g.fillText("No markets open right now", W / 2, H / 2); }
    boardTex.needsUpdate = true;
  };
  /** the props for the place, round the spots its pets stand on; and what of them is solid, to walk round */
  const dressRoom = (look: RoomLook, at: Array<{ x: number; z: number; h: number }>, rows: Array<{ title: string; badge: string }>) => {
    if (roomProps) { roomG.remove(roomProps); roomProps.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); if (m.material !== roomM.trim && m.material !== roomM.gold && m.material !== roomM.wall) (m.material as THREE.Material).dispose(); } }); }
    const g = new THREE.Group(); roomProps = g; roomG.add(g); roomRects = [];
    const solid = (x: number, z: number, w: number, d: number, h: number) => roomRects.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h });
    if (look.props === "podium") {
      // three steps for the first three, gold, with the cup itself behind the winner
      const cream = roomMat(0xfbf3e4, 0.3);
      for (const p of at.slice(0, 3)) { roomBox(g, 2.8, p.h, 2.4, cream, p.x, p.h / 2 + 0.2, p.z); roomBox(g, 2.84, 0.12, 2.44, roomM.gold, p.x, p.h + 0.2, p.z); solid(p.x, p.z, 2.8, 2.4, p.h); }
      const cup = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.8, 0], [0.75, 0.2], [0.25, 0.5], [0.2, 1.1], [0.5, 1.5], [1.2, 1.9], [1.4, 2.8], [1.25, 2.8], [1.15, 2], [0, 1.8]].map(([x, y]) => new THREE.Vector2(x, y)), 28), roomM.gold);
      cup.position.set(0, 0.2, -7.1); g.add(cup); roomBox(g, 2.2, 0.4, 1.4, cream, 0, 0.2, -7.1);
      for (const x of [-9.5, 9.5]) { roomBox(g, 0.12, 6, 0.12, roomM.gold, x, 3, -7.6); const flag = roomBox(g, 1.8, 2.6, 0.05, roomM.trim, x + (x < 0 ? 0.95 : -0.95), 4.6, -7.6); flag.rotation.y = 0; }
    } else if (look.props === "beds") {
      // a cushion for each pet, and a rug
      const rug = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 0.04, 40), roomMat(0xf3c9d6, 0.25)); rug.scale.z = 0.5; rug.position.set(0, 0.22, -2.4); g.add(rug);
      for (const p of at) { const c = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.15, 0.34, 24), roomMat([0xb48cff, 0x8fd6ff, 0xffc2e2, 0xffd27a][Math.abs(Math.round(p.x)) % 4], 0.28)); c.position.set(p.x, 0.37, p.z); g.add(c); }
      for (const x of [-10, 10]) { roomBox(g, 1.6, 2.2, 1.2, roomMat(0xc79a6a, 0.2), x, 1.3, -7.2); solid(x, -7.2, 1.6, 1.2, 2.2); }
    } else if (look.props === "stalls") {
      // a stall behind each pet: a counter and a striped awning on two posts
      const post = roomMat(0x7a4a2a, 0.2), cream = roomMat(0xfbf3e4, 0.3);
      for (const p of at) {
        const z = p.z - 1.5; roomBox(g, 2.6, 1.1, 0.9, post, p.x, 0.75, z); solid(p.x, z, 2.6, 0.9, 1.1);
        for (const dx of [-1.25, 1.25]) roomBox(g, 0.14, 3.4, 0.14, post, p.x + dx, 1.9, z - 0.3);
        for (let k = 0; k < 4; k++) roomBox(g, 0.66, 0.12, 1.5, k % 2 ? cream : roomM.trim, p.x - 0.99 + k * 0.66, 3.6, z + 0.1);
      }
    } else {
      // the odds board on the back wall, drawn from the markets' own numbers
      drawBoard(rows);
      const b = new THREE.Mesh(new THREE.PlaneGeometry(11, 5.5), new THREE.MeshBasicMaterial({ map: boardTex })); b.position.set(0, 2.95, -7.86); g.add(b);
      roomBox(g, 11.4, 5.9, 0.06, roomM.trim, 0, 2.95, -7.95);
      for (const p of at) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.2, 24), roomMat(0x2a6f97, 0.3)); c.position.set(p.x, 0.3, p.z); g.add(c); }
    }
  };
  const roomPetY = new Map<string, number>();
  /** the floor at a spot in the room: the boards, or a podium step */
  const roomGround = (x: number, z: number) => { const lx = x - ROOM_C.x, lz = z - ROOM_C.z; for (const r of roomRects) if (lx > r.x0 && lx < r.x1 && lz > r.z0 && lz < r.z1) return ROOM_FLOOR + r.h; return ROOM_FLOOR; };
  /** a spot kept in the room and off its props; `out` when it walks through the doorway */
  const inRoomAt = (x: number, z: number) => {
    let lx = x - ROOM_C.x, lz = z - ROOM_C.z; const out = lz > 7.3 && Math.abs(lx) < 1.8;
    lx = THREE.MathUtils.clamp(lx, -11.3, 11.3); lz = THREE.MathUtils.clamp(lz, -7.4, Math.abs(lx) < 1.8 ? 7.6 : 7.4);
    for (const r of roomRects) {
      const m = 0.65;
      if (lx > r.x0 - m && lx < r.x1 + m && lz > r.z0 - m && lz < r.z1 + m) {
        const L = lx - (r.x0 - m), R = r.x1 + m - lx, T = lz - (r.z0 - m), Bt = r.z1 + m - lz, k = Math.min(L, R, T, Bt);
        if (k === L) lx = r.x0 - m; else if (k === R) lx = r.x1 + m; else if (k === T) lz = r.z0 - m; else lz = r.z1 + m;
      }
    }
    return { x: ROOM_C.x + lx, z: ROOM_C.z + lz, out };
  };
  const inRoomBox = (x: number, z: number) => Math.abs(x - ROOM_C.x) < 11.4 && Math.abs(z - ROOM_C.z) < 7.6;
  let photo: { x: number; y: number; z: number } | null = null;
  const MOVE_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"];
  const placeAt = (at: CelebrateAt) => { if (at === "fountain") return FOUNTAIN; const b = BOXES.find((x) => x.place === at); return b ? { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 } : FOUNTAIN; };
  const halo = (color: number, size: number) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); s.scale.setScalar(size); s.layers.set(FLAT); return s; };
  // the column of light over wherever the story wants you next
  const beamCv = document.createElement("canvas"); beamCv.width = 4; beamCv.height = 128; { const g = beamCv.getContext("2d")!, r = g.createLinearGradient(0, 0, 0, 128); r.addColorStop(0, "rgba(255,255,255,0)"); r.addColorStop(1, "rgba(255,255,255,.75)"); g.fillStyle = r; g.fillRect(0, 0, 4, 128); }
  const beamTex = new THREE.CanvasTexture(beamCv), beamMat = new THREE.MeshBasicMaterial({ map: beamTex, color: 0xffd98f, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 70, 18, 1, true), beamMat); beam.visible = false; scene.add(beam);
  let objective: { x: number; z: number } | null = null;
  const LIT: Partial<Record<LandmarkId, { y: number; r: number; c: number; s: number }>> = { lighthouse: { y: 27, r: 1.72, c: 0xffe2a0, s: 22 }, stones: { y: 2.1, r: 0.85, c: 0x8ffcd4, s: 9 }, beacon: { y: 6.8, r: 1.3, c: 0xff9a3c, s: 17 }, shrine: { y: 2.2, r: 1.1, c: 0xbfe6ff, s: 12 } };
  const lit = new Map<LandmarkId, THREE.Group>();
  let sweep: THREE.Group | null = null;
  const lightUp = (id: LandmarkId) => {
    if (lit.has(id)) return;
    const l = LANDMARKS.find((x) => x.id === id)!, c = LIT[id]; if (!c) return;
    const g = new THREE.Group(); g.position.set(l.x, heightAt(l.x, l.z) + c.y, l.z);
    g.add(new THREE.Mesh(new THREE.SphereGeometry(c.r, 18, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c.c).multiplyScalar(2.2) })), halo(c.c, c.s));
    if (id === "lighthouse") {
      sweep = new THREE.Group();
      for (const sign of [0, Math.PI]) { const cone = new THREE.ConeGeometry(9, 150, 18, 1, true); cone.translate(0, -75, 0); cone.rotateZ(Math.PI / 2); const m = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false })); m.rotation.y = sign; sweep.add(m); }
      g.add(sweep);
    }
    scene.add(g); lit.set(id, g);
  };
  const pickups: Array<{ mesh: THREE.Group; x: number; z: number; y: number }> = [];
  const clearPickups = () => { for (const p of pickups) scene.remove(p.mesh); pickups.length = 0; };
  // When the story is done every lamp comes on, and the town keeps its own daylight. It used to slide most of the way
  // (0.72) to the night look as well; with the sun still up that was neither day nor night: the sky and fog went
  // milky, every window and awning glowed, and the whole picture read as glare. EVE is how far towards night the
  // finished town goes, and it stays at none until there is a real dusk to go to (the sun down, the shadows gone).
  const night = LOOKS.lantern, EVE = 0, skyU = sky.userData.u as { uZ: { value: THREE.Color }; uH: { value: THREE.Color }; uSun: { value: THREE.Color } }, glowMat = town.userData.glow as THREE.MeshBasicMaterial;
  const fogC = (scene.fog as THREE.FogExp2).color;
  const blend: Array<[THREE.Color, THREE.Color, THREE.Color]> = ([[skyU.uZ.value, night.zenith], [skyU.uH.value, night.horizon], [sea.uniforms.uSky.value, night.horizon], [sea.uniforms.uFog.value, night.fog], [sea.uniforms.uDeep.value, night.deep], [sea.uniforms.uShallow.value, night.shallow], [fogC, night.fog], [sun.color, night.sun], [hemi.color, night.hemiSky], [hemi.groundColor, night.hemiGround]] as Array<[THREE.Color, number]>).map(([c, to]) => [c, c.clone(), new THREE.Color(to)]);
  let eve = 0, eveTo = 0, eveApplied = -1;
  const skyGlow = (sky.userData.u as { uGlow: { value: number } }).uGlow, glow0 = skyGlow.value;
  const applyEve = () => {
    if (eve === eveApplied) return;
    eveApplied = eve; const k = eve * EVE;
    for (const [c, a, b] of blend) c.copy(a).lerp(b, k);
    sun.intensity = THREE.MathUtils.lerp(look.sunI, night.sunI, k); hemi.intensity = THREE.MathUtils.lerp(look.hemiI, night.hemiI, k); scene.environmentIntensity = THREE.MathUtils.lerp(look.env, night.env, k);
    // nightfall passes through a dusk: the horizon warms on the way down, then cools to the night's blue
    skyGlow.value = glow0 * (1 - k) + Math.sin(Math.min(1, k) * Math.PI) * 0.85;
    renderer.toneMappingExposure = THREE.MathUtils.lerp(look.exposure, night.exposure, k); glowMat.color.setScalar(0.5 + THREE.MathUtils.lerp(look.glow, night.glow, k) * 0.85); glowFor(THREE.MathUtils.lerp(look.glow, night.glow, k));
  };

  // ------------------------------------------------------------------ the picture
  const size = new THREE.Vector2();
  // The scene is drawn once into its own smoothed (4x) buffer, then copied into the composer's plain ones, where every
  // effect works. (Each effect used to write into a smoothed buffer of its own, which then had to be smoothed down
  // again: five full-screen passes of waste a frame, the dearest thing in the picture on a dense screen.)
  const sceneRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  const composer = new EffectComposer(renderer, target);
  const guard = new FullScreenQuad(new THREE.ShaderMaterial(GUARD)), guardU = (guard.material as THREE.ShaderMaterial).uniforms;
  const scenePass = new Pass(); scenePass.needsSwap = false;
  scenePass.render = (r: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) => { r.setRenderTarget(sceneRT); r.render(scene, camera); guardU.tDiffuse.value = sceneRT.texture; r.setRenderTarget(read); guard.render(r); };
  composer.addPass(scenePass);
  // the glow: lamps and lit windows by night, a glint on the water by day (GLOW). It is on at every rung, so the
  // picture is as bright on a slow computer as on a fast one, and doesn't change when one steps down.
  const bloomOf = (glow: number) => 0.04 + glow * 0.22;
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), bloomOf(look.glow), 0.35, 6);
  const knee = { value: 4 }, cap = { value: 1.5 };
  Object.assign(bloom.highPassUniforms, { uKnee: knee, uCap: cap }); bloom.materialHighPassFilter.fragmentShader = GLOW; bloom.materialHighPassFilter.needsUpdate = true;
  // By day only the hottest glints glow (the sun on the water, on gold), and gently: the glossy clay finish puts whole
  // sunlit treetops and the fountain's bowl several times brighter than white, and letting those glow is what washed
  // the picture out. As night falls the lamps and windows, far dimmer than a glint, join in.
  const glowFor = (g: number) => { const n = THREE.MathUtils.smoothstep((g - 0.7) / 0.9, 0, 0.6); bloom.strength = bloomOf(g); bloom.threshold = THREE.MathUtils.lerp(6, 1.3, n); knee.value = THREE.MathUtils.lerp(4, 0.5, n); cap.value = THREE.MathUtils.lerp(1.5, 2, n); };
  glowFor(look.glow);
  // ambient occlusion: the soft dark where things meet, under eaves, between stones, round a pet's feet; computers only
  const ao = new GTAOPass(scene, camera, 4, 4);
  ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.6, thickness: 2.2, scale: 1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  ao.blendIntensity = 0.85; ao.enabled = !phone;
  // the shading pass draws its own picture of the scene's shapes: see-through things (clouds, mist, smoke) and flat ones
  // that face the camera (name tags, bubbles: FLAT) would cast dark smudges in it as if solid, so they're left out of it
  { const see = [clouds.mesh, lowClouds.mesh, mist, puffMesh], draw = ao.render.bind(ao);
    ao.render = (...a: Parameters<typeof ao.render>) => { const was = see.map((m) => m.visible); for (const m of see) m.visible = false; camera.layers.disable(FLAT); draw(...a); camera.layers.enable(FLAT); see.forEach((m, i) => (m.visible = was[i])); }; }
  const rays = new ShaderPass(RAYS); rays.enabled = !phone;
  // the last pass: the grade for the screen (tone mapping and colour space, three's own), then the vignette and a touch
  // of colour in the same pass (they were a pass of their own), and every pixel opaque whatever came before
  // It sharpens too (SHARPEN), by `sharpen`: all of SHARP where the browser stretches the picture over a denser
  // screen, half of it where every pixel is drawn, and none at 0, which is the picture exactly as it was.
  const out = new OutputPass(), sharpen = { value: 0 }, texel = { value: new THREE.Vector2(1, 1) };
  let sharpMax = SHARP;
  const sharpFor = (pr: number) => sharpMax * THREE.MathUtils.clamp((window.devicePixelRatio || 1) / pr - 0.5, 0.5, 1);
  // three's last pass does the grade under switches for every kind of tone mapping; here it is written out for the
  // one the town uses (neutral, then the screen's sRGB curve: `renderer.toneMapping` above), from the same pieces,
  // so a pixel's neighbours can be tone-mapped too
  { const m = out.material as THREE.RawShaderMaterial;
    m.fragmentShader = `precision highp float;
      uniform sampler2D tDiffuse; uniform float uAmt, uSharp; uniform vec2 uPx; varying vec2 vUv;
      #include <tonemapping_pars_fragment>
      #include <colorspace_pars_fragment>
      vec3 toned(vec2 at) { return clamp(NeutralToneMapping(texture2D(tDiffuse, at).rgb), 0.0, 1.0); }
      void main() {
        vec3 e = toned(vUv);
        if (uSharp > 0.0) { ${SHARPEN} }
        e = sRGBTransferOETF(vec4(e, 1.0)).rgb;
        vec2 vd = vUv - 0.5; float vv = smoothstep(0.32, 0.86, length(vd)); e *= 1.0 - vv * uAmt;
        float vl = dot(e, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(mix(vec3(vl), e, 1.08), 1.0); }`;
    Object.assign(m.uniforms, { uAmt: { value: 0.28 }, uSharp: sharpen, uPx: texel }); m.needsUpdate = true; }
  composer.addPass(ao); composer.addPass(bloom); composer.addPass(rays); composer.addPass(out);
  const raysU = rays.uniforms as typeof RAYS.uniforms, sunScreen = new THREE.Vector3(), camFwd = new THREE.Vector3();
  const raysMax = look.stars > 0 ? 0.35 : look.id === "golden" ? 1.25 : 0.9;
  let baseFov = 52, chaseCam = false; // chaseCam: the flight camera is easing its own field of view
  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight, pr = pixelRatio();
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    if (!phone) {
      const W = Math.max(1, Math.round(w * pr)), H = Math.max(1, Math.round(h * pr));
      sceneRT.setSize(W, H); composer.setPixelRatio(pr); composer.setSize(w, h);
      ao.setSize(Math.round(W * 0.5), Math.round(H * 0.5)); // the shading is soft anyway: half the pixels
      bloom.setSize(Math.round(W * 0.5), Math.round(H * 0.5)); // and the glow softer still: it works from a quarter
      texel.value.set(1 / W, 1 / H); sharpen.value = sharpFor(pr);
    }
    camera.aspect = w / h; baseFov = w < h ? 66 : 52; if (!chaseCam) camera.fov = baseFov; camera.updateProjectionMatrix(); renderer.getDrawingBufferSize(size);
  };
  resize();
  // changing the canvas's size empties it: after the window changes it is drawn again at once, not left blank a frame
  let running = false;
  const ro = new ResizeObserver(() => { resize(); if (running && alive) paint(0); }); ro.observe(canvas);
  // the browser can take the graphics context away (a laptop waking, a phone back from another app, the graphics card
  // resetting, too many 3D pages open): the canvas then shows nothing, only the blue behind it, and never comes back by
  // itself. The page builds the town again on a fresh canvas, where you stood.
  const lost = (e: Event) => { e.preventDefault(); if (!alive || gone) return; gone = true; alive = false; cancelAnimationFrame(raf); opts.onLost?.(); };
  canvas.removeEventListener("webglcontextlost", lostEarly); canvas.addEventListener("webglcontextlost", lost);

  // ------------------------------------------------------------------ input
  const keys = new Set<string>();
  const joy = { x: 0, y: 0 };
  let sprint = false, wantJump = false;
  const cam = { yaw: me.heading + Math.PI, pitch: 0.34, dist: 10.5, actual: 10.5, lastDrag: -10, tx: me.x, ty: me.y + 1.5, tz: me.z };
  let drag: { id: number; x: number; y: number } | null = null;
  const typing = () => { const a = document.activeElement; return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement; };
  const onKey = (e: KeyboardEvent) => {
    if (photo) { if (!typing() && MOVE_KEYS.includes(e.code)) { e.preventDefault(); keys.add(e.code); } return; } // photo mode: the keys move the camera
    if (typing() || frozen) return; // a story line, a mini-game or the feeding sheet has the keys
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "ShiftLeft", "ShiftRight"].includes(e.code)) e.preventDefault();
    if (e.code === "Space") wantJump = true;
    if (e.code === "KeyE" || (e.code === "Enter" && !(document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLAnchorElement))) api.act();
    keys.add(e.code);
  };
  const onKeyUp = (e: KeyboardEvent) => { keys.delete(e.code); };
  const onBlur = () => keys.clear();
  const down = (e: PointerEvent) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    const k = phone ? 0.0085 : 0.0055;
    cam.yaw -= (e.clientX - drag.x) * k; cam.pitch = THREE.MathUtils.clamp(cam.pitch + (e.clientY - drag.y) * k, photo ? -0.35 : -0.08, photo ? 1.5 : 1.15);
    drag.x = e.clientX; drag.y = e.clientY; cam.lastDrag = clock;
  };
  const up = (e: PointerEvent) => { if (drag?.id === e.pointerId) drag = null; };
  const wheel = (e: WheelEvent) => { e.preventDefault(); cam.dist = THREE.MathUtils.clamp(cam.dist * Math.exp(e.deltaY * 0.0012), photo ? 2.5 : 4.5, photo ? 170 : 26); };
  window.addEventListener("keydown", onKey); window.addEventListener("keyup", onKeyUp); window.addEventListener("blur", onBlur);
  canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up); canvas.addEventListener("wheel", wheel, { passive: false });

  // ------------------------------------------------------------------ the frame
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let clock = 0, last = performance.now(), raf = 0, alive = true, vy = 0, grounded = true, speedNow = 0, vx = 0, vz = 0, leanNow = 0, landed = 0, frozen = false;
  let lastState = "", promptNow: Prompt | null = null;
  let fps = 60, calmFrom = 4.5; // the first seconds are a machine winding down from loading (quick, then a sag, then itself), and those after a jump are new patches: neither is a slow machine

  // ------------------------------------------------------------------ riding the ferry
  type Ride = { ferry: Ferry; to: Dock; path: ReturnType<typeof smooth>; d: number; speed: number; stage: "board" | "sail" | "land"; t: number; from: { x: number; z: number; y: number } };
  let ride: Ride | null = null;
  const sail = (fromId: string, toId: string) => {
    const f = ferries.find((q) => q.dock.id === fromId), to = DOCKS.find((d) => d.id === toId);
    if (!f || !to || f.away || ride || flight || drive || run) return false;
    const r = route(f.dock, to); if (!r) return false;
    r[r.length - 1] = dropOf(to);
    const path = smooth(r, 1.2);
    // most trips take 12 to 26 seconds, however far: the boat goes faster on a long one
    const speed = path.total / THREE.MathUtils.clamp(path.total / 24, 12, 26);
    ride = { ferry: f, to, path, d: 0, speed, stage: "board", t: 0, from: { x: me.x, z: me.z, y: me.y } };
    vx = vz = vy = speedNow = 0; grounded = true;
    return true;
  };
  const stepRide = (dt: number) => {
    if (!ride) return;
    const r = ride, f = r.ferry, hurry = sprint || keys.has("ShiftLeft") || keys.has("ShiftRight");
    const deck = (x: number, z: number) => ({ x, z, y: DECK + Math.sin(clock * 1.1 + f.phase) * 0.08 });
    if (r.stage === "board" || r.stage === "land") {
      // a hop from the pier into the boat, or out of it onto the far pier
      r.t = Math.min(1, r.t + dt / 0.75);
      const seat = deck(f.x - Math.sin(f.ry) * 0.2, f.z - Math.cos(f.ry) * 0.2), a = r.stage === "board" ? r.from : seat, b = r.stage === "board" ? seat : { x: r.to.stand.x, z: r.to.stand.z, y: heightAt(r.to.stand.x, r.to.stand.z) }, e = r.t * r.t * (3 - 2 * r.t);
      me.x = a.x + (b.x - a.x) * e; me.z = a.z + (b.z - a.z) * e; me.y = a.y + (b.y - a.y) * e + Math.sin(r.t * Math.PI) * 1.4;
      me.heading = angle(dampAngle(me.heading, Math.atan2(b.x - a.x, b.z - a.z), 10, dt));
      if (r.t >= 1) {
        if (r.stage === "board") { r.stage = "sail"; r.t = 0; }
        else {
          // ashore: the boat goes home on its own, quicker without a passenger
          const back = route(r.to, f.dock); if (back) { back[0] = { x: f.x, z: f.z }; f.away = { path: smooth(back, 1.5), d: 0 }; } else { f.x = f.dock.berth.x; f.z = f.dock.berth.z; f.ry = f.dock.berth.ry; }
          ride = null; me.y = heightAt(me.x, me.z); grounded = true; updatePrompt(); stream();
        }
      }
      return;
    }
    r.d += r.speed * (hurry ? 2 : 1) * Math.min(1, 0.25 + r.d / 18) * dt; // eases away from the pier
    const p = along(r.path, r.d); f.x = p.x; f.z = p.z; f.ry = dampAngle(f.ry, p.ry, r.d < 4 ? 2 : 4, dt);
    const seat = deck(f.x - Math.sin(f.ry) * 0.2, f.z - Math.cos(f.ry) * 0.2); me.x = seat.x; me.z = seat.z; me.y = seat.y; me.heading = f.ry;
    if (clock - cam.lastDrag > 1.2) cam.yaw = dampAngle(cam.yaw, f.ry + Math.PI, 1.2, dt);
    if (r.d >= r.path.total - 0.05) { r.stage = "land"; r.t = 0; r.from = { x: me.x, z: me.z, y: me.y }; f.ry = dampAngle(f.ry, r.to.berth.ry, 1, 1); }
  };
  const stepFerries = (dt: number) => {
    let wakeOn: Ferry | null = null;
    for (const f of ferries) {
      const near = hyp(f.x - me.x, f.z - me.z) < 260; f.boat.visible = near;
      if (f.away && ride?.ferry !== f) {
        f.away.d += 30 * Math.min(1, 0.3 + f.away.d / 20) * dt; const p = along(f.away.path, f.away.d); f.x = p.x; f.z = p.z; f.ry = dampAngle(f.ry, p.ry, 3, dt);
        if (f.away.d >= f.away.path.total) { f.away = null; f.x = f.dock.berth.x; f.z = f.dock.berth.z; }
        if (near) wakeOn ??= f;
      } else if (!f.away && ride?.ferry !== f) f.ry = dampAngle(f.ry, f.dock.berth.ry, 1.5, dt);
      if (!near) continue;
      const moving = ride?.ferry === f && ride.stage === "sail" || !!f.away;
      f.boat.position.set(f.x, Math.sin(clock * 1.1 + f.phase) * 0.08, f.z);
      f.boat.rotation.set(Math.sin(clock * 0.8 + f.phase) * (moving ? 0.03 : 0.04), f.ry, Math.sin(clock * 0.95 + f.phase * 2) * (moving ? 0.05 : 0.035));
      if (ride?.ferry === f && ride.stage === "sail") wakeOn = f;
    }
    wake.visible = !!wakeOn;
    if (wakeOn) { wake.position.set(wakeOn.x, 0.05, wakeOn.z); wake.rotation.y = wakeOn.ry; wakeMat.opacity = damp(wakeMat.opacity, 0.32, 3, dt); } else wakeMat.opacity = 0;
  };

  // ------------------------------------------------------------------ driving a go-kart
  let drive: { i: number } | null = null, kartsOn = true;
  const enterKart = (i: number) => {
    if (drive || ride || flight || inArena || room || !kartsOn || !karts[i]) return false;
    drive = { i }; karts[i].v = 0; vx = vz = vy = speedNow = 0; grounded = true; landed = 1; cam.lastDrag = -10;
    return true;
  };
  // Where a pet can stand next to a kart: whichever side has room, else behind it or in front (a pier is narrow).
  const beside = (k: { x: number; z: number; h: number }, off = 2.5) => {
    const sx = Math.cos(k.h), sz = -Math.sin(k.h), fx = Math.sin(k.h), fz = Math.cos(k.h);
    for (const [a, b] of [[off, 0], [-off, 0], [0, -off - 0.5], [0, off + 0.5]]) { const q = pushOut(k.x + sx * a + fx * b, k.z + sz * a + fz * b); if (walkable(q.x, q.z) && !insideBox(q.x, q.z)) return q; }
    return null;
  };
  const leaveKart = () => {
    if (!drive) return;
    const k = karts[drive.i]; k.v = 0; k.pitch = k.roll = 0; k.y = heightAt(k.x, k.z); placeKart(drive.i, k); drive = null;
    const q = beside(k); if (q) { me.x = q.x; me.z = q.z; }
    me.y = heightAt(me.x, me.z); vx = vz = vy = speedNow = leanNow = 0; grounded = true; landed = 1; me.root.rotation.x = me.root.rotation.z = 0;
  };
  let kartPinned = 0; // how long the kart has pushed on something without getting anywhere
  const stepDrive = (dt: number) => {
    if (!drive) return;
    const k = karts[drive.i];
    const go = THREE.MathUtils.clamp((keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) + joy.y, -1, 1);
    const turn = THREE.MathUtils.clamp((keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) + joy.x, -1, 1);
    // quickest on a road, a fair bit slower over grass and sand; Shift (or the stick pushed right out) is the boost
    const top = (pathMask(k.x, k.z) > 0.25 ? 21 : 14.5) * (sprint || keys.has("ShiftLeft") || keys.has("ShiftRight") ? 1.35 : 1);
    if (go > 0.05) k.v = damp(k.v, top * go, k.v < 0 ? 5 : 1.5, dt); else if (go < -0.05) k.v = k.v > 0.6 ? damp(k.v, 0, 4.5, dt) : damp(k.v, 7 * go, 2.5, dt); else k.v = damp(k.v, 0, 1.1, dt);
    if (Math.abs(k.v) < 0.06 && Math.abs(go) < 0.05) k.v = 0;
    // it steers like a kart: not at all standing still, most at a trot, less flat out, and the other way in reverse
    k.h = angle(k.h - turn * 2.5 * Math.min(1, Math.abs(k.v) / 5) / (1 + Math.abs(k.v) / 34) * Math.sign(k.v || 1) * dt);
    // (it squeezes through what a pet squeezes through: the lanes between buildings and lamp posts are that narrow)
    const moved = (nx: number, nz: number) => { const q = others(pushOut(nx, nz, 0.9)); return walkable(q.x, q.z) && !insideBox(q.x, q.z) ? q : null; };
    let slip = 0; // which way it is being turned aside by what it touches (+1 the heading going up)
    const s0 = Math.sin(k.h), c0 = Math.cos(k.h), px = k.x, pz = k.z, fx = px + s0 * k.v * dt, fz = pz + c0 * k.v * dt, q = moved(fx, fz) ?? moved(fx, pz) ?? moved(px, fz);
    if (q) {
      k.x = THREE.MathUtils.clamp(q.x, B.x0, B.x1); k.z = THREE.MathUtils.clamp(q.z, B.z0, B.z1);
      // Touching a wall, a tree or the water's edge: it keeps the speed that still carries it along, and its nose comes
      // round to run beside whatever it touched. (Losing all its speed at a touch made every lamp post a dead stop.)
      if (hyp(q.x - fx, q.z - fz) > 0.02 && dt > 0) {
        const mx = k.x - px, mz = k.z - pz, dir = Math.sign(k.v) || 1, on = (mx * s0 + mz * c0) / dt;
        // (any movement at all counts: held to a crawl by what it touches, it covers a few millimetres a frame, and
        // when this waited for two centimetres a kart nose-on to the fountain's rim crept round it for ten seconds)
        if (hyp(mx, mz) > 0.003) k.h = angle(dampAngle(k.h, Math.atan2(mx * dir, mz * dir), 7, dt));
        k.v = dir * Math.min(Math.abs(k.v), Math.max(0, on * dir) + 1.2);
        kartPinned = hyp(mx, mz) < Math.abs(k.v) * dt * 0.2 ? kartPinned + dt : 0;
        slip = hyp(mx, mz) > 0.002 ? Math.sign(angle(Math.atan2(mx * dir, mz * dir) - k.h)) : 0;
      } else kartPinned = 0;
    } else { k.v *= -0.2; kartPinned += dt; } // nowhere to go: it bounces back a little
    // Pinned (pushing on and getting nowhere): the nose comes round to the nearest side with open ground ahead (the
    // side it is already slipping to first, else the driver's own), and it drives out. A bench a metre off the Library's wall makes a pocket at a road's
    // corner, and a kart that slid into it sat there for five seconds with no steering to speak of. (More steering
    // at a touch is not the cure: it fights the slide along a wall, and the kart crept round the fountain.)
    if (kartPinned > 0.3 && go > 0.05) {
      const open = (h: number) => [1.4, 2.8].every((d) => { const x = k.x + Math.sin(h) * d, z = k.z + Math.cos(h) * d, o = pushOut(x, z, 0.9); return walkable(x, z) && !insideBox(x, z) && hyp(o.x - x, o.z - z) < 0.05; });
      const first = slip || (turn > 0.05 ? -1 : 1); // D steers to the right, which is the heading going down
      for (const a of [0.5, 0.9, 1.3, 1.7, 2.2]) { const side = open(k.h + first * a) ? first : open(k.h - first * a) ? -first : 0; if (side) { k.h = angle(k.h + side * Math.min(a, 2.6 * dt)); break; } }
    }
    // it sits on the ground under it, nose up on a rise (a bridge's edge counts as level: no tipping towards the water)
    const sn = Math.sin(k.h), cs = Math.cos(k.h), c = heightAt(k.x, k.z), at = (x: number, z: number) => Math.max(heightAt(x, z), c - 0.4);
    const hf = at(k.x + sn * 1.3, k.z + cs * 1.3), hb = at(k.x - sn * 1.3, k.z - cs * 1.3), hl = at(k.x + cs * 0.95, k.z - sn * 0.95), hr = at(k.x - cs * 0.95, k.z + sn * 0.95);
    k.y = damp(k.y, Math.max(c, (hf + hb) / 2, (hl + hr) / 2), 16, dt); k.pitch = damp(k.pitch, -Math.atan2(hf - hb, 2.6), 9, dt); k.roll = damp(k.roll, Math.atan2(hl - hr, 1.9), 9, dt);
    placeKart(drive.i, k);
    me.x = k.x - sn * 0.16; me.z = k.z - cs * 0.16; me.y = k.y + 0.52; me.heading = k.h; grounded = true; speedNow = 0; vx = vz = vy = 0;
    leanNow = damp(leanNow, turn * 0.2 * Math.min(1, Math.abs(k.v) / 10), 8, dt);
    // the camera swings round behind a kart on the move, unless the player has just turned it
    if (clock - cam.lastDrag > 1.1 && k.v > 1.5) cam.yaw = dampAngle(cam.yaw, k.h + Math.PI, 2.6 * Math.min(1, k.v / 9), dt);
  };

  // ------------------------------------------------------------------ the Kibble Grand Prix
  // A race round Kartwheel Cay. lib/world/race.ts does the driving and keeps the score; this draws it. The player's
  // pet and each rival get one of the spare karts; the rivals are pets put out for the race, like the arena's duellists.
  const circuit = makeCircuit(phone); scene.add(outside(circuit.group));
  type Run = { R: Race; mine: { slot: number }; /** each rival's kart, whether or not its pet's model has arrived */ karts: Map<string, { slot: number }>; use: boolean; slide: Map<string, number>; lit: number; /** players in a live race, not drawn as walkers while it is on */ hide: Set<string>; /** whether the town's own karts were switched on before it */ kartsWere: boolean };
  let run: Run | null = null, raceDrift = false;
  // sparks off a drifting kart's back wheels (blue, then orange, then pink), flame from a boost, dust off the sand
  const FX = phone ? 150 : 340, fxPos = new Float32Array(FX * 3).fill(-99), fxCol = new Float32Array(FX * 3), fxVel = new Float32Array(FX * 3), fxLife = new Float32Array(FX); let fxNext = 0;
  const fxGeo = new THREE.BufferGeometry(); fxGeo.setAttribute("position", new THREE.BufferAttribute(fxPos, 3)); fxGeo.setAttribute("color", new THREE.BufferAttribute(fxCol, 3));
  const fx = new THREE.Points(fxGeo, new THREE.PointsMaterial({ size: 0.62, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }));
  fx.frustumCulled = false; fx.layers.set(FLAT); fx.visible = false; scene.add(fx);
  const fxC = new THREE.Color(), SPARK = [0xffffff, 0x5fc8ff, 0xffa23c, 0xff5fd0];
  const puff = (x: number, y: number, z: number, ux: number, uy: number, uz: number, hex: number, life: number) => {
    const i = fxNext * 3; fxPos[i] = x; fxPos[i + 1] = y; fxPos[i + 2] = z; fxVel[i] = ux; fxVel[i + 1] = uy; fxVel[i + 2] = uz; fxC.setHex(hex); fxCol[i] = fxC.r; fxCol[i + 1] = fxC.g; fxCol[i + 2] = fxC.b; fxLife[fxNext] = life; fxNext = (fxNext + 1) % FX;
  };
  const stepFx = (dt: number) => {
    let any = false; const fade = Math.exp(-dt * 3.2);
    for (let k = 0; k < FX; k++) { if (fxLife[k] <= 0) continue; const i = k * 3; fxLife[k] -= dt; if (fxLife[k] <= 0) { fxPos[i + 1] = -99; continue; } any = true; fxPos[i] += fxVel[i] * dt; fxPos[i + 1] += fxVel[i + 1] * dt; fxPos[i + 2] += fxVel[i + 2] * dt; fxVel[i + 1] -= 7 * dt; fxCol[i] *= fade; fxCol[i + 1] *= fade; fxCol[i + 2] *= fade; }
    if (any || fx.visible) { fxGeo.attributes.position.needsUpdate = true; fxGeo.attributes.color.needsUpdate = true; } fx.visible = any;
  };
  const startRace = (o: { rivals: WorldPet[]; laps: number; level: Level; assist: boolean; live?: LiveGrid }) => {
    if (run || ride || flight || inArena || room || photo) return false;
    const g = o.live ? o.live.grid.slice(0, 8) : []; if (o.live && g.filter((q) => q.who === "you").length !== 1) return false;
    if (drive) leaveKart();
    const kartsWere = kartsOn; kartsOn = false; guideTo = null; aim();
    let R: Race;
    if (o.live) {
      // a live race: the grid is the host's, the same on every machine; a guest's machine drives only its own kart
      R = createRace({ entrants: g.map((q, i) => (q.who === "you" ? { id: "me", name: opts.me.name, you: true } : { id: `race:${i}`, name: q.pet.name, remote: q.who === "remote" || !o.live!.host })), laps: o.laps, level: o.level, assist: o.assist, seed: o.live.seed, grid: true, guest: !o.live.host });
      g.forEach((q, i) => { if (q.who !== "you") api.addPlayer({ id: `race:${i}`, pet: q.pet }); });
    } else {
      const rivals = o.rivals.slice(0, 7); R = createRace({ entrants: [...rivals.map((q, i) => ({ id: `race:${i}`, name: q.name })), { id: "me", name: opts.me.name, you: true }], laps: o.laps, level: o.level, assist: o.assist, seed: (Math.random() * 2 ** 31) | 0 });
      rivals.forEach((pet, i) => api.addPlayer({ id: `race:${i}`, pet }));
    }
    const mine = { slot: -1 }; lendKart(mine, true);
    run = { R, mine, karts: new Map(), use: false, slide: new Map(), lit: 0, hide: new Set(o.live?.hide ?? []), kartsWere }; raceDrift = false; circuit.setLights(0, false);
    const q = R.racers.find((r) => r.you)!; me.x = q.x; me.z = q.z; me.heading = q.h; vx = vz = vy = speedNow = 0; grounded = true; keys.clear();
    cam.yaw = q.h + Math.PI + 2.3; cam.pitch = 0.24; cam.dist = 8; cam.actual = 11; cam.tx = q.x; cam.tz = q.z; cam.ty = TOWN_Y + 1.9; cam.lastDrag = -9;
    calmFrom = clock + 3; stepRun(0.0001); updatePrompt(); stream();
    return true;
  };
  const endRace = () => {
    if (!run) return;
    for (let i = 0; i < 8; i++) api.removePlayer(`race:${i}`);
    // (everyone in a live race comes back to the paddock: side by side, not all on one spot)
    const mySlot = run.R.racers.find((r) => r.you)?.slot ?? 0, across = (mySlot - (run.R.racers.length - 1) / 2) * 1.7;
    for (const k of run.karts.values()) lendKart(k, false);
    lendKart(run.mine, false); kartsOn = run.kartsWere; run = null; raceDrift = false;
    circuit.setLights(0, false); circuit.setPuddles([]); circuit.setYarn([], 0); circuit.setBubbles([], 0);
    me.x = PADDOCK.x + across; me.z = PADDOCK.z + 3.4; me.y = heightAt(me.x, me.z); me.heading = 0; /* facing the open paddock, not the back of the grandstand */ me.root.rotation.x = me.root.rotation.z = 0; vx = vz = vy = speedNow = leanNow = 0; grounded = true; keys.clear();
    cam.yaw = me.heading + Math.PI; cam.pitch = 0.3; cam.dist = 8; cam.tx = me.x; cam.tz = me.z; cam.ty = me.y + 1.5; cam.actual = cam.dist; cam.lastDrag = clock;
    calmFrom = clock + 3; updatePrompt(); stream();
  };
  const bubbleAt: Array<{ x: number; y: number; z: number }> = [], pudAt: Array<{ x: number; z: number }> = [], yarnAt: Array<{ x: number; z: number }> = [], SIDES = [-1, 1];
  const raceIn = { steer: 0, gas: false, brake: false, drift: false, use: false }, kartAt = { x: 0, z: 0, y: 0, h: 0, pitch: 0, roll: 0 };
  const stepRun = (dt: number) => {
    const u = run!, R = u.R, down = (a: string, b: string) => keys.has(a) || keys.has(b);
    const steer = THREE.MathUtils.clamp((down("KeyD", "ArrowRight") ? 1 : 0) - (down("KeyA", "ArrowLeft") ? 1 : 0) + joy.x, -1, 1), brake = down("KeyS", "ArrowDown") || joy.y < -0.55;
    // A phone has no pedal: once the lights are green the kart goes by itself there, and the stick pulled back brakes.
    // While they count down it waits, as a kart with a pedal does: pushing the stick forward on the last light is its
    // flying start. (Going "by itself" from the first light was read as a foot down too early, and every phone stalled.)
    const gas = !brake && (down("KeyW", "ArrowUp") || joy.y > 0.3 || (phone && R.state !== "count"));
    const inp = raceIn; inp.steer = steer; inp.gas = gas; inp.brake = brake; inp.drift = raceDrift || keys.has("Space") || down("ShiftLeft", "ShiftRight"); inp.use = u.use; u.use = false;
    // (a long frame is run as two steps: the race is the same race at 30 frames a second as at 60)
    if (dt > 0.024) { stepRace(R, dt / 2, inp); inp.use = false; stepRace(R, dt / 2, inp); } else stepRace(R, dt, inp);
    for (const e of R.events) {
      if (e.k === "count") { u.lit = e.n === 3 ? 2 : e.n === 2 ? 4 : 5; circuit.setLights(u.lit, false); }
      else if (e.k === "go") circuit.setLights(5, true);
      else if (e.k === "finish" && e.who === "me") { const g = circuit.lights[2].position; fireworks.burst(g.x, TOWN_Y + 9, g.z, e.place === 1 ? "gold" : "mixed", e.place <= 3 ? 6 : 3); }
      opts.onRace?.(e);
    }
    R.events.length = 0;
    if (run !== u) return; // (the page ended the race on hearing of something: nothing more to draw)
    bubbleAt.length = 0;
    for (const r of R.racers) {
      const sl = damp(u.slide.get(r.id) ?? 0, r.drift * 0.44, 9, dt); u.slide.set(r.id, sl);
      const lift = r.rescue > 0 ? Math.sin((1 - r.rescue / 1.3) * Math.PI) * 2.6 : 0, hop = r.hop > 0 ? Math.sin((1 - r.hop / 0.26) * Math.PI) * 0.42 : 0;
      // the nose turned into the slide, and round and round after a hit: the look of it only, the race is run on r.h
      const yaw = r.h - sl + (r.spin > 0 && !reduced ? r.spin * 11 : 0), y = TOWN_Y + 0.06 + lift + hop, fx0 = Math.sin(yaw), fz0 = Math.cos(yaw);
      const k = kartAt; k.x = r.x; k.z = r.z; k.y = y; k.h = yaw; k.pitch = r.boost > 0 ? -0.07 : 0; k.roll = sl * 0.16;
      if (r.you) {
        placeKart(u.mine.slot, k); me.x = r.x - fx0 * 0.16; me.z = r.z - fz0 * 0.16; me.y = y + 0.52; me.heading = yaw; me.root.rotation.x = k.pitch; me.root.rotation.z = k.roll;
        leanNow = damp(leanNow, steer * 0.2 * Math.min(1, r.v / 10), 8, dt);
      } else {
        // its kart is there from the first frame; the pet sits in it once its model has arrived (or never, if it never does)
        let ks = u.karts.get(r.id); if (!ks) { ks = { slot: -1 }; lendKart(ks, true); u.karts.set(r.id, ks); } if (ks.slot >= 0) placeKart(ks.slot, k);
        const m = remotes.get(r.id);
        if (m) { m.root.rotation.order = "YXZ"; m.x = m.tx = r.x - fx0 * 0.16; m.z = m.tz = r.z - fz0 * 0.16; m.y = y + 0.52; m.heading = m.th = yaw; m.placed = true; m.root.visible = true; m.blob.visible = false; m.root.rotation.x = k.pitch; m.root.rotation.z = k.roll; animate(m, false, 0, dt); m.blob.visible = false;
          // its name, small, and not at all when it is right in front of the camera
          const far = hyp3(camera.position.x - r.x, camera.position.y - y, camera.position.z - r.z); m.tag.visible = far > 9; m.tag.scale.set(2.3, 0.52, 1); }
      }
      if (r.bubble > 0) bubbleAt.push({ x: r.x, y, z: r.z });
      if (reduced || r.rescue > 0) continue;
      // what comes off the back of it
      const bx = r.x - fx0 * 1.25, bz = r.z - fz0 * 1.25, rx = fz0, rz = -fx0, back = -r.v * 0.22;
      if (r.drift) for (const side of SIDES) { if (Math.random() < (phone ? 0.5 : 0.9)) puff(bx + rx * side * 1.0, y + 0.22, bz + rz * side * 1.0, fx0 * back + (Math.random() - 0.5) * 3, 1.6 + Math.random() * 2.4, fz0 * back + (Math.random() - 0.5) * 3, SPARK[r.stage], r.stage ? 0.36 : 0.2); }
      if (r.boost > 0) for (let n = phone ? 1 : 2; n > 0; n--) puff(bx + (Math.random() - 0.5) * 0.5, y + 0.55, bz + (Math.random() - 0.5) * 0.5, -fx0 * 7 + (Math.random() - 0.5) * 2, 0.6 + Math.random() * 1.6, -fz0 * 7 + (Math.random() - 0.5) * 2, Math.random() < 0.5 ? 0xffb347 : 0xff5a2a, 0.3);
      if (r.surface && r.v > 6 && Math.random() < 0.5) puff(bx + (Math.random() - 0.5) * 1.4, y + 0.2, bz + (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 2, 1.2 + Math.random(), (Math.random() - 0.5) * 2, r.surface === 1 ? 0x8a7a55 : 0x4f8a3c, 0.45);
      // (off the side the wall is on: the kart's right is the other way from `rx`, which points to its left)
      if (r.scrape && r.v > 4) { const side = r.off > 0 ? -1 : 1; puff(r.x + rx * side, y + 0.4, r.z + rz * side, (Math.random() - 0.5) * 5, 2 + Math.random() * 2, (Math.random() - 0.5) * 5, 0xffe08a, 0.25); }
    }
    pudAt.length = 0; yarnAt.length = 0; for (const h of R.hazards) (h.kind === "puddle" ? pudAt : yarnAt).push(h);
    circuit.setPuddles(pudAt); circuit.setYarn(yarnAt, clock); circuit.setBubbles(bubbleAt, clock);
    speedNow = 0; grounded = true; vx = vz = vy = 0;
  };
  const raceView = (): RaceView | null => {
    if (!run) return null;
    const R = run.R, r = R.racers.find((q) => q.you)!, lead = Math.max(...R.racers.map((q) => q.total)), next = r.stage >= 3 ? 1 : (r.charge - (r.stage ? STAGES[r.stage - 1] : 0)) / (STAGES[Math.min(2, r.stage)] - (r.stage ? STAGES[r.stage - 1] : 0));
    return {
      state: R.state, t: R.t, lap: THREE.MathUtils.clamp(r.lap + 1, 1, R.laps), laps: R.laps, place: r.place, of: R.racers.length, item: r.item, rolling: r.rolling > 0, drifting: r.drift !== 0, stage: r.stage, charge: THREE.MathUtils.clamp(next, 0, 1),
      boost: r.boost, speed: r.v / TOP, wrong: r.wrong > 1, rescue: r.rescue > 0, lastLap: r.lastLap, bestLap: r.bestLap, time: r.time,
      order: [...R.racers].sort((a, b) => a.place - b.place).map((q) => ({ id: q.id, name: q.name, you: q.you, place: q.place, time: q.left ? null : q.time, lap: q.lap, gap: lead - q.total, slot: q.slot, left: q.left })),
      live: R.guest || R.racers.some((q) => q.remote),
    };
  };

  // ------------------------------------------------------------------ flying the seaplane
  type Fly = { plane: Plane; stage: "board" | "air" | "leave"; t: number; from: { x: number; z: number; y: number }; to: Hangar | null };
  let flight: Fly | null = null, boosting = false;
  const seatV = new THREE.Vector3();
  const seatOf = (p: Plane) => { p.group.updateMatrixWorld(); return seatV.set(0, SEAT.y, SEAT.z).applyMatrix4(p.group.matrixWorld); };
  const placePlane = (p: Plane) => {
    const f = p.f, afloat = f.y < 0.3, bob = afloat ? Math.sin(clock * 1.1 + p.phase) * 0.07 : 0;
    p.group.position.set(f.x, f.y + bob, f.z); p.group.rotation.set(f.pitch + (afloat ? Math.sin(clock * 0.8 + p.phase) * 0.02 : 0), f.yaw, f.roll + (afloat ? Math.sin(clock * 0.95 + p.phase) * 0.03 : 0));
    p.prop.rotation.z += dt0 * (1.5 + f.prop * 55); p.disc.visible = f.prop > 0.55;
  };
  let dt0 = 0;
  const fly = (dockId: string, toId: string | null) => {
    const p = planeOf(dockId); if (!p || p.busy || p.at !== p.home || p.f.stage !== "park" || ride || flight || drive || run) return false;
    const to = toId ? HANGARS.find((h) => h.dock.id === toId) ?? null : null;
    flight = { plane: p, stage: "board", t: 0, from: { x: me.x, z: me.z, y: me.y }, to }; p.busy = true;
    vx = vz = vy = speedNow = 0; grounded = true;
    return true;
  };
  const stepFlight = (dt: number) => {
    if (!flight) return;
    const r = flight, p = r.plane;
    if (r.stage === "board" || r.stage === "leave") {
      // a big hop from the pier into the cockpit, or out of it onto the pier
      r.t = Math.min(1, r.t + dt / 1.05);
      const seat = seatOf(p), stand = p.at.dock.stand, a = r.stage === "board" ? r.from : { x: seat.x, y: seat.y, z: seat.z }, b = r.stage === "board" ? { x: seat.x, y: seat.y, z: seat.z } : { x: stand.x, z: stand.z, y: heightAt(stand.x, stand.z) }, e = r.t * r.t * (3 - 2 * r.t);
      me.x = a.x + (b.x - a.x) * e; me.z = a.z + (b.z - a.z) * e; me.y = a.y + (b.y - a.y) * e + Math.sin(r.t * Math.PI) * 2.6;
      me.heading = angle(dampAngle(me.heading, r.stage === "board" ? p.f.yaw : Math.atan2(b.x - a.x, b.z - a.z), 10, dt));
      if (r.t >= 1) {
        if (r.stage === "board") { r.stage = "air"; takeOff(p.f, p.at, r.to ? landingAt(r.to, p) : null); }
        else {
          flight = null; p.busy = false; me.y = heightAt(me.x, me.z); grounded = true; me.root.rotation.x = me.root.rotation.z = 0; updatePrompt(); stream();
          if (p.at !== p.home) p.back = 2.5; // a moment, then it flies itself home
        }
      }
      return;
    }
    const left = (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) - (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - joy.x;
    const up = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) + joy.y;
    boosting = sprint || keys.has("ShiftLeft") || keys.has("ShiftRight");
    // touching the stick takes the plane back from the autopilot, once it's up and away
    if (p.f.auto && (Math.abs(left) > 0.3 || Math.abs(up) > 0.3) && p.f.stage === "fly") setAuto(p.f, null);
    const target = p.f.auto;
    const down = flyStep(p.f, { turn: left, climb: up, boost: boosting }, dt);
    placePlane(p);
    const seat = seatOf(p); me.x = seat.x; me.y = seat.y; me.z = seat.z; me.heading = p.f.yaw;
    if (down && target) { p.at = target; r.stage = "leave"; r.t = 0; updatePrompt(); }
  };
  const aloft: Array<{ x: number; y: number; z: number }> = [];
  const airborne = () => { aloft.length = 0; for (const p of planes) if (p.f.y > 3) aloft.push(p.f); for (const rp of ridePlanes.values()) if (rp.group.visible) aloft.push(rp.group.position); return aloft; };
  const stepPlanes = (dt: number) => {
    dt0 = dt;
    for (const p of planes) {
      if (flight?.plane === p) continue;
      const f = p.f;
      if (f.stage !== "park") { const target = f.auto; if (flyStep(f, null, dt) && target) { p.at = target; if (p.at !== p.home) p.back = 2.5; } }
      else if (p.back > 0 && (p.back -= dt) <= 0) takeOff(f, p.at, landingAt(p.home, p));
      const near = hyp(f.x - me.x, f.z - me.z) < (f.y > 5 ? 700 : 300); p.group.visible = near;
      if (near) placePlane(p);
    }
    // the smoke: a puff every few metres while boosting, swelling and fading away
    const f = flight?.stage === "air" ? flight.plane.f : null;
    if (f && boosting && f.y > 2 && clock > puffNext) { const q = puffs[puffAt++ % PUFFS]; q.x = f.x - Math.sin(f.yaw) * 3.8; q.z = f.z - Math.cos(f.yaw) * 3.8; q.y = f.y + 1.25; q.age = 0; puffNext = clock + 0.07; }
    if (puffs.some((q) => q.age < 1.7)) puffs.forEach((q, i) => { q.age += dt; const k = q.age / 1.6; puffO.position.set(q.x, q.y + q.age * 0.8, q.z); puffO.scale.setScalar(k < 1 ? (0.5 + k * 1.6) * (1 - k * k) : 0); puffO.updateMatrix(); puffMesh.setMatrixAt(i, puffO.matrix); });
    puffMesh.instanceMatrix.needsUpdate = true;
  };

  /** Other pets and the visitors' stands are solid too: a pet walks round them, not through. */
  const others = (p: { x: number; z: number }) => {
    const push = (x: number, z: number, min: number) => { const dx = p.x - x, dz = p.z - z, d = hyp(dx, dz); if (d < min && d > 1e-4) { p.x = x + (dx / d) * min; p.z = z + (dz / d) * min; } };
    for (const n of npcs) if (n.root.visible) push(n.x, n.z, 1.25);
    for (const r of remotes.values()) if (r.root.visible) push(r.x, r.z, 1.3);
    if (!room) for (const g of guests) push(g.x, g.z, 1.55); // the room is over the lawn: the stands are down there
    return p;
  };
  const stepMove = (dt: number) => {
    const ix = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) + joy.x;
    const iz = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) + joy.y;
    const mag = Math.min(1, hyp(ix, iz)), run = sprint || keys.has("ShiftLeft") || keys.has("ShiftRight"), sn = Math.sin(cam.yaw), cs = Math.cos(cam.yaw);
    const len = hyp(ix, iz) || 1, dx = (ix / len) * cs - (iz / len) * sn, dz = -(ix / len) * sn - (iz / len) * cs, want = mag * (run ? 15 : 9.5);
    const k = mag > 0.02 ? (grounded ? 11 : 3.5) : grounded ? 13 : 1.2;
    vx = damp(vx, dx * want, k, dt); vz = damp(vz, dz * want, k, dt);
    let gate = false;
    const moved = (nx: number, nz: number) => {
      if (inArena) { const q = onSand(nx, nz); gate ||= q.out; return others({ x: q.x, z: q.z }); }
      if (room) { const q = inRoomAt(nx, nz); gate ||= q.out; return others({ x: q.x, z: q.z }); }
      const p = others(pushOut(nx, nz)); return walkable(p.x, p.z) && !insideBox(p.x, p.z) ? p : null;
    };
    const fx = me.x + vx * dt, fz = me.z + vz * dt;
    const p = moved(fx, fz) ?? moved(fx, me.z) ?? moved(me.x, fz);
    if (p) { me.x = THREE.MathUtils.clamp(p.x, B.x0, B.x1); me.z = THREE.MathUtils.clamp(p.z, B.z0, B.z1); } else { vx *= 0.5; vz *= 0.5; }
    speedNow = hyp(vx, vz);
    if (speedNow > 0.4) {
      const before = me.heading; me.heading = angle(dampAngle(me.heading, Math.atan2(vx, vz), 13, dt));
      leanNow = damp(leanNow, THREE.MathUtils.clamp(angle(me.heading - before) / Math.max(dt, 0.001) * 0.05, -0.32, 0.32), 10, dt);
      // the camera drifts round behind a pet walking sideways, unless the player just turned it
      if (clock - cam.lastDrag > 1.4) cam.yaw = dampAngle(cam.yaw, Math.atan2(-vx, -vz), 0.55 * (speedNow / 9.5) * Math.min(1, Math.abs(Math.sin(angle(Math.atan2(-vx, -vz) - cam.yaw))) * 1.6), dt);
    } else leanNow = damp(leanNow, 0, 8, dt);
    if (gate) { if (room) leaveRoom(); else leaveArena(); return; }
    const ground = inArena ? ARENA_FLOOR : room ? ROOM_FLOOR : heightAt(me.x, me.z);
    if (wantJump && grounded) { vy = 10.5; grounded = false; }
    wantJump = false;
    if (grounded) { me.y = damp(me.y, ground, 20, dt); if (me.y - ground > 0.45) grounded = false; }
    else { vy -= 27 * dt; me.y += vy * dt; if (me.y <= ground) { me.y = ground; if (vy < -5) landed = 1; vy = 0; grounded = true; } }
  };

  const animate = (b: Body, moving: boolean, speed: number, dt: number) => {
    b.phase += dt * (moving ? 7.5 + speed * 0.72 : 2.1);
    const hop = moving ? Math.abs(Math.sin(b.phase)) * (0.2 + speed * 0.012) : 0, sq = moving ? Math.cos(b.phase * 2) * 0.05 : Math.sin(b.phase) * 0.018;
    b.root.position.set(b.x, b.y, b.z); b.root.rotation.y = b.heading;
    b.inner.position.y = hop; b.inner.scale.set(1 + sq * 0.6, 1 - sq, 1 + sq * 0.6);
    const gy = b.y > 200 ? roomGround(b.x, b.z) : groundAt(b.x, b.z); b.blob.position.set(b.x, gy + 0.07, b.z); const s = 1 - Math.min(0.5, (b.y - gy + hop) * 0.25); b.blob.scale.setScalar(s * (b.root.scale.x || 1));
  };

  const stepNpcs = (dt: number) => {
    for (const n of npcs) {
      const d = hyp(n.x - me.x, n.z - me.z), near = d < 130 && !room;
      n.root.visible = n.blob.visible = near && !liveNpc.has(n.pet.id); if (!near) continue;
      if (n.asleep) { n.moving = false; n.inner.rotation.x = 0.3; animate(n, false, 0, dt * 0.4); continue; }
      if (d < 5) { n.moving = false; n.heading = dampAngle(n.heading, Math.atan2(me.x - n.x, me.z - n.z), 6, dt); animate(n, false, 0, dt); continue; }
      if (n.moving) {
        const dx = n.tx - n.x, dz = n.tz - n.z, l = hyp(dx, dz);
        if (l < 0.25) { n.moving = false; n.wait = 1.5 + Math.random() * 5; }
        else {
          const p = pushOut(n.x + (dx / l) * 2.3 * dt, n.z + (dz / l) * 2.3 * dt, 0.7);
          if (walkable(p.x, p.z)) { n.x = p.x; n.z = p.z; n.y = heightAt(n.x, n.z); n.heading = dampAngle(n.heading, Math.atan2(dx, dz), 7, dt); } else { n.moving = false; n.wait = 1; }
        }
      } else if ((n.wait -= dt) <= 0) { const a = Math.random() * 6.28, r = 1.5 + Math.random() * 5; n.tx = n.home.x + Math.cos(a) * r; n.tz = n.home.z + Math.sin(a) * r; n.moving = true; }
      animate(n, n.moving, 2.3, dt);
    }
  };

  const rideBoats = new Map<string, THREE.Group>(), ridePlanes = new Map<string, ReturnType<typeof makePlane>>();
  /** A spare kart for another player who is driving, taken back when they stop (or go out of sight, or leave). */
  const lendKart = (r: { slot: number }, on: boolean) => {
    if (on && r.slot < 0 && kartFree.length) { r.slot = kartFree.pop()!; kartOut.add(r.slot); }
    else if (!on && r.slot >= 0) { placeKart(r.slot, null); kartOut.delete(r.slot); kartFree.push(r.slot); kartFree.sort((a, b) => b - a); r.slot = -1; }
    else return;
    kartMesh.count = Math.max(karts.length, ...[...kartOut].map((q) => q + 1));
  };
  const stepRemotes = (dt: number) => {
    for (const r of remotes.values()) {
      if (r.player.id.startsWith("race:")) { if (!run) r.root.visible = r.blob.visible = false; continue; } // a race places its own
      if (run?.hide.has(r.player.id)) { r.root.visible = r.blob.visible = false; lendKart(r, false); r.x = r.tx; r.z = r.tz; continue; } // (and they are in it, in a kart on the grid: not also walking beside it)
      const roomPet = r.player.id.startsWith("room:"), near = r.placed && hyp(r.tx - me.x, r.tz - me.z) < 130 && (room ? roomPet : !roomPet);
      r.root.visible = r.blob.visible = near;
      if (!near) { const pl = ridePlanes.get(r.player.id), b = rideBoats.get(r.player.id); if (pl) pl.group.visible = false; if (b) b.visible = false; lendKart(r, false); continue; }
      r.x = damp(r.x, r.tx, 9, dt); r.z = damp(r.z, r.tz, 9, dt); r.heading = dampAngle(r.heading, r.th, 10, dt);
      // in the air they're in a seaplane of their own
      let pl = ridePlanes.get(r.player.id);
      if (r.air !== null && !pl) { pl = makePlane(PLANE_PAINT[hashOf(r.player.id) % PLANE_PAINT.length], false); scene.add(pl.group); ridePlanes.set(r.player.id, pl); }
      if (pl) pl.group.visible = r.air !== null;
      if (r.air !== null && pl) {
        r.y = damp(r.y, r.air, 4, dt); pl.group.position.set(r.x, r.y - SEAT.y, r.z); pl.group.rotation.set(0, r.heading, 0); pl.prop.rotation.z += dt * 40; pl.disc.visible = true;
        animate(r, false, 0, dt); r.blob.visible = false; lendKart(r, false); continue;
      }
      // or driving a kart of their own
      lendKart(r, r.kart);
      if (r.slot >= 0) { const y = heightAt(r.x, r.z); placeKart(r.slot, { x: r.x, z: r.z, y, h: r.heading, pitch: 0, roll: 0 }); r.y = y + 0.52; animate(r, false, 0, dt); r.blob.visible = false; continue; }
      const duel = r.player.id.startsWith("duel:");
      if (duel) { const side = r.player.id === "duel:a" ? -1 : 1; r.tx = ARENA_C.x + side * (inArena ? (phone ? 2.1 : 2.6) : 3.2); r.tz = ARENA_C.z; }
      const hop = r.mood === "cheer" ? Math.abs(Math.sin(clock * 6.5)) * 0.9 : 0;
      r.y = duel ? ARENA_FLOOR + hop : roomPet ? (roomPetY.get(r.player.id) ?? ROOM_FLOOR) + hop : heightAt(r.x, r.z);
      if (roomPet) r.inner.rotation.x = damp(r.inner.rotation.x, r.mood === "sad" ? 0.42 : 0, 5, dt);
      // big enough to be seen over the wall from outside; life size once you're on the sand with them
      if (duel) { const want = r.base * (inArena ? 1.15 : 1.8); r.root.scale.setScalar(damp(r.root.scale.x, want, 6, dt)); r.inner.rotation.x = damp(r.inner.rotation.x, r.mood === "sad" ? 0.42 : 0, 5, dt); }
      // out at sea they're on the ferry: a boat of their own under them
      const atSea = r.y < 0.15; let b = rideBoats.get(r.player.id);
      if (atSea && !b) { b = makeBoat(boatParts, boatMats, BOAT_PAINT[hashOf(r.player.id) % BOAT_PAINT.length], false); scene.add(b); rideBoats.set(r.player.id, b); }
      if (b) { b.visible = atSea; if (atSea) { r.y = DECK + Math.sin(clock * 1.1) * 0.08; b.position.set(r.x, r.y - DECK, r.z); b.rotation.set(0, r.heading, Math.sin(clock * 0.95) * 0.04); } }
      animate(r, r.moving && !atSea, 9, dt); r.blob.visible = !atSea;
      if (r.talk.visible) r.talk.scale.setScalar(1.15 + Math.sin(clock * 9) * 0.22);
    }
  };

  const stepCamera = (dt: number) => {
    if (photo) {
      // photo mode: an orbit round a point you move, no walls in the way, never under the ground or the sea
      const ix = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) + joy.x;
      const iz = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) + joy.y;
      const sp0 = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 2.5 : 1) * (6 + cam.dist * 0.6) * dt, sn = Math.sin(cam.yaw), cs = Math.cos(cam.yaw);
      photo.x = THREE.MathUtils.clamp(photo.x + (ix * cs - iz * sn) * sp0, B.x0, B.x1); photo.z = THREE.MathUtils.clamp(photo.z + (-ix * sn - iz * cs) * sp0, B.z0, B.z1);
      photo.y = damp(photo.y, Math.max(heightAt(photo.x, photo.z), 0) + 1.5, 4, dt);
      cam.actual = damp(cam.actual, cam.dist, 6, dt);
      const cp = Math.cos(cam.pitch), x = photo.x + Math.sin(cam.yaw) * cp * cam.actual, z = photo.z + Math.cos(cam.yaw) * cp * cam.actual;
      const y = Math.max(photo.y + Math.sin(cam.pitch) * cam.actual, Math.max(heightAt(x, z), 0) + 0.6);
      camera.position.set(x, y, z); camera.lookAt(photo.x, photo.y, photo.z);
      if (Math.abs(camera.fov - baseFov) > 0.05) { camera.fov = damp(camera.fov, baseFov, 3, dt); camera.updateProjectionMatrix(); }
      sun.target.position.set(photo.x, photo.y, photo.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 170);
      return;
    }
    chaseCam = flight?.stage === "air" || !!run;
    if (run) {
      // racing: close behind the kart and low, looking a little up the road; wider and further back the faster it goes
      const R = run.R, r = R.racers.find((q) => q.you)!, fast = Math.max(0, r.v / TOP), boosting = r.boost > 0, tall = camera.aspect < 1;
      // (as the lights count down it swings round from the front of the grid to behind the kart)
      const swing = R.state === "count" && !reduced ? 2.3 * THREE.MathUtils.smoothstep(-R.t, 1.2, 3.4) : 0;
      if (clock - cam.lastDrag > 0.9 || R.state === "count") { cam.yaw = dampAngle(cam.yaw, r.h + Math.PI + swing, R.state === "count" ? 4 : 6.5, dt); cam.pitch = damp(cam.pitch, tall ? 0.3 : 0.21, 3, dt); }
      const ax = Math.sin(r.h) * 2.2, az = Math.cos(r.h) * 2.2;
      cam.tx = damp(cam.tx, r.x + ax, 14, dt); cam.tz = damp(cam.tz, r.z + az, 14, dt); cam.ty = damp(cam.ty, TOWN_Y + 1.7, 8, dt);
      cam.actual = damp(cam.actual, (tall ? 11.5 : 9.2) + (boosting ? 1.6 : 0) + Math.min(1.2, fast) * 0.9, 3, dt);
      const cp = Math.cos(cam.pitch), x = cam.tx + Math.sin(cam.yaw) * cp * cam.actual, z = cam.tz + Math.cos(cam.yaw) * cp * cam.actual, y = Math.max(cam.ty + Math.sin(cam.pitch) * cam.actual, Math.max(heightAt(x, z), 0) + 1);
      camera.position.set(x, y, z); camera.lookAt(cam.tx, cam.ty, cam.tz);
      const fov = baseFov + (reduced ? 0 : THREE.MathUtils.clamp((fast - 0.7) / 0.3, 0, 1) * 8 + (boosting ? 6 : 0)); if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = damp(camera.fov, fov, 3.5, dt); camera.updateProjectionMatrix(); }
      sun.target.position.set(r.x, TOWN_Y, r.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 170);
      return;
    }
    if (chaseCam && flight) {
      // in the air: behind and a little above the plane, swinging round with it, pulling back and widening on a boost
      const f = flight.plane.f;
      if (clock - cam.lastDrag > 1) { cam.yaw = dampAngle(cam.yaw, f.yaw + Math.PI, 2.4, dt); cam.pitch = damp(cam.pitch, 0.15 - f.pitch * 0.5, 2, dt); }
      cam.tx = damp(cam.tx, f.x, 16, dt); cam.tz = damp(cam.tz, f.z, 16, dt); cam.ty = damp(cam.ty, f.y + 2.6, 10, dt);
      cam.actual = damp(cam.actual, boosting ? 19 : 15, 2, dt);
      const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const x = cam.tx + Math.sin(cam.yaw) * cp * cam.actual, z = cam.tz + Math.cos(cam.yaw) * cp * cam.actual; let y = cam.ty + sp * cam.actual;
      y = Math.max(y, Math.max(heightAt(x, z), 0) + 1.2);
      camera.position.set(x, y, z); camera.lookAt(cam.tx, cam.ty, cam.tz);
      const fov = baseFov + (boosting ? 12 : 5); if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = damp(camera.fov, fov, 3, dt); camera.updateProjectionMatrix(); }
      sun.target.position.set(f.x, f.y, f.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 170);
      return;
    }
    // a tall phone screen on the sand sees too little across it: wide enough there to have both duellists in
    const fovWant = (inArena || room) && camera.aspect < 1 ? Math.min(80, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(21)) / camera.aspect))) : baseFov;
    if (Math.abs(camera.fov - fovWant) > 0.05) { camera.fov = damp(camera.fov, fovWant, 3, dt); camera.updateProjectionMatrix(); }
    // on the sand you're a spectator: the camera watches the middle, between you and the two duellists
    if (inArena || room) cam.pitch = THREE.MathUtils.clamp(cam.pitch, 0.12, 0.7);
    // in a room the camera looks lower the taller the screen, so the pets stand above the card (a phone looks lowest)
    // a phone screen in a room is all card and pets: your own pet steps out of the shot rather than fill it
    me.root.visible = !(room && camera.aspect < 1);
    const mid = inArena ? ARENA_C : room ? { x: ROOM_C.x, z: ROOM_C.z - 3 } : null;
    const fx0 = mid ? me.x * 0.45 + mid.x * 0.55 : me.x, fz0 = mid ? me.z * 0.45 + mid.z * 0.55 : me.z;
    cam.tx = damp(cam.tx, fx0, 11, dt); cam.tz = damp(cam.tz, fz0, 11, dt); // a phone looks lower on the sand, so the pets ride up above the card at the bottom
    cam.ty = damp(cam.ty, inArena || room ? (room ? ROOM_FLOOR + THREE.MathUtils.clamp(-0.4 + (camera.aspect - 0.46) * 5.5, -0.4, 2.6) : ARENA_FLOOR + (camera.aspect < 1 ? 0.6 : 2.6)) : me.y + 1.5, grounded ? 7 : 3.5, dt);
    const geared = cam.dist * (0.82 + Math.max(0, cam.pitch) * 0.5), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const ux = Math.sin(cam.yaw) * cp, uy = sp, uz = Math.cos(cam.yaw) * cp;
    // a building between the pet and the camera pulls the camera in: fast going in, slow coming back
    let free = geared;
    for (const b of SOLIDS) {
      if ((inArena && b === arenaBox) || room) continue;
      let t0 = 0.5, t1 = geared, hit = true;
      for (let k = 0; k < 2; k++) {
        const o = k ? cam.tz : cam.tx, u = k ? uz : ux, lo = k ? b.z0 : b.x0, hi = k ? b.z1 : b.x1;
        if (Math.abs(u) < 1e-5) { if (o < lo || o > hi) hit = false; continue; }
        const a = (lo - 0.5 - o) / u, c = (hi + 0.5 - o) / u; t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
      }
      if (hit && t0 < t1 && cam.ty + uy * t0 < ("place" in b ? BUILDING_TOP : 9.5)) free = Math.min(free, Math.max(0.8, t0 - 0.4));
    }
    if (inArena) while (free > 1.5 && (!inRing(cam.tx + ux * free, cam.tz + uz * free, RING) || inGatehouse(cam.tx + ux * free, cam.tz + uz * free))) free -= 0.5;
    if (room) while (free > 1.5 && !inRoomBox(cam.tx + ux * free, cam.tz + uz * free)) free -= 0.5;
    cam.actual = damp(cam.actual, free, free < cam.actual ? 22 : 2.4, dt);
    const x = cam.tx + ux * cam.actual, z = cam.tz + uz * cam.actual; let y = cam.ty + uy * cam.actual + (inArena || room ? 0 : Math.max(0, 2.2 - cam.actual) * 2.4);
    if (room) y = Math.min(y, ROOM_C.y + 7.5); // backed against a wall, the camera looks down from above instead
    const floor = (room ? ROOM_FLOOR : inArena ? standAt(x, z) : Math.max(groundAt(x, z), 0)) + 0.7; if (y < floor) y = floor;
    camera.position.set(x, y, z); camera.lookAt(cam.tx, cam.ty + 0.25, cam.tz);
    sun.target.position.set(me.x, me.y, me.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 170);
  };

  // ------------------------------------------------------------------ the way there
  // A line of arrows on the ground from the pet towards wherever the story wants it next (or towards the kart, pier
  // or seaplane it asked the way to), following the paths and bridges; and the same route's bearing and length for
  // the arrow the page draws. The column of light says where; this says how to get there.
  let guideTo: { x: number; z: number; name: string } | null = null, way: Route | null = null, wayKey = "", wayNow: ReturnType<typeof routeFrom> | null = null;
  const wayAt = { x: 1e9, z: 1e9 };
  const TRAIL = phone ? 14 : 24, GAP = 2.7;
  const trail = (() => {
    const v = [[0, 0.6], [0.5, -0.1], [0.5, -0.5], [0, 0.12], [-0.5, -0.5], [-0.5, -0.1]], tri = [0, 1, 3, 1, 2, 3, 3, 4, 5, 3, 5, 0], pos = new Float32Array(tri.length * 3);
    tri.forEach((t, i) => { pos[i * 3] = v[t][0]; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = v[t][1]; });
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd27a).multiplyScalar(1.6), transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, fog: false }), TRAIL);
    m.frustumCulled = false; m.visible = false; m.renderOrder = 3; scene.add(outside(m)); return m;
  })();
  const trailO = new THREE.Object3D();
  const aim = () => { const t = guideTo ?? objective; beam.visible = !!t; if (t) beam.position.set(t.x, heightAt(t.x, t.z) + 35, t.z); };
  const stepGuide = () => {
    const t = guideTo ?? objective;
    if (!t || ride || flight || inArena || room || photo || run) { trail.visible = false; wayNow = null; return; }
    const key = `${t.x.toFixed(1)},${t.z.toFixed(1)}`;
    if (key !== wayKey) { wayKey = key; way = routeTo(t.x, t.z); wayAt.x = 1e9; }
    if (hyp(me.x - wayAt.x, me.z - wayAt.z) > 1.2 || !wayNow) { wayAt.x = me.x; wayAt.z = me.z; wayNow = routeFrom(way!, me.x, me.z); }
    // there: a way that was asked for is finished with (the story's own goals end when the story says so)
    if (guideTo && hyp(me.x - guideTo.x, me.z - guideTo.z) < 5.5) { guideTo = null; aim(); trail.visible = false; return; }
    const w = wayNow; trail.visible = w.total > 10 && w.joined; // no arrows across open water: the pill says to take a ferry
    if (!trail.visible) return;
    // the arrows drift forwards along the way, small where they start at the pet's feet and where they run out
    const flow = (clock * 2.4) % GAP;
    for (let i = 0; i < TRAIL; i++) {
      const d = 2.6 + i * GAP + flow, q = alongRoute(w.pts, d), on = d < w.total - 2.5 && !q.end, edge = Math.min(1, (d - 2.6) / 3, (TRAIL * GAP + 2.6 - d) / 6);
      trailO.position.set(q.x, heightAt(q.x, q.z) + 0.17, q.z); trailO.rotation.y = q.h; trailO.scale.setScalar(on ? 0.55 + 0.45 * Math.max(0, edge) : 0); trailO.updateMatrix(); trail.setMatrixAt(i, trailO.matrix);
    }
    trail.instanceMatrix.needsUpdate = true;
  };
  // the signs: shown when near enough to read, over where each kart now stands (not the one being driven)
  const stepSigns = () => {
    const inside = inArena || !!room || !!photo || !!run, up = !!flight; // (and a postcard is of the town, not of its signs; nor is a race)
    for (const g of signs) {
      const k = g.kart >= 0 ? karts[g.kart] : null; if (k) { g.x = k.x; g.z = k.z; g.y = k.y + 2.7; }
      // (a kart's sign steps aside once the pet is beside it: the button on the screen says the rest)
      const near = hyp(g.x - me.x, g.z - me.z), on = !inside && !(k && (up || !kartsOn || drive?.i === g.kart || near < 6.5)) && near < g.far * (up ? 2.2 : 1);
      g.sp.visible = on; if (!on) continue;
      // much the same size on the screen from beside it as from across the lawn (full size would fill the view up close)
      const w = g.w * THREE.MathUtils.clamp(hyp3(g.x - camera.position.x, g.y - camera.position.y, g.z - camera.position.z) / 46, 0.13, 1);
      g.sp.scale.set(w, w / 4, 1); g.sp.position.set(g.x, g.y + Math.sin(clock * 1.7 + g.x) * 0.12, g.z);
    }
  };

  const updatePrompt = () => {
    let p: Prompt | null = null, best = Infinity;
    for (const n of npcs) { const d = hyp(n.x - me.x, n.z - me.z); if (d < 3.3 && d < best && !liveNpc.has(n.pet.id)) { best = d; p = { kind: "pet", pet: n.pet }; } }
    for (const r of remotes.values()) { const d = hyp(r.x - me.x, r.z - me.z); if (r.placed && !r.player.id.startsWith("duel:") && d < 3.6 && d < best) { best = d; p = r.player.id.startsWith("called:") ? { kind: "pet", pet: r.player.pet } : { kind: "player", player: r.player }; } }
    for (const v of guests) { const d = hyp(v.x - me.x, v.z - me.z); if (d < 3.6 && d < best) { best = d; p = { kind: "visitor", visitor: v.visitor }; } }
    if (!p && hyp(NOTICE.x - me.x, NOTICE.z - me.z) < 4.4) p = { kind: "board" };
    if (!p) for (const f of ferries) if (hyp(f.dock.stand.x - me.x, f.dock.stand.z - me.z) < 4.2) { const pl = planeOf(f.dock.id); p = { kind: "dock", dock: f.dock, ready: !f.away, plane: pl ? !pl.busy && pl.at === pl.home && pl.f.stage === "park" : null }; break; }
    if (ride || flight) p = flight?.stage === "air" ? { kind: "flight" } : null;
    if (inArena || room) p = null;
    if (drive) p = { kind: "driving" };
    const between = !!(ride || flight || inArena || room || drive);
    // a door beats a pet that's further away than it is: a resident standing by the Odds door doesn't block the way in
    if (!between && (!p || p.kind === "pet" || p.kind === "player" || p.kind === "visitor")) for (const d of DOORS) { const q = hyp(d.x - me.x, d.z - me.z); if (q < (d.place.id === "lawn" ? 0 : 5.2) && q < best) { best = q; p = { kind: "door", door: d }; } }
    if (!p && !between) { const q = hyp(FOUNTAIN.x - me.x, FOUNTAIN.z - me.z); if (q < 7) p = { kind: "door", door: DOORS.find((d) => d.place.id === "lawn")! }; }
    if (!p && !between) for (const l of LANDMARKS) { const q = hyp(l.x - me.x, l.z - me.z); if (q < l.r + 5) { p = { kind: "landmark", landmark: l }; break; } }
    // A go-kart is asked about last: parked by a door, a landmark, the board or a pier it would otherwise take the
    // button from them. It wins only over nothing, over a pet that is further off, or when the pet is right up
    // against it (which is how to get back into one left beside a door).
    if (!between && kartsOn) {
      let ki = -1, kd = 3.9; for (let i = 0; i < karts.length; i++) { const d = hyp(karts[i].x - me.x, karts[i].z - me.z); if (d < kd) { kd = d; ki = i; } }
      if (ki >= 0 && (!p || kd < 2 || ((p.kind === "pet" || p.kind === "player" || p.kind === "visitor") && kd < best))) p = { kind: "kart", kart: ki };
    }
    // (at the paddock the race is the button, unless a pet or player is right at this pet's side: after a live race
    // everyone stands there together, and "meet" kept the race card from being opened at all)
    if (!between && hyp(PADDOCK.x - me.x, PADDOCK.z - me.z) < 5.5 && (!p || ((p.kind === "pet" || p.kind === "player" || p.kind === "visitor") && best > 1.3))) p = { kind: "race" };
    if (run) p = null;
    promptNow = p;
    const sailing = ride ? { to: ride.to.name, left: Math.max(0, Math.ceil((ride.path.total - ride.d) / ride.speed)) } : null;
    const fl = flight?.stage === "air" ? flight.plane.f : null, flying = fl ? { to: fl.auto?.dock.name ?? null, left: eta(fl), alt: Math.round(fl.y) } : null;
    const area = room ? room.look.title.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : inArena ? "The Arena" : ride ? "At sea" : fl ? `Flying over ${islandName(me.x, me.z) === "Open sea" ? "the sea" : islandName(me.x, me.z)}` : islandName(me.x, me.z), key = `${area}|${sailing ? `${sailing.to}:${sailing.left}` : ""}|${flying ? `${flying.to}:${flying.left}:${Math.round(flying.alt / 5)}` : ""}|${p ? (p.kind === "dock" ? `${p.dock.id}:${p.ready}:${p.plane}` : "") : ""}|${inArena ? "in" : ""}${room ? room.place : ""}|${p ? (p.kind === "pet" ? p.pet.id : p.kind === "door" ? p.door.place.id : p.kind === "landmark" ? p.landmark.id : p.kind === "visitor" ? p.visitor.account : p.kind === "player" ? p.player.id : p.kind === "flight" ? "flight" : p.kind === "kart" ? `kart${p.kart}` : p.kind === "driving" ? "driving" : p.kind === "race" ? "race" : "board") : ""}|${run ? "race" : ""}`;
    if (key !== lastState) { lastState = key; opts.onState({ area, prompt: p, sailing, flying, inArena, inRoom: room?.place ?? null, driving: !!drive, racing: !!run }); }
  };

  const paint = (dt: number) => { renderer.info.reset(); if (phone) renderer.render(scene, camera); else composer.render(dt); };
  // what the rung asks for arrives over a second or so, never in one frame: `mix` is where each fading thing is now
  const mix = { fx: phone ? 0 : 1, shade: 1 };
  let shadowsOn = !phone, shadowDue = true, frameNo = 0;
  const fadeStep = (dt: number) => {
    if (phone) return;
    const L = LADDER[rung], to = (v: number, want: number) => (v < want ? Math.min(want, v + dt / 1.2) : Math.max(want, v - dt / 1.2));
    mix.fx = to(mix.fx, L.fx ? 1 : 0); mix.shade = to(mix.shade, L.shade ? 1 : 0);
    ao.enabled = rays.enabled = mix.fx > 0.002; ao.blendIntensity = 0.85 * mix.fx;
    sun.shadow.intensity = mix.shade; shadowsOn = mix.shade > 0.002;
  };
  // a new rung: the sizes change at once (always before a frame is drawn, so the emptied canvas is never shown), the
  // effects fade (or change at once, behind the loading screen)
  const applyLevel = (instant: boolean) => {
    const L = LADDER[rung], want = L.fx ? 4096 : 2048;
    if (L.shade && sun.shadow.mapSize.x !== want) { sun.shadow.mapSize.set(want, want); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    if (L.shade) shadowDue = true;
    resize();
    if (instant) { mix.fx = L.fx ? 1 : 0; mix.shade = L.shade ? 1 : 0; fadeStep(0); }
  };
  // one frame of the town: everything moves on by dt, then it is drawn
  const step = (dt: number) => {
    clock += dt;
    if (run) { wantJump = false; stepRun(dt); } // (a race isn't stopped by a story line arriving: that waits until it is over)
    else if (ride || flight) { wantJump = false; if (ride) stepRide(dt); else stepFlight(dt); }
    else if (drive) { wantJump = false; if (!frozen && !photo) stepDrive(dt); else karts[drive.i].v = 0; }
    else if (!frozen && !photo) stepMove(dt); else { vx = vz = speedNow = 0; wantJump = false; }
    // (the track's moving parts only while there is someone near enough to see them)
    if (run || fx.visible) stepFx(dt); if (run || (me.x - PADDOCK.x) ** 2 + (me.z - PADDOCK.z) ** 2 < 280 * 280) circuit.tick(clock, run?.R.boxes);
    stepFerries(dt); stepPlanes(dt); me.blob.visible = !ride && !flight && !drive && !run && !(room && camera.aspect < 1);
    stepNpcs(dt);
    stepRemotes(dt);
    animate(me, !ride && !flight && speedNow > 0.5 && grounded, speedNow, dt);
    if (flight?.stage === "air") { me.root.rotation.x = flight.plane.f.pitch; me.root.rotation.z = flight.plane.f.roll; }
    else if (drive) { me.root.rotation.x = karts[drive.i].pitch; me.root.rotation.z = karts[drive.i].roll; }
    me.inner.rotation.z = -leanNow; me.inner.rotation.x = reduced ? 0 : THREE.MathUtils.clamp(speedNow * 0.012, 0, 0.16);
    if (landed > 0) { landed = Math.max(0, landed - dt * 6); const q = Math.sin(landed * Math.PI) * 0.16; me.inner.scale.set(1 + q, 1 - q, 1 + q); }
    stepCamera(dt);
    stepGuide(); stepSigns();
    if (sweep) sweep.rotation.y = clock * 0.45;
    if (eve !== eveTo) { eve = eveTo > eve ? Math.min(eveTo, eve + dt / 6) : Math.max(eveTo, eve - dt / 6); }
    applyEve();
    { const t = guideTo ?? objective; if (t) { const d = hyp(t.x - me.x, t.z - me.z); beamMat.opacity = (0.45 + Math.sin(clock * 2.4) * 0.12) * Math.min(1, Math.max(0, (d - 6) / 12)); } }
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i]; p.mesh.position.y = p.y + 1.1 + Math.sin(clock * 2.6 + i) * 0.22; p.mesh.rotation.y = clock * 2;
      if (!flight && !room && hyp(p.x - me.x, p.z - me.z) < 2.4) { scene.remove(p.mesh); pickups.splice(i, 1); opts.onPickup?.(pickups.length); }
    }
    if (!reduced) {
      for (const o of moving) {
        const a = o.userData.anim as { kind: string; phase: number }; o.userData.base ??= { p: o.position.clone(), s: o.scale.clone() }; const b = o.userData.base as { p: THREE.Vector3; s: THREE.Vector3 };
        if (a.kind === "bob") { o.position.y = b.p.y + Math.sin(clock * 1.6 + a.phase) * 0.012; o.rotation.z = Math.sin(clock * 0.9) * 0.06; }
        if (a.kind === "float") { o.position.y = b.p.y + Math.sin(clock * 1.3 + a.phase) * 0.025; o.rotation.y = Math.sin(clock * 0.8 + a.phase) * 0.5; }
        if (a.kind === "twinkle") { o.scale.copy(b.s).multiplyScalar(0.7 + 0.4 * Math.abs(Math.sin(clock * 1.8 + a.phase))); o.rotation.z = clock * 0.6 + a.phase; }
      }
    }
    sea.tick(clock); forest.tick(clock); clouds.tick(clock); lowClouds.tick(clock); fireworks.tick(dt);
    if (board.sprite.visible) board.sprite.position.y = TOWN_Y + 20 + Math.sin(clock * 0.8) * 0.25;
    // the mist of a cloud you're flying through, and the fog thickening with it
    const m = camera.position.y > 40 ? lowClouds.mistAt(camera.position.x, camera.position.y, camera.position.z) : 0;
    misty = damp(misty, m, 5, dt); mist.visible = misty > 0.01; mistMat.opacity = misty * 0.6; (scene.fog as THREE.FogExp2).density = fogD0 * (1 + misty * 9);
    if (rays.enabled) {
      // where the sun sits on the screen; the rays fade as it leaves the picture or goes behind you
      camera.getWorldDirection(camFwd); const facing = camFwd.dot(sunDir);
      sunScreen.copy(camera.position).addScaledVector(sunDir, 1000).project(camera);
      const off = Math.max(Math.abs(sunScreen.x), Math.abs(sunScreen.y));
      raysU.uSun.value.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5); raysU.uAspect.value = camera.aspect;
      raysU.uOn.value = raysMax * THREE.MathUtils.smoothstep(facing, 0.05, 0.45) * (1 - THREE.MathUtils.smoothstep(off, 1.1, 1.8)) * (1 - misty) * mix.fx;
    }
    if (!reduced) { life.tick(clock, me.x, me.z, airborne()); for (const s of spin) s.rotation.z = clock * 0.5; }
    if (Math.floor(clock * 4) !== Math.floor((clock - dt) * 4)) stream();
    if (Math.floor(clock * 8) !== Math.floor((clock - dt) * 8)) updatePrompt();
    fadeStep(dt);
    // the shadows are drawn every other frame: the sun doesn't move, and at half the rate nobody sees a pet's shadow
    // lag. (The soft shading draws the scene a second time, and used to draw the shadows a second time with it.)
    if (shadowsOn && (shadowDue || frameNo % 2 === 0)) { renderer.shadowMap.needsUpdate = true; shadowDue = false; }
    // Every surface's shader reads the sun's shadow map whether or not shadows show. A town that opens on a rung
    // without them (remembered from a visit on a slow machine) had never drawn one, the shader was handed nothing, and
    // the graphics card refused every surface: sky and sea, and no town. One small map, drawn once, is all it wants.
    else if (!phone && !sun.shadow.map) { if (!LADDER[rung].shade) sun.shadow.mapSize.set(256, 256); renderer.shadowMap.needsUpdate = true; }
    frameNo++;
    paint(dt);
  };
  const gl = renderer.getContext(), px1 = new Uint8Array(4);
  // reading one pixel back makes the graphics card finish what it was given, so the clock stops on the truth (the call
  // named "finish" is only a nudge in Chrome)
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const timed = (dt: number) => { shadowDue = true; const t = performance.now(); step(dt); sync(); return performance.now() - t; };
  // Keeping up, once the town is open. Counted in real time, a second at a go (the engine's own clock never admits to
  // fewer than 20 frames a second, which hid a machine doing 9). A few bad seconds running and the town steps down:
  // before the next frame is drawn, never after one (that showed an emptied canvas, the page's blue, for a frame or
  // far longer). With room to spare for a good while it steps up, a rung at a time.
  // What a frame costs would answer most questions here, and finding it out is not free: timing a frame makes the
  // graphics card finish all it has queued, which holds the picture for two or three frames, and for ten on a
  // machine that is struggling (50 to 230 ms, measured). Asked every few seconds that was a stutter of its own, on
  // every machine below the top rung, worst on the ones that could least afford it. So the pace decides whether to
  // move, and a frame is timed only when the answer changes something: once when a step down has been decided, to
  // know how far (the stutter is already there); once for an even, slow pace, to tell a cap from a slow machine (and
  // again now and then); and after a good spell, to see if a better rung fits (twice, and less and less often when
  // the answer is no).
  let winT = 0, winN = 0, slowFor = 0, poorFor = 0, easyFor = 0, cost = 0, probe = false, sinceProbe = 99, askedUp = 0, askedDown = false, upWait = 10, shiftRung = 0, wentUp = -1e9, noUp = false, held = false; // held: /town?debug has pinned the rung
  const gaps: number[] = [];
  // Whether another rung should hold, from what a frame costs on this one: by the pixels it draws, dearer where the
  // soft shading (1.4 times, measured) or the shadows (about 1.5: from 1.1 in a small window to 2 on a dense screen)
  // are on, and comfortably inside PLAY.
  const fitsAt = (r: number) => { const a = LADDER[rung], b = LADDER[r], k = ratioAt(b) / ratioAt(a); return cost * k * k * (b.fx === a.fx ? 1 : b.fx ? 1.4 : 1 / 1.4) * (b.shade === a.shade ? 1 : b.shade ? 1.5 : 1 / 1.5) <= PLAY * 0.85; };
  // A step down has been decided and a frame timed for it: down to the first rung that should hold, in one step (two
  // fades and twice the wait is the worse way down). The shadows never go in a jump, only as a step of their own.
  const lastShade = LADDER.findIndex((l) => !l.shade) - 1;
  const stepDown = () => {
    askedDown = false; if (rung >= LADDER.length - 1) return;
    const stop = rung < lastShade ? lastShade : rung === lastShade ? rung + 1 : LADDER.length - 1; let to = rung + 1; while (to < stop && !fitsAt(to)) to++;
    shiftRung = to - rung; calmFrom = clock + 5; if (clock - wentUp < 30) noUp = true;
  };
  const watch = (real: number) => {
    if (real > 250 || document.hidden) { winT = 0; winN = 0; slowFor = 0; poorFor = 0; easyFor = 0; gaps.length = 0; return; } // a stall or a tab switch is not a slow machine
    winN++; winT += real; gaps.push(real); if (winT < 1000) return;
    // how even the second was: frames a capped screen hands out come like a metronome, a machine that can't keep up
    // gives a ragged mix of short gaps and long ones
    const gap = winT / winN; let off = 0; for (const g of gaps) off += Math.abs(g - gap); const steady = off / winN < gap * 0.12; gaps.length = 0;
    fps = (winN * 1000) / winT; winT = 0; winN = 0; sinceProbe++;
    // indoors the town is put away and a frame costs next to nothing: no rung is judged by a room or the arena
    if (held || clock < calmFrom || room || inArena) { slowFor = 0; poorFor = 0; easyFor = 0; askedUp = 0; askedDown = false; probe = false; return; }
    const canDown = phone ? phoneRatio > 1 : rung < LADDER.length - 1, lastShaded = !phone && rung === lastShade;
    if (askedDown) return; // a step down is decided and its frame about to be timed
    // An even, slow pace is a pace set from outside if the frame's work fits well inside it: a screen capped at 30 a
    // second (battery saver on a laptop, Low Power Mode on a phone), where a lower rung would buy nothing, cost the
    // shadows and be remembered for a fortnight. It is a slow machine keeping a slower beat if the work fills the
    // gap. (The work is weighed against nine tenths of the gap, not a fixed number: a capped machine idles down, and
    // the same frame was timed at 17 ms free and 24 ms capped.) A ragged slow pace is a slow machine, no question.
    const slow = fps < (lastShaded ? 38 : 45), filled = sinceProbe <= 16 && cost >= gap * 0.9;
    const behind = fps < 24 || (slow && (!steady || filled));
    // poor: behind, or most of 60 but ragged (a mix of whole and doubled gaps, which reads as judder). The shadows
    // are not given up for the second.
    const poor = behind || (!lastShaded && !steady && fps < 52);
    slowFor = behind ? slowFor + 1 : 0; poorFor = poor ? poorFor + 1 : 0; easyFor = !phone && fps > 56 ? easyFor + 1 : 0;
    // A better rung was asked about a second ago: the answer. One reading can be a fluke, so it is asked twice.
    let goUp = false;
    if (askedUp && sinceProbe <= 1) {
      if (!(rung > 0 && fitsAt(rung - 1))) { askedUp = 0; upWait = Math.min(300, upWait * 2); } else if (askedUp === 1) askedUp = 2; else { askedUp = 0; goUp = true; }
    } else if (askedUp && fps <= 56) askedUp = 0; // the good spell ended between the two askings
    if ((slowFor >= 3 || poorFor >= 5) && canDown) {
      slowFor = 0; poorFor = 0; askedUp = 0;
      if (phone) { shiftRung = 1; calmFrom = clock + 5; } else { askedDown = true; probe = true; }
      return;
    }
    if (goUp && !noUp) { easyFor = 0; upWait = 10; shiftRung = -1; wentUp = clock; calmFrom = clock + 5; return; }
    // whether the next frame is timed
    // (no frame is stopped to be timed in the middle of a race: only a step down is ever worth that there)
    const cap = !run && canDown && slow && steady && sinceProbe >= 15, up = !run && !phone && !noUp && rung > 0 && (askedUp === 2 ? sinceProbe >= 3 : easyFor >= 8 && sinceProbe >= upWait);
    probe = cap || up; if (up && !askedUp) askedUp = 1;
  };
  const frame = (now: number) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const real = now - last, dt = Math.min(0.05, real / 1000); last = now;
    if (shiftRung) { if (phone) { phoneRatio = 1; resize(); } else { rung += shiftRung; applyLevel(false); remember(); } shiftRung = 0; sinceProbe = 99; } // the frame timed on the old rung says nothing about this one
    if (probe) { probe = false; sync(); cost = timed(dt); sinceProbe = 0; if (askedDown) stepDown(); } else step(dt);
    watch(real);
  };
  // Behind the loading screen: the town is drawn for real, so every shader and texture is on the graphics card before
  // anyone looks (the first frames are the slow ones), and then the best rung this machine holds is found by timing a
  // few frames at each. (Watching the pace of frames behind the loading screen doesn't work: a covered canvas runs
  // freely, and a machine doing 20 a second in play looked fine.) So the town doesn't open one way and change a few
  // seconds in, and doesn't open in a stutter.
  // the rung found is remembered for this screen, so the next visit starts on it and only checks it (the first visit
  // walks down the ladder, most of a second on a slow machine)
  const RUNG_KEY = "kibble.town.rung", screenOf = () => `${canvas.clientWidth}x${canvas.clientHeight}@${window.devicePixelRatio}`;
  const remember = () => { if (!phone && !held) try { localStorage.setItem(RUNG_KEY, JSON.stringify({ rung, screen: screenOf(), at: Date.now() })); } catch { /* no storage: found afresh next time */ } };
  const settle = async () => {
    let known = false;
    if (!phone) try { const v = JSON.parse(localStorage.getItem(RUNG_KEY) ?? "null") as { rung?: number; screen?: string; at?: number } | null; if (v && v.screen === screenOf() && Date.now() - (v.at ?? 0) < 14 * 86_400_000 && Number.isInteger(v.rung) && v.rung! > 0 && v.rung! < LADDER.length) { rung = v.rung!; known = true; applyLevel(true); } } catch { /* nothing remembered */ }
    // if nobody is looking yet (opened in a background tab), wait for them: nothing is drawn or timed fairly there
    if (document.hidden) await new Promise<void>((r) => { const on = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", on); r(); } }; document.addEventListener("visibilitychange", on); });
    // warm: frames until they stop getting quicker (new shaders, textures and the first shadow map are first-frame work)
    let was = Infinity; for (let i = 0; i < 8 && alive; i++) { const c = timed(1 / 60); await tick0(); if (i >= 2 && c > was * 0.8) break; was = c; }
    if (phone || !alive) return;
    // what a frame costs at this rung: six timed, the first two (new buffers) set aside, the middle of the rest
    const weigh = async () => { const xs: number[] = []; for (let i = 0; i < 6 && alive; i++) { xs.push(timed(1 / 60)); await tick0(); } const ys = xs.slice(2).sort((x, y) => x - y); return ((ys[1] ?? 0) + (ys[2] ?? ys[1] ?? 0)) / 2; };
    const began = performance.now(); let c = await weigh(), proven = known;
    while (alive && rung < LADDER.length - 1 && performance.now() - began < 3000) {
      const here = LADDER[rung], lastShaded = here.shade && !LADDER[rung + 1].shade;
      // a rung remembered from an earlier visit was found in play, and so is a rung without shadows (there is nothing
      // plainer but blur): both are held to PLAY, not to the stricter FITS
      const fit = lastShaded ? KEEP_SHADOWS : proven || !here.shade ? PLAY : FITS; proven = false;
      if (c <= fit) break;
      // far off, more than one rung goes at once (but never the shadows in a jump)
      const before = pixelRatio(), to = Math.min(rung + (c > fit * 2.6 ? 3 : c > fit * 1.7 ? 2 : 1), here.shade ? LADDER.findIndex((l) => !l.shade) - 1 : LADDER.length - 1);
      rung = Math.max(rung + 1, to); const now = LADDER[rung]; applyLevel(true);
      if (now.fx === here.fx && now.shade === here.shade && Math.abs(pixelRatio() - before) < 0.02) continue; // the same picture on this screen: not timed twice
      c = await weigh();
    }
    cost = c; remember();
  };

  const boardOut = () => { board.sprite.position.set(ARENA_C.x, TOWN_Y + 20, ARENA_C.z); board.sprite.scale.set(19, 19 * 0.625, 1); };
  // inside, the card on screen is the scoreboard: the big board would only hang over the gatehouse, out of view
  const boardIn = () => { board.sprite.scale.set(0, 0, 0); };
  const leaveArena = () => {
    if (!inArena) return;
    inArena = false; boardOut(); calmFrom = clock + 3; // the town coming back into view is not a slow machine
    const x = ARENA_DOOR.x, z = ARENA_DOOR.z + 2.5;
    me.x = x; me.z = z; me.y = heightAt(x, z); me.heading = 0; vx = vz = vy = speedNow = 0; grounded = true;
    // out of the gate facing the town, the camera behind, and whatever key walked you out let go
    keys.clear(); cam.yaw = Math.PI; cam.pitch = 0.32; cam.dist = 7; cam.tx = x; cam.tz = z; cam.ty = me.y + 1.5; cam.actual = cam.dist; cam.lastDrag = clock;
    updatePrompt(); stream();
  };
  let roomGen = 0;
  const clearRoomPets = () => { for (const id of [...remotes.keys(), ...loadingRemote.keys()]) if (id.startsWith("room:")) api.removePlayer(id); roomPetY.clear(); };
  /** out of a room by its place's door, facing the town, the camera behind */
  const leaveRoom = () => {
    if (!room) return;
    const d = room.door; room = null; roomG.visible = false; showOutside(true); clearRoomPets(); keys.clear(); calmFrom = clock + 3;
    me.x = d.x; me.z = d.z; me.y = heightAt(d.x, d.z); me.heading = d.h; vx = vz = vy = speedNow = 0; grounded = true;
    cam.yaw = d.h + Math.PI; cam.pitch = 0.32; cam.dist = 7; cam.tx = d.x; cam.tz = d.z; cam.ty = me.y + 1.5; cam.actual = cam.dist; cam.lastDrag = clock;
    updatePrompt(); stream();
  };
  const api: WorldApi = {
    enterRoom: (place, look) => {
      if (ride || flight || photo || inArena || run) return false;
      if (drive) leaveKart();
      const door = DOORS.find((q) => q.place.id === place), box = BOXES.find((b) => b.place === place);
      if (!door || !box) return false;
      // the way out: a step out of the door, away from the building
      const cx = (box.x0 + box.x1) / 2, cz = (box.z0 + box.z1) / 2, ox = door.x - cx, oz = door.z - cz, l = hyp(ox, oz) || 1;
      const out = pushOut(door.x + (ox / l) * 2.5, door.z + (oz / l) * 2.5);
      if (room) clearRoomPets();
      room = { place, look, door: { x: out.x, z: out.z, h: Math.atan2(ox, oz) } };
      buildRoom(); roomG.visible = true; showOutside(false); drawSign(look);
      tint(roomM.floor, look.floor, 0.16); tint(roomM.wall, look.wall, 0.3); tint(roomM.trim, look.trim, 0.25); tint(roomM.ceil, look.wall, 0.2);
      dressRoom(look, [], []); keys.clear();
      const x = ROOM_C.x, z = ROOM_C.z + 4.6;
      me.x = x; me.z = z; me.y = ROOM_FLOOR; me.heading = Math.PI; vx = vz = vy = speedNow = 0; grounded = true;
      cam.yaw = 0; cam.pitch = 0.3; cam.dist = 9; cam.tx = x; cam.tz = z; cam.ty = ROOM_FLOOR + 2.4; cam.actual = 5; cam.lastDrag = clock;
      updatePrompt(); stream();
      return true;
    },
    leaveRoom,
    setRoomPets: (spots) => {
      if (!room) return;
      clearRoomPets();
      const look = room.look, podium = look.props === "podium";
      // the Cup's first three on the podium (the winner in the middle, highest); everyone else in an arc in front
      const steps = [{ x: 0, z: -5, h: 1.2 }, { x: -3, z: -5, h: 0.8 }, { x: 3, z: -5, h: 0.5 }];
      const top = podium ? steps.slice(0, Math.min(3, spots.length)) : [];
      // at the Cup the rest stand either side of the podium, a step forward each pair
      const rest = podium
        ? Array.from({ length: spots.length - top.length }, (_, k) => ({ x: (k % 2 ? 1 : -1) * (6 + Math.floor(k / 2) * 2.9), z: -4.4 + Math.floor(k / 2) * 1.3, h: 0 }))
        : roomSpots(spots.length, 18, 3.4).map((p) => ({ ...p, h: 0 }));
      const at = [...top, ...rest];
      dressRoom(look, at, spots.map((s) => ({ title: s.title, badge: s.badge })));
      const place = room.place, gen = ++roomGen;
      spots.forEach((s, i) => {
        const id = `room:${i}`, p = at[i], x = ROOM_C.x + p.x, z = ROOM_C.z + p.z;
        roomPetY.set(id, ROOM_FLOOR + p.h + (look.props === "beds" ? 0.34 : look.props === "board" ? 0.2 : 0));
        api.addPlayer({ id, pet: s.pet });
        const tries = { n: 0 }, put = () => {
          if (room?.place !== place || gen !== roomGen || !roomPetY.has(id)) return;
          api.movePlayer(id, x, z, 0, false);
          if (!api.playerSpot(id) && ++tries.n < 40) { window.setTimeout(put, 250); return; }
          api.roomSay(i, s.badge);
        };
        put();
      });
    },
    roomSay: (i, text, tone = "say") => {
      const r = remotes.get(`room:${i}`); if (!r) return;
      if (r.bubble) { r.root.remove(r.bubble); r.bubble.material.map?.dispose(); r.bubble.material.dispose(); r.bubble = null; }
      // a badge, not a speech: smaller than the arena's bubbles, so a row of them doesn't run together
      if (text) { r.bubble = bubbleOf(text, tone); r.bubble.scale.multiplyScalar(phone ? 1 : 0.8); r.bubble.position.y = 3.25; r.root.add(r.bubble); }
    },
    roomMood: (i, mood) => { const r = remotes.get(`room:${i}`); if (r) r.mood = mood; },
    enterArena: () => {
      if (ride || flight || photo || room || run) return false;
      if (drive) leaveKart();
      inArena = true; boardIn(); keys.clear();
      // you watch from the north end of the sand, the two pets between you and the gate
      const x = ARENA_C.x, z = ARENA_C.z - SAND.rz + 1.2;
      me.x = x; me.z = z; me.y = ARENA_FLOOR; me.heading = 0; vx = vz = vy = speedNow = 0; grounded = true;
      cam.yaw = Math.PI; cam.pitch = 0.3; cam.dist = 12; cam.tx = x; cam.tz = z; cam.ty = me.y + 1.5; cam.actual = cam.dist; cam.lastDrag = clock;
      updatePrompt(); stream();
      return true;
    },
    leaveArena,
    duelSay: (side, text, tone = "say") => {
      const r = remotes.get(`duel:${side}`); if (!r) return;
      if (r.bubble) { r.root.remove(r.bubble); r.bubble.material.map?.dispose(); r.bubble.material.dispose(); r.bubble = null; }
      if (text) { r.bubble = bubbleOf(text, tone); r.root.add(r.bubble); }
    },
    duelMood: (side, mood) => { const r = remotes.get(`duel:${side}`); if (r) r.mood = mood; },
    setJoy: (x, y) => { joy.x = x; joy.y = y; },
    jump: () => { wantJump = true; },
    setSprint: (on) => { sprint = on; },
    // a kart is got into and out of here: there is nothing to ask first
    act: () => { if (run) { run.use = true; return; } if (drive) { leaveKart(); updatePrompt(); } else if (promptNow?.kind === "kart") { if (enterKart(promptNow.kart)) updatePrompt(); } else if (promptNow) opts.onAct(promptNow); },
    drawMap: (g, w, h) => {
      g.clearRect(0, 0, w, h);
      // the map turns with the camera and follows the pet
      const span = 150, s = w / span, k = mapImg.width / (B.x1 - B.x0);
      g.save(); g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 1, 0, 7); g.clip();
      g.fillStyle = `#${look.deep.toString(16).padStart(6, "0")}`; g.fillRect(0, 0, w, h);
      g.translate(w / 2, h / 2); g.rotate(cam.yaw); g.scale(s / k, s / k); g.translate(-(me.x - B.x0) * k, -(me.z - B.z0) * k);
      g.drawImage(mapImg, 0, 0);
      g.restore();
      if (objective) {
        // the goal on the map, held to the rim when it's further off than the map shows
        const dx = (objective.x - me.x) * s, dz = (objective.z - me.z) * s, c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), rim = w / 2 - 9; let mx = dx * c - dz * sn, my = dx * sn + dz * c; const l = hyp(mx, my); if (l > rim) { mx *= rim / l; my *= rim / l; }
        g.fillStyle = "#ffd27a"; g.strokeStyle = "rgba(60,30,10,.8)"; g.lineWidth = 2; g.beginPath(); g.arc(w / 2 + mx, h / 2 + my, 7, 0, 7); g.fill(); g.stroke();
      }
      // the ferry piers: a little anchor dot
      for (const d of DOCKS) {
        const dx = (d.stand.x - me.x) * s, dz = (d.stand.z - me.z) * s, c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), mx = dx * c - dz * sn, my = dx * sn + dz * c;
        if (hyp(mx, my) < w / 2 - 6) { g.fillStyle = "#8fd6ff"; g.strokeStyle = "rgba(10,30,60,.85)"; g.lineWidth = 2; g.beginPath(); g.arc(w / 2 + mx, h / 2 + my, 4.5, 0, 7); g.fill(); g.stroke(); }
      }
      for (const r of remotes.values()) {
        if (!r.placed || run?.hide.has(r.player.id)) continue;
        const dx = (r.x - me.x) * s, dz = (r.z - me.z) * s, c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), mx = dx * c - dz * sn, my = dx * sn + dz * c;
        if (hyp(mx, my) < w / 2 - 6) { g.fillStyle = "#7cffb0"; g.strokeStyle = "rgba(10,40,30,.8)"; g.lineWidth = 2; g.beginPath(); g.arc(w / 2 + mx, h / 2 + my, 5, 0, 7); g.fill(); g.stroke(); }
      }
      g.save(); g.translate(w / 2, h / 2); g.rotate(cam.yaw - me.heading + Math.PI); g.fillStyle = "#fff"; g.strokeStyle = "rgba(30,30,50,.7)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 7); g.lineTo(0, 3.5); g.lineTo(-6, 7); g.closePath(); g.fill(); g.stroke(); g.restore();
    },
    dispose: () => {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("webglcontextlost", lost);
      window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("pointercancel", up); canvas.removeEventListener("wheel", wheel);
      const gone = new Set<THREE.Texture>();
      const free = (root: THREE.Object3D) => root.traverse((o) => {
        const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.Material | THREE.Material[] | undefined;
        for (const x of Array.isArray(mt) ? mt : mt ? [mt] : []) { for (const v of Object.values(x)) if (v instanceof THREE.Texture && !gone.has(v)) { gone.add(v); v.dispose(); } x.dispose(); }
      });
      fireworks.dispose(); board.dispose(); free(scene); free(envScene);
      for (const pass of composer.passes) (pass as { dispose?: () => void }).dispose?.();
      composer.dispose(); target.dispose(); sceneRT.dispose(); guard.dispose(); (guard.material as THREE.Material).dispose(); env.dispose(); renderer.dispose(); renderer.forceContextLoss();
    },
    peek: () => ({ scene, camera, passes: { bloom, ao, rays }, rung: (n) => { if (n !== undefined && !phone) { rung = THREE.MathUtils.clamp(Math.round(n), 0, LADDER.length - 1); held = true; applyLevel(true); } return rung; },
      sharp: (n) => { if (n !== undefined && !phone) { sharpMax = THREE.MathUtils.clamp(n, 0, 1); sharpen.value = sharpFor(pixelRatio()); } return sharpen.value; } }),
    photo: (on) => {
      if (on && (ride || flight || inArena || room || run)) return false;
      if (on && !photo) { photo = { x: me.x, y: me.y + 1.5, z: me.z }; cam.dist = Math.max(cam.dist, 9); cam.lastDrag = clock + 9999; keys.clear(); }
      if (!on && photo) { photo = null; cam.dist = THREE.MathUtils.clamp(cam.dist, 4.5, 26); cam.pitch = THREE.MathUtils.clamp(cam.pitch, -0.08, 1.15); cam.lastDrag = clock; keys.clear(); cam.tx = me.x; cam.tz = me.z; }
      return true;
    },
    photoZoom: (k) => { if (photo) cam.dist = THREE.MathUtils.clamp(cam.dist * k, 2.5, 170); },
    photoAim: (x, y, z, yaw, pitch, dist) => { photo = { x, y, z }; cam.yaw = yaw; cam.pitch = pitch; cam.dist = cam.actual = dist; },
    snap: () => new Promise((res) => {
      // drawn again now and read straight away, before the browser clears the canvas
      paint(0);
      canvas.toBlob((b) => res(b), "image/jpeg", 0.92);
    }),
    celebrate: (at, palette, count) => { const p = placeAt(at); fireworks.burst(p.x, TOWN_Y + 8, p.z, palette, count); },
    setArenaShow: (show, pets) => {
      board.set(show);
      const want = show && pets ? `${pets.a.id}:${pets.b.id}` : null;
      if (want === duelPets) return;
      api.removePlayer("duel:a"); api.removePlayer("duel:b"); duelPets = want;
      if (!want || !pets) return;
      // on the sand, facing each other across the middle
      for (const [side, pet, dx] of [["a", pets.a, -3.2], ["b", pets.b, 3.2]] as const) {
        const id = `duel:${side}`, x = ARENA_C.x + dx, z = ARENA_C.z, h = Math.atan2(-dx, 0);
        api.addPlayer({ id, pet });
        const tries = { n: 0 }, put = () => { if (duelPets !== want) return; api.movePlayer(id, x, z, h, false); if (!api.playerSpot(id) && ++tries.n < 40) window.setTimeout(put, 250); };
        put();
      }
    },
    pose: (x, z, yaw, pitch, dist, heading) => {
      calmFrom = clock + 4;
      if (insideBox(x, z)) return;
      me.x = x; me.z = z; me.y = heightAt(x, z); vx = vz = 0; speedNow = 0; cam.yaw = yaw; cam.pitch = pitch; cam.dist = dist; cam.lastDrag = clock + 9999; cam.tx = x; cam.tz = z; cam.ty = me.y + 1.5;
      if (heading !== undefined) me.heading = heading;
      const geared = dist * (0.82 + Math.max(0, pitch) * 0.5); cam.actual = geared;
    },
    setObjective: (at) => { objective = at; aim(); },
    setPickups: (spots) => {
      clearPickups();
      for (const s of spots) { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3c).multiplyScalar(2.4) })), halo(0xff9a3c, 5)); const y = heightAt(s.x, s.z); g.position.set(s.x, y + 1.1, s.z); scene.add(g); pickups.push({ mesh: g, x: s.x, z: s.z, y }); }
    },
    setLit: (ids) => { for (const id of ids) lightUp(id); for (const [id, g] of lit) if (!ids.includes(id)) { scene.remove(g); lit.delete(id); if (id === "lighthouse") sweep = null; } },
    setEvening: (on, instant) => { eveTo = on ? 1 : 0; if (instant) eve = eveTo; },
    setLamps: (on) => lamps.setOn(on),
    freeze: (on) => { frozen = on; },
    park: () => { if (drive) { leaveKart(); updatePrompt(); } },
    race: {
      start: startRace, stop: endRace, view: raceView, drift: (on) => { raceDrift = on; }, item: () => { if (run) run.use = true; },
      net: { out: () => (run ? netOut(run.R) : null), in: (u, may) => { if (run) netIn(run.R, u, may); }, msg: (nonce, e) => (run ? gpOut(run.R, nonce, e) : null), got: (m, may, fromHost) => { if (run) gpIn(run.R, m, may, fromHost); } },
    },
    setKarts: (on) => { kartsOn = on; if (!on && drive) leaveKart(); updatePrompt(); },
    guide: () => {
      const t = guideTo ?? objective; if (!t || !wayNow || ride || flight || inArena || room) return null;
      const q = alongRoute(wayNow.pts, Math.min(6.5, Math.max(2, wayNow.total - 1))); // the next few metres of the way, not a spot round the corner
      return { dist: wayNow.total, turn: angle(Math.atan2(q.x - me.x, q.z - me.z) - (cam.yaw + Math.PI)), name: guideTo?.name ?? null, joined: wayNow.joined };
    },
    guideTo: (what) => {
      if (!what) { guideTo = null; aim(); return null; }
      const list = what === "kart" ? karts.map((k, i) => ({ x: k.x, z: k.z, name: "the nearest go-kart", skip: drive?.i === i })) : (what === "ferry" ? DOCKS : HANGARS.map((q) => q.dock)).map((d) => ({ x: d.stand.x, z: d.stand.z, name: what === "ferry" ? `the ferry pier at ${d.name}` : `the seaplane at ${d.name}`, skip: false }));
      // the nearest on this island if there is one, else the nearest anywhere
      const here = islandName(me.x, me.z); let best: { x: number; z: number; name: string } | null = null, d = Infinity;
      for (const q of list) { if (q.skip) continue; const l = hyp(q.x - me.x, q.z - me.z) + (islandName(q.x, q.z) === here ? 0 : 400); if (l < d) { d = l; best = q; } }
      if (!best) return null;
      guideTo = { x: best.x, z: best.z, name: best.name }; aim(); stepGuide();
      return { name: best.name, dist: wayNow?.total ?? hyp(best.x - me.x, best.z - me.z) };
    },
    guiding: () => !!guideTo,
    travel: () => ({ docks: DOCKS.map((d) => ({ id: d.id, name: d.name, x: d.stand.x, z: d.stand.z, plane: HANGARS.some((q) => q.dock.id === d.id) })), karts: karts.map((k) => { const s = beside(k, 1.7) ?? k; return { x: k.x, z: k.z, sx: s.x, sz: s.z }; }) }),
    teleport: (x, z) => {
      calmFrom = clock + 4;
      if (run) endRace();
      if (drive) leaveKart();
      if (room) { room = null; roomG.visible = false; showOutside(true); clearRoomPets(); }
      if (inArena) { inArena = false; boardOut(); }
      if (ride) { const f = ride.ferry; f.x = f.dock.berth.x; f.z = f.dock.berth.z; f.ry = f.dock.berth.ry; ride = null; }
      if (flight) { const p = flight.plane; p.f = parked(p.home); p.at = p.home; p.busy = false; p.back = 0; flight = null; me.root.rotation.x = me.root.rotation.z = 0; }
      const p = pushOut(x, z), ok = walkable(p.x, p.z) && !insideBox(p.x, p.z), at = ok ? p : pushOut(SPAWN.x, SPAWN.z);
      me.x = at.x; me.z = at.z; me.y = heightAt(at.x, at.z); vx = vz = vy = speedNow = 0; grounded = true; cam.tx = at.x; cam.tz = at.z; cam.ty = me.y + 1.5; cam.actual = cam.dist;
      updatePrompt(); stream();
    },
    callPet: (p, x, z) => {
      const id = `called:${p.id}`, a = (hashOf(p.id) % 628) / 100; let at = pushOut(x + Math.cos(a) * 3.2, z + Math.sin(a) * 3.2, 1); if (!walkable(at.x, at.z)) at = { x, z };
      api.addPlayer({ id, pet: p });
      const tries = { n: 0 }, put = () => { api.movePlayer(id, at.x, at.z, a + Math.PI, false); if (!api.playerSpot(id) && ++tries.n < 40) window.setTimeout(put, 250); };
      put();
    },
    mapImage: () => mapImg,
    destinations: (dockId) => { const d = DOCKS.find((x) => x.id === dockId); return d ? destinations(d).map((x) => ({ id: x.id, name: x.name })) : []; },
    sail: (fromId, toId) => { const ok = sail(fromId, toId); if (ok) updatePrompt(); return ok; },
    fly: (dockId, toId) => { const ok = fly(dockId, toId); if (ok) updatePrompt(); return ok; },
    flyTo: (dockId) => { if (flight?.stage !== "air") return; const h = dockId ? HANGARS.find((x) => x.dock.id === dockId) : null; if (setAuto(flight.plane.f, h ? landingAt(h, flight.plane) : null)) updatePrompt(); },
    land: () => { if (flight?.stage !== "air") return false; const f = flight.plane.f; const ok = setAuto(f, landingAt(nearestHangar(f.x, f.z), flight.plane)); if (ok) updatePrompt(); return ok; }, // false on the take-off run: the page says so
    airports: () => HANGARS.map((h) => ({ id: h.dock.id, name: h.dock.name })),
    addPlayer: (p) => {
      if (remotes.has(p.id) || loadingRemote.has(p.id) || (!staged(p.id) && ([...remotes.keys(), ...loadingRemote.keys()].filter((k) => !staged(k)).length >= MAX_REMOTE || p.pet.id === opts.me.id))) return;
      const token = ++loadSeq; loadingRemote.set(p.id, token);
      const sp = species(p.pet.species), pet = { ...p.pet, species: sp };
      void loadModel(`/world/pets/${sp}.glb`).then((model) => {
        if (!alive || loadingRemote.get(p.id) !== token) return; // they left (or came back as someone else) while the model loaded
        loadingRemote.delete(p.id);
        dress(model, pet, false);
        const b = makeBody(wearing(model, pet, 1.85, !phone, false), SPAWN.x, SPAWN.z);
        const tag = nameTag(p.pet.name); if (staged(p.id)) { tag.material.color.setHex(0xffffff); tag.material.toneMapped = false; }
        const talk = halo(0x7cffb0, 1.2); talk.position.y = 3.65; talk.visible = false; b.root.add(tag, talk); b.root.visible = b.blob.visible = false;
        remotes.set(p.id, { ...b, player: p, tx: b.x, tz: b.z, th: 0, moving: false, placed: false, tag, talk, air: null, kart: false, slot: -1, base: b.root.scale.x, mood: null, bubble: null });
        liveNpc.set(p.pet.id, (liveNpc.get(p.pet.id) ?? 0) + 1);
        const early = earlyPose.get(p.id); if (early) { api.movePlayer(p.id, early.x, early.z, early.h, early.m, early.air, early.kart); earlyPose.delete(p.id); }
      }).catch(() => { if (loadingRemote.get(p.id) === token) loadingRemote.delete(p.id); });
    },
    removePlayer: (id) => {
      loadingRemote.delete(id); earlyPose.delete(id);
      const r = remotes.get(id); if (!r) return;
      lendKart(r, false);
      const rb = rideBoats.get(id); if (rb) { scene.remove(rb); rideBoats.delete(id); }
      const rp = ridePlanes.get(id); if (rp) { scene.remove(rp.group); rp.paint.dispose(); ridePlanes.delete(id); }
      scene.remove(r.root, r.blob); r.tag.material.map?.dispose(); r.tag.material.dispose(); r.talk.material.dispose(); if (r.bubble) { r.bubble.material.map?.dispose(); r.bubble.material.dispose(); }
      r.root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !(o as THREE.Sprite).isSprite) m.dispose(); if (o.userData.joined) (o as THREE.Mesh).geometry.dispose(); });
      remotes.delete(id); { const k = (liveNpc.get(r.player.pet.id) ?? 1) - 1; if (k > 0) liveNpc.set(r.player.pet.id, k); else liveNpc.delete(r.player.pet.id); }
    },
    movePlayer: (id, x, z, h, m, air, kart) => {
      const r = remotes.get(id);
      if (!r) { if (loadingRemote.has(id)) earlyPose.set(id, { x, z, h, m, air, kart }); return; }
      r.tx = x; r.tz = z; r.th = h; r.moving = m; r.air = air ?? null; r.kart = !!kart && r.air === null;
      if (!r.placed) { r.placed = true; r.x = x; r.z = z; r.heading = h; r.y = heightAt(x, z); }
    },
    setTalking: (ids) => { for (const [id, r] of remotes) r.talk.visible = ids.includes(id); },
    playerSpot: (id) => { const r = remotes.get(id); return r?.placed ? { x: r.x, z: r.z } : null; },
    setVisitors: (list) => {
      clearGuests();
      list.slice(0, VISITOR_SPOTS.length).forEach((visitor, i) => {
        const { x, z } = VISITOR_SPOTS[i], group = new THREE.Group(); group.position.set(x, heightAt(x, z), z);
        group.add(new THREE.Mesh(standGeo, standMat));
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ color: visitor.media ? 0xffffff : 0xd8c8a8 })); sp.scale.setScalar(2.5); sp.position.y = 1.65; sp.layers.set(FLAT); group.add(sp);
        if (visitor.media) texLoader.load(`/api/town/visitor-image?v=${encodeURIComponent(visitor.account)}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; sp.material.map = t; sp.material.needsUpdate = true; });
        scene.add(group); guests.push({ visitor, x, z, group });
      });
    },
    view: () => ({ x: run ? PADDOCK.x : room ? room.door.x : inArena ? ARENA_DOOR.x : me.x, z: run ? PADDOCK.z + 3.4 : room ? room.door.z : inArena ? ARENA_DOOR.z + 2.5 : me.z, heading: me.heading, yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist }),
    resume: (s) => {
      if (!walkable(s.x, s.z) || insideBox(s.x, s.z)) return;
      me.x = s.x; me.z = s.z; me.y = heightAt(s.x, s.z); me.heading = s.heading; vx = vz = 0; speedNow = 0;
      cam.yaw = s.yaw; cam.pitch = s.pitch; cam.dist = s.dist; cam.actual = s.dist; cam.tx = s.x; cam.tz = s.z; cam.ty = me.y + 1.5;
    },
    stats: () => ({ fps, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, tier: phone ? 0 : LADDER[rung].fx ? 2 : LADDER[rung].shade ? 1 : 0, phone, rung, ratio: +pixelRatio().toFixed(2), cost: +cost.toFixed(1), x: room ? room.door.x : inArena ? ARENA_DOOR.x : me.x, z: room ? room.door.z : inArena ? ARENA_DOOR.z + 2.5 : me.z, y: me.y, flying: flight?.stage === "air", sailing: !!ride, driving: !!drive, racing: !!run, heading: me.heading, moving: speedNow > 0.5 && grounded }),
  };
  updatePrompt(); stream(); life.tick(0, me.x, me.z);
  // every material built now, behind the loading screen, rather than in the first seconds of walking: built for the
  // buffer it is really drawn into (a computer's is not the screen, and a shader built for the screen was built twice)
  if (!phone) renderer.setRenderTarget(sceneRT);
  await renderer.compileAsync(scene, camera).catch(() => undefined);
  renderer.setRenderTarget(null);
  opts.onProgress(0.99);
  await settle();
  // the ferry's sea chart is worked out once, when the browser has a moment, so the first trip starts at once
  const idle = (window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1500));
  idle(() => { if (alive) destinations(DOCKS[0]); });
  opts.onProgress(1);
  last = performance.now(); running = true;
  if (alive) raf = requestAnimationFrame(frame);
  return api;
}
