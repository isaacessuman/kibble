import { NextResponse } from "next/server";
import { validPetId } from "@/lib/ratelimit";
import { ARENA, PETS, near } from "@/lib/near";
import { ordersAvailable, ordersOf } from "@/lib/orders";

export const runtime = "nodejs";

/** GET → a pet's standing orders as the chain holds them (pets v18), the global pause, and its arena
    auto-accept rule. Public: the rules are on chain; signing them is the owner's wallet or guest key. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const available = await ordersAvailable();
  const [orders, paused, auto] = await Promise.all([
    available ? ordersOf(id) : Promise.resolve(null),
    available ? (near().view(PETS, "orders_paused", {}) as Promise<boolean>).catch(() => false) : Promise.resolve(false),
    (near().view(ARENA, "auto_accept_of", { pet_id: id }) as Promise<{ owner?: string; max_stake: string; max_level_gap: number; enabled: boolean } | null>).catch(() => null),
  ]);
  return NextResponse.json({ available, paused, orders, autoAccept: auto }, { headers: { "Cache-Control": "no-store" } });
}
