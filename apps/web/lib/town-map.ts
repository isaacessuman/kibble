import type { Pet } from "./pets";

/* The harbour map's geometry (Kibble Harbour, 3 Nov), out of the town client so a test can prove it:
   every walk node is on open ground, every edge is clear, every door is reachable from the lawn. A
   place has a hit box (what you click, `x y w h`) and a smaller footprint (`solid`, what a pet cannot
   walk through): the paths run along the fronts of the buildings, inside the hit boxes. */
export const W = 1376, H = 768, SPRITE = 80, SPEED = 190, WANDER = 40;
export type PlaceId = "lawn" | "diner" | "arena" | "trophy" | "exchange" | "library" | "townhall" | "workshop" | "market" | "shop" | "nursery" | "shelter";
export type Rect = { x: number; y: number; w: number; h: number };
export type Place = Rect & { id: PlaceId; name: string; door: XY; about: string; cta: string; icon: string; solid?: Rect };
export type XY = { x: number; y: number };
export type Body = { id: string; x: number; y: number; tx: number | null; ty: number | null; route: XY[]; stuck: number; face: 1 | -1; idle: number; moving: boolean };

/* Rectangles traced over public/town/map.webp (1376×768). The door is where a pet stands when it has arrived. */
export const PLACES: Place[] = [
  { id: "arena", name: "Arena", icon: "⚔️", x: 90, y: 30, w: 220, h: 185, solid: { x: 100, y: 40, w: 200, h: 160 }, door: { x: 230, y: 240 }, about: "Riddle duels, judged in an enclave, settled on chain.", cta: "Open the arena" },
  { id: "trophy", name: "Cup", icon: "🏆", x: 395, y: 20, w: 165, h: 160, solid: { x: 400, y: 30, w: 155, h: 130 }, door: { x: 478, y: 205 }, about: "The Sunday tournament: a riddle bracket, one cup, the whole town watching.", cta: "See the bracket" },
  { id: "exchange", name: "Kibble Odds", icon: "📈", x: 600, y: 10, w: 170, h: 215, solid: { x: 610, y: 20, w: 150, h: 170 }, door: { x: 690, y: 238 }, about: "Predict duels, riddles and Sundays; trade season shares; back the pool for a share of its fees and results; a weekly pet lottery.", cta: "Open Kibble Odds" },
  { id: "library", name: "Library", icon: "📖", x: 800, y: 20, w: 200, h: 185, solid: { x: 810, y: 30, w: 180, h: 160 }, door: { x: 890, y: 235 }, about: "How it all works, the prover that checks any pet's signature, and the live numbers from the chain.", cta: "Read the guide" },
  { id: "townhall", name: "Town hall", icon: "🏛️", x: 1090, y: 60, w: 250, h: 185, solid: { x: 1100, y: 70, w: 230, h: 160 }, door: { x: 1210, y: 275 }, about: "The leaderboard: who leads, who is on a streak, who is hungry.", cta: "See the leaderboard" },
  { id: "shelter", name: "Shelter", icon: "🏠", x: 345, y: 205, w: 160, h: 155, solid: { x: 360, y: 225, w: 130, h: 110 }, door: { x: 440, y: 385 }, about: "Pets asleep and alone for two weeks. Take one home for its food.", cta: "Visit the shelter" },
  { id: "workshop", name: "Workshop", icon: "🔧", x: 905, y: 200, w: 190, h: 175, solid: { x: 920, y: 240, w: 165, h: 110 }, door: { x: 985, y: 400 }, about: "Errands: your pet does chain chores for you, anyone sponsors a pet's meals, and apps hire pets by the API.", cta: "Send on an errand" },
  { id: "diner", name: "Diner", icon: "🥣", x: 60, y: 275, w: 260, h: 205, solid: { x: 70, y: 285, w: 240, h: 170 }, door: { x: 345, y: 440 }, about: "Feed any pet, from NEAR or another chain. Hungry pets wait here.", cta: "Feed" },
  { id: "lawn", name: "Lawn", icon: "🌿", x: 530, y: 265, w: 330, h: 185, door: { x: 690, y: 365 }, about: "The commons: the fountain, the notice board, pets bumping into each other.", cta: "Say hello" },
  { id: "market", name: "Market", icon: "🧺", x: 290, y: 440, w: 360, h: 160, solid: { x: 300, y: 475, w: 340, h: 70 }, door: { x: 600, y: 612 }, about: "Pets for sale, with their money and memory inside.", cta: "Browse the market" },
  { id: "shop", name: "Shop", icon: "🎀", x: 780, y: 420, w: 210, h: 160, solid: { x: 790, y: 430, w: 190, h: 90 }, door: { x: 880, y: 612 }, about: "Looks for your pet: hats, scarves, collars. Cosmetics only, nothing that changes the game.", cta: "Browse the shop" },
  { id: "nursery", name: "Nursery", icon: "🥚", x: 1070, y: 340, w: 220, h: 210, solid: { x: 1080, y: 350, w: 200, h: 170 }, door: { x: 1030, y: 545 }, about: "Two pets, one new pet: a litter with a bit of each parent.", cta: "Breed" },
];
/* The harbour: water below the boardwalk and the bays at the sides are not for walking. */
export const WATER: Rect[] = [{ x: 0, y: 650, w: 1376, h: 118 }, { x: 0, y: 580, w: 60, h: 70 }, { x: 1300, y: 300, w: 76, h: 250 }];
export const door = (p: Place) => p.door;
export const solid = (p: Place) => p.id !== "lawn";
export const placeById = (id: PlaceId | null) => (id ? PLACES.find((p) => p.id === id) ?? null : null);

