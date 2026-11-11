import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { BOXES, BRIDGES, DOORS, FOUNTAIN, HOUSES, LANDMARKS, NOTICE, TOWN_Y, heightAt, type House, type Landmark, type WorldPlaceId, hyp } from "./layout";
import type { Look } from "./looks";
import { clay, clayLevel } from "./clay";

/* The town, built in code from a small kit of chunky pieces so it reads as one toy-like place, and costs a few
   hundred KB less than modelled buildings would. Each building is built with its front towards +z, then turned
   to face its door. */

type Bucket = "base" | "glow" | "shiny";
const M = () => new THREE.Matrix4();
const tmpC = new THREE.Color();

export class Kit {
  private parts: Record<Bucket, THREE.BufferGeometry[]> = { base: [], glow: [], shiny: [] };
  signs: Array<{ text: string; matrix: THREE.Matrix4; w: number; h: number }> = [];
  constructor(public base: THREE.Matrix4 = M()) {}
  private at(x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1) {
    return M().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(sx, sy, sz));
  }
  add(g: THREE.BufferGeometry, color: number, m: THREE.Matrix4 = M(), bucket: Bucket = "base") {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.applyMatrix4(M().multiplyMatrices(this.base, m));
    for (const k of Object.keys(geo.attributes)) if (k !== "position" && k !== "normal") geo.deleteAttribute(k);
    tmpC.set(color);
    const n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b; }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.parts[bucket].push(geo);
  }
  /** Boxes, cylinders and the rest stand on `y`. */
  /** Big boxes (walls, slabs, benches) get softly rounded edges, as if pressed from clay; small trim stays crisp. */
  box(w: number, h: number, d: number, c: number, x: number, y: number, z: number, ry = 0, b: Bucket = "base") {
    const lo = Math.min(w, h, d), hi = Math.max(w, h, d), soft = clayLevel() >= 1 && b === "base" && lo >= 0.45 && hi >= 2.2;
    this.add(soft ? new RoundedBoxGeometry(w, h, d, 1, Math.min(0.18, lo * 0.24)) : new THREE.BoxGeometry(w, h, d), c, this.at(x, y + h / 2, z, ry), b);
  }
  rbox(w: number, h: number, d: number, c: number, x: number, y: number, z: number, r = 0.35, ry = 0) { this.add(new RoundedBoxGeometry(w, h, d, 2, r), c, this.at(x, y + h / 2, z, ry)); }
  cyl(rTop: number, rBot: number, h: number, c: number, x: number, y: number, z: number, seg = 20, b: Bucket = "base") { this.add(new THREE.CylinderGeometry(rTop, rBot, h, seg), c, this.at(x, y + h / 2, z), b); }
  ell(rx: number, rz: number, h: number, c: number, x: number, y: number, z: number, open = false, seg = 48) { this.add(new THREE.CylinderGeometry(1, 1, h, seg, 1, open), c, this.at(x, y + h / 2, z, 0, rx, 1, rz)); }
  ring(ro: number, ri: number, kz: number, c: number, x: number, y: number, z: number, seg = 48) { const g = new THREE.RingGeometry(ri, ro, seg); g.rotateX(-Math.PI / 2); this.add(g, c, this.at(x, y, z, 0, 1, 1, kz)); }
  ball(r: number, c: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, b: Bucket = "base") { this.add(new THREE.SphereGeometry(r, 18, 12), c, this.at(x, y, z, 0, sx, sy, sz), b); }
  torus(R: number, r: number, c: number, x: number, y: number, z: number, ry = 0, b: Bucket = "base") { this.add(new THREE.TorusGeometry(R, r, 8, 28), c, this.at(x, y, z, ry), b); }
  cone(r: number, h: number, c: number, x: number, y: number, z: number, seg = 20) { this.add(new THREE.ConeGeometry(r, h, seg), c, this.at(x, y + h / 2, z)); }
  pyr(w: number, h: number, d: number, c: number, x: number, y: number, z: number) { const g = new THREE.ConeGeometry(Math.SQRT1_2, h, 4); g.rotateY(Math.PI / 4); this.add(g, c, this.at(x, y + h / 2, z, 0, w, 1, d)); }
  lathe(pts: Array<[number, number]>, c: number, x: number, y: number, z: number, b: Bucket = "base") { this.add(new THREE.LatheGeometry(pts.map(([u, v]) => new THREE.Vector2(u, v)), 28), c, this.at(x, y, z), b); }
  /** A pitched roof, its ridge along x. */
  gable(w: number, h: number, d: number, c: number, x: number, y: number, z: number, ry = 0) {
    const W = w / 2, D = d / 2, q = [-W, 0, D, W, 0, D, W, h, 0, -W, 0, D, W, h, 0, -W, h, 0, W, 0, -D, -W, 0, -D, -W, h, 0, W, 0, -D, -W, h, 0, W, h, 0, W, 0, D, W, 0, -D, W, h, 0, -W, 0, -D, -W, 0, D, -W, h, 0];
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(q), 3)); g.computeVertexNormals();
    this.add(g, c, this.at(x, y, z, ry));
  }
  /** A glowing window in its frame, on a wall facing +z unless turned. */
  win(x: number, y: number, z: number, w = 1.6, h = 2.2, ry = 0, frame = 0xfff4dd) {
    this.add(new THREE.BoxGeometry(w + 0.36, h + 0.36, 0.14), frame, this.at(x, y + h / 2, z, ry));
    const dx = Math.sin(ry) * 0.09, dz = Math.cos(ry) * 0.09;
    this.add(new THREE.BoxGeometry(w, h, 0.1), 0xffd27a, this.at(x + dx, y + h / 2, z + dz, ry), "glow");
    this.add(new THREE.BoxGeometry(0.1, h, 0.13), frame, this.at(x + dx, y + h / 2, z + dz, ry));
    this.add(new THREE.BoxGeometry(w, 0.1, 0.13), frame, this.at(x + dx, y + h / 2, z + dz, ry));
  }
  door(x: number, z: number, w = 2.6, h = 3.8, c = 0x7a4a2a) {
    this.box(w + 0.5, h + 0.3, 0.2, 0xfff4dd, x, 0, z);
    this.box(w, h, 0.28, c, x, 0, z + 0.06);
    this.add(new THREE.IcosahedronGeometry(0.13, 1), 0xf2c14e, this.at(x + w * 0.34, h * 0.48, z + 0.26), "shiny");
    this.box(w + 1.2, 0.3, 1.5, 0xd8c8a8, x, 0, z + 0.7);
  }
  awning(x: number, y: number, z: number, w: number, depth: number, a: number, b: number) {
    const n = Math.max(3, Math.round(w / 0.9)), sw = w / n, tilt = 0.5;
    for (let i = 0; i < n; i++) {
      const g = new THREE.BoxGeometry(sw, 0.12, depth); g.rotateX(tilt);
      this.add(g, i % 2 ? a : b, this.at(x - w / 2 + sw * (i + 0.5), y, z + (depth / 2) * Math.cos(tilt)));
    }
  }
  flag(x: number, y: number, z: number, c: number, h = 4) { this.cyl(0.07, 0.09, h, 0x8a6a4a, x, y, z, 6); const g = new THREE.BoxGeometry(1.7, 0.95, 0.06); this.add(g, c, this.at(x + 0.9, y + h - 0.55, z)); }
  sign(text: string, x: number, y: number, z: number, w = 7, h = 1.5) {
    this.rbox(w + 0.5, h + 0.45, 0.3, 0x6b4426, x, y, z, 0.12);
    this.signs.push({ text, matrix: M().multiplyMatrices(this.base, this.at(x, y + (h + 0.45) / 2, z + 0.17)), w, h });
  }
  merged(b: Bucket) { return this.parts[b].length ? mergeGeometries(this.parts[b], false) : null; }
}

