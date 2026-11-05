import { PALETTES, paletteTint } from "@/lib/palette";
import { recolour } from "@/lib/palette-server";
import { siteOrigin } from "@/lib/site-origin";

export const runtime = "nodejs";

/* /pets/tint/<palette>/<picture>.webp → the pet picture in that birth colour (lib/palette.ts). Made
   once from the site's own art and cached for good by the browser and the CDN. */
export async function GET(req: Request, { params }: { params: Promise<{ palette: string; file: string[] }> }) {
  const { palette, file } = await params;
  const path = file.join("/");
  if (!(PALETTES as readonly string[]).includes(palette) || !/^(cut\/)?[a-z]+-[a-z0-9-]+(@2x)?\.webp$/.test(path)) return new Response("not found", { status: 404 });
  const species = path.replace(/^cut\//, "").split("-")[0];
  const tint = paletteTint(species, palette);
  // the site's own address, never one built from the request's forwarded headers (5 Nov scan)
  const origin = siteOrigin(req);
  if (!tint) return Response.redirect(`${origin}/pets/${path}`, 308);
  const src = await fetch(`${origin}/pets/${path}`, { cache: "force-cache" });
  if (!src.ok) return new Response("not found", { status: 404 });
  const out = await recolour(Buffer.from(await src.arrayBuffer()), species, palette, "webp");
  return new Response(new Uint8Array(out), { headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable", "Netlify-CDN-Cache-Control": "public, max-age=31536000, durable" } });
}
