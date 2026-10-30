import { paletteTint } from "@/lib/palette";
import { NextResponse } from "next/server";
import { has3d, DYE3D } from "@/lib/pet3d";
import { cleanWear } from "@/lib/pet3d-items";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { siteOrigin } from "@/lib/site-origin";
import { roomUsdzUrl } from "@/lib/pet3d-room";

export const runtime = "nodejs";
export const maxDuration = 26;

/* GET ?species=pup&wear=beanie,scarf&dye=dye-sky → { url } of the pet as an iPhone AR file (.usdz),
   for iPhone browsers that open Quick Look only from a web address. Only known species, items, dyes. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  try { await rateLimit("pet3d-room", callerIp(req), 40, 60 * 60 * 1000); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const species = u.searchParams.get("species") ?? "";
  if (!has3d(species)) return NextResponse.json({ error: "no 3D model for that pet" }, { status: 404 });
  const wear = cleanWear((u.searchParams.get("wear") ?? "").split(","));
  const dye = u.searchParams.get("dye");
  const pal = u.searchParams.get("palette");
  const palette = pal && paletteTint(species, pal) ? pal : null;
  try {
    const url = await roomUsdzUrl(siteOrigin(req), species, wear, dye && Object.hasOwn(DYE3D, dye) ? dye : null, palette);
    return NextResponse.json({ url }, { headers: { "Cache-Control": "public, max-age=3600", "Netlify-Vary": "query" } });
  } catch (e) {
    // the reason (a storage status, a fetch address) is for the logs, not the page
    console.error("pet3d room", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "could not build the model" }, { status: 502 });
  }
}