const CREAM = 0xfdf0d8, STONE = 0xd9d2c3, STONE2 = 0xbfb6a6, TERRA = 0xd9663f, TEAL = 0x2fa8a0, BLUE = 0x4f7fd0, NAVY = 0x35508c, PINK = 0xf28aa8, YELLOW = 0xf6c544, PLUM = 0x8a5cc4, GREEN = 0x5fae6a, WOOD = 0xa9744a, GOLD = 0xf2b632;

const rowWin = (k: Kit, w: number, z: number, y: number, n: number, skipMid = false, h = 2.2) => {
  for (let i = 0; i < n; i++) { const x = -w / 2 + (w * (i + 0.5)) / n; if (skipMid && Math.abs(x) < w / n / 1.4) continue; k.win(x, y, z, 1.6, h); }
};
const sideWin = (k: Kit, w: number, d: number, y: number, n: number) => {
  for (let i = 0; i < n; i++) { const z = -d / 2 + (d * (i + 0.5)) / n; k.win(w / 2 + 0.02, y, z, 1.6, 2.2, Math.PI / 2); k.win(-w / 2 - 0.02, y, z, 1.6, 2.2, -Math.PI / 2); }
};

/** A shop front on Kibble Quay: the same small building, told apart by its colours and what stands on its roof. */
const kiosk = (sign: string, wall: number, trim: number, top: (k: Kit, y: number) => void) => (k: Kit, w: number, d: number) => {
  k.box(w, 1.7, d, STONE2, 0, -1.6, 0); k.rbox(w - 1, 7, d - 1, wall, 0, 0, 0, 0.3); k.rbox(w, 0.9, d, trim, 0, 7, 0, 0.22);
  k.door(0, d / 2 - 0.45, 2.6, 3.8, trim); k.win(-w / 2 + 2.9, 1.5, d / 2 - 0.45, 2.3, 2.5); k.win(w / 2 - 2.9, 1.5, d / 2 - 0.45, 2.3, 2.5);
  k.sign(sign, 0, 4.7, d / 2 + 0.1, 7, 1.15);
  top(k, 7.9);
};
const flat = (k: Kit, g: THREE.BufferGeometry, c: number, x: number, y: number, z: number, rx: number, rz: number, b: Bucket = "base") => k.add(g, c, M().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(1, 1, 1)), b);
const heart = (k: Kit, x: number, y: number, z: number, c: number, s = 1) => {
  k.ball(0.75 * s, c, x - 0.55 * s, y + 0.7 * s, z, 1, 1, 0.5, "glow"); k.ball(0.75 * s, c, x + 0.55 * s, y + 0.7 * s, z, 1, 1, 0.5, "glow");
  k.add(new THREE.ConeGeometry(1.2 * s, 1.5 * s, 4).rotateX(Math.PI).rotateY(Math.PI / 4), c, M().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(0.98, 1, 0.4)), "glow");
};

