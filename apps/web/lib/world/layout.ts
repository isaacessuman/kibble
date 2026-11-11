import { PLACES, NODES, EDGES, W, H, type Place, type PlaceId, type XY } from "../town-map";
import { APRON, CAY, PADDOCK, ROAD_HW, STAND, TRACK, VERGE, trackDist } from "./track";

/* The 3D world's geometry (Kibble Town), with no three.js in it so a test can prove it: every door and
   landmark stands on land and can be walked to from the lawn. The harbour keeps the painted town's layout
   (lib/town-map.ts), scaled up; the islands hang off it by bridges. */

export const WORLD_BOUNDS = { x0: -270, z0: -245, x1: 380, z1: 285 };
export const S = 0.14;
export const SEA = 0;
export const TOWN_Y = 1.5;
export const PLAYER_R = 0.6;
export const toWorld = (p: XY) => ({ x: (p.x - W / 2) * S, z: (p.y - H / 2) * S });

export type IslandId = "harbour" | "wood" | "lantern" | "cove" | "shell" | "quay" | "peak" | "fen" | "coral" | "orchard" | "cay";
export type Island = { id: IslandId; name: string; cx: number; cz: number; rx: number; rz: number; hills: number };
/** The harbour is a rounded box, the rest are ellipses. */
const MAIN = { cx: 0, cz: -9, hx: 103, hz: 51, r: 14 };
export const ISLANDS: Island[] = [
  { id: "wood", name: "Whisper Wood", cx: -10, cz: -125, rx: 62, rz: 48, hills: 8 },
  { id: "lantern", name: "Lantern Point", cx: 162, cz: -26, rx: 32, rz: 27, hills: 3 },
  { id: "cove", name: "Ember Cove", cx: -152, cz: 56, rx: 38, rz: 29, hills: 2 },
  { id: "shell", name: "Moonshell Isle", cx: 132, cz: 98, rx: 38, rz: 28, hills: 4 },
  { id: "quay", name: "Kibble Quay", cx: 0, cz: 102, rx: 82, rz: 46, hills: 0 },
  { id: "peak", name: "Sunpeak Highlands", cx: 150, cz: -165, rx: 78, rz: 58, hills: 13 },
  { id: "fen", name: "Mistfen Marsh", cx: -185, cz: -85, rx: 62, rz: 58, hills: 1 },
  { id: "coral", name: "Coral Reach", cx: -90, cz: 215, rx: 80, rz: 48, hills: 2 },
  { id: "orchard", name: "Orchard Downs", cx: 290, cz: 40, rx: 70, rz: 60, hills: 6 },
  // the go-kart track's island (lib/world/track.ts), flat. No bridge: one from Orchard Downs would close the channel
  // the ferries use and send them the long way round. The ferry, the seaplane and the map all go there.
  { id: "cay", name: "Kartwheel Cay", cx: CAY.cx, cz: CAY.cz, rx: CAY.rx, rz: CAY.rz, hills: 0 },
];

export type Landmark = { id: "lighthouse" | "stones" | "beacon" | "shrine" | "summit" | "willow" | "wreck" | "mill"; name: string; island: IslandId; x: number; z: number; r: number };
export const LANDMARKS: Landmark[] = [
  { id: "stones", name: "The Riddle Stones", island: "wood", x: -8, z: -130, r: 1.6 },
  { id: "lighthouse", name: "The Old Lighthouse", island: "lantern", x: 168, z: -28, r: 5 },
  { id: "beacon", name: "The Ember Beacon", island: "cove", x: -156, z: 58, r: 2.6 },
  { id: "shrine", name: "The Moonshell Shrine", island: "shell", x: 136, z: 102, r: 3.4 },
  { id: "summit", name: "The Sunpeak Lookout", island: "peak", x: 150, z: -175, r: 4.6 },
  { id: "willow", name: "The Lantern Willow", island: "fen", x: -190, z: -85, r: 3.2 },
  { id: "wreck", name: "The Old Galleon", island: "coral", x: -100, z: 228, r: 7 },
  { id: "mill", name: "The Great Windmill", island: "orchard", x: 300, z: 42, r: 4.6 },
];

