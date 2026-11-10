import * as THREE from "three";
import { Kit } from "./buildings";
import { LAMPS, SOLIDS, TREES, WORLD_BOUNDS as B, heightAt, pathMask, type TreeKind } from "./layout";
import type { Look } from "./looks";

/* Everything there is a lot of: trees, lamps, flowers, tufts and clouds. Each is one instanced mesh per patch of the
   map, so what is behind the camera costs nothing. */

function rnd(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export type Patch = { obj: THREE.Object3D; x: number; z: number };
const blob = (r: number, d = 1) => new THREE.IcosahedronGeometry(r, d);
function treeGeo(kind: TreeKind, d = 2) {
  const big = (r: number) => blob(r, 1), small = (r: number) => blob(r, d >= 2 ? 1 : 0);
  const k = new Kit(), at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
  if (kind === "round") {
    k.cyl(0.26, 0.42, 2.6, 0x8b5e3c, 0, 0, 0, 7);
    k.add(big(1.9), 0x5fae4e, at(0, 3.9, 0, 1, 0.95, 1)); k.add(big(1.3), 0x74c05a, at(1.05, 3.2, 0.4)); k.add(big(1.25), 0x549e48, at(-0.95, 3.4, -0.45)); k.add(small(1), 0x86cf63, at(0.3, 5, 0.35)); k.add(small(0.9), 0x4c9142, at(-0.3, 2.9, 1));
  } else if (kind === "willow") {
    k.cyl(0.3, 0.55, 3, 0x6e5a42, 0, 0, 0, 7);
    k.add(big(2.1), 0x6d9c5a, at(0, 4.1, 0, 1.15, 0.72, 1.15));
    for (let a = 0; a < 6.28; a += 0.55) { const r = 1.9 + (a % 1) * 0.4; k.add(new THREE.ConeGeometry(0.34, 3.4, 4), 0x7fae62, new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, 2.6, Math.sin(a) * r), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)), new THREE.Vector3(1, 1, 1))); }
  } else if (kind === "apple") {
    k.cyl(0.2, 0.32, 1.9, 0x7f5a3d, 0, 0, 0, 7);
    k.add(big(1.65), 0x6aad4e, at(0, 3, 0, 1.1, 0.9, 1.1));
    for (let i = 0; i < 11; i++) { const a = i * 2.4, y = 2.3 + (i % 4) * 0.42, r = Math.sqrt(1 - ((y - 3) / 1.6) ** 2) * 1.74; k.add(blob(0.17, 0), 0xd8483f, at(Math.cos(a) * r, y, Math.sin(a) * r)); }
  } else if (kind === "pine") {
    k.cyl(0.22, 0.36, 1.8, 0x7a5236, 0, 0, 0, 7);
    k.cone(2, 2.9, 0x3f8a5a, 0, 1.4, 0, 8); k.cone(1.55, 2.5, 0x4a9a63, 0, 3, 0, 8); k.cone(1.05, 2.1, 0x57aa6c, 0, 4.6, 0, 8);
  } else if (kind === "palm") {
    for (let i = 0; i < 5; i++) k.add(new THREE.CylinderGeometry(0.2 - i * 0.015, 0.26 - i * 0.015, 1.3, 7), i % 2 ? 0xa67c52 : 0x8f6a45, at(i * i * 0.05, 0.65 + i * 1.22, 0));
    for (let a = 0; a < 6.28; a += 0.9) {
      const g = new THREE.ConeGeometry(0.42, 3.2, 4); g.scale(1, 1, 0.2); g.translate(0, 1.6, 0); g.rotateX(1.95);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(0.8, 6.2, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a), new THREE.Vector3(1, 1, 1));
      k.add(g, 0x4fa85a, m);
    }
  } else {
    k.cyl(0.36, 0.52, 2, 0xf2ead8, 0, 0, 0, 9);
    const c = new THREE.SphereGeometry(1.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); k.add(c, 0xd65a5a, at(0, 1.9, 0, 1, 0.85, 1));
    for (let i = 0; i < 6; i++) { const a = i * 1.05; k.add(blob(0.2, 0), 0xfff4e0, at(Math.cos(a) * 1.05, 2.72, Math.sin(a) * 1.05, 1, 0.5, 1)); }
  }
  return k.merged("base")!;
}