const BUILD: Record<Exclude<WorldPlaceId, "lawn">, (k: Kit, w: number, d: number) => void> = {
  predict: kiosk("PREDICT", 0xdcd0f4, PLUM, (k, y) => {
    k.cyl(1.3, 1.9, 1, 0x5c3f8f, 0, y, 0, 18); k.torus(1.5, 0.22, GOLD, 0, y + 1.1, 0, 0, "shiny"); k.ball(2.5, 0xb79cff, 0, y + 3.4, 0, 1, 1, 1, "glow");
    for (const [x, h, z] of [[-3.4, 5, 0.6], [3.2, 6.2, -0.4], [2.2, 3.1, 1.4]]) k.ball(0.28, 0xfff2c4, x, y + h, z, 1, 1, 1, "glow");
  }),
  trade: kiosk("TRADE", 0xbfe0e0, 0x1d2a3f, (k, y) => {
    for (const x of [-3, 3]) k.box(0.4, 1.3, 0.4, 0x1d2a3f, x, y, 0);
    k.rbox(9, 4.6, 0.5, 0x1d2a3f, 0, y + 1.1, 0, 0.14);
    const bars: Array<[number, number, boolean]> = [[1.2, 1.6, true], [1.9, 1.4, false], [2.2, 2, true], [2.9, 1.3, false], [3.1, 2.2, true]];
    bars.forEach(([up, h, g], i) => { const x = -3.2 + i * 1.6; k.box(0.1, h + 0.7, 0.1, 0xe8e4d8, x, y + 1.1 + up - 0.3, 0.34, 0, "glow"); k.box(0.8, h, 0.1, g ? 0x7cffb0 : 0xff8a7a, x, y + 1.1 + up, 0.3, 0, "glow"); });
  }),
  earn: kiosk("EARN", 0xf6e6b4, 0x3f8a5a, (k, y) => {
    ([[-2.6, 5], [0.2, 8], [2.9, 3]] as Array<[number, number]>).forEach(([x, n]) => { for (let i = 0; i < n; i++) k.cyl(1.35, 1.35, 0.46, i % 2 ? 0xf6c544 : GOLD, x + (i % 3) * 0.06, y + i * 0.5, 0, 24, "shiny"); });
  }),
  lottery: kiosk("LOTTERY", 0xf8d2b8, TERRA, (k, y) => {
    k.box(0.7, 3.6, 0.7, 0x8a5a36, 0, y, -0.5); const cy = y + 4, R = 3.1, c = [TERRA, YELLOW, TEAL, PINK, BLUE, GREEN, PLUM, 0xffffff];
    k.torus(R, 0.26, GOLD, 0, cy, 0, 0, "shiny"); k.ball(0.55, GOLD, 0, cy, 0.2, 1, 1, 1, "shiny");
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; flat(k, new THREE.BoxGeometry(0.14, R * 1.96, 0.1), 0xfff4dd, 0, cy, 0, 0, a); k.ball(0.58, c[i], Math.sin(a) * R, cy + Math.cos(a) * R, 0.2, 1, 1, 1, "glow"); }
  }),
  hire: kiosk("HIRE A PET", 0xe7d6bf, 0x8a5a36, (k, y) => {
    k.rbox(6.4, 4, 1.8, 0x8a5a36, 0, y + 0.1, 0, 0.4); k.torus(1.05, 0.2, GOLD, 0, y + 4.2, 0, 0, "shiny"); k.box(6.5, 0.32, 1.9, 0x6b4426, 0, y + 2.2, 0); k.box(1, 0.8, 2, GOLD, 0, y + 1.9, 0, 0, "shiny");
  }),
  stats: kiosk("STATS", 0xd6e4f5, BLUE, (k, y) => {
    ([[-3, 1.8, TEAL], [-1, 3.3, YELLOW], [1, 2.5, TERRA], [3, 5, GREEN]] as Array<[number, number, number]>).forEach(([x, h, c]) => k.rbox(1.6, h, 1.6, c, x, y, 0, 0.14));
  }),
  prove: kiosk("PROVER", 0xd8f0e4, 0x2f7f70, (k, y) => {
    flat(k, new THREE.CylinderGeometry(2.25, 2.25, 0.14, 32), 0xbfeaff, -0.5, y + 4.4, 0, Math.PI / 2, 0, "glow"); k.torus(2.3, 0.36, GOLD, -0.5, y + 4.4, 0, 0, "shiny");
    flat(k, new THREE.BoxGeometry(0.7, 3.4, 0.5), 0x7a4a2a, 2.15, y + 1.5, 0, 0, 0.72);
  }),
  judges: kiosk("JUDGES", 0xf0e6d2, NAVY, (k, y) => {
    k.cyl(0.28, 0.4, 5, GOLD, 0, y, 0, 12, "shiny"); k.ball(0.55, GOLD, 0, y + 5.3, 0, 1, 1, 1, "shiny"); k.box(8, 0.26, 0.26, GOLD, 0, y + 4.7, 0, 0, "shiny");
    for (const x of [-3.7, 3.7]) { k.box(0.08, 2.3, 0.08, 0xe8e4d8, x, y + 2.5, 0); k.cyl(1.6, 1, 0.34, GOLD, x, y + 2.2, 0, 22, "shiny"); }
  }),
  my: kiosk("MY PETS", 0xfbdde6, 0xd8567f, (k, y) => {
    k.ball(2.2, PINK, 0, y + 2.2, 0, 1, 0.84, 0.5); for (const [x, h] of [[-2.2, 3.8], [-0.8, 4.9], [0.8, 4.9], [2.2, 3.8]]) k.ball(0.85, PINK, x, y + h, 0, 1, 1.15, 0.5);
  }),
  adopt: kiosk("ADOPT", 0xdff0d0, GREEN, (k, y) => {
    k.ball(2.5, 0xfff4e0, 0, y + 3.3, 0, 1, 1.32, 1); heart(k, 0, y + 2.8, 2.45, PINK, 0.85);
    for (const [x, h, z] of [[-1.6, 5, 1.4], [1.7, 4.7, 1.2], [-2, 2.4, 1.1]]) k.ball(0.4, 0x8fd0a0, x, y + h, z, 1, 1, 0.5);
  }),

  arena(k, w, d) {
    const rx = w / 2 - 0.3, kz = (d - 0.6) / (w - 0.6);
    k.ell(rx, rx * kz, 1, STONE2, 0, 0, 0);
    k.ell(rx - 0.3, (rx - 0.3) * kz, 6.2, STONE, 0, 0, 0, true);
    k.ell(rx - 1.2, (rx - 1.2) * kz, 6.2, 0xc9bfae, 0, 0, 0, true);
    k.ring(rx - 0.3, rx - 1.2, kz, 0xefe6d6, 0, 6.2, 0);
    for (let i = 0; i < 3; i++) { const o = rx - 1.2 - i * 1.5, ins = o - 1.5, y = 5.2 - i * 1.5; k.ring(o, ins, kz, [TERRA, CREAM, BLUE][i], 0, y, 0); k.ell(ins, ins * kz, 1.5, STONE2, 0, y - 1.5, 0, true); }
    k.ell(rx - 5.7, (rx - 5.7) * kz, 0.3, 0xecd7a4, 0, 0.5, 0);
    const n = 30;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, x = Math.cos(a) * rx, z = Math.sin(a) * rx * kz; k.box(0.9, 7.2, 0.9, CREAM, x, 0, z, -a); if (i % 3 === 0) k.flag(x, 7.2, z, [TERRA, YELLOW, TEAL][(i / 3) % 3], 3.2); }
    k.ell(rx + 0.25, (rx + 0.25) * kz, 0.8, CREAM, 0, 7.2, 0, true);
    k.rbox(10, 10, 3, CREAM, 0, 0, d / 2 - 1, 0.4); k.box(5, 6.4, 3.3, 0x4a3a30, 0, 0, d / 2 - 1);
    k.add(new THREE.CylinderGeometry(2.5, 2.5, 3.3, 24), 0x4a3a30, M().compose(new THREE.Vector3(0, 6.4, d / 2 - 1), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)));
    k.gable(11.5, 2.6, 4, TERRA, 0, 10, d / 2 - 1);
    k.sign("THE ARENA", 0, 9.6 - 2.2, d / 2 + 0.7, 7, 1.3);
  },
  trophy(k, w, d) {
    const R = Math.min(w, d) / 2;
    k.cyl(R, R + 0.3, 1.2, STONE, 0, 0, 0, 40); k.cyl(R - 2, R - 1.8, 1.2, CREAM, 0, 1.2, 0, 40); k.cyl(R - 4.4, R - 4, 1.4, STONE, 0, 2.4, 0, 32);
    k.lathe([[0, 0], [2.2, 0], [2.1, 0.5], [0.8, 1.2], [0.6, 2.8], [1.2, 3.8], [3.1, 4.8], [3.7, 7.2], [3.5, 9.2], [3.2, 9.2], [3.2, 7.2], [2.7, 5.4], [0, 4.8]], GOLD, 0, 3.8, 0, "shiny");
    k.torus(1.7, 0.3, GOLD, 4, 11, 0, 0, "shiny"); k.torus(1.7, 0.3, GOLD, -4, 11, 0, 0, "shiny");
    for (const [x, z] of [[-R + 1, -R + 1], [R - 1, -R + 1], [-R + 1, R - 1], [R - 1, R - 1]]) k.flag(x * 0.9, 0, z * 0.9, YELLOW, 7);
    k.sign("THE CUP", 0, 0.3, R + 0.4, 5.2, 1.3);
  },
  exchange(k, w, d) {
    k.box(w, 0.7, d, STONE2, 0, 0, 0); k.box(w - 1.2, 0.7, d - 1.2, STONE, 0, 0.7, 0);
    const h = 11; k.rbox(w - 4, h, d - 4.5, CREAM, 0, 1.4, -1.2, 0.25);
    for (let i = 0; i < 6; i++) { const x = -w / 2 + 2 + ((w - 4) * i) / 5; if (Math.abs(x) < 2.6) continue; k.cyl(0.62, 0.72, h - 1, 0xf6efdf, x, 1.4, d / 2 - 1.6, 16); k.cyl(0.92, 0.92, 0.4, STONE, x, 1.4 + h - 1, d / 2 - 1.6, 12); }
    k.box(w - 1, 1.1, d - 1, STONE, 0, 1.4 + h - 0.1, 0); k.gable(d, 4.2, w - 1, TEAL, 0, 2.4 + h, 0, Math.PI / 2);
    k.door(0, d / 2 - 3.3, 3.2, 5); k.win(-5, 7, d / 2 - 3.3, 2.2, 3); k.win(5, 7, d / 2 - 3.3, 2.2, 3);
    // the odds board
    k.rbox(10, 3.6, 0.5, 0x1d2a3f, 0, 7.6, d / 2 - 3.2, 0.14);
    for (let i = 0; i < 7; i++) { const bh = 0.5 + Math.abs(Math.sin(i * 1.9)) * 1.9 + i * 0.09; k.box(0.8, bh, 0.1, i % 2 ? 0x7cffb0 : 0xffd27a, -3.9 + i * 1.3, 8, d / 2 - 2.9, 0, "glow"); }
    // (proud of the roof's front, which comes out past the wall: set back under it, the top half of the name was hidden)
    k.sign("KIBBLE ODDS", 0, 1.4 + h - 0.1, d / 2 + 0.22, 8, 1.3);
  },
  library(k, w, d) {
    k.rbox(w - 3, 13, d - 2, 0xb5694a, -1.4, 0, 0, 0.3); k.gable(d + 1, 5, w - 1.2, NAVY, -1.4, 13, 0, Math.PI / 2);
    for (let y = 2.4; y < 11; y += 4.6) { for (let i = 0; i < 4; i++) { const x = -1.4 + -(w - 3) / 2 + ((w - 3) * (i + 0.5)) / 4; if (y < 4 && Math.abs(x + 1.4) < 3.5) continue; k.win(x, y, d / 2 - 0.9, 1.9, 3); } }
    sideWin(k, w - 6, d - 2, 4, 3);
    const tx = w / 2 - 4; k.cyl(3.6, 3.9, 17, CREAM, tx, 0, d / 2 - 4, 28); k.cone(4.6, 7, NAVY, tx, 17, d / 2 - 4, 28); for (let a = 0; a < 6; a += 2) k.win(tx + Math.sin(a - 1) * 3.75, 11, d / 2 - 4 + Math.cos(a - 1) * 3.75, 1.3, 2.6, a - 1);
    k.door(-1.4, d / 2 - 0.9, 3.2, 4.6);
    // an open book over the door
    k.box(3, 0.3, 2, 0xfdf6e6, -3, 5.8, d / 2 - 0.2, 0.2); k.box(3, 0.3, 2, 0xfdf6e6, 0.2, 5.8, d / 2 - 0.2, -0.2); k.box(6.4, 0.2, 2.3, 0x9c3b3b, -1.4, 5.55, d / 2 - 0.2);
    k.sign("LIBRARY", -1.4, 0.3 + 6.6, d / 2 - 0.65, 5.6, 1.2);
  },
  townhall(k, w, d) {
    k.box(w, 0.8, d, STONE2, 0, 0, 0); k.rbox(w - 1.5, 9, d - 3, 0xeadcc0, 0, 0.8, -0.5, 0.25);
    k.gable(w, 4.5, d - 1, TERRA, 0, 9.8, -0.5);
    rowWin(k, w - 4, d / 2 - 1.9, 5.8, 8, true, 2.4); rowWin(k, w - 4, d / 2 - 1.9, 1.9, 8, true, 2.4);
    for (const x of [-4.4, 4.4, -8.2, 8.2]) k.cyl(0.6, 0.7, 8.6, 0xfaf3e3, x, 0.8, d / 2 - 0.5, 16);
    k.box(19, 1, 3.4, CREAM, 0, 9.4, d / 2 - 1.2); k.gable(19.6, 2.6, 3.8, TERRA, 0, 10.4, d / 2 - 1.2);
    k.door(0, d / 2 - 1.9, 3.6, 5);
    // the clock tower
    k.rbox(7, 13, 7, CREAM, 0, 9.5, -2, 0.2); k.pyr(9.4, 7, 9.4, TERRA, 0, 22.5, -2);
    k.add(new THREE.CylinderGeometry(2.5, 2.5, 0.25, 32), 0xfff2c4, M().compose(new THREE.Vector3(0, 18.4, 1.55), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)), "glow");
    k.torus(2.55, 0.2, GOLD, 0, 18.4, 1.6, 0, "shiny"); k.box(0.2, 2, 0.1, 0x33291f, 0, 18.4, 1.75); k.box(1.5, 0.2, 0.1, 0x33291f, 0.7, 18.3, 1.75);
    k.sign("TOWN HALL", 0, 10.6, d / 2 + 0.6, 7, 1.3);
  },
  shelter(k, w, d) {
    k.rbox(w - 2, 6.4, d - 2, 0xf3d9b8, 0, 0, 0, 0.3); k.gable(w + 0.4, 4.6, d + 0.8, 0x6d9f58, 0, 6.4, 0);
    k.box(1.6, 6, 1.6, 0xb5694a, w / 2 - 4, 7, -2); k.box(2, 0.5, 2, CREAM, w / 2 - 4, 13, -2);
    k.door(0, d / 2 - 0.95); k.win(-5.2, 2, d / 2 - 0.95); k.win(5.2, 2, d / 2 - 0.95); sideWin(k, w - 2, d - 2, 2, 2);
    // a heart over the door
    k.ball(0.75, PINK, -0.55, 5.1, d / 2 - 0.6, 1, 1, 0.5, "glow"); k.ball(0.75, PINK, 0.55, 5.1, d / 2 - 0.6, 1, 1, 0.5, "glow"); k.add(new THREE.ConeGeometry(1.2, 1.5, 4).rotateX(Math.PI).rotateY(Math.PI / 4), PINK, M().compose(new THREE.Vector3(0, 4.4, d / 2 - 0.6), new THREE.Quaternion(), new THREE.Vector3(0.98, 1, 0.4)), "glow");
    for (let i = -w / 2 + 0.5; i <= w / 2 - 0.5; i += 1.5) if (Math.abs(i) > 2.6) { k.box(0.22, 1.5, 0.2, 0xfaf3e3, i, 0, d / 2 + 0.9); }
    k.box(5.5, 0.16, 0.12, 0xfaf3e3, -w / 2 + 3.4, 1, d / 2 + 0.9); k.box(5.5, 0.16, 0.12, 0xfaf3e3, w / 2 - 3.4, 1, d / 2 + 0.9);
    k.sign("SHELTER", 0, 8, d / 2 - 0.6 + 0.7, 5, 1.1);
  },
  workshop(k, w, d) {
    k.rbox(w - 1, 7.5, d - 1, 0x93a4b8, 0, 0, 0, 0.2);
    for (let i = 0; i < 4; i++) { const x = -w / 2 + 3.2 + i * ((w - 6.4) / 3); k.gable(d - 0.4, 3.2, (w - 1) / 4 + 0.4, 0xd0704a, x, 7.5, 0, Math.PI / 2); }
    k.cyl(0.9, 1.1, 8, 0x6c6f78, w / 2 - 2.6, 7.5, -2.6, 12); k.torus(1, 0.2, 0xc8c8cf, w / 2 - 2.6, 15.5, -2.6, Math.PI / 2);
    k.box(6, 5, 0.3, 0x5b6470, 0, 0, d / 2 - 0.45); for (let y = 0.8; y < 5; y += 0.9) k.box(5.6, 0.1, 0.1, 0x8b95a3, 0, y, d / 2 - 0.25);
    k.win(-8, 2.2, d / 2 - 0.45, 3, 2.4); k.win(8, 2.2, d / 2 - 0.45, 3, 2.4);
    k.torus(1.7, 0.42, GOLD, -7.5, 6.3, d / 2 - 0.05, 0, "shiny"); for (let a = 0; a < 6.28; a += 0.785) { const g = new THREE.BoxGeometry(0.8, 0.9, 0.5); k.add(g, GOLD, M().compose(new THREE.Vector3(-7.5 + Math.cos(a) * 2.3, 6.3 + Math.sin(a) * 2.3, d / 2 - 0.05), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, a)), new THREE.Vector3(1, 1, 1)), "shiny"); }
    k.sign("WORKSHOP", 2, 5.6, d / 2 - 0.25, 6, 1.2);
  },
  diner(k, w, d) {
    k.rbox(w - 2, 6.5, d - 3, 0xf7d9c0, 0, 0, 0, 1.2); k.rbox(w - 1, 1, d - 2, TEAL, 0, 6.5, 0, 0.45);
    for (let i = 0; i < 7; i++) { const x = -w / 2 + 4 + i * ((w - 8) / 6); if (Math.abs(x) < 3) continue; k.win(x, 2.2, (d - 3) / 2 + 0.02, 2.6, 2.4); }
    k.door(0, (d - 3) / 2 + 0.02, 3.2, 4.2, TEAL); k.awning(-9, 5.3, (d - 3) / 2, 11, 2.2, 0xffffff, TERRA); k.awning(9, 5.3, (d - 3) / 2, 11, 2.2, 0xffffff, TERRA);
    // the giant bowl on the roof
    k.lathe([[0, 0], [2.5, 0], [4.6, 1.2], [5.6, 3.4], [5.2, 3.4], [4.1, 1.5], [0, 0.6]], TERRA, 0, 7.5, -1);
    for (let i = 0; i < 36; i++) { const a = i * 2.4, r = Math.sqrt(i / 36) * 4.2; k.ball(0.62, i % 3 ? 0xb97f4e : 0xd49b63, Math.cos(a) * r, 10.4 + (i % 4) * 0.14 - r * 0.08, -1 + Math.sin(a) * r, 1, 0.75, 1); }
    k.sign("THE DINER", 0, 5.2 + 2.5, (d - 3) / 2 + 0.2 + 2, 6.4, 1.3);
  },
  market(k, w, d) {
    const n = 5, sw = w / n;
    const cols: Array<[number, number]> = [[TERRA, 0xffffff], [TEAL, 0xffffff], [YELLOW, 0xffffff], [PLUM, 0xffffff], [PINK, 0xffffff]];
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + sw * (i + 0.5), bw = sw - 1.2;
      k.rbox(bw, 2.3, d - 3, WOOD, x, 0, -0.6, 0.14); k.box(bw + 0.4, 0.2, d - 2.6, 0xe8d4ae, x, 2.3, -0.6);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.3, 6, 0.3, 0x8a5a36, x + (sx * bw) / 2, 0, -0.6 + (sz * (d - 3)) / 2);
      const g = new THREE.BoxGeometry(bw + 1, 0.2, d - 1.8);
      k.add(g, cols[i][0], M().compose(new THREE.Vector3(x, 6.6, -0.6), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0, 0)), new THREE.Vector3(1, 1, 1)));
      for (let s = 0; s < 6; s += 2) { const g2 = new THREE.BoxGeometry((bw + 1) / 6, 0.26, d - 1.76); k.add(g2, cols[i][1], M().compose(new THREE.Vector3(x - (bw + 1) / 2 + ((bw + 1) / 6) * (s + 0.5), 6.62, -0.6), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0, 0)), new THREE.Vector3(1, 1, 1))); }
      for (let c = 0; c < 5; c++) k.ball(0.42, [0xe25a4b, 0xf2a93b, 0x7cc06a, 0xc486d9][(c + i) % 4], x - bw / 2 + 1 + c * ((bw - 2) / 4), 2.85, 0 + (c % 2) * 0.5);
    }
    k.sign("THE MARKET", 0, 7.8, d / 2 - 2, 8, 1.3);
  },
  shop(k, w, d) {
    k.rbox(w - 1, 8, d - 1, 0xf7cfe0, 0, 0, 0, 0.5); k.rbox(w, 1, d, CREAM, 0, 8, 0, 0.3); k.gable(w - 0.6, 3.2, d - 0.4, PLUM, 0, 9, 0);
    k.door(0, d / 2 - 0.45, 3, 4.4, PLUM); k.win(-7.6, 1.4, d / 2 - 0.45, 6, 3.6); k.win(7.6, 1.4, d / 2 - 0.45, 6, 3.6);
    k.awning(-7.6, 5.7, d / 2 - 0.45, 8, 2, 0xffffff, PINK); k.awning(7.6, 5.7, d / 2 - 0.45, 8, 2, 0xffffff, PINK);
    k.ball(1.9, PINK, -2.3, 13.6, 0, 1.15, 0.8, 0.5); k.ball(1.9, PINK, 2.3, 13.6, 0, 1.15, 0.8, 0.5); k.ball(0.85, 0xe0587f, 0, 13.6, 0);
    k.sign("THE SHOP", 0, 6, d / 2 + 0.1, 5.4, 1.2);
  },
  nursery(k, w, d) {
    const R = Math.min(w, d) / 2 - 0.6;
    k.cyl(R + 0.6, R + 0.9, 1, STONE, 0, 0, 0, 40); k.cyl(R, R, 5.5, 0xfff0d0, 0, 1, 0, 40);
    k.add(new THREE.SphereGeometry(R, 40, 18, 0, Math.PI * 2, 0, Math.PI / 2), 0xa8dcef, M().compose(new THREE.Vector3(0, 6.5, 0), new THREE.Quaternion(), new THREE.Vector3(1, 0.72, 1)));
    for (let a = 0; a < 6.28; a += 0.785) { if (Math.abs(a - 0) < 0.1) continue; k.win(Math.sin(a) * (R + 0.02), 2.4, Math.cos(a) * (R + 0.02), 1.7, 2.6, a); }
    k.box(4.6, 5.5, 2, 0xfff0d0, 0, 1, R - 0.3); k.door(0, R + 0.72, 3, 4.2, 0x6fb6d9);
    const eggs: Array<[number, number, number, number]> = [[-w / 2 + 3, d / 2 - 3, 1.8, PINK], [w / 2 - 3, d / 2 - 3, 2.2, YELLOW], [w / 2 - 2.5, -d / 2 + 3.5, 1.7, GREEN], [-w / 2 + 2.8, -d / 2 + 3.2, 2, BLUE]];
    for (const [x, z, r, c] of eggs) { k.ball(r, c, x, r * 1.3, z, 1, 1.34, 1); k.ball(r * 0.34, 0xfff6e0, x + r * 0.45, r * 1.7, z + r * 0.72, 1, 1.1, 0.4); }
    k.ball(2.6, 0xfff4e0, 0, 6.5 + R * 0.72 + 1.6, 0, 1, 1.3, 1);
    k.sign("NURSERY", 0, 7, R + 1, 5.2, 1.1);
  },
};

