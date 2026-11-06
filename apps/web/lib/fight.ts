/* Combat duels (rule 6): the arena contract's fight (contracts/arena/src/fight.rs), move for move, so the
   replay plays exactly the fight the contract settled. Integer arithmetic only, in the same order as the
   Rust; the shared vectors (contracts/arena/src/fixtures/fight-vectors.json) hold both to it, and `digest`
   matches the one in the arena's `duel_fought` event. */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const MAX_TURNS = 40;
export const MAX_LEVEL = 50;

export type Fighter = { level: number; species: string; mind: string; rare: string; mood: string };
export type Style = "power" | "swift" | "counter";

export const STRIKE = 0, HEAVY = 1, GUARD = 2, SPECIAL = 3, MEND = 4, WAKE = 5, COMBO = 6;
export const HIT = 0, MISS = 1, CRIT = 2, BLOCKED = 3, NONE = 4;

export type Step = { turn: number; actor: 0 | 1; mv: number; outcome: number; dmg: number; hp: [number, number] };
export type Bout = { winner: 0 | 1; knockout: boolean; turns: number; max_hp: [number, number]; steps: Step[]; digest: string };

/** Swift outpaces Power, Power breaks Counter, Counter reads Swift. */
export function beats(a: Style, b: Style): boolean {
  return (a === "swift" && b === "power") || (a === "power" && b === "counter") || (a === "counter" && b === "swift");
}

type Kind = { hp: number; atk: number; def: number; spd: number; crit: number; dodge: number; style: Style };
const KINDS: Record<string, Kind> = {
  cat: { hp: 0, atk: 3, def: 0, spd: 12, crit: 12, dodge: 9, style: "swift" },
  frog: { hp: 10, atk: 1, def: 0, spd: 11, crit: 8, dodge: 12, style: "swift" },
  pup: { hp: 14, atk: 3, def: 1, spd: 8, crit: 9, dodge: 6, style: "power" },
  blob: { hp: 30, atk: 1, def: 2, spd: 5, crit: 8, dodge: 4, style: "power" },
  owl: { hp: 6, atk: 2, def: 1, spd: 10, crit: 12, dodge: 8, style: "counter" },
  bot: { hp: 16, atk: 2, def: 4, spd: 6, crit: 8, dodge: 5, style: "counter" },
};
const PLAIN: Kind = { hp: 14, atk: 2, def: 2, spd: 8, crit: 8, dodge: 6, style: "power" };
export const styleOf = (species: string): Style => (KINDS[species] ?? PLAIN).style;

const M64 = (1n << 64n) - 1n;
const rotl = (x: bigint, r: number) => (r === 0 ? x : ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M64);

class Rng {
  s: bigint;
  constructor(seed: Uint8Array) {
    let s = 0x243f6a8885a308d3n;
    for (let i = 0; i < 4; i++) {
      let w = 0n;
      for (let j = 7; j >= 0; j--) w = (w << 8n) | BigInt(seed[i * 8 + j] ?? 0);
      s = rotl(((s ^ w) * 0x9e3779b97f4a7c15n) & M64, 31);
    }
    this.s = s;
  }
  next(): bigint {
    this.s = (this.s + 0x9e3779b97f4a7c15n) & M64;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M64;
    return z ^ (z >> 31n);
  }
  below(n: number): number {
    return Number(this.next() % BigInt(n));
  }
  chance(pct: number): boolean {
    return this.below(100) < pct;
  }
}

type Side = {
  max: number; hp: number; atk: number; def: number; spd: number; crit: number; dodge: number;
  acc: number; jinx: number; style: Style; mind: string; rare: string; mood: string;
  meter: number; mended: boolean; shield: boolean; guarding: boolean;
};

const div = (a: number, b: number) => Math.floor(a / b);