export function makeForest(look: Look, shadows: boolean) {
  const detail = shadows ? 2 : 1;
  const group = new THREE.Group(), uT = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  mat.color.setScalar(look.id === "lantern" ? 0.62 : look.id === "golden" ? 0.95 : 1);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = uT;
    sh.vertexShader = "uniform float uT;\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      #ifdef USE_INSTANCING
      float swayK = max(position.y - 1.6, 0.0); float swayP = instanceMatrix[3][0] * 0.31 + instanceMatrix[3][2] * 0.23;
      transformed.x += sin(uT * 1.25 + swayP) * 0.018 * swayK * swayK; transformed.z += cos(uT * 0.9 + swayP) * 0.012 * swayK * swayK;
      #endif`);
  };
  const cells = new Map<string, Record<TreeKind, typeof TREES>>();
  for (const t of TREES) {
    const key = `${Math.floor(t.x / 70)},${Math.floor(t.z / 70)}`;
    if (!cells.has(key)) cells.set(key, { round: [], pine: [], palm: [], mushroom: [], willow: [], apple: [] });
    cells.get(key)![t.kind].push(t);
  }
  const geos: Record<TreeKind, THREE.BufferGeometry> = { round: treeGeo("round", detail), pine: treeGeo("pine", detail), palm: treeGeo("palm", detail), mushroom: treeGeo("mushroom", detail), willow: treeGeo("willow", detail), apple: treeGeo("apple", detail) };
  const patches: Patch[] = [];
  const o = new THREE.Object3D(), c = new THREE.Color();
  for (const patch of cells.values()) for (const kind of Object.keys(geos) as TreeKind[]) {
    const list = patch[kind]; if (!list.length) continue;
    const m = new THREE.InstancedMesh(geos[kind], mat, list.length); m.castShadow = shadows; m.receiveShadow = false;
    list.forEach((t, i) => { o.position.set(t.x, heightAt(t.x, t.z) - 0.05, t.z); o.rotation.y = t.hue * 6.28; o.scale.setScalar(t.s * (kind === "mushroom" ? 1.05 : 1.2)); o.updateMatrix(); m.setMatrixAt(i, o.matrix); c.setRGB(0.86 + t.hue * 0.28, 0.9 + t.hue * 0.16, 0.86 + (1 - t.hue) * 0.2); m.setColorAt(i, c); });
    m.computeBoundingSphere(); group.add(m); patches.push({ obj: m, x: m.boundingSphere!.center.x, z: m.boundingSphere!.center.z });
  }
  return { group, patches, tick: (t: number) => { uT.value = t; } };
}

export function makeLamps(look: Look) {
  const group = new THREE.Group(), n = LAMPS.length, o = new THREE.Object3D();
  const k = new Kit(); k.cyl(0.09, 0.14, 4, 0x3c4656, 0, 0, 0, 8); k.box(0.9, 0.09, 0.14, 0x3c4656, 0, 4, 0); k.cone(0.46, 0.34, 0x3c4656, 0, 4.42, 0, 8);
  const posts = new THREE.InstancedMesh(k.merged("base")!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), n); posts.castShadow = true;
  const bright = new THREE.Color(0xffd98f).multiplyScalar(0.7 + look.glow * 1.3), dark = new THREE.Color(0x5a5650), bulbMat = new THREE.MeshBasicMaterial({ color: dark });
  let poolMesh: THREE.Object3D | null = null;
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.32, 12, 8), bulbMat, n);
  LAMPS.forEach((l, i) => { const y = heightAt(l.x, l.z); o.position.set(l.x, y, l.z); o.updateMatrix(); posts.setMatrixAt(i, o.matrix); o.position.y = y + 4.2; o.updateMatrix(); bulbs.setMatrixAt(i, o.matrix); });
  group.add(posts, bulbs);
  if (look.glow > 0.5) {
    // pools of lamplight on the ground, cheaper than real lights
    const cv = document.createElement("canvas"); cv.width = cv.height = 128; const g = cv.getContext("2d")!, gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, "rgba(255,214,140,.8)"); gr.addColorStop(0.5, "rgba(255,190,110,.22)"); gr.addColorStop(1, "rgba(255,180,100,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.PlaneGeometry(1, 1); plane.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: Math.min(1, look.glow * 0.5), polygonOffset: true, polygonOffsetFactor: -2 }), n);
    LAMPS.forEach((l, i) => { o.position.set(l.x, heightAt(l.x, l.z) + 0.06, l.z); o.scale.setScalar(13); o.updateMatrix(); pools.setMatrixAt(i, o.matrix); });
    o.scale.setScalar(1); pools.visible = false; poolMesh = pools; group.add(pools);
  }
  return { group, setOn: (on: boolean) => { bulbMat.color.copy(on ? bright : dark); if (poolMesh) poolMesh.visible = on; } };
}

const okGround = (x: number, z: number) => heightAt(x, z) > 1 && pathMask(x, z) === 0 && !SOLIDS.some((b) => x > b.x0 - 1 && x < b.x1 + 1 && z > b.z0 - 1 && z < b.z1 + 1);

