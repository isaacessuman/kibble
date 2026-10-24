import { NextResponse } from "next/server";
import { market, trades } from "@/lib/odds";
import { getDoc } from "@/lib/db";

export const runtime = "nodejs";

/** One market and its trade log (the last 400 trades), for the charts. A riddle market also carries
    its riddle once the pet has answered (before that, nothing: the riddle is secret until sealed). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad market id" }, { status: 400 });
  try {
    const [m, t] = await Promise.all([market(id), trades(id)]);
    if (!m) return NextResponse.json({ error: "No such market" }, { status: 404 });
    let riddle: { text: string; answer: string; petAnswer: string; cracked: boolean; reason?: string; hash: string } | null = null;
    if (m.kind.kind === "riddle") {
      const r = await getDoc<{ riddle: { text: string; answer: string }; hash: string; answer?: string; cracked?: boolean; reason?: string }>(`odds-riddle-${id}`).catch(() => null);
      if (r && r.cracked !== undefined && r.answer) riddle = { text: r.riddle.text, answer: r.riddle.answer, petAnswer: r.answer, cracked: r.cracked, reason: r.reason, hash: r.hash };
    }
    return NextResponse.json({ market: m, trades: t, riddle }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Odds did not answer" }, { status: 502 });
  }
}
