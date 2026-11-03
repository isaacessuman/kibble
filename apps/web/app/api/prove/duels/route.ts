import { NextResponse } from "next/server";
import { duelsForPet, recentDuelTranscripts, type Duel } from "@/lib/arena";
import { validPetId } from "@/lib/ratelimit";
import { livePets } from "@/lib/live";

export const runtime = "nodejs";

/* Duels to prove: a pet's recent settled duels (?pet=ID), or the newest settled duels. Each opens its
   proof page (/duel/ID/proof), where the browser checks every signature itself. */
// the edge cache keys on the path alone unless told otherwise: without this, ?pet=3 got the bare list
const HEADERS = { "Cache-Control": "public, max-age=30", "Netlify-Vary": "query=pet" };

export async function GET(req: Request) {
  const pet = new URL(req.url).searchParams.get("pet");
  try {
    if (pet !== null) {
      if (!validPetId(pet)) return NextResponse.json({ error: "Bad pet id" }, { status: 400, headers: HEADERS });
      const [ds, pets] = await Promise.all([duelsForPet(pet), livePets("oldest").catch(() => [])]);
      const name = (id: string) => pets.find((p) => p.id === id)?.name ?? `#${id}`;
      return NextResponse.json({ duels: ds.filter((d: Duel) => d.status === "settled").slice(0, 8).map((d: Duel) => ({ id: String(d.id), a: name(d.pet_a), b: name(d.pet_b), winner: d.winner ?? null })) }, { headers: HEADERS });
    }
    const ts = await recentDuelTranscripts(8);
    return NextResponse.json({ duels: ts.map((t) => ({ id: String(t.duelId), a: t.pets?.a?.name ?? t.pets?.a?.id, b: t.pets?.b?.name ?? t.pets?.b?.id, winner: t.referee?.winner ?? null, at: t.settledAt })) }, { headers: HEADERS });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The arena is out of reach" }, { status: 502 });
  }
}
