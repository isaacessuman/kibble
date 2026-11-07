import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { getDuel } from "@/lib/arena";
import { requireOwner } from "@/lib/auth";
import { duelMarketRoom, openChallengeMarket } from "@/lib/odds-ops";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 60;

/* GET /api/duel/ID/market → whether the Kibble Odds pool has room for a duel market, and the bell one
   would close at (the challenge sheet greys the option out when there's no room).
   POST { token } → the challenger (owner of pet A, signed in) opens a betting market on their open
   challenge: it closes at the next bell and the duel is fought then (lib/odds-ops.ts openChallengeMarket). */
export async function GET() {
  const room = await duelMarketRoom().catch(() => ({ ok: false, bell: 0 }));
  return NextResponse.json(room, { headers: { "Cache-Control": "public, max-age=60" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string };
  try {
    await rateLimit("duel-market", callerIp(req), 10, 60 * 60 * 1000);
  } catch {
    return NextResponse.json({ error: "Too many markets asked for from here. Try again later." }, { status: 429 });
  }
  const duel = await getDuel(id).catch(() => null);
  if (!duel) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  try {
    await requireOwner(body.token, duel.pet_a);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Only the challenger can open its market") }, { status: 403 });
  }
  try {
    const r = await openChallengeMarket(id);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The market couldn't open") }, { status: 409 });
  }
}