function fountain(k: Kit) {
  k.cyl(5.1, 5.4, 0.9, STONE, 0, 0, 0, 40); k.cyl(4.5, 4.5, 0.1, 0x6fd8e6, 0, 0.9, 0, 40, "glow"); k.cyl(1.1, 1.5, 3.4, STONE2, 0, 0.9, 0, 18); k.cyl(2.6, 1.2, 0.7, STONE, 0, 4.3, 0, 28); k.cyl(2.2, 2.2, 0.08, 0x6fd8e6, 0, 5, 0, 24, "glow");
  k.cyl(0.42, 0.6, 1.6, STONE2, 0, 5, 0, 12); k.ball(0.75, GOLD, 0, 7.1, 0, 1, 1, 1, "shiny");
}

function noticeBoard(k: Kit) {
  for (const x of [-1.7, 1.7]) k.box(0.3, 3.4, 0.3, 0x7d5533, x, 0, 0);
  k.rbox(4.3, 2.5, 0.28, 0xa9744a, 0, 1.4, 0, 0.1); k.gable(4.9, 0.8, 1, TERRA, 0, 3.4, 0);
  ([[-1.2, 2.5, 0xfff4dd], [-0.1, 2.75, 0xffe9a8], [1.05, 2.4, 0xfff4dd], [-0.7, 1.75, 0xcfe8ff], [0.65, 1.7, 0xffd5dd]] as Array<[number, number, number]>).forEach(([x, y, c], i) => k.box(0.85, 0.74, 0.05, c, x, y, 0.16, (i - 2) * 0.02));
}

