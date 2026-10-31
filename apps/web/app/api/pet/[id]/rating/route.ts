import { after, NextResponse } from "next/server";
import { eloReady, eloStale, ratingOf, refreshElo } from "@/lib/elo";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/pet/ID/rating → the pet's skill rating (lib/elo.ts): { rating, rank, form, streak, change7d } plus
   games, wins, losses and draws. 1200 with no rank before its first counted duel. Public: every game is on
   chain or in a published transcript. Refreshed hourly and after each duel; in the background when older. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const r = await ratingOf(id);
  if (await eloStale()) after(() => refreshElo().catch(() => undefined));
  return NextResponse.json(
    { pet: id, rating: r.rating, rank: r.rank, form: r.form, streak: r.streak, change7d: r.change7d, games: r.games, wins: r.wins, losses: r.losses, draws: r.draws },
    // no table yet: every pet reads 1200, and a cached copy would outlive the first build
    { headers: { "cache-control": (await eloReady()) ? "public, max-age=60" : "no-store" } },
  );
}
