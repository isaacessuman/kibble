import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { setSpotlight, spotlightBlocker, spotlightOf } from "@/lib/spotlight";

export const runtime = "nodejs";

/* GET /api/pet/ID/spotlight → { on, blocker }: whether the pet is in the spotlight and, if it can't be,
   why (auto-accept off). POST { token, on } → the signed-in owner turns it on or off (lib/spotlight.ts). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const s = await spotlightOf(id);
  return NextResponse.json({ on: !!s?.on, blocker: s?.on ? await spotlightBlocker(id, s.owner) : null }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; on?: boolean };
  try {
    await rateLimit("spotlight", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let owner: string;
  try {
    owner = (await requireOwner(body.token, id)).accountId;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the pet's owner can do that" }, { status: 403 });
  }
  const on = body.on === true;
  // switching on needs auto-accept on chain (the arena accepts featured duels for the owner)
  const blocker = on ? await spotlightBlocker(id, owner) : null;
  if (blocker) return NextResponse.json({ error: blocker, on: false }, { status: 409 });
  await setSpotlight(id, owner, on);
  return NextResponse.json({ on });
}
