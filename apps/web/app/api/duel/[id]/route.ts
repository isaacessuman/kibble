import { NextResponse } from "next/server";
import { getDuel, readDuelTranscript } from "@/lib/arena";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const [duel, transcript] = await Promise.all([getDuel(id), Promise.resolve(readDuelTranscript(id))]);
  if (!duel) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  return NextResponse.json({ duel, transcript });
}
