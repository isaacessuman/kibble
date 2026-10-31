import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDuel, readDuelTranscript } from "@/lib/arena";
import { getPetView } from "@/lib/near";

/* The duel's share card (Spotlight): the stage, both pets (or the winner alone in the gold spotlight),
   the result or the challenge, in Kibble's colours. 1200×630. The renderer can't read webp, so JPEG/PNG
   copies of the art live in public/duel/og (read from disk in development, fetched in production). */

export const runtime = "nodejs";
export const alt = "A Kibble riddle duel";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";
const SPECIES = ["cat", "pup", "frog", "owl", "bot", "blob"];

async function asset(file: string, type: "jpeg" | "png") {
  let bytes: Buffer;
  if (process.env.NODE_ENV === "development") bytes = await readFile(join(process.cwd(), "public", "duel", "og", file));
  else {
    const r = await fetch(`${SITE}/duel/og/${file}`);
    if (!r.ok) throw new Error(`${file} ${r.status}`);
    bytes = Buffer.from(await r.arrayBuffer());
  }
  return `data:image/${type};base64,${bytes.toString("base64")}`;
}

async function font(family: string, weight: number) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}`, { headers: { "User-Agent": "Mozilla/5.0" } }).then((r) => r.text());
  const url = css.match(/src: url\((.+?)\) format\('(?:woff2|truetype|opentype)'\)/)?.[1];
  return url ? fetch(url).then((r) => r.arrayBuffer()) : null;
}

const nearOf = (y: string) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const [duel, t, fredoka, nunito] = await Promise.all([getDuel(id).catch(() => null), readDuelTranscript(id).catch(() => null), font("Fredoka", 600), font("Nunito", 800)]);
  const [va, vb] = t ? [t.pets.a, t.pets.b] : duel ? await Promise.all([getPetView(duel.pet_a), getPetView(duel.pet_b)]) : [null, null];
  const w = t?.referee.winner ?? null;
  const winner = w === "a" ? va : w === "b" ? vb : null;
  const sp = (s?: string) => (s && SPECIES.includes(s) ? s : "blob");
  const [bg, pa, pb] = await Promise.all([asset(winner ? "win.jpg" : "stage.jpg", "jpeg").catch(() => null), asset(`${sp(va?.species)}.png`, "png").catch(() => null), asset(`${sp(vb?.species)}.png`, "png").catch(() => null)]);
  const a = va?.name ?? "A pet", b = vb?.name ?? "a pet";
  const label = t ? (winner ? `Won a riddle duel${t.signed?.decision?.by === "tiebreak" ? " on the coin toss" : ""}` : "A riddle duel ended in a draw") : duel?.status === "open" ? `Riddle duel challenge · ${nearOf(duel.stake)} NEAR each` : "Riddle duel, live";
  const title = t ? (winner ? `${winner.name} wins!` : `${a} and ${b} drew`) : `${a} vs ${b}`;
  const sub = t ? `“${t.riddle.answer}” · ${a} vs ${b}` : "Accept and watch it live on playkibble.com";
  const fonts = [fredoka && { name: "Fredoka", data: fredoka, weight: 600 as const }, nunito && { name: "Nunito", data: nunito, weight: 800 as const }].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 600 | 800 }>;
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", position: "relative", background: "#fbf7ef", fontFamily: "Nunito" }}>
        {bg && <img src={bg} width={1200} height={630} style={{ position: "absolute", left: 0, top: 0, width: 1200, height: 630, objectFit: "cover" }} />}
        {winner ? (
          <img src={winner === va ? pa ?? "" : pb ?? ""} width={260} height={260} style={{ position: "absolute", left: 470, top: 130 }} />
        ) : (
          <>
            {pa && <img src={pa} width={220} height={220} style={{ position: "absolute", left: 300, top: 220 }} />}
            {pb && <img src={pb} width={220} height={220} style={{ position: "absolute", left: 680, top: 220, transform: "scaleX(-1)" }} />}
          </>
        )}
        <div style={{ position: "absolute", left: 40, right: 40, bottom: 34, display: "flex", flexDirection: "column", gap: 6, background: "rgba(251,247,239,0.95)", borderRadius: 28, padding: "22px 30px" }}>
          <span style={{ fontSize: 22, color: "#9c3f00", letterSpacing: 1.5, textTransform: "uppercase" }}>{label}</span>
          <span style={{ fontFamily: "Fredoka", fontSize: 64, color: "#1f1a2e", lineHeight: 1 }}>{title}</span>
          <span style={{ fontSize: 26, color: "#5b5470" }}>{sub}</span>
        </div>
        <span style={{ position: "absolute", left: 40, top: 30, fontFamily: "Fredoka", fontSize: 34, color: "#1f1a2e", background: "rgba(251,247,239,0.94)", borderRadius: 999, padding: "6px 22px" }}>Kibble · duel #{id}</span>
      </div>
    ),
    { ...size, fonts },
  );
}
