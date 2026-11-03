"use client";

import { newClaim } from "@/lib/claim-code";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Strip, chirp } from "@/components/kibble";
import { money, roomArt, type Pet, isGhost } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { PETS } from "@/lib/guest-sign";
import { nearToYocto } from "@/lib/wallet";
import type { Board } from "../api/town/board/route";
import { useWallet } from "@/lib/wallet";
import { FeedSheet } from "../pet/[id]/feed-sheet";
import { markSeen } from "../pet/[id]/first-day";
import type { Nft, Visitor } from "@/lib/visitors";

/* Kibble Town, "Kibble Harbour" (Isaac, 3 Nov; the Clay Village grew into a harbour town with every place
   on the site): the painted village is the page. Every pet in the cast is a
   cut-out standing on the paths; the ones you own walk where you send them (arrow keys, a click on the
   ground, or a place). One floating panel shows the place you picked as a little room and the pet you
   picked under it, with one action. Evenings hang lanterns (public/town/map-evening.webp) and nights
   tint the painting blue. On a phone the whole village fits the screen, the places are cards to swipe
   under it, and the panel is a sheet.

   Walking and the free nods are free. Saying hi (two enclave thoughts), feeding, a coin in the fountain
   and everything behind a door is a transaction, and the panel says so before you press anything. */

/* The living layer, drawn over the painting in its own coordinates. Nothing here is a transaction or a
   thought: ripples on the bay, the boat riding them, the lighthouse turning after dark, steam off the
   diner's bowl, smoke from the shelter's chimney, gulls by day, fireflies on the lawn at night, spray
   from the fountain. All CSS; it stops under prefers-reduced-motion. */
