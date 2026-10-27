/* The wearables in 3D, made by hand (Isaac, 27 Oct: "lets do a real quality work"). Each piece is
   built here from three.js shapes, in the colours of its shop art, and fitted to the pet wearing it:
   a hat takes the size of the head under it, a scarf follows the neck all the way round, a bandana
   drapes down the chest. Pet sizes come from content/pet3d-fit.json (measured off each model), with a
   hand-set head, neck and face per species, so every pet of a species, today's and every one adopted
   later, wears the same piece the same way. The same pieces go into the phone's AR model
   (lib/pet3d-compose.ts), so the room view matches the screen. Units: the pet is 1 tall, feet at 0,
   facing +z. */
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { fitOf, type Fit } from "./pet3d";

type Head = { y: number; rx: number; rz: number; z: number; tilt: number; crownY: number; crownR: number };
type Face = { y: number; w: number; z: number };
type Spec = { head: Head; neckY: number; face: Face; neckGrow?: number };

/** Hand-set per species, read off the models: the rim of a hat (height, half width, half depth, centre,
    backward tilt), where a crown sits, the neck's height, and the face (glasses: height, width, front). */
const SPECIES: Record<string, Spec> = {
  pup: { head: { y: 0.83, rx: 0.37, rz: 0.31, z: 0.05, tilt: -0.14, crownY: 0.95, crownR: 0.22 }, neckY: 0.45, face: { y: 0.705, w: 0.56, z: 0.405 } },
  cat: { head: { y: 0.8, rx: 0.35, rz: 0.29, z: 0.06, tilt: -0.12, crownY: 0.9, crownR: 0.2 }, neckY: 0.45, face: { y: 0.705, w: 0.56, z: 0.4 } },
  bot: { head: { y: 0.76, rx: 0.3, rz: 0.29, z: 0, tilt: -0.08, crownY: 0.84, crownR: 0.2 }, neckY: 0.37, face: { y: 0.66, w: 0.46, z: 0.31 } },
  blob: { head: { y: 0.76, rx: 0.37, rz: 0.36, z: 0, tilt: -0.1, crownY: 0.97, crownR: 0.17 }, neckY: 0.4, face: { y: 0.57, w: 0.5, z: 0.48 }, neckGrow: 0.01 },
  owl: { head: { y: 0.83, rx: 0.34, rz: 0.31, z: 0.09, tilt: -0.12, crownY: 0.92, crownR: 0.2 }, neckY: 0.45, face: { y: 0.74, w: 0.52, z: 0.45 } },
  frog: { head: { y: 0.86, rx: 0.33, rz: 0.27, z: -0.03, tilt: -0.3, crownY: 0.9, crownR: 0.19 }, neckY: 0.46, face: { y: 0.84, w: 0.52, z: 0.33 } },
};

export const ITEMS3D = ["beanie", "pumpkin", "crown", "rivalry-ribbon", "specs", "scarf", "frost", "streak-bandana", "streak-collar", "bow",
  // what a pet is, not what it wears: its grown-up form (level 5) and its rare birth trait
  "form-champion", "form-social", "form-cherished", "form-scrappy", "trait-halo", "trait-shades", "trait-sparkle", "trait-crown", "trait-comet"] as const;
export const has3dItem = (sku: string) => (ITEMS3D as readonly string[]).includes(sku);

// what a pet can wear at once: one per slot, one grown-up form, one rare trait
const SLOT3D = (sku: string) => sku.startsWith("form-") ? "form" : sku.startsWith("trait-") ? "trait" : sku === "specs" ? "face" : ["scarf", "frost", "bow", "streak-bandana", "streak-collar"].includes(sku) ? "neck" : "head";
/** A requested outfit cut down to one a pet could really wear (known pieces, one per slot, sorted):
    every look a server route builds or stores is one of a small, bounded set (audit 27 Oct). */
export function cleanWear(list: string[]): string[] {
  const bySlot = new Map<string, string>();
  for (const sku of list) if (has3dItem(sku) && !bySlot.has(SLOT3D(sku))) bySlot.set(SLOT3D(sku), sku);
  return [...bySlot.values()].sort();
}

/* ---------- materials ---------- */

const C = {
  beanie: 0xc47c42, beanieCuff: 0xf1dec3, pompom: 0xf6e8d3,
  pumpkin: 0xdd7a2c, stem: 0x6d9b43,
  gold: 0xf3c556, gem: 0xc8183a,
  specs: 0xc5a7de,
  scarf: 0x8dd0b5, scarfStripe: 0xf4ecda,
  frost: 0xb5cde5, flake: 0xffffff,
  bow: 0xee866b,
  bandana: 0xd6402f, flame: 0xfff3ea,
  red: 0xd7302c, navy: 0x1e2b68,
};

