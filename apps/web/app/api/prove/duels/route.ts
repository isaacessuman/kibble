import { NextResponse } from "next/server";
import { duelsForPet, recentDuelTranscripts, type Duel } from "@/lib/arena";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Duels to prove: a pet's recent settled duels (?pet=ID), or the newest settled duels. Each opens its
   proof page (/duel/ID/proof), where the browser checks every signature itself. */
export async function GET(req: Request) {
  const pet = new URL(req.url).searchParams.get("pet");
  try {
    if (pet) {
      if (!validPetId(pet)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
      const ds = await duelsForPet(pet);
      return NextResponse.json({ duels: ds.filter((d: Duel) => d.status === "settled").slice(0, 8).map((d: Duel) => ({ id: String(d.id), a: d.pet_a, b: d.pet_b, winner: (d as Duel & { winner?: string | null }).winner ?? null })) });
    }
    const ts = await recentDuelTranscripts(8);
    return NextResponse.json({ duels: ts.map((t) => ({ id: String(t.duelId), a: t.pets?.a?.name ?? t.pets?.a?.id, b: t.pets?.b?.name ?? t.pets?.b?.id, winner: t.referee?.winner ?? null, at: t.settledAt })) }, { headers: { "Cache-Control": "public, max-age=30" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The arena is out of reach" }, { status: 502 });
  }
}
