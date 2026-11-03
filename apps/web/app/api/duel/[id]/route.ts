import { NextResponse } from "next/server";
import { getDuel, readDuelTranscript } from "@/lib/arena";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const raw = (await params).id;
  if (!/^\d{1,10}$/.test(raw)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  const id = Number(raw);
  try {
    const [duel, transcript] = await Promise.all([getDuel(id), readDuelTranscript(id)]);
    if (!duel) return NextResponse.json({ error: "No such duel" }, { status: 404 });
    return NextResponse.json({ duel, transcript });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The arena did not answer" }, { status: 502 });
  }
}