function side(f: Fighter): Side {
  const l = Math.min(Math.max(f.level, 1), MAX_LEVEL);
  const k = KINDS[f.species] ?? PLAIN;
  const s: Side = {
    max: 160 + 3 * l + k.hp, hp: 0, atk: 30 + l + k.atk, def: 10 + div(l, 2) + k.def, spd: k.spd + div(l, 10),
    crit: k.crit, dodge: k.dodge, acc: 0, jinx: 0, style: k.style, mind: f.mind, rare: f.rare, mood: f.mood,
    meter: 0, mended: false, shield: false, guarding: false,
  };
  if (f.mind === "hype") s.crit += 7;
  else if (f.mind === "anxious") s.dodge += 8;
  else if (f.mind === "detective") s.acc = 5;
  else if (f.mind === "cheeky") s.jinx = 5;
  if (f.mood === "content") s.atk += div(s.atk, 20);
  else if (f.mood === "hungry") s.atk -= div(s.atk * 8, 100);
  else if (f.mood === "sad") s.def -= div(s.def * 10, 100);
  s.hp = s.max;
  return s;
}

function choose(me: Side, turn: number, rng: Rng): number {
  if (turn === 1 && me.mood === "asleep") return WAKE;
  if (me.meter >= 100) return SPECIAL;
  if (me.mind === "sage" && !me.mended && me.hp * 100 < me.max * 35) return MEND;
  let strike = 50, heavy = 25, guard = 25;
  if (me.mind === "grumpy") heavy += 25;
  else if (me.mind === "hype") strike += 20;
  else if (me.mind === "anxious") guard += 25;
  else if (me.mind === "poet") strike += 10;
  if (me.hp * 100 < me.max * 30) {
    heavy += 20;
    guard = Math.max(0, guard - 10);
  }
  const r = rng.below(strike + heavy + guard);
  return r < strike ? STRIKE : r < strike + heavy ? HEAVY : GUARD;
}

function special(rare: string): [number, number] {
  switch (rare) {
    case "crown": return [220, 90];
    case "halo": return [110, 95];
    case "shades": return [80, 95];
    case "sparkle": return [190, 100];
    case "comet": return [260, 85];
    default: return [200, 90];
  }
}

const hpOf = (s: Side[]): [number, number] => [s[0].hp, s[1].hp];

function hit(s: Side[], i: 0 | 1, mv: number, power: number, acc: number, turn: number, rng: Rng, steps: Step[]) {
  const j = (1 - i) as 0 | 1;
  const adv = beats(s[i].style, s[j].style);
  const dodge = adv && s[i].style === "counter" ? div(s[j].dodge, 2) : s[j].dodge;
  let toHit = acc + s[i].acc - s[j].jinx - dodge + (adv ? 3 : 0);
  if (acc >= 100) toHit = 100;
  const roll = rng.below(100);
  if (roll >= Math.min(Math.max(toHit, 5), 100)) {
    s[j].meter = Math.min(s[j].meter + 10, 100);
    steps.push({ turn, actor: i, mv, outcome: MISS, dmg: 0, hp: hpOf(s) });
    return;
  }
  if (s[j].shield) {
    s[j].shield = false;
    steps.push({ turn, actor: i, mv, outcome: BLOCKED, dmg: 0, hp: hpOf(s) });
    return;
  }
  const crit = rng.chance(s[i].crit);
  let atk = s[i].atk;
  if (s[i].mind === "sleepy") atk = turn <= 2 ? div(atk * 85, 100) : turn >= 5 ? div(atk * 120, 100) : atk;
  let dmg = div(atk * power, 100);
  dmg = div(dmg * 100, 100 + 3 * s[j].def);
  dmg = div(dmg * (70 + rng.below(61)), 100);
  if (adv) dmg = div(dmg * 106, 100);
  if (crit) dmg = div(dmg * 3, 2);
  if (s[j].guarding) dmg = adv && s[i].style === "power" ? div(dmg * 3, 4) : div(dmg, 2);
  dmg = Math.max(dmg, 1);
  s[j].hp = Math.max(0, s[j].hp - dmg);
  s[i].meter = Math.min(s[i].meter + (mv === SPECIAL ? 0 : 20), 100);
  s[j].meter = Math.min(s[j].meter + 15, 100);
  steps.push({ turn, actor: i, mv, outcome: crit ? CRIT : HIT, dmg, hp: hpOf(s) });
}

