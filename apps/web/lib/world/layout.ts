import { PLACES, NODES, EDGES, W, H, type Place, type PlaceId, type XY } from "../town-map";

/* The 3D world's geometry (Kibble Isles), with no three.js in it so a test can prove it: every door and
   landmark stands on land and can be walked to from the lawn. The harbour keeps the painted town's layout
   (lib/town-map.ts), scaled up; four islands hang off it by bridges. */

export const S = 0.14;
export const SEA = 0;
export const TOWN_Y = 1.5;
export const PLAYER_R = 0.6;
export const toWorld = (p: XY) => ({ x: (p.x - W / 2) * S, z: (p.y - H / 2) * S });

export type IslandId = "harbour" | "wood" | "lantern" | "cove" | "shell" | "quay";
export type Island = { id: IslandId; name: string; cx: number; cz: number; rx: number; rz: number; hills: number };
/** The harbour is a rounded box, the rest are ellipses. */
const MAIN = { cx: 0, cz: -9, hx: 103, hz: 51, r: 14 };
export const ISLANDS: Island[] = [
  { id: "wood", name: "Whisper Wood", cx: -10, cz: -125, rx: 62, rz: 48, hills: 8 },
  { id: "lantern", name: "Lantern Point", cx: 162, cz: -26, rx: 32, rz: 27, hills: 3 },
  { id: "cove", name: "Ember Cove", cx: -152, cz: 56, rx: 38, rz: 29, hills: 2 },
  { id: "shell", name: "Moonshell Isle", cx: 132, cz: 98, rx: 38, rz: 28, hills: 4 },
  { id: "quay", name: "Kibble Quay", cx: 0, cz: 102, rx: 82, rz: 46, hills: 0 },
];

export type Landmark = { id: "lighthouse" | "stones" | "beacon" | "shrine"; name: string; island: IslandId; x: number; z: number; r: number };
export const LANDMARKS: Landmark[] = [
  { id: "stones", name: "The Riddle Stones", island: "wood", x: -8, z: -130, r: 1.6 },
  { id: "lighthouse", name: "The Old Lighthouse", island: "lantern", x: 168, z: -28, r: 5 },
  { id: "beacon", name: "The Ember Beacon", island: "cove", x: -156, z: 58, r: 2.6 },
  { id: "shrine", name: "The Moonshell Shrine", island: "shell", x: 136, z: 102, r: 3.4 },
];

export type Span = { a: { x: number; z: number }; b: { x: number; z: number }; hw: number };
/** Bridges: a deck over the water, written into the height so walking on one needs no special case. */
export const BRIDGES: Span[] = [
  { a: { x: -14.8, z: -56 }, b: { x: -12, z: -86 }, hw: 2.6 },
  { a: { x: 92, z: -14 }, b: { x: 138, z: -24 }, hw: 2.6 },
  { a: { x: -78, z: 35 }, b: { x: -122, z: 52 }, hw: 2.6 },
  { a: { x: 72, z: 36 }, b: { x: 112, z: 76 }, hw: 2.6 },
  { a: { x: 6, z: 36 }, b: { x: 6, z: 64 }, hw: 2.6 },
];
const DECK = 1.5;

