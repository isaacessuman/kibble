import { NextResponse } from "next/server";
import { market, trades } from "@/lib/odds";

export const runtime = "nodejs";

/** One market and its trade log (the last 400 trades), for the charts. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad market id" }, { status: 400 });
  try {
    const [m, t] = await Promise.all([market(id), trades(id)]);
    if (!m) return NextResponse.json({ error: "No such market" }, { status: 404 });
    return NextResponse.json({ market: m, trades: t }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Odds did not answer" }, { status: 502 });
  }
}
