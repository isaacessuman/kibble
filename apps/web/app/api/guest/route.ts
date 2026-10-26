import { NextResponse } from "next/server";
import { adoptAsGuest } from "@/lib/guest";
import { challengeNewcomer } from "@/lib/arena";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Free adoption is for judges: one sponsored pet per single-use judge code (lib/guest.ts judgeCodes).
   The code is the limit, so judges on one network (or AI judges in one cloud) aren't blocked by an
   address rule; everyone else adopts with their own wallet or with Telegram Stars. */

/** POST { nick, name, petsKey, arenaKey, code } → { accountId, pet, createTx, mintTx } */
export async function POST(req: Request) {
  let body: { nick?: string; name?: string; petsKey?: string; arenaKey?: string; code?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 24) return NextResponse.json({ error: "Name must be 2 to 24 characters" }, { status: 400 });
  try {
    await rateLimit("guest", callerIp(req), 10, 60 * 60 * 1000);
    const result = await adoptAsGuest({
      nick: String(body.nick ?? ""),
      name,
      petsKey: String(body.petsKey ?? ""),
      arenaKey: String(body.arenaKey ?? ""),
      code: String(body.code ?? ""),
    });
    // Judge challenges every newcomer; the arena then has something waiting for the new owner
    const challenge = await challengeNewcomer(result.pet.id).catch(() => null);
    return NextResponse.json({ ...result, challenge });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /judge code/.test(message) ? 403 : /sponsored pets have|Slow down|Too many/.test(message) ? 429 : /taken|Nickname|format|paused|Name/.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