let knitTex: THREE.DataTexture | null = null;
/** A knitted surface (rows of V stitches) as a normal map, drawn in code so it needs no image file. */
function knitNormal(): THREE.DataTexture {
  if (knitTex) return knitTex;
  const N = 64, h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const cu = ((x / N) * 2) % 1, cv = ((y / N) * 2) % 1;
    const lx = cu < 0.5 ? cu : 1 - cu;
    const d = (lx - (0.47 - 0.34 * cv)) / 0.19;
    h[y * N + x] = Math.max(0, 1 - d * d) * (0.3 + 0.7 * Math.sin(Math.PI * cv));
  }
  const data = new Uint8Array(N * N * 4), at = (x: number, y: number) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2, dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
    const l = Math.hypot(dx, dy, 1), i = (y * N + x) * 4;
    data[i] = Math.round(((-dx / l) * 0.5 + 0.5) * 255); data[i + 1] = Math.round(((-dy / l) * 0.5 + 0.5) * 255); data[i + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255); data[i + 3] = 255;
  }
  knitTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  knitTex.wrapS = knitTex.wrapT = THREE.RepeatWrapping;
  knitTex.magFilter = THREE.LinearFilter;
  knitTex.minFilter = THREE.LinearMipmapLinearFilter;
  knitTex.generateMipmaps = true;
  knitTex.needsUpdate = true;
  return knitTex;
}

type Opt = { detail: boolean };
const knit = (color: number, o: Opt, repeat: [number, number], turn = false) => {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.92, metalness: 0, sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.45), side: THREE.DoubleSide });
  if (o.detail) {
    const t = knitNormal().clone();
    t.repeat.set(...repeat);
    if (turn) { t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; }
    t.needsUpdate = true;
    m.normalMap = t;
    m.normalScale.set(0.85, 0.85);
  }
  m.userData.kind = "knit";
  return m;
};
const plastic = (color: number, rough = 0.38) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.22 });
const fabric = (color: number) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.68, metalness: 0, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35), side: THREE.DoubleSide });
const gold = (rough = 0.3) => new THREE.MeshPhysicalMaterial({ color: C.gold, metalness: 0.85, roughness: rough, clearcoat: 0.4, clearcoatRoughness: 0.15 });

/* ---------- shape helpers ---------- */

const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => new THREE.Mesh(g, m);
/** soft shading across a shape's faces (extruded shapes come out faceted) */
const smooth = (g: THREE.BufferGeometry) => { g.deleteAttribute("normal"); const m = mergeVertices(g, 1e-5); m.computeVertexNormals(); return m; };
const v2 = (pts: [number, number][]) => pts.map(([r, y]) => new THREE.Vector2(r, y));
/** a closed rounded box in (radius, height), turned into a ring by LatheGeometry */
function roundedProfile(r0: number, r1: number, y0: number, y1: number, c: number, steps = 6): [number, number][] {
  const p: [number, number][] = [];
  const arc = (cx: number, cy: number, a0: number) => { for (let i = 0; i <= steps; i++) { const a = a0 + (i / steps) * (Math.PI / 2); p.push([cx + Math.cos(a) * c, cy + Math.sin(a) * c]); } };
  arc(r1 - c, y0 + c, -Math.PI / 2); arc(r1 - c, y1 - c, 0); arc(r0 + c, y1 - c, Math.PI / 2); arc(r0 + c, y0 + c, Math.PI);
  p.push(p[0]);
  return p;
}
/** soft noise from a position, the same on every device */
const noise = (x: number, y: number, z: number) => Math.sin(x * 12.9 + y * 4.1) * Math.sin(y * 11.3 + z * 3.7) * Math.sin(z * 13.7 + x * 2.3);

/** The body's cross-section at a height: half width, half depth, centre depth (from the measured rows). */
function bodyAt(f: Fit, y: number) {
  const r = f.rows;
  let i = 0;
  while (i < r.length - 2 && r[i + 1][0] < y) i++;
  const a = r[i], b = r[i + 1], t = Math.min(1, Math.max(0, (y - a[0]) / Math.max(b[0] - a[0], 1e-6)));
  const w = a[1] + (b[1] - a[1]) * t, fr = a[2] + (b[2] - a[2]) * t, bk = a[3] + (b[3] - a[3]) * t;
  return { rx: w / 2, rz: (fr - bk) / 2, cz: (fr + bk) / 2 };
}
/** A point on the body's surface at a height and an angle round it (0 = straight ahead), pushed out by `off`. */
function around(f: Fit, y: number, th: number, off: number, cap?: { rx: number; rz: number; cz: number }) {
  const b = cap ?? bodyAt(f, y);
  return new THREE.Vector3(Math.sin(th) * (b.rx + off), y, b.cz + Math.cos(th) * (b.rz + off));
}
/** The neck: measured at the species' neck height, narrowed to the body (not arms or ears) */
function neckOf(f: Fit, s: Spec) {
  const b = bodyAt(f, s.neckY);
  return { y: s.neckY, rx: Math.min(b.rx, b.rz * 1.15) + (s.neckGrow ?? 0), rz: b.rz + (s.neckGrow ?? 0), cz: b.cz };
}

/* ---------- head ---------- */

