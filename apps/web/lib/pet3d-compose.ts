import "server-only";
import { WebIO, type Document, type Texture } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { unpartition } from "@gltf-transform/functions";
import sharp from "sharp";
import * as THREE from "three";
import { buildItem, has3dItem } from "./pet3d-items";
import { DYE3D } from "./pet3d";
import { recolour } from "./palette-server";

/* One complete model of a pet as it looks: its 3D body, its outfit (the same hand-made pieces as on
   screen, lib/pet3d-items.ts), and its dye baked into its colours. "See it in my room" on Android hands
   this to the phone's own viewer (Scene Viewer), which opens a single file with plain JPEG colours. It is toy-sized in the room:
   30 cm tall. The result is cached by what it shows. */

const ROOM_SIZE = 0.3; // metres tall
const cache = new Map<string, Uint8Array>();

async function read(io: WebIO, url: string): Promise<Document> {
  const r = await fetch(url, { cache: "force-cache" });
  if (!r.ok) throw new Error(`model ${url}: ${r.status}`);
  return io.readBinary(new Uint8Array(await r.arrayBuffer()));
}

/** The colour texture as JPEG (with the dye baked in, if any): phones' AR viewers don't read WebP. */
async function asJpeg(tex: Texture, dye: [number, number, number] | null, species: string, palette: string | null) {
  const img = tex.getImage();
  if (!img) return;
  // a dye repaints the whole pet; otherwise its birth colour turns the body's own colour (lib/palette.ts)
  let buf: Buffer = Buffer.from(img);
  if (!dye && palette) buf = await recolour(buf, species, palette, "jpeg", "model");
  let im = sharp(buf);
  if (dye) im = im.modulate({ hue: dye[0], saturation: dye[1], brightness: dye[2] });
  tex.setImage(new Uint8Array(await im.jpeg({ quality: 90 }).toBuffer())).setMimeType("image/jpeg").setURI(`${tex.getName() || "colour"}.jpg`);
}

/** A three.js piece written into the glTF document: its meshes with their colours, shine and roughness. */
function addPiece(doc: Document, parent: ReturnType<Document["createNode"]>, piece: THREE.Object3D) {
  piece.updateMatrixWorld(true);
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const mats = new Map<THREE.Material, ReturnType<Document["createMaterial"]>>();
  const nm = new THREE.Matrix3();
  piece.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    const pos = g.attributes.position.clone().applyMatrix4(m.matrixWorld);
    const nrm = g.attributes.normal.clone().applyNormalMatrix(nm.getNormalMatrix(m.matrixWorld));
    // unit normals everywhere (a pinched point, like the tip of a bow loop, has none: point it up)
    for (let i = 0; i < nrm.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(nrm, i); if (v.lengthSq() < 1e-12) v.set(0, 1, 0); v.normalize(); nrm.setXYZ(i, v.x, v.y, v.z); }
    const tm = m.material as THREE.MeshPhysicalMaterial;
    let mat = mats.get(tm);
    if (!mat) {
      mat = doc.createMaterial(o.name || "part")
        .setBaseColorFactor([tm.color.r, tm.color.g, tm.color.b, tm.transparent ? tm.opacity : 1])
        .setMetallicFactor(tm.metalness ?? 0).setRoughnessFactor(tm.roughness ?? 0.6)
        .setDoubleSided(tm.side === THREE.DoubleSide).setAlphaMode(tm.transparent ? "BLEND" : "OPAQUE");
      mats.set(tm, mat);
    }
    const prim = doc.createPrimitive().setMaterial(mat)
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(pos.array)).setBuffer(buffer))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(nrm.array)).setBuffer(buffer));
    if (g.attributes.color) prim.setAttribute("COLOR_0", doc.createAccessor().setType("VEC3").setArray(new Float32Array(g.attributes.color.array)).setBuffer(buffer));
    const idx = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
    prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(idx).setBuffer(buffer));
    parent.addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  });
}

export async function composePet(origin: string, species: string, wear: string[], dye: string | null, palette: string | null = null): Promise<Uint8Array> {
  const items = wear.filter(has3dItem).sort();
  const key = `${species}|${items.join(",")}|${dye ?? ""}|${palette ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await read(io, `${origin}/pets/3d/${species}.glb`);
  const d = dye && Object.hasOwn(DYE3D, dye) ? DYE3D[dye] : null;
  // the dye goes on the pet's own colours only (its outfit keeps its own)
  for (const t of doc.getRoot().listTextures()) await asJpeg(t, d, species, palette);
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === "EXT_texture_webp") e.dispose();
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const root = doc.createNode("pet").setScale([ROOM_SIZE, ROOM_SIZE, ROOM_SIZE]);
  for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
  scene.addChild(root);
  for (const sku of items) {
    const piece = buildItem(species, sku, { detail: false });
    if (piece) addPiece(doc, root, piece);
  }
  await doc.transform(unpartition());
  const glb = await io.writeBinary(doc);
  if (cache.size > 60) cache.delete(cache.keys().next().value as string);
  cache.set(key, glb);
  return glb;
}
