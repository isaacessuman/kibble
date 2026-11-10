import * as THREE from "three";
import { Kit } from "./buildings";
import { clay } from "./clay";

/* The town's birds and butterflies (11 Nov), modelled in clay instead of the paper V's they used to be. Each has a
   body, and wings that hinge at the shoulder; a gull's also bends at the wrist, so the tips trail the beat. The flap is
   done on the graphics card from one number per creature (aBeat, the shoulder angle), so a whole flock is still one draw.
   Heads face +z. */

const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

/** One wing from u0 to u1 of its span (0 at the shoulder), swept back and thinning to the tip, on the side `s`. */
function wingPiece(s: 1 | -1, u0: number, u1: number, o: { root: number; span: number; chord: number; sweep: number; taper: number; thick: number }) {
  const g = new THREE.BoxGeometry(1, 1, 1, Math.max(2, Math.round((u1 - u0) * 12)), 1, 3);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = u0 + (p.getX(i) + 0.5) * (u1 - u0), v = p.getZ(i) + 0.5; // v: 0 trailing edge, 1 leading edge
    const chord = o.chord * (1 - u * o.taper) * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - u * u * 0.85)));
    const lead = 0.06 - u * u * o.sweep;
    // the leading edge is thick and rounded, the trailing edge thin
    p.setXYZ(i, s * (o.root + u * o.span), p.getY(i) * o.thick * (1 - u * 0.65) * (0.35 + 0.65 * v) + Math.sin(v * Math.PI) * 0.015, lead - (1 - v) * chord);
  }
  g.computeVertexNormals();
  return g;
}

export const GULL = { hinge: 0.15, seg: 0.62, wrist: 0.55 };
export function gullGeometry() {
  const k = new Kit(), WHITE = 0xfbfaf6, GREY = 0xb9c2cc, TIP = 0x2f343c, BEAK = 0xf2b33d;
  k.add(new THREE.SphereGeometry(1, 18, 12), WHITE, M(0, 0, 0, 0.14, 0.14, 0.5)); // body
  k.add(new THREE.SphereGeometry(1, 14, 10), WHITE, M(0, 0.06, 0.44, 0.115, 0.11, 0.13)); // head
  const beak = new THREE.ConeGeometry(0.032, 0.17, 8); beak.rotateX(Math.PI / 2); k.add(beak, BEAK, M(0, 0.045, 0.62));
  for (const s of [-1, 1]) k.add(new THREE.SphereGeometry(0.018, 6, 4), 0x222222, M(s * 0.085, 0.09, 0.5));
  const tail = new THREE.BoxGeometry(0.22, 0.03, 0.3); const tp = tail.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) if (tp.getZ(i) < 0) tp.setX(i, tp.getX(i) * 1.25);
  tail.computeVertexNormals(); k.add(tail, GREY, M(0, 0.01, -0.56));
  const w = { root: 0.1, span: 1.35, chord: 0.46, sweep: 0.34, taper: 0.45, thick: 0.07 };
  for (const s of [-1, 1] as const) { k.add(wingPiece(s, 0, 0.78, w), GREY); k.add(wingPiece(s, 0.78, 1, w), TIP); }
  return k.merged("base")!;
}

export const FLY = { hinge: 0.022, seg: 9, wrist: 0 };
export function butterflyGeometry() {
  const k = new Kit(), BODY = 0x3b2f2a;
  const lobe = (s: 1 | -1, fore: boolean) => {
    const sh = new THREE.Shape(), L = fore ? 0.3 : 0.21, sweep = fore ? 0.12 : -0.13, wide = fore ? 0.2 : 0.16;
    sh.moveTo(0, 0);
    sh.bezierCurveTo(L * 0.35, sweep + wide * 0.6, L * 0.95, sweep + wide * 0.35, L, sweep);
    sh.bezierCurveTo(L * 1.02, sweep - wide * 0.45, L * 0.45, sweep - wide * 0.55, 0, 0);
    const g = new THREE.ShapeGeometry(sh, 10); g.rotateX(Math.PI / 2); // into the xz plane, z negative of shape y
    g.scale(s, 1, -1);
    return g;
  };
  for (const s of [-1, 1] as const) {
    k.add(lobe(s, true), 0xffffff, M(s * 0.022, 0.004, 0.02)); k.add(lobe(s, false), 0xf4f0ea, M(s * 0.022, 0, -0.01));
    // a dark eye-spot on each forewing
    const spot = new THREE.CircleGeometry(0.02, 10); spot.rotateX(-Math.PI / 2); k.add(spot, 0x2a2230, M(s * 0.23, 0.009, 0.13));
  }
  k.add(new THREE.CapsuleGeometry(0.018, 0.16, 3, 6).rotateX(Math.PI / 2), BODY, M(0, 0.01, 0));
  for (const s of [-1, 1]) k.add(new THREE.CylinderGeometry(0.003, 0.003, 0.12, 3).rotateX(1.1), BODY, M(s * 0.02, 0.045, 0.14, 1, 1, 1, 0, s * 0.3, 0));
  return k.merged("base")!;
}

/** A clay material whose wings flap from the instanced `aBeat` attribute. */
export function flapMaterial(o: { hinge: number; seg: number; wrist: number }, opts: { roughness?: number; rim?: number } = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: opts.roughness ?? 0.7, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uHinge: { value: o.hinge }, uSeg: { value: o.seg }, uWrist: { value: o.wrist } });
    const fold = /* glsl */ `
      float flapD = abs(position.x) - uHinge, flapS = position.x < 0.0 ? -1.0 : 1.0;
      float flapA1 = aBeat, flapA2 = aBeat * (1.0 + uWrist);`;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aBeat; uniform float uHinge, uSeg, uWrist;")
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        ${fold}
        if (flapD > 0.0) { float a = flapS * (flapD > uSeg ? flapA2 : flapA1); objectNormal.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * objectNormal.xy; }`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        if (flapD > 0.0) {
          float d1 = min(flapD, uSeg), d2 = max(flapD - uSeg, 0.0);
          vec2 p = vec2(d1 * cos(flapA1), d1 * sin(flapA1)) + vec2(d2 * cos(flapA2), d2 * sin(flapA2));
          transformed.x = flapS * (uHinge + p.x); transformed.y += p.y;
        }`);
  };
  mat.customProgramCacheKey = () => `flap${o.hinge}`;
  return clay(mat, { bump: 0, mottle: 0.05, rim: opts.rim ?? 0.35 });
}

/** An instanced flock: geometry with its own per-instance beat. */
export function flock(geo: THREE.BufferGeometry, mat: THREE.Material, n: number) {
  const beat = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n)), 1);
  beat.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aBeat", beat);
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n)); mesh.frustumCulled = false;
  return { mesh, beat };
}