function bridge(k: Kit, a: { x: number; z: number }, b: { x: number; z: number }, hw: number) {
  const dx = b.x - a.x, dz = b.z - a.z, len = hyp(dx, dz), ry = Math.atan2(dx, dz), n = Math.round(len / 1.05), nx = dz / len, nz = -dx / len;
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = a.x + dx * t, z = a.z + dz * t;
    k.box(hw * 2 + 0.6, 0.26, 0.92, i % 2 ? 0xa97748 : 0xbb8656, x, 1.26, z, ry);
    if (i % 5 === 0) for (const s of [-1, 1]) { const px = x + nx * (hw + 0.1) * s, pz = z + nz * (hw + 0.1) * s; k.box(0.4, 3.2, 0.4, 0x7d5533, px, -1.4, pz, ry); k.ball(0.26, 0xefdcb8, px, 1.92, pz); }
    if (i % 5 === 0 && i < n) { for (const s of [-1, 1]) { const g = new THREE.BoxGeometry(0.18, 0.18, (len / n) * 5); k.add(g, 0x8f6239, M().compose(new THREE.Vector3(x + dx / n * 2.5 + nx * (hw + 0.1) * s, 1.72, z + dz / n * 2.5 + nz * (hw + 0.1) * s), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1))); } }
  }
}

