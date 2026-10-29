import { NextResponse } from "next/server";
import { near, ARENA } from "@/lib/near";
import { duelPools, reveal } from "@/lib/duel-pools";

export const runtime = "nodejs";

/* GET → the arena's three duel riddle pools in full (easy, medium, hard: content/riddles.json, id order,
   salt ""), the roots rebuilt from them, and the pools the arena has locked on chain (set_riddle_pools),
   so anyone can check they are the same. A duel's riddle is then the leaf at the index its draw gave
   (GET with ?duel=<id>: that duel's draw and riddle). */
export async function GET(req: Request) {
  const p = duelPools();
  const chain = (await near().view(ARENA, "riddle_pools", {}).catch(() => null)) as { version: number | null; active: { roots: string[]; sizes: number[] } | null; pending: { roots: string[] } | null; pending_at: string | null } | null;
  const duelId = new URL(req.url).searchParams.get("duel");
  let duel: unknown = undefined;
  if (duelId !== null) {
    if (!/^\d{1,12}$/.test(duelId)) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
    const d = (await near().view(ARENA, "duel_draw", { duel_id: Number(duelId) }).catch(() => null)) as { pool: number; index: number | null } | null;
    duel = d ? { ...d, riddle: d.index !== null ? reveal(p.lists[d.pool][d.index]) : null } : null;
  }
  return NextResponse.json(
    {
      pools: p.lists.map((l, i) => ({ name: ["easy", "medium", "hard"][i], root: p.roots[i], size: p.sizes[i], riddles: l.map(reveal) })),
      chain,
      roots_match: chain?.active ? chain.active.roots.join() === p.roots.join() && chain.active.sizes.join() === p.sizes.join() : null,
      leaf: "sha256(0x00 ‖ riddle3 preimage, empty salt)",
      node: "sha256(0x01 ‖ left ‖ right), an odd last node carried up",
      pick: "u64 big-endian of sha256(seed ‖ u32 0 ‖ u32 0)[0..8] mod pool size",
      ...(duel !== undefined ? { duel } : {}),
    },
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}
