import { NextResponse } from "next/server";
import { getDoc } from "@/lib/db";
import { heldBond, market } from "@/lib/odds";
import { HELD_BONDS } from "@/lib/odds-ops";

export const runtime = "nodejs";

/* Flag bonds held on chain for the admin's ruling (odds contract: a flagged result the admin didn't
   settle in three days voids the market and holds the flagger's bond). The admin rules with rule_bond
   within 14 days, or the hourly job hands it back. All of it is public on chain; this gathers it. */
export async function GET() {
  const ids = (await getDoc<{ ids: string[] }>(HELD_BONDS).catch(() => null))?.ids ?? [];
  const rows = await Promise.all(ids.map(async (id) => {
    const h = await heldBond(id).catch(() => null);
    if (!h) return null;
    const [flagger, bond, at] = h;
    const m = await market(id).catch(() => null);
    const extra = await getDoc<{ reason: string; outcome: number | null; question: string }>(`misc-odds-bond-${id}`).catch(() => null);
    const heldAt = Number(BigInt(at) / 1_000_000n);
    return { id, flagger, bond, heldAt, releaseAt: heldAt + 14 * 86_400_000, question: m?.question ?? extra?.question ?? `Market ${id}`, reason: extra?.reason ?? "", disputed: extra?.outcome ?? null, outcomes: m?.outcomes ?? [] };
  }));
  return NextResponse.json({ bonds: rows.filter(Boolean) }, { headers: { "Cache-Control": "no-store" } });
}
