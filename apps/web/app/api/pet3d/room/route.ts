import { NextResponse } from "next/server";
import { has3d, DYE3D } from "@/lib/pet3d";
import { has3dItem } from "@/lib/pet3d-items";
import { roomUsdzUrl } from "@/lib/pet3d-room";

export const runtime = "nodejs";
export const maxDuration = 26;

/* GET ?species=pup&wear=beanie,scarf&dye=dye-sky → { url } of the pet as an iPhone AR file (.usdz),
   for iPhone browsers that open Quick Look only from a web address. Only known species, items, dyes. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const species = u.searchParams.get("species") ?? "";
  if (!has3d(species)) return NextResponse.json({ error: "no 3D model for that pet" }, { status: 404 });
  const wear = (u.searchParams.get("wear") ?? "").split(",").filter(has3dItem).slice(0, 5);
  const dye = u.searchParams.get("dye");
  try {
    const url = await roomUsdzUrl(u.origin, species, wear, dye && DYE3D[dye] ? dye : null);
    return NextResponse.json({ url }, { headers: { "Cache-Control": "public, max-age=3600", "Netlify-Vary": "query" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 120) : "could not build the model" }, { status: 502 });
  }
}