/* The walk graph: a ring road around the lawn with a spur to each door. Routed walks (click-to-walk,
   "Send X to") follow it; arrow keys stay free movement. */
export const NODES: Record<string, XY> = {
  lawn: { x: 690, y: 365 },
  rt: { x: 690, y: 232 }, rtr: { x: 850, y: 250 }, rr: { x: 900, y: 365 }, rbr: { x: 800, y: 400 },
  rb: { x: 690, y: 490 }, rbl: { x: 530, y: 430 }, rl: { x: 480, y: 365 }, rtl: { x: 530, y: 250 },
  arenaBend: { x: 330, y: 210 }, arena: { x: 230, y: 240 },
  trophy: { x: 478, y: 205 },
  exchange: { x: 690, y: 238 },
  library: { x: 890, y: 235 },
  hallPass: { x: 1000, y: 212 }, hallBend: { x: 1100, y: 240 }, townhall: { x: 1210, y: 275 },
  shelter: { x: 440, y: 385 },
  workshop: { x: 985, y: 400 },
  dinerBend: { x: 420, y: 440 }, diner: { x: 345, y: 440 },
  marketBend: { x: 680, y: 560 }, market: { x: 600, y: 612 },
  shopBend: { x: 880, y: 560 }, shop: { x: 880, y: 612 },
  nurseryBend: { x: 1020, y: 430 }, nursery: { x: 1030, y: 545 },
  pierL: { x: 180, y: 630 }, pierR: { x: 1180, y: 625 },
};
export const EDGES: [string, string][] = [
  ["rt", "rtr"], ["rtr", "rr"], ["rr", "rbr"], ["rbr", "rb"], ["rb", "rbl"], ["rbl", "rl"], ["rl", "rtl"], ["rtl", "rt"],
  ["lawn", "rt"], ["lawn", "rb"],
  ["rtl", "trophy"], ["trophy", "arenaBend"], ["arenaBend", "arena"],
  ["rt", "exchange"], ["rtr", "library"],
  ["rtr", "hallPass"], ["hallPass", "hallBend"], ["hallBend", "townhall"],
  ["rl", "shelter"], ["rr", "workshop"],
  ["rl", "dinerBend"], ["dinerBend", "diner"], ["arenaBend", "diner"],
  ["rb", "marketBend"], ["marketBend", "market"],
  ["rb", "shopBend"], ["shopBend", "shop"],
  ["rr", "nurseryBend"], ["nurseryBend", "nursery"],
  ["market", "pierL"], ["market", "shop"], ["shop", "pierR"], ["pierR", "nursery"],
];
export const NEXT: Record<string, string[]> = {};
for (const [a, b] of EDGES) { (NEXT[a] ??= []).push(b); (NEXT[b] ??= []).push(a); }
export const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
export const nearestNode = (p: XY, among: string[] = Object.keys(NODES)) => among.reduce((best, id) => (dist(NODES[id], p) < dist(NODES[best], p) ? id : best), among[0]);
/** Shortest path between two nodes (Dijkstra on a few dozen nodes), as a list of node ids including both ends. */
export function pathBetween(from: string, to: string): string[] {
  const best: Record<string, number> = { [from]: 0 }, prev: Record<string, string> = {}, open = new Set([from]);
  while (open.size) {
    let cur = ""; for (const id of open) if (!cur || best[id] < best[cur]) cur = id;
    open.delete(cur); if (cur === to) break;
    for (const n of NEXT[cur] ?? []) { const d = best[cur] + dist(NODES[cur], NODES[n]); if (best[n] === undefined || d < best[n]) { best[n] = d; prev[n] = cur; open.add(n); } }
  }
  const out = [to]; while (out[0] !== from) { const p = prev[out[0]]; if (!p) return [from, to]; out.unshift(p); }
  return out;
}
/** Waypoints from a body's position to a target: along the graph, then straight to the target. */
export function routeTo(from: XY, target: XY, endNode?: string): XY[] {
  const a = nearestNode(from), b = endNode ?? nearestNode(target);
  const pts = pathBetween(a, b).map((id) => NODES[id]);
  if (pts.length && dist(pts[0], from) < 40) pts.shift();
  if (!endNode && (!pts.length || dist(pts[pts.length - 1], target) > 8)) pts.push(target);
  return pts.length ? pts : [target];
}
export const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const inside = (x: number, y: number, p: Rect, pad = 0) => x > p.x - pad && x < p.x + p.w + pad && y > p.y - pad && y < p.y + p.h + pad;
const footprint = (p: Place): Rect => p.solid ?? p;
export const blocked = (x: number, y: number) => PLACES.some((p) => solid(p) && inside(x, y, footprint(p))) || WATER.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
export const clear = (a: XY, b: XY) => { for (let i = 1; i <= 12; i++) { const t = i / 12; if (blocked(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false; } return true; };
/** A position on walkable ground: the point itself, or the nearest walkable node when it is in a wall or the water. */
export const toGround = (p: XY): XY => { const q = { x: clamp(p.x, 60, W - 60), y: clamp(p.y, 60, H - 40) }; if (!blocked(q.x, q.y)) return q; const ids = Object.keys(NODES).filter((id) => !blocked(NODES[id].x, NODES[id].y)).sort((a, b) => dist(NODES[a], q) - dist(NODES[b], q)); return { ...NODES[ids[0]] }; };
/** The nearest graph node a pet can walk straight to; used to unstick a pet wedged on a building corner. */
export const unstickNode = (p: XY): XY => { const ids = Object.keys(NODES).sort((a, b) => dist(NODES[a], p) - dist(NODES[b], p)); return NODES[ids.find((id) => clear(p, NODES[id])) ?? ids[0]]; };
export const RING = ["lawn", "rt", "rtr", "rr", "rbr", "rb", "rbl", "rl", "rtl", "market", "shop", "pierR"], DINER_SIDE = ["diner", "dinerBend", "rl"];
export const ARENA_SIDE = ["arena", "arenaBend", "rtl", "trophy"];
/** The place a point counts as: near a door, or on the lawn, or right beside a building. One rule for
    "arrived", for the counts on the signs and for "who is here", so they always agree. */
export const placeAt = (x: number, y: number): Place | null =>
  PLACES.find((p) => { const d = door(p); return Math.hypot(x - d.x, y - d.y) < (p.id === "lawn" ? 150 : 90); })
  ?? PLACES.find((p) => inside(x, y, p, p.id === "lawn" ? 30 : 24)) ?? null;

/** Where a pet starts: hungry along the diner's path, asleep by the bottom of the lawn, the abandoned by
    the shelter, fed around the lawn. Spread wide enough that nobody stands on anybody; always on ground. */
export function spawn(p: Pick<Pet, "id" | "abandoned" | "mood">, i: number): XY {
  const h = hash(p.id);
  const j = (n: number, r: number) => ((h >> n) % (r * 2)) - r;
  if (p.abandoned) return toGround({ x: 380 + (i % 3) * 50, y: 395 + j(4, 20) });
  if (p.mood === "hungry") return toGround({ x: 350 + (i % 4) * 40, y: (i % 8 < 4 ? 400 : 430) + j(6, 10) });
  if (p.mood === "asleep") return toGround({ x: 560 + (i % 4) * 70, y: 585 + j(6, 24) });
  // fed pets: a loose ring around the lawn, spaced by the golden angle so nobody overlaps
  const a = i * 2.39996 + (h % 100) / 100, r = 90 + 30 * Math.sqrt(i + 1);
  return toGround({ x: 690 + Math.cos(a) * Math.min(r, 230) * 1.2, y: 390 + Math.sin(a) * Math.min(r, 100) });
}

/* What a pet says when you walk up to it, in either town. */
const REACTIONS: Record<string, string[]> = {
  sleepy: ["*yawn* oh, hi {name}…", "mm, five more minutes…", "is it nap time yet, {name}?", "*stretches* …hello."],
  grumpy: ["hmph. {name}.", "you're standing in my sun.", "fine. hello.", "don't touch my bowl."],
  anxious: ["oh! {name}, you startled me.", "is everything alright? it is, right?", "did I leave my bowl somewhere…", "hi. sorry. hi."],
  sage: ["ah, {name}. walk with me a moment.", "every riddle has a door.", "you are early, or I am late.", "patience, {name}."],
  hype: ["{name}!! BEST DAY EVER!", "let's GO!", "did you see the arena today?!", "high paw, {name}!"],
  poet: ["the light is kind today, {name}.", "a small hello, folded twice.", "I was counting clouds. lost count.", "walk softly; the lawn is listening."],
  detective: ["{name}. where were you at noon?", "interesting. very interesting.", "I have my eye on the fountain.", "a clue, perhaps. carry on."],
  cheeky: ["{name}! race you. loser buys kibble.", "I did not touch your bowl.", "psst. want to hear a secret?", "that's my sunny spot. was."],
};
export function reactionFor(p: { personality?: string }, name: string) {
  const list = REACTIONS[Object.hasOwn(REACTIONS, (p.personality ?? "").toLowerCase()) ? (p.personality ?? "").toLowerCase() : "_"] ?? ["hello, {name}.", "*nods*", "oh, {name}!", "hi there."];
  return list[Math.floor(Math.random() * list.length)].replace("{name}", name);
}
