import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { PETS, getPetView, near } from "@/lib/near";
import { syncEvents, memoryForOwner } from "@/lib/store";
import { maybeDream } from "@/lib/brain";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { requireOwner } from "@/lib/auth";

export const runtime = "nodejs";

/** GET → the pet's diary, after noticing anything new on chain. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // anyone can open a diary, and opening an asleep pet's may start its (uncharged) dream: a model call
  try {
    await rateLimit("diary", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  let m: Awaited<ReturnType<typeof syncEvents>>;
  try {
    const view = await getPetView(id);
    if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    const token = (await near().view(PETS, "nft_token", { token_id: id })) as { owner_id?: string } | null;
    m = await syncEvents(id, view, token?.owner_id ?? "");
    if (await maybeDream(view).catch(() => false)) m = await syncEvents(id, view, token?.owner_id ?? "");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "The diary is out of reach" }, { status: 502 });
  }
  // the summary is drawn from the owner's private chats and the owner's name is theirs: both only for the
  // owner (Authorization: Bearer <owner token>); everyone else sees the diary of events (1 Nov scan)
  const owner = await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id).then((s) => s.accountId, () => null);
  // read as this owner may see it: if the sync above gave up on a busy lease, the old owner's summary is sealed here
  const summary = owner ? ((await memoryForOwner(id, owner).catch(() => null))?.summary ?? "") : "";
  return NextResponse.json({ events: m.events.slice().reverse(), summary }, { headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}
