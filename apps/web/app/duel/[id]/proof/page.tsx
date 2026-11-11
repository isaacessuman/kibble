import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { duelExists, getArenaFeeBps } from "@/lib/arena";
import { getPetView } from "@/lib/near";
import { duelProof, type DuelProof } from "@/lib/duel-proof";
import { modelName, short, type Role } from "@/lib/duel-proof-check";
import { nameReplies, seedMoods } from "@/lib/duel-rule";
import { ProofStory, type Step } from "./proof-story";
import "../spotlight.css";
import "./proof.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  // checked here too, so a duel that doesn't exist answers 404 (the page body streams after the status is sent)
  const n = Number(id);
  if (!Number.isInteger(n) || n < 0 || n > 1e9 || !(await duelExists(n))) notFound();
  return { title: `How duel #${id} was decided · Kibble`, description: "Every step of a Kibble riddle duel, with the signature that proves it and a check you can run in your own browser." };
}

/* How a duel was decided (design 2, Isaac's pick 31 Oct): the duel as a story, one step per moment, each
   with what proves it. The fair-play receipt's lines open here at their step. The raw file
   (/api/duel/ID/proof) stays one click away for anyone checking with their own tools. */
export default async function DuelProofPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) notFound();
  // the chain out of reach shows the error page (try again), never "no such duel"
  if (!(await duelExists(id))) notFound();
  // a chain or store read that fails shows the error page (try again), never a thinned-out proof
  const p = await duelProof(id);
  if (!p) notFound();
  // the names the arena read at accept; an older duel has none, so the pets' own names now
  const [va, vb, feeBps] = await Promise.all([getPetView(p.duel.pet_a).catch(() => null), getPetView(p.duel.pet_b).catch(() => null), getArenaFeeBps().catch(() => 1000)]);
  const names = { a: p.pins?.names?.[0] ?? va?.name ?? `Pet #${p.duel.pet_a}`, b: p.pins?.names?.[1] ?? vb?.name ?? `Pet #${p.duel.pet_b}` };
  return (
    <>
      <Nav active="Arena" />
      <ProofStory duelId={id} names={names} steps={stepsOf(p, names, feeBps)} signed={!!p.signed} settled={p.duel.status === "settled"} note={noteOf(p)}
        pets={{ a: { id: p.duel.pet_a, species: va?.species ?? "pup", palette: va?.palette }, b: { id: p.duel.pet_b, species: vb?.species ?? "cat", palette: vb?.palette } }}
        verdict={{ winner: (p.duel.status === "settled" ? p.duel.winner ?? null : null) as "a" | "b" | "draw" | null, reason: (p.named_reason ?? p.duel.reason ?? "").replace(/^No verdict within a day.*/, "No verdict in time; both stakes returned.") || null }}
        draws={(p.signed?.rounds?.length ? p.signed.rounds : p.signed ? [{ round: 1, draw: p.signed.draw, riddle: p.signed.riddle }] : []).filter((r) => r.draw).map((r) => ({ round: r.round, text: r.riddle.text, ...("correct" in r ? { correct: r.correct as { a: boolean; b: boolean } } : {}) }))} />
    </>
  );
}

/** One honest line about what this page can show for this duel, or null for a signed, settled one. */
function noteOf(p: DuelProof): string | null {
  const d = p.duel;
  if (d.status === "cancelled") return "This challenge was called off before anyone played, so every stake went back to its pet's bowl.";
  if (d.status !== "settled") return "This duel hasn't been played yet. Its steps, and the signatures that prove them, appear here once it's played.";
  if (/^No verdict within a day/.test(d.reason ?? "")) return "This duel ended without being played: no verdict came in time, so an owner called it a draw and both stakes went back.";
  if (!p.signed && p.pins) return "This duel just settled and its proof is still being written. Check back in a minute.";
  if (!p.signed) return "This duel was played before signed duels (29 Oct), so it has no enclave signatures to check. Its result is the one the arena recorded on chain.";
  return null;
}

