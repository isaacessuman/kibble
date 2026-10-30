import { NextResponse } from "next/server";
import { PETS, getPetView, near } from "@/lib/near";
import { syncEvents } from "@/lib/store";
import { maybeDream } from "@/lib/brain";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET → the pet's diary, after noticing anything new on chain. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // anyone can open a diary, and opening an asleep pet's may start its (uncharged) dream: a model call
  try {
    await rateLimit("diary", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const view = await getPetView(id);
  if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const token = (await near().view(PETS, "nft_token", { token_id: id })) as { owner_id?: string } | null;
  let m = await syncEvents(id, view, token?.owner_id ?? "");
  if (await maybeDream(view).catch(() => false)) m = await syncEvents(id, view, token?.owner_id ?? "");
  return NextResponse.json({ events: m.events.slice().reverse(), summary: m.summary, ownerName: m.ownerName ?? null });
}
