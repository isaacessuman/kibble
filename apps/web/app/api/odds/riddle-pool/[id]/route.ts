import { NextResponse } from "next/server";
import { getDoc } from "@/lib/db";
import { riddleDrawOf } from "@/lib/odds";
import { reveal, type PoolSet } from "@/lib/riddle-pool";
import { leaf, merkleRoot } from "@/lib/riddle-pool-math";

export const runtime = "nodejs";

/* GET → the riddle pools a market opened on (upgrade 14), public from the open, with the chain's draw
   once made. Anyone can rebuild each root from the riddles here (lib/riddle-pool-math.ts) and compare
   it with the one the contract holds; the draw then says which riddle each slot got. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad market id" }, { status: 400 });
  const chain = await riddleDrawOf(id).catch(() => null);
  if (!chain) return NextResponse.json({ error: "This market wasn't opened on a riddle pool" }, { status: 404 });
  // a riddle market keeps its pools under its id; a Sunday under its week (lib/tournament.ts)
  const set = (await getDoc<PoolSet>(`odds-riddle-pools-${id}`).catch(() => null))
    ?? (await findSunday(chain.pools.roots));
  const pools = set?.lists.map((l) => l.map(reveal)) ?? null;
  const rebuilt = pools?.map((l) => merkleRoot(l.map(leaf))) ?? null;
  return NextResponse.json({ chain, pools, roots_match: rebuilt ? rebuilt.join() === chain.pools.roots.join() : null, leaf: "sha256(0x00 ‖ riddle3 preimage, empty salt)", node: "sha256(0x01 ‖ left ‖ right), an odd last node carried up" }, { headers: { "Cache-Control": "no-store" } });
}

async function findSunday(roots: string[]): Promise<PoolSet | null> {
  const { listPrefix } = await import("@/lib/db");
  const rows = await listPrefix<PoolSet>("misc-tournament-pools-", 20).catch(() => [] as Array<{ key: string; data: PoolSet }>);
  return rows.map((r) => r.data).find((s) => s?.commit?.roots.join() === roots.join()) ?? null;
}
