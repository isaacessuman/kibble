import * as THREE from "three";
import { Kit } from "./buildings";
import { LAMPS, SOLIDS, TREES, WORLD_BOUNDS as B, heightAt, pathMask, type TreeKind, hyp3 } from "./layout";
import type { Look } from "./looks";
import { clay } from "./clay";
import { PADDOCK, ROAD_HW, VERGE, trackDist } from "./track";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* Everything there is a lot of: trees, lamps, flowers, tufts and clouds. Each is one instanced mesh per patch of the
   map, so what is behind the camera costs nothing. */

function rnd(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export type Patch = { obj: THREE.Object3D; x: number; z: number };
const blob = (r: number, d = 1) => new THREE.IcosahedronGeometry(r, d);
/** A ball of clay pressed by hand: lumps at two sizes, smooth-shaded, never a faceted gem. */
let lumpSeed = 1;
function lumpy(r: number, d: number, amt = 0.13) {
  const g = mergeVertices(new THREE.IcosahedronGeometry(r, d).deleteAttribute("normal").deleteAttribute("uv"));
  const p = g.attributes.position as THREE.BufferAttribute, sd = lumpSeed++ * 1.7, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = Math.sin(v.x * 3.1 + sd) * Math.sin(v.y * 2.7 + sd * 1.3) * Math.sin(v.z * 3.3 + sd * 0.7) + 0.45 * Math.sin(v.x * 7.3 - sd) * Math.sin(v.y * 6.1 + sd) * Math.sin(v.z * 6.7 + sd * 2.1);
    // a little flatter underneath, as a crown of leaves is
    const k = 1 + n * amt; p.setXYZ(i, v.x * r * k, v.y * r * k * (v.y < 0 ? 0.82 : 1), v.z * r * k);
  }
  g.computeVertexNormals();
  return g;
}
/** Lit from above: leaves darker low in the crown and in its shade, lighter where the sun lands. */
function shadeByHeight(g: THREE.BufferGeometry, lo: number, hi: number) {
  const p = g.attributes.position as THREE.BufferAttribute, c = g.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = Math.min(1, Math.max(0, (p.getY(i) - lo) / (hi - lo))), leaf = c.getY(i) > c.getX(i) * 1.15, f = leaf ? 0.72 + 0.42 * t : 0.82 + 0.25 * t;
    c.setXYZ(i, Math.min(1, c.getX(i) * f), Math.min(1, c.getY(i) * f), Math.min(1, c.getZ(i) * f * (leaf ? 0.94 + 0.1 * t : 1)));
  }
  return g;
}
/** A cone of pine boughs with a wavy hem, drooping between the branches. */
function bough(r: number, h: number, seg: number) {
  const g = mergeVertices(new THREE.ConeGeometry(r, h, seg, 3).deleteAttribute("normal").deleteAttribute("uv")), p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), low = (h / 2 - y) / h; // 0 at the tip, 1 at the hem
    const w = 1 + Math.sin(a * 7) * 0.09 * low; p.setXYZ(i, x * w, y - Math.max(0, Math.cos(a * 7)) * 0.22 * low * low, z * w);
  }
  g.computeVertexNormals();
  return g;
}
function treeGeo(kind: TreeKind, d = 2) {
  const big = (r: number) => (d >= 2 ? lumpy(r, 2) : lumpy(r, 1, 0.1)), small = (r: number) => lumpy(r, 1, 0.1);
  const k = new Kit(), at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
  if (kind === "round") {
    k.cyl(0.26, 0.42, 2.6, 0x8b5e3c, 0, 0, 0, 7);
    k.add(big(1.9), 0x5fae4e, at(0, 3.9, 0, 1, 0.95, 1)); k.add(big(1.3), 0x74c05a, at(1.05, 3.2, 0.4)); k.add(big(1.25), 0x549e48, at(-0.95, 3.4, -0.45)); k.add(small(1), 0x86cf63, at(0.3, 5, 0.35)); k.add(small(0.9), 0x4c9142, at(-0.3, 2.9, 1));
  } else if (kind === "willow") {
    k.cyl(0.3, 0.55, 3, 0x6e5a42, 0, 0, 0, 7);
    k.add(big(2.1), 0x6d9c5a, at(0, 4.1, 0, 1.15, 0.72, 1.15)); k.add(small(1.1), 0x7aab62, at(0.6, 5, 0.3));
    for (let a = 0; a < 6.28; a += 0.55) { const r = 1.9 + (a % 1) * 0.4; k.add(new THREE.ConeGeometry(0.34, 3.4, 4), 0x7fae62, new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, 2.6, Math.sin(a) * r), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)), new THREE.Vector3(1, 1, 1))); }
  } else if (kind === "apple") {
    k.cyl(0.2, 0.32, 1.9, 0x7f5a3d, 0, 0, 0, 7);
    k.add(big(1.65), 0x6aad4e, at(0, 3, 0, 1.1, 0.9, 1.1)); k.add(small(0.8), 0x7cbd5c, at(-0.5, 4.2, 0.2));
    for (let i = 0; i < 11; i++) { const a = i * 2.4, y = 2.3 + (i % 4) * 0.42, r = Math.sqrt(1 - ((y - 3) / 1.6) ** 2) * 1.74; k.add(blob(0.17, 0), 0xd8483f, at(Math.cos(a) * r, y, Math.sin(a) * r)); }
  } else if (kind === "pine") {
    k.cyl(0.22, 0.36, 1.8, 0x7a5236, 0, 0, 0, 7);
    const seg = d >= 2 ? 21 : 14;
    k.add(bough(2, 2.9, seg), 0x3f8a5a, at(0, 1.4 + 1.45, 0)); k.add(bough(1.55, 2.5, seg), 0x4a9a63, at(0, 3 + 1.25, 0)); k.add(bough(1.05, 2.1, seg), 0x57aa6c, at(0, 4.6 + 1.05, 0));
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
  const top = kind === "pine" ? 6.7 : kind === "palm" ? 7 : kind === "mushroom" ? 3.3 : kind === "willow" ? 5.6 : 5.6;
  return shadeByHeight(k.merged("base")!, kind === "willow" ? 0.8 : 1.6, top);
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
  clay(mat, { bump: 0.7, freq: 3.4, mottle: 0.1, rim: 0.08 });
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
  const posts = new THREE.InstancedMesh(k.merged("base")!, clay(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }), { bump: 0.6, freq: 4 }), n); posts.castShadow = true;
  const bright = new THREE.Color(0xffd98f).multiplyScalar(0.7 + look.glow * 1.3), dark = new THREE.Color(0x5a5650), bulbMat = new THREE.MeshBasicMaterial({ color: dark });
  let poolMesh: THREE.Object3D | null = null;
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.32, 12, 8), bulbMat, n);
  LAMPS.forEach((l, i) => { const y = heightAt(l.x, l.z); o.position.set(l.x, y, l.z); o.updateMatrix(); posts.setMatrixAt(i, o.matrix); o.position.y = y + 4.2; o.updateMatrix(); bulbs.setMatrixAt(i, o.matrix); });
  group.add(posts, bulbs);
  if (look.stars > 0) {
    // pools of lamplight on the ground, cheaper than real lights: by night only (under a sun that is still up they
    // were yellow blotches thirteen metres across)
    const cv = document.createElement("canvas"); cv.width = cv.height = 128; const g = cv.getContext("2d")!, gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, "rgba(255,214,140,.8)"); gr.addColorStop(0.5, "rgba(255,190,110,.22)"); gr.addColorStop(1, "rgba(255,180,100,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.PlaneGeometry(1, 1); plane.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: Math.min(1, look.glow * 0.5), polygonOffset: true, polygonOffsetFactor: -2 }), n);
    LAMPS.forEach((l, i) => { o.position.set(l.x, heightAt(l.x, l.z) + 0.06, l.z); o.scale.setScalar(13); o.updateMatrix(); pools.setMatrixAt(i, o.matrix); });
    o.scale.setScalar(1); pools.visible = false; poolMesh = pools; group.add(pools);
  }
  return { group, setOn: (on: boolean) => { bulbMat.color.copy(on ? bright : dark); if (poolMesh) poolMesh.visible = on; } };
}

