import { NextResponse } from "next/server";
import { PETS, getPetView, near } from "@/lib/near";
import { syncEvents } from "@/lib/store";
import { maybeDream } from "@/lib/brain";

export const runtime = "nodejs";

/** GET → the pet's diary, after noticing anything new on chain. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const view = await getPetView(id);
  if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const token = (await near().view(PETS, "nft_token", { token_id: id })) as { owner_id?: string } | null;
  let m = await syncEvents(id, view, token?.owner_id ?? "");
  if (await maybeDream(view).catch(() => false)) m = await syncEvents(id, view, token?.owner_id ?? "");
  return NextResponse.json({ events: m.events.slice().reverse(), summary: m.summary, ownerName: m.ownerName ?? null });
}
