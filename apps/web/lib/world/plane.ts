import * as THREE from "three";
import { Kit } from "./buildings";
import { DOCKS, type Dock } from "./ferry";
import { BOAT_LEN } from "./boat";
import { LANDMARKS, SOLIDS, WORLD_BOUNDS as B, heightAt, landSd, hyp } from "./layout";

/* The seaplane (11 Nov): a little clay biplane on floats, moored beside the ferry at most piers. A pet climbs into the
   open cockpit and either flies it (turn, climb, dive, boost) or picks a pier and lets it fly there on its own; it takes
   off from the water and lands on it, so no island needs a runway. The flying is worked out here without three.js
   drawing anything, so a test can fly every trip and prove it never touches the ground. Nose towards +z. */

// ------------------------------------------------------------------ how low it may go
const TALL: Partial<Record<string, number>> = { lighthouse: 36, summit: 16, mill: 18, beacon: 14 };
/** The lowest a plane may fly over a spot: well clear of hills, roofs, the lighthouse; just above the water at sea. */
export function floorAt(x: number, z: number) {
  let f = Math.max(heightAt(x, z), 0) + 5;
  for (const s of SOLIDS) if (x > s.x0 - 4 && x < s.x1 + 4 && z > s.z0 - 4 && z < s.z1 + 4) { f = Math.max(f, 18); break; }
  for (const l of LANDMARKS) if (hyp(l.x - x, l.z - z) < l.r + 10) f = Math.max(f, heightAt(l.x, l.z) + (TALL[l.id] ?? 10) + 4);
  return f;
}
export const CEILING = 150, CRUISE = 46, BOOST = 1.65;
const EDGE = 45; // how far inside the edge of the world a plane starts turning back

// ------------------------------------------------------------------ where the planes wait
export type Hangar = {
  dock: Dock;
  /** where the plane floats when it's home, and the way out to sea it takes off along */
  spot: { x: number; z: number };
  out: { x: number; z: number };
  /** the line it lands along: from the spot out this way, `appD` long, inside the world and over water at the low end */
  app: { x: number; z: number }; appD: number;
  /** a second place to float, beside the first, for a plane landing here while this pier's own plane is home */
  guest: { x: number; z: number };
};
/** The same pier, landing at its guest place: for a visiting plane. Its own lane, checked like the first. */
export const visit = (h: Hangar): Hangar => ({ ...h, spot: h.guest });