// (nothing grows on the race track, its sand or the paddock: a rock on the racing line is no decoration)
const okGround = (x: number, z: number) => heightAt(x, z) > 1 && pathMask(x, z) === 0 && trackDist(x, z) > ROAD_HW + VERGE + 1.6 && (x - PADDOCK.x) ** 2 + (z - PADDOCK.z) ** 2 > 49 && !SOLIDS.some((b) => x > b.x0 - 1 && x < b.x1 + 1 && z > b.z0 - 1 && z < b.z1 + 1);

export function makeGrowth(look: Look, density: number) {
  const group = new THREE.Group(), r = rnd(4242), o = new THREE.Object3D(), c = new THREE.Color(), patches: Patch[] = [];
  const dim = look.id === "lantern" ? 0.55 : 1;
  const tuft = new Kit(); for (let i = 0; i < 3; i++) { const g = new THREE.ConeGeometry(0.1, 0.72, 3); g.translate(0, 0.36, 0); g.rotateZ((i - 1) * 0.38); g.rotateY(i * 2.1); tuft.add(g, 0x7fc05a); }
  const flower = new Kit(); flower.cyl(0.025, 0.035, 0.5, 0x5a9a48, 0, 0, 0, 4); // a soft, open bloom with a pale heart, not a cut gem
  flower.add(lumpy(0.17, 1, 0.18), 0xffffff, new THREE.Matrix4().compose(new THREE.Vector3(0, 0.58, 0), new THREE.Quaternion(), new THREE.Vector3(1, 0.55, 1)));
  flower.add(new THREE.IcosahedronGeometry(0.075, 1), 0xfff0b0, new THREE.Matrix4().makeTranslation(0, 0.66, 0));
  const rock = lumpy(0.7, 2, 0.2);
  const sets: Array<{ geo: THREE.BufferGeometry; per: number; scale: [number, number]; colors: number[]; mat: THREE.Material }> = [
    { geo: tuft.merged("base")!, per: 0.2 * density, scale: [0.8, 1.7], colors: [0xffffff, 0xd8e8a8, 0xbfe0a0], mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }) },
    { geo: flower.merged("base")!, per: 0.05 * density, scale: [0.9, 1.5], colors: [0xffffff, 0xff9fb8, 0xffd75e, 0xb6a3ff, 0xff8a66], mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }) },
    { geo: rock, per: 0.006 * density, scale: [0.5, 1.7], colors: [0xffffff, 0xd8d4cc], mat: clay(new THREE.MeshStandardMaterial({ color: look.rock, roughness: 0.92 }), { bump: 1.6, freq: 1.8, mottle: 0.12 }) },
  ];
  for (const s of sets) (s.mat as THREE.MeshStandardMaterial).color.multiplyScalar(dim);
  const PATCH = 60;
  for (const s of sets) {
    const byPatch = new Map<string, Array<{ x: number; z: number; sc: number; col: number; ry: number }>>();
    const step = 1 / Math.sqrt(s.per);
    for (let x = B.x0 + 20; x < B.x1 - 20; x += step) for (let z = B.z0 + 15; z < B.z1 - 15; z += step) {
      const px = x + r() * step, pz = z + r() * step; if (!okGround(px, pz) || (s.geo === rock && trackDist(px, pz) < ROAD_HW + VERGE + 12)) continue; // (no rocks where a kart cutting a corner can reach)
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

function cloudGeometry() {
  const k = new Kit();
  const at = (x: number, y: number, z: number, s: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.62, s));
  // puffs of clay: a big one in the middle, smaller ones heaped round it, the bottom pressed flat
  for (const [x, y, z, s] of [[0, 0, 0, 10], [9, -1, 2, 7], [-9, -1, -1, 7.5], [4, 2.4, -3, 6], [-4, 3, 2.5, 5.2], [-14, -2, 3, 4.6], [14, -2.2, -2, 4.4], [7, 1.2, 4, 4.8], [-7, 0.8, -4.5, 5]]) {
    const g = lumpy(1, 2, 0.08), p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.15) p.setY(i, -0.15 + (p.getY(i) + 0.15) * 0.3);
    g.computeVertexNormals(); k.add(g, 0xffffff, at(x, y, z, s));
  }
  return k.merged("base")!;
}
const cloudTint = (look: Look) => (look.id === "lantern" ? 0x56628f : look.id === "golden" ? 0xffe4cc : 0xffffff);

