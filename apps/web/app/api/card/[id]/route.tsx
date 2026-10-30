import { recolour, splitTint } from "@/lib/palette-server";
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { livePet } from "@/lib/live";
import { quoteFor } from "@/lib/card";
import { renderFor } from "@/lib/pets";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

/* A quote card: one thing the pet said, with its picture, and whether the enclave's signature
   on it was verified. GET /api/card/ID?m=<chatId> → 1200×630 PNG; without `m`, the last reply.
   This is the picture people post. */

export const runtime = "nodejs";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";
const HOST = SITE.replace(/^https?:\/\//, "");

async function bytesOf(publicPath: string) {
  if (process.env.NODE_ENV === "development") return readFile(join(process.cwd(), "public", publicPath));
  const r = await fetch(`${SITE}/${publicPath}`);
  if (!r.ok) throw new Error(`${publicPath} ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function font(family: string, weight: number) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}`, { headers: { "User-Agent": "Mozilla/5.0" } }).then((r) => r.text());
  const url = css.match(/src: url\((.+?)\) format\('(?:woff2|truetype|opentype)'\)/)?.[1];
  return url ? fetch(url).then((r) => r.arrayBuffer()) : null;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return new Response("Bad pet id", { status: 400 });
  // each card fetches fonts and art and renders an image: a generous limit per IP, as for postcards
  try {
    await rateLimit("card", callerIp(req), 120, 60 * 60 * 1000);
  } catch {
    return new Response("Slow down", { status: 429 });
  }
  const chatId = new URL(req.url).searchParams.get("m");
  const [pet, quote, fredoka, nunito] = await Promise.all([livePet(id).catch(() => null), quoteFor(id, chatId), font("Fredoka", 600), font("Nunito", 700)]);
  if (!pet) return new Response("No such pet", { status: 404 });
  if (!quote) return new Response("That pet has not said anything yet", { status: 404 });
  const [picture, mark] = await Promise.all([
    bytesOf(`pets/og/${splitTint(renderFor(pet)).base.replace("/pets/", "").replace(".webp", ".jpg")}`).then(async (b) => `data:image/jpeg;base64,${(await recolour(b, pet.species, pet.palette, "jpeg")).toString("base64")}`).catch(() => null),
    bytesOf("brand/mark-og.png").then((b) => `data:image/png;base64,${b.toString("base64")}`).catch(() => null),
  ]);
  const fonts = [fredoka && { name: "Fredoka", data: fredoka, weight: 600 as const }, nunito && { name: "Nunito", data: nunito, weight: 700 as const }].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 600 | 700 }>;
  const text = quote.text.length > 230 ? `${quote.text.slice(0, 227).trimEnd()}…` : quote.text;
  const size = text.length > 160 ? 34 : text.length > 90 ? 42 : 52;
  const stamp = quote.verified ? "Verified: signed inside a TEE on NEAR AI Cloud" : "Thought inside a sealed enclave on NEAR AI Cloud";
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", background: "#fbf7ef", fontFamily: "Nunito", color: "#1f1a2e", position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", left: -140, top: -160, width: 560, height: 560, borderRadius: 999, background: "#ffe3c7", display: "flex" }} />
        <div style={{ position: "absolute", right: -120, bottom: -220, width: 520, height: 520, borderRadius: 999, background: "#ebe5fb", display: "flex" }} />
        <div style={{ position: "absolute", left: 64, top: 64, bottom: 64, width: 360, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {picture && <img src={picture} width={320} height={320} style={{ borderRadius: 32, boxShadow: "0 0 0 8px #fbf7ef, 0 24px 60px rgba(31,26,46,.22)" }} alt="" />}
          <span style={{ fontFamily: "Fredoka", fontSize: 44, lineHeight: 1 }}>{pet.name}</span>
          <span style={{ fontSize: 18, letterSpacing: 2, textTransform: "uppercase", color: "#5b5470" }}>{`${pet.species} · level ${pet.level} · pet #${pet.id}`}</span>
        </div>
        <div style={{ position: "absolute", left: 470, top: 64, right: 64, bottom: 64, display: "flex", flexDirection: "column", justifyContent: "center", gap: 28 }}>
          <span style={{ fontFamily: "Fredoka", fontSize: 120, lineHeight: 0.6, color: "#ff7a1a" }}>“</span>
          <span style={{ fontSize: size, lineHeight: 1.25, fontWeight: 700 }}>{text}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 12, background: quote.verified ? "#d9f3e7" : "#f3ebdb", color: quote.verified ? "#156f50" : "#5b5470", borderRadius: 999, padding: "12px 20px", alignSelf: "flex-start" }}>
            <span style={{ width: 12, height: 12, borderRadius: 999, background: "currentColor", display: "flex" }} />
            <span style={{ fontSize: 18, fontWeight: 700 }}>{stamp}</span>
          </div>
        </div>
        <div style={{ position: "absolute", right: 60, top: 40, display: "flex", alignItems: "center", gap: 12, background: "#fbf7ef", borderRadius: 999, padding: "10px 18px", boxShadow: "0 8px 24px rgba(31,26,46,.12)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {mark && <img src={mark} width={34} height={34} style={{ borderRadius: 9 }} alt="" />}
          <span style={{ fontFamily: "Fredoka", fontSize: 24 }}>Kibble</span>
          <span style={{ fontSize: 14, color: "#5b5470" }}>{`${HOST}/pet/${pet.id}`}</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts, headers: { "cache-control": "public, max-age=300, s-maxage=300", "netlify-vary": "query=m" } },
  );
}
