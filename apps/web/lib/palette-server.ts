import "server-only";
import sharp from "sharp";
import { bodyWeight, paletteTint } from "./palette";

/* Server side of the birth colours (lib/palette.ts): recolours a pet picture, for the tinting route
   (app/pets/tint) and for share images built on the server (OG card, postcard, pet card). */

/** "/pets/tint/lilac/bot-fed.webp" → { base: "/pets/bot-fed.webp", palette: "lilac" }. */
export function splitTint(path: string): { base: string; palette: string | null } {
  const m = path.match(/^\/pets\/tint\/([a-z]+)\/(.+)$/);
  return m ? { base: `/pets/${m[2]}`, palette: m[1] } : { base: path, palette: null };
}

/** Turns the hue of the body's own colour only (lib/palette.ts bodyWeight): the cream background, the
    belly, cheeks, eyes and shine stay as drawn; ink mutes and darkens the same pixels. */
export async function recolour(buf: Buffer, species: string, palette: string | null | undefined, format: "webp" | "jpeg" = "webp", kind: "art" | "model" = "art"): Promise<Buffer> {
  const t = paletteTint(species, palette, kind);
  if (!t) return buf;
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // the picture's background, read off its four corners: pixels that match it are never touched
  const W = info.width, Hh = info.height, bg = [0, 0, 0];
  let nbg = 0;
  for (const [cx, cy] of [[0, 0], [W - 10, 0], [0, Hh - 10], [W - 10, Hh - 10]]) for (let y = cy; y < cy + 10; y++) for (let x = cx; x < cx + 10; x++) {
    const k = (y * W + x) * 4;
    if (data[k + 3] < 200) continue;
    bg[0] += data[k]; bg[1] += data[k + 1]; bg[2] += data[k + 2]; nbg++;
  }
  // a 3D model's texture has no background (its spare space is filled with the body colour)
  const hasBg = kind === "art" && nbg > 200;
  if (hasBg) for (let c = 0; c < 3; c++) bg[c] /= nbg;
  const turn = (t.hue * Math.PI) / 180, co = Math.cos(turn), si = Math.sin(turn);
  // the CSS hue-rotate matrix (the same turn the 3D shader makes)
  const m = [0.213 + 0.787 * co - 0.213 * si, 0.715 - 0.715 * co - 0.715 * si, 0.072 - 0.072 * co + 0.928 * si,
    0.213 - 0.213 * co + 0.143 * si, 0.715 + 0.285 * co + 0.14 * si, 0.072 - 0.072 * co - 0.283 * si,
    0.213 - 0.213 * co - 0.787 * si, 0.715 - 0.715 * co + 0.715 * si, 0.072 + 0.928 * co + 0.072 * si];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    let w = bodyWeight(species, r, g, b, kind);
    if (w && hasBg) w *= Math.min(1, Math.max(0, (Math.hypot(r - bg[0], g - bg[1], b - bg[2]) - 14) / 26));
    if (!w) continue;
    let nr = m[0] * r + m[1] * g + m[2] * b, ng = m[3] * r + m[4] * g + m[5] * b, nb = m[6] * r + m[7] * g + m[8] * b;
    const l = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    nr = (l + (nr - l) * t.sat) * t.bri; ng = (l + (ng - l) * t.sat) * t.bri; nb = (l + (nb - l) * t.sat) * t.bri;
    data[i] = Math.max(0, Math.min(255, r + (nr - r) * w)); data[i + 1] = Math.max(0, Math.min(255, g + (ng - g) * w)); data[i + 2] = Math.max(0, Math.min(255, b + (nb - b) * w));
  }
  const img = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  return format === "jpeg" ? img.flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer() : img.webp({ quality: 90, alphaQuality: 100 }).toBuffer();
}