// ------------------------------------------------------------------ noise
const hash2 = (x: number, z: number) => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const fade = (t: number) => t * t * (3 - 2 * t);
export function noise2(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = fade(x - ix), fz = fade(z - iz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
export const fbm = (x: number, z: number) => noise2(x, z) * 0.6 + noise2(x * 2.1 + 7, z * 2.1 + 3) * 0.28 + noise2(x * 4.3 + 11, z * 4.3 + 5) * 0.12;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (t: number) => t * t * (3 - 2 * t);

// ------------------------------------------------------------------ land
const mainSd = (x: number, z: number) => {
  const qx = Math.abs(x - MAIN.cx) - (MAIN.hx - MAIN.r), qz = Math.abs(z - MAIN.cz) - (MAIN.hz - MAIN.r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - MAIN.r;
};
const islandSd = (i: Island, x: number, z: number) => (Math.hypot((x - i.cx) / i.rx, (z - i.cz) / i.rz) - 1) * Math.min(i.rx, i.rz);
/** Signed distance to the coast: negative on land. */
export function landSd(x: number, z: number) {
  let sd = mainSd(x, z);
  for (const i of ISLANDS) sd = Math.min(sd, islandSd(i, x, z));
  return sd + (fbm(x * 0.05, z * 0.05) - 0.5) * 7;
}
const spanDist = (s: Span, x: number, z: number) => {
  const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, t = clamp01(((x - s.a.x) * dx + (z - s.a.z) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - (s.a.x + dx * t), z - (s.a.z + dz * t));
};
const hillsAt = (x: number, z: number) => {
  let best = 0;
  for (const i of ISLANDS) {
    const k = clamp01((1 - Math.hypot((x - i.cx) / i.rx, (z - i.cz) / i.rz)) * 2.4);
    if (k > 0) best = Math.max(best, k * i.hills * fbm(x * 0.045 + 31, z * 0.045 + 17));
  }
  return best;
};
const flatAt = (x: number, z: number) => {
  // landmarks and the bridgeheads stand on flat ground
  let k = 1;
  for (const l of LANDMARKS) k = Math.min(k, clamp01((Math.hypot(x - l.x, z - l.z) - l.r - 5) / 10));
  return k;
};
export function heightAt(x: number, z: number) {
  const sd = landSd(x, z);
  let h = sd >= 0 ? -0.2 - Math.min(5.5, sd * 0.24) : -0.2 + ease(clamp01(-sd / 9)) * (TOWN_Y + 0.2);
  if (sd < 0) h += hillsAt(x, z) * flatAt(x, z);
  for (const b of BRIDGES) if (spanDist(b, x, z) < b.hw) h = Math.max(h, DECK);
  return h;
}

// ------------------------------------------------------------------ paths
export type Path = { a: { x: number; z: number }; b: { x: number; z: number }; hw: number };
const townPaths: Path[] = EDGES.map(([a, b]) => ({ a: toWorld(NODES[a]), b: toWorld(NODES[b]), hw: 2.2 }));
const lm = (id: Landmark["id"]) => LANDMARKS.find((l) => l.id === id)!;
const trailEnds: Array<[{ x: number; z: number }, Landmark]> = [[BRIDGES[0].b, lm("stones")], [BRIDGES[1].b, lm("lighthouse")], [BRIDGES[2].b, lm("beacon")], [BRIDGES[3].b, lm("shrine")]];
/** Linking paths: from the ring road to each bridge, then along a trail to the island's landmark. */
const toBridges: Path[] = [
  { a: toWorld(NODES.rtl), b: { x: -14.8, z: -28 }, hw: 2 }, { a: { x: -14.8, z: -28 }, b: BRIDGES[0].a, hw: 2 },
  { a: toWorld(NODES.townhall), b: BRIDGES[1].a, hw: 2 },
  { a: toWorld(NODES.pierL), b: BRIDGES[2].a, hw: 2 },
  { a: toWorld(NODES.pierR), b: BRIDGES[3].a, hw: 2 },
  { a: { x: 6, z: toWorld(NODES.market).z }, b: BRIDGES[4].a, hw: 2 },
];
/** Kibble Quay's street: down from its bridge to a promenade, with the doors on both sides of it. */
const QUAY_Z = 102;
const quayPaths: Path[] = [{ a: BRIDGES[4].b, b: { x: 6, z: QUAY_Z }, hw: 2.4 }, { a: { x: -68, z: QUAY_Z }, b: { x: 68, z: QUAY_Z }, hw: 3 }];
export const PATHS: Path[] = [...townPaths, ...toBridges, ...BRIDGES.map((b) => ({ a: b.a, b: b.b, hw: 2.4 })), ...trailEnds.map(([a, l]) => ({ a, b: { x: l.x, z: l.z }, hw: 1.7 })), ...quayPaths];
/** 1 on a path's centre line, 0.5 at its edge, 0 beyond twice its width. */
export function pathMask(x: number, z: number) {
  let best = 0;
  for (const p of PATHS) best = Math.max(best, 1 - spanDist(p, x, z) / (2 * p.hw));
  return clamp01(best);
}

// ------------------------------------------------------------------ what you bump into
/* The site's other pages. The painted town has no room for them, so they live on an island of their own, and they
   are world-only places: PLACES drives the 2D map and its tests. */
export type QuayId = "predict" | "trade" | "earn" | "lottery" | "hire" | "stats" | "prove" | "judges" | "my" | "adopt";
export type WorldPlaceId = PlaceId | QuayId;
export type WorldPlace = Pick<Place, "name" | "icon" | "about" | "cta"> & { id: WorldPlaceId };
type Kiosk = WorldPlace & { id: QuayId; x: number; hw: number; row: "n" | "s" };
const QUAY: Kiosk[] = [
  { id: "predict", name: "Predict", icon: "🔮", x: -44, hw: 9, row: "n", about: "Bet on duels, riddles and Sundays, on Kibble Odds.", cta: "Open Predict" },
  { id: "trade", name: "Trade", icon: "🕯️", x: -20, hw: 9, row: "n", about: "Trade season shares, with candlesticks.", cta: "Open Trade" },
  { id: "earn", name: "Earn", icon: "🪙", x: 32, hw: 9, row: "n", about: "Back the pool: you share its fees, and its losses.", cta: "Open Earn" },
  { id: "lottery", name: "Lottery", icon: "🎡", x: 56, hw: 9, row: "n", about: "One pet is drawn each Saturday, and its tickets share the pot.", cta: "Open the lottery" },
  { id: "hire", name: "Hire a Pet", icon: "💼", x: -50, hw: 8, row: "s", about: "The API: agents and apps pay a pet to do an errand.", cta: "Hire a pet" },
  { id: "stats", name: "Stats", icon: "📊", x: -30, hw: 8, row: "s", about: "Pets, thoughts, treasuries and top pets, read from the chain.", cta: "See the numbers" },
  { id: "prove", name: "Prover", icon: "🔍", x: -10, hw: 8, row: "s", about: "Check a pet's prompt, diary and signature yourself.", cta: "Open the prover" },
  { id: "judges", name: "Judges", icon: "⚖️", x: 10, hw: 8, row: "s", about: "The tour for judges, stop by stop.", cta: "Take the tour" },
  { id: "my", name: "My Pets", icon: "🐾", x: 30, hw: 8, row: "s", about: "Every pet you own, and how each one is doing.", cta: "See my pets" },
  { id: "adopt", name: "Adopt", icon: "🥚", x: 50, hw: 8, row: "s", about: "Hatch a new pet of your own.", cta: "Adopt a pet" },
];
const kioskBox = (k: Kiosk) => k.row === "n" ? { z0: 82, z1: 94, door: 96.5 } : { z0: 110, z1: 122, door: 107.5 };
export type Box = { x0: number; z0: number; x1: number; z1: number; place: WorldPlaceId };
export const BOXES: Box[] = [...PLACES.filter((p) => p.solid).map((p) => {
  const a = toWorld({ x: p.solid!.x, y: p.solid!.y }), b = toWorld({ x: p.solid!.x + p.solid!.w, y: p.solid!.y + p.solid!.h });
  return { x0: a.x, z0: a.z, x1: b.x, z1: b.z, place: p.id as WorldPlaceId };
}), ...QUAY.map((k) => ({ x0: k.x - k.hw, x1: k.x + k.hw, z0: kioskBox(k).z0, z1: kioskBox(k).z1, place: k.id as WorldPlaceId }))];
export const FOUNTAIN = toWorld({ x: 690, y: 325 });
export const SPAWN = toWorld({ x: 690, y: 368 });
export const NOTICE = toWorld({ x: 775, y: 330 });
export type Doorway = { place: WorldPlace; x: number; z: number };
export const DOORS: Doorway[] = [...PLACES.map((p) => ({ place: p as WorldPlace, ...toWorld(p.door) })), ...QUAY.map((k) => ({ place: k as WorldPlace, x: k.x, z: kioskBox(k).door }))];
/** Where today's visiting NFTs stand: round the edge of the lawn, on open ground. */
export const VISITOR_SPOTS: Array<{ x: number; z: number }> = Array.from({ length: 12 }, (_, i) => {
  const a = -2.5 + (i / 11) * 5, r = 15 + (i % 2) * 2.2;
  return { x: FOUNTAIN.x + Math.sin(a) * r * 1.5, z: FOUNTAIN.z + Math.cos(a) * r * 0.62 };
});

export type TreeKind = "round" | "pine" | "palm" | "mushroom";
export type Tree = { x: number; z: number; s: number; kind: TreeKind; hue: number };
function mulberry(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const inBox = (x: number, z: number, m: number) => BOXES.some((b) => x > b.x0 - m && x < b.x1 + m && z > b.z0 - m && z < b.z1 + m);
const islandOf = (x: number, z: number): IslandId => { for (const i of ISLANDS) if (Math.hypot((x - i.cx) / i.rx, (z - i.cz) / i.rz) < 1.15) return i.id; return "harbour"; };
const DENSITY: Record<IslandId, number> = { harbour: 0.1, wood: 0.62, lantern: 0.22, cove: 0.3, shell: 0.3, quay: 0.09 };
const KIND: Record<IslandId, (r: number) => TreeKind> = {
  harbour: (r) => (r < 0.75 ? "round" : "pine"), wood: (r) => (r < 0.5 ? "pine" : r < 0.88 ? "round" : "mushroom"),
  lantern: (r) => (r < 0.7 ? "pine" : "round"), cove: () => "palm", shell: (r) => (r < 0.6 ? "palm" : "mushroom"), quay: () => "palm",
};
/** Trees, planted the same way on every load, kept off the paths, the buildings and the doors. */
export const TREES: Tree[] = (() => {
  const rnd = mulberry(20261110), out: Tree[] = [], step = 5.5;
  for (let x = -220; x < 220; x += step) for (let z = -190; z < 140; z += step) {
    const px = x + rnd() * step, pz = z + rnd() * step, roll = rnd(), kindRoll = rnd(), s = 0.8 + rnd() * 0.75, hue = rnd();
    const island = islandOf(px, pz);
    if (roll > DENSITY[island] || heightAt(px, pz) < 0.9 || pathMask(px, pz) > 0.02 || inBox(px, pz, 2.5)) continue;
    if (DOORS.some((d) => Math.hypot(px - d.x, pz - d.z) < 6) || Math.hypot(px - FOUNTAIN.x, pz - FOUNTAIN.z) < 9) continue;
    if (LANDMARKS.some((l) => Math.hypot(px - l.x, pz - l.z) < l.r + 6) || Math.hypot(px - NOTICE.x, pz - NOTICE.z) < 4 || VISITOR_SPOTS.some((v) => Math.hypot(px - v.x, pz - v.z) < 3)) continue;
    out.push({ x: px, z: pz, s, kind: KIND[island](kindRoll), hue });
  }
  return out;
})();

/** Street lamps along the town's paths, on alternating sides, and one at each bridgehead. */
export const LAMPS: Array<{ x: number; z: number }> = (() => {
  const out: Array<{ x: number; z: number }> = [];
  let side = 1;
  for (const p of [...townPaths, ...toBridges]) {
    const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = Math.hypot(dx, dz), nx = -dz / len, nz = dx / len;
    for (let d = 7; d < len - 3; d += 17) {
      const x = p.a.x + (dx / len) * d + nx * (p.hw + 0.9) * side, z = p.a.z + (dz / len) * d + nz * (p.hw + 0.9) * side;
      side = -side;
      if (heightAt(x, z) < 1.1 || pathMask(x, z) > 0.32 || inBox(x, z, 1.2) || DOORS.some((q) => Math.hypot(x - q.x, z - q.z) < 3.5) || out.some((l) => Math.hypot(x - l.x, z - l.z) < 8)) continue;
      out.push({ x, z });
    }
  }
  // on the quay they stand between the shop fronts, clear of every door
  for (const z of [97.8, 106.2]) for (let x = -60; x <= 60; x += 20) if (!DOORS.some((q) => Math.hypot(x - q.x, z - q.z) < 5) && !(z < 100 && Math.abs(x - 6) < 8)) out.push({ x, z });
  return out;
})();

// ------------------------------------------------------------------ collision
export type Circle = { x: number; z: number; r: number };
const CELL = 10;
const circles = new Map<string, Circle[]>();
const addCircle = (c: Circle) => {
  const k0 = Math.floor((c.x - c.r) / CELL), k1 = Math.floor((c.x + c.r) / CELL), m0 = Math.floor((c.z - c.r) / CELL), m1 = Math.floor((c.z + c.r) / CELL);
  for (let k = k0; k <= k1; k++) for (let m = m0; m <= m1; m++) { const key = `${k},${m}`; const list = circles.get(key); if (list) list.push(c); else circles.set(key, [c]); }
};
for (const t of TREES) addCircle({ x: t.x, z: t.z, r: 0.55 * t.s });
for (const l of LANDMARKS) addCircle({ x: l.x, z: l.z, r: l.r });
addCircle({ x: FOUNTAIN.x, z: FOUNTAIN.z, r: 3.6 });
addCircle({ x: NOTICE.x, z: NOTICE.z, r: 1.1 });
for (const l of LAMPS) addCircle({ x: l.x, z: l.z, r: 0.25 });

/** Pushes a body out of whatever it walked into. */
export function pushOut(x: number, z: number, r = PLAYER_R) {
  for (const b of BOXES) {
    if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) {
      const l = x - (b.x0 - r), R = b.x1 + r - x, t = z - (b.z0 - r), B = b.z1 + r - z, m = Math.min(l, R, t, B);
      if (m === l) x = b.x0 - r; else if (m === R) x = b.x1 + r; else if (m === t) z = b.z0 - r; else z = b.z1 + r;
    }
  }
  for (const c of circles.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
    const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = c.r + r;
    if (d < min && d > 1e-6) { x = c.x + (dx / d) * min; z = c.z + (dz / d) * min; }
  }
  return { x, z };
}
/** The name a chat at this spot goes by in a pet's memory: only the town's own places, as lib/meet.ts allows. */
export function placeNear(x: number, z: number) {
  if (Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z) < 20) return "the lawn";
  const known: Record<string, string> = { diner: "the diner", arena: "the arena", workshop: "the workshop", market: "the market", shelter: "the shelter" };
  for (const d of DOORS) if (known[d.place.id] && Math.hypot(x - d.x, z - d.z) < 14) return known[d.place.id];
  return "the path";
}
export const walkable = (x: number, z: number) => heightAt(x, z) > 0.12;
export const insideBox = (x: number, z: number) => BOXES.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
export const islandName = (x: number, z: number) => { const id = islandOf(x, z); return id === "harbour" ? "Kibble Harbour" : ISLANDS.find((i) => i.id === id)!.name; };
export const WORLD_BOUNDS = { x0: -240, z0: -200, x1: 240, z1: 160 };
