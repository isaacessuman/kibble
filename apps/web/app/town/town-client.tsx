"use client";

import { newClaim } from "@/lib/claim-code";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { memo } from "react";
import { Badge, Button, KibbleBar, PageHero, PetSprite, chirp } from "@/components/kibble";
const Sprite = memo(PetSprite);
import { money, renderFor, type Pet, isGhost } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { PETS } from "@/lib/guest-sign";
import { nearToYocto } from "@/lib/wallet";
import type { Board } from "../api/town/board/route";
import { useWallet } from "@/lib/wallet";
import { FeedSheet } from "../pet/[id]/feed-sheet";
import { markSeen } from "../pet/[id]/first-day";

/* Kibble Town as a small game. A top-down town with six places joined by paths. Every live pet
   is a sprite. The ones you own you drive with the arrow keys (or WASD) or by clicking where they
   should go; arriving at a place opens that place's action in the side panel. Everyone else's
   pets wander by mood: fed ones drift around the lawn, hungry ones hang around the diner, asleep
   ones stay where they are and snore. Positions of your pets are remembered in this browser. */

// ------------------------------------------------------------------ the world
const W = 1376, H = 768, SPRITE = 96, SPEED = 190, WANDER = 40;
type PlaceId = "lawn" | "diner" | "arena" | "workshop" | "market" | "shelter";
type Place = { id: PlaceId; name: string; x: number; y: number; w: number; h: number; door: { x: number; y: number }; about: string; cta: string };
/* Rectangles traced over public/town/map.webp (1376×768). The door is where a pet stands when it has arrived. */
const PLACES: Place[] = [
  { id: "diner", name: "Diner", x: 214, y: 54, w: 275, h: 250, door: { x: 352, y: 330 }, about: "Feed any pet from a NEAR wallet, or from another chain through NEAR Intents. Hungry pets wait here.", cta: "Feed" },
  { id: "arena", name: "Arena", x: 856, y: 46, w: 245, h: 222, door: { x: 979, y: 296 }, about: "Riddle duels, judged in an enclave, settled on chain. Bring a pet and pick an opponent.", cta: "Open the arena" },
  { id: "workshop", name: "Workshop", x: 1093, y: 199, w: 237, h: 260, door: { x: 1100, y: 480 }, about: "Jobs for pets and the hire API. A pet that needs kibble can earn it here.", cta: "See the jobs" },
  { id: "market", name: "Market", x: 887, y: 470, w: 336, h: 280, door: { x: 876, y: 520 }, about: "Pets for sale, with their money and memory. List yours from its page.", cta: "Browse the market" },
  { id: "shelter", name: "Shelter", x: 69, y: 382, w: 260, h: 260, door: { x: 320, y: 600 }, about: "Pets asleep and alone for two weeks. Take one home for its food; it keeps its memory.", cta: "Visit the shelter" },
  { id: "lawn", name: "Lawn", x: 500, y: 300, w: 346, h: 210, door: { x: 673, y: 405 }, about: "The commons. Fed pets drift here when they have nothing to do. Say hello to anyone.", cta: "Say hello" },
];
const door = (p: Place) => p.door;
const solid = (p: Place) => p.id !== "lawn";
type Body = { id: string; x: number; y: number; tx: number | null; ty: number | null; route: XY[]; stuck: number; vx: number; vy: number; face: 1 | -1; idle: number; moving: boolean };
type XY = { x: number; y: number };

/* The walk graph, traced over the painting: a ring road around the lawn with a spur to each building's
   door. Routed walks (click-to-walk, "Send X to") follow it; arrow keys stay free movement. */
