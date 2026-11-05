import { NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { thumbUrl, visitorsNow } from "@/lib/visitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* A visitor's portrait (?v=account) or a listed token's thumbnail for the picker (?c=contract&t=token),
   fetched by the server and served from here: the page's image policy stays as it is (no third-party
   hosts), the viewer's address never reaches a random gateway, and only pictures of visitors in town or
   of tokens in listed collections can be asked for. The fetch is fenced: https only, no private or
   local hosts, redirects followed by hand (each hop checked), the body cut off past 3 MB. */
const MAX = 3 * 1024 * 1024;
const ACCOUNT = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;
const TOKEN = /^[\w:.\-]{1,128}$/;
const PRIVATE_HOST = /^(localhost|.*\.(local|internal|localdomain|home|lan)|\d{1,3}(\.\d{1,3}){3}|\[.*\]|[0-9a-f:]*:[0-9a-f:]*)$/i;
const PRIVATE_IP = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;
/** An address in private, local or special space (v4, v6, v4-mapped v6). */
function privateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^::ffff:/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return PRIVATE_IP.test(v) || /^(22[4-9]|2[3-5]\d)\./.test(v);
  return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v);
}
/** The name must resolve, and only to public addresses (5 Nov scan: "localhost." or a name pointed at
    internal space passed a check of the hostname alone). Checked on every hop. */
async function publicHost(host: string): Promise<boolean> {
  const all = await lookup(host.replace(/\.$/, ""), { all: true }).catch(() => []);
  return all.length > 0 && all.every((a) => !privateAddress(a.address));
}
function allowedUrl(u: string): URL | null {
  let url: URL; try { url = new URL(u); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (PRIVATE_HOST.test(host) || PRIVATE_IP.test(host) || !host.includes(".")) return null;
  return url;
}
async function fetchImage(start: string): Promise<{ body: Buffer; type: string } | null> {
  let url = allowedUrl(start);
  for (let hop = 0; url && hop < 4; hop++) {
    if (!(await publicHost(url.hostname))) return null;
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { accept: "image/*" } });
    if (r.status >= 300 && r.status < 400) { const to = r.headers.get("location"); url = to ? allowedUrl(new URL(to, url).toString()) : null; continue; }
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/^image\/(png|jpeg|gif|webp|avif|svg\+xml)/.test(type) || !r.body) return null;
    const len = Number(r.headers.get("content-length") ?? 0); if (len > MAX) return null;
    const chunks: Uint8Array[] = []; let size = 0; const reader = r.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX) { await reader.cancel(); return null; } chunks.push(value); }
    return { body: Buffer.concat(chunks), type: type.startsWith("image/svg") ? "image/svg+xml" : type.split(";")[0] };
  }
  return null;
}
export async function GET(req: Request) {
  const u = new URL(req.url);
  try { await rateLimit("visitor-img", callerIp(req), 240, 60 * 60 * 1000); } catch { return new NextResponse(null, { status: 429 }); }
  const account = u.searchParams.get("v"), contract = u.searchParams.get("c"), tokenId = u.searchParams.get("t");
  let src: string | null = null;
  if (account) src = (await visitorsNow()).find((x) => x.account === account)?.media ?? null;
  else if (contract && tokenId && ACCOUNT.test(contract) && TOKEN.test(tokenId)) src = await thumbUrl(contract, tokenId);
  if (!src) return new NextResponse(null, { status: 404 });
  try {
    const img = await fetchImage(src);
    if (!img) return new NextResponse(null, { status: 415 });
    return new NextResponse(new Uint8Array(img.body), { headers: { "content-type": img.type, "cache-control": "public, max-age=3600, s-maxage=3600", "netlify-vary": "query=v|c|t", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" } });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