/** Open water with room round it: away from the coast, and from every pier deck and bridge (they count as ground). */
const water = (x: number, z: number, clear: number) => {
  if (landSd(x, z) < clear) return false;
  for (const [dx, dz] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) if (heightAt(x + dx, z + dz) > -0.05) return false;
  return true;
};
const inWorld = (x: number, z: number, m: number) => x > B.x0 + m && x < B.x1 - m && z > B.z0 + m && z < B.z1 - m;
function approachFor(spot: { x: number; z: number }, u: { x: number; z: number }) {
  for (const da of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.5, -1.5]) {
    const c = Math.cos(da), sn = Math.sin(da), v = { x: u.x * c - u.z * sn, z: u.x * sn + u.z * c };
    let ok = true;
    for (let k = 0; ok && k <= 56; k += 3) ok = water(spot.x + v.x * k, spot.z + v.z * k, k < 10 ? 4 : 5);
    if (!ok) continue;
    let d = 56;
    while (d < 135 && inWorld(spot.x + v.x * (d + 5), spot.z + v.z * (d + 5), EDGE + 4) && floorAt(spot.x + v.x * (d + 5), spot.z + v.z * (d + 5)) < 20) d += 5;
    if (d >= 85) return { app: v, appD: d };
  }
  return null;
}
/** Beside the home place, either side of the landing lane: open water there, along its own lane in, and along its run out. */
function guestFor(spot: { x: number; z: number }, u: { x: number; z: number }, app: { x: number; z: number }) {
  const perp = { x: app.z, z: -app.x };
  for (const o of [11, -11, 14, -14, 17, -17]) {
    const g = { x: spot.x + perp.x * o, z: spot.z + perp.z * o };
    let ok = water(g.x, g.z, 4.5);
    for (let k = 0; ok && k <= 56; k += 3) ok = water(g.x + app.x * k, g.z + app.z * k, k < 10 ? 4 : 5);
    for (let k = 0; ok && k <= 90; k += 3) ok = water(g.x + u.x * k, g.z + u.z * k, k < 10 ? 4.5 : 6);
    if (ok) return g;
  }
  return null;
}
function hangarOf(d: Dock): Hangar | null {
  const ux = d.out.x - d.berth.x, uz = d.out.z - d.berth.z, ul = hyp(ux, uz), u = { x: ux / ul, z: uz / ul };
  const side = { x: Math.sin(d.berth.ry), z: Math.cos(d.berth.ry) };
  // either side of the ferry, far enough that the wings miss it; the take-off run straight out to sea has to be open
  // water. Where another island lies straight out (Kartwheel Cay off Moonshell Isle and Orchard Downs), the run
  // swings to one side of it: tried only after every straight run has failed, so no older berth moves.
  for (const da of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
    const c = Math.cos(da), sn = Math.sin(da), v = { x: u.x * c - u.z * sn, z: u.x * sn + u.z * c };
    for (const off of [-(BOAT_LEN / 2 + 7.5), BOAT_LEN * 1.5 + 8.5, -(BOAT_LEN / 2 + 11)]) {
      const spot = { x: d.berth.x + side.x * off, z: d.berth.z + side.z * off };
      let ok = water(spot.x, spot.z, 4.5);
      for (let k = 0; ok && k <= 90; k += 3) ok = water(spot.x + v.x * k, spot.z + v.z * k, k < 10 ? 4.5 : 6);
      const a = ok ? approachFor(spot, v) : null;
      const g = a ? guestFor(spot, v, a.app) : null;
      if (a && g) return { dock: d, spot, out: v, ...a, guest: g };
    }
  }
  return null;
}
export const HANGARS: Hangar[] = DOCKS.map(hangarOf).filter((h): h is Hangar => !!h);

// ------------------------------------------------------------------ flying
export type Stage = "park" | "pivot" | "run" | "climb" | "fly" | "final" | "touch";
export type Flight = {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number; speed: number;
  stage: Stage; t: number;
  /** a pier to fly to by itself, or null when the pet is flying it */
  auto: Hangar | null;
  /** where it is going: the approach point out at sea (or a wider loop when it came in at the wrong angle), then the landing */
  leg: "approach" | "line" | null;
  /** the way out to sea from the pier it is taking off from */
  out: { x: number; z: number };
  prop: number;
};
export const parked = (h: Hangar, facing = 1): Flight => ({ x: h.spot.x, y: 0, z: h.spot.z, yaw: Math.atan2(h.out.x * facing, h.out.z * facing), pitch: 0, roll: 0, speed: 0, stage: "park", t: 0, auto: null, leg: null, out: { ...h.out }, prop: 0 });
export type Input = { turn: number; climb: number; boost: boolean };

const ang = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const approachOf = (h: Hangar) => ({ x: h.spot.x + h.app.x * h.appD, z: h.spot.z + h.app.z * h.appD });
const TOUCH = 46;
const clampIn = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Starts the take-off from where the plane floats: turn to face the open sea, then a run along the water and up. */
export function takeOff(f: Flight, home: Hangar, auto: Hangar | null) {
  f.stage = "pivot"; f.t = 0; f.auto = auto; f.leg = auto ? "approach" : null; f.speed = 0;
  f.out = { x: home.out.x, z: home.out.z };
}
/** Hand the plane to the autopilot (a pier) or back to the pet (null). Refused once it is down on the water or on the
   ground; on the final approach the pet gets it back as an ordinary flight, with the safe-height rules on again. */
export function setAuto(f: Flight, h: Hangar | null) {
  if (f.stage === "touch" || f.stage === "park" || f.stage === "pivot" || f.stage === "run") return false;
  f.auto = h; f.leg = h ? "approach" : null;
  if (f.stage === "final") f.stage = "fly";
  return true;
}