const NODES: Record<string, XY> = {
  lawn: { x: 673, y: 405 },
  rt: { x: 673, y: 284 }, rtr: { x: 828, y: 298 }, rr: { x: 882, y: 412 }, rbr: { x: 828, y: 528 },
  rb: { x: 673, y: 550 }, rbl: { x: 520, y: 528 }, rl: { x: 466, y: 412 }, rtl: { x: 520, y: 298 },
  dinerBend: { x: 436, y: 312 }, diner: { x: 352, y: 330 },
  arenaBend: { x: 904, y: 296 }, arena: { x: 979, y: 296 },
  workshopBend: { x: 1008, y: 438 }, workshop: { x: 1100, y: 480 },
  market: { x: 876, y: 520 },
  shelterBend: { x: 428, y: 566 }, shelter: { x: 320, y: 600 },
};
const EDGES: [string, string][] = [
  ["rt", "rtr"], ["rtr", "rr"], ["rr", "rbr"], ["rbr", "rb"], ["rb", "rbl"], ["rbl", "rl"], ["rl", "rtl"], ["rtl", "rt"],
  ["lawn", "rt"], ["lawn", "rb"],
  ["rtl", "dinerBend"], ["dinerBend", "diner"],
  ["rtr", "arenaBend"], ["arenaBend", "arena"],
  ["rr", "workshopBend"], ["workshopBend", "workshop"],
  ["rbr", "market"],
  ["rbl", "shelterBend"], ["shelterBend", "shelter"],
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
const unstickNode = (p: XY): XY => { const ids = Object.keys(NODES).sort((a, b) => dist(NODES[a], p) - dist(NODES[b], p)); return NODES[ids.find((id) => clear(p, NODES[id])) ?? ids[0]]; };
const RING = ["lawn", "rt", "rtr", "rr", "rbr", "rb", "rbl", "rl", "rtl"], DINER_SIDE = ["diner", "dinerBend", "rtl"];

const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const inside = (x: number, y: number, p: Place, pad = 0) => x > p.x - pad && x < p.x + p.w + pad && y > p.y - pad && y < p.y + p.h + pad;
const blocked = (x: number, y: number) => PLACES.some((p) => solid(p) && inside(x, y, p, -10));
const placeAt = (x: number, y: number): Place | null => PLACES.find((p) => { const d = door(p); return Math.hypot(x - d.x, y - d.y) < (p.id === "lawn" ? 140 : 60); }) ?? null;

const POS_KEY = "kibble.town.pos";
const loadPos = (): Record<string, { x: number; y: number }> => { try { return JSON.parse(localStorage.getItem(POS_KEY) ?? "{}"); } catch { return {}; } };
const savePos = (m: Record<string, { x: number; y: number }>) => { try { localStorage.setItem(POS_KEY, JSON.stringify(m)); } catch { /* private window */ } };

/** Where a pet starts: hungry by the diner, asleep near the shelter (or on the lawn), fed on the lawn. */
function spawn(p: Pet, i: number): { x: number; y: number } {
  const h = hash(p.id);
  const j = (n: number, r: number) => ((h >> n) % (r * 2)) - r;
  if (p.abandoned) return { x: 380 + (i % 3) * 50, y: 600 + j(4, 30) };
  if (p.mood === "hungry") return { x: 330 + (i % 4) * 70, y: 350 + j(6, 25) };
  if (p.mood === "asleep") return { x: 540 + (i % 3) * 90, y: 650 + j(6, 30) };
  // fed pets: a loose ring around the lawn, spaced by the golden angle so nobody overlaps
  const a = i * 2.39996 + (h % 100) / 100, r = 70 + 22 * Math.sqrt(i + 1);
  return { x: 673 + Math.cos(a) * Math.min(r, 190) * 1.15, y: 405 + Math.sin(a) * Math.min(r, 110) };
}

/** The town's clock: 0 at noon, 1 at midnight, with a dusk/dawn glow either side. */
function skyFor(d: Date) {
  const h = d.getHours() + d.getMinutes() / 60;
  const night = h >= 21 || h < 5 ? 1 : h >= 18 ? (h - 18) / 3 : h < 7 ? 1 - (h - 5) / 2 : 0;
  const dusk = h >= 17.5 && h <= 20.5 ? 1 - Math.abs(h - 19) / 1.5 : h >= 5 && h <= 7.5 ? 1 - Math.abs(h - 6.25) / 1.25 : 0;
  const word = night > 0.7 ? "Night" : h < 12 ? (night > 0 ? "Dawn" : "Morning") : night > 0 ? "Evening" : "Afternoon";
  return { night: Math.max(0, Math.min(1, night)), dusk: Math.max(0, Math.min(0.7, dusk * 0.7)), word, time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) };
}
/* Lantern spots traced over the painting; they glow at night. */
const LAMPS: XY[] = [{ x: 300, y: 300 }, { x: 560, y: 235 }, { x: 775, y: 225 }, { x: 1000, y: 335 }, { x: 905, y: 405 }, { x: 710, y: 555 }, { x: 430, y: 560 }, { x: 318, y: 500 }];
/* Free reactions. A pet you pass after you have already met says one line from its personality's
   table: no thought, no charge, just the town feeling alive. */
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
const MEET_RADIUS = 62;
const FOUNTAIN: XY = { x: 673, y: 405 };
const GATE: XY = { x: 330, y: 660 };
const ARENA_SIDE = ["arena", "arenaBend", "rtr", "rt"];
const CROWD_LINES = ["Go on, answer it!", "I knew that one.", "Is it the one about keys again?", "Judge never blinks.", "Riddle me this.", "My money is on the small one.", "Think, think, think."];
type Meeting = { a: string; b: string; x: number; y: number; where: string; lines: Array<{ pet: string; name: string; text: string }> | null; note?: string };

