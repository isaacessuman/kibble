import { NextResponse } from "next/server";
import { visitorsNow } from "@/lib/visitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* A visitor's portrait, fetched by the server and served from here: the page's image policy stays as it
   is (no third-party hosts), the viewer's address never reaches a random IPFS gateway, and only the
   pictures of visitors actually in town can be asked for. Small, cached for a day. */
const MAX = 3 * 1024 * 1024;
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("v") ?? "";
  const v = (await visitorsNow()).find((x) => x.account === account);
  if (!v?.media) return new NextResponse(null, { status: 404 });
  try {
    const r = await fetch(v.media, { signal: AbortSignal.timeout(10_000), headers: { accept: "image/*" } });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/^image\/(png|jpeg|gif|webp|avif|svg\+xml)/.test(type)) return new NextResponse(null, { status: 415 });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX) return new NextResponse(null, { status: 413 });
    return new NextResponse(buf, { headers: { "content-type": type.startsWith("image/svg") ? "image/svg+xml" : type, "cache-control": "public, max-age=86400", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" } });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
