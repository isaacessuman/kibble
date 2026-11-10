import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { beginStory, claimLamps, storyBeat } from "@/lib/world/story-server";

export const runtime = "nodejs";
export const maxDuration = 60;

/* Kibble Isles. POST {action: "begin", petId} notes when a pet set out (anyone may: the earliest note stands, and it only ever
   opens the reward's time gate). POST {action: "beat", token, petId, chapter} is the pet's own line at a chapter's end.
   POST {action: "claim", token, petId} writes the reward onto the pet. Beat and claim are for the pet's owner. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: string; token?: string; petId?: string; chapter?: number };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try { await rateLimit("isles", callerIp(req), 60, 60 * 60 * 1000, "Slow down a little."); } catch (e) { return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 }); }
  if (body.action === "begin") { await beginStory(petId); return NextResponse.json({ ok: true }); }
  if (body.action !== "beat" && body.action !== "claim") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  let accountId: string;
  try { accountId = (await requireOwner(body.token, petId)).accountId; } catch (e) { return NextResponse.json({ error: publicError(e, "Only this pet's owner can do that") }, { status: 403 }); }
  try {
    if (body.action === "beat") return NextResponse.json({ text: await storyBeat(petId, Number(body.chapter), accountId) });
    return NextResponse.json(await claimLamps(petId, accountId));
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "That didn't work. Try again in a moment.") }, { status: 409 });
  }
}
