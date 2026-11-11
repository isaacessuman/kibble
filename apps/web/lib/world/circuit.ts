import * as THREE from "three";
import { Kit } from "./buildings";
import { clay } from "./clay";
import { TOWN_Y, pathMask } from "./layout";
import { BOX_ROWS, PADS, WALLS, WALL_OFF, gridSpot } from "./race";
import { LAP, PADDOCK, ROAD_HW, STAND, TRACK, VERGE, besideTrack, trackAt } from "./track";

/* Kartwheel Cay's circuit as things to look at: the road and its sand, the kerbs, the start gantry and its lights, the
   tyre walls, the grandstand, and the things a race puts on the road (treat boxes, boost pads, puddles, yarn, a
   kart's bubble). Where everything stands comes from lib/world/track.ts and lib/world/race.ts; nothing here decides
   anything. A few thousand triangles and about a dozen drawing instructions in all. */

const tex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true) => {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};
const N = TRACK.length, Y = TOWN_Y;

/** A strip along the track between two distances from its centre line. `v` runs along the road, one unit per `tile` metres. */
function ribbon(offA: number, offB: number, lift: number, tile: number, keep: (i: number) => boolean = () => true) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < N; i++) {
    if (!keep(i)) continue;
    const a = TRACK[i], b = TRACK[(i + 1) % N], d0 = a.d, d1 = i === N - 1 ? LAP : b.d, base = pos.length / 3;
    for (const [s, d] of [[a, d0], [b, d1]] as const) for (const [off, u] of [[offA, 0], [offB, 1]] as const) { pos.push(s.x - s.tz * off, Y + lift, s.z + s.tx * off); uv.push(u, d / tile); }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2); // (wound to face up)
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// laid a hair above the ground and told to win the depth test, so the road never flickers through the grass far off
const flatMat = (o: THREE.MeshStandardMaterialParameters, bias: number) => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -bias, polygonOffsetUnits: -bias * 2, ...o });

