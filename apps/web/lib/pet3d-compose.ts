import "server-only";
import { WebIO, type Document, type Texture } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { mergeDocuments, unpartition } from "@gltf-transform/functions";
import sharp from "sharp";
import { ITEM3D, placeItem } from "./pet3d";

/* One complete model of a pet as it looks: its 3D body, its outfit fitted by lib/pet3d.ts, and its dye
   baked into its colours. "See it in my room" hands this to the phone's own viewer (Android Scene
   Viewer, iPhone Quick Look), which can only open a single file. The parts are this site's own public
   files; the result is cached by what it shows. */

// the shop's dyes (lib/looks.ts DYES) as hue (degrees), saturation and brightness
const DYE: Record<string, [number, number, number]> = {
  "dye-rose": [-28, 1.25, 1], "dye-mint": [115, 1.05, 1], "dye-sky": [185, 1.1, 1], "dye-lilac": [245, 1.05, 1], "dye-ink": [0, 0.35, 0.78],
};
const cache = new Map<string, Uint8Array>();

async function read(io: WebIO, url: string): Promise<Document> {
  const r = await fetch(url, { cache: "force-cache" });
  if (!r.ok) throw new Error(`model ${url}: ${r.status}`);
  return io.readBinary(new Uint8Array(await r.arrayBuffer()));
}

async function dyeTexture(tex: Texture, dye: [number, number, number]) {
  const img = tex.getImage();
  if (!img) return;
  const out = await sharp(Buffer.from(img)).modulate({ hue: dye[0], saturation: dye[1], brightness: dye[2] }).toFormat(tex.getMimeType() === "image/png" ? "png" : "webp", { quality: 88 }).toBuffer();
  tex.setImage(new Uint8Array(out));
}

export async function composePet(origin: string, species: string, wear: string[], dye: string | null): Promise<Uint8Array> {
  const items = wear.filter((s) => ITEM3D[s]).sort();
  const key = `${species}|${items.join(",")}|${dye ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await read(io, `${origin}/pets/3d/${species}.glb`);
  const d = dye ? DYE[dye] : null;
  // the dye goes on the pet's own colours only (its outfit keeps its own)
  if (d) for (const m of doc.getRoot().listMaterials()) { const t = m.getBaseColorTexture(); if (t) await dyeTexture(t, d); }
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  for (const sku of items) {
    const at = placeItem(species, sku);
    if (!at) continue;
    const part = await read(io, `${origin}/pets/3d/items/${sku}.glb`);
    const map = mergeDocuments(doc, part);
    const partScene = part.getRoot().listScenes()[0];
    const holder = doc.createNode(sku).setTranslation(at.pos).setScale(at.scale)
      .setRotation(quat(at.rot));
    for (const n of partScene.listChildren()) holder.addChild(map.get(n) as never);
    scene.addChild(holder);
    for (const s of doc.getRoot().listScenes()) if (s !== scene) s.dispose();
  }
  await doc.transform(unpartition());
  const glb = await io.writeBinary(doc);
  if (cache.size > 60) cache.delete(cache.keys().next().value as string);
  cache.set(key, glb);
  return glb;
}

/** Euler (x, y, z, radians, XYZ order as three.js) to a quaternion [x, y, z, w]. */
function quat([x, y, z]: [number, number, number]): [number, number, number, number] {
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}
