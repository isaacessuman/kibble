/* Lighter copies of the six full pet models for the browser (12 Nov: 1.6–2 MB each took ~12 s on a slow phone).
   Same triangles and texture; only the numbers are stored smaller (KHR_mesh_quantization, which three.js reads with
   no extra decoder). The full files stay for the server's AR exports (lib/pet3d-compose.ts). Run from apps/web:
     node scripts/make-lite-pets.mjs                                                                                */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, quantize, weld } from "@gltf-transform/functions";
import { mkdirSync, statSync } from "node:fs";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
mkdirSync("public/pets/3d/lite", { recursive: true });
for (const s of ["blob", "bot", "cat", "frog", "owl", "pup"]) {
  const src = `public/pets/3d/${s}.glb`, out = `public/pets/3d/lite/${s}.glb`;
  const doc = await io.read(src);
  await doc.transform(weld(), quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }), dedup(), prune());
  await io.write(out, doc);
  console.log(s, Math.round(statSync(src).size / 1024), "KB ->", Math.round(statSync(out).size / 1024), "KB");
}
