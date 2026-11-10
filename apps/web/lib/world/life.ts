import * as THREE from "three";
import { Kit } from "./buildings";
import { BOAT_LOOPS, ISLANDS, LANDMARKS, MOORINGS, PROPS, heightAt, type PropKind } from "./layout";
import type { Look } from "./looks";
import { clay } from "./clay";
import { FLY, GULL, butterflyGeometry, flapMaterial, flock, gullGeometry } from "./creatures";
import type { Patch } from "./props";
import { DOCKS } from "./ferry";

/* What makes the place look lived in: things left out in the street, boats, gulls, butterflies and the fen's fireflies. */

function rnd(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WOOD = 0xa9744a, DARK = 0x7d5533;

function propGeo(kind: PropKind) {
  const k = new Kit();
  if (kind === "bench") { k.box(2.4, 0.14, 0.7, WOOD, 0, 0.62, 0); k.box(2.4, 0.5, 0.1, WOOD, 0, 0.95, -0.32); for (const x of [-1, 1]) k.box(0.14, 0.62, 0.6, DARK, x, 0, 0); }
  else if (kind === "barrel") { k.cyl(0.46, 0.46, 1.1, 0xa06a3e, 0, 0, 0, 10); k.cyl(0.5, 0.5, 0.1, 0x5e5a54, 0, 0.22, 0, 10); k.cyl(0.5, 0.5, 0.1, 0x5e5a54, 0, 0.8, 0, 10); }
  else if (kind === "crate") { k.box(1, 0.9, 1, 0xb98a56, 0, 0, 0); for (const y of [0.06, 0.74]) k.box(1.06, 0.1, 1.06, DARK, 0, y, 0); k.box(0.72, 0.62, 0.72, 0xc89a64, 0.1, 0.9, 0.05); }
  else if (kind === "planter") { k.box(1.6, 0.6, 0.7, 0xb5694a, 0, 0, 0); for (let i = -2; i <= 2; i++) { k.add(new THREE.IcosahedronGeometry(0.26, 0), i % 2 ? 0xe2536b : 0xf2c14e, new THREE.Matrix4().makeTranslation(i * 0.32, 0.86, (i % 2) * 0.1)); k.add(new THREE.IcosahedronGeometry(0.22, 0), 0x6fae55, new THREE.Matrix4().makeTranslation(i * 0.32 + 0.14, 0.68, -0.14)); } }
  else {
    k.box(2.3, 0.2, 1.3, WOOD, 0, 0.72, 0); k.box(2.3, 0.6, 0.08, DARK, 0, 0.9, 0.62); k.box(2.3, 0.6, 0.08, DARK, 0, 0.9, -0.62);
    for (const z of [-0.74, 0.74]) k.add(new THREE.TorusGeometry(0.45, 0.07, 6, 14), 0x5a4330, new THREE.Matrix4().makeTranslation(0, 0.5, z));
    for (const [x, z] of [[-1.05, -0.55], [1.05, -0.55], [-1.05, 0.55], [1.05, 0.55]]) k.box(0.08, 2.3, 0.08, DARK, x, 0.8, z);
    for (let i = 0; i < 6; i++) k.box(0.42, 0.1, 1.7, i % 2 ? 0xffffff : 0xe2703f, -1.05 + i * 0.42, 3.1, 0);
    for (let i = 0; i < 7; i++) k.add(new THREE.IcosahedronGeometry(0.2, 0), [0xe25a4b, 0xf2a93b, 0x7cc06a][i % 3], new THREE.Matrix4().makeTranslation(-0.9 + i * 0.3, 1.05, (i % 2) * 0.3 - 0.15));
  }
  return k.merged("base")!;
}

export function makeLife(look: Look, phone: boolean) {
  const group = new THREE.Group(), patches: Patch[] = [], o = new THREE.Object3D(), c = new THREE.Color(), r = rnd(9090);

  // ------------------------------------------------------------------ the streets
  const propMat = clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), { bump: 1, freq: 2.6, mottle: 0.08 }), cellOf = new Map<string, typeof PROPS>();
  for (const p of PROPS) { const key = `${p.kind}|${Math.floor(p.x / 100)},${Math.floor(p.z / 100)}`; const l = cellOf.get(key); if (l) l.push(p); else cellOf.set(key, [p]); }
  const geos = new Map<PropKind, THREE.BufferGeometry>();
  for (const [key, list] of cellOf) {
    const kind = key.split("|")[0] as PropKind; let geo = geos.get(kind); if (!geo) geos.set(kind, (geo = propGeo(kind)));
    const m = new THREE.InstancedMesh(geo, propMat, list.length); m.castShadow = !phone;
    list.forEach((p, i) => { o.position.set(p.x, heightAt(p.x, p.z), p.z); o.rotation.set(0, p.ry, 0); o.scale.setScalar(1); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    m.computeBoundingSphere(); group.add(m); patches.push({ obj: m, x: m.boundingSphere!.center.x, z: m.boundingSphere!.center.z });
  }

  // ------------------------------------------------------------------ boats
  const hk = new Kit(); hk.add(new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0xffffff, new THREE.Matrix4().compose(new THREE.Vector3(0, 0.9, 0), new THREE.Quaternion(), new THREE.Vector3(1.3, 1.05, 3.5)));
  const rk = new Kit(); rk.add(new THREE.CylinderGeometry(1, 1, 0.12, 16), 0xd6b488, new THREE.Matrix4().compose(new THREE.Vector3(0, 0.82, 0), new THREE.Quaternion(), new THREE.Vector3(1.2, 1, 3.3))); rk.cyl(0.07, 0.1, 6.4, 0x7d5533, 0, 0.8, 0.5, 6); rk.box(1.2, 0.8, 1.4, 0xfff4dd, 0, 0.88, -1.5); rk.box(1.5, 0.12, 1.7, 0x8a5a36, 0, 1.68, -1.5);
  const sailGeo = new THREE.BufferGeometry(); sailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 1.6, 0.55, 0, 7, 0.55, 0, 1.6, 3.2, 0, 1.6, 0.25, 0, 6.4, 0.25, 0, 1.6, -2.5]), 3)); sailGeo.computeVertexNormals();
  const boats = [...MOORINGS.map((m, i) => ({ x: m.x, z: m.z, ry: m.ry, loop: null as null | (typeof BOAT_LOOPS)[number], phase: i * 1.7 })), ...BOAT_LOOPS.map((l, i) => ({ x: l.x, z: l.z, ry: 0, loop: l, phase: i * 2.3 }))];
  const hullMat = clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), { bump: 0.7, freq: 2.4 }), hulls = new THREE.InstancedMesh(hk.merged("base")!, hullMat, boats.length), rigs = new THREE.InstancedMesh(rk.merged("base")!, propMat, boats.length);
  const sails = new THREE.InstancedMesh(sailGeo, new THREE.MeshStandardMaterial({ color: 0xfff6e6, side: THREE.DoubleSide, roughness: 0.9 }), BOAT_LOOPS.length);
  const paint = [0xe2703f, 0x2f7fc0, 0xfdf6e6, 0x2fa8a0, 0xd9493f, 0xf6c544];
  boats.forEach((_, i) => hulls.setColorAt(i, c.set(paint[i % paint.length])));
  for (const m of [hulls, rigs, sails]) m.frustumCulled = false;
  group.add(hulls, rigs, sails);

  // ------------------------------------------------------------------ gulls, butterflies, fireflies
  const light = LANDMARKS.find((l) => l.id === "lighthouse")!;
  // over the town, the lighthouse, and every pier where the fishing boats and the seaplanes come in
  const flocks = [{ x: 60, z: -68 }, { x: 68, z: 136 }, { x: -200, z: 70 }, { x: light.x, z: light.z }, { x: -90, z: 215 }, ...DOCKS.map((d) => ({ x: d.berth.x, z: d.berth.z }))];
  const gullN = phone ? 16 : 44, gulls = Array.from({ length: gullN }, (_, i) => ({ f: flocks[i % flocks.length], r: 10 + r() * 34, h: 15 + r() * 18, a: r() * 6.28, sp: (0.18 + r() * 0.2) * (r() < 0.5 ? 1 : -1), ph: r() * 6.28, ox: 0, oy: 0, oz: 0, fright: 0 }));
  let lastT = 0;
  const { mesh: gullMesh, beat: gullBeat } = flock(gullGeometry(), flapMaterial(GULL, { roughness: 0.75 }), gullN); group.add(gullMesh);

  const flyN = phone ? 24 : 80, flies: Array<{ x: number; z: number; y: number; ph: number; sp: number }> = [];
  const meadow = ISLANDS.filter((i) => i.id !== "coral");
  for (let n = 0; flies.length < flyN && n < flyN * 40; n++) { const i = meadow[Math.floor(r() * meadow.length)], a = r() * 6.28, q = Math.sqrt(r()) * 0.9, x = i.cx + Math.cos(a) * i.rx * q, z = i.cz + Math.sin(a) * i.rz * q, y = heightAt(x, z); if (y > 1.2 && y < 9) flies.push({ x, z, y: y + 0.7, ph: r() * 6.28, sp: 0.5 + r() * 0.7 }); }
  const { mesh: flyMesh, beat: flyBeat } = flock(butterflyGeometry(), flapMaterial(FLY, { roughness: 0.55, rim: 0.5 }), flies.length);
  const hues = [0xffb347, 0xff7eb6, 0xb6a3ff, 0xfff27a, 0x7fd8ff]; flies.forEach((_, i) => flyMesh.setColorAt(i, c.set(hues[i % hues.length]))); group.add(flyMesh);

  const fen = ISLANDS.find((i) => i.id === "fen")!, sparkN = phone ? 26 : 90, sparks = Array.from({ length: sparkN }, () => { const a = r() * 6.28, q = Math.sqrt(r()) * 0.85, x = fen.cx + Math.cos(a) * fen.rx * q, z = fen.cz + Math.sin(a) * fen.rz * q; return { x, z, y: Math.max(heightAt(x, z), 0.2) + 0.7 + r() * 2.6, ph: r() * 6.28 }; });
  const dotCv = document.createElement("canvas"); dotCv.width = dotCv.height = 32; { const g = dotCv.getContext("2d")!, q = g.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(0.4, "rgba(255,255,255,.45)"); q.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = q; g.fillRect(0, 0, 32, 32); }
  const sparkPos = new Float32Array(sparkN * 3), sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  const sparkMesh = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dotCv), color: look.id === "lantern" ? 0xeaff9a : 0xdfff7a, size: 0.42, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); sparkMesh.frustumCulled = false; group.add(sparkMesh);

  /** `planes`: where any plane in the air is, so a flock it flies through scatters and settles back after. */
  const tick = (t: number, px: number, pz: number, planes: ReadonlyArray<{ x: number; y: number; z: number }> = []) => {
    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
    boats.forEach((b, i) => {
      let x = b.x, z = b.z, ry = b.ry;
      if (b.loop) { const a = t * (5.5 / b.loop.r) * (i % 2 ? 1 : -1) + b.phase; x = b.loop.x + Math.cos(a) * b.loop.r; z = b.loop.z + Math.sin(a) * b.loop.r; ry = -a + (i % 2 ? Math.PI : 0); }
      o.position.set(x, 0.04 + Math.sin(t * 1.1 + b.phase) * 0.09, z); o.rotation.set(Math.sin(t * 0.8 + b.phase) * 0.05, ry, Math.sin(t * 0.95 + b.phase * 2) * (b.loop ? 0.12 : 0.05)); o.scale.setScalar(1); o.updateMatrix();
      hulls.setMatrixAt(i, o.matrix); rigs.setMatrixAt(i, o.matrix); if (b.loop) sails.setMatrixAt(i - MOORINGS.length, o.matrix);
    });
    hulls.instanceMatrix.needsUpdate = rigs.instanceMatrix.needsUpdate = sails.instanceMatrix.needsUpdate = true;
    gulls.forEach((g, i) => {
      const a = g.a + t * g.sp; let x = g.f.x + Math.cos(a) * g.r + g.ox, y = g.h + Math.sin(t * 0.4 + g.ph) * 1.6 + g.oy, z = g.f.z + Math.sin(a) * g.r + g.oz;
      for (const p of planes) {
        const dx = x - p.x, dy = y - p.y, dz = z - p.z, d = Math.hypot(dx, dy, dz);
        if (d < 34 && d > 0.01) { const push = ((34 - d) / 34) * 70 * dt / d; g.ox += dx * push; g.oy += (dy + 6) * push * 0.6; g.oz += dz * push; g.fright = 2.5; }
      }
      // drift back to the circle once the plane has gone
      const back = Math.exp(-dt * (g.fright > 0 ? 0.05 : 0.35)); g.ox *= back; g.oy *= back; g.oz *= back; g.fright = Math.max(0, g.fright - dt);
      const far = Math.hypot(g.ox, g.oy, g.oz); if (far > 60) { const k = 60 / far; g.ox *= k; g.oy *= k; g.oz *= k; }
      x = g.f.x + Math.cos(a) * g.r + g.ox; z = g.f.z + Math.sin(a) * g.r + g.oz; y = Math.max(g.h + Math.sin(t * 0.4 + g.ph) * 1.6 + g.oy, heightAt(x, z) + 3);
      o.position.set(x, y, z);
      // heading along the circle, banked into the turn, nose dipping a touch as it climbs and sinks
      o.rotation.set(-Math.cos(t * 0.4 + g.ph) * 0.08, -a + (g.sp > 0 ? 0 : Math.PI), (g.sp > 0 ? -1 : 1) * (0.12 + 3 / g.r));
      o.scale.setScalar(1.15); o.updateMatrix(); gullMesh.setMatrixAt(i, o.matrix);
      // a few beats, then a long glide on slightly raised wings; frightened, it beats hard and fast
      const flap = g.fright > 0 || Math.sin(t * 0.5 + g.ph) > 0.3; gullBeat.array[i] = g.fright > 0 ? Math.sin(t * 13 + g.ph) * 0.75 + 0.05 : flap ? Math.sin(t * 7 + g.ph) * 0.55 + 0.05 : 0.1 + Math.sin(t * 1.3 + g.ph) * 0.03;
    });
    gullMesh.instanceMatrix.needsUpdate = true; gullBeat.needsUpdate = true;
    flies.forEach((f, i) => {
      if (Math.abs(f.x - px) > 70 || Math.abs(f.z - pz) > 70) { o.scale.setScalar(0); o.position.set(0, -50, 0); o.updateMatrix(); flyMesh.setMatrixAt(i, o.matrix); return; }
      const q = t * f.sp + f.ph; o.position.set(f.x + Math.sin(q) * 3.2 + Math.sin(q * 2.3) * 1.1, f.y + Math.sin(q * 3.1) * 0.5, f.z + Math.cos(q * 0.8) * 3.2); o.rotation.set(-0.25, q * 1.4, 0); o.scale.setScalar(1.6); o.updateMatrix(); flyMesh.setMatrixAt(i, o.matrix);
      flyBeat.array[i] = 0.25 + Math.sin(t * 17 + f.ph) * 1.05;
    });
    flyMesh.instanceMatrix.needsUpdate = true; flyBeat.needsUpdate = true;
    sparkMesh.visible = Math.hypot(fen.cx - px, fen.cz - pz) < 170;
    if (sparkMesh.visible) { sparks.forEach((s, i) => { sparkPos[i * 3] = s.x + Math.sin(t * 0.3 + s.ph) * 2.4; sparkPos[i * 3 + 1] = s.y + Math.sin(t * 0.7 + s.ph * 2) * 0.7; sparkPos[i * 3 + 2] = s.z + Math.cos(t * 0.25 + s.ph) * 2.4; }); sparkGeo.attributes.position.needsUpdate = true; }
  };
  return { group, patches, tick };
}
