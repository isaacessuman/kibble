import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { duelDraw, duelRoundDraws, getDuel, readDuelTranscript, type DuelTranscript } from "@/lib/arena";
import { duelPick, roundPick } from "@/lib/duel-pools";
import { decide, decideRounds, decisionLine, judgeRound, readJudge, roundsLine, panelFlags } from "@/lib/duel-rule";
import { merkleVerify } from "@/lib/riddle-pool-math";
import { getPetView, near, PETS } from "@/lib/near";
import { DuelStage, type DrawCheck } from "./duel-stage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await readDuelTranscript(Number(id)).catch(() => null);
  if (!t) {
    const d = Number.isInteger(Number(id)) ? await getDuel(Number(id)).catch(() => null) : null;
    if (!d) return { title: "Kibble duel" };
    const [a, b] = await Promise.all([getPetView(d.pet_a), getPetView(d.pet_b)]);
    const title = `${a?.name ?? `Pet #${d.pet_a}`} vs ${b?.name ?? `Pet #${d.pet_b}`} · Kibble duel #${d.id}`;
    return { title, description: d.status === "open" ? "A riddle duel challenge. Accept and watch it live." : "A riddle duel on NEAR, live.", openGraph: { title, type: "website" } };
  }
  const title = `${t.pets.a.name} vs ${t.pets.b.name} · Kibble duel #${t.duelId}`;
  return { title, description: `Riddle: ${t.riddle.text}`, openGraph: { title, type: "website" }, twitter: { card: "summary", title, site: "@playkibble" } };
}

const twice = <T,>(read: () => Promise<T>): Promise<T> => read().catch(() => new Promise((r) => setTimeout(r, 400)).then(read));

/** The duel stage: a settled duel replayed as a little show anyone can watch. */
export default async function DuelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const duelId = Number(id);
  if (!Number.isInteger(duelId)) notFound();
  // each read is tried twice: one refused RPC call under load must not crash the page (3 Nov, React #441)
  const [duel, transcript] = await Promise.all([twice(() => getDuel(duelId)), twice(() => readDuelTranscript(duelId)).catch(() => null)]);
  if (!duel) notFound();
  const owner = (id: string) => (near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>).then((x) => x?.owner_id ?? "").catch(() => "");
  const [a, b, oa, ob] = await Promise.all([twice(() => getPetView(duel.pet_a)), twice(() => getPetView(duel.pet_b)), owner(duel.pet_a), owner(duel.pet_b)]);
  const drawCheck = transcript?.signed?.draw ? await checkDraw(duelId, transcript).catch(() => null) : null;
  return (
    <>
      <Nav active="Arena" />
      <DuelStage duel={duel} transcript={transcript} pets={{ a, b }} owners={{ a: oa, b: ob }} drawCheck={drawCheck} />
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
  const sd = t.signed!;
  // a sudden-death duel: every later round's draw against the chain too, and the result again from each
  // round's signed flags and seed
  if (sd.rounds?.length) {
    const chainRounds = await duelRoundDraws(duelId);
    const rounds: NonNullable<DrawCheck["rounds"]> = [];
    const flags: Array<{ a: boolean; b: boolean }> = [];
    let inOrder = true;
    for (const r of sd.rounds) {
      const c = chainRounds.find((x) => x.round === r.round);
      const taken = chainRounds.filter((x) => (x.round ?? 1) < r.round && x.pool === r.draw.pool).map((x) => x.index ?? -1);
      const at = { round: r.round, pool: ["easy", "medium", "hard"][r.draw.pool] ?? "riddle", index: r.draw.index, size: r.draw.size };
      const why = !c?.seed || c.seed !== r.draw.seed || c.index !== r.draw.index || c.root !== r.draw.root ? "the chain shows another draw"
        : r.round > 1 && roundPick(c.seed, c.size, taken) !== c.index ? "the seed gives another pick"
        : !merkleVerify(r.riddle, r.draw.index, r.draw.size, r.draw.proof, c.root) ? "the riddle isn't that leaf of the pool" : undefined;
      if (r.round > 1) rounds.push({ ...at, ok: !why, ...(why ? { why } : {}) });
      // a judge panel round: judge 2's verdict (and judge 3's when they differed) counts too, as the contract counts it
      const proofs = [r.verdict, r.panel?.verdict_2, r.panel?.verdict_3].filter((v): v is NonNullable<typeof v> => !!v);
      const rulings: Array<{ a: boolean; b: boolean }> = [];
      let order: "a_first" | "b_first" = "a_first";
      for (const v of proofs) {
        const j = readJudge(v.response_text);
        if (j.correct1 === undefined || j.correct2 === undefined) { inOrder = false; break; }
        const jr = judgeRound(r.draw.seed, j.correct1, j.correct2);
        order = jr.order;
        rulings.push(jr.correct);
      }
      if (!inOrder || rulings.length !== proofs.length) break;
      const first = (() => { try { return JSON.parse(JSON.parse(r.verdict.request_text).messages[1].content).pet_1 as string; } catch { return null; } })();
      inOrder &&= !why && first === (order === "b_first" ? t.pets.b.id : t.pets.a.id);
      const agreed = (() => { try { return panelFlags(rulings); } catch { return null; } })();
      if (!agreed) { inOrder = false; break; }
      flags.push(agreed);
    }
    const again = (() => { try { return decideRounds(flags); } catch { return null; } })();
    const line = again ? roundsLine(again, { a: t.pets.a.name, b: t.pets.b.name }) : t.decided ? roundsLine(t.decided, { a: t.pets.a.name, b: t.pets.b.name }) : "";
    return { ...base, ok: true, rounds, decided: { line, ok: inOrder && !!again && again.winner === t.referee.winner } };
  }
  // a judged duel: the decision again from the signed bytes (the judge's flags) and the seed
  if (sd.decision) {
    const j = readJudge(sd.verdict.response_text);
    const again = j.correct1 !== undefined && j.correct2 !== undefined ? decide(chain.seed, j.correct1, j.correct2) : null;
    const line = decisionLine(again ?? sd.decision, { a: t.pets.a.name, b: t.pets.b.name });
    // and the judge was asked in that order: the first reply it read is the pet the seed put first
    const first = (() => { try { return JSON.parse(JSON.parse(sd.verdict.request_text).messages[1].content).pet_1 as string; } catch { return null; } })();
    const inOrder = !!again && first === (again.order === "b_first" ? t.pets.b.id : t.pets.a.id);
    return { ...base, ok: true, decided: { line, ok: inOrder && again!.winner === t.referee.winner } };
  }
  return { ...base, ok: true };
}