/** A knitted hat in its own space: rim radius 1 at height 0. */
function beanie(o: Opt) {
  const g = new THREE.Group();
  const dome: [number, number][] = [];
  for (let i = 0; i <= 28; i++) { const a = (i / 28) * (Math.PI / 2); dome.push([0.995 * Math.cos(a) + 1e-3, 0.12 + 0.86 * Math.sin(a)]); }
  dome.unshift([0.995, 0.02]);
  g.add(mesh(new THREE.LatheGeometry(v2(dome), 96), knit(C.beanie, o, [22, 5])));
  g.add(mesh(new THREE.LatheGeometry(v2(roundedProfile(0.95, 1.1, -0.06, 0.33, 0.1)), 120), knit(C.beanieCuff, o, [30, 2])));
  const pom = mergeVertices(new THREE.IcosahedronGeometry(0.22, 5));
  const p = pom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    v.addScaledVector(n, 0.022 * noise(v.x * 9, v.y * 9, v.z * 9) + 0.012 * noise(v.x * 31, v.y * 29, v.z * 33));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  pom.computeVertexNormals();
  const pm = mesh(pom, new THREE.MeshPhysicalMaterial({ color: C.pompom, roughness: 1, sheen: 1, sheenRoughness: 0.35, sheenColor: new THREE.Color(0xffffff) }));
  pm.position.y = 1.12;
  g.add(pm);
  return g;
}

function pumpkin(o: Opt) {
  const g = new THREE.Group();
  const prof: [number, number][] = [[1.0, 0.02]];
  for (let i = 0; i <= 30; i++) { const a = (i / 30) * (Math.PI / 2); prof.push([1.02 * Math.cos(a) + 1e-3, 0.18 + 0.66 * Math.pow(Math.sin(a), 0.85)]); }
  const dome = new THREE.LatheGeometry(v2(prof), 120);
  // ten soft lobes, like a pumpkin's
  const p = dome.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), phi = Math.atan2(x, z);
    const k = 1 - 0.075 * Math.pow(Math.abs(Math.cos(5 * phi)), 5) * Math.min(1, Math.max(0, (y - 0.12) / 0.15));
    p.setXYZ(i, x * k, y, z * k);
  }
  dome.computeVertexNormals();
  g.add(mesh(dome, knit(C.pumpkin, o, [26, 5])));
  g.add(mesh(new THREE.LatheGeometry(v2(roundedProfile(0.96, 1.13, -0.08, 0.3, 0.12)), 120), knit(C.pumpkin, o, [34, 2])));
  // a short knitted stem with a curly tendril
  const stemCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.78, 0), new THREE.Vector3(0.02, 0.95, 0), new THREE.Vector3(-0.04, 1.06, 0.02), new THREE.Vector3(-0.1, 1.1, 0.03)]);
  const stem = knit(C.stem, o, [6, 2]);
  g.add(mesh(new THREE.TubeGeometry(stemCurve, 24, 0.075, 16), stem));
  const cap = mesh(new THREE.SphereGeometry(0.075, 16, 12), stem);
  cap.position.copy(stemCurve.getPoint(1));
  g.add(cap);
  const curl: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * Math.PI * 3.2; curl.push(new THREE.Vector3(0.06 + t * 0.32, 0.86 + Math.sin(a) * 0.07 * (1 - t * 0.4) + t * 0.05, 0.05 + Math.cos(a) * 0.07 * (1 - t * 0.4))); }
  g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curl), 80, 0.026, 10), stem));
  return g;
}

/** A gold crown: a band with five rounded points bent into a ring, a ball on each point, a ruby at the front. */
function crown() {
  const g = new THREE.Group(), L = Math.PI * 2, n = 5;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  for (let i = 1; i <= 120; i++) s.lineTo((i / 120) * L, 0);
  for (let k = n - 1; k >= 0; k--) {
    const x0 = (k + 1) * (L / n), mid = x0 - L / (2 * n), x1 = k * (L / n);
    s.lineTo(x0, 0.4);
    s.quadraticCurveTo(mid + 0.18, 0.46, mid, 0.86);
    s.quadraticCurveTo(mid - 0.18, 0.46, x1, 0.4);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 4, curveSegments: 16 });
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const th = p.getX(i) - L / (2 * n), R = 1 + p.getZ(i);
    p.setXYZ(i, Math.sin(th) * R, p.getY(i), Math.cos(th) * R);
  }
  const au = gold(0.32);
  g.add(mesh(smooth(geo), au));
  for (let k = 0; k < n; k++) {
    const th = (k * L) / n, b = mesh(new THREE.SphereGeometry(0.12, 24, 16), au);
    b.position.set(Math.sin(th) * 1.05, 0.92, Math.cos(th) * 1.05);
    g.add(b);
  }
  const gem = mesh(new THREE.OctahedronGeometry(0.15, 0), new THREE.MeshPhysicalMaterial({ color: C.gem, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, specularIntensity: 1 }));
  gem.scale.set(0.9, 1.1, 0.45);
  gem.position.set(0, 0.24, 1.12);
  g.add(gem);
  return g;
}

