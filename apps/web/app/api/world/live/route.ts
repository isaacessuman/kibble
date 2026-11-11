import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { withOwners } from "@/lib/live";
import { getPetView } from "@/lib/near";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { joinLive, liveOn, reportPlayer } from "@/lib/world/live-server";

export const runtime = "nodejs";

const ACCOUNT = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

/* POST {action: "join", token, petId} → a LiveKit token for this pet's owner. POST {action: "report", token, petId, target} → reports
   another player by account. Both need the owner's token for a pet: nobody without a pet can be heard, or report anyone. */
export async function POST(req: Request) {
  if (!liveOn()) return NextResponse.json({ error: "Going online isn't switched on yet" }, { status: 503 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: string; token?: string; petId?: string; target?: string };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try { await rateLimit("live-ip", callerIp(req), 40, 60 * 60 * 1000, "Slow down a little."); } catch (e) { return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 }); }
  let account: string;
  try { account = (await requireOwner(body.token, petId)).accountId; } catch (e) { return NextResponse.json({ error: publicError(e, "Only this pet's owner can go online with it") }, { status: 403 }); }
  try {
    if (body.action === "join") {
      await rateLimit("live-join", account, 20, 60 * 60 * 1000, "Too many joins. Try again in a while.");
      const view = await getPetView(petId);
      if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
      const [pet] = await withOwners([view]);
      return NextResponse.json(await joinLive(account, pet), { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action === "report") {
      const target = String(body.target ?? "");
      if (target.length > 64 || !ACCOUNT.test(target) || target === account) return NextResponse.json({ error: "Bad player" }, { status: 400 });
      await rateLimit("live-report", account, 10, 60 * 60 * 1000, "That's a lot of reports for one hour.");
      await reportPlayer(account, target);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Couldn't go online. Try again in a moment.") }, { status: 409 });
  }
}
