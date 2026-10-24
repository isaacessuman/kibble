import { NextResponse } from "next/server";
import { market, notes, riddleSeal, trades } from "@/lib/odds";
import { getDoc } from "@/lib/db";
import { readDuelTranscript } from "@/lib/arena";

export const runtime = "nodejs";

type Reveal = { id: string; text: string; answer: string; replies: Array<{ label: string; text: string; right?: boolean }>; verdict: string; hash: string };

/** One market and its trade log (the last 400 trades), for the charts. Once the answer is in, a
    riddle or duel market also carries the riddle it used, so anyone can hash it themselves and
    compare with the seal on chain. Before that, nothing: the riddle is secret until sealed. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad market id" }, { status: 400 });
  try {
    const [m, t, n] = await Promise.all([market(id), trades(id), notes(id)]);
    if (!m) return NextResponse.json({ error: "No such market" }, { status: 404 });
    let reveal: Reveal | null = null;
    if (m.kind.kind === "riddle") {
      const r = await getDoc<{ riddle: { id: string; text: string; answer: string }; hash: string; answer?: string; cracked?: boolean; reason?: string }>(`odds-riddle-${id}`).catch(() => null);
      if (r && r.cracked !== undefined && r.answer)
        reveal = { id: r.riddle.id, text: r.riddle.text, answer: r.riddle.answer, replies: [{ label: "The pet", text: r.answer, right: r.cracked }], verdict: r.cracked ? "Cracked it" : "Missed", hash: r.hash };
    } else if (m.kind.kind === "duel" && m.status !== "open") {
      const d = await readDuelTranscript(m.kind.duel_id).catch(() => null);
      if (d) reveal = {
        id: d.riddle.id, text: d.riddle.text, answer: d.riddle.answer,
        replies: [{ label: d.pets.a.name, text: d.answers.a, right: d.referee.winner === "a" }, { label: d.pets.b.name, text: d.answers.b, right: d.referee.winner === "b" }],
        verdict: d.referee.reason, hash: riddleSeal(d.riddle),
      };
    }
    return NextResponse.json({ market: m, trades: t, reveal, notes: n }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Odds did not answer" }, { status: 502 });
  }
}