function landmark(k: Kit, l: Landmark) {
  if (l.id === "lighthouse") {
    for (let i = 0; i < 5; i++) k.cyl(4.2 - (i + 1) * 0.48, 4.6 - i * 0.48, 5, i % 2 ? 0xd9493f : 0xfdf6e6, 0, i * 5, 0, 24);
    k.cyl(2.8, 2.6, 0.5, 0x3c4a5e, 0, 25, 0, 20); for (let a = 0; a < 6.28; a += 1.05) k.box(0.2, 3, 0.2, 0x3c4a5e, Math.sin(a) * 1.9, 25.5, Math.cos(a) * 1.9);
    k.cyl(1.7, 1.7, 2.9, 0x5e6673, 0, 25.5, 0, 18); k.cone(2.6, 2.4, 0xd9493f, 0, 28.5, 0, 20); k.door(0, 4.25, 2.4, 3.6, 0x3c4a5e); k.cyl(5.2, 5.6, 0.7, STONE2, 0, 0, 0, 28);
  } else if (l.id === "stones") {
    for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.28, R = 8, x = Math.sin(a) * R, z = Math.cos(a) * R, h = 4.2 + ((i * 7) % 3); k.rbox(2, h, 1.2, 0x8c9096, x, 0, z, 0.3, a); k.box(0.7, 1.4, 0.06, 0x8ffcd4, x + Math.sin(a) * 0.62, h * 0.55, z + Math.cos(a) * 0.62, a, "glow"); }
    k.cyl(l.r, l.r + 0.3, 1, 0x7c8087, 0, 0, 0, 14); k.ball(0.8, 0x7c8087, 0, 2, 0, 1, 1.2, 1);
  } else if (l.id === "beacon") {
    k.cyl(l.r, l.r + 0.8, 2.4, 0x6c6058, 0, 0, 0, 12); k.cyl(1.2, 1.5, 3, 0x584c44, 0, 2.4, 0, 10); k.lathe([[0, 0], [1, 0], [2.5, 1.6], [2.2, 1.6], [0, 0.5]], 0x3e3833, 0, 5.4, 0); k.ball(1.25, 0x4a403a, 0, 6.8, 0, 1, 1.35, 1);
  } else if (l.id === "summit") {
    k.cyl(l.r, l.r + 0.7, 1.2, 0x8d8a88, 0, 0, 0, 14); k.cyl(2.8, 3.5, 9, 0xb4aca4, 0, 1.2, 0, 12); for (let y = 2.8; y < 9; y += 2.4) k.add(new THREE.TorusGeometry(3.45 - y * 0.075, 0.09, 6, 20).rotateX(Math.PI / 2), 0x8d8a88, M().makeTranslation(0, y, 0));
    k.cyl(3.9, 3, 1, 0x8d8a88, 0, 10.2, 0, 14); for (let a = 0; a < 6.28; a += 0.524) k.box(0.34, 1.2, 0.34, 0xb4aca4, Math.sin(a) * 3.65, 11.2, Math.cos(a) * 3.65);
    flat(k, new THREE.CylinderGeometry(0.2, 0.34, 3.4, 12), GOLD, 0.2, 12.8, 0.8, 1.1, 0.5, "shiny"); k.box(0.3, 1.6, 0.3, 0x5a5048, 0, 11.2, 0); k.win(0, 5, 3.15, 1.3, 2); k.door(0, 3.45, 2.2, 3.2, NAVY); k.flag(0, 11.2, -2.6, TERRA, 6);
  } else if (l.id === "willow") {
    k.cyl(1.1, 2.1, 6, 0x5f4d3a, 0, 0, 0, 10); k.ball(5.6, 0x5f8f55, 0, 8.6, 0, 1.25, 0.72, 1.25); k.ball(3.8, 0x79a862, 1.8, 10.2, -1, 1.1, 0.8, 1.1);
    for (let a = 0; a < 6.28; a += 0.22) { const R = 4.6 + (Math.sin(a * 5) + 1) * 1.1; k.add(new THREE.ConeGeometry(0.3, 6, 5).rotateX(Math.PI), a % 0.68 < 0.34 ? 0x75a55e : 0x88b56c, M().makeTranslation(Math.cos(a) * R, 5.4, Math.sin(a) * R)); }
    for (let a = 0.3; a < 6.28; a += 0.9) { const R = 3.6, x = Math.cos(a) * R, z = Math.sin(a) * R, y = 3.1 + (a % 1.4); k.box(0.05, 7 - y, 0.05, 0x4c4238, x, y + 0.6, z); k.ball(0.26, 0xffd27a, x, y + 0.3, z, 1, 1.25, 1, "glow"); }
  } else if (l.id === "wreck") {
    const was = k.base; k.base = M().multiplyMatrices(was, M().compose(new THREE.Vector3(0, 0.5, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0.5, 0.3)), new THREE.Vector3(1, 1, 1)));
    k.add(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0x5d4530, M().compose(new THREE.Vector3(0, 2.8, 0), new THREE.Quaternion(), new THREE.Vector3(3.4, 3, 7)));
    for (let z = -5.5; z <= 5.5; z += 1.1) { const R = Math.sqrt(Math.max(0.05, 1 - (z / 7) ** 2)); k.torus(3.4 * R, 0.13, z > 1.7 && z < 4.4 ? 0x3f2e20 : 0x7d5c3d, 0, 2.8, z, 0); }
    k.box(5.2, 0.24, 7, 0x8a6a48, 0, 2.5, -2.2); k.box(4.2, 2.2, 3.4, 0x6e5238, 0, 2.7, -4.1); k.win(0, 3.2, -2.35, 1.1, 1.1); k.cyl(0.26, 0.38, 8.5, 0x4a3726, 0, 2.5, 0.6, 8); k.box(5, 0.2, 0.2, 0x4a3726, 0.2, 8.4, 0.6, 0.3);
    const sail = new THREE.BoxGeometry(3.6, 2.6, 0.05); k.add(sail, 0xd9c8a4, M().compose(new THREE.Vector3(0.2, 7, 0.75), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.3, -0.25)), new THREE.Vector3(1, 1, 1)));
    k.base = was;
    for (const [x, z, s] of [[5.6, 3.2, 1.1], [-5.8, -2.4, 0.8], [3.4, -6.6, 0.9]]) k.ball(s, 0xb0a48d, x, s * 0.25, z, 1.4, 0.8, 1);
    k.box(1.4, 1, 1, WOOD, -4.6, 0, 4, 0.4); k.cyl(0.5, 0.5, 1.2, 0x7d5533, 6.1, 0, -1, 10);
  } else if (l.id === "mill") {
    k.cyl(l.r, l.r + 0.5, 1, STONE2, 0, 0, 0, 16); k.cyl(2.7, 4.1, 12, 0xf4e6c8, 0, 1, 0, 16); for (let y = 3; y < 13; y += 3.2) k.add(new THREE.TorusGeometry(4.05 - (y - 1) * 0.118, 0.09, 6, 20).rotateX(Math.PI / 2), 0xb08a60, M().makeTranslation(0, y, 0));
    k.add(new THREE.SphereGeometry(3.15, 16, 9, 0, Math.PI * 2, 0, Math.PI / 2), TERRA, M().makeTranslation(0, 12.9, 0)); k.door(0, 4.08, 2.2, 3.2, GREEN); k.win(0, 6.5, 3.5, 1.2, 1.7); k.win(0, 9.6, 3, 1.1, 1.5);
    k.add(new THREE.CylinderGeometry(0.36, 0.36, 2, 10).rotateX(Math.PI / 2), 0x6b4426, M().makeTranslation(0, 13.3, 3));
    for (const [x, z] of [[-7, 2], [7, 3], [-6.4, -5]]) { k.cyl(0.8, 1, 1.1, 0xe6c56a, x, 0, z, 12); k.cone(1, 0.7, 0xd9b558, x, 1.1, z, 12); }
  } else {
    for (let i = 0; i < 9; i++) { const a = -1.2 + (i / 8) * 2.4; const g = new THREE.TorusGeometry(5.4, 0.42 + (1 - Math.abs(i - 4) / 4) * 0.34, 8, 24, Math.PI); g.rotateY(a); k.add(g, i % 2 ? 0xffe6dc : 0xf7c9d8, M().compose(new THREE.Vector3(0, 0.4, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1.25, 1))); }
    k.cyl(l.r, l.r + 0.4, 0.8, 0xeadfd0, 0, 0, 0, 24); k.ball(1.05, 0xb8c4cf, 0, 2.2, 0, 1, 1, 1);
  }
}