/** One step of flying. `input` is the pet's hands on the stick, ignored while the autopilot flies. Returns true on the frame it comes to rest at a pier. */
export function step(f: Flight, input: Input | null, dt: number): boolean {
  f.t += dt;
  const boost = !!input?.boost;
  f.prop = damp(f.prop, f.stage === "park" ? 0 : f.stage === "pivot" || f.stage === "touch" ? 0.35 : 1, 2.5, dt);
  if (f.stage === "park") { f.speed = 0; f.pitch = damp(f.pitch, 0, 4, dt); f.roll = damp(f.roll, 0, 4, dt); f.y = 0; return false; }
  if (f.stage === "pivot") {
    // seaplanes turn on the spot: round to face the way out, then off
    const o = f.out, want = Math.atan2(o.x, o.z), d = ang(want - f.yaw);
    f.yaw += Math.sign(d) * Math.min(Math.abs(d), 1.6 * dt); f.y = 0;
    if (Math.abs(d) < 0.03 || f.t > 3) { f.stage = "run"; f.t = 0; }
    return false;
  }
  if (f.stage === "run") {
    // the run along the water: faster and faster, nose lifting, then airborne
    f.speed = Math.min(CRUISE * 0.85, f.speed + 22 * dt); f.x += Math.sin(f.yaw) * f.speed * dt; f.z += Math.cos(f.yaw) * f.speed * dt;
    f.pitch = damp(f.pitch, -0.08 * (f.speed / CRUISE), 3, dt); f.y = 0;
    if (f.speed >= CRUISE * 0.62) { f.stage = "climb"; f.t = 0; }
    return false;
  }
  if (f.stage === "touch") {
    // down on the water: slowing along it to the spot, as a boat would
    const h = f.auto;
    if (!h) { f.stage = "park"; f.t = 0; f.speed = 0; f.y = 0; f.leg = null; return true; } // nowhere to go: stop where it is
    const dx = h.spot.x - f.x, dz = h.spot.z - f.z, dist = hyp(dx, dz);
    f.speed = Math.min(f.speed, Math.max(2.5, dist * 0.55));
    if (dist > 0.6) { f.yaw = ang(f.yaw + ang(Math.atan2(dx, dz) - f.yaw) * Math.min(1, 2.5 * dt)); const s = Math.min(dist, f.speed * dt); f.x += (dx / dist) * s; f.z += (dz / dist) * s; }
    f.y = damp(f.y, 0, 5, dt); f.pitch = damp(f.pitch, 0, 4, dt); f.roll = damp(f.roll, 0, 4, dt);
    if (dist < 0.7) { f.stage = "park"; f.t = 0; f.speed = 0; f.y = 0; f.auto = null; f.leg = null; return true; }
    return false;
  }
  // ---- in the air
  let turn = 0, vyWant = 0, speedWant = CRUISE;
  if (f.stage === "climb") {
    // up away from the water to a safe height, then it's the pet's (or the autopilot's)
    vyWant = 12;
    if (f.y > Math.max(24, floorAt(f.x, f.z) + 10)) { f.stage = "fly"; f.t = 0; }
  }
  if (f.stage === "fly" || f.stage === "final") {
    if (f.auto) {
      const h = f.auto, inbound = Math.atan2(-h.app.x, -h.app.z);
      // where it is against the landing line: how far out along it, and how far off to the side
      const rx = f.x - h.spot.x, rz = f.z - h.spot.z, along = rx * h.app.x + rz * h.app.z, side = rx * h.app.z - rz * h.app.x;
      if (f.leg === "approach") {
        // first out to the far end of the line, at a safe height
        const a = approachOf(h), dx = a.x - f.x, dz = a.z - f.z, d = hyp(dx, dz);
        turn = clampIn(ang(Math.atan2(dx, dz) - f.yaw) * 1.6, -1, 1);
        vyWant = clampIn((Math.max(h.appD * 0.24 + 4, floorAt(f.x, f.z) + 14) - f.y) * 0.6, -10, 12);
        // onto the line only pointing roughly the right way; otherwise it circles the point once more until it is
        if (Math.abs(ang(inbound - f.yaw)) < 1.1 && along > 25 && along < h.appD + 140 && Math.abs(side) < 130) f.leg = "line";
        speedWant = CRUISE * (d > 260 ? (boost ? BOOST : 1.25) : 1);
      } else {
        // then along the line towards the pier, chasing a point a little ahead on it: from any angle it swings onto the line
        const s0 = clampIn(along, 0, h.appD), ahead = Math.max(-25, s0 - 32), px = h.spot.x + h.app.x * ahead, pz = h.spot.z + h.app.z * ahead;
        turn = clampIn(ang(Math.atan2(px - f.x, pz - f.z) - f.yaw) * 1.8, -1, 1);
        const lined = Math.abs(ang(inbound - f.yaw)) < 0.8 && Math.abs(side) < 16 && along > -5;
        // down only once lined up, on a steady slope to the water just short of the pier
        const near = Math.abs(side) < 60 && along > -5 && Math.abs(ang(inbound - f.yaw)) < 1.4;
        const glide = 0.8 + Math.max(0, along - 22) * 0.3, ground = heightAt(f.x, f.z) > 0.1 ? floorAt(f.x, f.z) : 0;
        vyWant = clampIn((Math.max(glide, ground) - f.y) * 2, -13, 10);
        speedWant = CRUISE * (near ? clampIn(0.42 + along / 260, 0.42, 0.95) : 1);
        f.stage = near && along < h.appD + 10 ? "final" : "fly";
        // the last stretch: eased onto the line, as a pilot would side-slip; nobody sees a plane miss its pier
        if (near && along < h.appD) { const pull = Math.min(1, 1.6 * dt) * (along < TOUCH + 20 ? 1 : 0.4); f.x -= h.app.z * side * pull; f.z += h.app.x * side * pull; f.yaw = ang(f.yaw + ang(inbound - f.yaw) * pull * 0.8); }
        if (lined && f.y < 2.4 && along < TOUCH + 8) { f.stage = "touch"; f.t = 0; }
        else if ((along < 4 && f.y > 4) || Math.abs(side) > 150) { f.leg = "approach"; f.stage = "fly"; } // too high at the pier, or blown far off the line: round again
      }
    } else if (f.stage === "final") f.stage = "fly";
    if (!f.auto && input) {
      turn = clampIn(input.turn, -1, 1); vyWant = clampIn(input.climb, -1, 1) * 15;
      speedWant = CRUISE * (input.boost ? BOOST : 1) * (1 + Math.max(0, -input.climb) * 0.15);
    }
  }
  // the edge of the world turns it back towards the middle, gently, whoever is flying
  const inX = f.x < B.x0 + EDGE ? 1 : f.x > B.x1 - EDGE ? -1 : 0, inZ = f.z < B.z0 + EDGE ? 1 : f.z > B.z1 - EDGE ? -1 : 0;
  if ((inX || inZ) && f.stage !== "final") { const home = Math.atan2((B.x0 + B.x1) / 2 - f.x, (B.z0 + B.z1) / 2 - f.z); turn = clampIn(ang(home - f.yaw) * 2, -1, 1); }

  f.speed = damp(f.speed, speedWant, 1.2, dt);
  const yawRate = turn * 1.05 * clampIn(CRUISE / Math.max(f.speed, 1), 1, 1.8); // slower, it turns tighter
  f.yaw = ang(f.yaw + yawRate * dt);
  f.roll = damp(f.roll, -turn * 0.62, 3, dt);
  // the safe height here and a second and a half ahead, so it rises before a hill or a roof, not into it
  const ahead = Math.max(20, f.speed * 1.5), landing = f.stage === "final" || f.stage === "touch";
  const floor = Math.max(floorAt(f.x, f.z), floorAt(f.x + Math.sin(f.yaw) * ahead * 0.5, f.z + Math.cos(f.yaw) * ahead * 0.5), floorAt(f.x + Math.sin(f.yaw) * ahead, f.z + Math.cos(f.yaw) * ahead));
  // never into a hill or a roof: below the safe height it is lifted, whatever the stick says
  let vy = vyWant;
  if (!landing && f.y < floor + 3) vy = Math.max(vy, (floor + 3 - f.y) * 3);
  if (f.y > CEILING) vy = Math.min(vy, 0);
  f.y += vy * dt;
  f.pitch = damp(f.pitch, -Math.atan2(vy, Math.max(8, f.speed)) * 0.9, 4, dt);
  f.x = clampIn(f.x + Math.sin(f.yaw) * f.speed * dt, B.x0 + 2, B.x1 - 2); f.z = clampIn(f.z + Math.cos(f.yaw) * f.speed * dt, B.z0 + 2, B.z1 - 2);
  if (f.stage === "fly") f.y = Math.max(f.y, floorAt(f.x, f.z)); // the last word: never inside anything
  if (landing) f.y = Math.max(f.y, Math.max(heightAt(f.x, f.z), 0) + 0.9);
  return false;
}
/** Seconds left to the pier on autopilot, roughly, for the card on screen. */
export function eta(f: Flight) {
  if (!f.auto) return null;
  const h = f.auto, a = approachOf(h), d = f.leg === "approach" ? hyp(a.x - f.x, a.z - f.z) + h.appD : hyp(h.spot.x - f.x, h.spot.z - f.z);
  return Math.max(1, Math.round(d / Math.max(14, f.speed || CRUISE) + (f.stage === "touch" ? 3 : 4)));
}
export const nearestHangar = (x: number, z: number) => HANGARS.reduce((b, h) => (hyp(h.spot.x - x, h.spot.z - z) < hyp(b.spot.x - x, b.spot.z - z) ? h : b), HANGARS[0]);

