import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { duelDraw, getDuel, readDuelTranscript, type DuelTranscript } from "@/lib/arena";
import { duelPick } from "@/lib/duel-pools";
import { merkleVerify } from "@/lib/riddle-pool-math";
import { getPetView } from "@/lib/near";
import { DuelStage, type DrawCheck } from "./duel-stage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await readDuelTranscript(Number(id));
  if (!t) return { title: "Kibble duel" };
  const title = `${t.pets.a.name} vs ${t.pets.b.name} · Kibble duel #${t.duelId}`;
  return { title, description: `Riddle: ${t.riddle.text}`, openGraph: { title, type: "website" }, twitter: { card: "summary", title, site: "@playkibble" } };
}

/** The duel stage: a settled duel replayed as a little show anyone can watch. */
export default async function DuelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const duelId = Number(id);
  if (!Number.isInteger(duelId)) notFound();
  const [duel, transcript] = await Promise.all([getDuel(duelId), readDuelTranscript(duelId)]);
  if (!duel) notFound();
  const [a, b] = transcript ? [null, null] : await Promise.all([getPetView(duel.pet_a), getPetView(duel.pet_b)]);
  const drawCheck = transcript?.signed?.draw ? await checkDraw(duelId, transcript).catch(() => null) : null;
  return (
    <>
      <Nav active="Arena" />
      <DuelStage duel={duel} transcript={transcript} names={{ a: a?.name ?? duel.pet_a, b: b?.name ?? duel.pet_b }} drawCheck={drawCheck} />
    </>
  );
}

/** A drawn duel's riddle against the chain: the arena's draw (seed, index, pool root) as it is now, the
    pick recomputed from the seed, and the riddle's Merkle proof against the pinned root. */
async function checkDraw(duelId: number, t: DuelTranscript): Promise<DrawCheck> {
  const d = t.signed!.draw!;
  const chain = await duelDraw(duelId);
  const pool = ["easy", "medium", "hard"][d.pool] ?? "riddle";
  const base = { pool, index: d.index, size: d.size, seed: d.seed };
  if (!chain?.seed || chain.seed !== d.seed || chain.index !== d.index || chain.root !== d.root) return { ...base, ok: false, why: "the chain shows another draw" };
  if (duelPick(chain.seed, chain.size) !== chain.index) return { ...base, ok: false, why: "the seed gives another pick" };
  if (!merkleVerify(t.signed!.riddle, d.index, d.size, d.proof, chain.root)) return { ...base, ok: false, why: "the riddle isn't that leaf of the pool" };
  return { ...base, ok: true };
}