/** The rivalry rosette: sixteen pleats in red and navy round a gold medal with a lightning bolt, two tails. */
function rosette() {
  const g = new THREE.Group();
  const petal = new THREE.Shape();
  petal.moveTo(-0.055, 0.15); petal.lineTo(-0.12, 0.4); petal.quadraticCurveTo(-0.125, 0.5, 0, 0.5); petal.quadraticCurveTo(0.125, 0.5, 0.12, 0.4); petal.lineTo(0.055, 0.15); petal.closePath();
  const pg = smooth(new THREE.ExtrudeGeometry(petal, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 5, curveSegments: 10 }));
  const red = plastic(C.red, 0.5), navy = plastic(C.navy, 0.5);
  for (let k = 0; k < 16; k++) {
    const m = mesh(pg, k % 2 ? navy : red);
    m.rotation.z = (k / 16) * Math.PI * 2;
    m.position.z = k % 2 ? 0 : 0.025;
    g.add(m);
  }
  const tail = new THREE.Shape();
  tail.moveTo(-0.1, 0); tail.lineTo(0.1, 0); tail.lineTo(0.13, -0.62); tail.lineTo(0.02, -0.52); tail.lineTo(-0.09, -0.62); tail.closePath();
  const tg = smooth(new THREE.ExtrudeGeometry(tail, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3 }));
  for (const side of [-1, 1]) {
    const back = mesh(tg, navy), front = mesh(tg, red);
    back.scale.set(1.25, 1.06, 1);
    front.position.z = 0.03;
    const t = new THREE.Group();
    t.add(back, front);
    t.position.set(side * 0.1, -0.22, -0.05);
    t.rotation.z = side * 0.32;
    g.add(t);
  }
  const au = gold(0.28);
  const medal = mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.06, 64), au);
  medal.rotation.x = Math.PI / 2;
  medal.position.z = 0.1;
  const rim = mesh(new THREE.TorusGeometry(0.2, 0.028, 16, 64), au);
  rim.position.z = 0.13;
  const bolt = new THREE.Shape();
  bolt.moveTo(0.05, 0.13); bolt.lineTo(-0.07, -0.01); bolt.lineTo(0.0, -0.01); bolt.lineTo(-0.04, -0.13); bolt.lineTo(0.08, 0.02); bolt.lineTo(0.01, 0.02); bolt.closePath();
  const bm = mesh(smooth(new THREE.ExtrudeGeometry(bolt, { depth: 0.015, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2 })), gold(0.45));
  bm.position.z = 0.13;
  g.add(medal, rim, bm);
  return g;
}

/* ---------- face ---------- */

/** Round lilac glasses, one unit wide, lenses facing +z, arms running back to the ears. */
function specs(armLen: number, dark = false) {
  const g = new THREE.Group(), frame = dark ? plastic(0x1d1b22, 0.3) : plastic(C.specs, 0.42);
  const lens = dark
    ? new THREE.MeshPhysicalMaterial({ color: 0x15131a, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.88, clearcoat: 1, clearcoatRoughness: 0.02 })
    : new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false });
  for (const side of [-1, 1]) {
    const eye = new THREE.Group();
    eye.add(mesh(new THREE.TorusGeometry(0.2, 0.046, 20, 72), frame));
    eye.add(mesh(new THREE.CircleGeometry(0.2, 48), lens));
    eye.position.x = side * 0.255;
    eye.rotation.y = side * 0.2;
    eye.position.z = -Math.abs(side) * 0.03;
    g.add(eye);
    const arm = mesh(new THREE.CapsuleGeometry(0.026, armLen, 6, 12), frame);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(side * 0.46, 0.04, -armLen / 2 - 0.06);
    arm.rotation.y = side * -0.06;
    g.add(arm);
  }
  const bridge = mesh(new THREE.TorusGeometry(0.06, 0.03, 12, 24, Math.PI), frame);
  bridge.position.y = 0.02;
  g.add(bridge);
  return g;
}

/* ---------- neck ---------- */

class Ring extends THREE.Curve<THREE.Vector3> {
  constructor(private y: number, private rx: number, private rz: number, private cz: number, private drop: number) { super(); }
  getPoint(t: number, out = new THREE.Vector3()) {
    const a = t * Math.PI * 2;
    return out.set(Math.sin(a) * this.rx, this.y - this.drop * (0.5 + 0.5 * Math.cos(a)), this.cz + Math.cos(a) * this.rz);
  }
}

/** A flat knitted strip hanging down the chest from a neck, following the body's front, with stripes or
    snowflakes and a fringe at the end. */
function scarfTail(f: Fit, top: number, x0: number, len: number, width: number, color: number, o: Opt, stripe: number | null) {
  const g = new THREE.Group(), s = new THREE.Shape(), r = width * 0.3;
  // many points down each side, so it can bend over the chest
  s.moveTo(-width / 2, -len); s.lineTo(width / 2, -len);
  for (let i = 1; i <= 24; i++) s.lineTo(width / 2, -len + (i / 24) * (len - r));
  s.quadraticCurveTo(width / 2, 0, width / 2 - r, 0); s.lineTo(-width / 2 + r, 0); s.quadraticCurveTo(-width / 2, 0, -width / 2, -r);
  for (let i = 1; i < 24; i++) s.lineTo(-width / 2, -r - (i / 24) * (len - r));
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 8, steps: 1 });
  geo.deleteAttribute("normal");
  const dense = mergeVertices(geo, 1e-5);
  const p = dense.attributes.position as THREE.BufferAttribute;
  const colors: number[] = [];
  const base = new THREE.Color(color), band = new THREE.Color(stripe ?? color);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + x0, y = top + p.getY(i), b = bodyAt(f, y);
    const front = b.cz + b.rz * Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(0.98, Math.abs(x) / Math.max(b.rx, 1e-3)), 2)));
    p.setXYZ(i, x, y, front + 0.02 + p.getZ(i));
    const ly = -p.getY(i) / len, on = stripe !== null && ((ly > 0.68 && ly < 0.73) || (ly > 0.78 && ly < 0.83));
    const c = on ? band : base;
    colors.push(c.r, c.g, c.b);
  }
  dense.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  dense.computeVertexNormals();
  const m = knit(0xffffff, o, [3, 8]);
  m.vertexColors = true;
  m.userData.base = color; // for viewers that ignore vertex colours (iPhone AR)
  m.sheenColor = base.clone().lerp(new THREE.Color(0xffffff), 0.45);
  g.add(mesh(dense, m));
  // the fringe
  const fringe = knit(color, o, [1, 2]);
  for (let k = 0; k < 7; k++) {
    const fx = x0 - width / 2 + 0.012 + (k / 6) * (width - 0.024), fy = top - len - 0.022, b = bodyAt(f, fy);
    const fz = b.cz + b.rz * Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(0.98, Math.abs(fx) / Math.max(b.rx, 1e-3)), 2))) + 0.03;
    const t = mesh(new THREE.CapsuleGeometry(0.0085, 0.03, 4, 8), fringe);
    t.position.set(fx, fy, fz);
    t.rotation.z = Math.sin(k * 2.1) * 0.12;
    g.add(t);
  }
  return g;
}