// ------------------------------------------------------------------ the model
export const SEAT = { y: 1.55, z: -0.35 };
export const PLANE_PAINT = [0xe2703f, 0x2f7fc0, 0xf6c544, 0x2fa8a0, 0xd9493f, 0x8a5cc4, 0x3f8a5a, 0xf28aa8, 0x35508c, 0xb5694a];
export type PlaneParts = { base: THREE.BufferGeometry; glow: THREE.BufferGeometry; shiny: THREE.BufferGeometry; paint: THREE.BufferGeometry; prop: THREE.BufferGeometry; disc: THREE.BufferGeometry };
const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
export function planeGeometry(): PlaneParts {
  const k = new Kit(), paint = new Kit(), pk = new Kit(), CREAM = 0xfdf3df, WOOD = 0xa9744a, DARK = 0x3c4656, SILVER = 0xc9ced6;
  // the body: a fat rounded fuselage tapering to the tail, in the plane's colour, a cream belly stripe
  const body = new THREE.LatheGeometry([[0, -3.4], [0.22, -3.3], [0.45, -2.6], [0.78, -1.2], [0.98, 0.2], [1.02, 1.1], [0.95, 1.9], [0.72, 2.35]].map(([r, z]) => new THREE.Vector2(r, z)), 24);
  body.rotateX(Math.PI / 2); body.scale(1, 0.95, -1);
  paint.add(body, 0xffffff, M(0, 1.25, 0.2));
  k.add(new THREE.TorusGeometry(0.98, 0.07, 6, 28), CREAM, M(0, 1.25, 0.9));
  k.add(new THREE.TorusGeometry(0.62, 0.06, 6, 24), CREAM, M(0, 1.25, -1.9, 1, 0.95));
  // the cockpit: an opening with a padded rim, a little windscreen in front
  k.add(new THREE.TorusGeometry(0.62, 0.12, 8, 24).rotateX(Math.PI / 2), 0x7d5533, M(0, 2.12, SEAT.z, 1, 1, 1.15));
  k.add(new THREE.CylinderGeometry(0.56, 0.56, 0.1, 20), 0x3b2b20, M(0, 2.02, SEAT.z, 1, 1, 1.15));
  const ws = new THREE.SphereGeometry(0.62, 16, 8, -Math.PI * 0.42, Math.PI * 0.84, 0, Math.PI / 2.4); k.add(ws, 0xdff4ff, M(0, 2.05, SEAT.z + 0.55, 1, 0.8, 0.5), "shiny");
  // the nose: a silver cowl, a spinner, the propeller (spun separately)
  k.add(new THREE.CylinderGeometry(0.72, 0.9, 0.55, 22).rotateX(Math.PI / 2), SILVER, M(0, 1.25, 2.55), "shiny");
  k.add(new THREE.ConeGeometry(0.26, 0.5, 14).rotateX(Math.PI / 2), 0xf6c544, M(0, 1.25, 3.05));
  for (const s of [-1, 1]) pk.add(new THREE.CapsuleGeometry(0.11, 1.35, 3, 6), WOOD, M(s * 0.82, 0, 0, 1.25, 1, 0.45, 0, 0, Math.PI / 2 + s * 0.12));
  // two wings, upper and lower, rounded at the tips, with struts and wires between
  for (const [y, w, d, c] of [[2.75, 8.8, 1.55, "paint"], [0.95, 7.6, 1.4, "paint"]] as const) {
    const wing = new THREE.CapsuleGeometry(d / 2, w - d, 4, 12); wing.rotateZ(Math.PI / 2); wing.scale(1, 0.15, 1);
    (c === "paint" ? paint : k).add(wing, 0xffffff, M(0, y, 0.55));
    // cream tips
    for (const s of [-1, 1]) k.add(new THREE.SphereGeometry(d / 2 + 0.01, 12, 8), CREAM, M(s * (w / 2 - d / 2 + 0.02), y, 0.55, 0.42, 0.16, 1));
  }
  for (const s of [-1, 1]) for (const z of [0.1, 1.0]) k.add(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 6), WOOD, M(s * 2.9, 1.85, z));
  for (const s of [-1, 1]) k.add(new THREE.CylinderGeometry(0.02, 0.02, 3.4, 3), DARK, M(s * 2.9, 1.85, 0.55, 1, 1, 1, 0.55, 0, 0));
  for (const s of [-1, 1]) k.add(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), WOOD, M(s * 0.55, 2.4, 0.95, 1, 1, 1, 0, 0, s * 0.45));
  // the tail: a fin and a tailplane, a stripe on the fin
  const fin = new THREE.CapsuleGeometry(0.42, 0.6, 3, 10); fin.scale(0.18, 1, 1); paint.add(fin, 0xffffff, M(0, 1.95, -3.05, 1, 1, 1, -0.5, 0, 0));
  k.add(new THREE.BoxGeometry(0.1, 0.25, 0.5), CREAM, M(0, 2.3, -3.25, 1, 1, 1, -0.5, 0, 0));
  const tp = new THREE.CapsuleGeometry(0.42, 2.2, 3, 10); tp.rotateZ(Math.PI / 2); tp.scale(1, 0.14, 1); paint.add(tp, 0xffffff, M(0, 1.38, -3.1));
  // the floats it lands on, cream with a dark keel, and their struts
  for (const s of [-1, 1]) {
    const fl = new THREE.CapsuleGeometry(0.36, 4.2, 4, 12); fl.rotateX(Math.PI / 2); k.add(fl, CREAM, M(s * 1.55, 0.18, 0.5, 1, 0.75, 1));
    k.add(new THREE.BoxGeometry(0.08, 0.1, 4.2), DARK, M(s * 1.55, -0.1, 0.5));
    for (const z of [-0.3, 1.4]) k.add(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6), WOOD, M(s * 1.05, 0.62, z, 1, 1, 1, 0, 0, s * 0.62));
  }
  // a pennant on the tail and a lamp at each wingtip (red and green, as real ones have)
  k.ball(0.12, 0xff4a4a, -4.38, 2.75, 0.55, 1, 1, 1, "glow"); k.ball(0.12, 0x5aff8a, 4.38, 2.75, 0.55, 1, 1, 1, "glow");
  // the blur of a fast propeller: a faint disc
  const disc = new THREE.CircleGeometry(1.5, 32);
  return { base: k.merged("base")!, glow: k.merged("glow")!, shiny: k.merged("shiny")!, paint: paint.merged("base")!, prop: pk.merged("base")!, disc };
}