export function makeClouds(look: Look) {
  // lit by the sun like everything else, so they have a bright top and a soft grey belly, but never darker than the sky allows
  const tint = cloudTint(look);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: Math.min(1, look.clouds + 0.08), fog: false, depthWrite: false, roughness: 1, color: tint, emissive: new THREE.Color(tint).multiplyScalar(look.id === "lantern" ? 0.25 : 0.42) });
  const r = rnd(31), n = 26, clouds = new THREE.InstancedMesh(cloudGeometry(), mat, n), o = new THREE.Object3D();
  for (let i = 0; i < n; i++) { const a = r() * 6.28, d = 170 + r() * 560; o.position.set(Math.cos(a) * d, 120 + r() * 60, Math.sin(a) * d); o.rotation.y = r() * 6.28; o.scale.setScalar(1.4 + r() * 2.2); o.updateMatrix(); clouds.setMatrixAt(i, o.matrix); }
  clouds.frustumCulled = false;
  return { mesh: clouds, tick: (t: number) => { clouds.position.x = Math.sin(t * 0.012) * 90; clouds.position.z = Math.cos(t * 0.009) * 40; } };
}

/** A lower layer of clouds, down where the seaplanes fly. Each one thins away as you come close, so flying into one is
   a white-out of mist (the engine draws that) rather than a view of the inside of a shell. */