/** A home in the style of its island: built from the same chunky kit, front towards +z, with the seed choosing the details. */
function house(k: Kit, h: House) {
  const { w, d, style } = h; let s = Math.floor(h.seed * 233279);
  const r = () => (s = (s * 9301 + 49297) % 233280) / 233280, pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const hw = w / 2, hd = d / 2, front = hd - 0.3;
  const box = (x: number, y: number, z: number, c = pick([0xe2536b, 0xf2a93b, 0xfff0a8, 0xc486d9])) => { k.box(2, 0.32, 0.46, 0x8a5a36, x, y - 0.3, z + 0.3); for (let i = -2; i <= 2; i++) k.add(new THREE.IcosahedronGeometry(0.23, 0), i % 2 ? c : 0x6fae55, M().makeTranslation(x + i * 0.36, y + 0.08, z + 0.32)); };
  const chimney = (x: number, y: number, z: number, c: number) => { k.box(1, 3.2, 1, c, x, y, z); k.box(1.3, 0.3, 1.3, STONE, x, y + 3.2, z); };
  const round = (y: number, frame = 0xfff4dd) => { for (const q of [-1, 1]) k.win(q * (hw - 0.12), y, 0, 1.3, 1.5, (q * Math.PI) / 2, frame); for (const x of [-hw + 2, hw - 2]) k.win(x, y, -hd + 0.12, 1.3, 1.5, Math.PI, frame); };
  k.box(w, 2.6, d, style === "peak" ? 0x8d8a88 : STONE2, 0, -2.4, 0);
  if (style === "peak") {
    const up = 3.1 + r() * 0.6;
    k.box(w - 0.5, 3.4, d - 0.5, 0xb4aca4, 0, 0, 0); k.box(w - 0.2, up, d - 0.2, 0x7a5636, 0, 3.4, 0);
    for (let x = -hw + 1; x < hw; x += 2.2) k.box(0.18, up, 0.1, 0xefe2c7, x, 3.4, hd - 0.05);
    k.gable(w + 1.5, 4.6, d + 1.6, pick([0x4a4f5e, 0x5d4a44, 0x3e5564]), 0, 3.4 + up, 0);
    k.door(0, front, 2, 2.9, 0x5a3b22); k.win(-hw + 1.7, 1.1, front + 0.02, 1.2, 1.4); k.win(hw - 1.7, 1.1, front + 0.02, 1.2, 1.4); k.win(0, 4.4, hd, 1.4, 1.4);
    k.box(w - 2, 0.18, 1.2, 0x5a3b22, 0, 3.7, hd + 0.5); for (let x = -hw + 1.2; x < hw - 0.9; x += 0.9) k.box(0.1, 1, 0.1, 0xefe2c7, x, 3.85, hd + 1); box(0, 4.86, hd + 0.8);
    round(1.1); chimney(hw - 1.5, 6.6 + up - 0.9, -1, 0x8d8a88);
  } else if (style === "fen") {
    const floor = 1.5, wall = pick([0x7f8f76, 0x8c7c60, 0x6e8580]);
    for (const x of [-hw + 0.7, 0, hw - 0.7]) for (const z of [-hd + 0.7, hd - 0.7]) k.cyl(0.2, 0.26, floor + 0.4, 0x4f4131, x, -0.3, z, 7);
    k.box(w + 1, 0.25, d + 1.6, 0x7d6645, 0, floor, 0.3); k.box(w - 1.2, 3.1, d - 1.2, wall, 0, floor + 0.25, 0);
    k.gable(w + 1.2, 3.4, d + 1, pick([0xbfa263, 0xad9356, 0xc9ad70]), 0, floor + 3.35, 0);
    const was = k.base; k.base = M().multiplyMatrices(was, M().makeTranslation(0, floor + 0.25, 0)); k.door(0, hd - 0.56, 1.8, 2.5, 0x4a3a2a); k.win(-hw + 1.6, 0.9, hd - 0.58, 1.1, 1.2); k.win(hw - 1.6, 0.9, hd - 0.58, 1.1, 1.2); k.base = was;
    for (let i = 0; i < 4; i++) k.box(1.6, 0.14, 0.4, 0x7d6645, 0, 0.32 * i, hd + 1.4 + (3 - i) * 0.44);
    k.ball(0.26, 0xffd27a, hw - 0.3, floor + 2.6, hd + 0.6, 1, 1.2, 1, "glow");
  } else if (style === "coral") {
    const t = 4.6 + r() * 2.4;
    k.box(w - 0.4, t, d - 0.4, pick([0xfbf7ee, 0xf6f1e4, 0xeaf3f4]), 0, 0, 0); k.box(w, 0.5, d, pick([0x2f7fc0, 0x38a0b8, 0x4f7fd0]), 0, t, 0);
    if (r() < 0.55) k.add(new THREE.SphereGeometry(Math.min(w, d) * 0.34, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0x3b8fd0, M().makeTranslation(0, t + 0.5, 0)); else { k.box(w - 3.4, 2.2, 0.14, 0xffffff, 0, t + 0.5, -hd + 1.6); k.cyl(0.08, 0.08, 2.6, 0x8a6a4a, hw - 1.4, t + 0.5, hd - 1.4, 5); k.add(new THREE.ConeGeometry(1.7, 0.8, 7), 0xf6c544, M().makeTranslation(hw - 1.4, t + 3.3, hd - 1.4)); }
    k.door(0, hd - 0.15, 1.9, 2.8, 0x2f7fc0); k.win(-hw + 1.7, 1.3, hd - 0.12, 1.2, 1.5, 0, 0x2f7fc0); k.win(hw - 1.7, 1.3, hd - 0.12, 1.2, 1.5, 0, 0x2f7fc0); box(hw - 1.7, 1.05, hd - 0.1, 0xe2536b); round(1.3, 0x2f7fc0);
  } else if (style === "orchard") {
    if (r() < 0.38) {
      const t = 4.6, c = pick([0xa94438, 0xb4523c, 0x98402f]);
      k.box(w - 0.3, t, d - 0.3, c, 0, 0, 0); k.gable(w + 0.8, 3.8, d + 0.7, 0x5d4a44, 0, t, 0);
      k.box(3.3, 3.3, 0.14, 0xefe2c7, 0, 0, hd - 0.12); for (const a of [0.78, -0.78]) { const g = new THREE.BoxGeometry(0.18, 4.4, 0.08); k.add(g, c, M().compose(new THREE.Vector3(0, 1.65, hd - 0.02), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a), new THREE.Vector3(1, 1, 1))); }
      k.win(0, 5, hd - 0.1, 1.1, 1.1); for (const x of [-hw + 1.2, hw - 1.2]) k.cyl(0.55, 0.65, 0.7, 0xe6c56a, x, 0, hd + 1.1, 8);
    } else {
      const t = 5.4; k.box(w - 0.3, t, d - 0.3, pick([0xfaecc9, 0xf3dfba, 0xf6e6d0]), 0, 0, 0);
      for (const x of [-hw + 0.3, hw - 0.3]) k.box(0.22, t, 0.12, 0x6b4426, x, 0, hd - 0.1); k.box(w - 0.3, 0.2, 0.12, 0x6b4426, 0, 2.7, hd - 0.1);
      k.gable(w + 1, 3.2, d + 1, pick([0x8c5a3c, 0xbb6a41, 0xa8733f]), 0, t, 0); k.door(0, front + 0.05, 2, 2.8, 0x4d6f46); k.win(-hw + 1.8, 1.1, front + 0.07, 1.3, 1.4); k.win(hw - 1.8, 1.1, front + 0.07, 1.3, 1.4); k.win(0, 3.5, front + 0.07, 1.3, 1.3); box(-hw + 1.8, 0.9, front + 0.09); box(hw - 1.8, 0.9, front + 0.09);
      round(1.1); chimney(-hw + 1.4, t + 0.8, -0.8, 0xb5694a);
    }
  } else {
    const floors = r() < 0.55 ? 2 : 1, t = floors === 2 ? 7.4 : 4.4, wall = pick([0xfdf0d8, 0xf6d9b0, 0xf3c7a8, 0xd6e4e0, 0xf7e3a8, 0xe9cfc0]), roof = pick([TERRA, 0xc9553a, TEAL, NAVY, 0xb5694a, 0xa8522f]);
    k.box(w - 0.3, t, d - 0.3, wall, 0, 0, 0); k.box(w, 0.24, d, CREAM, 0, t - 0.1, 0); k.gable(w + 1.1, 3.1 + r(), d + 1.1, roof, 0, t + 0.1, 0);
    k.door(0, front + 0.05, 2.1, 3, pick([TEAL, NAVY, 0x7a4a2a, TERRA])); k.win(-hw + 1.8, 1.4, front + 0.07, 1.4, 1.6); k.win(hw - 1.8, 1.4, front + 0.07, 1.4, 1.6);
    if (floors === 2) { k.win(-hw + 1.8, 4.6, front + 0.07, 1.4, 1.7); k.win(hw - 1.8, 4.6, front + 0.07, 1.4, 1.7); k.win(0, 4.6, front + 0.07, 1.4, 1.7); box(-hw + 1.8, 4.5, front + 0.09); box(hw - 1.8, 4.5, front + 0.09); }
    else if (r() < 0.6) k.awning(0, 3.5, front + 0.02, w - 1.6, 1.3, 0xffffff, pick([TERRA, TEAL, YELLOW, PINK]));
    round(1.4); if (floors === 2) round(4.6); chimney(hw - 1.5, t + 1, -1.1, 0xb5694a);
  }
}

