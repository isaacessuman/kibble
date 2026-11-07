import { NextResponse } from "next/server";
import { near, ARENA } from "@/lib/near";
import { reveal } from "@/lib/duel-pools";
import { poolForRoot } from "@/lib/duel-pool-versions";

export const runtime = "nodejs";

/* GET → the arena's duel riddle pools in full, the roots rebuilt from them, and the pools the arena has
   locked on chain, so anyone can check they are the same. Version 1 is content/riddles.json; later
   versions are the checked bank as the server proposed it (lib/duel-pool-versions.ts), each kept by root.
   ?root=<hex>: the one pool with that root (any version, e.g. the one a duel pinned).
   ?duel=<id>: that duel's draw and the riddle it got.
   ?pending=1: the waiting proposal's pools instead of the ones in force. */
type Chain = { version: number | null; active: { roots: string[]; sizes: number[] } | null; pending_version: number | null; pending: { roots: string[]; sizes: number[] } | null; pending_at: string | null } | null;
const NAMES = ["easy", "medium", "hard", "estimate"];
// Netlify's CDN keys a cached response by path only unless told to vary by the query: without this, every
// ?root= got whichever pool was asked for first (caught by pnpm verify, 30 Oct)
const CACHE = (seconds: number) => ({ "Cache-Control": `public, max-age=${seconds}`, "Netlify-Vary": "query=root|duel|pending" });
const META = { leaf: "sha256(0x00 ‖ riddle3 preimage, empty salt)", node: "sha256(0x01 ‖ left ‖ right), an odd last node carried up", pick: "u64 big-endian of sha256(seed ‖ u32 0 ‖ u32 0)[0..8] mod pool size" };

export async function GET(req: Request) {
  const url = new URL(req.url);
  const root = url.searchParams.get("root");
  if (root !== null) {
    if (!/^[0-9a-f]{64}$/.test(root)) return NextResponse.json({ error: "Bad root" }, { status: 400 });
    const p = await poolForRoot(root);
    if (!p) return NextResponse.json({ error: "No pool with that root on this server" }, { status: 404 });
    return NextResponse.json({ root, name: NAMES[p.difficulty - 1], size: p.riddles.length, riddles: p.riddles.map(reveal), ...META }, { headers: CACHE(300) });
  }
  const chain = (await near().view(ARENA, "riddle_pools", {}).catch(() => null)) as Chain;
  const which = url.searchParams.get("pending") ? chain?.pending : chain?.active;
  const pools = which ? await Promise.all(which.roots.map(async (r, i) => { const p = await poolForRoot(r); return { name: NAMES[i], root: r, size: which.sizes[i], riddles: p ? p.riddles.map(reveal) : null }; })) : [];
  const duelId = url.searchParams.get("duel");
  let duel: unknown = undefined;
  if (duelId !== null) {
    if (!/^\d{1,12}$/.test(duelId)) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
    const d = (await near().view(ARENA, "duel_draw", { duel_id: Number(duelId) }).catch(() => null)) as { pool: number; root: string; index: number | null } | null;
    const p = d ? await poolForRoot(d.root) : null;
    duel = d ? { ...d, riddle: d.index !== null && p ? reveal(p.riddles[d.index]) : null } : null;
  }
  return NextResponse.json(
    { version: url.searchParams.get("pending") ? chain?.pending_version ?? null : chain?.version ?? null, pools, chain, all_published: pools.length > 0 && pools.every((p) => p.riddles !== null), ...META, ...(duel !== undefined ? { duel } : {}) },
    { headers: CACHE(60) },
  );
}