export type Span = { a: { x: number; z: number }; b: { x: number; z: number }; hw: number };
/** Bridges: a deck over the water, written into the height so walking on one needs no special case. */
export const BRIDGES: Span[] = [
  { a: { x: -14.8, z: -56 }, b: { x: -12, z: -86 }, hw: 2.6 },
  { a: { x: 92, z: -14 }, b: { x: 138, z: -24 }, hw: 2.6 },
  { a: { x: -78, z: 35 }, b: { x: -122, z: 52 }, hw: 2.6 },
  { a: { x: 72, z: 36 }, b: { x: 112, z: 76 }, hw: 2.6 },
  { a: { x: 6, z: 36 }, b: { x: 6, z: 64 }, hw: 2.6 },
  { a: { x: 160, z: -46 }, b: { x: 160, z: -114 }, hw: 2.6 },
  { a: { x: 44, z: -140 }, b: { x: 88, z: -155 }, hw: 2.6 },
  { a: { x: -96, z: -30 }, b: { x: -140, z: -58 }, hw: 2.6 },
  { a: { x: -64, z: 124 }, b: { x: -76, z: 176 }, hw: 2.6 },
  { a: { x: 186, z: -16 }, b: { x: 232, z: 22 }, hw: 2.6 },
  // piers: a deck that stops over the water, with boats tied up alongside
  { a: { x: 60, z: -52 }, b: { x: 60, z: -84 }, hw: 2 },
  { a: { x: 68, z: 120 }, b: { x: 68, z: 152 }, hw: 2 },
  { a: { x: -180, z: 66 }, b: { x: -214, z: 74 }, hw: 2 },
];
export const PIERS = BRIDGES.slice(10);
const DECK = 1.5;