export function makeLowClouds(look: Look, bounds: { x0: number; x1: number; z0: number; z1: number }, n: number) {
  const tint = cloudTint(look), u = { uNear: { value: 6 }, uFar: { value: 19 } };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: Math.min(0.95, look.clouds + 0.12), depthWrite: false, roughness: 1, color: tint, emissive: new THREE.Color(tint).multiplyScalar(look.id === "lantern" ? 0.22 : 0.4) });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uNear, uFar; varying float vFade;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec3 cc = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vec3 dd = cameraPosition - cc; dd.y *= 1.6;
        vFade = smoothstep(uNear, uFar, length(dd) / length(instanceMatrix[0].xyz));`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vFade;").replace("#include <alphamap_fragment>", "#include <alphamap_fragment>\n diffuseColor.a *= vFade;");
  };
  mat.customProgramCacheKey = () => "lowcloud";
  const r = rnd(77), mesh = new THREE.InstancedMesh(cloudGeometry(), mat, n), o = new THREE.Object3D(), spots: Array<{ x: number; y: number; z: number; s: number }> = [];
  for (let i = 0; i < n; i++) {
    const s = 1.1 + r() * 0.9; o.position.set(bounds.x0 + 40 + r() * (bounds.x1 - bounds.x0 - 80), 62 + r() * 34, bounds.z0 + 40 + r() * (bounds.z1 - bounds.z0 - 80)); o.rotation.y = r() * 6.28; o.scale.setScalar(s); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix);
    spots.push({ x: o.position.x, y: o.position.y, z: o.position.z, s });
  }
  mesh.frustumCulled = false; mesh.renderOrder = 2;
  /** How deep in a cloud a point is: 0 clear of them all, 1 in the thick of one. */
  const mistAt = (x: number, y: number, z: number) => {
    let m = 0;
    for (const c of spots) { const dx = x - c.x - mesh.position.x, dy = (y - c.y) * 1.6, dz = z - c.z - mesh.position.z, d = hyp3(dx, dy, dz) / c.s; if (d < 24) m = Math.max(m, 1 - THREE.MathUtils.smoothstep(d, 7, 20)); }
    return m;
  };
  return { mesh, mistAt, tick: (t: number) => { mesh.position.x = Math.sin(t * 0.01 + 2) * 60; mesh.position.z = Math.cos(t * 0.008 + 1) * 40; } };
}