function snowflake(size: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const arm = new THREE.BoxGeometry(size, size * 0.12, size * 0.06);
    arm.rotateZ((k * Math.PI) / 3);
    parts.push(arm);
    for (const e of [-1, 1]) {
      const tick = new THREE.BoxGeometry(size * 0.3, size * 0.09, size * 0.06);
      tick.rotateZ(Math.PI / 4);
      tick.translate(e * size * 0.3, 0, 0);
      tick.rotateZ((k * Math.PI) / 3);
      parts.push(tick);
      const tick2 = new THREE.BoxGeometry(size * 0.3, size * 0.09, size * 0.06);
      tick2.rotateZ(-Math.PI / 4);
      tick2.translate(e * size * 0.3, 0, 0);
      tick2.rotateZ((k * Math.PI) / 3);
      parts.push(tick2);
    }
  }
  const g = new THREE.Group(), m = new THREE.MeshPhysicalMaterial({ color: C.flake, roughness: 0.85, sheen: 0.6 });
  for (const p of parts) g.add(mesh(p, m));
  return g;
}

function scarf(f: Fit, s: Spec, o: Opt, kind: "scarf" | "frost") {
  const g = new THREE.Group(), n = neckOf(f, s), color = kind === "scarf" ? C.scarf : C.frost;
  const tr = Math.min(0.048, Math.max(0.035, n.rx * 0.15));
  const m = knit(color, o, [70, 6], true);
  // two loose coils round the neck, the front a little lower, like a real scarf
  const coils = [new Ring(n.y + tr * 0.25, n.rx + tr * 0.75, n.rz + tr * 0.75, n.cz, tr * 0.5), new Ring(n.y + tr * 1.55, n.rx + tr * 0.55, n.rz + tr * 0.55, n.cz, tr * 0.35)];
  for (const c of coils) g.add(mesh(new THREE.TubeGeometry(c, 180, tr, 28, true), m));
  const front = coils[0].getPoint(0);
  const len = 0.15 + n.rx * 0.35, width = tr * 2.1;
  if (kind === "scarf") g.add(scarfTail(f, front.y - tr * 0.3, n.rx * 0.38, len, width, color, o, C.scarfStripe));
  else {
    g.add(scarfTail(f, front.y - tr * 0.3, n.rx * 0.42, len, width, color, o, null));
    g.add(scarfTail(f, front.y - tr * 0.5, -n.rx * 0.3, len * 0.8, width, color, o, null));
    // snowflakes knitted in white, on the coils and both ends
    const flakes: THREE.Object3D[] = [];
    for (let k = 0; k < 9; k++) {
      const c = coils[k % 2], t = (k / 9 + (k % 2) * 0.05) % 1, a = t * Math.PI * 2;
      const pt = c.getPoint(t), out = new THREE.Vector3(Math.sin(a), 0.15, Math.cos(a)).normalize();
      const fl = snowflake(tr * 0.95);
      fl.position.copy(pt).addScaledVector(out, tr * 0.99);
      fl.lookAt(fl.position.clone().add(out));
      flakes.push(fl);
    }
    for (const [x, y] of [[n.rx * 0.42, front.y - tr * 0.3 - len * 0.45], [-n.rx * 0.3, front.y - tr * 0.5 - len * 0.4]] as [number, number][]) {
      const b = bodyAt(f, y), z = b.cz + b.rz * Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(0.98, Math.abs(x) / b.rx), 2))) + 0.047;
      const fl = snowflake(width * 0.55);
      fl.position.set(x, y, z);
      flakes.push(fl);
    }
    g.add(...flakes);
  }
  return g;
}

