import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { getDuel, readDuelTranscript } from "@/lib/arena";
import { DuelStage } from "./duel-stage";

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
  return (
    <>
      <Nav active="Arena" />
      <DuelStage duel={duel} transcript={transcript} />
    </>
  );
}
