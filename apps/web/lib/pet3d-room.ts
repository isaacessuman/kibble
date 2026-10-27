import "server-only";
import { createHash } from "node:crypto";
import { WebIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import * as THREE from "three";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import { composePet } from "./pet3d-compose";

/* "See it in my room" on iPhone and iPad: Apple's Quick Look opens reliably, in Safari and in Chrome,
   from a real web address ending in .usdz.
   So the server turns the same model as Android's (lib/pet3d-compose.ts: outfit, dye, 30 cm) into a
   USDZ and keeps it in public file storage (Supabase Storage, bucket "ar"), named by what it shows.
   Every iPhone browser, Safari included, opens this hosted file. */

const VERSION = "2";
const BUCKET = "ar";
const base = () => process.env.SUPABASE_URL?.replace(/\/$/, "");
const key = () => process.env.SUPABASE_SERVICE_KEY ?? "";

// three's USDZ exporter draws textures through a browser canvas; on the server, sharp does it
class NodeImage { constructor(public data: Buffer, public width: number, public height: number) {} }
function nodeCanvas() {
  let src: NodeImage | null = null, flip = false;
  const c = {
    width: 0, height: 0,
    getContext: () => ({ translate() {}, scale(_x: number, y: number) { flip = y < 0; }, drawImage(img: NodeImage) { src = img; } }),
    toBlob(cb: (b: Blob) => void, mime: string) {
      if (!src) throw new Error("no image");
      let im = sharp(src.data).resize(Math.round(c.width), Math.round(c.height));
      if (flip) im = im.flip();
      (mime === "image/jpeg" ? im.jpeg({ quality: 90 }) : im.png()).toBuffer().then((b) => cb(new Blob([new Uint8Array(b)], { type: mime })));
    },
  };
  return c;
}
let lock: Promise<unknown> = Promise.resolve();
async function exportUsdz(scene: THREE.Object3D): Promise<Uint8Array> {
  const run = async () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { HTMLImageElement: g.HTMLImageElement, document: g.document };
    g.HTMLImageElement = NodeImage;
    g.document = { createElement: () => nodeCanvas() };
    try { return await new USDZExporter().parseAsync(scene as THREE.Scene, { quickLookCompatible: true, maxTextureSize: 2048 }); }
    finally { g.HTMLImageElement = saved.HTMLImageElement; g.document = saved.document; }
  };
  const p = lock.then(run, run);
  lock = p.catch(() => undefined);
  return p;
}

/** The composed glTF model as a three.js scene (meshes, colours, the pet's texture). */
async function toThree(glb: Uint8Array): Promise<THREE.Scene> {
  const doc = await new WebIO().registerExtensions(ALL_EXTENSIONS).readBinary(glb);
  const scene = new THREE.Scene();
  const maps = new Map<unknown, THREE.Texture>();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    for (const prim of mesh.listPrimitives()) {
      const geo = new THREE.BufferGeometry();
      const pos = prim.getAttribute("POSITION"), nrm = prim.getAttribute("NORMAL"), uv = prim.getAttribute("TEXCOORD_0"), col = prim.getAttribute("COLOR_0"), idx = prim.getIndices();
      if (!pos) continue;
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos.getArray()!), 3));
      if (nrm) geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(nrm.getArray()!), 3));
      if (uv) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv.getArray()!), 2));
      if (idx) geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.getArray()!), 1));
      const m = prim.getMaterial();
      const f = m?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const mat = new THREE.MeshStandardMaterial({ roughness: m?.getRoughnessFactor() ?? 0.6, metalness: m?.getMetallicFactor() ?? 0, transparent: m?.getAlphaMode() === "BLEND", opacity: f[3] });
      mat.color.setRGB(f[0], f[1], f[2]);
      // vertex colours (a scarf's stripes) aren't carried by Quick Look: the piece takes its main colour
      if (col) {
        const a = col.getArray()!, n = a.length / col.getElementSize(), cs = col.getElementSize();
        const h = new Map<string, number>();
        for (let i = 0; i < n; i++) { const k = `${a[i * cs].toFixed(2)},${a[i * cs + 1].toFixed(2)},${a[i * cs + 2].toFixed(2)}`; h.set(k, (h.get(k) ?? 0) + 1); }
        const top = [...h.entries()].sort((x, y) => y[1] - x[1])[0][0].split(",").map(Number);
        mat.color.setRGB(top[0] * f[0], top[1] * f[1], top[2] * f[2]);
      }
      const tex = m?.getBaseColorTexture();
      if (tex) {
        let t = maps.get(tex);
        if (!t) {
          const buf = Buffer.from(tex.getImage()!), meta = await sharp(buf).metadata();
          t = new THREE.Texture(new NodeImage(buf, meta.width ?? 1024, meta.height ?? 1024) as unknown as HTMLImageElement);
          t.flipY = false;
          t.colorSpace = THREE.SRGBColorSpace;
          t.userData.mimeType = "image/jpeg";
          maps.set(tex, t);
        }
        mat.map = t;
      }
      const out = new THREE.Mesh(geo, mat);
      out.applyMatrix4(world);
      scene.add(out);
    }
  }
  return scene;
}

/** The public address of this look's USDZ, built and stored the first time it is asked for. */
export async function roomUsdzUrl(origin: string, species: string, wear: string[], dye: string | null, palette: string | null = null): Promise<string> {
  const B = base();
  if (!B || !key()) throw new Error("file storage is not configured");
  const items = wear.slice().sort();
  const name = `${species}-${createHash("sha256").update(`${VERSION}|${species}|${items.join(",")}|${dye ?? ""}${palette ? `|${palette}` : ""}`).digest("hex").slice(0, 16)}.usdz`;
  const url = `${B}/storage/v1/object/public/${BUCKET}/${name}`;
  if ((await fetch(url, { method: "HEAD", cache: "no-store" })).ok) return url;
  const auth = { apikey: key(), Authorization: `Bearer ${key()}` };
  // the bucket, made public once (an "already exists" answer is fine)
  await fetch(`${B}/storage/v1/bucket`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }) }).catch(() => undefined);
  const usdz = await exportUsdz(await toThree(await composePet(origin, species, items, dye, palette)));
  const up = await fetch(`${B}/storage/v1/object/${BUCKET}/${name}`, { method: "POST", headers: { ...auth, "Content-Type": "model/vnd.usdz+zip", "x-upsert": "true", "cache-control": "31536000" }, body: Buffer.from(usdz) });
  if (!up.ok) throw new Error(`storage ${up.status}`);
  return url;
}