/** A red bandana: knotted round the neck, a triangle draped down the chest, little white flames on it. */
function bandana(f: Fit, s: Spec) {
  const g = new THREE.Group(), n = neckOf(f, s), cloth = fabric(C.bandana);
  const NU = 48, NV = 28, thMax = 1.65, h = 0.13 + n.rx * 0.3;
  const at = (u: number, v: number, lift = 0) => {
    const th = u * thMax * (1 - v * 0.97), y = n.y - 0.005 - v * h - 0.015 * (1 - Math.abs(u)) * v;
    const b = bodyAt(f, y), cap = { rx: Math.min(b.rx, n.rx * (1 + v * 0.4)), rz: Math.max(b.rz, n.rz * 0.98), cz: b.cz };
    return around(f, y, th, 0.016 + 0.012 * v + 0.004 * Math.sin(u * 9 + v * 4) * (1 - v) + lift, cap);
  };
  const pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const p = at((i / NU) * 2 - 1, j / NV); pos.push(p.x, p.y, p.z); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  g.add(mesh(geo, cloth));
  // the band round the back of the neck, and the knot at the side
  g.add(mesh(new THREE.TubeGeometry(new Ring(n.y, n.rx + 0.016, n.rz + 0.016, n.cz, 0), 160, 0.017, 12, true), cloth));
  const kp = around(f, n.y, 2.0, 0.03, n);
  const knot = mesh(new THREE.SphereGeometry(0.03, 20, 14), cloth);
  knot.position.copy(kp);
  g.add(knot);
  for (const e of [-1, 1]) {
    const flap = mesh(new THREE.ConeGeometry(0.03, 0.08, 16), cloth);
    flap.scale.z = 0.35;
    flap.position.copy(kp).add(new THREE.Vector3(0.03, e * 0.025, -0.03));
    flap.rotation.set(0, 0, -Math.PI / 2 + e * 0.5);
    g.add(flap);
  }
  // flames
  const fs = new THREE.Shape();
  fs.moveTo(0, -0.5); fs.bezierCurveTo(0.42, -0.5, 0.42, 0.0, 0.06, 0.5); fs.bezierCurveTo(0.1, 0.18, -0.08, 0.12, -0.16, 0.26); fs.bezierCurveTo(-0.44, -0.02, -0.38, -0.5, 0, -0.5);
  const fg = new THREE.ShapeGeometry(fs, 12), white = new THREE.MeshStandardMaterial({ color: C.flame, roughness: 0.7, side: THREE.DoubleSide });
  for (const [u, v] of [[-0.62, 0.18], [-0.2, 0.2], [0.22, 0.2], [0.62, 0.18], [-0.36, 0.5], [0.08, 0.52], [-0.08, 0.8]] as [number, number][]) {
    const p = at(u, v, 0.003), du = at(u + 0.02, v, 0.003).sub(p), dv = at(u, v + 0.02, 0.003).sub(p);
    const nrm = new THREE.Vector3().crossVectors(dv, du).normalize();
    if (nrm.z < 0) nrm.negate();
    const fl = mesh(fg, white);
    fl.scale.setScalar(0.034 + n.rx * 0.04);
    fl.position.copy(p);
    fl.lookAt(p.clone().add(nrm));
    g.add(fl);
  }
  return g;
}

/** A gold collar with a round tag stamped with a flame. */
function collar(f: Fit, s: Spec) {
  const g = new THREE.Group(), n = neckOf(f, s), au = gold(0.26);
  const band = new THREE.LatheGeometry(v2(roundedProfile(1, 1.1, -0.5, 0.5, 0.045)), 140);
  band.scale(n.rx + 0.008, 0.07, n.rz + 0.008);
  const bm = mesh(band, au);
  bm.position.set(0, n.y, n.cz);
  g.add(bm);
  const front = new THREE.Vector3(0, n.y, n.cz + n.rz + 0.03);
  const loop = mesh(new THREE.TorusGeometry(0.02, 0.006, 10, 28), au);
  loop.position.copy(front).add(new THREE.Vector3(0, -0.028, 0.005));
  const coin = mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.012, 48), au);
  coin.rotation.x = Math.PI / 2;
  coin.position.copy(front).add(new THREE.Vector3(0, -0.085, 0.012));
  coin.rotation.z = 0;
  const fs = new THREE.Shape();
  fs.moveTo(0, -0.5); fs.bezierCurveTo(0.42, -0.5, 0.42, 0.0, 0.06, 0.5); fs.bezierCurveTo(0.1, 0.18, -0.08, 0.12, -0.16, 0.26); fs.bezierCurveTo(-0.44, -0.02, -0.38, -0.5, 0, -0.5);
  const fl = mesh(smooth(new THREE.ExtrudeGeometry(fs, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 })), gold(0.5));
  fl.scale.set(0.055, 0.055, 0.06);
  fl.position.copy(coin.position).add(new THREE.Vector3(0, 0, 0.006));
  g.add(loop, coin, fl);
  // the collar sits a touch forward-down at the front, so the tag hangs clear of the chest
  return g;
}

/** A glossy coral bow at the throat: two heart-shaped loops and a knot. */
function bow() {
  const g = new THREE.Group(), m = plastic(C.bow, 0.34);
  for (const side of [-1, 1]) {
    const geo = new THREE.SphereGeometry(1, 64, 40);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i) * 0.5 + 0.5, y = p.getY(i) * 0.42, z = p.getZ(i) * 0.24;
      const taper = 0.32 + 0.68 * Math.min(1, Math.pow(x / 0.55, 0.8));
      y *= taper; z *= taper;
      x -= 0.13 * Math.exp(-Math.pow(y / 0.1, 2)) * Math.max(0, (x - 0.55) / 0.45);
      p.setXYZ(i, side * x, y, z);
    }
    geo.computeVertexNormals();
    g.add(mesh(geo, m));
  }
  const knot = mesh(new THREE.SphereGeometry(0.16, 32, 24), m);
  knot.scale.set(0.95, 1.05, 0.85);
  knot.position.z = 0.05;
  g.add(knot);
  return g;
}


