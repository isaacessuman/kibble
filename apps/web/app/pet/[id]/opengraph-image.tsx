import { recolour, splitTint } from "@/lib/palette-server";
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { livePet } from "@/lib/live";
import { loadMemory } from "@/lib/store";
import { money, renderFor } from "@/lib/pets";

/* The pet postcard: what a pet link looks like when it is shared. 1200×630, drawn from live data. */

export const runtime = "nodejs";
export const alt = "A Kibble pet";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";

/** The pet render as a data URL. The renderer cannot decode webp or fetch localhost, so small JPEG
    copies live in public/pets/og: read from disk in development, fetched from the site in production. */
async function renderData(tintedPath: string, species: string) {
  // the share picture in the pet's birth colour (lib/palette.ts): the plain one, recoloured here
  const { base: path, palette } = splitTint(tintedPath);
  const file = path.replace("/pets/", "").replace(".webp", ".jpg");
  // outfits and some traits have no share copy: the plain fed picture stands in (1 Nov scan: a pet in an
  // outfit got a broken card)
  const read = async (f: string): Promise<Buffer> => {
    if (process.env.NODE_ENV === "development") return readFile(join(process.cwd(), "public", "pets", "og", f));
    const r = await fetch(`${SITE}/pets/og/${f}`);
    if (!r.ok) throw new Error(`render ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  };
  let bytes: Buffer = await read(file).catch(() => read(`${species}-fed.jpg`));
  if (palette) bytes = await recolour(bytes, species, palette, "jpeg");
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

/** The brand mark for the postcard header, same dev/prod split as the renders. */
async function markData() {
  let bytes: Buffer;
  if (process.env.NODE_ENV === "development") bytes = await readFile(join(process.cwd(), "public", "brand", "mark-og.png"));
  else {
    const r = await fetch(`${SITE}/brand/mark-og.png`);
    if (!r.ok) throw new Error(`mark ${r.status}`);
    bytes = Buffer.from(await r.arrayBuffer());
  }
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

async function font(family: string, weight: number) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}`, { headers: { "User-Agent": "Mozilla/5.0" } }).then((r) => r.text());
  const url = css.match(/src: url\((.+?)\) format\('(?:woff2|truetype|opentype)'\)/)?.[1];
  return url ? fetch(url).then((r) => r.arrayBuffer()) : null;
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [pet, memory, fredoka, nunito] = await Promise.all([livePet(id).catch(() => null), loadMemory(id).catch(() => null), font("Fredoka", 600), font("Nunito", 700)]);
  const picture = pet ? await renderData(renderFor(pet), pet.species).catch(() => null) : null;
  const mark = await markData().catch(() => null);
  const lately = memory?.events.slice(-2).map((e) => e.text).join(" ") ?? "";
  const fonts = [fredoka && { name: "Fredoka", data: fredoka, weight: 600 as const }, nunito && { name: "Nunito", data: nunito, weight: 700 as const }].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 600 | 700 }>;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (!pet) {
    return new ImageResponse(<div style={{ width: 1200, height: 630, display: "flex", alignItems: "center", justifyContent: "center", background: "#f3ebdb", fontFamily: "Fredoka", fontSize: 64, color: "#1f1a2e" }}>Kibble</div>, { ...size, fonts });
  }
  const pieces = Array.from({ length: 8 }, (_, i) => i < pet.kibble);
  const ring = pet.level >= 10 ? "#d99a0c" : pet.level >= 5 ? "#6b4fd8" : pet.trait ? "#d99a0c" : "#fbf7ef";
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", background: "#f3ebdb", color: "#1f1a2e", fontFamily: "Nunito", position: "relative" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: 600, height: 630, background: "radial-gradient(circle at 25% 60%, #fbf7ef 0%, rgba(251,247,239,0) 70%)" }} />
        <div style={{ width: 470, display: "flex", alignItems: "center", justifyContent: "center", paddingLeft: 56 }}>
          <div style={{ display: "flex", position: "relative" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picture ? <img src={picture} width={430} height={430} style={{ borderRadius: 28, objectFit: "cover", boxShadow: `0 0 0 6px ${ring}` }} alt="" /> : <div style={{ width: 430, height: 430, borderRadius: 28, background: "#f3e9d8", boxShadow: `0 0 0 6px ${ring}` }} />}
            {pet.trait && <div style={{ position: "absolute", left: 16, top: 16, background: "#fbefcf", color: "#d99a0c", borderRadius: 999, padding: "8px 14px", fontSize: 14, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase" }}>{`Rare · ${cap(pet.trait)}`}</div>}
          </div>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 22, padding: "56px 64px 56px 48px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {mark && <img src={mark} width={34} height={34} style={{ borderRadius: 9 }} alt="" />}
            <span style={{ fontFamily: "Fredoka", fontSize: 26 }}>Kibble</span>
            <span style={{ marginLeft: "auto", fontSize: 14, letterSpacing: 1, textTransform: "uppercase", color: "#5b5470" }}>{`playkibble.com/pet/${pet.id}`}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontFamily: "Fredoka", fontSize: 72, lineHeight: 1 }}>{pet.name}</span>
            <span style={{ fontSize: 22, color: "#5b5470" }}>{`${cap(pet.species)} · Level ${pet.level} · ${pet.ageDays} ${pet.ageDays === 1 ? "day" : "days"} old · kept by ${pet.owner}`}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {pieces.map((f, i) => <div key={i} style={{ width: 44, height: 24, borderRadius: 999, background: f ? (pet.kibble < 3 ? "#d4433f" : "#ff7a1a") : "#e6dac3" }} />)}
            <span style={{ marginLeft: 14, fontSize: 28 }}>{money(pet.balanceUsd)}</span>
          </div>
          {lately && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, background: "#fbf7ef", borderRadius: 16, padding: "18px 22px" }}>
              <span style={{ fontSize: 14, letterSpacing: 1, textTransform: "uppercase", color: "#5b5470" }}>Lately</span>
              <span style={{ fontSize: 20, lineHeight: 1.4 }}>{`“${lately.slice(0, 150)}${lately.length > 150 ? "…" : ""}”`}</span>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ background: "#ebe5fb", color: "#6b4fd8", borderRadius: 999, padding: "8px 14px", fontSize: 14, letterSpacing: 1, textTransform: "uppercase" }}>Private thoughts</span>
            <span style={{ background: "#d9f3e7", color: "#1f9f73", borderRadius: 999, padding: "8px 14px", fontSize: 14, letterSpacing: 1, textTransform: "uppercase" }}>Pays its own bills</span>
            <span style={{ marginLeft: "auto", fontSize: 15, color: "#5b5470" }}>{`Feed ${pet.name} from NEAR or another chain`}</span>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