// ------------------------------------------------------------------ noise
function mulberry(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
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
/* The length of (x, z), and of (x, y, z). Not Math.hypot: in Chrome and Safari that builds a small array on every call
   to hold its arguments, and the ground's height alone asks for about fifty lengths. Called for every pet, every
   frame, it came to 6 MB of rubbish a second, and the browser stopping to clear it out every few seconds was a
   dip in the pace that came round like clockwork. Nothing here is big or small enough to need hypot's care. */
export const hyp = (x: number, z: number) => Math.sqrt(x * x + z * z);
export const hyp3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (t: number) => t * t * (3 - 2 * t);

// ------------------------------------------------------------------ land
const mainSd = (x: number, z: number) => {
  const qx = Math.abs(x - MAIN.cx) - (MAIN.hx - MAIN.r), qz = Math.abs(z - MAIN.cz) - (MAIN.hz - MAIN.r);
  return hyp(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - MAIN.r;
};
const islandSd = (i: Island, x: number, z: number) => (hyp((x - i.cx) / i.rx, (z - i.cz) / i.rz) - 1) * Math.min(i.rx, i.rz);
/** Signed distance to the coast: negative on land. */
export function landSd(x: number, z: number) {
  let sd = mainSd(x, z);
  for (const i of ISLANDS) sd = Math.min(sd, islandSd(i, x, z));
  // the track has firm ground under it and a wide apron round it wherever the coast's wobble would have nibbled it
  return Math.min(sd + (fbm(x * 0.05, z * 0.05) - 0.5) * 7, trackDist(x, z) - APRON);
}
const spanDist = (s: Span, x: number, z: number) => {
  const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, t = clamp01(((x - s.a.x) * dx + (z - s.a.z) * dz) / (dx * dx + dz * dz));
  return hyp(x - (s.a.x + dx * t), z - (s.a.z + dz * t));
};
// ------------------------------------------------------------------ ferry piers
/* One pier for each island that has none, reaching out to open water, so the ferry can call there (lib/world/ferry.ts).
   Each is found the same way on every load: the coast in the direction away from the middle of the map, or the
   nearest direction to it where the pier is clear of the bridges and ends in deep water. */
// the harbour's own pier faces north into a bay the bridges close off, so the ferry calls at its west shore
const PIER_FOR: IslandId[] = ["harbour", "wood", "lantern", "shell", "peak", "fen", "coral", "orchard", "cay"];
// (the cay's pier is on its north-west shore, the paddock's side: from the far side the walk in would cross the track)
const dirAway = (i: { cx: number; cz: number; id?: IslandId }) => (i.id === "cay" ? Math.atan2(-0.86, -0.5) : Math.atan2(i.cz - 0, i.cx - 40));
export const FERRY_PIERS: Array<Span & { island: IslandId }> = PIER_FOR.flatMap((id) => {
  const i = id === "harbour" ? { cx: MAIN.cx, cz: MAIN.cz } : ISLANDS.find((x) => x.id === id)!, base = dirAway(i);
  for (let k = 0; k < 48; k++) {
    const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 24), ux = Math.cos(a), uz = Math.sin(a);
    let t = 0; while (t < 200 && landSd(i.cx + ux * t, i.cz + uz * t) < 0) t += 0.5;
    if (t >= 200) continue;
    const at = (d: number) => ({ x: i.cx + ux * (t + d), z: i.cz + uz * (t + d) }), a0 = at(-5), b0 = at(17);
    const clear = (p: { x: number; z: number }, m: number) => BRIDGES.every((s) => spanDist(s, p.x, p.z) > s.hw + m);
    let ok = landSd(a0.x, a0.z) < -2 && landSd(b0.x, b0.z) > 9 && clear(a0, 10);
    for (let d = 2; ok && d <= 34; d += 2) { const p = at(d); ok = landSd(p.x, p.z) > (d < 6 ? 0 : 3.5) && clear(p, 9) && p.x > WORLD_BOUNDS.x0 + 14 && p.x < WORLD_BOUNDS.x1 - 14 && p.z > WORLD_BOUNDS.z0 + 14 && p.z < WORLD_BOUNDS.z1 - 14; }
    if (ok) return [{ a: a0, b: b0, hw: 2, island: id }];
  }
  return [];
});
BRIDGES.push(...FERRY_PIERS.map(({ a, b, hw }) => ({ a, b, hw })));

/** The one real mountain: the lookout stands on top of it. */
const mountain = (x: number, z: number) => 21 * Math.exp(-((x - 150) ** 2 + (z + 175) ** 2) / 1800);
const hillsAt = (x: number, z: number) => {
  let best = 0;
  for (const i of ISLANDS) {
    const k = clamp01((1 - hyp((x - i.cx) / i.rx, (z - i.cz) / i.rz)) * 2.4);
    if (k > 0) best = Math.max(best, k * (i.hills * fbm(x * 0.045 + 31, z * 0.045 + 17) + (i.id === "peak" ? mountain(x, z) : 0)));
  }
  return best;
};
const flatAt = (x: number, z: number) => {
  // landmarks and the bridgeheads stand on flat ground
  let k = 1;
  for (const l of LANDMARKS) if (l.id !== "summit") k = Math.min(k, clamp01((hyp(x - l.x, z - l.z) - l.r - 5) / 10));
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
const nearestTown = (p: { x: number; z: number }) => Object.values(NODES).map(toWorld).reduce((best, n) => (hyp(n.x - p.x, n.z - p.z) < hyp(best.x - p.x, best.z - p.z) ? n : best));
/** How the far islands join up: on from the nearer islands, or along from the town's roads, with a pier at the end of a few. */
const outerLinks: Path[] = [
  { a: { x: 152, z: -26 }, b: BRIDGES[5].a, hw: 1.8 }, { a: { x: 152, z: -26 }, b: BRIDGES[9].a, hw: 1.8 },
  { a: { x: lm("stones").x, z: lm("stones").z }, b: BRIDGES[6].a, hw: 1.7 },
  { a: nearestTown(BRIDGES[7].a), b: BRIDGES[7].a, hw: 2 },
  { a: { x: -64, z: QUAY_Z }, b: BRIDGES[8].a, hw: 2 },
  { a: nearestTown(BRIDGES[10].a), b: BRIDGES[10].a, hw: 1.8 },
  { a: { x: 68, z: QUAY_Z }, b: BRIDGES[11].a, hw: 1.8 },
  { a: { x: lm("beacon").x, z: lm("beacon").z }, b: BRIDGES[12].a, hw: 1.7 },
];
/** The trail to each far landmark and a cross street through its village: the houses stand along these. */
const villagePaths: Array<Path & { style: IslandId }> = [
  { a: BRIDGES[5].b, b: { x: lm("summit").x, z: lm("summit").z }, hw: 1.8, style: "peak" }, { a: BRIDGES[6].b, b: { x: lm("summit").x, z: lm("summit").z }, hw: 1.8, style: "peak" }, { a: { x: 110, z: -140 }, b: { x: 195, z: -130 }, hw: 2, style: "peak" },
  { a: BRIDGES[7].b, b: { x: lm("willow").x, z: lm("willow").z }, hw: 1.8, style: "fen" }, { a: { x: -205, z: -50 }, b: { x: -160, z: -115 }, hw: 1.8, style: "fen" },
  { a: BRIDGES[8].b, b: { x: lm("wreck").x, z: lm("wreck").z }, hw: 1.8, style: "coral" }, { a: { x: -150, z: 205 }, b: { x: -30, z: 205 }, hw: 2.2, style: "coral" },
  { a: BRIDGES[9].b, b: { x: lm("mill").x, z: lm("mill").z }, hw: 1.8, style: "orchard" }, { a: { x: 262, z: 0 }, b: { x: 318, z: 80 }, hw: 2, style: "orchard" },
];
/** On Kartwheel Cay: from the ferry pier along the shore, over the road just past the start line, down the side of
    the grandstand and round to the paddock behind it. Last in the list, so nothing that was already placed along the
    older paths (houses, lamps, benches) moves. */
const cayPier = FERRY_PIERS.find((p) => p.island === "cay");
const cayWay = [{ x: CAY.cx + 13, z: CAY.cz - 55 }, { x: CAY.cx + 14.5, z: CAY.cz - 27 }, { x: CAY.cx + 15, z: CAY.cz - 11 }, PADDOCK];
const cayPaths: Path[] = cayPier ? cayWay.map((b, i) => ({ a: i ? cayWay[i - 1] : cayPier.a, b, hw: 1.8 })) : [];
export const PATHS: Path[] = [...townPaths, ...toBridges, ...BRIDGES.map((b) => ({ a: b.a, b: b.b, hw: 2.4 })), ...trailEnds.map(([a, l]) => ({ a, b: { x: l.x, z: l.z }, hw: 1.7 })), ...quayPaths, ...outerLinks, ...villagePaths, ...cayPaths];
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
  { id: "adopt", name: "Adopt", icon: "🐣", x: 50, hw: 8, row: "s", about: "Hatch a new pet of your own.", cta: "Adopt a pet" },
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

/** Homes with nobody to visit: they make the town a town. Square to the map, so walking into one is as simple as a building. */
export type House = { x: number; z: number; w: number; d: number; turn: 0 | 1 | 2 | 3; style: IslandId; seed: number; x0: number; z0: number; x1: number; z1: number };
export const HOUSES: House[] = (() => {
  const r = mulberry(1110), out: House[] = [];
  const clear = (x0: number, z0: number, x1: number, z1: number) => {
    const xs = [x0, (x0 + x1) / 2, x1], zs = [z0, (z0 + z1) / 2, z1]; let lo = Infinity, hi = -Infinity;
    for (const x of xs) for (const z of zs) { const h = heightAt(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); if (pathMask(x, z) > 0) return false; }
    if (lo < 1.05 || hi - lo > 2.4) return false;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, near = (o: { x0: number; z0: number; x1: number; z1: number }, m: number) => x1 > o.x0 - m && x0 < o.x1 + m && z1 > o.z0 - m && z0 < o.z1 + m;
    if (BOXES.some((b) => near(b, 3)) || out.some((b) => near(b, 2.2))) return false;
    if (hyp(cx - FOUNTAIN.x, cz - FOUNTAIN.z) < 26 || hyp(cx - NOTICE.x, cz - NOTICE.z) < 12) return false;
    return !DOORS.some((d) => hyp(cx - d.x, cz - d.z) < 11) && !LANDMARKS.some((l) => hyp(cx - l.x, cz - l.z) < l.r + 12) && !VISITOR_SPOTS.some((v) => hyp(cx - v.x, cz - v.z) < 9);
  };
  const add = (x: number, z: number, fx: number, fz: number, style: IslandId, w: number, d: number) => {
    const turn = (Math.abs(fz) >= Math.abs(fx) ? (fz >= 0 ? 0 : 2) : fx >= 0 ? 1 : 3) as House["turn"], hx = (turn % 2 ? d : w) / 2, hz = (turn % 2 ? w : d) / 2;
    if (clear(x - hx, z - hz, x + hx, z + hz)) out.push({ x, z, w, d, turn, style, seed: r(), x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz });
  };
  for (const p of villagePaths) {
    const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = hyp(dx, dz), ux = dx / len, uz = dz / len;
    for (let t = 11; t < len - 5; t += 12.5) for (const side of [-1, 1]) for (const row of [0, 1]) {
      const w = 8 + r() * 3.5, d = 7 + r() * 2.5, off = p.hw * 2 + 7.2 + row * 13.5;
      add(p.a.x + ux * t - uz * off * side, p.a.z + uz * t + ux * off * side, uz * side, -ux * side, p.style, w, d);
    }
  }
  // the harbour's side streets: every gap the town's map leaves, facing the nearest road
  for (let x = -96; x <= 96; x += 14.5) for (let z = -50; z <= 34; z += 12.5) {
    const px = x + (r() - 0.5) * 3, pz = z + (r() - 0.5) * 3; let bx = 0, bz = 0, bd = Infinity;
    for (const q of townPaths) { const ex = q.b.x - q.a.x, ez = q.b.z - q.a.z, t = clamp01(((px - q.a.x) * ex + (pz - q.a.z) * ez) / (ex * ex + ez * ez)), cx = q.a.x + ex * t, cz = q.a.z + ez * t, dd = hyp(px - cx, pz - cz); if (dd < bd) { bd = dd; bx = cx; bz = cz; } }
    add(px, pz, bx - px, bz - pz, "harbour", 8 + r() * 3, 7 + r() * 2);
  }
  return out;
})();
export type Solid = { x0: number; z0: number; x1: number; z1: number };
/** Everything a body or the camera can't pass through that isn't round. */
export const SOLIDS: Solid[] = [...BOXES, ...HOUSES];
// on Kartwheel Cay: the grandstand and the podium (lib/world/circuit.ts draws them where these say)
SOLIDS.push({ x0: STAND.x - STAND.len / 2 - 0.3, z0: STAND.z - 0.9, x1: STAND.x + STAND.len / 2 + 0.3, z1: STAND.z + 8.6 }, { x0: PADDOCK.x + 3.5, z0: PADDOCK.z + 4.8, x1: PADDOCK.x + 10.5, z1: PADDOCK.z + 7.2 });
const inBox = (x: number, z: number, m: number) => SOLIDS.some((b) => x > b.x0 - m && x < b.x1 + m && z > b.z0 - m && z < b.z1 + m);

export type TreeKind = "round" | "pine" | "palm" | "mushroom" | "willow" | "apple";
export type Tree = { x: number; z: number; s: number; kind: TreeKind; hue: number };
const islandOf = (x: number, z: number): IslandId => { for (const i of ISLANDS) if (hyp((x - i.cx) / i.rx, (z - i.cz) / i.rz) < 1.15) return i.id; return "harbour"; };
const DENSITY: Record<IslandId, number> = { harbour: 0.16, wood: 0.62, lantern: 0.22, cove: 0.3, shell: 0.3, quay: 0.09, peak: 0.34, fen: 0.42, coral: 0.17, orchard: 0.3, cay: 0.2 };
const KIND: Record<IslandId, (r: number) => TreeKind> = {
  harbour: (r) => (r < 0.75 ? "round" : "pine"), wood: (r) => (r < 0.5 ? "pine" : r < 0.88 ? "round" : "mushroom"),
  lantern: (r) => (r < 0.7 ? "pine" : "round"), cove: () => "palm", shell: (r) => (r < 0.6 ? "palm" : "mushroom"), quay: () => "palm",
  peak: (r) => (r < 0.85 ? "pine" : "round"), fen: (r) => (r < 0.62 ? "willow" : r < 0.85 ? "mushroom" : "round"), coral: (r) => (r < 0.9 ? "palm" : "round"), orchard: (r) => (r < 0.7 ? "apple" : "round"), cay: (r) => (r < 0.8 ? "palm" : "round"),
};
/** Trees, planted the same way on every load, kept off the paths, the buildings and the doors. */
export const TREES: Tree[] = (() => {
  const rnd = mulberry(20261110), out: Tree[] = [], step = 5.5;
  for (let x = WORLD_BOUNDS.x0 + 20; x < WORLD_BOUNDS.x1 - 20; x += step) for (let z = WORLD_BOUNDS.z0 + 10; z < WORLD_BOUNDS.z1 - 20; z += step) {
    const px = x + rnd() * step, pz = z + rnd() * step, roll = rnd(), kindRoll = rnd(), s = 0.8 + rnd() * 0.75, hue = rnd();
    const island = islandOf(px, pz);
    if (roll > DENSITY[island] || heightAt(px, pz) < 0.9 || pathMask(px, pz) > 0.02 || inBox(px, pz, 2.5)) continue;
    if (island === "cay" && (trackDist(px, pz) < ROAD_HW + VERGE + 12 || hyp(px - PADDOCK.x, pz - PADDOCK.z) < 16)) continue; // none on the track, its run-off or the paddock
    if (DOORS.some((d) => hyp(px - d.x, pz - d.z) < 6) || hyp(px - FOUNTAIN.x, pz - FOUNTAIN.z) < 9) continue;
    if (LANDMARKS.some((l) => hyp(px - l.x, pz - l.z) < l.r + 6) || hyp(px - NOTICE.x, pz - NOTICE.z) < 4 || VISITOR_SPOTS.some((v) => hyp(px - v.x, pz - v.z) < 3)) continue;
    out.push({ x: px, z: pz, s, kind: KIND[island](kindRoll), hue });
  }
  return out;
})();

/** Street lamps along the town's paths, on alternating sides, and one at each bridgehead. */
export const LAMPS: Array<{ x: number; z: number }> = (() => {
  const out: Array<{ x: number; z: number }> = [];
  let side = 1;
  for (const p of [...townPaths, ...toBridges, ...outerLinks, ...villagePaths]) {
    const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = hyp(dx, dz), nx = -dz / len, nz = dx / len;
    for (let d = 7; d < len - 3; d += 17) {
      const x = p.a.x + (dx / len) * d + nx * (p.hw + 0.9) * side, z = p.a.z + (dz / len) * d + nz * (p.hw + 0.9) * side;
      side = -side;
      if (heightAt(x, z) < 1.1 || pathMask(x, z) > 0.32 || inBox(x, z, 1.2) || DOORS.some((q) => hyp(x - q.x, z - q.z) < 3.5) || out.some((l) => hyp(x - l.x, z - l.z) < 8)) continue;
      out.push({ x, z });
    }
  }
  // on the quay they stand between the shop fronts, clear of every door
  for (const z of [97.8, 106.2]) for (let x = -60; x <= 60; x += 20) if (!DOORS.some((q) => hyp(x - q.x, z - q.z) < 5) && !(z < 100 && Math.abs(x - 6) < 8)) out.push({ x, z });
  return out;
})();

/** Benches, barrels, crates, planters and carts along the streets. */
export type PropKind = "bench" | "barrel" | "crate" | "planter" | "cart";
export const PROPS: Array<{ x: number; z: number; ry: number; kind: PropKind }> = (() => {
  const r = mulberry(4040), out: Array<{ x: number; z: number; ry: number; kind: PropKind }> = [], kinds: PropKind[] = ["bench", "planter", "barrel", "crate", "planter", "bench", "cart"];
  for (const p of [...townPaths, ...quayPaths, ...villagePaths]) {
    const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = hyp(dx, dz), ux = dx / len, uz = dz / len;
    for (let t = 5; t < len - 3; t += 6 + r() * 7) {
      const side = r() < 0.5 ? -1 : 1, off = p.hw + 1.3, x = p.a.x + ux * t - uz * off * side, z = p.a.z + uz * t + ux * off * side, kind = kinds[Math.floor(r() * kinds.length)];
      if (heightAt(x, z) < 1.1 || inBox(x, z, 1) || hyp(x - FOUNTAIN.x, z - FOUNTAIN.z) < 8 || hyp(x - NOTICE.x, z - NOTICE.z) < 4) continue;
      if (DOORS.some((d) => hyp(x - d.x, z - d.z) < 5) || LAMPS.some((l) => hyp(x - l.x, z - l.z) < 2) || out.some((o) => hyp(x - o.x, z - o.z) < 4) || VISITOR_SPOTS.some((v) => hyp(x - v.x, z - v.z) < 3) || LANDMARKS.some((l) => hyp(x - l.x, z - l.z) < l.r + 2)) continue;
      out.push({ x, z, kind, ry: Math.atan2(ux, uz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
    }
  }
  return out;
})();

// ------------------------------------------------------------------ collision
export type Circle = { x: number; z: number; r: number };
const CELL = 10;
const circles = new Map<string, Circle[]>();
const addCircle = (c: Circle) => {
  const R = c.r + 1.2, k0 = Math.floor((c.x - R) / CELL), k1 = Math.floor((c.x + R) / CELL), m0 = Math.floor((c.z - R) / CELL), m1 = Math.floor((c.z + R) / CELL); // a margin: a body near a cell's edge still finds what it's touching
  for (let k = k0; k <= k1; k++) for (let m = m0; m <= m1; m++) { const key = `${k},${m}`; const list = circles.get(key); if (list) list.push(c); else circles.set(key, [c]); }
};
// a tree's trunk, or as far out as its lowest branches come down to a pet's height
const TREE_R: Record<TreeKind, number> = { round: 0.6, pine: 0.95, palm: 0.5, mushroom: 0.62, willow: 1.7, apple: 0.5 };
for (const t of TREES) addCircle({ x: t.x, z: t.z, r: TREE_R[t.kind] * t.s });
/** What each landmark is made of where a pet would bump into it (lib/world/buildings.ts draws them), in its own frame. */
const LANDMARK_PARTS: Record<Landmark["id"], Array<[number, number, number]>> = {
  lighthouse: [[0, 0, 5.6]],
  stones: [[0, 0, 1.9], ...Array.from({ length: 7 }, (_, i) => [Math.sin((i / 7) * 6.28) * 8, Math.cos((i / 7) * 6.28) * 8, 1.25] as [number, number, number])],
  beacon: [[0, 0, 3.4]],
  // the shell's arches: their feet, and the stone in the middle; a pet can walk in under them
  shrine: [[0, 0, 1.4], ...Array.from({ length: 9 }, (_, i) => -1.2 + (i / 8) * 2.4).flatMap((a) => [[Math.cos(a) * 5.4, -Math.sin(a) * 5.4, 0.75], [-Math.cos(a) * 5.4, Math.sin(a) * 5.4, 0.75]] as Array<[number, number, number]>)],
  summit: [[0, 0, 5.3]],
  willow: [[0, 0, 3.2]],
  // the galleon's hull lies turned half a radian, with rocks, a crate and a barrel beside it
  wreck: [...[-5, -3, -1, 1, 3, 5].map((t) => [Math.sin(0.5) * t, Math.cos(0.5) * t, 3.3 - Math.abs(t) * 0.16] as [number, number, number]), [5.6, 3.2, 1.5], [-5.8, -2.4, 1.1], [3.4, -6.6, 1.25], [-4.6, 4, 1], [6.1, -1, 0.7]],
  mill: [[0, 0, 5.1], [-7, 2, 1.1], [7, 3, 1.1], [-6.4, -5, 1.1]],
};
for (const l of LANDMARKS) for (const [x, z, r] of LANDMARK_PARTS[l.id]) addCircle({ x: l.x + x, z: l.z + z, r });
// the fountain's basin, not just its column
addCircle({ x: FOUNTAIN.x, z: FOUNTAIN.z, r: 5.4 });
// the notice board is wide: a circle at each post and one in the middle, along the way it faces
{ const ry = Math.atan2(FOUNTAIN.x - NOTICE.x, FOUNTAIN.z - NOTICE.z), ax = Math.cos(ry), az = -Math.sin(ry); for (const t of [-1.7, 0, 1.7]) addCircle({ x: NOTICE.x + ax * t, z: NOTICE.z + az * t, r: 0.6 }); }
for (const l of LAMPS) addCircle({ x: l.x, z: l.z, r: 0.25 });
// the start gantry's two posts and the paddock's flag pole
{ const s = TRACK[0], w = ROAD_HW + VERGE + 1.2; for (const side of [-1, 1]) addCircle({ x: s.x - s.tz * w * side, z: s.z + s.tx * w * side, r: 0.6 }); addCircle({ x: PADDOCK.x, z: PADDOCK.z - 1.2, r: 0.3 }); }
for (const p of PROPS) addCircle({ x: p.x, z: p.z, r: p.kind === "cart" ? 1 : p.kind === "bench" ? 0.8 : 0.5 });

/** Pushes a body out of whatever it walked into. */
export function pushOut(x: number, z: number, r = PLAYER_R) {
  for (const b of SOLIDS) {
    if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) {
      const l = x - (b.x0 - r), R = b.x1 + r - x, t = z - (b.z0 - r), B = b.z1 + r - z, m = Math.min(l, R, t, B);
      if (m === l) x = b.x0 - r; else if (m === R) x = b.x1 + r; else if (m === t) z = b.z0 - r; else z = b.z1 + r;
    }
  }
  for (const c of circles.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
    const dx = x - c.x, dz = z - c.z, d = hyp(dx, dz), min = c.r + r;
    if (d < min && d > 1e-6) { x = c.x + (dx / d) * min; z = c.z + (dz / d) * min; }
  }
  return { x, z };
}
/** The name a chat at this spot goes by in a pet's memory: only the town's own places, as lib/meet.ts allows. */
export function placeNear(x: number, z: number) {
  if (hyp(x - FOUNTAIN.x, z - FOUNTAIN.z) < 20) return "the lawn";
  const known: Record<string, string> = { diner: "the diner", arena: "the arena", workshop: "the workshop", market: "the market", shelter: "the shelter" };
  for (const d of DOORS) if (known[d.place.id] && hyp(x - d.x, z - d.z) < 14) return known[d.place.id];
  return "the path";
}
export const walkable = (x: number, z: number) => heightAt(x, z) > 0.12;
export const insideBox = (x: number, z: number) => SOLIDS.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
/** On a pier you're still on the island it leaves from. */
const pierRoot = (x: number, z: number) => { for (const p of [...PIERS, ...FERRY_PIERS]) if (spanDist(p, x, z) < p.hw + 1.5) return p.a; return null; };
export const islandName = (x: number, z: number) => { const root = pierRoot(x, z); const id = root ? islandOf(root.x, root.z) : islandOf(x, z); return id === "harbour" ? "Kibble Harbour" : ISLANDS.find((i) => i.id === id)!.name; };

// ------------------------------------------------------------------ boats
const clearOfBridges = (x: number, z: number, m: number) => BRIDGES.every((s) => { const ex = s.b.x - s.a.x, ez = s.b.z - s.a.z, t = clamp01(((x - s.a.x) * ex + (z - s.a.z) * ez) / (ex * ex + ez * ez)); return hyp(x - s.a.x - ex * t, z - s.a.z - ez * t) > s.hw + m; });
const openWater = (x: number, z: number) => landSd(x, z) > 7 && clearOfBridges(x, z, 5);
/** The loops boats sail, each one checked to stay in open water and away from every bridge. */
export const BOAT_LOOPS = [{ x: 150, z: 165, r: 24 }, { x: 225, z: 125, r: 16 }, { x: -225, z: 5, r: 16 }, { x: 300, z: -110, r: 22 }, { x: 30, z: 215, r: 18 }, { x: -60, z: -150, r: 18 }, { x: 260, z: 200, r: 26 }, { x: -240, z: 160, r: 20 }].filter((l) => { for (let a = 0; a < 6.28; a += 0.2) if (!openWater(l.x + Math.cos(a) * l.r, l.z + Math.sin(a) * l.r)) return false; return true; });
/** Boats tied up alongside the piers. */
export const MOORINGS = PIERS.flatMap((s) => {
  const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, len = hyp(dx, dz), ux = dx / len, uz = dz / len;
  return [[0.55, 1], [0.86, -1], [0.82, 1]].map(([t, side]) => ({ x: s.a.x + dx * t - uz * side * (s.hw + 2.1), z: s.a.z + dz * t + ux * side * (s.hw + 2.1), ry: Math.atan2(ux, uz) }));
}).filter((m) => heightAt(m.x, m.z) <= 0.05 && landSd(m.x, m.z) > 1.5);

// ------------------------------------------------------------------ go-karts
/* Where the go-karts wait: two by the lawn where everyone starts, one past the far end of each bridge and one by each
   landmark, so wherever the story sends a pet there is a kart to drive back in. Each stands beside a path, never on
   it, on firm level ground clear of every wall, door and tree. */
export const KART_SPOTS: Array<{ x: number; z: number; h: number }> = (() => {
  const out: Array<{ x: number; z: number; h: number }> = [];
  const ok = (x: number, z: number) => {
    const q = pushOut(x, z, 1.9), m = pathMask(x, z), y = heightAt(x, z);
    return hyp(q.x - x, q.z - z) < 0.01 && y > 1 && m > 0.02 && m < 0.3 && Math.abs(heightAt(x + 1.2, z) - heightAt(x - 1.2, z)) < 0.2 && Math.abs(heightAt(x, z + 1.2) - heightAt(x, z - 1.2)) < 0.2
      && DOORS.every((d) => hyp(d.x - x, d.z - z) > 7) && hyp(FOUNTAIN.x - x, FOUNTAIN.z - z) > 9 && hyp(NOTICE.x - x, NOTICE.z - z) > 6 && out.every((k) => hyp(k.x - x, k.z - z) > 12);
  };
  const park = (x: number, z: number) => {
    for (let r = 0; r <= 16; r += 1.5) for (let a = 0; a < 6.28; a += 0.45) {
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (ok(px, pz)) { out.push({ x: px, z: pz, h: Math.atan2(x - px, z - pz) }); return; }
    }
  };
  park(SPAWN.x + 8, SPAWN.z + 4); park(SPAWN.x - 8, SPAWN.z + 4);
  for (const b of BRIDGES.slice(0, 10)) { const dx = b.b.x - b.a.x, dz = b.b.z - b.a.z, l = hyp(dx, dz); park(b.b.x + (dx / l) * 8 - (dz / l) * (b.hw + 3), b.b.z + (dz / l) * 8 + (dx / l) * (b.hw + 3)); }
  for (const l of LANDMARKS) park(l.x + l.r + 5, l.z + l.r + 4);
  return out;
})();
