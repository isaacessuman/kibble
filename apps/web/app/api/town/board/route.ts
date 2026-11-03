import { NextResponse } from "next/server";
import { getDuel, jobsByStatus, openDuels, recentDuelTranscripts } from "@/lib/arena";
import { allListings } from "@/lib/market";
import { getLeaderboard, near, PETS } from "@/lib/near";
import { getDoc } from "@/lib/db";
import { fountainOf } from "@/lib/fountain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* The town's notice board, read live from the two contracts: who needs the fountain, open duels,
   open jobs (the old board, kept for existing ones), pets for sale (market.kibble.near, and any left on the arena), the last settled duel, how many pets exist (so new arrivals can be
   noticed) and the latest wishes. */
export type Board = {
  fountain: { id: string; name: string; days: number } | null;
  duels: Array<{ id: number; a: string; b: string; stake: string; status: "open" | "accepted" }>;
  jobs: Array<{ id: number; kind: string; bounty: string; status: string }>;
  listings: Array<{ pet: string; price: string }>;
  settled: { duelId: number; winner: string | null; loser: string | null; pot: string; at: number } | null;
  total: number;
  wishes: Array<{ pet: string; name: string; text: string; at: number }>;
};

export async function GET() {
  const [pets, duels, open, assigned, sale, recent, total, wishes] = await Promise.all([
    getLeaderboard("oldest", 60).catch(() => []),
    openDuels().catch(() => []),
    jobsByStatus("open").catch(() => []),
    jobsByStatus("assigned").catch(() => []),
    allListings().catch(() => []),
    recentDuelTranscripts(1).catch(() => []),
    (near().view(PETS, "nft_total_supply", {}) as Promise<string>).catch(() => "0"),
    getDoc<{ items: Board["wishes"] }>("town-wishes").catch(() => null),
  ]);
  const asleep = fountainOf(pets);
  const t = recent[0];
  const stake = t ? (await getDuel(t.duelId).catch(() => null))?.stake ?? "0" : "0";
  const settled = t
    ? { duelId: t.duelId, winner: t.referee.winner === "draw" ? null : t.referee.winner === "a" ? t.pets.a.id : t.pets.b.id, loser: t.referee.winner === "draw" ? null : t.referee.winner === "a" ? t.pets.b.id : t.pets.a.id, pot: (BigInt(stake) * 2n).toString(), at: t.settledAt }
    : null;
  const board: Board = {
    fountain: asleep ? { id: asleep.id, name: asleep.name, days: Math.max(0, Math.floor((Date.now() - asleep.last_active_at / 1e6) / 86_400_000)) } : null,
    duels: duels.filter((d) => d.status === "open" || d.status === "accepted").map((d) => ({ id: d.id, a: d.pet_a, b: d.pet_b, stake: d.stake, status: d.status as "open" | "accepted" })),
    jobs: [...open, ...assigned].map((j) => ({ id: j.id, kind: j.kind, bounty: j.bounty, status: j.status })),
    listings: sale.map((l) => ({ pet: l.pet_id, price: l.price })),
    settled,
    total: Number(total),
    wishes: wishes?.items?.slice(-5) ?? [],
  };
  return NextResponse.json(board, { headers: { "cache-control": "no-store" } });
}
