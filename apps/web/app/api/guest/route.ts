import { NextResponse } from "next/server";
import { adoptAsGuest } from "@/lib/guest";
import { challengeNewcomer } from "@/lib/arena";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
// account + mint + the welcome challenge can take a while; a timeout mid-way is handled by the code check in lib/guest.ts
export const maxDuration = 60;

/* A free sponsored pet needs a single-use adoption code (lib/guest.ts adoptCodes). The code is the
   limit, so people on one network (or AI agents in one cloud) aren't blocked by an address rule;
   everyone else adopts with their own wallet or with Telegram Stars. */

/** POST { nick, name, petsKey, arenaKey, code, ownerToken? } → { accountId, pet, createTx, mintTx } */
export async function POST(req: Request) {
  let body: { nick?: string; name?: string; petsKey?: string; arenaKey?: string; code?: string; ownerToken?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 24) return NextResponse.json({ error: "Name must be 2 to 24 characters" }, { status: 400 });
  try {
    // per code (a wrong code tries 10 times an hour) and loosely per address, so a venue on one network isn't locked out
    await rateLimit(`guest:${String(body.code ?? "").trim().toUpperCase().slice(0, 40) || "none"}`, "code", 10, 60 * 60 * 1000);
    await rateLimit("guest", callerIp(req), 60, 60 * 60 * 1000);
    const result = await adoptAsGuest({
      nick: String(body.nick ?? ""),
      name,
      petsKey: String(body.petsKey ?? ""),
      arenaKey: String(body.arenaKey ?? ""),
      code: String(body.code ?? ""),
      ownerToken: typeof body.ownerToken === "string" ? body.ownerToken : undefined,
    });
    // Judge challenges every newcomer; the arena then has something waiting for the new owner
    const challenge = await challengeNewcomer(result.pet.id).catch(() => null);
    return NextResponse.json({ ...result, challenge });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /^Press Adopt again/.test(message) ? 409 : /adoption code|already has its free pet/.test(message) ? 403 : /sponsored pets have|Slow down|Too many/.test(message) ? 429 : /taken|Nickname|format|paused|Name/.test(message) ? 400 : 500;
    // a 500 is ours (a key, a node, a timeout): its words stay in the log, not on the page
    if (status === 500) console.error("guest adoption", message);
    if (status === 500 && /store is unavailable|aborted due to timeout|TimeoutError/.test(message)) return NextResponse.json({ error: "Free pets are paused for a moment. Try again shortly, or adopt with a NEAR wallet meanwhile." }, { status: 503 });
    return NextResponse.json({ error: status === 500 ? "Something went wrong on our side. Try again in a minute; if it keeps failing, ask in @PlayKibbleBot." : message }, { status });
  }
}
