import { NextResponse } from "next/server";
import { book, jarOf, savingsRate } from "@/lib/savings";
import { validPetId } from "@/lib/ratelimit";
import { getPetView } from "@/lib/near";
import { publicError } from "@/lib/public-error";

export const runtime = "nodejs";

/* The savings jar for the pet page: the pet's jar, the yearly rate (measured from the last week of
   cycles, or the 5% estimate), and whether a payout is on its way. { available: false } on a
   contract without savings. Saving and withdrawing happen in the owner's wallet, not here. */

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    if (!(await getPetView(id))) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    const [jar, b, rate] = await Promise.all([jarOf(id), book(), savingsRate()]);
    if (!jar || !b) return NextResponse.json({ available: false });
    const mine = b.cycle?.payouts.find((p) => p[0] === id);
    return NextResponse.json({ available: true, jar, rate: rate.rate, measured: rate.measured, pool: b.pool, payout: mine ? { yield: mine[1], returned: mine[2] } : null });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The jar did not answer") }, { status: 502 });
  }
}