export function makeCircuit(phone: boolean) {
  const group = new THREE.Group(), tick: Array<(t: number) => void> = [];
  const flat = (g: THREE.BufferGeometry, m: THREE.Material) => { const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; group.add(mesh); return mesh; };

  // ---- the ground: sand out to the tyre walls, the road over it, kerbs on the inside and outside of every bend
  flat(ribbon(-(ROAD_HW + VERGE), ROAD_HW + VERGE, 0.02, 6), flatMat({ color: 0xe9d6a4 }, 1));
  const asphalt = tex(256, 256, (g) => {
    g.fillStyle = "#4b4e5a"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1500; i++) { const v = 60 + Math.random() * 50; g.fillStyle = `rgba(${v},${v},${v + 8},.35)`; g.fillRect(Math.random() * 256, Math.random() * 256, 1.6, 1.6); }
    g.fillStyle = "#f6f1e6"; g.fillRect(6, 0, 7, 256); g.fillRect(243, 0, 7, 256); // the edge lines
    g.fillStyle = "#ffd76a"; g.fillRect(125, 0, 6, 120); // the centre dashes
  });
  flat(ribbon(-ROAD_HW, ROAD_HW, 0.05, 7), flatMat({ map: asphalt, roughness: 0.82 }, 2));
  const kerb = tex(64, 64, (g) => { g.fillStyle = "#f4efe6"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#e5483b"; g.fillRect(0, 0, 64, 32); }), bend = (i: number) => Math.abs(TRACK[i].turn) > 1 / 50 || Math.abs(TRACK[(i + 6) % N].turn) > 1 / 50 || Math.abs(TRACK[(i + N - 6) % N].turn) > 1 / 50;
  const kerbMat = flatMat({ map: kerb, roughness: 0.7 }, 3);
  flat(ribbon(ROAD_HW - 0.15, ROAD_HW + 1.05, 0.07, 2.4, bend), kerbMat); flat(ribbon(-ROAD_HW - 1.05, -ROAD_HW + 0.15, 0.07, 2.4, bend), kerbMat);

  // ---- the start: a chequered line, the grid's boxes, and a gantry over the road with five lights
  const chequer = tex(128, 32, (g) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? "#17171c" : "#f7f4ee"; g.fillRect(i * 8, j * 8, 8, 8); } }, false);
  const s0 = trackAt(0), h0 = Math.atan2(s0.tx, s0.tz);
  { const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HW * 2, 2.2).rotateX(-Math.PI / 2), flatMat({ map: chequer, roughness: 0.6 }, 4)); m.position.set(s0.x, Y + 0.08, s0.z); m.rotation.y = h0; group.add(m); }
  { const k = new Kit(); for (let i = 0; i < 8; i++) { const q = gridSpot(i), c = Math.cos(q.h), s = Math.sin(q.h), at = (dx: number, dz: number) => ({ x: q.x + dx * c + dz * s, z: q.z - dx * s + dz * c }); for (const [dx, dz, w, d] of [[0, 1.9, 2.4, 0.16], [-1.2, 1.2, 0.16, 1.5], [1.2, 1.2, 0.16, 1.5]] as const) { const p = at(dx, dz); k.box(w, 0.03, d, 0xf7f4ee, p.x, Y + 0.08, p.z, q.h); } }
    const m = new THREE.Mesh(k.merged("base")!, flatMat({ vertexColors: true }, 4)); group.add(m); }
  const lights: THREE.Mesh[] = [];
  {
    const k = new Kit(), c = Math.cos(h0), s = Math.sin(h0), W = ROAD_HW + VERGE + 1.2, at = (dx: number, dz = 0) => ({ x: s0.x + dx * c + dz * s, z: s0.z - dx * s + dz * c });
    // (high enough that the camera of a phone held upright, which rides about six metres up, passes under the lights)
    const UP = 1.3;
    for (const side of [-1, 1]) { const p = at(side * W); k.cyl(0.42, 0.5, 8.6 + UP, 0x3a3f4e, p.x, Y, p.z, 12); k.box(1.5, 0.5, 1.5, 0x2c2f3a, p.x, Y, p.z, h0); k.ball(0.55, 0xffc94d, p.x, Y + 8.9 + UP, p.z); }
    k.box(W * 2 + 0.6, 1.9, 0.5, 0x2c2f3a, s0.x, Y + 6.6 + UP, s0.z, h0); k.box(W * 2 + 0.6, 0.22, 0.7, 0xffc94d, s0.x, Y + 8.5 + UP, s0.z, h0); k.box(W * 2 + 0.6, 0.22, 0.7, 0xffc94d, s0.x, Y + 6.4 + UP, s0.z, h0);
    k.box(5.4, 1.05, 0.7, 0x17171c, s0.x, Y + 5.2 + UP, s0.z, h0); // the lights' housing
    const m = new THREE.Mesh(k.merged("base")!, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }), { bump: 0.4, freq: 3 })); m.castShadow = !phone; group.add(m);
    // the banner, read from the grid
    const banner = tex(1024, 128, (g) => { g.fillStyle = "#1d2030"; g.fillRect(0, 0, 1024, 128); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { if ((i + j) % 2) continue; g.fillStyle = "#f7f4ee"; g.fillRect(i * 16, j * 16, 16, 16); g.fillRect(896 + i * 16, j * 16, 16, 16); } g.fillStyle = "#ffd76a"; g.font = "900 78px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("KIBBLE GRAND PRIX", 512, 68); }, false);
    for (const face of [-1, 1]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, 1.7), new THREE.MeshBasicMaterial({ map: banner, toneMapped: false })); const p = at(0, face * 0.27); b.position.set(p.x, Y + 7.55 + UP, p.z); b.rotation.y = h0 + (face > 0 ? 0 : Math.PI); group.add(b); }
    for (let i = 0; i < 5; i++) { const p = at((i - 2) * 1.0, -0.38), l = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), new THREE.MeshBasicMaterial({ color: 0x3a1512, toneMapped: false })); l.position.set(p.x, Y + 5.72 + UP, p.z); group.add(l); lights.push(l); }
  }

  // ---- tyre walls along the outside of the bends, and arrow boards where the road turns hardest
  {
    const k = new Kit(), paint = [0xf4efe6, 0xe5483b, 0x2c2e38];
    // (two tyres high and one every two metres on a computer; one tall stack every three on a phone, which draws every triangle)
    // (and none where the footpath from the pier crosses the road: a gap to walk through)
    for (let i = 0, n = 0; i < N; i += phone ? 3 : 2) for (const side of [1, -1]) { if (!(WALLS[i] & (side > 0 ? 1 : 2))) continue; const q = besideTrack(TRACK[i].d, side * (WALL_OFF + 0.45)); if (pathMask(q.x, q.z) > 0.2) continue; for (let y = 0; y < (phone ? 1 : 2); y++) k.add(new THREE.CylinderGeometry(phone ? 0.8 : 0.62, phone ? 0.8 : 0.62, phone ? 0.85 : 0.42, phone ? 7 : 10), paint[(n + y) % 3], new THREE.Matrix4().makeTranslation(q.x, Y + (phone ? 0.43 : 0.21 + y * 0.43), q.z)); n++; }
    for (let i = 0; i < N; i += 9) { const side = WALLS[i] === 1 ? 1 : WALLS[i] === 2 ? -1 : 0; if (!side || Math.abs(TRACK[i].turn) < 1 / 16) continue; const q = besideTrack(TRACK[i].d, side * (WALL_OFF + 1.8)), h = q.h + (side > 0 ? -Math.PI / 2 : Math.PI / 2); k.box(2.6, 1.3, 0.16, 0xffc94d, q.x, Y + 1.0, q.z, h); k.box(0.18, 1.0, 0.18, 0x3a3f4e, q.x, Y, q.z, h); k.box(1.1, 0.5, 0.2, 0x17171c, q.x, Y + 1.4, q.z, h); }
    const m = new THREE.Mesh(k.merged("base")!, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), { bump: 0.5, freq: 4 })); m.castShadow = !phone; group.add(m);
  }

  // ---- the grandstand inside the first bend, facing the road and the sea, with a crowd; flags along the shore side
  // of the straight; the podium by the paddock
  {
    const k = new Kit(), mid = STAND, L = STAND.len, h = Math.PI / 2, c = Math.cos(h), s = Math.sin(h), at = (dx: number, dz: number) => ({ x: mid.x - dx * c + dz * s, z: mid.z + dx * s + dz * c });
    // (dx runs back from the front row, away from the road; dz along the rows: the rows climb as they go back)
    for (let row = 0; row < 5; row++) { const p = at(row * 1.5, 0); k.box(1.5, 0.75 + row * 0.75, L, row % 2 ? 0xdfe4ee : 0xc9cfdc, p.x, Y, p.z, h); }
    { const p = at(8.2, 0); k.box(0.6, 6.6, L, 0x4f7fd6, p.x, Y, p.z, h); const r = at(4.2, 0); k.box(9.4, 0.3, L + 1, 0xff6b5a, r.x, Y + 6.5, r.z, h); for (const e of [-L / 2 + 0.4, L / 2 - 0.4]) { const q = at(0.4, e); k.cyl(0.18, 0.18, 6.5, 0x3a3f4e, q.x, Y, q.z, 8); } }
    const shirts = [0xff6b5a, 0x4fb3ff, 0xffc94d, 0x7bd66f, 0xc48bff, 0xff8fc7, 0xf7f4ee, 0x4fd6c8]; let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let row = 0; row < 5; row++) for (let j = -L / 2 + 1; j <= L / 2 - 1; j += phone ? 1.7 : 1.05) { if (rnd() < 0.2) continue; const p = at(row * 1.5 + 0.1, j + (rnd() - 0.5) * 0.4), y = Y + 0.75 + row * 0.75; k.box(0.5, 0.62, 0.42, shirts[Math.floor(rnd() * shirts.length)], p.x, y, p.z, h); k.add(new THREE.SphereGeometry(0.24, 6, 5), 0xf2c9a0, new THREE.Matrix4().makeTranslation(p.x, y + 0.86, p.z)); }
    // bunting poles along the shore side of the straight
    for (let d = LAP - 34; d <= LAP + 22; d += 8) { const p = besideTrack(d, -(ROAD_HW + VERGE + 1.4)); k.cyl(0.09, 0.09, 4.6, 0xf7f4ee, p.x, Y, p.z, 6); k.box(0.06, 0.62, 1.0, shirts[Math.abs(Math.round(d)) % shirts.length], p.x, Y + 3.9, p.z, p.h); }
    // the podium by the paddock
    { const P = PADDOCK, steps: Array<[number, number, number]> = [[0, 1.5, 0xffc94d], [-2.3, 1.05, 0xd5dae4], [2.3, 0.7, 0xd9966a]]; for (const [dx, hgt, col] of steps) k.box(2.2, hgt, 2.2, col, P.x + 7 + dx, Y, P.z + 6); }
    const m = new THREE.Mesh(k.merged("base")!, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), { bump: 0.4, freq: 3 })); m.castShadow = !phone; m.receiveShadow = true; group.add(m);
  }

  // ---- the paddock: a paved round with a chequered flag over it, where a race is called
  {
    const k = new Kit(), P = PADDOCK;
    k.cyl(0.11, 0.13, 6.2, 0xf7f4ee, P.x, Y, P.z - 1.2, 8); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) k.box(0.52, 0.5, 0.07, (i + j) % 2 ? 0x17171c : 0xf7f4ee, P.x + 0.37 + i * 0.52, Y + 4.6 + j * 0.5, P.z - 1.2);
    k.ball(0.2, 0xffc94d, P.x, Y + 6.3, P.z - 1.2);
    const m = new THREE.Mesh(k.merged("base")!, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), { bump: 0.3, freq: 3 })); m.castShadow = !phone; group.add(m);
    const ring = tex(256, 256, (g) => { g.clearRect(0, 0, 256, 256); g.fillStyle = "#e9d6a4"; g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill(); for (let i = 0; i < 24; i++) { g.fillStyle = i % 2 ? "#17171c" : "#f7f4ee"; g.beginPath(); g.moveTo(128, 128); g.arc(128, 128, 126, (i / 24) * 6.2832, ((i + 1) / 24) * 6.2832); g.closePath(); g.fill(); } g.fillStyle = "#e9d6a4"; g.beginPath(); g.arc(128, 128, 108, 0, 7); g.fill(); }, false);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40).rotateX(-Math.PI / 2), flatMat({ map: ring, transparent: true }, 3)); disc.position.set(P.x, Y + 0.05, P.z); disc.receiveShadow = true; group.add(disc);
  }

  // ---- boost pads: arrows that run forward
  const arrows = tex(64, 64, (g) => { g.fillStyle = "#ff8a1f"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#fff3b0"; g.beginPath(); g.moveTo(32, 6); g.lineTo(58, 40); g.lineTo(44, 40); g.lineTo(32, 26); g.lineTo(20, 40); g.lineTo(6, 40); g.closePath(); g.fill(); });
  arrows.repeat.set(1, 2);
  const padMat = new THREE.MeshBasicMaterial({ map: arrows, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 });
  for (const p of PADS) { const q = besideTrack(p.d, p.off), m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 5).rotateX(-Math.PI / 2), padMat); m.position.set(q.x, Y + 0.09, q.z); m.rotation.y = q.h + Math.PI; group.add(m); }
  tick.push((t) => { arrows.offset.y = 1 - ((t * 1.6) % 1); });

  // ---- treat boxes: a wrapped parcel with a paw on it, turning and bobbing; gone for a moment once taken
  const paw = tex(128, 128, (g) => {
    const grd = g.createLinearGradient(0, 0, 128, 128); grd.addColorStop(0, "#7c5cff"); grd.addColorStop(0.5, "#3ec7ff"); grd.addColorStop(1, "#ff7ac8"); g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = 8; g.strokeRect(6, 6, 116, 116);
    g.fillStyle = "#fff"; g.beginPath(); g.ellipse(64, 78, 21, 17, 0, 0, 7); g.fill(); for (const [x, y] of [[38, 54], [54, 40], [74, 40], [90, 54]]) { g.beginPath(); g.ellipse(x, y, 8.5, 10.5, 0, 0, 7); g.fill(); }
  }, false);
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), new THREE.MeshStandardMaterial({ map: paw, emissive: 0xffffff, emissiveMap: paw, emissiveIntensity: 0.55, roughness: 0.35, transparent: true, opacity: 0.94 }), BOX_ROWS.length);
  boxes.frustumCulled = false; group.add(boxes);
  const boxAt = BOX_ROWS.map((b) => besideTrack(b.d, b.off)), o = new THREE.Object3D();
  /** `left` is how long each box still has to wait before it is back (0: there). */
  const setBoxes = (t: number, left: ArrayLike<number>) => {
    for (let i = 0; i < boxAt.length; i++) { const k = left[i] > 0 ? 0 : 1; o.position.set(boxAt[i].x, Y + 1.5 + Math.sin(t * 2.2 + i) * 0.16, boxAt[i].z); o.rotation.set(t * 0.9 + i, t * 1.3 + i * 0.7, 0); o.scale.setScalar(k); o.updateMatrix(); boxes.setMatrixAt(i, o.matrix); }
    boxes.instanceMatrix.needsUpdate = true;
  };
  setBoxes(0, BOX_ROWS.map(() => 0));

  // ---- what a race leaves on the road: puddles and rolling yarn, and the bubble round a kart
  const puddles = new THREE.InstancedMesh(new THREE.CircleGeometry(1.5, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4fb3ff, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.82, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }), 24);
  const yarns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.75, 1), new THREE.MeshStandardMaterial({ color: 0xff5fa8, roughness: 0.9, flatShading: true }), 8);
  const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1.75, 18, 12), new THREE.MeshStandardMaterial({ color: 0xbfeaff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }), 8);
  for (const m of [puddles, yarns, bubbles]) { m.frustumCulled = false; m.count = 0; group.add(m); }
  const place = (m: THREE.InstancedMesh, list: Array<{ x: number; y: number; z: number; s?: number; spin?: number }>) => {
    m.count = Math.min(list.length, m.instanceMatrix.count);
    for (let i = 0; i < m.count; i++) { const p = list[i]; o.position.set(p.x, p.y, p.z); o.rotation.set(p.spin ?? 0, (p.spin ?? 0) * 0.7, 0); o.scale.setScalar(p.s ?? 1); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }
    m.instanceMatrix.needsUpdate = true;
  };

  group.updateMatrixWorld(true);
  return {
    group, lights,
    /** every frame: the arrows on the pads run, the boxes turn */
    tick: (t: number, boxLeft?: ArrayLike<number>) => { for (const f of tick) f(t); setBoxes(t, boxLeft ?? ZERO); },
    /** the start lights: how many of the five are lit, and whether they have gone green */
    setLights: (n: number, green: boolean) => { lights.forEach((l, i) => (l.material as THREE.MeshBasicMaterial).color.setHex(green ? 0x39ff7a : i < n ? 0xff3b2f : 0x3a1512)); },
    setPuddles: (l: Array<{ x: number; z: number }>) => place(puddles, l.map((p) => ({ x: p.x, y: Y + 0.1, z: p.z }))),
    setYarn: (l: Array<{ x: number; z: number }>, t: number) => place(yarns, l.map((p) => ({ x: p.x, y: Y + 0.8, z: p.z, spin: t * 9 }))),
    setBubbles: (l: Array<{ x: number; y: number; z: number }>, t: number) => place(bubbles, l.map((p) => ({ x: p.x, y: p.y + 1.1, z: p.z, s: 1 + Math.sin(t * 5) * 0.04 }))),
  };
}
const ZERO = BOX_ROWS.map(() => 0);
