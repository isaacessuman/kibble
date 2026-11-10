import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { loadModel } from "@/components/pet3d/pet3d";
import { BASE_HUE_3D, paletteTint } from "@/lib/palette";
import { patchTint } from "@/lib/pet3d-tint";
import { buildItem, cleanWear } from "@/lib/pet3d-items";
import { outfitsOf, type Worn } from "@/lib/looks";
import { DOORS, FOUNTAIN, LANDMARKS, NOTICE, SOLIDS, SPAWN, VISITOR_SPOTS, WORLD_BOUNDS as B, heightAt, insideBox, islandName, pushOut, walkable, type Doorway, type Landmark } from "./layout";
import { makeGround, makeSea, makeSky, paintMap } from "./terrain";
import { makeTown } from "./buildings";
import { makeLife } from "./life";
import { makeClouds, makeForest, makeGrowth, makeLamps, type Patch } from "./props";
import { LOOKS, type Look } from "./looks";
import type { LandmarkId } from "./campaign";

/* The 3D world: a third-person walk around Kibble Town. Raw three.js, everything but the pets made in code, all
   assets from this site. The React page around it (app/world) draws the buttons and panels; this file only says what
   the player is standing next to. */

export type WorldPet = { id: string; name: string; species: string; palette?: string | null; mood?: string; personality?: string; owner?: string | null; looks?: Worn; outfit?: string[]; form?: string | null; trait?: string | null };
export type WorldVisitor = { account: string; title: string; collection: string; media: string | null; line: string | null; contract?: string; tokenId?: string };
export type WorldPlayer = { id: string; pet: WorldPet };
export type Prompt = { kind: "player"; player: WorldPlayer } | { kind: "door"; door: Doorway } | { kind: "pet"; pet: WorldPet } | { kind: "landmark"; landmark: Landmark } | { kind: "board" } | { kind: "visitor"; visitor: WorldVisitor };
export type WorldState = { area: string; prompt: Prompt | null };
export type WorldApi = {
  setJoy: (x: number, y: number) => void; jump: () => void; setSprint: (on: boolean) => void; act: () => void;
  drawMap: (g: CanvasRenderingContext2D, w: number, h: number) => void; dispose: () => void; pose: (x: number, z: number, yaw: number, pitch: number, dist: number, heading?: number) => void;
  setObjective: (at: { x: number; z: number } | null) => void; setPickups: (spots: Array<{ x: number; z: number }>) => void; setLit: (ids: LandmarkId[]) => void; setEvening: (on: boolean, instant?: boolean) => void; setLamps: (on: boolean) => void; freeze: (on: boolean) => void; setVisitors: (list: WorldVisitor[]) => void;
  addPlayer: (p: WorldPlayer) => void; removePlayer: (id: string) => void; movePlayer: (id: string, x: number, z: number, heading: number, moving: boolean) => void; setTalking: (ids: string[]) => void; playerSpot: (id: string) => { x: number; z: number } | null;
  teleport: (x: number, z: number) => void; callPet: (p: WorldPet, x: number, z: number) => void; mapImage: () => HTMLCanvasElement;
  stats: () => { fps: number; calls: number; tris: number; tier: number; x: number; z: number; heading: number; moving: boolean };
  view: () => { x: number; z: number; heading: number; yaw: number; pitch: number; dist: number };
  resume: (s: { x: number; z: number; heading: number; yaw: number; pitch: number; dist: number }) => void;
};
type Opts = { look: Look; cast: WorldPet[]; me: WorldPet; phone: boolean; onState: (s: WorldState) => void; onAct: (p: Prompt) => void; onProgress: (n: number) => void; onPickup?: (left: number) => void };

const SPECIES = new Set(["blob", "bot", "cat", "frog", "owl", "pup"]);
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

