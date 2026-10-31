import { NextResponse } from "next/server";
import { allListings, bookOf, marketStats, offersFor, statOffers, matches } from "@/lib/market";
import { split } from "@/lib/market-math";
import { getPetView } from "@/lib/near";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/market/pet/ID[?price=yocto] → one pet's market: book value, listing, open offers, the stat offers
   it matches, and the split a sale at `price` (or its listing price) would make. Public. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const [ls, offers, wanted, stats] = await Promise.all([allListings(), offersFor(id), statOffers(), marketStats()]);
  const listing = ls.find((l) => l.pet_id === id) ?? null;
  const book = bookOf(pet as typeof pet & { savings?: string });
  const asked = new URL(req.url).searchParams.get("price");
  const price = asked && /^\d{1,40}$/.test(asked) ? BigInt(asked) : listing ? BigInt(listing.price) : null;
  const s = price !== null ? split(price, book, stats?.config) : null;
  return NextResponse.json(
    {
      pet: id, live: stats !== null, book: book.toString(), listing, offers,
      statOffers: wanted.filter((o) => "Match" in o.target && matches(o.target.Match, pet)),
      quote: s && price !== null ? { price: price.toString(), fee: s.fee.toString(), toBowl: s.bowl.toString(), toSeller: s.seller.toString() } : null,
    },
    { headers: { "cache-control": "public, max-age=15" } },
  );
}
