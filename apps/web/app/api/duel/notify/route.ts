import { NextResponse } from "next/server";
import { getDuel } from "@/lib/arena";
import { notifyDuel } from "@/lib/duel-notify";
import { refreshElo } from "@/lib/elo";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** POST { duelId } → tells the owners in Telegram: a challenge, the duel going live, or its result (each once per duel and chat). Reads the duel
    from the chain, so a caller can only ever trigger the message a real open challenge deserves. */
export async function POST(req: Request) {
  try {
    await rateLimit("duel-notify", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const { duelId } = ((await req.json().catch(() => null)) ?? {}) as { duelId?: number };
  if (!Number.isInteger(duelId) || Number(duelId) < 0) return NextResponse.json({ error: "duelId is required" }, { status: 400 });
  const duel = await getDuel(Number(duelId)).catch(() => null);
  if (!duel) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  const sent = await notifyDuel(duel).catch(() => 0);
  // a settled duel the page watched: the ratings take it in now (refreshElo is incremental and leased)
  if (duel.status === "settled") await refreshElo().catch(() => undefined);
  return NextResponse.json({ sent });
}
