import { NextResponse } from "next/server";
import { markets } from "@/lib/odds";

export const runtime = "nodejs";

/* Markets whose riddle was sealed before trading and is now revealed: the browser fetches each one's
   reveal (/api/odds/ID) and hashes it against the seal the contract holds. */
export async function GET() {
  try {
    const ms = await markets(false);
    const done = ms.filter((m) => m.status === "resolved" && m.sealed && (m.kind.kind === "riddle" || m.kind.kind === "duel")).slice(0, 8);
    return NextResponse.json({ markets: done.map((m) => ({ id: m.id, kind: m.kind.kind, question: m.question, sealed_hash: m.sealed_hash ?? null })) }, { headers: { "Cache-Control": "public, max-age=30" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Kibble Odds is out of reach" }, { status: 502 });
  }
}
