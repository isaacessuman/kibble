import { readFile } from "node:fs/promises";
import { join } from "node:path";

/* Fonts and art for the share images (app/api/card, app/api/postcard), kept per server instance.
   They never change between deploys, so a card asked for with a fresh query string (which the CDN
   can't answer from its cache) costs only its render, not a round of downloads. A failed load is
   dropped, so the next request tries again. */

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";
/** Every file under public/ the cards draw is a few dozen at most (pet art, places, the mark); the cap is a backstop. */
const MAX_FILES = 128;

const files = new Map<string, Promise<Buffer>>();
const fonts = new Map<string, Promise<ArrayBuffer | null>>();

function keep<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>, ok: (v: T) => boolean = () => true): Promise<T> {
  const hit = map.get(key);
  if (hit) return hit;
  if (map.size >= MAX_FILES) map.delete(map.keys().next().value!);
  const p = load();
  map.set(key, p);
  p.then((v) => { if (!ok(v)) map.delete(key); }, () => map.delete(key));
  return p;
}

/** A file under public/, from disk in development and from the site otherwise. */
export function publicBytes(publicPath: string): Promise<Buffer> {
  return keep(files, publicPath, async () => {
    if (process.env.NODE_ENV === "development") return readFile(join(process.cwd(), "public", publicPath));
    const r = await fetch(`${SITE}/${publicPath}`);
    if (!r.ok) throw new Error(`${publicPath} ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  });
}

/** A Google font's file for one weight, or null when it can't be had (the card falls back to the default). */
export function ogFont(family: string, weight: number): Promise<ArrayBuffer | null> {
  return keep(fonts, `${family}:${weight}`, async () => {
    const css = await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}`, { headers: { "User-Agent": "Mozilla/5.0" } }).then((r) => r.text());
    const url = css.match(/src: url\((.+?)\) format\('(?:woff2|truetype|opentype)'\)/)?.[1];
    if (!url) return null;
    const r = await fetch(url);
    return r.ok ? r.arrayBuffer() : null;
  }, (v) => v !== null);
}