/* ---------- grown-up forms and rare traits ---------- */

const starShape = (points: number, inner: number) => {
  const s = new THREE.Shape();
  for (let i = 0; i <= points * 2; i++) { const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? inner : 1; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i) s.lineTo(x, y); else s.moveTo(x, y); }
  return s;
};
const heartShape = () => {
  const s = new THREE.Shape();
  s.moveTo(0, -0.9); s.bezierCurveTo(-0.2, -0.65, -1, -0.25, -1, 0.25); s.bezierCurveTo(-1, 0.75, -0.4, 1, 0, 0.55); s.bezierCurveTo(0.4, 1, 1, 0.75, 1, 0.25); s.bezierCurveTo(1, -0.25, 0.2, -0.65, 0, -0.9);
  return s;
};
const puffy = (shape: THREE.Shape, depth: number) => smooth(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: depth * 0.8, bevelSize: 0.12, bevelSegments: 4, curveSegments: 14 }));
const glow = (color: number, intensity = 0.55) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.35, metalness: 0.3 });

/** A gold laurel wreath round the head: two sprays of leaves meeting at the front (Champion). */
function laurel() {
  const g = new THREE.Group(), au = gold(0.35), leaf = new THREE.SphereGeometry(1, 18, 12);
  const stem = new THREE.TorusGeometry(1, 0.025, 8, 64, Math.PI * 0.86);
  for (const side of [-1, 1]) {
    // a thin gold stem from the back round to the front, leaves in pairs along it
    const st = mesh(stem, au);
    st.rotation.set(Math.PI / 2, 0, side > 0 ? Math.PI * 0.07 : Math.PI * 1.07);
    g.add(st);
    for (let i = 0; i < 12; i++) {
      const t = 0.08 + i * 0.072, a = side * t * Math.PI;
      for (const up of [1, -1]) {
        const m = mesh(leaf, au);
        m.scale.set(0.17, 0.075, 0.035);
        m.position.set(Math.sin(a) * 1.0, up * 0.07, Math.cos(a) * 1.0);
        m.rotation.set(0, a + Math.PI / 2, up * side * 0.55);
        g.add(m);
      }
    }
  }
  return g;
}

/** A garland of little flowers round the neck (Social). */
function garland(f: Fit, s: Spec) {
  const g = new THREE.Group(), n = neckOf(f, s), petalGeo = new THREE.SphereGeometry(1, 12, 8);
  const cols = [0xf27b9b, 0xffcf4a, 0xffffff, 0xf59a5c, 0xc79cf2];
  const centre = plastic(0xf5c542, 0.4), leafM = plastic(0x6fae55, 0.5);
  const count = 14;
  for (let i = 0; i < count; i++) {
    const th = -1.7 + (i / (count - 1)) * 3.4, p = around(f, n.y - 0.01 - 0.02 * Math.cos(th), th, 0.03, n);
    const fl = new THREE.Group(), petal = plastic(cols[i % cols.length], 0.45), r = 0.018 + n.rx * 0.02;
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2, m = mesh(petalGeo, petal); m.scale.set(r, r * 0.65, r * 0.45); m.position.set(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95, 0); m.rotation.z = a; fl.add(m); }
    const c = mesh(petalGeo, centre); c.scale.setScalar(r * 0.55); c.position.z = r * 0.25; fl.add(c);
    if (i % 2) { const l = mesh(petalGeo, leafM); l.scale.set(r * 1.2, r * 0.45, r * 0.3); l.position.set(r * 1.6, -r * 0.6, -r * 0.2); l.rotation.z = -0.6; fl.add(l); }
    fl.position.copy(p);
    fl.lookAt(p.clone().add(new THREE.Vector3(Math.sin(th), 0.15, Math.cos(th))));
    g.add(fl);
  }
  return g;
}

/** Floating pink hearts and a soft glow (Cherished). */
function hearts(f: Fit, s: Spec) {
  const g = new THREE.Group(), geo = puffy(heartShape(), 0.25), m = glow(0xff7aa8, 0.45), H = s.head;
  [[-0.42, 0.18, 0.9], [0.45, 0.05, 1.1], [0.3, 0.32, 0.7], [-0.3, -0.12, 0.8]].forEach(([x, y, sc], i) => {
    const h = mesh(geo, m);
    h.scale.setScalar(0.03 * sc);
    h.position.set(x * (H.rx + 0.25) * 1.6, H.y + y * 0.6, H.z + 0.12);
    h.userData.anim = { kind: "float", phase: i * 1.7 };
    g.add(h);
  });
  return g;
}

/** A plaster on the cheek (Scrappy). */
function plaster(s: Spec) {
  const g = new THREE.Group(), F = s.face;
  const band = mesh(new THREE.BoxGeometry(0.11, 0.035, 0.008), plastic(0xf3d2b0, 0.6));
  const pad = mesh(new THREE.BoxGeometry(0.035, 0.03, 0.01), plastic(0xfbeee0, 0.6));
  pad.position.z = 0.002;
  g.add(band, pad);
  g.position.set(F.w * 0.36, F.y - 0.08, F.z - 0.02);
  g.rotation.set(0, 0.55, -0.5);
  return g;
}

