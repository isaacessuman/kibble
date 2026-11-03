import { NextResponse } from "next/server";
import { duelDraw, duelExists, getDuel } from "@/lib/arena";
import { cheer, crowd, heartbeat, myPick, pick, validViewer, type Pick, type Side } from "@/lib/duel-crowd";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { ipGroup } from "@/lib/guard-rules";
import { createHmac } from "node:crypto";
import { swr } from "@/lib/swr";

export const runtime = "nodejs";

/* GET /api/duel/ID/crowd?viewer=V → { watching, cheers, picks, mine }.
   POST { viewer, action: "view" | "cheer" | "pick", side? } → a heartbeat, a cheer, or the free pick
   (open until the riddle is drawn). No money, no account; rate limited per address. */
const idOf = async (params: Promise<{ id: string }>) => { const n = Number((await params).id); return Number.isInteger(n) && n >= 0 && n <= 1e9 ? n : null; };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await idOf(params);
  if (id === null) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  // a made-up duel number never gets a cached crowd stored under it
  if (!(await duelExists(id).catch(() => false))) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  const viewer = new URL(req.url).searchParams.get("viewer");
  const all = await swr(`duel-crowd:${id}`, 3_000, () => crowd(id, null)).catch(() => null);
  if (!all) return NextResponse.json({ watching: 0, cheers: { a: 0, b: 0 }, picks: { a: 0, b: 0, draw: 0 }, mine: null });
  const mine = validViewer(viewer) ? await myPick(id, viewer).catch(() => null) : null;
  return NextResponse.json({ ...all, mine }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await idOf(params);
  if (id === null) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { viewer?: string; action?: string; side?: string };
  if (!validViewer(body.viewer)) return NextResponse.json({ error: "Bad viewer" }, { status: 400 });
  const side = body.side === "a" || body.side === "b" ? (body.side as Side) : null;
  if (!["view", "cheer", "pick"].includes(String(body.action))) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  try {
    await rateLimit(`duel-crowd-${body.action}`, callerIp(req), body.action === "cheer" ? 240 : 120, 10 * 60 * 1000);
  } catch {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  // a made-up duel number never gets a heartbeat, cheer or pick stored under it
  if (!(await duelExists(id).catch(() => false))) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  // a finished duel takes no more heartbeats, cheers or picks
  const d = await getDuel(id).catch(() => null);
  if (!d || d.status === "settled" || d.status === "cancelled") return NextResponse.json({ ok: false, closed: true });
  if (body.action === "view") { await heartbeat(id, body.viewer).catch(() => undefined); return NextResponse.json({ ok: true }); }
  const choice: Pick | null = side ?? (body.side === "draw" && body.action === "pick" ? "draw" : null);
  if (!choice) return NextResponse.json({ error: "Pick a side" }, { status: 400 });
  if (body.action === "cheer") { if (!side) return NextResponse.json({ error: "Cheer for a pet" }, { status: 400 }); await cheer(id, body.viewer, side).catch(() => undefined); return NextResponse.json({ ok: true }); }
  if (body.action === "pick") {
    const duel = d;
    // closed once the riddle is drawn: nobody picks after seeing it
    const draw = duel.status === "accepted" ? await duelDraw(id).catch(() => null) : null;
    if (draw?.seed) return NextResponse.json({ error: "Picks closed when the riddle was drawn" }, { status: 409 });
    const ip = callerIp(req);
    const addr = createHmac("sha256", process.env.SESSION_SECRET ?? "kibble-crowd").update(ip.includes(":") ? ipGroup(ip) : ip).digest("hex").slice(0, 24);
    const done = await pick(id, body.viewer, choice, addr).catch(() => false);
    if (done === "address") return NextResponse.json({ error: "Someone on this connection already picked for this duel" }, { status: 409 });
    return NextResponse.json({ ok: done });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
