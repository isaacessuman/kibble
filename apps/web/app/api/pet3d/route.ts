import { paletteTint } from "@/lib/palette";
import { NextResponse } from "next/server";
import { composePet } from "@/lib/pet3d-compose";
import { has3d } from "@/lib/pet3d";
import { has3dItem } from "@/lib/pet3d-items";

export const runtime = "nodejs";

/* GET ?species=pup&wear=beanie,scarf&dye=dye-sky → the pet as one .glb, for "See it in my room"
   (the phone's own AR viewer opens a single file). Only known species, items and dyes. */
const DYES = new Set(["dye-rose", "dye-mint", "dye-sky", "dye-lilac", "dye-ink"]);
export async function GET(req: Request) {
  const u = new URL(req.url);
  const species = u.searchParams.get("species") ?? "";
  if (!has3d(species)) return NextResponse.json({ error: "no 3D model for that pet" }, { status: 404 });
  const wear = (u.searchParams.get("wear") ?? "").split(",").filter(has3dItem).slice(0, 5);
  const dye = u.searchParams.get("dye");
  const pal = u.searchParams.get("palette");
  const palette = pal && paletteTint(species, pal) ? pal : null;
  try {
    const glb = await composePet(u.origin, species, wear, dye && DYES.has(dye) ? dye : null, palette);
    return new NextResponse(Buffer.from(glb), { headers: { "Content-Type": "model/gltf-binary", "Cache-Control": "public, max-age=86400, immutable", "Netlify-Vary": "query", "Access-Control-Allow-Origin": "*" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 120) : "could not build the model" }, { status: 502 });
  }
}
