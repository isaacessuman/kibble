import { WORLD_BOUNDS as B } from "./layout";
import { addHazard, closeRace, dropHazard, kartState, remoteFinished, remoteLeft, setRemote, type KartState, type Level, type Race, type RaceEvent } from "./race";
import { LAP } from "./track";

/* What the machines in a live race say to each other (the Kibble Grand Prix with other players at the wheel). All of
   it is numbers: where a kart is, what is on the road, who is home in what time. No text, like everything else that
   goes between players in town (lib/world/live.ts), and anything malformed or out of range is dropped, because a
   sender can be buggy or hostile. Who a message is from is the voice server's word, never the message's own.
   - a kart's state, 12 bytes, sent unreliably a dozen times a second by whoever drives it (a player their own, the
     host the house pets' too);
   - the rest reliably: the grid (from the host, which starts the race), things left on the road and used up, a
     finish, the final result (from the host), and a player leaving. */

export const KART_BYTES = 12;
export function packKarts(list: Array<{ slot: number; s: KartState }>): Uint8Array<ArrayBuffer> {
  const b = new ArrayBuffer(list.length * KART_BYTES), v = new DataView(b);
  list.forEach(({ slot, s }, k) => {
    const o = k * KART_BYTES;
    v.setUint8(o, slot); v.setInt16(o + 1, Math.round(s.x * 50)); v.setInt16(o + 3, Math.round(s.z * 50)); v.setInt16(o + 5, Math.round(Math.atan2(Math.sin(s.h), Math.cos(s.h)) * 10000));
    v.setInt8(o + 7, Math.max(-127, Math.min(127, Math.round(s.v * 4))));
    v.setUint8(o + 8, (s.drift > 0 ? 1 : s.drift < 0 ? 2 : 0) | ((s.stage & 3) << 2) | (s.boost ? 16 : 0) | (s.spin ? 32 : 0) | (s.bubble ? 64 : 0) | (s.rescue ? 128 : 0));
    v.setInt8(o + 9, Math.max(-1, Math.min(100, s.lap))); v.setUint16(o + 10, Math.round(Math.max(0, Math.min(LAP, s.d)) * 100));
  });
  return new Uint8Array(b);
}
export function unpackKarts(u: Uint8Array): Array<{ slot: number; s: KartState }> | null {
  if (u.byteLength === 0 || u.byteLength % KART_BYTES || u.byteLength > 8 * KART_BYTES) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), out: Array<{ slot: number; s: KartState }> = [];
  for (let o = 0; o < u.byteLength; o += KART_BYTES) {
    const slot = v.getUint8(o), x = v.getInt16(o + 1) / 50, z = v.getInt16(o + 3) / 50, h = v.getInt16(o + 5) / 10000, f = v.getUint8(o + 8), lap = v.getInt8(o + 9), d = v.getUint16(o + 10) / 100;
    if (slot > 7 || x < B.x0 || x > B.x1 || z < B.z0 || z > B.z1 || Math.abs(h) > 3.2 || (f & 3) === 3 || lap < -1 || lap > 9 || d > LAP + 0.01) return null;
    out.push({ slot, s: { x, z, h, v: v.getInt8(o + 7) / 4, drift: (f & 3) === 1 ? 1 : (f & 3) === 2 ? -1 : 0, stage: (f >> 2) & 3, boost: !!(f & 16), spin: !!(f & 32), bubble: !!(f & 64), rescue: !!(f & 128), lap, d } });
  }
  return out;
}

/** A player is named in the grid by a number made from their identity, never by the identity itself. */
export const idHash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Who is in each grid slot: a house pet (its place in the house's list, in id order), a player driving their own
    pet (their number), or a player's pet that its owner has left to the computer (the owner's number). */
export type Slot = { kind: "house" | "player" | "proxy"; ref: number };
export type GpMsg =
  | { k: "start"; nonce: number; laps: number; level: Level; seed: number; grid: Slot[] }
  | { k: "haz"; nonce: number; id: number; kind: "puddle" | "yarn"; d: number; off: number; by: number }
  | { k: "hazgone"; nonce: number; id: number; who: number; by: number }
  | { k: "fin"; nonce: number; slot: number; time: number }
  | { k: "over"; nonce: number; times: Array<number | null> }
  | { k: "left"; nonce: number; slot: number };