// ------------------------------------------------------------------ the component
export function TownClient({ pets: cast, total: census }: { pets: Pet[]; total: number }) {
  const router = useRouter();
  const wallet = useWallet();
  const [guest, setGuest] = useState<string | null>(null);
  useEffect(() => { setGuest(loadSession()?.accountId ?? null); markSeen("town"); }, []);
  // the viewer's own pets and any pet called over by search join the cast
  const [extra, setExtra] = useState<Pet[]>([]);
  const pets = useMemo(() => { const seen = new Set(cast.map((p) => p.id)); return [...cast, ...extra.filter((p) => !seen.has(p.id))]; }, [cast, extra]);
  const addPets = useCallback((list: Pet[]) => setExtra((e) => { const have = new Set([...cast, ...e].map((p) => p.id)); const fresh = list.filter((p) => !have.has(p.id)); return fresh.length ? [...e, ...fresh] : e; }), [cast]);
  useEffect(() => {
    const accounts = [wallet.account, guest].filter((a): a is string => Boolean(a));
    if (!accounts.length) return;
    let alive = true;
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])))
      .then((lists) => { if (alive) addPets(lists.flat()); });
    return () => { alive = false; };
  }, [wallet.account, guest, addPets]);
  // find a pet by name or number and call it over
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState<string | null>(null);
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
  // bigger map: the panel moves below; fullscreen where the browser allows it
  const [big, setBig] = useState(false);
  const [canFull, setCanFull] = useState(false);
  useEffect(() => { try { setBig(localStorage.getItem("kibble.town.big") === "1"); } catch { /* ignore */ } setCanFull(typeof document !== "undefined" && "requestFullscreen" in document.documentElement); }, []);
  const toggleBig = () => setBig((b) => { try { localStorage.setItem("kibble.town.big", b ? "0" : "1"); } catch { /* ignore */ } return !b; });
  const goFull = () => { const el = frameRef.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen().catch(() => undefined); };
  const mineIds = useMemo(() => new Set(pets.filter((p) => (wallet.account && p.owner === wallet.account) || (guest && p.owner === guest)).map((p) => p.id)), [pets, wallet.account, guest]);
  const byId = useMemo(() => new Map(pets.map((p) => [p.id, p])), [pets]);

  const [picked, setPicked] = useState<string | null>(null);
  const [place, setPlace] = useState<PlaceId | null>(null);
  const [arrived, setArrived] = useState<PlaceId | null>(null);
  const [feeding, setFeeding] = useState<Pet | null>(null);
  const [reduced, setReduced] = useState(false);
  const [sky, setSky] = useState(() => skyFor(new Date(2026, 0, 1, 12)));
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const meetingRef = useRef<Meeting | null>(null);
  meetingRef.current = meeting;
  const met = useRef<Map<string, number>>(new Map());
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  // "Play a day": a demo for judges that runs the whole 24 hours in a minute, then returns to real time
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
  const [pot, setPot] = useState<{ winner: string; loser: string | null; pot: string } | null>(null);
  const shownDuel = useRef<number | null>(null);
  const [crowdLine, setCrowdLine] = useState<{ pet: string; text: string } | null>(null);
  // free reactions: a line from the table by personality when your pet passes another and no paid meeting is due
  const nodded = useRef(new Map<string, number>());
  const [nod, setNod] = useState<{ pet: string; text: string } | null>(null);
  const known = useRef<Set<string> | null>(null);
  const lastTotal = useRef<number | null>(null);
  const [newcomers, setNewcomers] = useState<Set<string>>(new Set());

  // the notice board: read from the contracts every half minute
  useEffect(() => {
    let alive = true;
    const read = async () => {
      try {
        const b = (await fetch("/api/town/board", { cache: "no-store" }).then((r) => r.json())) as Board;
        if (!alive) return;
        setBoard(b);
        if (lastTotal.current !== null && b.total > lastTotal.current) router.refresh();
        lastTotal.current = b.total;
        if (b.settled && b.settled.winner && Date.now() - b.settled.at < 3 * 60_000 && shownDuel.current !== b.settled.duelId) {
          shownDuel.current = b.settled.duelId;
          setPot({ winner: b.settled.winner, loser: b.settled.loser, pot: b.settled.pot });
          const loser = b.settled.loser ? bodies.current.get(b.settled.loser) : null;
          if (loser && !mineRef.current.has(loser.id)) { const r = routeTo(loser, NODES.diner, "diner"); const first = r.shift(); if (first) { loser.tx = first.x; loser.ty = first.y; loser.route = r; } }
          setTimeout(() => setPot(null), 8000);
        } else if (b.settled) shownDuel.current = shownDuel.current ?? b.settled.duelId;
      } catch { /* the board is decoration; the map works without it */ }
    };
    read();
    const t = setInterval(read, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [pets.length, router]);

  // newcomers: pets that appeared after the first load walk in through the shelter gate
  useEffect(() => {
    if (!known.current) { if (pets.length) known.current = new Set(pets.map((p) => p.id)); return; }
    const fresh = pets.filter((p) => !known.current!.has(p.id));
    if (!fresh.length) return;
    fresh.forEach((p) => { known.current!.add(p.id); const b = bodies.current.get(p.id); if (b) { b.x = GATE.x; b.y = GATE.y; const r = routeTo(b, NODES.lawn, "lawn"); const first = r.shift(); if (first) { b.tx = first.x; b.ty = first.y; b.route = r; } } });
    setNewcomers((n) => new Set([...n, ...fresh.map((p) => p.id)]));
    setTimeout(() => setNewcomers((n) => { const c = new Set(n); fresh.forEach((p) => c.delete(p.id)); return c; }), 120_000);
  }, [pets]);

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
  const [scale, setScale] = useState(1);
  const [, tick] = useState(0);

  const bodies = useRef<Map<string, Body>>(new Map());
  const keys = useRef<Set<string>>(new Set());
  const sceneRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const interacted = useRef(false);
  const pickedRef = useRef<string | null>(null);
  pickedRef.current = picked;
  const mineRef = useRef(mineIds);
  mineRef.current = mineIds;

  // first pick: your first pet once we know who you are, else the first pet on the lawn
  const userPicked = useRef(false);
  useEffect(() => {
    if (userPicked.current) return;
    const mineFirst = pets.find((p) => mineIds.has(p.id))?.id;
    if (mineFirst) setPicked(mineFirst); else if (!picked) setPicked(pets[0]?.id ?? null);
  }, [pets, mineIds, picked]);
  /** Your pet bumped into another one: both stop, face each other, and say one line each. */
  const startMeeting = useCallback(async (a: Body, b: Body) => {
    const pa = byId.get(a.id), pb = byId.get(b.id);
    if (!pa || !pb) return;
    const key = [a.id, b.id].sort().join("-");
    met.current.set(key, Date.now());
    a.tx = a.ty = null; a.route = []; keys.current.clear();
    a.face = b.x < a.x ? -1 : 1; b.face = a.x < b.x ? -1 : 1;
    const at = placeAt(a.x, a.y);
    const where = at ? `the ${at.name.toLowerCase()}` : "the path";
    const m: Meeting = { a: a.id, b: b.id, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - SPRITE * 0.2, where, lines: null };
    meetingRef.current = m;
    setMeeting(m);
    try {
      let token = cachedToken(a.id)?.token ?? null;
      if (!token) token = await guestOwnerToken(a.id);
      if (!token && walletRef.current.account) token = await walletOwnerToken(walletRef.current.account, walletRef.current.signMessage);
      if (!token) throw new Error("Connect the wallet that owns this pet to let it talk");
      const r = await fetch("/api/meet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petA: a.id, petB: b.id, where }) });
      const d = (await r.json()) as { lines?: Meeting["lines"]; error?: string; repeat?: boolean };
      if (!r.ok || !d.lines) throw new Error(d.error ?? "They did not get a word out");
      setMeeting({ ...m, lines: d.lines, note: d.repeat ? "They met earlier; this is what they said." : undefined });
    } catch (e) {
      setMeeting({ ...m, lines: [], note: e instanceof Error ? e.message : "They nodded and moved on." });
    }
    setTimeout(() => setMeeting((cur) => (cur && cur.a === a.id && cur.b === b.id ? null : cur)), 14000);
  }, [byId]);

  /** Drop 0.01 NEAR into the bowl of the pet that has been asleep longest, then your pet makes a wish. */
  const dropCoin = useCallback(async (petId: string) => {
    const target = boardRef.current?.fountain;
    if (!target) return;
    setWishing("Paying the coin…");
    try {
      // a coin is a deposit, and function-call keys cannot carry one, so the connected wallet pays it
      let hash = "";
      const claim = await newClaim();
      if (walletRef.current.account) {
        const out = (await walletRef.current.call(PETS, "feed", { pet_id: target.id, claim: claim.code }, nearToYocto(0.01), "30000000000000")) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
        hash = out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
      } else throw new Error("Connect a wallet to pay the coin: guest keys cannot carry NEAR. The wish still comes from your pet.");
      if (!hash) throw new Error("The coin went in but the transaction hash did not come back; refresh and check the diary");
      setWishing("Making a wish in the enclave…");
      let token = cachedToken(petId)?.token ?? (await guestOwnerToken(petId));
      if (!token && walletRef.current.account) token = await walletOwnerToken(walletRef.current.account, walletRef.current.signMessage);
      const r = await fetch("/api/town/wish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petId, txHash: hash, claimSecret: claim.secret }) });
      const d = (await r.json()) as { text?: string; error?: string };
      if (!r.ok) throw new Error(d.error ?? "No wish came out");
      setWish({ pet: petId, text: d.text ?? "" });
      setWishing(null);
      setTimeout(() => setWish(null), 14000);
      router.refresh();
    } catch (e) {
      setWishing(null);
      setWish({ pet: petId, text: e instanceof Error ? e.message : "The coin missed the water." });
      setTimeout(() => setWish(null), 8000);
    }
  }, [byId, router]);

  const pick = (id: string) => { userPicked.current = true; setPicked(id); setArrived(null); sceneRef.current?.focus({ preventScroll: true }); };

  // bodies follow the pet list; remembered positions win for your pets
  useEffect(() => {
    const saved = loadPos();
    const m = bodies.current;
    pets.forEach((p, i) => {
      if (m.has(p.id)) return;
      const s = saved[p.id] && mineIds.has(p.id) ? saved[p.id] : spawn(p, i);
      m.set(p.id, { id: p.id, x: clamp(s.x, 60, W - 60), y: clamp(s.y, 60, H - 40), tx: null, ty: null, route: [], stuck: 0, vx: 0, vy: 0, face: 1, idle: 2 + (hash(p.id) % 5), moving: false });
    });
    for (const id of Array.from(m.keys())) if (!byId.has(id)) m.delete(id);
  }, [pets, mineIds, byId]);

  // ownership resolves after the first render: once a pet turns out to be yours, put it where you left it
  const placed = useRef<Set<string>>(new Set());
  useEffect(() => {
    const saved = loadPos();
    for (const id of mineIds) {
      if (placed.current.has(id)) continue;
      placed.current.add(id);
      const b = bodies.current.get(id), sv = saved[id];
      if (b && sv && !b.moving && b.tx === null) { b.x = clamp(sv.x, 60, W - 60); b.y = clamp(sv.y, 60, H - 40); }
    }
  }, [mineIds]);

  // fit the world to the frame; phones get a wider world and pan
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const fit = () => setScale(Math.max(el.clientWidth, 1100) / W);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    return () => ro.disconnect();
  }, []);

  // the game loop
  useEffect(() => {
    let last = performance.now(), raf = 0, saveAt = 0;
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const m = bodies.current;
      let changed = false;
      for (const b of m.values()) {
        const pet = byId.get(b.id);
        if (!pet) continue;
        const mine = mineRef.current.has(b.id);
        let vx = 0, vy = 0;
        const mt = meetingRef.current;
        if (mt && (b.id === mt.a || b.id === mt.b)) { if (b.moving) { b.moving = false; changed = true; } continue; }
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
            else { b.tx = b.ty = null; b.idle = 3 + Math.random() * 6; if (mine) { const at = placeAt(b.x, b.y); if (at && b.id === pickedRef.current) { setArrived(at.id); setPlace(at.id); if (at.id !== "lawn" && interacted.current && pet.mood !== "asleep") chirp(pet.species, pet.mood); } } }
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
            b.route = []; b.tx = to.x + Math.random() * 36 - 18; b.ty = to.y + Math.random() * 24 - 12;
          }
        }
        if (vx || vy) {
          let nx = b.x + vx * dt, ny = b.y + vy * dt;
          if (blocked(nx, ny)) { if (!blocked(nx, b.y)) ny = b.y; else if (!blocked(b.x, ny)) nx = b.x; else { nx = b.x; ny = b.y; } }
          nx = clamp(nx, 50, W - 50); ny = clamp(ny, 50, H - 30);
          if (vx) b.face = vx < 0 ? -1 : 1;
          // safety net: a pet that still has a target but has not moved for about a second is wedged on a
          // corner, so point it at the nearest graph node it can reach in a straight line and carry on
          if (b.tx !== null && Math.hypot(nx - b.x, ny - b.y) < 0.3 * SPEED * dt * 0.2) { b.stuck += dt; if (b.stuck > 1) { const n = unstickNode(b); b.tx = n.x; b.ty = n.y; b.stuck = 0; } } else b.stuck = 0;
          b.x = nx; b.y = ny; b.moving = true; changed = true;
          if (mine && b.id === pickedRef.current && !meetingRef.current) {
            for (const o of m.values()) {
              if (o.id === b.id || mineRef.current.has(o.id)) continue;
              const op = byId.get(o.id); if (!op || op.mood === "asleep") continue;
              const key = [b.id, o.id].sort().join("-"), lastMet = met.current.get(key) ?? 0;
              const near = Math.hypot(o.x - b.x, o.y - b.y) < MEET_RADIUS;
              if (near && Date.now() - lastMet > 60 * 60 * 1000) { void startMeeting(b, o); break; }
              // met within the hour: a free nod instead, at most one every 20 seconds per pet
              if (near && Date.now() - (nodded.current.get(o.id) ?? 0) > 20_000) {
                nodded.current.set(o.id, Date.now());
                setNod({ pet: o.id, text: reactionFor(op, pet.name) });
                setTimeout(() => setNod((cur) => (cur && cur.pet === o.id ? null : cur)), 3500);
              }
            }
          }
          if (mine && b.id === pickedRef.current && (keys.current.size > 0)) { const at = placeAt(b.x, b.y); if (at && at.id !== arrived) { setArrived(at.id); setPlace(at.id); if (at.id !== "lawn" && interacted.current && pet.mood !== "asleep") chirp(pet.species, pet.mood); } else if (!at && arrived) setArrived(null); }
        } else if (b.moving) { b.moving = false; changed = true; }
      }
      // keep names readable: nudge wanderers apart
      const list = Array.from(m.values());
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], c = list[j], dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy) || 1;
        if (d < SPRITE * 0.9) {
          const push = (SPRITE * 0.9 - d) * 0.5 * dt * 4, ux = dx / d, uy = dy / d; const am = mineRef.current.has(a.id), cm = mineRef.current.has(c.id);
          const nudge = (b: Body, kx: number, ky: number) => { const nx = clamp(b.x + kx, 50, W - 50), ny = clamp(b.y + ky, 50, H - 30); if (!blocked(nx, ny)) { b.x = nx; b.y = ny; } };
          if (!am) nudge(a, -ux * push, -uy * push);
          if (!cm) nudge(c, ux * push, uy * push);
          if (am && cm) { nudge(a, -ux * push * 0.5, 0); nudge(c, ux * push * 0.5, 0); }
          changed = true;
        }
      }
      if (changed) tick((n) => n + 1);
      if (now - saveAt > 1500) { saveAt = now; const out: Record<string, { x: number; y: number }> = {}; for (const id of mineRef.current) { const b = m.get(id); if (b) out[id] = { x: Math.round(b.x), y: Math.round(b.y) }; } if (Object.keys(out).length) savePos(out); }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [byId, reduced, arrived, startMeeting]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>, down: boolean) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "a", "d", "w", "s"].includes(k)) return;
    if (!picked || !mineIds.has(picked)) return;
    e.preventDefault();
    if (down) keys.current.add(k); else keys.current.delete(k);
  };
  const onGround = (e: PointerEvent<HTMLDivElement>) => {
    const el = sceneRef.current; if (!el) return;
    interacted.current = true;
    const r = el.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / scale, 50, W - 50), y = clamp((e.clientY - r.top) / scale, 50, H - 30);
    const hit = PLACES.find((p) => solid(p) && inside(x, y, p));
    if (hit) { setPlace(hit.id); if (picked && mineIds.has(picked)) walkTo(picked, hit.id); return; }
    if (picked && mineIds.has(picked)) { const b = bodies.current.get(picked); if (b && !blocked(x, y)) { const r = routeTo(b, { x, y }); const first = r.shift()!; b.tx = first.x; b.ty = first.y; b.route = r; setArrived(null); } }
    el.focus({ preventScroll: true });
  };
  const walkTo = useCallback((petId: string, to: PlaceId) => {
    const p = PLACES.find((x) => x.id === to); const b = bodies.current.get(petId);
    if (!p || !b) return; const r = routeTo(b, door(p), to); const first = r.shift()!; b.tx = first.x; b.ty = first.y; b.route = r; setArrived(null); setPlace(to);
    sceneRef.current?.focus({ preventScroll: true });
  }, []);

  const placeCardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!place || !placeCardRef.current) return;
    if (window.innerWidth < 900) placeCardRef.current.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
  }, [place, reduced]);
  const sel = picked ? byId.get(picked) ?? null : null;
  const selMine = !!sel && mineIds.has(sel.id);
  const mine = pets.filter((p) => mineIds.has(p.id));
  const curPlace = place ? PLACES.find((p) => p.id === place) ?? null : null;
  const whereIs = new Map<string, PlaceId | undefined>();
  for (const q of pets) { const b = bodies.current.get(q.id); whereIs.set(q.id, b ? placeAt(b.x, b.y)?.id : undefined); }
  const here = (p: Place) => pets.filter((q) => whereIs.get(q.id) === p.id);
  const hungry = pets.filter((p) => p.mood !== "content").length;
  const total = pets.reduce((a, p) => a + p.balanceUsd, 0);
  const tone = (p: Pet) => (p.trait ? "gold" : p.mood === "hungry" ? "coral" : p.mood === "asleep" ? "ink-soft" : "mint");
  const moodLine = (p: Pet) => (isGhost(p) ? `${p.name} faded into a ghost after ${p.quietDays} days with an empty bowl. It still dreams one line a day. Food brings it back.` : p.mood === "asleep" ? `${p.name} is asleep. Feed it to wake it.` : p.mood === "hungry" ? `${p.name} is hungry.` : p.mood === "sad" ? `${p.name} misses its owner.` : `${p.name} is doing fine. Kept by ${p.owner || "a guest"}.`);
  const opponentFor = (p: Place) => here(p).find((q) => !mineIds.has(q.id) && q.mood !== "asleep") ?? pets.find((q) => q.owner === "players.kibble.near" && q.mood !== "asleep") ?? null;
  const placeHref = (p: Place) => (p.id === "arena" ? `/arena${sel && selMine ? `?mine=${sel.id}` : ""}${opponentFor(p) ? `${sel && selMine ? "&" : "?"}opponent=${opponentFor(p)!.id}` : ""}` : p.id === "workshop" ? "/jobs" : p.id === "market" ? "/market" : p.id === "shelter" ? "/shelter" : p.id === "lawn" && sel ? `/pet/${sel.id}` : "/adopt");

  return (
    <>
      <PageHero compact eyebrow="Kibble Town" tone="mint" art="/town/places/lawn.jpg" artAlt="The lawn" title="A town with places to go." lede="Every pet lives here. Yours walk where you send them: use the arrow keys, or click where they should go. Arrive somewhere and the town shows you what you can do there. Everyone else wanders by mood.">
          <div className="card row" style={{ gap: 24, padding: "14px 20px" }}>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg">{Math.max(census, pets.length)}</span><span className="label muted">Alive</span></div>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg" style={{ color: "var(--mint)" }}>{money(total)}</span><span className="label muted">Kibble in bellies</span></div>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg" style={{ color: hungry ? "var(--coral)" : undefined }}>{hungry}</span><span className="label muted">Need food</span></div>
          </div>
          <Button href="/adopt">Adopt a pet</Button>
      </PageHero>
      <div style={{ height: 24 }} />

      <section className={`wrap wrap--wide kb-town ${big ? "kb-town--big" : ""}`} style={{ paddingBottom: 72 }}>
        <div className={`kb-town__frame ${sky.night > 0.5 ? "kb-town--night" : ""}`} ref={frameRef} style={{ "--kb-night": sky.night, "--kb-dusk": sky.dusk } as CSSProperties}>
          <div
            ref={sceneRef}
            className="kb-town__scene"
            role="application"
            aria-label="Kibble Town. Arrow keys move your selected pet; click the ground to send it somewhere."
            tabIndex={0}
            onKeyDown={(e) => { interacted.current = true; onKey(e, true); }}
            onKeyUp={(e) => onKey(e, false)}
            onBlur={() => keys.current.clear()}
            onPointerDown={onGround}
            style={{ width: W * scale, height: H * scale }}
          >
            <div className="kb-town__world" style={{ transform: `scale(${scale})` }}>
              <img className="kb-town__map" src="/town/map.webp" srcSet="/town/map.webp 1376w, /town/map@2x.webp 2752w" sizes="1376px" alt="" draggable={false} />
              {PLACES.filter(solid).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`kb-town__place ${place === p.id ? "kb-town__place--on" : ""}`}
                  style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => { setPlace(p.id); if (picked && mineIds.has(picked)) walkTo(picked, p.id); }}
                  aria-label={`${p.name}. ${here(p).length === 1 ? "1 pet" : `${here(p).length} pets`} here.`}
                >
                  <span className="kb-town__sign" style={{ left: p.door.x - p.x, top: p.door.y - p.y - 34 }}>{p.name}{here(p).length ? <span className="kb-town__sign-count">{here(p).length}</span> : null}</span>
                  {place === p.id && <span className="kb-town__callout" aria-hidden="true" style={{ left: p.w / 2, top: -18 }}><span className="kb-town__callout-wide">Details in the panel →</span><span className="kb-town__callout-narrow">Details below ↓</span></span>}
                </button>
              ))}
              <div className="kb-town__sky" aria-hidden="true" />
              <div className="kb-town__dusk" aria-hidden="true" />
              {LAMPS.map((l) => <span key={`${l.x}-${l.y}`} className="kb-town__lamp" aria-hidden="true" style={{ left: l.x, top: l.y }} />)}
              <span className="kb-town__sign kb-town__sign--lawn" style={{ left: 673, top: 300 }}>Lawn</span>
              <span className="kb-town__steam" aria-hidden="true" style={{ left: 352, top: 104 }}><i /><i /><i /></span>
              <span className={`kb-town__flags ${here(PLACES[1]).length ? "kb-town__flags--up" : ""}`} aria-hidden="true">
                {[[908, 70], [952, 48], [1002, 36], [1048, 56], [1078, 100]].map(([x, y]) => <i key={x} style={{ left: x, top: y }} />)}
              </span>
              {pets.map((pet) => {
                const b = bodies.current.get(pet.id); if (!b) return null;
                const isMine = mineIds.has(pet.id), on = picked === pet.id;
                return (
                  <div
                    key={pet.id}
                    className={`kb-town__pet ${on ? "kb-town__pet--on" : ""} ${isMine ? "kb-town__pet--mine" : ""} ${b.moving && !reduced ? "kb-town__pet--walk" : ""} ${isGhost(pet) ? "kb-town__pet--ghost" : ""}`}
                    style={{ left: b.x, top: b.y, zIndex: Math.round(b.y), "--face": b.face } as CSSProperties}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <Sprite src={renderFor(pet)} species={pet.species} mood={pet.mood} name={pet.name} level={pet.level} size={SPRITE} onClick={() => pick(pet.id)} />
                    <span className="kb-town__tag"><span className="kb-lawn__dot" style={{ background: `var(--${tone(pet)})` }} />{pet.name}{isGhost(pet) && <span className="muted" style={{ marginLeft: 4 }}>· ghost</span>}{isMine && <span className="muted" style={{ marginLeft: 4 }}>· yours</span>}{newcomers.has(pet.id) && <span className="kb-town__new">just adopted</span>}</span>
                    {pot?.winner === pet.id && <span className="kb-town__pot" aria-live="polite">+{money(Number(BigInt(pot.pot) / 10n ** 18n) / 1e6 * (Number(document.documentElement.dataset.nearUsd) || 0))} pot</span>}
                  </div>
                );
              })}
              {wish && (() => { const b = bodies.current.get(wish.pet); return b ? <span className="kb-town__bubble kb-town__bubble--mine" style={{ left: b.x, top: b.y - SPRITE * 0.95 }}>{wish.text}</span> : null; })()}
              {wishing && <span className="kb-town__ripple" aria-hidden="true" style={{ left: FOUNTAIN.x, top: FOUNTAIN.y }} />}
              {nod && !meeting && (() => { const b = bodies.current.get(nod.pet); return b ? <span className="kb-town__bubble kb-town__bubble--crowd" style={{ left: b.x, top: b.y - SPRITE * 0.95 }}>{nod.text}</span> : null; })()}
              {crowdLine && !meeting && (() => { const b = bodies.current.get(crowdLine.pet); return b ? <span className="kb-town__bubble kb-town__bubble--crowd" style={{ left: b.x, top: b.y - SPRITE * 0.95 }}>{crowdLine.text}</span> : null; })()}
              {meeting && (
                <>
                  <span className="kb-town__meet" aria-hidden="true" style={{ left: meeting.x, top: meeting.y }} />
                  {meeting.lines === null && (() => { const b = bodies.current.get(meeting.a); return b ? <span className="kb-town__bubble kb-town__bubble--thinking kb-town__bubble--mine" style={{ left: b.x, top: b.y - SPRITE * 0.95 }}>thinking in the enclave…</span> : null; })()}
                  {meeting.lines?.map((l, i) => { const b = bodies.current.get(l.pet); return b ? <span key={l.pet} className={`kb-town__bubble ${l.pet === meeting.a ? "kb-town__bubble--mine" : ""}`} style={{ left: b.x, top: b.y - SPRITE * 0.95 - (i ? 0 : 0), animationDelay: `${i * 1.2}s` }}>{l.text}</span> : null; })}
                  {meeting.lines?.length === 0 && meeting.note && (() => { const b = bodies.current.get(meeting.a); return b ? <span className="kb-town__bubble kb-town__bubble--thinking" style={{ left: b.x, top: b.y - SPRITE * 0.95 }}>{meeting.note}</span> : null; })()}
                </>
              )}
            </div>
          </div>
          <button type="button" className={`kb-town__clock ${dayDemo !== null ? "kb-town__clock--demo" : ""}`} onClick={() => setDayDemo((d) => (d === null ? Date.now() : null))} aria-label={dayDemo !== null ? "Stop the day demo" : "Play a whole day in one minute"} title={dayDemo !== null ? "Back to real time" : "Play a whole day in one minute"}>
            <span className="kb-town__clock-dot" aria-hidden="true" />{sky.word} · {sky.time}<span className="kb-town__clock-hint">{dayDemo !== null ? "playing a day · stop" : "play a day"}</span>
          </button>
          <div className="kb-town__tools">
            <button type="button" className="kb-town__tool" onClick={toggleBig} aria-pressed={big}>{big ? "Smaller" : "Bigger"}</button>
            {canFull && <button type="button" className="kb-town__tool" onClick={goFull}>Fullscreen</button>}
          </div>
          <div className="sr-only" aria-live="polite">{pot ? `${byId.get(pot.winner)?.name ?? "A pet"} won the pot` : wish ? `${byId.get(wish.pet)?.name ?? "Your pet"} wished: ${wish.text}` : arrived && sel ? `${sel.name} arrived at the ${arrived}` : ""}</div>
          <div className="row kb-town__legend"><Badge tone="money" dot>Fed</Badge><Badge tone="warn" dot>Hungry</Badge><Badge tone="neutral" dot>Asleep</Badge><Badge tone="rare" dot>Rare</Badge></div>
        </div>

        <aside className="kb-town__side stack">
          {sel && (
            <div className="card stack" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="display-md">{sel.name}</span>
                <span className="label muted">{sel.species} · L{sel.level}</span>
              </div>
              <KibbleBar filled={sel.kibble} amount={money(sel.balanceUsd)} name={sel.name} />
              <span className="small muted">{moodLine(sel)}</span>
              {selMine ? (
                <>
                  <span className="label muted">Send {sel.name} to</span>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {PLACES.map((p) => <button key={p.id} type="button" className={`chip ${place === p.id ? "chip--on" : ""}`} onClick={() => walkTo(sel.id, p.id)}>{p.name}</button>)}
                  </div>
                  <span className="small muted">Or click the scene and use the arrow keys. Walking is free; what you do when you arrive is a transaction.</span>
                </>
              ) : (
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => setFeeding(sel)} className="grow">Feed {sel.name}</Button>
                  <Button size="sm" variant="secondary" href={`/pet/${sel.id}`} className="grow">Say hello</Button>
                </div>
              )}
            </div>
          )}

          {curPlace && (
            <div key={curPlace.id} ref={placeCardRef} className={`card stack kb-town__placecard ${arrived === curPlace.id ? "kb-town__placecard--here" : ""}`} style={{ gap: 10 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="display-md">{curPlace.name}</span>
                {arrived === curPlace.id && sel && <Badge tone="money">{sel.name} is here</Badge>}
              </div>
              <span className="small muted">{curPlace.about}</span>
              {here(curPlace).length > 0 && (
                <>
                  <span className="label muted">Who is here</span>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {here(curPlace).map((q) => <button key={q.id} type="button" className={`chip ${picked === q.id ? "chip--on" : ""}`} onClick={() => pick(q.id)}>{q.name}</button>)}
                  </div>
                </>
              )}
              {curPlace.id === "lawn" && board && (
                <div className="stack" style={{ gap: 10 }}>
                  <div className="kb-town__fountain stack" style={{ gap: 6 }}>
                    <span className="label muted">The fountain</span>
                    {board.fountain ? (
                      <>
                        <span className="small">Drop a coin for <b>{board.fountain.name}</b>, asleep {board.fountain.days === 1 ? "1 day" : `${board.fountain.days} days`}. The 0.01 NEAR lands in its bowl, and {sel && selMine ? sel.name : "your pet"} makes a wish.</span>
                        {sel && selMine ? <Button size="sm" onClick={() => dropCoin(sel.id)} disabled={wishing !== null}>{wishing ?? `Drop a coin · 0.01 NEAR`}</Button> : <span className="small muted">Pick one of your pets to make a wish.</span>}
                      </>
                    ) : <span className="small muted">Nobody is asleep. The fountain rests.</span>}
                    {board.wishes.length > 0 && <span className="small muted">Latest wish, by {board.wishes[board.wishes.length - 1].name}: “{board.wishes[board.wishes.length - 1].text.slice(0, 120)}”</span>}
                  </div>
                  <span className="label muted">Notice board</span>
                  <div className="stack" style={{ gap: 4 }}>
                    {board.duels.map((d) => <button key={`d${d.id}`} type="button" className="kb-town__row" onClick={() => { setPlace("arena"); if (sel && selMine) walkTo(sel.id, "arena"); }}><span>Duel #{d.id}: {byId.get(d.a)?.name ?? d.a} vs {byId.get(d.b)?.name ?? d.b}</span><span className="label muted">{d.status}</span></button>)}
                    {board.jobs.map((j) => <button key={`j${j.id}`} type="button" className="kb-town__row" onClick={() => { setPlace("workshop"); if (sel && selMine) walkTo(sel.id, "workshop"); }}><span>Job #{j.id}: {j.kind}</span><span className="label muted">{j.status}</span></button>)}
                    {board.listings.map((l) => <button key={`l${l.pet}`} type="button" className="kb-town__row" onClick={() => { setPlace("market"); if (sel && selMine) walkTo(sel.id, "market"); }}><span>{byId.get(l.pet)?.name ?? `Pet ${l.pet}`} for sale</span><span className="label muted">{(Number(BigInt(l.price) / 10n ** 18n) / 1e6).toFixed(2)} NEAR</span></button>)}
                    {board.duels.length + board.jobs.length + board.listings.length === 0 && <span className="small muted">Nothing posted right now.</span>}
                  </div>
                </div>
              )}
              {arrived === curPlace.id && sel && (
                <div className="row" style={{ gap: 8 }}>
                  <a className="kb-btn kb-btn--sm kb-btn--secondary grow" href={`/api/postcard/${sel.id}?at=${curPlace.id}`} target="_blank" rel="noreferrer">Postcard from here</a>
                  <a className="kb-btn kb-btn--sm kb-btn--secondary grow" href={`https://x.com/intent/post?text=${encodeURIComponent(`${sel.name} at ${curPlace.name} in Kibble Town`)}&url=${encodeURIComponent(`${typeof window !== "undefined" ? window.location.origin : "https://playkibble.com"}/api/postcard/${sel.id}?at=${curPlace.id}`)}`} target="_blank" rel="noreferrer">Share on X</a>
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                {curPlace.id === "diner" ? (
                  <>
                    {sel && <Button size="sm" onClick={() => setFeeding(sel)} className="grow">Feed {sel.name}</Button>}
                    {pets.find((q) => q.mood === "hungry" && q.id !== sel?.id) && <Button size="sm" variant="secondary" onClick={() => setFeeding(pets.find((q) => q.mood === "hungry" && q.id !== sel?.id)!)} className="grow">Feed someone hungry</Button>}
                  </>
                ) : (
                  <>
                    {curPlace.id === "shelter" && <span className="small muted" style={{ flexBasis: "100%" }}>{(() => { const w = pets.filter((q) => q.abandoned).length; const g = pets.filter((q) => isGhost(q) && !q.abandoned).length; return `${w === 0 ? "Nobody waiting tonight" : `${w} waiting`}${g ? ` · ${g} ${g === 1 ? "ghost" : "ghosts"} on the lawn: feed one to bring it back` : ""}`; })()}</span>}
                    <Button size="sm" href={placeHref(curPlace)} className="grow">{curPlace.id === "arena" && opponentFor(curPlace) ? `Challenge ${opponentFor(curPlace)!.name}` : curPlace.cta}</Button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="card stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="label muted">Who is in town</span>
              <span className="small muted">{pets.length} of {Math.max(census, pets.length)} here now</span>
            </div>
            <span className="small muted">{census > pets.length ? "The neighbours change every hour so everyone gets seen. Call any pet over by name or number." : "Every pet is here. Call one over by name or number."}</span>
            <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); void findPet(); }}>
              <label htmlFor="findpet" className="sr-only">Find a pet by name or number</label>
              <input id="findpet" className="input" style={{ padding: "8px 12px", minWidth: 0, flex: 1 }} placeholder="Name or number" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={24} />
              <Button size="sm" variant="secondary" type="submit">Find</Button>
            </form>
            {finding && <span className="small muted" aria-live="polite">{finding}</span>}
          </div>
          <div className="card stack" style={{ gap: 8 }}>
            <span className="label muted">Your pets</span>
            {mine.length === 0 ? (
              <>
                <span className="small muted">{wallet.account || guest ? "No pets in your care yet." : "Connect a wallet or adopt a guest pet to drive one around."}</span>
                <div className="row" style={{ gap: 8 }}>
                  {!wallet.account && <Button size="sm" variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>}
                  <Button size="sm" href="/adopt">Adopt</Button>
                </div>
              </>
            ) : mine.map((p) => {
              const b = bodies.current.get(p.id); const at = b ? placeAt(b.x, b.y) : null;
              return (
                <button key={p.id} type="button" className={`kb-town__row ${picked === p.id ? "kb-town__row--on" : ""}`} onClick={() => pick(p.id)}>
                  <span style={{ fontWeight: 800 }}>{p.name}</span>
                  <span className="label muted">{at ? `at the ${at.name.toLowerCase()}` : b?.moving ? "walking" : "out and about"}</span>
                </button>
              );
            })}
          </div>
        </aside>
      </section>
      {feeding && <FeedSheet petId={feeding.id} petName={feeding.name} onClose={() => setFeeding(null)} onFed={() => { setFeeding(null); router.refresh(); }} />}
    </>
  );
}
