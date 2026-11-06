import { NextResponse } from "next/server";

export const runtime = "nodejs";

/* A fight film's files from our own address (lib/fight-film.ts keeps them in file storage): the site's CSP lets
   media and images load only from itself, so this streams them through, Range requests included (players seek). */
const FILE = /^(shot-[1-4]\.mp4|frame-[0-4]\.png)$/;

export async function GET(req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  if (!/^\d{1,9}$/.test(id) || !FILE.test(file)) return NextResponse.json({ error: "No such file" }, { status: 404 });
  const base = process.env.SUPABASE_URL?.replace(/\/$/, "");
  if (!base) return NextResponse.json({ error: "File storage is not configured" }, { status: 503 });
  const range = req.headers.get("range");
  const r = await fetch(`${base}/storage/v1/object/public/films/duel-${id}/${file}`, { headers: range ? { Range: range } : {}, cache: "no-store" });
  if (!r.ok && r.status !== 206) return NextResponse.json({ error: "No such file" }, { status: r.status === 400 ? 404 : r.status });
  const h = new Headers();
  for (const k of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) { const v = r.headers.get(k); if (v) h.set(k, v); }
  h.set("content-type", file.endsWith(".mp4") ? "video/mp4" : "image/png");
  h.set("accept-ranges", "bytes");
  // a film never changes once made
  h.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(r.body, { status: r.status, headers: h });
}
