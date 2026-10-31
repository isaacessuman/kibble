import { NextResponse } from "next/server";
import { allListings, bookOf, marketStats, offersFor, statOffers, matches } from "@/lib/market";
import { split } from "@/lib/market-math";
import { getPetView, near as nearRpc, PETS } from "@/lib/near";
import { validPetId } from "@/lib/ratelimit";
import { ratingOf } from "@/lib/elo";

export const runtime = "nodejs";

/* GET /api/market/pet/ID[?price=yocto] → one pet's market: book value, listing, open offers, the stat offers
   it matches, and the split a sale at `price` (or its listing price) would make. Public. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const [ls, offers, wanted, stats, hold, r] = await Promise.all([allListings(), offersFor(id), statOffers(), marketStats(), (nearRpc().view(PETS, "market_hold_of", { pet_id: id }) as Promise<string | null>).catch(() => null), ratingOf(id)]);
  // a pet held for an open Odds market can't change hands until the hold ends (ns timestamp)
  const heldUntil = hold && BigInt(hold) / 1_000_000n > BigInt(Date.now()) ? Number(BigInt(hold) / 1_000_000n) : null;
  const listing = ls.find((l) => l.pet_id === id) ?? null;
  const book = bookOf(pet as typeof pet & { savings?: string });
  const asked = new URL(req.url).searchParams.get("price");
  const price = asked && /^\d{1,40}$/.test(asked) ? BigInt(asked) : listing ? BigInt(listing.price) : null;
  const s = price !== null ? split(price, book, stats?.config) : null;
  return NextResponse.json(
    {
      pet: id, live: stats !== null, book: book.toString(), listing, offers, heldUntil,
      // skill rating (lib/elo.ts): the same as GET /api/pet/ID/rating
      rating: { rating: r.rating, rank: r.rank, form: r.form, streak: r.streak, change7d: r.change7d, games: r.games, wins: r.wins, losses: r.losses, draws: r.draws },
      statOffers: wanted.filter((o) => "Match" in o.target && matches(o.target.Match, pet)),
      quote: s && price !== null ? { price: price.toString(), fee: s.fee.toString(), toBowl: s.bowl.toString(), toSeller: s.seller.toString() } : null,
    },
    { headers: { "cache-control": "public, max-age=15", "Netlify-Vary": "query=price" } },
  );
}