const VIGNETTE = {
  uniforms: { tDiffuse: { value: null }, uAmt: { value: 0.28 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uAmt; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float v = smoothstep(0.32, 0.86, length(d)); c.rgb *= 1.0 - v * uAmt;
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); c.rgb = mix(vec3(l), c.rgb, 1.08); gl_FragColor = c; }`,
};

export async function createWorld(canvas: HTMLCanvasElement, opts: Opts): Promise<WorldApi> {
  const { look, phone } = opts;
  let tier = phone ? 0 : 2; // 2 full, 1 no bloom, 0 no shadows and a smaller picture
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, tier === 2 ? 2 : tier === 1 ? 1.5 : 1.25);
  renderer.setPixelRatio(pixelRatio());
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = look.exposure;
  renderer.shadowMap.enabled = tier > 0; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(look.fog, look.fogD);
  const camera = new THREE.PerspectiveCamera(52, 1, 0.3, 2600);
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environment = env; scene.environmentIntensity = look.env; pm.dispose();
  opts.onProgress(0.1);

  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiI); scene.add(hemi);
  const sun = new THREE.DirectionalLight(look.sun, look.sunI), sunDir = new THREE.Vector3(...look.sunDir).normalize();
  sun.castShadow = tier > 0; sun.shadow.mapSize.set(2048, 2048); const sc = sun.shadow.camera; sc.left = -62; sc.right = 62; sc.top = 62; sc.bottom = -62; sc.near = 10; sc.far = 320; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; scene.add(sun, sun.target);

  const tick0 = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
  const sky = makeSky(look); scene.add(sky); await tick0(); opts.onProgress(0.2);
  const sea = makeSea(look); scene.add(sea.mesh); await tick0(); opts.onProgress(0.35);
  const ground = makeGround(look, { cell: phone ? 2.5 : 1.25, paint: phone ? 1024 : Math.min(4096, renderer.capabilities.maxTextureSize), aniso }); scene.add(ground); await tick0(); opts.onProgress(0.5);
  const town = makeTown(look); scene.add(town); await tick0(); opts.onProgress(0.65);
  const forest = makeForest(look, tier > 0); const lamps = makeLamps(look); const growth = makeGrowth(look, phone ? 0.35 : 1); scene.add(forest.group, lamps.group, growth.group); await tick0(); opts.onProgress(0.75);
  const life = makeLife(look, phone); scene.add(life.group);
  const clouds = makeClouds(look); scene.add(clouds.mesh);
  const mapImg = paintMap(look, ground.userData.base as HTMLCanvasElement);
  // far things are only drawn once you are near enough to see them
  const streams: Array<[Patch[], number]> = [[growth.patches, phone ? 90 : 140], [forest.patches, phone ? 300 : 440], [town.userData.stream as Patch[], phone ? 320 : 520], [life.patches, phone ? 100 : 150]];
  const stream = () => { for (const [list, r] of streams) for (const p of list) p.obj.visible = (p.x - me.x) ** 2 + (p.z - me.z) ** 2 < r * r; };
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
  const wearing = (model: THREE.Object3D, p: WorldPet, height: number, items: boolean, animate: boolean) => {
    const g = new THREE.Group(); g.add(model); fit(g, height);
    if (items) for (const sku of wearOf(p)) {
      const it = buildItem(p.species, sku); if (!it) continue;
      it.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = tier > 0; if (animate && o.userData.anim) moving.push(o); });
      g.add(it);
    }
    return g;
  };
  const dress = (model: THREE.Object3D, p: WorldPet, full: boolean) => {
    model.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const old = m.material as THREE.MeshStandardMaterial;
      const mat = full ? new THREE.MeshPhysicalMaterial({ map: old.map, roughness: 0.46, clearcoat: 0.32, clearcoatRoughness: 0.28, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color(0xffffff) }) : new THREE.MeshStandardMaterial({ map: old.map, roughness: 0.5 });
      if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = 4; }
      tinted(mat, p.species, p.palette); m.material = mat; m.castShadow = tier > 0;
    });
  };
  const species = (s: string) => (SPECIES.has(s) ? s : "pup");

  const meModel = await loadModel(`/pets/3d/${species(opts.me.species)}.glb`); opts.onProgress(0.88);
  const meP = { ...opts.me, species: species(opts.me.species) };
  dress(meModel, meP, !phone);
  const me = makeBody(wearing(meModel, meP, 1.9, true, !phone), SPAWN.x, SPAWN.z); me.heading = Math.PI;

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
  type Remote = Body & { player: WorldPlayer; tx: number; tz: number; th: number; moving: boolean; placed: boolean; tag: THREE.Sprite; talk: THREE.Sprite };
  const remotes = new Map<string, Remote>(), loadingRemote = new Set<string>(), MAX_REMOTE = phone ? 12 : 24;
  const earlyPose = new Map<string, { x: number; z: number; h: number; m: boolean }>();
  const liveNpc = new Set<string>(); // a neighbour who is online in person is shown once, as the person
  const nameTag = (text: string) => {
    const cv = document.createElement("canvas"); cv.width = 320; cv.height = 72;
    const g = cv.getContext("2d")!; g.font = "800 36px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    const w = Math.min(304, g.measureText(text).width + 36); g.fillStyle = "rgba(20,24,44,.72)"; g.beginPath(); g.roundRect(160 - w / 2, 8, w, 56, 26); g.fill();
    g.fillStyle = "#fff"; g.fillText(text, 160, 38, 280);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, color: 0xa8a8a8, transparent: true, depthWrite: false, fog: false })); s.scale.set(3.4, 0.765, 1); s.position.y = 2.75;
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
  const halo = (color: number, size: number) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); s.scale.setScalar(size); return s; };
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
  // nightfall when the story is done: a blend towards the night sky, not all the way
  const night = LOOKS.lantern, EVE = 0.72, skyU = sky.userData.u as { uZ: { value: THREE.Color }; uH: { value: THREE.Color }; uSun: { value: THREE.Color } }, glowMat = town.userData.glow as THREE.MeshBasicMaterial;
  const fogC = (scene.fog as THREE.FogExp2).color;
  const blend: Array<[THREE.Color, THREE.Color, THREE.Color]> = ([[skyU.uZ.value, night.zenith], [skyU.uH.value, night.horizon], [sea.uniforms.uSky.value, night.horizon], [sea.uniforms.uFog.value, night.fog], [sea.uniforms.uDeep.value, night.deep], [sea.uniforms.uShallow.value, night.shallow], [fogC, night.fog], [sun.color, night.sun], [hemi.color, night.hemiSky], [hemi.groundColor, night.hemiGround]] as Array<[THREE.Color, number]>).map(([c, to]) => [c, c.clone(), new THREE.Color(to)]);
  let eve = 0, eveTo = 0, eveApplied = -1;
  const applyEve = () => {
    if (eve === eveApplied) return;
    eveApplied = eve; const k = eve * EVE;
    for (const [c, a, b] of blend) c.copy(a).lerp(b, k);
    sun.intensity = THREE.MathUtils.lerp(look.sunI, night.sunI, k); hemi.intensity = THREE.MathUtils.lerp(look.hemiI, night.hemiI, k); scene.environmentIntensity = THREE.MathUtils.lerp(look.env, night.env, k);
    renderer.toneMappingExposure = THREE.MathUtils.lerp(look.exposure, night.exposure, k); glowMat.color.setScalar(0.5 + THREE.MathUtils.lerp(look.glow, night.glow, k) * 0.85); bloom.strength = 0.08 + THREE.MathUtils.lerp(look.glow, night.glow, k) * 0.3;
  };

  // ------------------------------------------------------------------ the picture
  const size = new THREE.Vector2();
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.08 + look.glow * 0.3, 0.7, 1.02);
  composer.addPass(new RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(new OutputPass()); composer.addPass(new ShaderPass(VIGNETTE));
  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(pixelRatio()); renderer.setSize(w, h, false); composer.setPixelRatio(pixelRatio()); composer.setSize(w, h);
    camera.aspect = w / h; camera.fov = w < h ? 66 : 52; camera.updateProjectionMatrix(); renderer.getDrawingBufferSize(size);
  };
  resize();
  const ro = new ResizeObserver(resize); ro.observe(canvas);

  // ------------------------------------------------------------------ input
  const keys = new Set<string>();
  const joy = { x: 0, y: 0 };
  let sprint = false, wantJump = false;
  const cam = { yaw: 0, pitch: 0.34, dist: 10.5, actual: 10.5, lastDrag: -10, tx: me.x, ty: me.y + 1.5, tz: me.z };
  let drag: { id: number; x: number; y: number } | null = null;
  const typing = () => { const a = document.activeElement; return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement; };
  const onKey = (e: KeyboardEvent) => {
    if (typing() || frozen) return; // a story line, a mini-game or the feeding sheet has the keys
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "ShiftLeft", "ShiftRight"].includes(e.code)) e.preventDefault();
    if (e.code === "Space") wantJump = true;
    if (e.code === "KeyE" || e.code === "Enter") api.act();
    keys.add(e.code);
  };
  const onKeyUp = (e: KeyboardEvent) => { keys.delete(e.code); };
  const onBlur = () => keys.clear();
  const down = (e: PointerEvent) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    const k = phone ? 0.0085 : 0.0055;
    cam.yaw -= (e.clientX - drag.x) * k; cam.pitch = THREE.MathUtils.clamp(cam.pitch + (e.clientY - drag.y) * k, -0.08, 1.15);
    drag.x = e.clientX; drag.y = e.clientY; cam.lastDrag = clock;
  };
  const up = (e: PointerEvent) => { if (drag?.id === e.pointerId) drag = null; };
  const wheel = (e: WheelEvent) => { e.preventDefault(); cam.dist = THREE.MathUtils.clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 4.5, 26); };
  window.addEventListener("keydown", onKey); window.addEventListener("keyup", onKeyUp); window.addEventListener("blur", onBlur);
  canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up); canvas.addEventListener("wheel", wheel, { passive: false });

  // ------------------------------------------------------------------ the frame
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let clock = 0, last = performance.now(), raf = 0, alive = true, vy = 0, grounded = true, speedNow = 0, vx = 0, vz = 0, leanNow = 0, landed = 0, frozen = false;
  let lastState = "", promptNow: Prompt | null = null;
  let fpsT = 0, fpsN = 0, fps = 60, slow = 0;

  const stepMove = (dt: number) => {
    const ix = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) + joy.x;
    const iz = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) + joy.y;
    const mag = Math.min(1, Math.hypot(ix, iz)), run = sprint || keys.has("ShiftLeft") || keys.has("ShiftRight"), sn = Math.sin(cam.yaw), cs = Math.cos(cam.yaw);
    const len = Math.hypot(ix, iz) || 1, dx = (ix / len) * cs - (iz / len) * sn, dz = -(ix / len) * sn - (iz / len) * cs, want = mag * (run ? 15 : 9.5);
    const k = mag > 0.02 ? (grounded ? 11 : 3.5) : grounded ? 13 : 1.2;
    vx = damp(vx, dx * want, k, dt); vz = damp(vz, dz * want, k, dt);
    const moved = (nx: number, nz: number) => { const p = pushOut(nx, nz); return walkable(p.x, p.z) ? p : null; };
    const fx = me.x + vx * dt, fz = me.z + vz * dt;
    const p = moved(fx, fz) ?? moved(fx, me.z) ?? moved(me.x, fz);
    if (p) { me.x = THREE.MathUtils.clamp(p.x, B.x0, B.x1); me.z = THREE.MathUtils.clamp(p.z, B.z0, B.z1); } else { vx *= 0.5; vz *= 0.5; }
    speedNow = Math.hypot(vx, vz);
    if (speedNow > 0.4) {
      const before = me.heading; me.heading = dampAngle(me.heading, Math.atan2(vx, vz), 13, dt);
      leanNow = damp(leanNow, THREE.MathUtils.clamp(angle(me.heading - before) / Math.max(dt, 0.001) * 0.05, -0.32, 0.32), 10, dt);
      // the camera drifts round behind a pet walking sideways, unless the player just turned it
      if (clock - cam.lastDrag > 1.4) cam.yaw = dampAngle(cam.yaw, Math.atan2(-vx, -vz), 0.55 * (speedNow / 9.5) * Math.min(1, Math.abs(Math.sin(angle(Math.atan2(-vx, -vz) - cam.yaw))) * 1.6), dt);
    } else leanNow = damp(leanNow, 0, 8, dt);
    const ground = heightAt(me.x, me.z);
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
    b.blob.position.set(b.x, heightAt(b.x, b.z) + 0.07, b.z); const s = 1 - Math.min(0.5, (b.y - heightAt(b.x, b.z) + hop) * 0.25); b.blob.scale.setScalar(s);
  };

  const stepNpcs = (dt: number) => {
    for (const n of npcs) {
      const d = Math.hypot(n.x - me.x, n.z - me.z), near = d < 130;
      n.root.visible = n.blob.visible = near && !liveNpc.has(n.pet.id); if (!near) continue;
      if (n.asleep) { n.moving = false; n.inner.rotation.x = 0.3; animate(n, false, 0, dt * 0.4); continue; }
      if (d < 5) { n.moving = false; n.heading = dampAngle(n.heading, Math.atan2(me.x - n.x, me.z - n.z), 6, dt); animate(n, false, 0, dt); continue; }
      if (n.moving) {
        const dx = n.tx - n.x, dz = n.tz - n.z, l = Math.hypot(dx, dz);
        if (l < 0.25) { n.moving = false; n.wait = 1.5 + Math.random() * 5; }
        else {
          const p = pushOut(n.x + (dx / l) * 2.3 * dt, n.z + (dz / l) * 2.3 * dt, 0.7);
          if (walkable(p.x, p.z)) { n.x = p.x; n.z = p.z; n.y = heightAt(n.x, n.z); n.heading = dampAngle(n.heading, Math.atan2(dx, dz), 7, dt); } else { n.moving = false; n.wait = 1; }
        }
      } else if ((n.wait -= dt) <= 0) { const a = Math.random() * 6.28, r = 1.5 + Math.random() * 5; n.tx = n.home.x + Math.cos(a) * r; n.tz = n.home.z + Math.sin(a) * r; n.moving = true; }
      animate(n, n.moving, 2.3, dt);
    }
  };

  const stepRemotes = (dt: number) => {
    for (const r of remotes.values()) {
      const near = r.placed && Math.hypot(r.tx - me.x, r.tz - me.z) < 130;
      r.root.visible = r.blob.visible = near; if (!near) continue;
      r.x = damp(r.x, r.tx, 9, dt); r.z = damp(r.z, r.tz, 9, dt); r.y = heightAt(r.x, r.z); r.heading = dampAngle(r.heading, r.th, 10, dt);
      animate(r, r.moving, 9, dt);
      if (r.talk.visible) r.talk.scale.setScalar(1.15 + Math.sin(clock * 9) * 0.22);
    }
  };

  const stepCamera = (dt: number) => {
    cam.tx = damp(cam.tx, me.x, 11, dt); cam.tz = damp(cam.tz, me.z, 11, dt); cam.ty = damp(cam.ty, me.y + 1.5, grounded ? 7 : 3.5, dt);
    const geared = cam.dist * (0.82 + Math.max(0, cam.pitch) * 0.5), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const ux = Math.sin(cam.yaw) * cp, uy = sp, uz = Math.cos(cam.yaw) * cp;
    // a building between the pet and the camera pulls the camera in: fast going in, slow coming back
    let free = geared;
    for (const b of SOLIDS) {
      let t0 = 0.5, t1 = geared, hit = true;
      for (const [o, u, lo, hi] of [[cam.tx, ux, b.x0, b.x1], [cam.tz, uz, b.z0, b.z1]] as const) {
        if (Math.abs(u) < 1e-5) { if (o < lo || o > hi) hit = false; continue; }
        const a = (lo - 0.5 - o) / u, c = (hi + 0.5 - o) / u; t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
      }
      if (hit && t0 < t1 && cam.ty + uy * t0 < ("place" in b ? BUILDING_TOP : 9.5)) free = Math.min(free, Math.max(0.8, t0 - 0.4));
    }
    cam.actual = damp(cam.actual, free, free < cam.actual ? 22 : 2.4, dt);
    const x = cam.tx + ux * cam.actual, z = cam.tz + uz * cam.actual; let y = cam.ty + uy * cam.actual + Math.max(0, 2.2 - cam.actual) * 2.4; // backed against a wall, the camera looks down from above instead
    const floor = Math.max(heightAt(x, z), 0) + 0.7; if (y < floor) y = floor;
    camera.position.set(x, y, z); camera.lookAt(cam.tx, cam.ty + 0.25, cam.tz);
    sun.target.position.set(me.x, me.y, me.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 170);
  };

  const updatePrompt = () => {
    let p: Prompt | null = null, best = Infinity;
    for (const n of npcs) { const d = Math.hypot(n.x - me.x, n.z - me.z); if (d < 3.3 && d < best && !liveNpc.has(n.pet.id)) { best = d; p = { kind: "pet", pet: n.pet }; } }
    for (const r of remotes.values()) { const d = Math.hypot(r.x - me.x, r.z - me.z); if (r.placed && d < 3.6 && d < best) { best = d; p = r.player.id.startsWith("called:") ? { kind: "pet", pet: r.player.pet } : { kind: "player", player: r.player }; } }
    for (const v of guests) { const d = Math.hypot(v.x - me.x, v.z - me.z); if (d < 3.6 && d < best) { best = d; p = { kind: "visitor", visitor: v.visitor }; } }
    if (!p && Math.hypot(NOTICE.x - me.x, NOTICE.z - me.z) < 4.4) p = { kind: "board" };
    if (!p) for (const d of DOORS) { const q = Math.hypot(d.x - me.x, d.z - me.z); if (q < (d.place.id === "lawn" ? 0 : 5.2) && q < best) { best = q; p = { kind: "door", door: d }; } }
    if (!p) { const q = Math.hypot(FOUNTAIN.x - me.x, FOUNTAIN.z - me.z); if (q < 7) p = { kind: "door", door: DOORS.find((d) => d.place.id === "lawn")! }; }
    if (!p) for (const l of LANDMARKS) { const q = Math.hypot(l.x - me.x, l.z - me.z); if (q < l.r + 5) { p = { kind: "landmark", landmark: l }; break; } }
    promptNow = p;
    const area = islandName(me.x, me.z), key = `${area}|${p ? (p.kind === "pet" ? p.pet.id : p.kind === "door" ? p.door.place.id : p.kind === "landmark" ? p.landmark.id : p.kind === "visitor" ? p.visitor.account : p.kind === "player" ? p.player.id : "board") : ""}`;
    if (key !== lastState) { lastState = key; opts.onState({ area, prompt: p }); }
  };

  const frame = (now: number) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
    if (!frozen) stepMove(dt); else { vx = vz = speedNow = 0; wantJump = false; }
    stepNpcs(dt);
    stepRemotes(dt);
    animate(me, speedNow > 0.5 && grounded, speedNow, dt);
    me.inner.rotation.z = -leanNow; me.inner.rotation.x = reduced ? 0 : THREE.MathUtils.clamp(speedNow * 0.012, 0, 0.16);
    if (landed > 0) { landed = Math.max(0, landed - dt * 6); const q = Math.sin(landed * Math.PI) * 0.16; me.inner.scale.set(1 + q, 1 - q, 1 + q); }
    stepCamera(dt);
    if (sweep) sweep.rotation.y = clock * 0.45;
    if (eve !== eveTo) { eve = eveTo > eve ? Math.min(eveTo, eve + dt / 6) : Math.max(eveTo, eve - dt / 6); }
    applyEve();
    if (objective) { const d = Math.hypot(objective.x - me.x, objective.z - me.z); beamMat.opacity = (0.45 + Math.sin(clock * 2.4) * 0.12) * Math.min(1, Math.max(0, (d - 6) / 12)); }
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i]; p.mesh.position.y = p.y + 1.1 + Math.sin(clock * 2.6 + i) * 0.22; p.mesh.rotation.y = clock * 2;
      if (Math.hypot(p.x - me.x, p.z - me.z) < 2.4) { scene.remove(p.mesh); pickups.splice(i, 1); opts.onPickup?.(pickups.length); }
    }
    if (!reduced) {
      for (const o of moving) {
        const a = o.userData.anim as { kind: string; phase: number }; o.userData.base ??= { p: o.position.clone(), s: o.scale.clone() }; const b = o.userData.base as { p: THREE.Vector3; s: THREE.Vector3 };
        if (a.kind === "bob") { o.position.y = b.p.y + Math.sin(clock * 1.6 + a.phase) * 0.012; o.rotation.z = Math.sin(clock * 0.9) * 0.06; }
        if (a.kind === "float") { o.position.y = b.p.y + Math.sin(clock * 1.3 + a.phase) * 0.025; o.rotation.y = Math.sin(clock * 0.8 + a.phase) * 0.5; }
        if (a.kind === "twinkle") { o.scale.copy(b.s).multiplyScalar(0.7 + 0.4 * Math.abs(Math.sin(clock * 1.8 + a.phase))); o.rotation.z = clock * 0.6 + a.phase; }
      }
    }
    sea.tick(clock); forest.tick(clock); clouds.tick(clock);
    if (!reduced) { life.tick(clock, me.x, me.z); for (const s of spin) s.rotation.z = clock * 0.5; }
    if (Math.floor(clock * 4) !== Math.floor((clock - dt) * 4)) stream();
    if (Math.floor(clock * 8) !== Math.floor((clock - dt) * 8)) updatePrompt();
    renderer.info.reset();
    if (tier >= 1) composer.render(dt); else renderer.render(scene, camera);
    // a slow machine gives up the expensive things one by one
    fpsN++; fpsT += dt;
    if (fpsT > 1) {
      fps = fpsN / fpsT; fpsN = 0; fpsT = 0;
      slow = fps < 30 ? slow + 1 : 0;
      if (slow >= 3 && tier > 0) { tier--; slow = 0; if (tier === 1) bloom.enabled = false; if (tier === 0) { renderer.shadowMap.enabled = false; sun.castShadow = false; scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; }); } resize(); }
    }
  };

  const api: WorldApi = {
    setJoy: (x, y) => { joy.x = x; joy.y = y; },
    jump: () => { wantJump = true; },
    setSprint: (on) => { sprint = on; },
    act: () => { if (promptNow) opts.onAct(promptNow); },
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
        const dx = (objective.x - me.x) * s, dz = (objective.z - me.z) * s, c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), rim = w / 2 - 9; let mx = dx * c - dz * sn, my = dx * sn + dz * c; const l = Math.hypot(mx, my); if (l > rim) { mx *= rim / l; my *= rim / l; }
        g.fillStyle = "#ffd27a"; g.strokeStyle = "rgba(60,30,10,.8)"; g.lineWidth = 2; g.beginPath(); g.arc(w / 2 + mx, h / 2 + my, 7, 0, 7); g.fill(); g.stroke();
      }
      for (const r of remotes.values()) {
        if (!r.placed) continue;
        const dx = (r.x - me.x) * s, dz = (r.z - me.z) * s, c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), mx = dx * c - dz * sn, my = dx * sn + dz * c;
        if (Math.hypot(mx, my) < w / 2 - 6) { g.fillStyle = "#7cffb0"; g.strokeStyle = "rgba(10,40,30,.8)"; g.lineWidth = 2; g.beginPath(); g.arc(w / 2 + mx, h / 2 + my, 5, 0, 7); g.fill(); g.stroke(); }
      }
      g.save(); g.translate(w / 2, h / 2); g.rotate(cam.yaw - me.heading + Math.PI); g.fillStyle = "#fff"; g.strokeStyle = "rgba(30,30,50,.7)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 7); g.lineTo(0, 3.5); g.lineTo(-6, 7); g.closePath(); g.fill(); g.stroke(); g.restore();
    },
    dispose: () => {
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("pointercancel", up); canvas.removeEventListener("wheel", wheel);
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mt) ? mt : mt ? [mt] : []).forEach((x) => x.dispose()); });
      composer.dispose(); target.dispose(); env.dispose(); renderer.dispose();
    },
    pose: (x, z, yaw, pitch, dist, heading) => {
      if (insideBox(x, z)) return;
      me.x = x; me.z = z; me.y = heightAt(x, z); vx = vz = 0; speedNow = 0; cam.yaw = yaw; cam.pitch = pitch; cam.dist = dist; cam.lastDrag = clock + 9999; cam.tx = x; cam.tz = z; cam.ty = me.y + 1.5;
      if (heading !== undefined) me.heading = heading;
      const geared = dist * (0.82 + Math.max(0, pitch) * 0.5); cam.actual = geared;
    },
    setObjective: (at) => { objective = at; beam.visible = !!at; if (at) beam.position.set(at.x, heightAt(at.x, at.z) + 35, at.z); },
    setPickups: (spots) => {
      clearPickups();
      for (const s of spots) { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3c).multiplyScalar(2.4) })), halo(0xff9a3c, 5)); const y = heightAt(s.x, s.z); g.position.set(s.x, y + 1.1, s.z); scene.add(g); pickups.push({ mesh: g, x: s.x, z: s.z, y }); }
    },
    setLit: (ids) => { for (const id of ids) lightUp(id); for (const [id, g] of lit) if (!ids.includes(id)) { scene.remove(g); lit.delete(id); if (id === "lighthouse") sweep = null; } },
    setEvening: (on, instant) => { eveTo = on ? 1 : 0; if (instant) eve = eveTo; },
    setLamps: (on) => lamps.setOn(on),
    freeze: (on) => { frozen = on; },
    teleport: (x, z) => {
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
    addPlayer: (p) => {
      if (remotes.has(p.id) || loadingRemote.has(p.id) || remotes.size + loadingRemote.size >= MAX_REMOTE || p.pet.id === opts.me.id) return;
      loadingRemote.add(p.id);
      const sp = species(p.pet.species), pet = { ...p.pet, species: sp };
      void loadModel(`/world/pets/${sp}.glb`).then((model) => {
        if (!alive || !loadingRemote.delete(p.id)) return; // they left while the model loaded
        dress(model, pet, false);
        const b = makeBody(wearing(model, pet, 1.85, !phone, false), SPAWN.x, SPAWN.z);
        const tag = nameTag(p.pet.name), talk = halo(0x7cffb0, 1.2); talk.position.y = 3.65; talk.visible = false; b.root.add(tag, talk); b.root.visible = b.blob.visible = false;
        remotes.set(p.id, { ...b, player: p, tx: b.x, tz: b.z, th: 0, moving: false, placed: false, tag, talk });
        liveNpc.add(p.pet.id);
        const early = earlyPose.get(p.id); if (early) { api.movePlayer(p.id, early.x, early.z, early.h, early.m); earlyPose.delete(p.id); }
      }).catch(() => loadingRemote.delete(p.id));
    },
    removePlayer: (id) => {
      loadingRemote.delete(id); earlyPose.delete(id);
      const r = remotes.get(id); if (!r) return;
      scene.remove(r.root, r.blob); r.tag.material.map?.dispose(); r.tag.material.dispose(); r.talk.material.dispose();
      r.root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !(o as THREE.Sprite).isSprite) m.dispose(); });
      remotes.delete(id); liveNpc.delete(r.player.pet.id);
    },
    movePlayer: (id, x, z, h, m) => {
      const r = remotes.get(id);
      if (!r) { if (loadingRemote.has(id)) earlyPose.set(id, { x, z, h, m }); return; }
      r.tx = x; r.tz = z; r.th = h; r.moving = m;
      if (!r.placed) { r.placed = true; r.x = x; r.z = z; r.heading = h; r.y = heightAt(x, z); }
    },
    setTalking: (ids) => { for (const [id, r] of remotes) r.talk.visible = ids.includes(id); },
    playerSpot: (id) => { const r = remotes.get(id); return r?.placed ? { x: r.x, z: r.z } : null; },
    setVisitors: (list) => {
      clearGuests();
      list.slice(0, VISITOR_SPOTS.length).forEach((visitor, i) => {
        const { x, z } = VISITOR_SPOTS[i], group = new THREE.Group(); group.position.set(x, heightAt(x, z), z);
        group.add(new THREE.Mesh(standGeo, standMat));
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ color: visitor.media ? 0xffffff : 0xd8c8a8 })); sp.scale.setScalar(2.5); sp.position.y = 1.65; group.add(sp);
        if (visitor.media) texLoader.load(`/api/town/visitor-image?v=${encodeURIComponent(visitor.account)}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; sp.material.map = t; sp.material.needsUpdate = true; });
        scene.add(group); guests.push({ visitor, x, z, group });
      });
    },
    view: () => ({ x: me.x, z: me.z, heading: me.heading, yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist }),
    resume: (s) => {
      if (!walkable(s.x, s.z) || insideBox(s.x, s.z)) return;
      me.x = s.x; me.z = s.z; me.y = heightAt(s.x, s.z); me.heading = s.heading; vx = vz = 0; speedNow = 0;
      cam.yaw = s.yaw; cam.pitch = s.pitch; cam.dist = s.dist; cam.actual = s.dist; cam.tx = s.x; cam.tz = s.z; cam.ty = me.y + 1.5;
    },
    stats: () => ({ fps, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, tier, x: me.x, z: me.z, heading: me.heading, moving: speedNow > 0.5 && grounded }),
  };
  updatePrompt(); stream(); life.tick(0, me.x, me.z);
  opts.onProgress(1);
  raf = requestAnimationFrame(frame);
  return api;
}
