/* Light copies of the six pet models for the 3D world (the full ones are 62k triangles each; a town of 28 of them
   would not run on a phone). The pet you walk as keeps the full model. Run from apps/web:
     node scripts/make-world-pets.mjs                                                                                */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { simplify, textureCompress, weld, prune, dedup } from "@gltf-transform/functions";
import sharp from "sharp";
import { mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// meshoptimizer comes in with @gltf-transform/functions, so it is found from there
const fromFunctions = createRequire(createRequire(import.meta.url).resolve("@gltf-transform/functions"));
const { MeshoptSimplifier } = await import(pathToFileURL(fromFunctions.resolve("meshoptimizer")).href);
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
mkdirSync("public/world/pets", { recursive: true });
for (const s of ["blob", "bot", "cat", "frog", "owl", "pup"]) {
  const doc = await io.read(`public/pets/3d/${s}.glb`);
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.06, error: 0.012, lockBorder: false }),
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [512, 512], quality: 80 }),
  );
  const out = `public/world/pets/${s}.glb`;
  await io.write(out, doc);
  const tris = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  console.log(s, Math.round(tris), "triangles", Math.round(statSync(out).size / 1024), "KB");
}
