import { NextResponse } from "next/server";
import { challengeNewcomer } from "@/lib/arena";
import { getPetView } from "@/lib/near";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* A pet adopted with a wallet asks for its welcome: Judge's riddle duel. Only a pet born today
   gets one, once; the rate limits inside challengeNewcomer hold the rest. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("welcome", callerIp(req), 10, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const pet = await getPetView(id);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (pet.age_days > 0) return NextResponse.json({ challenge: null, reason: "Only pets born today are welcomed" });
  const challenge = await challengeNewcomer(id).catch(() => null);
  return NextResponse.json({ challenge });
}
