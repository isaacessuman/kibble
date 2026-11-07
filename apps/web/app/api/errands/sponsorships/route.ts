import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { validPetId } from "@/lib/ratelimit";
import { sponsorshipsOf } from "@/lib/hired";

export const runtime = "nodejs";

/** GET ?pet=ID[&poster=account] → the meal sponsorships of a pet, plus the poster's own. Public: all on chain. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const pet = u.searchParams.get("pet") ?? "";
  const poster = u.searchParams.get("poster") ?? undefined;
  if (!validPetId(pet)) return NextResponse.json({ error: "pet is required" }, { status: 400 });
  if (poster && !/^[a-z0-9._-]{2,64}$/.test(poster)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  try {
    return NextResponse.json({ sponsorships: await sponsorshipsOf(pet, poster) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Could not read") }, { status: 502 });
  }
}
