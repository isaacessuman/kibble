import { recolour, splitTint } from "@/lib/palette-server";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { livePet } from "@/lib/live";
import { money, renderFor } from "@/lib/pets";

/* A postcard from a place in town: the pet in front of the building it is standing at.
   GET /api/postcard/ID?at=arena → 1200×630 PNG, drawn from live data. */

export const runtime = "nodejs";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";
const PLACES: Record<string, { name: string; line: string }> = {
  diner: { name: "the Diner", line: "Fed from any chain." },
  arena: { name: "the Arena", line: "Riddle duels, settled on chain." },
  workshop: { name: "the Workshop", line: "Where pets earn their kibble." },
  market: { name: "the Market", line: "Pets for sale, memory included." },
  shelter: { name: "the Shelter", line: "Asleep two weeks, adoptable with food." },
  lawn: { name: "the Lawn", line: "The commons of Kibble Town." },
};

async function bytesOf(publicPath: string) {
  if (process.env.NODE_ENV === "development") return readFile(join(process.cwd(), "public", publicPath));
  const r = await fetch(`${SITE}/${publicPath}`);
  if (!r.ok) throw new Error(`${publicPath} ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
const dataUrl = async (publicPath: string) => `data:image/jpeg;base64,${(await bytesOf(publicPath)).toString("base64")}`;

async function font(family: string, weight: number) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}`, { headers: { "User-Agent": "Mozilla/5.0" } }).then((r) => r.text());
  const url = css.match(/src: url\((.+?)\) format\('(?:woff2|truetype|opentype)'\)/)?.[1];
  return url ? fetch(url).then((r) => r.arrayBuffer()) : null;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return new Response("Bad pet id", { status: 400 });
  try {
    await rateLimit("postcard", callerIp(req), 60, 60 * 60 * 1000);
  } catch {
    return new Response("Slow down", { status: 429 });
  }
  const at = new URL(req.url).searchParams.get("at") ?? "lawn";
  const place = PLACES[at] ?? PLACES.lawn;
  const [pet, fredoka, nunito] = await Promise.all([livePet(id).catch(() => null), font("Fredoka", 600), font("Nunito", 700)]);
  if (!pet) return new Response("No such pet", { status: 404 });
  const mark = await bytesOf("brand/mark-og.png").then((b) => `data:image/png;base64,${b.toString("base64")}`).catch(() => null);
  const [backdrop, picture] = await Promise.all([
    dataUrl(`town/places/${PLACES[at] ? at : "lawn"}.jpg`).catch(() => null),
    bytesOf(`pets/og/${splitTint(renderFor(pet)).base.replace("/pets/", "").replace(".webp", ".jpg")}`).then(async (b) => `data:image/jpeg;base64,${(await recolour(b, pet.species, pet.palette, "jpeg")).toString("base64")}`).catch(() => null),
  ]);
  const fonts = [fredoka && { name: "Fredoka", data: fredoka, weight: 600 as const }, nunito && { name: "Nunito", data: nunito, weight: 700 as const }].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 600 | 700 }>;
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", position: "relative", background: "#f3ebdb", fontFamily: "Nunito", color: "#1f1a2e", overflow: "hidden" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {backdrop && <img src={backdrop} width={1200} height={630} style={{ position: "absolute", left: 0, top: 0, width: 1200, height: 630, objectFit: "cover" }} alt="" />}
        <div style={{ position: "absolute", left: 0, top: 0, width: 1200, height: 630, background: "linear-gradient(180deg, rgba(243,235,219,0) 45%, rgba(243,235,219,.92) 100%)" }} />
        <div style={{ position: "absolute", left: 70, bottom: 54, display: "flex", alignItems: "flex-end", gap: 36 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {picture && <img src={picture} width={300} height={300} style={{ borderRadius: 24, boxShadow: "0 0 0 6px #fbf7ef, 0 20px 50px rgba(31,26,46,.25)" }} alt="" />}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 10 }}>
            <span style={{ fontSize: 16, letterSpacing: 2, textTransform: "uppercase", color: "#5b5470" }}>{`Postcard from Kibble Town · ${date}`}</span>
            <span style={{ fontFamily: "Fredoka", fontSize: 72, lineHeight: 1 }}>{`${pet.name} at ${place.name}`}</span>
            <span style={{ fontSize: 24, color: "#5b5470" }}>{`${place.line} ${pet.name} has ${money(pet.balanceUsd)} of kibble and is level ${pet.level}.`}</span>
          </div>
        </div>
        <div style={{ position: "absolute", right: 60, top: 44, display: "flex", alignItems: "center", gap: 12, background: "#fbf7ef", borderRadius: 999, padding: "10px 18px", boxShadow: "0 8px 24px rgba(31,26,46,.12)" }}>
          {mark && <img src={mark} width={34} height={34} style={{ borderRadius: 9 }} alt="" />}
          <span style={{ fontFamily: "Fredoka", fontSize: 24 }}>Kibble</span>
          <span style={{ fontSize: 14, color: "#5b5470" }}>{`playkibble.com/pet/${pet.id}`}</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts, headers: { "cache-control": "public, max-age=300, s-maxage=300", "netlify-vary": "query=at" } },
  );
}