const POOLS = ["easy", "medium", "hard"];
const NEAR = (y: bigint) => (Number(y / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");
/** When an enclave sent a reply: the "created" second in the reply it signed. */
const replyAt = (responseText: string) => { try { const c = (JSON.parse(responseText) as { created?: number }).created; return c ? c * 1000 : null; } catch { return null; } };
const answerOf = (responseText: string) => { try { return (JSON.parse(responseText) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content?.trim() ?? ""; } catch { return ""; } };
const said = (c: { a: boolean; b: boolean }, n: { a: string; b: string }) =>
  c.a && c.b ? "both right" : c.a ? `only ${n.a} right` : c.b ? `only ${n.b} right` : "neither right";

function stepsOf(p: DuelProof, n: { a: string; b: string }, feeBps: number): Step[] {
  const d = p.duel;
  const steps: Step[] = [];
  const stake = BigInt(d.stake);
  steps.push({ key: "challenge", group: "before", at: d.created_at / 1e6, icon: "flag", title: `${n.a} challenged ${n.b} to a riddle duel`, body: `${d.status === "open" ? `Each pet puts ${NEAR(stake)} NEAR from its bowl into the pot when the duel is accepted` : `Each pet put ${NEAR(stake)} NEAR from its bowl into the pot`}. ${d.owner_a} sent the challenge${d.owner_b ? `; ${d.owner_b} owns ${n.b}` : ""}.` });
  const pins = p.pins;
  if (pins) {
    const judges = pins.judges?.length ? pins.judges : [pins.referee];
    steps.push({
      key: "pins", group: "before", at: null, icon: "lock", title: "The arena locked both stakes and named who may answer and judge",
      body: `On the accept (or earlier, when a market on the duel was held), the arena pinned these enclave keys: from then on only they can sign for this duel, and nobody, Kibble included, can swap a pet's brain or a judge. The keys are the ones Kibble registered after checking each machine's attestation; the hardware step below is what ties them to real enclaves.`,
      details: [
        [`${n.a} answers with`, `${modelName(pins.pet_a.model)} · ${pins.pet_a.address}`],
        [`${n.b} answers with`, `${modelName(pins.pet_b.model)} · ${pins.pet_b.address}`],
        ...judges.map((j, i) => [`Judge ${i + 1}`, `${modelName(j.model)} · ${j.address}`] as [string, string]),
        ["Rule", `${pins.rule ?? 1}: ${(pins.rule ?? 1) === 7 ? "each pet answers as its own personality, in a mood each round's seed gives it (never the same for both); a tied round, both right or both wrong, plays another from the pool one step harder or easier (up to three); after three ties each pet answers its own estimate question, both drawn by NEAR's randomness, and the smaller proportional error wins" : (pins.rule ?? 1) === 5 ? "each pet answers as its own personality, in a mood each round's seed gives it (never the same for both); a tied round, both right or both wrong, plays another from the pool one step harder or easier, within easy to hard (up to three); three ties are a draw" : (pins.rule ?? 1) === 4 ? "each pet answers as its own personality; a tied round, both right or both wrong, plays another from the pool one step harder or easier, within easy to hard (up to three); three ties are a draw" : (pins.rule ?? 1) >= 3 ? "both right plays a riddle from the next harder pool (sudden death, up to three rounds); both wrong is a draw" : (pins.rule ?? 1) === 2 ? "one right answer wins; both right is settled by a sealed coin toss from the draw's seed; both wrong is a draw" : "the referee picks the winner"}`],
        ...(pins.minds ? [["Personalities", `${n.a} ${pins.minds[0]} · ${n.b} ${pins.minds[1]}, as the arena recorded them at the accept`] as [string, string]] : []),
      ],
    });
  }
  const s = p.signed;
  if (s) {
    // rule 1 (29 Oct): the referee picked the winner itself, no right/wrong flags; rule 2: one judge's flags
    const rule1 = !s.rounds?.length && !s.decision;
    const rounds = s.rounds?.length ? s.rounds : [{ round: 1, draw: s.draw, answers: s.answers, verdict: s.verdict, panel: undefined, judges: undefined, correct: s.decision?.correct ?? { a: false, b: false }, riddle: s.riddle }];
    for (const r of rounds) {
      const tag = rounds.length > 1 ? `Round ${r.round}: ` : "";
      const drawn = p.draw_times?.find((x) => x.round === r.round)?.drawn_at;
      if (!r.draw) steps.push({
        key: `riddle-${r.round}`, group: `round-${r.round}`, at: null, icon: "dice", title: `${tag}The riddle, sealed by its hash before the duel`,
        body: `“${r.riddle.text}” Its hash was recorded on chain before either pet answered, so it couldn't be changed afterwards.`,
        details: [["Answer", `${r.riddle.answer} (also accepted: ${r.riddle.accepted.join(", ")})`]],
      });
      if (r.draw) steps.push({
        key: `riddle-${r.round}`, group: `round-${r.round}`, draw: r.round, at: drawn ? Number(drawn) / 1e6 : null, icon: "dice",
        title: `${tag}NEAR's randomness picked riddle ${r.draw.index + 1} of ${r.draw.size} (${POOLS[r.draw.pool] ?? "a"} pool)`,
        body: `“${r.riddle.text}” The pool was locked on chain before the duel, and the block's random seed chose the riddle, so nobody could pick an easy or a hard one.`,
        details: [["Seed", r.draw.seed], ["Pool root", r.draw.root], ["Answer", `${r.riddle.answer} (also accepted: ${r.riddle.accepted.join(", ")})`]],
        links: [{ href: `/api/arena/riddle-pool?duel=${p.duel_id}`, label: "The pool and the draw (raw data)" }],
      });
      for (const side of ["a", "b"] as const) {
        const c = r.answers[side];
        steps.push({ key: `${side}-${r.round}`, group: `round-${r.round}`, at: replyAt(c.response_text), icon: "lock", title: `${tag}${n[side]} answered alone in its sealed enclave`, quote: answerOf(c.response_text), body: `${modelName(c.model)} ran inside a NEAR AI enclave and signed its exact question and reply.${pins?.minds ? ` It answered as ${pins.minds[side === "a" ? 0 : 1]}${(pins.rule === 5 || pins.rule === 7) && r.draw ? `, in a ${seedMoods(r.draw.seed)[side]} mood this round (from the round's seed)` : ""}; the question it signed names that.` : ""}`, call: c, role: side === "a" ? "pet_a" : "pet_b" });
      }
      // each verdict's judge is the one whose model it asked (any two of the panel may rule, 1 Nov)
      const seatOf = (v: typeof r.verdict | undefined, k: 1 | 2 | 3) => (v && r.judges?.find((x) => x.model === v.model)?.judge) || k;
      const verdicts: Array<[1 | 2 | 3, typeof r.verdict | undefined]> = [[seatOf(r.verdict, 1), r.verdict], [seatOf(r.panel?.verdict_2, 2), r.panel?.verdict_2], [seatOf(r.panel?.verdict_3, 3), r.panel?.verdict_3]];
      for (const [j, v] of verdicts) {
        if (!v) continue;
        const ruling = r.judges?.find((x) => x.judge === j);
        if (rule1) {
          const W = d.winner === "a" ? n.a : d.winner === "b" ? n.b : null;
          steps.push({ key: `j${j}-${r.round}`, group: `round-${r.round}`, at: replyAt(v.response_text), icon: "scale", title: `The referee (${modelName(v.model)}) ${W ? `picked ${W}` : "called a draw"}`, body: "On this early rule the referee read both answers and picked the winner itself (later duels have judges that only say who was right).", call: v, role: `j${j}` as Role });
          continue;
        }
        steps.push({ key: `j${j}-${r.round}`, group: `round-${r.round}`, at: replyAt(v.response_text), icon: "scale", title: `${tag}Judge ${j} (${modelName(v.model)}) ruled: ${ruling ? said(ruling.correct, n) : said(r.correct, n)}`, body: ruling?.reason ? nameReplies(ruling.reason, "order" in r && r.order ? r.order : "a_first", n) : "The judge only says whether each answer is right; it never picks the winner.", call: v, role: `j${j}` as Role });
      }
      if (rule1) continue;
      const both = r.correct.a && r.correct.b;
      const more = rounds.some((x) => x.round === r.round + 1);
      steps.push({ key: `ruling-${r.round}`, group: `round-${r.round}`, at: null, icon: "flag", title: `${tag}${said(r.correct, n).replace(/^./, (x) => x.toUpperCase())}${!more || !r.draw ? "" : (pins?.rule ?? 0) >= 4 ? `: another round, from the ${POOLS[both ? Math.min(2, r.draw.pool + 1) : Math.max(0, r.draw.pool - 1)]} pool` : both ? `: sudden death, next from the ${POOLS[Math.min(2, r.draw.pool + 1)]} pool` : ""}`, body: r.judges && r.judges.length > 1 ? "The ruling that counts is the one the judges agree on (or each pet's majority of three). The contract works that out itself from the signed rulings." : "The contract reads the signed ruling itself." });
    }
  }
  // a rule-7 duel tied in all three rounds: the estimate round
  const e = s?.estimate;
  if (e) {
    const drawn = p.draw_times?.find((x) => x.round === 4)?.drawn_at;
    const km = (x: string) => Number(x).toLocaleString("en-US");
    const plain = (t: string) => t.replace(/^This is not a riddle, just a guess: /, "").replace(/ Give one number\.$/, "");
    steps.push({
      key: "estimate-draw", group: "round-4", at: drawn ? Number(drawn) / 1e6 : null, icon: "dice",
      title: `Round 4: three ties, so NEAR's randomness gave each pet its own estimate question`,
      body: `Two pets on one brain give the same answer to the same question, so each gets its own, from a pool of ${e.draw.size} straight-line distances locked on chain. One block seed picks both (${n.b}'s never the same as ${n.a}'s), so nobody chose who got which.`,
      details: [["Seed", e.draw.seed], ["Pool root", e.draw.root], [`${n.a}'s question`, `${e.draw.index.a + 1} of ${e.draw.size}: ${plain(e.questions.a.text)} (${km(e.questions.a.answer)} km)`], [`${n.b}'s question`, `${e.draw.index.b + 1} of ${e.draw.size}: ${plain(e.questions.b.text)} (${km(e.questions.b.answer)} km)`]],
      links: [{ href: `/api/arena/riddle-pool?root=${e.draw.root}`, label: "The estimate pool (raw data)" }],
    });
    for (const side of ["a", "b"] as const) {
      const c = e.answers[side];
      steps.push({ key: `${side}-4`, group: "round-4", at: replyAt(c.response_text), icon: "lock", title: `Round 4: ${n[side]} estimated alone in its sealed enclave`, quote: answerOf(c.response_text), body: `${modelName(c.model)} signed its exact question and reply${pins?.minds ? `, as ${pins.minds[side === "a" ? 0 : 1]} in a ${seedMoods(e.draw.seed)[side]} mood` : ""}. The contract reads the number on its "Answer:" line itself.`, call: c, role: side === "a" ? "pet_a" : "pet_b" });
    }
    const t = p.transcript_estimate;
    steps.push({ key: "ruling-4", group: "round-4", at: null, icon: "flag", title: `Round 4: ${d.winner === "draw" ? "just as close, a draw" : `${d.winner === "a" ? n.a : n.b} was proportionally closer`}`, body: `${t ? `${n.a} said ${t.guesses.a ?? "no number"} (it is ${km(e.questions.a.answer)}), ${n.b} said ${t.guesses.b ?? "no number"} (it is ${km(e.questions.b.answer)}). ` : ""}The smaller proportional error wins: how many times too high or too low. The contract works it out from the signed replies; no judge is asked.` });
  }
  if (d.status === "settled") {
    const w = d.winner;
    const W = w === "a" ? n.a : w === "b" ? n.b : null;
    steps.push({
      key: "settled", group: "payout", at: p.recorded_at ?? null, icon: "coin",
      title: W ? `arena.kibble.near paid ${W}` : "arena.kibble.near returned both stakes",
      // a signed duel's fee is today's 10%; an older one may have paid the old 5%, so no exact figure there
      body: `${p.named_reason ?? d.reason ?? ""} ${W ? (p.signed ? `${W}'s bowl got ${NEAR(stake * 2n - (stake * BigInt(feeBps)) / 10_000n)} NEAR: its own stake back and the other's, less the arena's ${feeBps / 100}% fee on the loser's stake, which goes to Kibble's treasury.` : `${W}'s bowl got both stakes, less the arena's fee on the loser's stake.`) : "A draw: each stake went back to its pet's bowl."}${p.signed ? " Before paying, the contract re-checked every signature above against the keys it pinned." : ""}`,
      links: p.settled_tx ? [{ href: `https://nearblocks.io/txns/${p.settled_tx}`, label: `The payout on NearBlocks (tx ${short(p.settled_tx)})`, ext: true }] : [{ href: "https://nearblocks.io/address/arena.kibble.near", label: "arena.kibble.near on NearBlocks", ext: true }],
    });
  }
  if (p.hardware?.length) steps.push({
    key: "hardware", group: "hardware", at: p.hardware[0]?.checked_at ?? null, icon: "chip", title: `The enclaves' hardware: ${p.hardware.filter((h) => h.verified).length} of ${p.hardware.length} passed when last checked`,
    body: "Kibble's server asks NEAR AI Cloud for each model's attestation with its own random nonce and checks the Intel TDX quote against Intel's root and NVIDIA's GPU verdict itself, at the time shown: the result is shared for a few minutes and this page can be a few hours old. This one step is Kibble's server check, not your browser's (NEAR AI's attestation needs an API key). It proves genuine TDX machines with GPUs, not which software they run.",
    details: p.hardware.map((h) => [modelName(h.model), `${h.signer} · ${h.verified ? "passes" : h.verified === false ? "not among the machines passing now (machines rotate)" : "couldn't be checked right now"}`] as [string, string]),
  });
  return steps;
}
