/* Prepare the 3D pets (run: node scripts/pet3d/prepare.mjs). Reads the raw models in
   design-system/project/assets/3d-raw (made from Kibble's own art; kept out of git), and for each:
   - pets: scales to one unit tall, stands it at the origin, shrinks textures to 1024 px, and measures
     where things go on it (top of the head, face, neck, widths), written to content/pet3d-fit.json;
   - items: centres and scales to one unit wide, shrinks textures to 512 px.
   The fit is measured from the model itself, so a new species needs only its raw model. */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { textureCompress, getBounds, prune, dedup, weld } from "@gltf-transform/functions";
import sharp from "sharp";
import { readdirSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../../", import.meta.url));
const RAW = `${web}../../design-system/project/assets/3d-raw`, OUT = `${web}public/pets/3d`;
const SPECIES = ["pup", "cat", "bot", "blob", "owl", "frog"];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Put every mesh under one node, scale and move it: s, then t. */
function place(doc, s, t) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const root = doc.createNode("root").setScale([s, s, s]).setTranslation(t);
  for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
  scene.addChild(root);
  return scene;
}

/** Every vertex in world space. */
function points(scene) {
  const out = [];
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute("POSITION");
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        out.push([m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]]);
      }
    }
  });
  return out;
}

/** Where a hat, glasses and a scarf go on a pet one unit tall, facing +z, standing on y = 0. */
function measure(pts) {
  const band = (y0, y1) => pts.filter((p) => p[1] >= y0 && p[1] < y1);
  const width = (ps) => (ps.length ? Math.max(...ps.map((p) => p[0])) - Math.min(...ps.map((p) => p[0])) : 0);
  const rows = [];
  for (let y = 0.05; y < 1; y += 0.02) {
    const ps = band(y, y + 0.02);
    const mid = ps.filter((p) => Math.abs(p[0]) < 0.08);
    rows.push({ y: y + 0.01, w: width(ps), front: mid.length ? Math.max(...mid.map((p) => p[2])) : 0, back: mid.length ? Math.min(...mid.map((p) => p[2])) : 0 });
  }
  const top = Math.max(...pts.filter((p) => Math.abs(p[0]) < 0.12 && Math.abs(p[2]) < 0.2).map((p) => p[1]).concat([0.9]));
  // the neck: the narrowest row between the body and the head (a pet with no waist gets 45% up)
  const mid = rows.filter((r) => r.y > 0.3 && r.y < 0.7 && r.w > 0);
  const neck = mid.length ? mid.reduce((a, b) => (b.w < a.w ? b : a)) : rows.find((r) => r.y > 0.44);
  const head = rows.filter((r) => r.y > neck.y && r.y < top);
  const headW = Math.max(...head.map((r) => r.w));
  const faceY = neck.y + (top - neck.y) * 0.5;
  const face = rows.reduce((a, b) => (Math.abs(b.y - faceY) < Math.abs(a.y - faceY) ? b : a));
  const r = (x) => Math.round(x * 1000) / 1000;
  return { top: r(top), headWidth: r(headW), headZ: r((face.front + face.back) / 2), face: { y: r(face.y), z: r(face.front) }, neck: { y: r(neck.y), width: r(neck.w), front: r(neck.front), back: r(neck.back) },
    // the profile, every 2% of the height: width, and front and back at the middle (for hand-set fixes)
    rows: rows.map((x) => [r(x.y), r(x.w), r(x.front), r(x.back)]) };
}

async function shrink(doc, px) {
  await doc.transform(dedup(), weld(), textureCompress({ encoder: sharp, targetFormat: "webp", quality: 88, resize: [px, px] }), prune());
}

const fit = { pets: {}, items: {} };
for (const sp of SPECIES) {
  let doc;
  try { doc = await io.read(`${RAW}/${sp}.glb`); } catch { console.log(`${sp}: no raw model yet`); continue; }
  const scene0 = doc.getRoot().listScenes()[0];
  const b = getBounds(scene0);
  const s = 1 / (b.max[1] - b.min[1]);
  const scene = place(doc, s, [-(b.min[0] + b.max[0]) / 2 * s, -b.min[1] * s, -(b.min[2] + b.max[2]) / 2 * s]);
  fit.pets[sp] = measure(points(scene));
  await shrink(doc, 1024);
  await io.write(`${OUT}/${sp}.glb`, doc);
  console.log(sp, JSON.stringify(fit.pets[sp]));
}
for (const f of readdirSync(RAW).filter((x) => x.endsWith(".glb") && !SPECIES.includes(x.replace(".glb", "")))) {
  const sku = f.replace(".glb", "");
  const doc = await io.read(`${RAW}/${f}`);
  const scene0 = doc.getRoot().listScenes()[0];
  const b = getBounds(scene0);
  const w = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
  const s = 1 / w;
  place(doc, s, [-(b.min[0] + b.max[0]) / 2 * s, -(b.min[1] + b.max[1]) / 2 * s, -(b.min[2] + b.max[2]) / 2 * s]);
  const r = (x) => Math.round(x * 1000) / 1000;
  fit.items[sku] = { height: r((b.max[1] - b.min[1]) * s), depth: r((b.max[2] - b.min[2]) * s), width: r((b.max[0] - b.min[0]) * s) };
  await shrink(doc, 512);
  await io.write(`${OUT}/items/${sku}.glb`, doc);
  console.log(sku, JSON.stringify(fit.items[sku]));
}
const path = `${web}../../content/pet3d-fit.json`;
let old = {};
try { old = JSON.parse(readFileSync(path, "utf8")); } catch {}
writeFileSync(path, JSON.stringify({ ...old, pets: { ...(old.pets ?? {}), ...fit.pets }, items: { ...(old.items ?? {}), ...fit.items } }, null, 2) + "\n");
