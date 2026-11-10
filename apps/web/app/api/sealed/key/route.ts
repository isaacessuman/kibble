import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { getPetView } from "@/lib/near";
import { chainPrompts, chainWords } from "@/lib/brain";
import { sealedKeyFor } from "@/lib/sealed";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 60;

/* GET /api/sealed/key?pet=ID with the owner's token → the enclave key this pet's sealed chat encrypts to: the
   model its level thinks with (named on chain), and the public key and address of a machine serving it that
   passed every hardware check just now (lib/sealed.ts). The browser checks the address is that key's. */
export async function GET(req: Request) {
  const pet = new URL(req.url).searchParams.get("pet") ?? "";
  if (!validPetId(pet)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("sealed-key", callerIp(req), 60, 60 * 60 * 1000);
    await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), pet);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can use a sealed chat" }, { status: 403 });
  }
  const view = await getPetView(pet).catch(() => null);
  if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const { model } = chainWords(await chainPrompts(), view.level, view.personality_id);
  const key = await sealedKeyFor(model).catch(() => null);
  if (!key) return NextResponse.json({ error: "The enclave's key couldn't be checked just now. Try again in a minute." }, { status: 503 });
  return NextResponse.json(key, { headers: { "Cache-Control": "private, no-store" } });
}