function act(s: Side[], i: 0 | 1, mv: number, turn: number, rng: Rng, steps: Step[]) {
  const j = 1 - i;
  if (mv === WAKE) {
    steps.push({ turn, actor: i, mv, outcome: NONE, dmg: 0, hp: hpOf(s) });
    return;
  }
  if (mv === MEND) {
    s[i].mended = true;
    s[i].hp = Math.min(s[i].hp + div(s[i].max, 5), s[i].max);
    steps.push({ turn, actor: i, mv, outcome: NONE, dmg: 0, hp: hpOf(s) });
    return;
  }
  const [power, acc] = mv === STRIKE ? [100, 95] : mv === HEAVY ? [160, 75] : special(s[i].rare);
  if (mv === SPECIAL) {
    s[i].meter = 0;
    if (s[i].rare === "halo") s[i].hp = Math.min(s[i].hp + div(s[i].max, 8), s[i].max);
    else if (s[i].rare === "shades") s[i].shield = true;
  }
  hit(s, i, mv, power, acc, turn, rng, steps);
  if (mv === STRIKE && s[i].mind === "poet" && s[j].hp > 0 && rng.chance(30)) hit(s, i, COMBO, 50, 95, turn, rng, steps);
}

export function seedBytes(hex: string): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16) || 0;
  return out;
}

/** Fight! Pet A against pet B with this seed (32 bytes, or 64 hex). */
export function fight(a: Fighter, b: Fighter, seed: Uint8Array | string): Bout {
  const rng = new Rng(typeof seed === "string" ? seedBytes(seed) : seed);
  const s = [side(a), side(b)];
  const steps: Step[] = [];
  let turn = 0;
  let ko: 0 | 1 | null = null;
  while (turn < MAX_TURNS && ko === null) {
    turn += 1;
    const moves = [choose(s[0], turn, rng), choose(s[1], turn, rng)];
    for (const i of [0, 1] as const) {
      s[i].guarding = moves[i] === GUARD;
      if (moves[i] === GUARD) {
        s[i].meter = Math.min(s[i].meter + 25, 100);
        steps.push({ turn, actor: i, mv: GUARD, outcome: NONE, dmg: 0, hp: hpOf(s) });
      }
    }
    const ra = s[0].spd + rng.below(4);
    const rb = s[1].spd + rng.below(4);
    const first = (ra > rb ? 0 : rb > ra ? 1 : rng.below(2)) as 0 | 1;
    for (const i of [first, (1 - first) as 0 | 1]) {
      if (moves[i] === GUARD) continue;
      act(s, i, moves[i], turn, rng, steps);
      if (s[1 - i].hp === 0) {
        ko = i;
        break;
      }
    }
  }
  let winner: 0 | 1;
  if (ko !== null) winner = ko;
  else {
    const pa = BigInt(s[0].hp) * BigInt(s[1].max), pb = BigInt(s[1].hp) * BigInt(s[0].max);
    winner = pa > pb ? 0 : pb > pa ? 1 : (rng.below(2) as 0 | 1);
  }
  return { winner, knockout: ko !== null, turns: turn, max_hp: [s[0].max, s[1].max], steps, digest: digest(steps) };
}

/** FNV-1a 64 over each step's numbers (u32 little-endian), 16 lowercase hex. */
export function digest(steps: Step[]): string {
  let h = 0xcbf29ce484222325n;
  const eat = (x: number) => {
    for (let k = 0; k < 4; k++) {
      h ^= BigInt((x >>> (8 * k)) & 0xff);
      h = (h * 0x100000001b3n) & M64;
    }
  };
  for (const st of steps) {
    eat(st.turn); eat(st.actor); eat(st.mv); eat(st.outcome); eat(st.dmg); eat(st.hp[0]); eat(st.hp[1]);
  }
  return h.toString(16).padStart(16, "0");
}

/** The terms a combat duel is fought on, as its Odds market seals them at the bell (the arena's
    `fight_terms`): sha256 of "<arena>:duel:<id>:fight|" and both fighters' level, species, personality,
    trait and mood, "|"-joined, 64 hex. */
export function fightTermsText(arena: string, duelId: number | string, a: Fighter, b: Fighter): string {
  const one = (x: Fighter) => `${x.level}|${x.species}|${x.mind}|${x.rare}|${x.mood}`;
  return `${arena}:duel:${duelId}:fight|${one(a)}|${one(b)}`;
}
export function fightTerms(arena: string, duelId: number | string, a: Fighter, b: Fighter): string {
  return bytesToHex(sha256(new TextEncoder().encode(fightTermsText(arena, duelId, a, b))));
}
