import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { chainCatalogue, looksOf, sponsorOf, sundaysPlayed } from "@/lib/shop";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { sundayOf, weekOf } from "@/lib/tournament";

export const runtime = "nodejs";

/* The looks shop. GET ?pet=ID → the catalogue as the contract holds it (null before the shop's
   contract is live), the pet's looks, and the coming Sunday's sponsor. */
export async function GET(req: Request) {
  const pet = new URL(req.url).searchParams.get("pet");
  if (pet && !validPetId(pet)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // a coarse cap: each call is several chain views and store reads
  try {
    await rateLimit("shop-get", callerIp(req), 300, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  // the coming Sunday: this week's until its 10:00 start, then next week's
  const now = new Date();
  const thisSunday = sundayOf(now);
  const sundayAt = thisSunday > now.getTime() ? thisSunday : thisSunday + 7 * 86_400_000;
  const week = weekOf(new Date(sundayAt));
  try {
    const [catalogue, looks, sponsor, played] = await Promise.all([chainCatalogue(), pet ? looksOf(pet) : Promise.resolve(null), sponsorOf(week), pet ? sundaysPlayed(pet).catch(() => 0) : Promise.resolve(0)]);
    return NextResponse.json({ catalogue, looks, played, sunday: { week, at: sundayAt, sponsor } }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The shop is closed") }, { status: 502 });
  }
}
