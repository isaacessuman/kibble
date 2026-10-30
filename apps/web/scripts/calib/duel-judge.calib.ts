/* Measures signed duels under the duel judge (arena, 30 Oct) against the referee they replace, on the same
   signed answers: per riddle both pets answer with their brain size's pinned enclave (as a live signed
   duel), then
   - the old rule: the duel referee (match prompt) picks a winner, pet A always read first, as live today;
   - the new rule: the duel judge reads both answers in the order a random seed sets and only says who is
     right; the winner follows lib/duel-rule.ts (one right wins; both right, the seed; both wrong, a draw).
   Counts by reading position (first / second read), by side (A / B), by brain, and how the new rule
   decided. Writes content/duel-judge-odds.json. About 2 × 52 duels, four signed calls each.
   Run: CALIB_ENV=<path to .env> npx vitest run --config scripts/calib/vitest.config.ts duel-judge */
import { test } from "vitest";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bank from "@content/riddles.json";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const envFile = process.env.CALIB_ENV ?? `${root}.env`;
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}

test("calibrate the duel judge", async () => {
  const { signedPetAnswer, signedMatchVerdict, signedDuelJudgement } = await import("@/lib/referee");
  const { DUEL_SIGNERS, petAnswerPromptSha, matchRefereePromptSha } = await import("@/lib/signed-rules");
  const { decide, duelJudgePromptSha } = await import("@/lib/duel-rule");
  type R = { id: string; text: string; answer: string; accepted: string[]; difficulty: 1 | 2 | 3 };
  const riddles = (bank as unknown as { riddles: R[] }).riddles.slice(0, Number(process.env.CALIB_LIMIT ?? 52));
  const pet = (tier: "pet_small" | "pet_medium") => ({ ...DUEL_SIGNERS[tier], prompt_sha256: petAnswerPromptSha() });
  const oldRef = { ...DUEL_SIGNERS.duel_referee, prompt_sha256: matchRefereePromptSha() };
  const judge = { ...DUEL_SIGNERS.duel_referee, prompt_sha256: duelJudgePromptSha() };
  const PAIRS = [["pet_small", "pet_small"], ["pet_small", "pet_medium"]] as const;
  const twice = async <T,>(f: () => Promise<T>) => { for (let k = 0; ; k++) { try { return await f(); } catch (e) { if (k >= 3) throw e; await new Promise((r) => setTimeout(r, 3000 * (k + 1))); } } };
  type Tally = { first: number; second: number; draws: number; failed: number };
  const blank = (): Tally => ({ first: 0, second: 0, draws: 0, failed: 0 });
  const out: Record<string, { old: { a: number; b: number; draws: number; first_read_wins: number; second_read_wins: number; brain: Tally }; new: { position: Tally; a: number; b: number; brain: Tally; by: Record<string, number> } }> = {};
  // every duel's judgement, so the table can be recomputed under another rule without new calls
  const rows: Array<Record<string, unknown>> = [];
  const jobs = PAIRS.flatMap(([x, y]) => riddles.map((r, k) => ({ x, y, r, k })));
  let done = 0;
  const one = async (j: (typeof jobs)[number]) => {
    const key = `${j.x.slice(4)}-${j.y.slice(4)}`;
    const o = (out[key] ??= { old: { a: 0, b: 0, draws: 0, first_read_wins: 0, second_read_wins: 0, brain: blank() }, new: { position: blank(), a: 0, b: 0, brain: blank(), by: {} } });
    // pet A (the challenger, read first by the old referee) is brain x on even riddles, brain y on odd ones
    const xIsA = j.k % 2 === 0;
    const [tierA, tierB] = xIsA ? [j.x, j.y] : [j.y, j.x];
    const label = `arena.kibble.near:duel:calib-${key}-${j.k}`;
    try {
      const [pa, pb] = await Promise.all([twice(() => signedPetAnswer(pet(tierA), label, "8", j.r.text)), twice(() => signedPetAnswer(pet(tierB), label, "1", j.r.text))]);
      // the old rule, as live: A read first, the referee picks
      const old = await twice(() => signedMatchVerdict(oldRef, label, "8", "1", j.r, pa.answer, pb.answer));
      if (old.winner === "draw") { o.old.draws++; o.old.brain.draws++; }
      else {
        o.old[old.winner]++;
        old.winner === "a" ? o.old.first_read_wins++ : o.old.second_read_wins++;
        ((old.winner === "a") === xIsA ? o.old.brain.first++ : o.old.brain.second++);
      }
      // the new rule: a random seed sets the order, the judge says who is right, the rule decides
      const seed = randomBytes(32).toString("hex");
      const bFirst = decide(seed, false, false).order === "b_first";
      const v = await twice(() => signedDuelJudgement(judge, label, j.r, bFirst ? "1" : "8", bFirst ? pb.answer : pa.answer, bFirst ? "8" : "1", bFirst ? pa.answer : pb.answer));
      const d = decide(seed, v.correct1, v.correct2);
      rows.push({ pair: key, riddle: j.r.id, a_is_first_brain: xIsA, seed, old: old.winner, correct_a: d.correct.a, correct_b: d.correct.b, order: d.order });
      o.new.by[d.by] = (o.new.by[d.by] ?? 0) + 1;
      if (d.winner === "draw") { o.new.position.draws++; o.new.brain.draws++; }
      else {
        o.new[d.winner]++;
        const winnerReadFirst = (d.winner === "b") === bFirst;
        winnerReadFirst ? o.new.position.first++ : o.new.position.second++;
        ((d.winner === "a") === xIsA ? o.new.brain.first++ : o.new.brain.second++);
      }
    } catch (e) {
      o.new.position.failed++;
      o.old.brain.failed++;
      console.log("failed:", String(e instanceof Error ? e.message : e).slice(0, 140));
    }
    if (++done % 10 === 0) console.log(`${done}/${jobs.length}`);
  };
  const N = Number(process.env.CALIB_PAR ?? 4);
  for (let i = 0; i < jobs.length; i += N) await Promise.all(jobs.slice(i, i + N).map(one));
  const res = {
    measured_at: new Date().toISOString(),
    riddles: riddles.length,
    note: "Signed path (pinned enclaves). old = the duel referee, pet A always read first (live until the judge); new = the duel judge in a seeded order, correctness only, both right goes to the seed. position.first = the pet read first won; brain.first = the first brain named in the pair won (pet A alternates between the two brains).",
    pairs: out,
    rows,
  };
  writeFileSync(`${root}content/duel-judge-odds.json`, JSON.stringify(res, null, 2) + "\n");
  console.log(JSON.stringify(out));
});