const KINDS = ["start", "haz", "hazgone", "fin", "over", "left"] as const;
export function encodeGp(m: GpMsg): Uint8Array<ArrayBuffer> {
  const head = 5, size = m.k === "start" ? head + 7 + m.grid.length * 5 : m.k === "haz" ? head + 7 : m.k === "hazgone" ? head + 4 : m.k === "fin" ? head + 5 : m.k === "over" ? head + 1 + m.times.length * 4 : head + 1;
  const b = new ArrayBuffer(size), v = new DataView(b); v.setUint8(0, KINDS.indexOf(m.k) + 1); v.setUint32(1, m.nonce >>> 0);
  if (m.k === "start") { v.setUint8(5, m.laps); v.setUint8(6, m.level); v.setUint32(7, m.seed >>> 0); v.setUint8(11, m.grid.length); m.grid.forEach((g, i) => { v.setUint8(12 + i * 5, g.kind === "player" ? 1 : g.kind === "proxy" ? 2 : 0); v.setUint32(13 + i * 5, g.ref >>> 0); }); }
  else if (m.k === "haz") { v.setUint16(5, m.id); v.setUint8(7, m.kind === "yarn" ? 1 : 0); v.setUint16(8, Math.round(Math.max(0, Math.min(LAP, m.d)) * 100)); v.setInt8(10, Math.max(-127, Math.min(127, Math.round(m.off * 10)))); v.setUint8(11, m.by); }
  else if (m.k === "hazgone") { v.setUint16(5, m.id); v.setUint8(7, m.who); v.setUint8(8, m.by); }
  else if (m.k === "fin") { v.setUint8(5, m.slot); v.setUint32(6, Math.round(m.time * 1000)); }
  else if (m.k === "over") { v.setUint8(5, m.times.length); m.times.forEach((t, i) => v.setUint32(6 + i * 4, t == null ? 0 : Math.max(1, Math.round(t * 1000)))); }
  else v.setUint8(5, m.slot);
  return new Uint8Array(b);
}
export function decodeGp(u: Uint8Array): GpMsg | null {
  if (u.byteLength < 6 || u.byteLength > 64) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), k = KINDS[v.getUint8(0) - 1], nonce = v.getUint32(1), len = u.byteLength;
  if (k === "start") {
    if (len < 12) return null; const laps = v.getUint8(5), level = v.getUint8(6), n = v.getUint8(11);
    if ((laps !== 2 && laps !== 3) || level > 2 || n < 2 || n > 8 || len !== 12 + n * 5) return null;
    const grid: Slot[] = []; for (let i = 0; i < n; i++) { const t = v.getUint8(12 + i * 5); if (t > 2) return null; grid.push({ kind: t === 1 ? "player" : t === 2 ? "proxy" : "house", ref: v.getUint32(13 + i * 5) }); }
    return { k, nonce, laps, level: level as Level, seed: v.getUint32(7), grid };
  }
  if (k === "haz") { if (len !== 12) return null; const id = v.getUint16(5), t = v.getUint8(7), d = v.getUint16(8) / 100, by = v.getUint8(11); if (t > 1 || d > LAP + 0.01 || by > 7 || Math.floor(id / 1000) !== by) return null; return { k, nonce, id, kind: t ? "yarn" : "puddle", d, off: v.getInt8(10) / 10, by }; }
  if (k === "hazgone") { if (len !== 9) return null; const who = v.getUint8(7), by = v.getUint8(8); if (who > 7 || by > 7) return null; return { k, nonce, id: v.getUint16(5), who, by }; }
  if (k === "fin") { if (len !== 10) return null; const slot = v.getUint8(5), time = v.getUint32(6) / 1000; if (slot > 7 || time < 10 || time > 900) return null; return { k, nonce, slot, time }; }
  if (k === "over") { const n = v.getUint8(5); if (n < 2 || n > 8 || len !== 6 + n * 4) return null; const times: Array<number | null> = []; for (let i = 0; i < n; i++) { const t = v.getUint32(6 + i * 4); if (t > 900_000) return null; times.push(t ? t / 1000 : null); } return { k, nonce, times }; }
  if (k === "left") { if (len !== 6) return null; const slot = v.getUint8(5); return slot > 7 ? null : { k, nonce, slot }; }
  return null;
}

// ------------------------------------------------------------------ one machine's side of a live race
/** What this machine has to say about the karts it drives: the player's own, and for the host the house pets' too. */
export function netOut(R: Race): Uint8Array<ArrayBuffer> | null {
  const mine = R.state === "done" ? [] : R.racers.filter((r) => !r.remote); // (a kart that is home is still told of: it rolls on round the track)
  return mine.length ? packKarts(mine.map((r) => ({ slot: r.slot, s: kartState(r) }))) : null;
}
/** Another machine's karts. `may` says which slots that sender drives: nobody moves a kart that isn't theirs. */
export function netIn(R: Race, u: Uint8Array, may: (slot: number) => boolean) {
  const list = unpackKarts(u); if (!list) return;
  for (const { slot, s } of list) if (may(slot)) setRemote(R, slot, s);
}
/** Something that happened here that the other machines must hear of, as a message (or null: it is nobody else's news). */
export function gpOut(R: Race, nonce: number, e: RaceEvent): GpMsg | null {
  const slotOf = (id: string) => R.racers.find((r) => r.id === id)?.slot ?? 255;
  if (e.k === "haz") return { k: "haz", nonce, id: e.id, kind: e.kind, d: e.d, off: e.off, by: e.by };
  if (e.k === "hazgone") return { k: "hazgone", nonce, id: e.id, who: slotOf(e.who), by: Math.min(7, slotOf(e.by)) };
  if (e.k === "finish") { const r = R.racers.find((q) => q.id === e.who); return r && !r.remote ? { k: "fin", nonce, slot: r.slot, time: e.time } : null; }
  if (e.k === "over" && !R.guest) return { k: "over", nonce, times: R.racers.map((r) => (r.left ? null : r.time)) };
  return null;
}
/** A message from another machine in this race. `may` as above; only the host's word ends the race. */
export function gpIn(R: Race, m: GpMsg, may: (slot: number) => boolean, fromHost: boolean) {
  if (m.k === "haz") { if (may(m.by)) addHazard(R, m); }
  else if (m.k === "hazgone") { if (may(m.who)) dropHazard(R, m.id, m.who); }
  else if (m.k === "fin") { if (may(m.slot)) remoteFinished(R, m.slot, m.time); }
  else if (m.k === "left") { if (may(m.slot)) remoteLeft(R, m.slot); }
  else if (m.k === "over") { if (fromHost && R.guest && m.times.length === R.racers.length) closeRace(R, m.times); }
}
