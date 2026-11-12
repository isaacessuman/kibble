import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { duelDraw, duelRoundDraws, getDuel, poolSet, readDuelTranscript, recentDuelTranscripts, type DuelTranscript } from "@/lib/arena";
import { duelPick, pathPick, roundPick } from "@/lib/duel-pools";
import { decide, decideRounds, decisionLine, judgeRound, readJudge, roundsLine, panelFlags } from "@/lib/duel-rule";
import { merkleVerify } from "@/lib/riddle-pool-math";
import { closerOf, estimateLine, estimatePicks, guessOf } from "@/lib/estimate";
import { getPetView, near, PETS } from "@/lib/near";
import { DuelStage, type DrawCheck } from "./duel-stage";
import { readFilm } from "@/lib/fight-film";
import type { FilmView } from "@/components/fight-film";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // a duel that doesn't exist answers 404 here, before the page starts streaming (12 Nov: it said 200)
  if (!/^\d{1,9}$/.test(id)) notFound();
  const t = await readDuelTranscript(Number(id)).catch(() => null);
  if (!t) {
    const d = await getDuel(Number(id)).catch(() => undefined);
    if (d === null) notFound();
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
  if (!duel) {
    // the arena deletes a duel that is called off, turned down or expires: an id below the newest settled one
    // existed, so its link (a Telegram challenge, a shared page) says what happened instead of "not found"
    const newest = (await recentDuelTranscripts(1).catch(() => []))[0]?.duelId ?? 0;
    if (duelId > 0 && duelId < newest) return (
      <>
        <Nav active="Arena" />
        <main className="sp"><div className="sp-wrap" style={{ paddingTop: 32 }}>
          <section className="sp-card stack" style={{ gap: 10 }}>
            <span className="sp-label">Duel #{duelId}</span>
            <h1 className="display-lg" style={{ margin: 0 }}>This duel is no longer on the arena</h1>
            <p className="body" style={{ margin: 0 }}>The arena no longer holds this duel. Either it was called off, turned down or expired before it was played (any locked stake went back to its pet&apos;s bowl), or it was played more than 30 days ago and the arena has cleared its record.</p>
            <a className="kb-btn kb-btn--primary" href="/arena" style={{ alignSelf: "flex-start" }}>Find another duel</a>
          </section>
        </div></main>
      </>
    );
    notFound();
  }
  const owner = (id: string) => (near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>).then((x) => x?.owner_id ?? "").catch(() => "");
  const [a, b, oa, ob] = await Promise.all([twice(() => getPetView(duel.pet_a)), twice(() => getPetView(duel.pet_b)), owner(duel.pet_a), owner(duel.pet_b)]);
  const drawCheck = transcript?.signed?.draw ? await checkDraw(duelId, transcript).catch(() => null) : null;
  // a combat duel's fight film, once rendered (lib/fight-film.ts); only what the player needs goes to the page
  const f = transcript?.fight ? await readFilm(duelId).catch(() => null) : null;
  const film: FilmView = f ? { status: f.status, shots: f.shots.filter((s) => s.url).map((_, i) => `/api/film/${duelId}/shot-${i + 1}.mp4`), beats: f.plan.beats, maxHp: f.plan.maxHp, poster: f.frames[0]?.url ? `/api/film/${duelId}/frame-0.png` : undefined } : null;
  return (
    <>
      <Nav active="Arena" />
      <DuelStage duel={duel} transcript={transcript} pets={{ a, b }} owners={{ a: oa, b: ob }} drawCheck={drawCheck} film={film} />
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
    // a personal duel (rule 4): a later round's chain draw is only its seed; its pool follows the tied
    // rounds before it, and its riddle is that pool's pick from the seed (as the contract works it out)
    const personal = (t.rule ?? 0) >= 4;
    const played: Array<{ pool: number; index: number; correct: { a: boolean } }> = [];
    let inOrder = true;
    for (const r of sd.rounds) {
      const c0 = chainRounds.find((x) => x.round === r.round);
      const c = personal && r.round > 1 && c0?.seed && played.length === r.round - 1
        ? await poolSet(c0.pools_version).then((set) => { const p = pathPick(played, c0.seed!, set.sizes); return { ...c0, ...p, root: set.roots[p.pool], size: set.sizes[p.pool] }; }).catch(() => undefined)
        : c0;
      const taken = chainRounds.filter((x) => (x.round ?? 1) < r.round && x.pool === r.draw.pool).map((x) => x.index ?? -1);
      const at = { round: r.round, pool: ["easy", "medium", "hard"][r.draw.pool] ?? "riddle", index: r.draw.index, size: r.draw.size };
      const why = !c?.seed || c.seed !== r.draw.seed || c.index !== r.draw.index || c.root !== r.draw.root ? "the chain shows another draw"
        : r.round > 1 && !personal && roundPick(c.seed, c.size, taken) !== c.index ? "the seed gives another pick"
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
      played.push({ pool: r.draw.pool, index: r.draw.index, correct: agreed });
    }
    const again = (() => { try { return decideRounds(flags, personal); } catch { return null; } })();
    // rule 7 (8 Nov scan): three tied rounds went to the estimate round. Its draw against the chain (seed, both
    // picks, both questions as leaves of the estimate pool) and the winner again from the two signed answers
    const est = sd.estimate;
    if (est && again?.winner === "draw") {
      const c4 = chainRounds.find((x) => x.round === 4);
      const picks = estimatePicks(est.draw.seed, est.draw.size);
      const leaves = merkleVerify(est.questions.a, est.draw.index.a, est.draw.size, est.draw.proof.a, est.draw.root) && merkleVerify(est.questions.b, est.draw.index.b, est.draw.size, est.draw.proof.b, est.draw.root);
      const why = !c4?.seed || c4.seed !== est.draw.seed || (c4.root && c4.root !== est.draw.root) ? "the chain shows another estimate draw"
        : picks.a !== est.draw.index.a || picks.b !== est.draw.index.b ? "the seed gives other questions"
        : !leaves ? "a question isn't that leaf of the estimate pool" : undefined;
      rounds.push({ round: 4, pool: "estimate", index: est.draw.index.a, size: est.draw.size, ok: !why, ...(why ? { why } : {}) });
      const truth = (q: { answer: string }) => guessOf(q.answer) ?? 0n;
      const read = { a: { truth: truth(est.questions.a), guess: guessOf(est.answers.a.answer) }, b: { truth: truth(est.questions.b), guess: guessOf(est.answers.b.answer) } };
      const won = closerOf(read.a, read.b);
      const line = estimateLine(won.winner, { a: t.pets.a.name, b: t.pets.b.name }, read.a, read.b);
      return { ...base, ok: true, rounds, decided: { line, ok: inOrder && !why && won.winner === t.referee.winner } };
    }
    const line = again ? roundsLine(again, { a: t.pets.a.name, b: t.pets.b.name }, personal) : t.decided ? roundsLine(t.decided, { a: t.pets.a.name, b: t.pets.b.name }, personal) : "";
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
