import * as THREE from "three";
import { Kit } from "./buildings";
import { clay } from "./clay";

/* The ferry (11 Nov): a little clay boat with a striped canopy, benches a pet can sit on, a lantern and a flag. Built
   once from the town's kit; every ferry and every boat under another player's pet shares the same geometry.
   Front towards +z, the deck at DECK above the water. */

export const DECK = 0.92;
export const BOAT_LEN = 5.6;

const WOOD = 0xb07a4c, DARK = 0x7d5533, CREAM = 0xfdf3df, ROPE = 0xd8c39a;

export type BoatParts = { base: THREE.BufferGeometry; glow: THREE.BufferGeometry | null; shiny: THREE.BufferGeometry | null; paint: THREE.BufferGeometry; stripe: THREE.BufferGeometry };

export function boatGeometry(): BoatParts {
  const k = new Kit(), paint = new Kit(), stripe = new Kit();
  const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  // the hull: a deep rounded bowl, pointed a little at the bow, painted; a cream band and a wooden rim round its top
  const hull = new THREE.SphereGeometry(1, 32, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const pos = hull.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) { const z = pos.getZ(i), x = pos.getX(i); if (z > 0) pos.setX(i, x * (1 - z * z * 0.42)); }
  hull.computeVertexNormals();
  paint.add(hull, 0xffffff, M(0, DECK + 0.02, 0, 1.32, 0.98, BOAT_LEN / 2));
  const band = new THREE.CylinderGeometry(1, 1, 0.22, 40, 1, true); const bp = band.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) { const z = bp.getZ(i), x = bp.getX(i); if (z > 0) bp.setX(i, x * (1 - z * z * 0.42)); }
  band.computeVertexNormals();
  k.add(band, CREAM, M(0, DECK - 0.16, 0, 1.335, 1, BOAT_LEN / 2 + 0.01));
  const rim = new THREE.TorusGeometry(1, 0.085, 8, 48); rim.rotateX(Math.PI / 2); const rp = rim.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rp.count; i++) { const z = rp.getZ(i), x = rp.getX(i); if (z > 0) rp.setX(i, x * (1 - z * z * 0.42)); }
  rim.computeVertexNormals();
  k.add(rim, WOOD, M(0, DECK + 0.04, 0, 1.34, 1, BOAT_LEN / 2 + 0.02));
  // the deck: planks, a bench at each end, a step at the side a pet climbs in by
  for (let i = -5; i <= 5; i++) k.box(2.2 - Math.abs(i) * 0.12, 0.08, 0.42, i % 2 ? 0xc48d5a : 0xb98454, 0, DECK - 0.1, i * 0.44);
  for (const z of [-1.55, 1.25]) { k.rbox(2.1, 0.18, 0.62, WOOD, 0, DECK + 0.3, z, 0.06); for (const x of [-0.8, 0.8]) k.box(0.14, 0.3, 0.5, DARK, x, DECK, z); }
  // the canopy: four posts and a striped roof, the boat's own colour with cream
  for (const [x, z] of [[-1.02, -1.6], [1.02, -1.6], [-1.02, 0.9], [1.02, 0.9]]) k.cyl(0.055, 0.07, 2.25, DARK, x, DECK, z, 8);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a0 = -0.9 + (i / n) * 1.8, a = a0 + 0.9 / n, roof = new THREE.BoxGeometry(0.38, 0.07, 2.9, 1, 1, 1);
    (i % 2 ? stripe : k).add(roof, i % 2 ? 0xffffff : CREAM, M(Math.sin(a) * 1.25, DECK + 2.05 + Math.cos(a) * 0.42 - 0.3, -0.35, 1, 1, 1, 0, 0, -a));
  }
  // scalloped edge of the canopy, front and back
  for (const z of [-1.82, 1.12]) for (let i = 0; i < 7; i++) stripe.add(new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0xffffff, M(-0.96 + i * 0.32, DECK + 1.9 + Math.cos(-0.9 + i * 0.3) * 0.3 - 0.18, z, 1, 1, 0.4));
  // the bow: a carved post with a lantern, a little flag at the stern
  k.cyl(0.08, 0.1, 1.2, DARK, 0, DECK, 2.35, 8); k.box(0.5, 0.05, 0.05, DARK, 0.15, DECK + 1.15, 2.35);
  k.cyl(0.13, 0.16, 0.08, 0x3c4656, 0.42, DECK + 0.62, 2.35, 10); k.ball(0.15, 0xffd98f, 0.42, DECK + 0.78, 2.35, 1, 1.2, 1, "glow"); k.cone(0.17, 0.16, 0x3c4656, 0.42, DECK + 0.95, 2.35, 10);
  k.cyl(0.04, 0.05, 1.6, DARK, 0, DECK + 0.2, -2.45, 6); paint.add(new THREE.BoxGeometry(0.06, 0.42, 0.7), 0xffffff, M(0, DECK + 1.55, -2.85));
  // a life ring on the side, a coil of rope, the oars stowed
  k.torus(0.32, 0.09, 0xff6a4a, 1.3, DECK - 0.05, -0.6, Math.PI / 2); for (let a = 0; a < 4; a++) k.add(new THREE.TorusGeometry(0.32, 0.095, 6, 6, 0.45), CREAM, M(1.31, DECK - 0.05, -0.6, 1, 1, 1, 0, Math.PI / 2, a * 1.5708 + 0.15));
  for (let i = 0; i < 3; i++) k.torus(0.24 - i * 0.04, 0.05, ROPE, -0.6, DECK - 0.02 + i * 0.06, -2.05, 0);
  for (const s of [-1, 1]) { k.add(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 6), WOOD, M(s * 0.88, DECK + 0.04, 0.2, 1, 1, 1, Math.PI / 2, 0, 0)); k.add(new THREE.BoxGeometry(0.22, 0.04, 0.6), WOOD, M(s * 0.88, DECK + 0.04, 1.4)); }
  return { base: k.merged("base")!, glow: k.merged("glow"), shiny: k.merged("shiny"), paint: paint.merged("base")!, stripe: stripe.merged("base")! };
}

export const BOAT_PAINT = [0x2f7fc0, 0xe2703f, 0x2fa8a0, 0xd9493f, 0x8a5cc4, 0xf6c544, 0x3f8a5a, 0xf28aa8, 0x35508c, 0xb5694a];

/** One boat from the shared parts, painted. */
export function makeBoat(parts: BoatParts, mats: { base: THREE.Material; glow: THREE.Material; shiny: THREE.Material }, paint: number, shadows: boolean) {
  const g = new THREE.Group();
  const hullMat = clay(new THREE.MeshStandardMaterial({ color: paint, roughness: 0.45, vertexColors: true }), { bump: 0.7, freq: 2.6, mottle: 0.06 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.75, vertexColors: true, side: THREE.DoubleSide });
  for (const [geo, mat] of [[parts.base, mats.base], [parts.glow, mats.glow], [parts.shiny, mats.shiny], [parts.paint, hullMat], [parts.stripe, stripeMat]] as const) {
    if (!geo) continue;
    const m = new THREE.Mesh(geo, mat); m.castShadow = shadows && mat !== mats.glow; m.receiveShadow = mat === mats.base; g.add(m);
  }
  return g;
}
