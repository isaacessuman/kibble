import * as THREE from "three";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import { DYE3D } from "@/lib/pet3d";
import { buildItem } from "@/lib/pet3d-items";
import { loadModel } from "./pet3d";

/* The pet as an iPhone AR file (USDZ), built in the browser from the same model and outfit as on
   screen, dye included, toy-sized (30 cm). iPhone's Quick Look opens it in the room. */

function dyed(map: THREE.Texture, d: [number, number, number]) {
  const img = map.image as CanvasImageSource & { width: number; height: number };
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext("2d");
  if (!ctx) return map;
  ctx.filter = `hue-rotate(${d[0]}deg) saturate(${d[1]}) brightness(${d[2]})`;
  ctx.drawImage(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = map.flipY;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function buildUsdz(species: string, wear: string[], dye: string | null): Promise<string> {
  const scene = new THREE.Scene(), root = new THREE.Group();
  root.scale.setScalar(0.3);
  scene.add(root);
  const pet = await loadModel(`/pets/3d/${species}.glb`), d = dye ? DYE3D[dye] : null;
  pet.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    if (d && mat.map) mat.map = dyed(mat.map, d);
    m.material = mat;
  });
  root.add(pet);
  for (const sku of wear) {
    const piece = buildItem(species, sku, { detail: false });
    if (!piece) continue;
    piece.traverse((o) => {
      const m = o as THREE.Mesh;
      const mat = m.isMesh ? (m.material as THREE.MeshPhysicalMaterial) : null;
      if (mat?.vertexColors && mat.userData.base !== undefined) { const c = mat.clone(); c.vertexColors = false; c.color.setHex(mat.userData.base); m.material = c; }
    });
    root.add(piece);
  }
  const data = await new USDZExporter().parseAsync(scene, { quickLookCompatible: true });
  return URL.createObjectURL(new Blob([data as BlobPart], { type: "model/vnd.usdz+zip" }));
}