function signTexture(text: string) {
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 112;
  const g = cv.getContext("2d")!; g.fillStyle = "#7a4e2c"; g.fillRect(0, 0, 512, 112);
  g.strokeStyle = "#f4d9a3"; g.lineWidth = 5; g.strokeRect(8, 8, 496, 96);
  g.fillStyle = "#fff0cf"; g.font = "800 58px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 256, 60, 470);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function makeTown(look: Look) {
  const base = clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide }), { bump: 1, freq: 2.1, mottle: 0.07 });
  const shiny = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.85 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true }); glow.color.setScalar(0.5 + look.glow * 0.85);
  const group = new THREE.Group();
  const finish = (k: Kit) => {
    for (const [b, mat] of [["base", base], ["shiny", shiny], ["glow", glow]] as const) {
      const g = k.merged(b); if (!g) continue;
      const m = new THREE.Mesh(g, mat); m.castShadow = b !== "glow"; m.receiveShadow = b === "base"; group.add(m);
    }
    for (const s of k.signs) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshStandardMaterial({ map: signTexture(s.text), roughness: 0.8 }));
      m.matrixAutoUpdate = false; m.matrix.copy(s.matrix); group.add(m);
    }
  };
  const place = (x: number, y: number, z: number, ry = 0) => M().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1));
  for (const b of BOXES) {
    if (b.place === "lawn") continue;
    const d = DOORS.find((q) => q.place.id === b.place)!, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, hw = (b.x1 - b.x0) / 2, hd = (b.z1 - b.z0) / 2;
    const fx = (d.x - cx) / hw, fz = (d.z - cz) / hd, front = Math.abs(fz) >= Math.abs(fx) ? (fz >= 0 ? 0 : Math.PI) : (fx >= 0 ? Math.PI / 2 : -Math.PI / 2);
    const turned = Math.abs(Math.sin(front)) > 0.5;
    const k = new Kit(place(cx, TOWN_Y, cz, front));
    BUILD[b.place](k, turned ? hd * 2 : hw * 2, turned ? hw * 2 : hd * 2);
    finish(k);
  }
  const f = new Kit(place(FOUNTAIN.x, TOWN_Y, FOUNTAIN.z)); fountain(f); finish(f);
  const n = new Kit(place(NOTICE.x, TOWN_Y, NOTICE.z, Math.atan2(FOUNTAIN.x - NOTICE.x, FOUNTAIN.z - NOTICE.z))); noticeBoard(n); finish(n);
  for (const s of BRIDGES) { const b = new Kit(place(0, 0, 0)); bridge(b, s.a, s.b, s.hw); finish(b); }
  for (const l of LANDMARKS) { const k = new Kit(place(l.x, heightAt(l.x, l.z), l.z)); landmark(k, l); finish(k); }
  // homes are merged a neighbourhood at a time, so a far one costs nothing and a near one is two draws
  const cells = new Map<string, Kit>(), CELL = 120;
  for (const h of HOUSES) {
    const key = `${Math.floor(h.x / CELL)},${Math.floor(h.z / CELL)}`; let k = cells.get(key); if (!k) cells.set(key, (k = new Kit()));
    k.base = place(h.x, Math.max(1.05, Math.min(heightAt(h.x0, h.z0), heightAt(h.x1, h.z0), heightAt(h.x0, h.z1), heightAt(h.x1, h.z1), heightAt(h.x, h.z))), h.z, [0, Math.PI / 2, Math.PI, -Math.PI / 2][h.turn]);
    house(k, h);
  }
  const stream: Array<{ obj: THREE.Object3D; x: number; z: number }> = [];
  for (const [key, k] of cells) {
    const [cx, cz] = key.split(",").map((v) => (Number(v) + 0.5) * CELL), hood = new THREE.Group();
    for (const [b, mat] of [["base", base], ["shiny", shiny], ["glow", glow]] as const) { const g = k.merged(b); if (!g) continue; const m = new THREE.Mesh(g, mat); m.castShadow = b === "base"; m.receiveShadow = b === "base"; hood.add(m); }
    group.add(hood); stream.push({ obj: hood, x: cx, z: cz });
  }
  // the windmill's sails are the one piece of the town that moves
  const mill = LANDMARKS.find((l) => l.id === "mill"), spin: THREE.Object3D[] = [];
  if (mill) {
    const k = new Kit();
    for (let a = 0; a < 4; a++) { k.base = M().makeRotationZ((a * Math.PI) / 2); k.box(0.3, 8.5, 0.16, 0x6b4426, 0, 0.3, 0); k.box(1.9, 6.6, 0.06, 0xfff4dd, 1.05, 2.1, 0); for (let y = 2.1; y < 8.7; y += 1.3) k.box(2, 0.1, 0.1, 0x8a5a36, 1.05, y, 0.04); }
    const blades = new THREE.Mesh(k.merged("base")!, base); blades.castShadow = true; blades.position.set(mill.x, heightAt(mill.x, mill.z) + 13.3, mill.z + 4.15); group.add(blades); spin.push(blades);
    stream.push({ obj: blades, x: mill.x, z: mill.z });
  }
  group.userData.stream = stream; group.userData.spin = spin;
  group.userData.glow = glow;
  return group;
}