/** A golden halo floating above the head. */
function halo(s: Spec) {
  const H = s.head, r = H.rx * 0.78;
  const m = mesh(new THREE.TorusGeometry(r, 0.016, 16, 80), glow(0xffd36b, 0.8));
  m.rotation.x = Math.PI / 2 - 0.25;
  m.position.set(0, H.crownY + 0.12, H.z);
  m.userData.anim = { kind: "bob", phase: 0 };
  return m;
}

/** Four-point sparkles twinkling round the head. */
function sparkles(s: Spec) {
  const g = new THREE.Group(), geo = puffy(starShape(4, 0.32), 0.12), H = s.head;
  [[-1, 0.12, 1], [1.05, 0.02, 0.8], [0.7, 0.28, 0.6], [-0.75, -0.18, 0.55]].forEach(([x, y, sc], i) => {
    const st = mesh(geo, glow(i % 2 ? 0xfff2c4 : 0xffd36b, 0.9));
    st.scale.setScalar(0.035 * sc);
    st.position.set(x * (H.rx + 0.12), H.y + y, H.z + 0.1);
    st.userData.anim = { kind: "twinkle", phase: i * 1.3 };
    g.add(st);
  });
  return g;
}

/** A small golden star on the cheek (Comet). */
function comet(s: Spec) {
  const F = s.face, st = mesh(puffy(starShape(5, 0.45), 0.2), glow(0xffc94a, 0.5));
  st.scale.setScalar(0.026);
  st.position.set(F.w * 0.34, F.y - 0.06, F.z - 0.045);
  st.rotation.set(0, 0.45, 0.2);
  return st;
}

/* ---------- putting it on ---------- */

/** The piece built and fitted on a pet of this species, in the pet's own space; null if either has no 3D. */
export function buildItem(species: string, sku: string, opt: Partial<Opt> = {}): THREE.Group | null {
  const f = fitOf(species), s = SPECIES[species];
  if (!f || !s) return null;
  const o: Opt = { detail: opt.detail ?? true };
  const out = new THREE.Group();
  out.name = sku;
  const H = s.head;
  if (sku === "beanie" || sku === "pumpkin") {
    const hat = sku === "beanie" ? beanie(o) : pumpkin(o), k = 1.06;
    hat.scale.set(H.rx * k, ((H.rx + H.rz) / 2) * k, H.rz * k);
    hat.position.set(0, H.y, H.z);
    hat.rotation.x = H.tilt;
    out.add(hat);
  } else if (sku === "crown") {
    const c = crown();
    c.scale.set(H.crownR, H.crownR * 0.75, H.crownR * 0.9);
    c.position.set(0, H.crownY - H.crownR * 0.12, H.z);
    c.rotation.x = H.tilt * 0.6;
    out.add(c);
  } else if (sku === "rivalry-ribbon") {
    // pinned high on the left of the head, turned to face the front
    const r = rosette(), th = -0.95, p = around(f, H.y + 0.06, th, 0.015, { rx: H.rx * 0.95, rz: H.rz * 0.95, cz: H.z });
    r.scale.setScalar(0.15 + H.rx * 0.1);
    r.position.copy(p);
    r.rotation.set(-0.1, th * 0.45, 0.3);
    out.add(r);
  } else if (sku === "specs") {
    const g = specs(0.32);
    g.scale.setScalar(s.face.w);
    g.position.set(0, s.face.y, s.face.z + 0.02);
    out.add(g);
  } else if (sku === "scarf" || sku === "frost") out.add(scarf(f, s, o, sku));
  else if (sku === "streak-bandana") out.add(bandana(f, s));
  else if (sku === "streak-collar") out.add(collar(f, s));
  else if (sku === "bow") {
    const n = neckOf(f, s), b = bow(), w = Math.min(0.24, Math.max(0.15, n.rx * 0.55));
    b.scale.setScalar(w / 1.05);
    b.position.set(0, n.y - 0.005, n.cz + n.rz + 0.045);
    b.rotation.x = -0.12;
    out.add(b);
  } else if (sku === "form-champion") {
    const w = laurel();
    w.scale.set(H.rx * 0.98, H.rx * 0.9, H.rz * 0.98);
    w.position.set(0, H.y + 0.05, H.z);
    w.rotation.x = H.tilt;
    out.add(w);
  } else if (sku === "form-social") out.add(garland(f, s));
  else if (sku === "form-cherished") out.add(hearts(f, s));
  else if (sku === "form-scrappy") out.add(plaster(s));
  else if (sku === "trait-halo") out.add(halo(s));
  else if (sku === "trait-shades") {
    const g = specs(0.32, true);
    g.scale.setScalar(s.face.w);
    g.position.set(0, s.face.y, s.face.z + 0.02);
    out.add(g);
  } else if (sku === "trait-sparkle") out.add(sparkles(s));
  else if (sku === "trait-crown") {
    const c = crown();
    c.scale.set(H.crownR * 0.75, H.crownR * 0.6, H.crownR * 0.7);
    c.position.set(0, H.crownY - H.crownR * 0.05, H.z);
    c.rotation.x = H.tilt * 0.6;
    out.add(c);
  } else if (sku === "trait-comet") out.add(comet(s));
  else return null;
  out.traverse((x) => { if ((x as THREE.Mesh).isMesh) { (x as THREE.Mesh).castShadow = true; (x as THREE.Mesh).receiveShadow = true; } });
  return out;
}