export function makeGrowth(look: Look, density: number) {
  const group = new THREE.Group(), r = rnd(4242), o = new THREE.Object3D(), c = new THREE.Color(), patches: Patch[] = [];
  const dim = look.id === "lantern" ? 0.55 : 1;
  const tuft = new Kit(); for (let i = 0; i < 3; i++) { const g = new THREE.ConeGeometry(0.1, 0.72, 3); g.translate(0, 0.36, 0); g.rotateZ((i - 1) * 0.38); g.rotateY(i * 2.1); tuft.add(g, 0x7fc05a); }
  const flower = new Kit(); flower.cyl(0.025, 0.035, 0.5, 0x5a9a48, 0, 0, 0, 4); flower.add(new THREE.IcosahedronGeometry(0.17, 0), 0xffffff, new THREE.Matrix4().makeTranslation(0, 0.58, 0));
  const rock = new THREE.IcosahedronGeometry(0.7, 1);
  const sets: Array<{ geo: THREE.BufferGeometry; per: number; scale: [number, number]; colors: number[]; mat: THREE.Material }> = [
    { geo: tuft.merged("base")!, per: 0.2 * density, scale: [0.8, 1.7], colors: [0xffffff, 0xd8e8a8, 0xbfe0a0], mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }) },
    { geo: flower.merged("base")!, per: 0.05 * density, scale: [0.9, 1.5], colors: [0xffffff, 0xff9fb8, 0xffd75e, 0xb6a3ff, 0xff8a66], mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }) },
    { geo: rock, per: 0.006 * density, scale: [0.5, 1.7], colors: [0xffffff, 0xd8d4cc], mat: new THREE.MeshStandardMaterial({ color: look.rock, roughness: 0.92, flatShading: true }) },
  ];
  for (const s of sets) (s.mat as THREE.MeshStandardMaterial).color.multiplyScalar(dim);
  const PATCH = 60;
  for (const s of sets) {
    const byPatch = new Map<string, Array<{ x: number; z: number; sc: number; col: number; ry: number }>>();
    const step = 1 / Math.sqrt(s.per);
    for (let x = B.x0 + 20; x < B.x1 - 20; x += step) for (let z = B.z0 + 15; z < B.z1 - 15; z += step) {
      const px = x + r() * step, pz = z + r() * step; if (!okGround(px, pz)) continue;
      const key = `${Math.floor(px / PATCH)},${Math.floor(pz / PATCH)}`;
      if (!byPatch.has(key)) byPatch.set(key, []);
      byPatch.get(key)!.push({ x: px, z: pz, sc: s.scale[0] + r() * (s.scale[1] - s.scale[0]), col: s.colors[Math.floor(r() * s.colors.length)], ry: r() * 6.28 });
    }
    for (const list of byPatch.values()) {
      const m = new THREE.InstancedMesh(s.geo, s.mat, list.length); m.receiveShadow = false;
      list.forEach((p, i) => { o.position.set(p.x, heightAt(p.x, p.z) - 0.04, p.z); o.rotation.y = p.ry; o.scale.setScalar(p.sc); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.set(p.col)); });
      m.computeBoundingSphere(); group.add(m); patches.push({ obj: m, x: m.boundingSphere!.center.x, z: m.boundingSphere!.center.z });
    }
  }
  return { group, patches };
}

export function makeClouds(look: Look) {
  const k = new Kit();
  const at = (x: number, y: number, z: number, s: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.62, s));
  for (const [x, y, z, s] of [[0, 0, 0, 10], [9, -1, 2, 7], [-9, -1, -1, 7.5], [4, 2.4, -3, 6], [-14, -2, 3, 4.6], [14, -2.2, -2, 4.4]]) k.add(new THREE.IcosahedronGeometry(1, 2), 0xffffff, at(x, y, z, s));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: look.clouds, fog: false, depthWrite: false });
  mat.color.set(look.id === "lantern" ? 0x56628f : look.id === "golden" ? 0xffe4cc : 0xffffff);
  const r = rnd(31), n = 26, clouds = new THREE.InstancedMesh(k.merged("base")!, mat, n), o = new THREE.Object3D();
  for (let i = 0; i < n; i++) { const a = r() * 6.28, d = 170 + r() * 560; o.position.set(Math.cos(a) * d, 120 + r() * 60, Math.sin(a) * d); o.rotation.y = r() * 6.28; o.scale.setScalar(1.4 + r() * 2.2); o.updateMatrix(); clouds.setMatrixAt(i, o.matrix); }
  clouds.frustumCulled = false;
  return { mesh: clouds, tick: (t: number) => { clouds.position.x = Math.sin(t * 0.012) * 90; clouds.position.z = Math.cos(t * 0.009) * 40; } };
}
