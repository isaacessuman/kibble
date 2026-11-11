import { WORLD_BOUNDS as B } from "./layout";
import type { WorldPet } from "./engine";

/* Who else is online in Kibble Town, as plain data with nothing of LiveKit in it. A position is 7 bytes (9 in a seaplane) and carries no
   text, so the only words anyone can send each other are spoken ones. */

export const LIVE_ROOM = "kibble-isles";
export const MAX_ONLINE = 50;
/** Full volume this close, silent at the far distance; a voice is only fetched at all inside the subscribe range. */
export const HEAR_FULL = 10, HEAR_FAR = 38, SUBSCRIBE_AT = 42, UNSUBSCRIBE_AT = 52;
export const MAX_TALK_MS = 60_000;

export type Pose = { x: number; z: number; heading: number; moving: boolean; air?: number | null; kart?: boolean };
/* A pet in a go-kart says so in its heading: two whole turns are added to it. A page from before the karts reads that
   as the same direction, so it still shows the pet in the right place facing the right way, only on foot; a new flag
   bit would have made it throw the whole position away as malformed. */
const KART_TURNS = 4 * Math.PI;
/** 7 bytes on foot or in a kart; 9 in a seaplane, with bit 1 of the flags byte set and the height after it. */
export function encodePose(p: Pose): Uint8Array<ArrayBuffer> {
  // the heading is wrapped first, so a pet that has turned round any number of times still fits the 16 bits
  const up = p.air !== null && p.air !== undefined, b = new ArrayBuffer(up ? 9 : 7), v = new DataView(b);
  v.setInt16(0, Math.round(p.x * 10)); v.setInt16(2, Math.round(p.z * 10)); v.setInt16(4, Math.round((Math.atan2(Math.sin(p.heading), Math.cos(p.heading)) + (p.kart && !up ? KART_TURNS : 0)) * 1000)); v.setUint8(6, (p.moving ? 1 : 0) | (up ? 2 : 0));
  if (up) v.setInt16(7, Math.round(Math.max(0, Math.min(200, p.air!)) * 10));
  return new Uint8Array(b);
}
/** Anything that isn't a well-formed position inside the world is dropped: a sender can be buggy or hostile. */
export function decodePose(u: Uint8Array): Pose | null {
  if (u.byteLength !== 7 && u.byteLength !== 9) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), x = v.getInt16(0) / 10, z = v.getInt16(2) / 10, heading = v.getInt16(4) / 1000, m = v.getUint8(6);
  if (x < B.x0 || x > B.x1 || z < B.z0 || z > B.z1 || Math.abs(heading) > 20 || m > 3 || (m >= 2) !== (u.byteLength === 9)) return null;
  const air = m >= 2 ? v.getInt16(7) / 10 : null;
  if (air !== null && (air < 0 || air > 200)) return null;
  const kart = air === null && heading > KART_TURNS - Math.PI - 0.01;
  return { x, z, heading: kart ? heading - KART_TURNS : heading, moving: (m & 1) === 1, air, kart };
}
/* Asking to race another player's pet (the Kibble Grand Prix on Kartwheel Cay), and the answer. Seven bytes and no
   text, like a position: what kind of message, a number that ties an answer to its question, and two small numbers.
   A yes says whether the owner will drive it themselves (a = 1) or leave it to the computer (a = 0); a result gives
   the place the pet came and out of how many. When the race is about to start, those who said they would drive are
   called to the grid, and say whether they are ready or busy. Who sent it is the server's word, never the message's. */
export type RaceMsg = { kind: "ask" | "yes" | "no" | "result" | "call" | "ready" | "busy"; nonce: number; a: number; b: number };
const RACE_KINDS = ["ask", "yes", "no", "result", "call", "ready", "busy"] as const;
export function encodeRaceMsg(m: RaceMsg): Uint8Array<ArrayBuffer> {
  const b = new ArrayBuffer(7), v = new DataView(b); v.setUint8(0, RACE_KINDS.indexOf(m.kind) + 1); v.setUint32(1, m.nonce >>> 0); v.setUint8(5, Math.max(0, Math.min(255, m.a | 0))); v.setUint8(6, Math.max(0, Math.min(255, m.b | 0)));
  return new Uint8Array(b);
}
export function decodeRaceMsg(u: Uint8Array): RaceMsg | null {
  if (u.byteLength !== 7) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), kind = RACE_KINDS[v.getUint8(0) - 1], a = v.getUint8(5), b = v.getUint8(6);
  if (!kind || (kind === "result" && (a < 1 || b < 2 || b > 8 || a > b))) return null;
  return { kind, nonce: v.getUint32(1), a, b };
}
export const volumeAt = (d: number) => (d <= HEAR_FULL ? 1 : d >= HEAR_FAR ? 0 : Math.pow(1 - (d - HEAR_FULL) / (HEAR_FAR - HEAR_FULL), 1.6));
/** Inside this range a voice is wanted; the gap between the two ranges stops it flickering at the edge. */
export const wantVoice = (d: number, already: boolean) => d < (already ? UNSUBSCRIBE_AT : SUBSCRIBE_AT);

/** The pet a player walks as: written by the server into their join token, read back here. */
export function petFromMeta(json: string | undefined): WorldPet | null {
  try {
    const m = JSON.parse(json ?? "") as WorldPet;
    return typeof m.id === "string" && typeof m.name === "string" && typeof m.species === "string" ? m : null;
  } catch { return null; }
}
