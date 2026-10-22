import { NextResponse } from "next/server";
import { findPets, getPetView } from "@/lib/near";
import { withOwners } from "@/lib/live";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET ?q=name-or-number → { pets } : up to eight pets whose name starts with q, or the pet with that number. */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 24);
  if (q.length < 1) return NextResponse.json({ pets: [] });
  try {
    await rateLimit("find", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    if (validPetId(q)) {
      const v = await getPetView(q);
      return NextResponse.json({ pets: v ? await withOwners([v]) : [] });
    }
    if (!/^[A-Za-z0-9 '\-]+$/.test(q)) return NextResponse.json({ pets: [] });
    return NextResponse.json({ pets: await withOwners(await findPets(q, 8)) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Search failed" }, { status: 502 });
  }
}