function Alive({ night }: { night: boolean }) {
  return (
    <div className="tw-alive" aria-hidden="true">
      <div className="tw-water" />
      {[[640, 712], [300, 690], [1010, 700], [1215, 660], [120, 720], [860, 740]].map(([x, y], i) => <span key={i} className="tw-ring" style={{ left: x, top: y, animationDelay: `${i * 0.9}s` }} />)}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <span className="tw-boat" style={{ left: 575, top: 600 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/town/live/boat.webp" alt="" width={170} height={168} draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="tw-boat--evening" src="/town/live/boat-evening.webp" alt="" width={170} height={168} draggable={false} />
      </span>
      <span className="tw-beam" style={{ left: 690, top: 62 }} />
      {[0, 1, 2].map((i) => <span key={`st${i}`} className="tw-steam" style={{ left: 150 + i * 22, top: 292, animationDelay: `${i * 1.1}s` }} />)}
      {[0, 1, 2].map((i) => <span key={`sm${i}`} className="tw-smoke" style={{ left: 436, top: 212, animationDelay: `${i * 1.6}s` }} />)}
      {[0, 1, 2, 3].map((i) => <span key={`sp${i}`} className="tw-spray" style={{ left: 684 + i * 4, top: 300, animationDelay: `${i * 0.35}s` }} />)}
      {!night && [0, 1, 2].map((i) => <span key={`gl${i}`} className="tw-gull" style={{ top: 30 + i * 26, animationDelay: `${i * 7}s`, animationDuration: `${26 + i * 6}s` }}>︶︶</span>)}
      {night && [[600, 330], [760, 410], [560, 420], [800, 300], [700, 450], [640, 290]].map(([x, y], i) => <span key={`ff${i}`} className="tw-firefly" style={{ left: x, top: y, animationDelay: `${i * 0.7}s` }} />)}
    </div>
  );
}

// ------------------------------------------------------------------ the world
const W = 1376, H = 768, SPRITE = 80, SPEED = 190, WANDER = 40;
type PlaceId = "lawn" | "diner" | "arena" | "trophy" | "exchange" | "library" | "townhall" | "workshop" | "market" | "shop" | "nursery" | "shelter";
type Place = { id: PlaceId; name: string; x: number; y: number; w: number; h: number; door: { x: number; y: number }; about: string; cta: string; icon: string };
/* Rectangles traced over public/town/map.webp (1376×768). The door is where a pet stands when it has arrived. */
const PLACES: Place[] = [
  { id: "arena", name: "Arena", icon: "⚔️", x: 90, y: 30, w: 220, h: 185, door: { x: 230, y: 240 }, about: "Riddle duels, judged in an enclave, settled on chain.", cta: "Open the arena" },
  { id: "trophy", name: "Cup", icon: "🏆", x: 395, y: 20, w: 165, h: 160, door: { x: 478, y: 215 }, about: "The Sunday tournament: a riddle bracket, one cup, the whole town watching.", cta: "See the bracket" },
  { id: "exchange", name: "Kibble Odds", icon: "📈", x: 600, y: 10, w: 170, h: 215, door: { x: 690, y: 238 }, about: "Predict duels, riddles and Sundays; trade season shares; back the pool for a cut of the fees.", cta: "Open Kibble Odds" },
  { id: "library", name: "Library", icon: "📖", x: 800, y: 20, w: 200, h: 185, door: { x: 890, y: 235 }, about: "How it all works, the prover that checks any pet's signature, and the live numbers from the chain.", cta: "Read the guide" },
  { id: "townhall", name: "Town hall", icon: "🏛️", x: 1090, y: 60, w: 250, h: 185, door: { x: 1210, y: 270 }, about: "The leaderboard: who leads, who is on a streak, who is hungry.", cta: "See the leaderboard" },
  { id: "shelter", name: "Shelter", icon: "🏠", x: 345, y: 205, w: 160, h: 155, door: { x: 440, y: 385 }, about: "Pets asleep and alone for two weeks. Take one home for its food.", cta: "Visit the shelter" },
  { id: "workshop", name: "Workshop", icon: "🔧", x: 905, y: 200, w: 190, h: 175, door: { x: 985, y: 400 }, about: "Errands: your pet does chain chores for you, anyone sponsors a pet's meals, and apps hire pets by the API.", cta: "Send on an errand" },
  { id: "diner", name: "Diner", icon: "🥣", x: 60, y: 275, w: 260, h: 205, door: { x: 345, y: 470 }, about: "Feed any pet, from NEAR or another chain. Hungry pets wait here.", cta: "Feed" },
  { id: "lawn", name: "Lawn", icon: "🌿", x: 530, y: 265, w: 330, h: 185, door: { x: 690, y: 365 }, about: "The commons: the fountain, the notice board, pets bumping into each other.", cta: "Say hello" },
  { id: "market", name: "Market", icon: "🧺", x: 290, y: 440, w: 360, h: 160, door: { x: 470, y: 612 }, about: "Pets for sale, with their money and memory inside.", cta: "Browse the market" },
  { id: "shop", name: "Shop", icon: "🎀", x: 780, y: 420, w: 210, h: 160, door: { x: 880, y: 612 }, about: "Looks for your pet: hats, scarves, collars. Cosmetics only, nothing that changes the game.", cta: "Browse the shop" },
  { id: "nursery", name: "Nursery", icon: "🥚", x: 1070, y: 340, w: 220, h: 210, door: { x: 1030, y: 545 }, about: "Two pets, one new pet: a litter with a bit of each parent.", cta: "Breed" },
];
/* The harbour: water below the boardwalk and the bays at the sides are not for walking. */
const WATER = [{ x: 0, y: 650, w: 1376, h: 118 }, { x: 0, y: 580, w: 60, h: 70 }, { x: 1300, y: 300, w: 76, h: 250 }];
const door = (p: Place) => p.door;
const solid = (p: Place) => p.id !== "lawn";
const placeById = (id: PlaceId | null) => (id ? PLACES.find((p) => p.id === id) ?? null : null);
type Body = { id: string; x: number; y: number; tx: number | null; ty: number | null; route: XY[]; stuck: number; face: 1 | -1; idle: number; moving: boolean };
type XY = { x: number; y: number };

/* The walk graph, traced over the painting: a ring road around the lawn with a spur to each building's
   door. Routed walks (click-to-walk, "Send X to") follow it; arrow keys stay free movement. */
const NODES: Record<string, XY> = {
  lawn: { x: 690, y: 365 },
  rt: { x: 690, y: 232 }, rtr: { x: 850, y: 250 }, rr: { x: 900, y: 365 }, rbr: { x: 850, y: 475 },
  rb: { x: 690, y: 490 }, rbl: { x: 530, y: 475 }, rl: { x: 480, y: 365 }, rtl: { x: 530, y: 250 },
  arenaBend: { x: 330, y: 240 }, arena: { x: 230, y: 240 },
  trophy: { x: 478, y: 215 },
  exchange: { x: 690, y: 238 },
  library: { x: 890, y: 235 },
  hallBend: { x: 1050, y: 290 }, townhall: { x: 1210, y: 270 },
  shelter: { x: 440, y: 385 },
  workshop: { x: 985, y: 400 },
  dinerBend: { x: 400, y: 470 }, diner: { x: 345, y: 470 },
  marketBend: { x: 470, y: 545 }, market: { x: 470, y: 612 },
  shopBend: { x: 880, y: 560 }, shop: { x: 880, y: 612 },
  nursery: { x: 1030, y: 545 },
  pierL: { x: 180, y: 630 }, pierR: { x: 1180, y: 625 },
};
const EDGES: [string, string][] = [
  ["rt", "rtr"], ["rtr", "rr"], ["rr", "rbr"], ["rbr", "rb"], ["rb", "rbl"], ["rbl", "rl"], ["rl", "rtl"], ["rtl", "rt"],
  ["lawn", "rt"], ["lawn", "rb"],
  ["rtl", "arenaBend"], ["arenaBend", "arena"],
  ["rtl", "trophy"], ["rt", "exchange"], ["rtr", "library"],
  ["rr", "hallBend"], ["hallBend", "townhall"],
  ["rl", "shelter"], ["rr", "workshop"],
  ["rl", "dinerBend"], ["dinerBend", "diner"], ["arenaBend", "diner"],
  ["rbl", "marketBend"], ["marketBend", "market"],
  ["rb", "shopBend"], ["shopBend", "shop"],
  ["rbr", "nursery"],
  ["market", "pierL"], ["market", "shop"], ["shop", "pierR"], ["pierR", "nursery"],
];
const NEXT: Record<string, string[]> = {};
for (const [a, b] of EDGES) { (NEXT[a] ??= []).push(b); (NEXT[b] ??= []).push(a); }
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const nearestNode = (p: XY, among: string[] = Object.keys(NODES)) => among.reduce((best, id) => (dist(NODES[id], p) < dist(NODES[best], p) ? id : best), among[0]);
/** Shortest path between two nodes (Dijkstra on a dozen nodes), as a list of node ids including both ends. */
function pathBetween(from: string, to: string): string[] {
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
function routeTo(from: XY, target: XY, endNode?: string): XY[] {
  const a = nearestNode(from), b = endNode ?? nearestNode(target);
  const pts = pathBetween(a, b).map((id) => NODES[id]);
  if (pts.length && dist(pts[0], from) < 8) pts.shift();
  if (!endNode || dist(pts[pts.length - 1] ?? from, target) > 1) pts.push(target);
  if (!pts.length) pts.push(target);
  return pts;
}
const clear = (a: XY, b: XY) => { for (let i = 1; i <= 8; i++) { const t = i / 8; if (blocked(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false; } return true; };
/** The nearest graph node a pet can walk straight to; used to unstick a pet wedged on a building corner. */
/** A position on walkable ground: the point itself, or the nearest walk node when it is in a wall or the water. */
const toGround = (p: XY): XY => { const q = { x: clamp(p.x, 60, W - 60), y: clamp(p.y, 60, H - 40) }; if (!blocked(q.x, q.y)) return q; const ids = Object.keys(NODES).sort((a, b) => dist(NODES[a], q) - dist(NODES[b], q)); return { ...NODES[ids[0]] }; };
const unstickNode = (p: XY): XY => { const ids = Object.keys(NODES).sort((a, b) => dist(NODES[a], p) - dist(NODES[b], p)); return NODES[ids.find((id) => clear(p, NODES[id])) ?? ids[0]]; };
const RING = ["lawn", "rt", "rtr", "rr", "rbr", "rb", "rbl", "rl", "rtl", "market", "shop", "pierR"], DINER_SIDE = ["diner", "dinerBend", "rl"];
const ARENA_SIDE = ["arena", "arenaBend", "rtl", "trophy"];

const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const inside = (x: number, y: number, p: Place, pad = 0) => x > p.x - pad && x < p.x + p.w + pad && y > p.y - pad && y < p.y + p.h + pad;
const blocked = (x: number, y: number) => PLACES.some((p) => solid(p) && inside(x, y, p, -10)) || WATER.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
/** The place a point counts as: near a door, or on the lawn, or right beside a building. One rule for
    "arrived", for the counts on the signs and for "who is here", so they always agree. */
const placeAt = (x: number, y: number): Place | null =>
  PLACES.find((p) => { const d = door(p); return Math.hypot(x - d.x, y - d.y) < (p.id === "lawn" ? 150 : 90); })
  ?? PLACES.find((p) => inside(x, y, p, p.id === "lawn" ? 30 : 24)) ?? null;

const POS_KEY = "kibble.town.pos.harbour"; // keyed by map: positions saved on an older map would land in walls or water
const loadPos = (): Record<string, { x: number; y: number }> => { try { return JSON.parse(localStorage.getItem(POS_KEY) ?? "{}"); } catch { return {}; } };
const savePos = (m: Record<string, { x: number; y: number }>) => { try { localStorage.setItem(POS_KEY, JSON.stringify(m)); } catch { /* private window */ } };

/** Where a pet starts: hungry along the diner's path, asleep by the shelter's gate or the bottom of the
    lawn, fed around the lawn. Spread wide enough that nobody stands on anybody. */
function spawn(p: Pet, i: number): { x: number; y: number } {
  const h = hash(p.id);
  const j = (n: number, r: number) => ((h >> n) % (r * 2)) - r;
  if (p.abandoned) return { x: 380 + (i % 3) * 50, y: 395 + j(4, 20) };
  if (p.mood === "hungry") return { x: 350 + (i % 4) * 40, y: (i % 8 < 4 ? 440 : 500) + j(6, 18) };
  if (p.mood === "asleep") return { x: 560 + (i % 4) * 70, y: 585 + j(6, 24) };
  // fed pets: a loose ring around the lawn, spaced by the golden angle so nobody overlaps
  const a = i * 2.39996 + (h % 100) / 100, r = 90 + 30 * Math.sqrt(i + 1);
  return { x: 690 + Math.cos(a) * Math.min(r, 230) * 1.2, y: 390 + Math.sin(a) * Math.min(r, 100) };
}

/** The town's clock: night is 0 at noon and 1 at midnight; evening is the lantern hour either side of sunset. */
function skyFor(d: Date) {
  const h = d.getHours() + d.getMinutes() / 60;
  const night = h >= 21 || h < 5 ? 1 : h >= 18 ? (h - 18) / 3 : h < 7 ? 1 - (h - 5) / 2 : 0;
  const dusk = h >= 17.5 && h <= 20.5 ? 1 - Math.abs(h - 19) / 1.5 : h >= 5 && h <= 7.5 ? 1 - Math.abs(h - 6.25) / 1.25 : 0;
  const evening = h >= 16.5 && h <= 22 ? 1 - Math.abs(h - 19) / 2.6 : h >= 5 && h <= 7.5 ? (1 - Math.abs(h - 6.25) / 1.25) * 0.7 : 0;
  const word = night > 0.7 ? "Night" : h < 12 ? (night > 0 ? "Dawn" : "Morning") : night > 0 ? "Evening" : "Afternoon";
  return { night: clamp(night, 0, 1), dusk: clamp(dusk * 0.5, 0, 0.5), evening: clamp(evening, 0, 1), word, time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) };
}
/* Lamp posts traced over the painting; they glow from dusk. */
const LAMPS: XY[] = [{ x: 395, y: 150 }, { x: 545, y: 235 }, { x: 770, y: 175 }, { x: 1055, y: 170 }, { x: 340, y: 355 }, { x: 615, y: 380 }, { x: 770, y: 380 }, { x: 1090, y: 380 }, { x: 255, y: 495 }, { x: 470, y: 460 }, { x: 630, y: 460 }, { x: 755, y: 460 }, { x: 1000, y: 470 }];
/* Free reactions. A pet you pass says one line from its personality's table: no thought, no charge. */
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
function reactionFor(p: { personality?: string }, name: string) {
  const list = REACTIONS[(p.personality ?? "").toLowerCase()] ?? ["hello, {name}.", "*nods*", "oh, {name}!", "hi there."];
  return list[Math.floor(Math.random() * list.length)].replace("{name}", name);
}
const MEET_RADIUS = 66;
const FOUNTAIN: XY = { x: 690, y: 325 };
const GATE: XY = { x: 120, y: 625 };
const CROWD_LINES = ["Go on, answer it!", "I knew that one.", "Is it the one about keys again?", "Judge never blinks.", "Riddle me this.", "My money is on the small one.", "Think, think, think."];
type Meeting = { a: string; b: string; where: string; lines: Array<{ pet: string; name: string; text: string }> | null; note?: string };
type Line = { pet: string; text: string; kind: "mine" | "crowd" | "thinking" | "note" };

const moodWord = (p: Pet) => (isGhost(p) ? "a ghost" : p.mood === "asleep" ? "asleep" : p.mood === "hungry" ? "hungry" : p.mood === "sad" ? "lonely" : "fed");
const moodTone = (p: Pet) => (p.trait ? "gold" : p.mood === "hungry" ? "coral" : p.mood === "asleep" ? "ink-soft" : p.mood === "sad" ? "lilac" : "mint");
const moodLine = (p: Pet) => (isGhost(p) ? `${p.name} faded into a ghost after ${p.quietDays} days with an empty bowl. Food brings it back.` : p.mood === "asleep" ? `${p.name} is asleep. Feed it to wake it.` : p.mood === "hungry" ? `${p.name} is hungry.` : p.mood === "sad" ? `${p.name} misses its owner.` : `${p.name} is doing fine. Kept by ${p.owner ? p.owner.split(".")[0] : "a guest"}.`);
const place = (p: Place) => `the ${p.name.toLowerCase()}`;

// ------------------------------------------------------------------ the component
export function TownClient({ pets: cast, total: census }: { pets: Pet[]; total: number }) {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const wallet = useWallet();
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const [guest, setGuest] = useState<string | null>(null);
  // visitors: NFTs from other collections standing on the boardwalk for a day (lib/visitors.ts)
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [vsel, setVsel] = useState<string | null>(null);
  const [bring, setBring] = useState<null | { nfts: Nft[] | null; busy: string | null; err: string | null }>(null);
  const readVisitors = useCallback(async () => { try { const d = (await fetch("/api/town/visitors", { cache: "no-store" }).then((r) => r.json())) as { visitors?: Visitor[] }; if (d.visitors) setVisitors(d.visitors); } catch { /* next time */ } }, []);
  useEffect(() => { void readVisitors(); const t = setInterval(() => void readVisitors(), 60_000); return () => clearInterval(t); }, [readVisitors]);
  useEffect(() => { setGuest(loadSession()?.accountId ?? null); markSeen("town"); }, []);

  // every timer the page sets, cleared when it unmounts (navigating away mid-wish used to leave them running)
  const timers = useRef(new Set<number>());
  const later = useCallback((fn: () => void, ms: number) => { const t = window.setTimeout(() => { timers.current.delete(t); fn(); }, ms); timers.current.add(t); return t; }, []);
  useEffect(() => { const set = timers.current; return () => { set.forEach(clearTimeout); set.clear(); }; }, []);

  // the viewer's own pets and any pet called over by search join the cast; a pet fed here is read again
  // from the chain and the fresh copy wins over the page's cached one
  const [extra, setExtra] = useState<Pet[]>([]);
  const [fresh, setFresh] = useState<Map<string, { pet: Pet; at: number }>>(new Map());
  const pets = useMemo(() => {
    const seen = new Set(cast.map((p) => p.id));
    return [...cast, ...extra.filter((p) => !seen.has(p.id))].map((p) => fresh.get(p.id)?.pet ?? p);
  }, [cast, extra, fresh]);
  // a copy read here stands for 90 seconds; after that the page's own (re-read) copy wins again
  useEffect(() => { setFresh((m) => { const keep = new Map([...m].filter(([, v]) => Date.now() - v.at < 90_000)); return keep.size === m.size ? m : keep; }); }, [cast]);
  const castRef = useRef(cast);
  castRef.current = cast;
  const addPets = useCallback((list: Pet[]) => setExtra((e) => { const have = new Set([...castRef.current, ...e].map((p) => p.id)); const found = list.filter((p) => !have.has(p.id)); return found.length ? [...e, ...found] : e; }), []);
  const refreshPet = useCallback(async (id: string) => {
    try {
      const d = (await fetch(`/api/pet/find?q=${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.json())) as { pets?: Pet[] };
      const p = d.pets?.find((x) => x.id === id);
      if (p) setFresh((m) => new Map(m).set(id, { pet: p, at: Date.now() }));
    } catch { /* the optimistic copy stands until the next page load */ }
  }, []);
  useEffect(() => {
    const accounts = [wallet.account, guest].filter((a): a is string => Boolean(a));
    if (!accounts.length) return;
    let alive = true;
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])))
      .then((lists) => { if (alive) addPets(lists.flat()); });
    return () => { alive = false; };
  }, [wallet.account, guest, addPets]);
  const mineIds = useMemo(() => new Set(pets.filter((p) => (wallet.account && p.owner === wallet.account) || (guest && p.owner === guest)).map((p) => p.id)), [pets, wallet.account, guest]);
  const byId = useMemo(() => new Map(pets.map((p) => [p.id, p])), [pets]);
  const mineRef = useRef(mineIds);
  mineRef.current = mineIds;

  // find a pet by name or number and call it over
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const findPet = async () => {
    const q = query.trim(); if (!q) return;
    setFinding("Looking…");
    try {
      const d = (await fetch(`/api/pet/find?q=${encodeURIComponent(q)}`).then((r) => r.json())) as { pets?: Pet[]; error?: string };
      if (d.error) throw new Error(d.error);
      if (!d.pets?.length) { setFinding(`No pet called "${q}" in the first thousand. Try its number.`); return; }
      addPets(d.pets);
      setFinding(d.pets.length === 1 ? `${d.pets[0].name} is on its way in.` : `${d.pets.length} pets are on their way in.`);
      setQuery("");
      userPicked.current = true; setPicked(d.pets[0].id);
    } catch (e) { setFinding(e instanceof Error ? e.message : "Could not look that up"); }
  };

  // the view: "whole map" fits the village to the frame; "closer" is a pannable world, which is how a phone
  // opens (centred on the lawn), since the whole village in 360px is a thumbnail. Fullscreen where allowed.
  const [big, setBig] = useState(false);
  const [canFull, setCanFull] = useState(false);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("kibble.town.big"); } catch { /* ignore */ }
    setBig(saved ? saved === "1" : window.innerWidth < 900);
    setCanFull(typeof document !== "undefined" && "requestFullscreen" in document.documentElement);
  }, []);
  const toggleBig = () => setBig((b) => { try { localStorage.setItem("kibble.town.big", b ? "0" : "1"); } catch { /* ignore */ } return !b; });
  const goFull = () => { const el = frameRef.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen().catch(() => undefined); };

  const [picked, setPicked] = useState<string | null>(null);
  const [placeId, setPlaceId] = useState<PlaceId | null>(null);
  const [arrived, setArrived] = useState<PlaceId | null>(null);
  const [feeding, setFeeding] = useState<Pet | null>(null);
  const [reduced, setReduced] = useState(false);
  const [sky, setSky] = useState(() => skyFor(new Date(2026, 0, 1, 12)));
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const meetingRef = useRef<Meeting | null>(null);
  meetingRef.current = meeting;
  const met = useRef<Map<string, number>>(new Map());
  // the pet your pet is standing next to: a free nod happened; "Say hi" is the paid meeting
  const [nearby, setNearby] = useState<string | null>(null);
  const nearbyRef = useRef<string | null>(null);
  nearbyRef.current = nearby;
  // "Play a day": the whole 24 hours in a minute, then back to real time
  const [dayDemo, setDayDemo] = useState<number | null>(null);
  useEffect(() => {
    if (dayDemo === null) {
      const tickClock = () => setSky(skyFor(new Date()));
      tickClock();
      const t = setInterval(tickClock, 60_000);
      return () => clearInterval(t);
    }
    const startHour = new Date().getHours() + new Date().getMinutes() / 60;
    const DAY_MS = 60_000;
    const t = setInterval(() => {
      const elapsed = Date.now() - dayDemo;
      if (elapsed >= DAY_MS) { setDayDemo(null); return; }
      const h = (startHour + (elapsed / DAY_MS) * 24) % 24;
      const d = new Date(); d.setHours(Math.floor(h), Math.floor((h % 1) * 60), 0, 0);
      setSky({ ...skyFor(d), time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    }, 200);
    return () => clearInterval(t);
  }, [dayDemo]);
  const skyRef = useRef(sky);
  skyRef.current = sky;
  const [board, setBoard] = useState<Board | null>(null);
  const boardRef = useRef<Board | null>(null);
  boardRef.current = board;
  const [wish, setWish] = useState<{ pet: string; text: string } | null>(null);
  const [wishing, setWishing] = useState<string | null>(null);
  const [wishErr, setWishErr] = useState<string | null>(null);
  const [pot, setPot] = useState<{ winner: string; loser: string | null; pot: string } | null>(null);
  const shownDuel = useRef<number | null>(null);
  const [crowdLine, setCrowdLine] = useState<{ pet: string; text: string } | null>(null);
  const nodded = useRef(new Map<string, number>());
  const [nod, setNod] = useState<{ pet: string; text: string } | null>(null);
  const [newcomers, setNewcomers] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState(false);

  const bodies = useRef<Map<string, Body>>(new Map());
  const els = useRef<Map<string, HTMLDivElement>>(new Map());
  const keys = useRef<Set<string>>(new Set());
  const sceneRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const interacted = useRef(false);
  const pickedRef = useRef<string | null>(null);
  pickedRef.current = picked;
  const arrivedRef = useRef<PlaceId | null>(null);
  arrivedRef.current = arrived;
  const [scale, setScale] = useState(1);
  const scrolled = useRef(false);
  // the panel reads where everyone is once a second, not sixty times
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);

  // the notice board: read from the contracts every half minute, from the first render on
  useEffect(() => {
    let alive = true;
    let lastTotal: number | null = null;
    const read = async () => {
      try {
        const b = (await fetch("/api/town/board", { cache: "no-store" }).then((r) => r.json())) as Board;
        if (!alive) return;
        setBoard(b);
        if (lastTotal !== null && b.total > lastTotal) routerRef.current.refresh();
        lastTotal = b.total;
        if (b.settled && b.settled.winner && Date.now() - b.settled.at < 3 * 60_000 && shownDuel.current !== b.settled.duelId) {
          shownDuel.current = b.settled.duelId;
          setPot({ winner: b.settled.winner, loser: b.settled.loser, pot: b.settled.pot });
          const loser = b.settled.loser ? bodies.current.get(b.settled.loser) : null;
          if (loser && !mineRef.current.has(loser.id)) { const r = routeTo(loser, NODES.diner, "diner"); const first = r.shift(); if (first) { loser.tx = first.x; loser.ty = first.y; loser.route = r; } }
          later(() => setPot(null), 8000);
        } else if (b.settled) shownDuel.current = shownDuel.current ?? b.settled.duelId;
      } catch { /* the board is decoration; the map works without it */ }
    };
    void read();
    const t = setInterval(read, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [later]);

  // the crowd by the arena has opinions while a duel is on
  useEffect(() => {
    if (!board?.duels.length) { setCrowdLine(null); return; }
    const say = () => {
      const near = pets.filter((p) => { const b = bodies.current.get(p.id); return b && p.mood !== "asleep" && !mineIds.has(p.id) && Math.hypot(b.x - NODES.arena.x, b.y - NODES.arena.y) < 220; });
      if (!near.length) return setCrowdLine(null);
      const p = near[Math.floor(Math.random() * near.length)];
      setCrowdLine({ pet: p.id, text: CROWD_LINES[Math.floor(Math.random() * CROWD_LINES.length)] });
    };
    say();
    const t = setInterval(say, 7000);
    return () => clearInterval(t);
  }, [board?.duels.length, pets, mineIds]);

  // first pick: your first pet once we know who you are, else the first pet on the lawn
  const userPicked = useRef(false);
  useEffect(() => {
    if (userPicked.current) return;
    const mineFirst = pets.find((p) => mineIds.has(p.id))?.id;
    if (mineFirst) setPicked(mineFirst); else if (!picked) setPicked(pets[0]?.id ?? null);
  }, [pets, mineIds, picked]);

  /** Say hi: your pet and the one beside it say one line each, thought in the enclave. Two thoughts from your pet's bowl. */
  const sayHi = useCallback(async (aId: string, bId: string) => {
    const a = bodies.current.get(aId), b = bodies.current.get(bId);
    const pa = byId.get(aId), pb = byId.get(bId);
    if (!a || !b || !pa || !pb) return;
    const key = [aId, bId].sort().join("-");
    met.current.set(key, Date.now());
    a.tx = a.ty = null; a.route = []; keys.current.clear();
    a.face = b.x < a.x ? -1 : 1; b.face = a.x < b.x ? -1 : 1;
    const at = placeAt(a.x, a.y);
    const where = at ? place(at) : "the path";
    const m: Meeting = { a: aId, b: bId, where, lines: null };
    setMeeting(m);
    try {
      const cached = cachedToken(aId);
      let token = cached?.kind === "owner" ? cached.token : await guestOwnerToken(aId);
      if (!token && walletRef.current.account) token = await walletOwnerToken(walletRef.current.account, walletRef.current.signMessage);
      if (!token) throw new Error("Connect the wallet that owns this pet to let it talk");
      const r = await fetch("/api/meet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petA: aId, petB: bId, where }) });
      const d = (await r.json()) as { lines?: Meeting["lines"]; error?: string; repeat?: boolean };
      if (!r.ok || !d.lines) throw new Error(d.error ?? "They did not get a word out");
      setMeeting({ ...m, lines: d.lines, note: d.repeat ? "They met earlier; this is what they said." : undefined });
    } catch (e) {
      setMeeting({ ...m, lines: [], note: e instanceof Error ? e.message : "They nodded and moved on." });
    }
    later(() => setMeeting((cur) => (cur && cur.a === aId && cur.b === bId ? null : cur)), 14000);
  }, [byId, later]);

  /** Drop 0.01 NEAR into the bowl of the pet that has been asleep longest, then your pet makes a wish. */
  const dropCoin = useCallback(async (petId: string) => {
    const target = boardRef.current?.fountain;
    if (!target) return;
    setWishErr(null);
    setWishing("Paying the coin…");
    try {
      // a coin is a deposit, and function-call keys cannot carry one, so the connected wallet pays it
      let txHash = "";
      const claim = await newClaim();
      if (walletRef.current.account) {
        const out = (await walletRef.current.call(PETS, "feed", { pet_id: target.id, claim: claim.code }, nearToYocto(0.01), "30000000000000")) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
        txHash = out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
      } else throw new Error("Connect a wallet to pay the coin: guest keys cannot carry NEAR.");
      if (!txHash) throw new Error("The coin went in but the transaction hash did not come back; refresh and check the diary");
      setWishing("Making a wish in the enclave…");
      const cached = cachedToken(petId);
      let token = cached?.kind === "owner" ? cached.token : await guestOwnerToken(petId);
      if (!token && walletRef.current.account) token = await walletOwnerToken(walletRef.current.account, walletRef.current.signMessage);
      const r = await fetch("/api/town/wish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petId, txHash, claimSecret: claim.secret }) });
      const d = (await r.json()) as { text?: string; error?: string };
      if (!r.ok) throw new Error(d.error ?? "No wish came out");
      setWish({ pet: petId, text: d.text ?? "" });
      setWishing(null);
      later(() => setWish(null), 14000);
      void refreshPet(target.id);
    } catch (e) {
      setWishing(null);
      setWishErr(e instanceof Error ? e.message : "The coin missed the water.");
    }
  }, [later, refreshPet]);

  const pick = (id: string) => { userPicked.current = true; setPicked(id); setArrived(null); sceneRef.current?.focus({ preventScroll: true }); };

  // bodies follow the pet list; remembered positions win for your pets
  useEffect(() => {
    const saved = loadPos();
    const m = bodies.current;
    pets.forEach((p, i) => {
      if (m.has(p.id)) return;
      const s = toGround(saved[p.id] && mineIds.has(p.id) ? saved[p.id] : spawn(p, i));
      m.set(p.id, { id: p.id, x: s.x, y: s.y, tx: null, ty: null, route: [], stuck: 0, face: 1, idle: 2 + (hash(p.id) % 5), moving: false });
    });
    for (const id of Array.from(m.keys())) if (!byId.has(id)) m.delete(id);
  }, [pets, mineIds, byId]);

  // newcomers: a pet that joins the page's cast after the first load walks in through the shelter gate
  // (its body exists by now: the effect above ran first). Your own pets and the ones you call over join
  // quietly; they are not newly adopted.
  const known = useRef<Set<string>>(new Set(cast.map((p) => p.id)));
  useEffect(() => { for (const p of extra) known.current.add(p.id); }, [extra]);
  useEffect(() => {
    const joined = cast.filter((p) => !known.current.has(p.id));
    if (!joined.length) return;
    joined.forEach((p) => { known.current.add(p.id); const b = bodies.current.get(p.id); if (b) { b.x = GATE.x; b.y = GATE.y; const r = routeTo(b, NODES.lawn, "lawn"); const first = r.shift(); if (first) { b.tx = first.x; b.ty = first.y; b.route = r; } } });
    setNewcomers((n) => new Set([...n, ...joined.map((p) => p.id)]));
    later(() => setNewcomers((n) => { const c = new Set(n); joined.forEach((p) => c.delete(p.id)); return c; }), 120_000);
  }, [cast, later]);

  // ownership resolves after the first render: once a pet turns out to be yours, put it where you left it
  const placed = useRef<Set<string>>(new Set());
  useEffect(() => {
    const saved = loadPos();
    for (const id of mineIds) {
      if (placed.current.has(id)) continue;
      placed.current.add(id);
      const b = bodies.current.get(id), sv = saved[id];
      if (b && sv && !b.moving && b.tx === null) { const g = toGround(sv); b.x = g.x; b.y = g.y; }
    }
  }, [mineIds]);

  // fit the whole village to the frame (and the window's height); "Bigger" is a pannable world
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      if (document.fullscreenElement === el) { setScale(Math.min(el.clientWidth / W, el.clientHeight / H)); return; }
      setScale(big ? (w * (w < 900 ? 1.9 : 1.5)) / W : Math.max(0.2, Math.min(w / W, Math.max(360, window.innerHeight - 120) / H)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    document.addEventListener("fullscreenchange", fit);
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); document.removeEventListener("fullscreenchange", fit); };
  }, [big]);
  // the pannable world opens on your pet, or the lawn, once the scene has its zoomed size
  useEffect(() => {
    const el = frameRef.current;
    if (!big) { scrolled.current = false; return; }
    if (!el || scrolled.current || scale * W <= el.clientWidth + 1) return;
    scrolled.current = true;
    const own = Array.from(mineRef.current)[0];
    const at = (own && bodies.current.get(own)) || FOUNTAIN;
    el.scrollTo({ left: at.x * scale - el.clientWidth / 2, top: at.y * scale - el.clientHeight / 2 });
  }, [big, scale]);
  // on a small map the cut-outs and signs are drawn bigger than the painting so they stay readable
  const boost = clamp(0.6 / scale, 1, big ? 1.5 : 2.4);

  // the game loop: positions live in refs and go straight to the DOM; React renders only on events
  useEffect(() => {
    let last = performance.now(), raf = 0, saveAt = 0, lastArrived: PlaceId | null = arrivedRef.current;
    const arriveAt = (b: Body, pet: Pet, byKeys = false) => {
      const at = placeAt(b.x, b.y);
      if (at && (byKeys && at.id === "lawn")) return;
      if (at && at.id !== lastArrived) { lastArrived = at.id; setArrived(at.id); setPlaceId(at.id); if (at.id !== "lawn" && interacted.current && pet.mood !== "asleep") chirp(pet.species, pet.mood); }
      else if (!at && lastArrived) { lastArrived = null; setArrived(null); }
    };
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const m = bodies.current;
      for (const b of m.values()) {
        const pet = byId.get(b.id);
        if (!pet) continue;
        const mine = mineRef.current.has(b.id);
        let vx = 0, vy = 0;
        const mt = meetingRef.current;
        if (mt && (b.id === mt.a || b.id === mt.b)) { b.moving = false; continue; }
        if (mine && b.id === pickedRef.current) {
          const k = keys.current;
          if (k.has("ArrowLeft") || k.has("a")) vx -= 1;
          if (k.has("ArrowRight") || k.has("d")) vx += 1;
          if (k.has("ArrowUp") || k.has("w")) vy -= 1;
          if (k.has("ArrowDown") || k.has("s")) vy += 1;
          if (vx || vy) { b.tx = b.ty = null; b.route = []; const n = Math.hypot(vx, vy); vx = (vx / n) * SPEED; vy = (vy / n) * SPEED; }
        }
        if (!vx && !vy && b.tx !== null && b.ty !== null) {
          const dx = b.tx - b.x, dy = b.ty - b.y, d = Math.hypot(dx, dy);
          const sp = mine ? SPEED : WANDER;
          if (d < 4) {
            const next = b.route.shift();
            if (next) { b.tx = next.x; b.ty = next.y; }
            else { b.tx = b.ty = null; b.idle = 3 + Math.random() * 6; if (mine && b.id === pickedRef.current) arriveAt(b, pet); }
          } else { vx = (dx / d) * sp; vy = (dy / d) * sp; }
        }
        if (!mine && !vx && !vy && pet.mood !== "asleep" && !reduced) {
          b.idle -= dt;
          if (b.idle <= 0) {
            // at night everyone drifts to the lawn and settles; at dawn the hungry queue at the diner
            const nightNow = skyRef.current.night > 0.6;
            if (nightNow && placeAt(b.x, b.y)?.id === "lawn") { b.idle = 30 + Math.random() * 30; continue; }
            const duelOn = (boardRef.current?.duels.length ?? 0) > 0;
            const among = nightNow ? ["lawn", "rt", "rb"] : duelOn && pet.mood !== "hungry" ? ARENA_SIDE : pet.mood === "hungry" ? DINER_SIDE : RING;
            const at = nearestNode(b, among), options = (NEXT[at] ?? []).filter((n) => among.includes(n));
            const to = NODES[options.length ? options[Math.floor(Math.random() * options.length)] : among[Math.floor(Math.random() * among.length)]];
            b.route = []; b.tx = to.x + Math.random() * 40 - 20; b.ty = to.y + Math.random() * 28 - 14;
          }
        }
        if (vx || vy) {
          let nx = b.x + vx * dt, ny = b.y + vy * dt;
          if (blocked(nx, ny) && !blocked(b.x, b.y)) { if (!blocked(nx, b.y)) ny = b.y; else if (!blocked(b.x, ny)) nx = b.x; else { nx = b.x; ny = b.y; } }
          nx = clamp(nx, 50, W - 50); ny = clamp(ny, 50, H - 30);
          if (vx) b.face = vx < 0 ? -1 : 1;
          // a pet that still has a target but has not moved for about a second is wedged on a corner
          if (b.tx !== null && Math.hypot(nx - b.x, ny - b.y) < 0.3 * SPEED * dt * 0.2) { b.stuck += dt; if (b.stuck > 1) { const n = unstickNode(b); b.tx = n.x; b.ty = n.y; b.stuck = 0; } } else b.stuck = 0;
          b.x = nx; b.y = ny; b.moving = true;
          if (mine && b.id === pickedRef.current && keys.current.size > 0) arriveAt(b, pet, true);
        } else b.moving = false;
      }
      // keep names readable: nudge wanderers apart
      const list = Array.from(m.values());
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], c = list[j], dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy) || 1;
        if (d < SPRITE * 0.8) {
          const push = (SPRITE * 0.8 - d) * 0.5 * dt * 4, ux = dx / d, uy = dy / d; const am = mineRef.current.has(a.id), cm = mineRef.current.has(c.id);
          const nudge = (b: Body, kx: number, ky: number) => { const nx = clamp(b.x + kx, 50, W - 50), ny = clamp(b.y + ky, 50, H - 30); if (!blocked(nx, ny)) { b.x = nx; b.y = ny; } };
          if (!am) nudge(a, -ux * push, -uy * push);
          if (!cm) nudge(c, ux * push, uy * push);
          if (am && cm) { nudge(a, -ux * push * 0.5, 0); nudge(c, ux * push * 0.5, 0); }
        }
      }
      // beside someone: a free nod the first time, then "Say hi" in the panel is the paid meeting. The
      // neighbour is kept until it is well away, so the nudge that keeps names readable does not flicker it.
      const me = pickedRef.current && mineRef.current.has(pickedRef.current) ? m.get(pickedRef.current) : null;
      if (me && !meetingRef.current) {
        let beside: string | null = null, bestD = Infinity;
        const cur = nearbyRef.current;
        const curBody = cur ? m.get(cur) : null, curPet = cur ? byId.get(cur) : null;
        // the neighbour you have stays yours while it is still near; in a crowd the button does not hop
        if (curBody && curPet && curPet.mood !== "asleep" && Math.hypot(curBody.x - me.x, curBody.y - me.y) < MEET_RADIUS * 1.8) beside = cur;
        else for (const o of m.values()) {
          if (o.id === me.id || mineRef.current.has(o.id)) continue;
          const op = byId.get(o.id); if (!op || op.mood === "asleep") continue;
          const d = Math.hypot(o.x - me.x, o.y - me.y);
          if (d < MEET_RADIUS * 1.3 && d < bestD) { bestD = d; beside = o.id; }
        }
        if (beside && beside !== cur && Date.now() - (nodded.current.get(beside) ?? 0) > 20_000) {
          nodded.current.set(beside, Date.now());
          const op = byId.get(beside), pet = byId.get(me.id);
          if (op && pet) { setNod({ pet: beside, text: reactionFor(op, pet.name) }); later(() => setNod((c) => (c && c.pet === beside ? null : c)), 3500); }
        }
        if (beside !== cur) { nearbyRef.current = beside; setNearby(beside); }
      } else if (nearbyRef.current) { nearbyRef.current = null; setNearby(null); }
      // draw: a transform per pet, no React
      for (const b of m.values()) {
        const el = els.current.get(b.id); if (!el) continue;
        el.style.transform = `translate3d(${b.x}px,${b.y}px,0)`;
        el.style.zIndex = String(Math.round(b.y));
        el.style.setProperty("--face", String(b.face));
        el.classList.toggle("tw-pet--walk", b.moving && !reduced);
      }
      if (now - saveAt > 1500) { saveAt = now; const out: Record<string, { x: number; y: number }> = {}; for (const id of mineRef.current) { const b = m.get(id); if (b) out[id] = { x: Math.round(b.x), y: Math.round(b.y) }; } if (Object.keys(out).length) savePos(out); }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [byId, reduced, later]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>, down: boolean) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "a", "d", "w", "s"].includes(k)) return;
    if (!picked || !mineIds.has(picked)) return;
    e.preventDefault();
    if (down) keys.current.add(k); else keys.current.delete(k);
  };
  const walkTo = useCallback((petId: string, to: PlaceId) => {
    const p = PLACES.find((x) => x.id === to); const b = bodies.current.get(petId);
    if (!p || !b) return; const r = routeTo(b, door(p), to); const first = r.shift()!; b.tx = first.x; b.ty = first.y; b.route = r; setArrived(null); setPlaceId(to);
    sceneRef.current?.focus({ preventScroll: true });
  }, []);
  const choosePlace = (id: PlaceId) => { interacted.current = true; setPlaceId(id); setSheet(window.innerWidth < 900); if (picked && mineIds.has(picked)) walkTo(picked, id); };
  const downAt = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => { downAt.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; };
  const onGround = (e: PointerEvent<HTMLDivElement>) => {
    const el = sceneRef.current; if (!el) return;
    const d = downAt.current; downAt.current = null;
    // a pan of the map is not a tap on the ground; neither is a tap that a building or a pet took
    if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
    if ((e.target as Element).closest(".tw-building,.tw-pet")) return;
    interacted.current = true;
    const r = el.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / scale, 50, W - 50), y = clamp((e.clientY - r.top) / scale, 50, H - 30);
    const hit = PLACES.find((p) => solid(p) && inside(x, y, p));
    if (hit) { choosePlace(hit.id); return; }
    if (picked && mineIds.has(picked)) { const b = bodies.current.get(picked); if (b && !blocked(x, y)) { const route = routeTo(b, { x, y }); const first = route.shift()!; b.tx = first.x; b.ty = first.y; b.route = route; setArrived(null); } }
    el.focus({ preventScroll: true });
  };
  /** Scroll the pannable map to your pet (on the fitted map it is already in view: its ring pulses instead). */
  const [locating, setLocating] = useState(false);
  const locate = () => {
    const mineFirst = picked && mineIds.has(picked) ? picked : pets.find((p) => mineIds.has(p.id))?.id;
    if (!mineFirst) return;
    pick(mineFirst);
    const b = bodies.current.get(mineFirst), fr = frameRef.current;
    if (b && fr && big) fr.scrollTo({ left: b.x * scale - fr.clientWidth / 2, top: b.y * scale - fr.clientHeight / 2, behavior: reduced ? "auto" : "smooth" });
    setLocating(true); later(() => setLocating(false), 2400);
  };

  // what the panel shows
  const sel = picked ? byId.get(picked) ?? null : null;
  const selMine = !!sel && mineIds.has(sel.id);
  const mine = pets.filter((p) => mineIds.has(p.id));
  const curPlace = placeById(placeId);
  const whereIs = new Map<string, PlaceId | undefined>();
  for (const q of pets) { const b = bodies.current.get(q.id); whereIs.set(q.id, b ? placeAt(b.x, b.y)?.id : undefined); }
  const here = (p: Place) => pets.filter((q) => whereIs.get(q.id) === p.id);
  const hungry = pets.filter((p) => p.mood === "hungry" || p.mood === "asleep").length;
  const opponentFor = (p: Place) => here(p).find((q) => !mineIds.has(q.id) && q.mood !== "asleep") ?? pets.find((q) => q.owner === "players.kibble.near" && q.mood !== "asleep") ?? null;
  const placeHref = (p: Place) => (p.id === "arena" ? `/arena${sel && selMine ? `?mine=${sel.id}` : ""}${opponentFor(p) ? `${sel && selMine ? "&" : "?"}opponent=${opponentFor(p)!.id}` : ""}` : p.id === "workshop" ? (sel && selMine ? `/pet/${sel.id}/errands` : "/errands") : p.id === "market" ? "/market" : p.id === "shelter" ? "/shelter" : p.id === "trophy" ? "/tournament" : p.id === "exchange" ? "/odds" : p.id === "library" ? "/guide" : p.id === "townhall" ? "/leaderboard" : p.id === "shop" ? "/shop" : p.id === "nursery" ? "/breed" : p.id === "lawn" && sel ? `/pet/${sel.id}` : "/adopt");
  const nearbyPet = nearby ? byId.get(nearby) ?? null : null;
  // one line a pet is saying right now, drawn over its head
  const lineFor = (id: string): Line | null => {
    if (wish?.pet === id) return { pet: id, text: wish.text, kind: "mine" };
    if (meeting) {
      if (meeting.lines === null && meeting.a === id) return { pet: id, text: "thinking in the enclave…", kind: "thinking" };
      const l = meeting.lines?.find((x) => x.pet === id); if (l) return { pet: id, text: l.text, kind: meeting.a === id ? "mine" : "crowd" };
      if (meeting.lines?.length === 0 && meeting.note && meeting.a === id) return { pet: id, text: meeting.note, kind: "note" };
      return null;
    }
    if (nod?.pet === id) return { pet: id, text: nod.text, kind: "crowd" };
    if (crowdLine?.pet === id) return { pet: id, text: crowdLine.text, kind: "crowd" };
    return null;
  };
  const potUsd = pot ? money(Number(BigInt(pot.pot) / 10n ** 18n) / 1e6 * (Number(typeof document !== "undefined" ? document.documentElement.dataset.nearUsd : 0) || 0)) : "";
  const feedingRef = useRef<Pet | null>(null);
  feedingRef.current = feeding;
  // stable for the sheet: its effects (focus, the cross-chain status poll) must not restart on each tick
  const closeFeed = useCallback(() => setFeeding(null), []);
  const openFeed = (p: Pet) => { setSheet(false); setFeeding(p); };
  const onFed = useCallback(() => {
    const p = feedingRef.current; if (!p) return;
    setFeeding(null);
    setFresh((m) => new Map(m).set(p.id, { pet: { ...p, mood: "content", kibble: Math.min(8, Math.max(p.kibble, 1) + 2) }, at: Date.now() }));
    later(() => { void refreshPet(p.id); routerRef.current.refresh(); }, 4000);
  }, [later, refreshPet]);

  const myVisitor = wallet.account ? visitors.find((v) => v.account === wallet.account) ?? null : null;
  const openBring = async () => {
    if (!wallet.account) { wallet.connect().catch(() => undefined); return; }
    setBring({ nfts: null, busy: null, err: null });
    try { const d = (await fetch(`/api/town/visitors?nfts=${encodeURIComponent(wallet.account)}`, { cache: "no-store" }).then((r) => r.json())) as { nfts?: Nft[]; error?: string }; setBring({ nfts: d.nfts ?? [], busy: null, err: d.error ?? null }); }
    catch { setBring({ nfts: [], busy: null, err: "Could not read your NFTs" }); }
  };
  const visitorPost = async (body: Record<string, string>) => {
    const token = await walletOwnerToken(wallet.account, wallet.signMessage);
    const r = await fetch("/api/town/visitors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) });
    const d = (await r.json()) as { error?: string; visitor?: Visitor };
    if (!r.ok) throw new Error(d.error ?? "Could not do that");
    return d;
  };
  const bringIn = async (n: Nft) => {
    setBring((b) => b && { ...b, busy: `${n.contract}:${n.tokenId}`, err: null });
    try { const d = await visitorPost({ action: "arrive", contract: n.contract, tokenId: n.tokenId }); await readVisitors(); setBring(null); if (d.visitor) { setVsel(d.visitor.account); chirp("pup", "content"); } }
    catch (e) { setBring((b) => b && { ...b, busy: null, err: e instanceof Error ? e.message : "Could not bring it" }); }
  };
  const leaveTown = async () => { try { await visitorPost({ action: "leave" }); setVsel(null); await readVisitors(); } catch { /* shown next poll */ } };
  const reportVisitor = async (account: string) => { try { await visitorPost({ action: "report", account }); setVisitors((v) => v.filter((x) => x.account !== account)); setVsel(null); } catch (e) { alert(e instanceof Error ? e.message : "Could not report"); } };
  const vcur = vsel ? visitors.find((v) => v.account === vsel) ?? null : null;

  const night = sky.night > 0.5;
  const panel = (
    <div className={`tw-panel ${curPlace ? "tw-panel--place" : ""}`}>
      {curPlace && (
        <div className="tw-place" key={curPlace.id}>
          <button type="button" className="tw-x" onClick={() => { setPlaceId(null); setSheet(false); }} aria-label="Close the place">✕</button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="tw-place__room" src={`/town/places/${curPlace.id}.jpg`} alt="" />
          <div className="tw-place__text">
            <h2 className="tw-place__name"><span aria-hidden="true">{curPlace.icon}</span> {curPlace.name}</h2>
            <p className="small muted">{curPlace.about}</p>
            {arrived === curPlace.id && sel && <span className="tw-here">{sel.name} is here</span>}
            {here(curPlace).length > 0 && (
              <div className="tw-who" aria-label={`Who is at ${place(curPlace)}`}>
                {here(curPlace).slice(0, 8).map((q) => (
                  <button key={q.id} type="button" className={`tw-who__pet ${picked === q.id ? "is-on" : ""}`} onClick={() => pick(q.id)} aria-label={`${q.name}, ${moodWord(q)}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={roomArt(q)} alt="" /><span>{q.name}</span>
                  </button>
                ))}
                {here(curPlace).length > 8 && <span className="small muted">+{here(curPlace).length - 8}</span>}
              </div>
            )}
            {curPlace.id === "lawn" && board && (
              <div className="tw-lawn">
                <div className="tw-fountain">
                  <b>The fountain</b>
                  {board.fountain ? (
                    <>
                      <span className="small">A coin for <b>{board.fountain.name}</b>, asleep {board.fountain.days === 1 ? "1 day" : `${board.fountain.days} days`}: 0.01 NEAR into its bowl, and {sel && selMine ? sel.name : "your pet"} makes a wish.</span>
                      {sel && selMine ? <Button size="sm" variant="secondary" onClick={() => dropCoin(sel.id)} disabled={wishing !== null}>{wishing ?? "Drop a coin · 0.01 NEAR"}</Button> : <span className="small muted">Pick one of your pets to make a wish.</span>}
                      {wishErr && <Strip tone="warn">{wishErr}</Strip>}
                    </>
                  ) : <span className="small muted">Nobody is asleep. The fountain rests.</span>}
                  {board.wishes.length > 0 && <span className="small muted">Latest wish, by {board.wishes[board.wishes.length - 1].name}: “{board.wishes[board.wishes.length - 1].text.slice(0, 120)}”</span>}
                </div>
                {board.duels.length + board.jobs.length + board.listings.length > 0 && (
                  <div className="tw-board">
                    <b>Notice board</b>
                    {board.duels.map((d) => <button key={`d${d.id}`} type="button" className="tw-row" onClick={() => choosePlace("arena")}><span>Duel #{d.id}: {byId.get(d.a)?.name ?? d.a} vs {byId.get(d.b)?.name ?? d.b}</span><span className="muted">{d.status}</span></button>)}
                    {board.jobs.map((j) => <button key={`j${j.id}`} type="button" className="tw-row" onClick={() => choosePlace("workshop")}><span>Job #{j.id}: {j.kind}</span><span className="muted">{j.status}</span></button>)}
                    {board.listings.map((l) => <button key={`l${l.pet}`} type="button" className="tw-row" onClick={() => choosePlace("market")}><span>{byId.get(l.pet)?.name ?? `Pet ${l.pet}`} for sale</span><span className="muted">{(Number(BigInt(l.price) / 10n ** 18n) / 1e6).toFixed(2)} NEAR</span></button>)}
                  </div>
                )}
              </div>
            )}
            {curPlace.id === "shelter" && <span className="small muted">{(() => { const w = pets.filter((q) => q.abandoned).length; const g = pets.filter((q) => isGhost(q) && !q.abandoned).length; return `${w === 0 ? "Nobody waiting tonight" : `${w} waiting`}${g ? ` · ${g} ${g === 1 ? "ghost" : "ghosts"} on the lawn: feed one to bring it back` : ""}`; })()}</span>}
          </div>
        </div>
      )}
      {vcur ? (
        <div className="tw-selpet tw-visitor-panel">
          <button type="button" className="tw-x" onClick={() => setVsel(null)} aria-label="Close">✕</button>
          <div className="tw-selpet__top">
            <span className="tw-stand tw-stand--big">{vcur.media ? <img src={`/api/town/visitor-image?v=${encodeURIComponent(vcur.account)}`} alt="" /> : <i>🖼️</i>}</span>
            <div className="tw-selpet__who">
              <b className="tw-selpet__name">{vcur.title}{vcur.account === wallet.account && <span className="tw-yours">yours</span>}</b>
              <span className="small muted">{vcur.collection} · brought by <a href={`https://nearblocks.io/address/${vcur.account}`} target="_blank" rel="noreferrer">{vcur.account.split(".")[0]}</a></span>
              <span className="small muted">Visiting for the day. Arrived {new Date(vcur.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</span>
            </div>
          </div>
          {vcur.line && <span className="tw-visitor-line">“{vcur.line}”</span>}
          <span className="small muted">A visitor is an NFT from another NEAR collection, checked on chain in its owner's wallet. Its owner can feed any pet here, sponsor a pet's meals or bet on Kibble Odds, like any wallet.</span>
          <div className="tw-actions">
            {vcur.account === wallet.account ? <Button variant="secondary" onClick={leaveTown} className="grow">Leave town</Button> : <Button href={`https://nearblocks.io/nft-token/${vcur.contract}/${encodeURIComponent(vcur.tokenId)}`} variant="secondary" className="grow">See the NFT</Button>}
            {vcur.account !== wallet.account && wallet.account && <button type="button" className="den__link" onClick={() => reportVisitor(vcur.account)}>Report</button>}
          </div>
        </div>
      ) : sel ? (
        <div className="tw-selpet">
          {!curPlace && <button type="button" className="tw-x" onClick={() => { userPicked.current = true; setPicked(null); setPlaceId(null); setSheet(false); }} aria-label="Close">✕</button>}
          <div className="tw-selpet__top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="tw-selpet__img" src={roomArt(sel)} alt="" />
            <div className="tw-selpet__who">
              <b className="tw-selpet__name">{sel.name}{selMine && <span className="tw-yours">yours</span>}</b>
              <span className="small muted">{sel.species} · Level {sel.level}</span>
              <span className="tw-bowl" aria-label={`${sel.kibble} of 8 kibble, ${money(sel.balanceUsd)}`}><i style={{ width: `${(sel.kibble / 8) * 100}%` }} /><em>{sel.kibble}/8 · {money(sel.balanceUsd)}</em></span>
            </div>
            <span className={`tw-mood tw-mood--${moodTone(sel)}`}>{moodWord(sel)}</span>
          </div>
          <span className="small muted">{moodLine(sel)}</span>
          {mine.length > 1 && (
            <div className="tw-mine" aria-label="Your pets">
              {mine.map((p) => (
                <button key={p.id} type="button" className={`tw-mine__pet ${picked === p.id ? "is-on" : ""}`} onClick={() => pick(p.id)} aria-label={`${p.name}, ${whereIs.get(p.id) ? `at the ${whereIs.get(p.id)}` : bodies.current.get(p.id)?.moving ? "walking" : "out and about"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={roomArt(p)} alt="" />
                </button>
              ))}
            </div>
          )}
          {selMine && !curPlace && (
            <div className="tw-send">
              <span className="small muted">Send {sel.name} to</span>
              <div className="tw-chips">{PLACES.map((p) => <button key={p.id} type="button" className="chip" onClick={() => choosePlace(p.id)}>{p.icon} {p.name}</button>)}</div>
            </div>
          )}
          <div className="tw-actions">
            {selMine && nearbyPet && !meeting ? (
              <Button onClick={() => sayHi(sel.id, nearbyPet.id)} className="grow">Say hi to {nearbyPet.name} · 2 thoughts</Button>
            ) : curPlace?.id === "diner" || (!curPlace && !selMine) ? (
              <Button onClick={() => openFeed(sel)} className="grow">Feed {sel.name}{sel.mood === "content" ? "" : " · it's " + moodWord(sel)}</Button>
            ) : curPlace ? (
              <Button href={placeHref(curPlace)} className="grow">{curPlace.id === "arena" && opponentFor(curPlace) ? `Challenge ${opponentFor(curPlace)!.name}` : curPlace.id === "lawn" ? `Say hello to ${sel.name}` : curPlace.cta}</Button>
            ) : (
              <Button href={`/pet/${sel.id}`} className="grow">Open {sel.name}&apos;s page</Button>
            )}
            {selMine && nearbyPet && !meeting && curPlace ? <Button variant="secondary" href={placeHref(curPlace)} className="grow">{curPlace.id === "diner" ? "Feed" : curPlace.cta}</Button>
              : (curPlace?.id === "diner" || (!curPlace && !selMine)) ? <Button variant="secondary" href={`/pet/${sel.id}`} className="grow">Open</Button>
              : curPlace && sel.mood !== "content" && !selMine ? <Button variant="secondary" onClick={() => openFeed(sel)} className="grow">Feed</Button>
              : arrived && curPlace && arrived === curPlace.id ? <a className="kb-btn kb-btn--secondary grow" href={`/api/postcard/${sel.id}?at=${curPlace.id}`} target="_blank" rel="noreferrer">Postcard</a> : null}
          </div>
          <span className="tw-fine">{selMine ? "Walking and nods are free. Saying hi is two thoughts from the bowl; feeding and anything behind a door is a transaction." : "Anyone may feed any pet: one transaction, 2% to Kibble's treasury."}</span>
        </div>
      ) : (
        <div className="tw-selpet tw-selpet--none">
          <span className="small muted">{wallet.account || guest ? "Tap a pet or a place on the map, or call a pet over by name." : "Tap any pet to see it. Adopt one to drive it around."}</span>
          {!(wallet.account || guest) && <Button size="sm" href="/adopt">Adopt a pet</Button>}
        </div>
      )}
    </div>
  );

  return (
    <main className={`tw ${big ? "tw--big" : ""} ${scale < 0.45 ? "tw--tiny" : ""} ${night ? "tw--night" : ""}`}>
      <div className="tw-frame" ref={frameRef} style={{ "--kb-night": sky.night, "--kb-dusk": sky.dusk, "--kb-evening": sky.evening, "--boost": boost } as CSSProperties}>
        <div
          ref={sceneRef}
          className="tw-scene"
          role="application"
          aria-label="Kibble Town. Arrow keys move your selected pet; click the ground to send it somewhere, or a building to go there."
          tabIndex={0}
          onKeyDown={(e) => { interacted.current = true; onKey(e, true); }}
          onKeyUp={(e) => onKey(e, false)}
          onBlur={() => keys.current.clear()}
          onPointerDown={onDown}
          onPointerUp={onGround}
          style={{ width: W * scale, height: H * scale }}
        >
          <div className="tw-world" style={{ transform: `scale(${scale})` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="tw-map" src="/town/map.webp" srcSet="/town/map.webp 1376w, /town/map@2x.webp 2752w" sizes="1376px" alt="" draggable={false} />
            {/* the same village at golden hour, lanterns lit: fades in through the evening */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="tw-map tw-map--evening" src="/town/map-evening.webp" alt="" draggable={false} loading="lazy" />
            {PLACES.filter(solid).map((p) => (
              <button
                key={p.id}
                type="button"
                className={`tw-building ${placeId === p.id ? "is-on" : ""}`}
                style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => choosePlace(p.id)}
                aria-label={`${p.name}. ${here(p).length === 1 ? "1 pet" : `${here(p).length} pets`} here.`}
              >
                <span className="tw-sign" style={{ left: p.door.x - p.x, top: p.door.y - p.y - 40 }}><span aria-hidden="true">{p.icon}</span> {p.name}{here(p).length ? <span className="tw-sign__n">{here(p).length}</span> : null}</span>
              </button>
            ))}
            <span className="tw-sign tw-sign--lawn" aria-hidden="true" style={{ left: 690, top: 292 }}>🌿 Lawn{here(placeById("lawn")!).length ? <span className="tw-sign__n">{here(placeById("lawn")!).length}</span> : null}</span>
            <Alive night={night} />
            <div className="tw-sky" aria-hidden="true" />
            <div className="tw-dusk" aria-hidden="true" />
            {LAMPS.map((l) => <span key={`${l.x}-${l.y}`} className="tw-lamp" aria-hidden="true" style={{ left: l.x, top: l.y }} />)}
            <span className="tw-steam" aria-hidden="true" style={{ left: 352, top: 104 }}><i /><i /><i /></span>
            {pets.map((pet) => {
              const isMine = mineIds.has(pet.id), on = picked === pet.id;
              const line = lineFor(pet.id);
              return (
                <div
                  key={pet.id}
                  ref={(el) => { if (el) els.current.set(pet.id, el); else els.current.delete(pet.id); }}
                  className={`tw-pet ${on ? "tw-pet--on" : ""} ${isMine ? "tw-pet--mine" : ""} ${isGhost(pet) ? "tw-pet--ghost" : ""} ${pet.mood === "asleep" ? "tw-pet--asleep" : ""} ${on && locating ? "tw-pet--locate" : ""}`}
                  style={{ transform: `translate3d(${bodies.current.get(pet.id)?.x ?? 0}px,${bodies.current.get(pet.id)?.y ?? 0}px,0)` }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {line && <span className={`tw-bubble tw-bubble--${line.kind}`} role={line.kind === "mine" ? "status" : undefined}>{line.text}</span>}
                  {pot?.winner === pet.id && <span className="tw-pot" aria-live="polite">+{potUsd} pot</span>}
                  <button type="button" className="tw-pet__hit" onClick={() => { if (pet.mood !== "asleep") chirp(pet.species, pet.mood); pick(pet.id); }} aria-label={`${pet.name}, ${moodWord(pet)}${isMine ? ", yours" : ""}`}>
                    <span className="tw-pet__ring" aria-hidden="true" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="tw-pet__img" src={roomArt(pet)} alt="" width={SPRITE} height={SPRITE} draggable={false} loading="lazy" />
                  </button>
                  <span className="tw-tag"><i className={`tw-dot tw-dot--${moodTone(pet)}`} />{pet.name}{isMine && <em>yours</em>}{newcomers.has(pet.id) && <em className="tw-new">just adopted</em>}</span>
                </div>
              );
            })}
            {visitors.slice(0, 18).map((v, i) => {
              const x = 250 + (i % 9) * 108 + (i >= 9 ? 54 : 0), y = i >= 9 ? 572 : 618;
              return (
                <div key={v.account} className={`tw-visitor ${vsel === v.account ? "is-on" : ""}`} style={{ left: x, top: y, animationDelay: `${(i % 5) * 0.6}s` }} onPointerDown={(e) => e.stopPropagation()}>
                  {vsel === v.account && v.line && <span className="tw-bubble tw-bubble--crowd">{v.line}</span>}
                  <button type="button" className="tw-stand" onClick={() => { setVsel(v.account); setSheet(window.innerWidth < 900); }} aria-label={`${v.title}, a visitor from ${v.collection}`}>
                    {v.media ? <img src={`/api/town/visitor-image?v=${encodeURIComponent(v.account)}`} alt="" loading="lazy" /> : <i>🖼️</i>}
                  </button>
                  <span className="tw-tag"><i className="tw-dot tw-dot--visitor" />{v.title}<em>visitor</em></span>
                </div>
              );
            })}
            {wishing && <span className="tw-ripple" aria-hidden="true" style={{ left: FOUNTAIN.x, top: FOUNTAIN.y }} />}
          </div>
        </div>

        <button type="button" className={`tw-pill tw-clock ${dayDemo !== null ? "is-demo" : ""}`} onClick={() => setDayDemo((d) => (d === null ? Date.now() : null))} aria-label={dayDemo !== null ? "Stop the day demo" : "Play a whole day in one minute"} title={dayDemo !== null ? "Back to real time" : "Play a whole day in one minute"}>
          <span aria-hidden="true">{sky.night > 0.7 ? "🌙" : sky.evening > 0.4 ? "🌇" : "☀️"}</span>{sky.word} · {sky.time}<span className="tw-clock__n">{hungry ? `${hungry} need food` : `${pets.length} out`}</span><span className="tw-clock__hint">{dayDemo !== null ? "stop" : "play a day"}</span>
        </button>
        <div className="tw-tools">
          {mine.length > 0 && <button type="button" className="tw-pill" onClick={locate}>📍 Find my pet</button>}
          <button type="button" className="tw-pill" onClick={() => setFindOpen((o) => !o)} aria-expanded={findOpen} aria-controls="tw-find">🔎 Call a pet</button>
          {!myVisitor && <button type="button" className="tw-pill" onClick={() => void openBring()} aria-expanded={!!bring} aria-controls="tw-bring">⛵ Bring an NFT</button>}
          <button type="button" className="tw-pill" onClick={toggleBig} aria-pressed={big}>{big ? "Whole map" : "Closer"}</button>
          {canFull && <button type="button" className="tw-pill tw-pill--full" onClick={goFull}>Fullscreen</button>}
        </div>
        {bring && (
          <div id="tw-bring" className="tw-find tw-bring" role="dialog" aria-label="Bring an NFT into town">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}><b>Bring an NFT into town</b><button type="button" className="tw-x" style={{ position: "static" }} onClick={() => setBring(null)} aria-label="Close">✕</button></div>
            <span className="small muted">An NFT from a listed NEAR collection steps off the boat and stands on the boardwalk for a day, in your name. One at a time.</span>
            {bring.nfts === null ? <span className="small muted">Reading your wallet…</span>
              : bring.nfts.length === 0 ? <span className="small muted">No NFTs from the listed collections in {wallet.account}. The list grows: ask for a collection on X.</span>
              : <div className="tw-bring__grid">{bring.nfts.map((n) => <button key={`${n.contract}:${n.tokenId}`} type="button" className="tw-bring__nft" disabled={bring.busy !== null} onClick={() => void bringIn(n)}>{n.media ? <img src={n.media} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <i>🖼️</i>}<b>{n.title}</b><span>{n.collection}</span>{bring.busy === `${n.contract}:${n.tokenId}` && <em>Boarding…</em>}</button>)}</div>}
            {bring.err && <span className="small" style={{ color: "var(--coral)" }}>{bring.err}</span>}
          </div>
        )}
        {findOpen && (
          <form id="tw-find" className="tw-find" onSubmit={(e) => { e.preventDefault(); void findPet(); }}>
            <label htmlFor="findpet" className="small">{census > pets.length ? `${pets.length} of ${census} pets are out now; call any pet over by name or number.` : "Every pet is here. Call one over by name or number."}</label>
            <div className="tw-find__row">
              <input id="findpet" className="input" placeholder="Name or number" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={24} />
              <Button size="sm" type="submit">Find</Button>
            </div>
            {finding && <span className="small muted" aria-live="polite">{finding}</span>}
          </form>
        )}
        <div className="sr-only" aria-live="polite">{pot ? `${byId.get(pot.winner)?.name ?? "A pet"} won the pot` : wish ? `${byId.get(wish.pet)?.name ?? "Your pet"} wished: ${wish.text}` : arrived && sel ? `${sel.name} arrived at the ${arrived}` : ""}</div>
        <div className="tw-panelwrap tw-panelwrap--desk">{panel}</div>
        {feeding && <FeedSheet petId={feeding.id} petName={feeding.name} onClose={closeFeed} onFed={onFed} />}
      </div>

      {/* phones: the places as cards to swipe, the panel as a sheet */}
      <div className="tw-places" aria-label="Places in town">
        {PLACES.map((p) => (
          <button key={p.id} type="button" className={`tw-placecard ${placeId === p.id ? "is-on" : ""}`} onClick={() => choosePlace(p.id)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/town/places/${p.id}.jpg`} alt="" loading="lazy" />
            <span><span aria-hidden="true">{p.icon}</span> {p.name}</span>
            <small>{here(p).length ? `${here(p).length} here` : "quiet"}</small>
          </button>
        ))}
      </div>
      <div className={`tw-panelwrap tw-panelwrap--phone ${sheet && curPlace ? "is-sheet" : ""}`}>
        {sheet && curPlace && <button type="button" className="tw-scrim" aria-label="Close" onClick={() => { setSheet(false); setPlaceId(null); }} />}
        {panel}
      </div>

    </main>
  );
}
