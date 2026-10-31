/* Records a real judge-panel disagreement for the arena's tests (contracts/arena/src/fixtures/panel-real.json):
   the three registered duel judges (GLM-5.3-flash, Qwen3.6-35B, Qwen3.8-27B), each in its own enclave, rule on
   the same real answers under the same request, and judges 1 and 2 must disagree so judge 3 decides. The
   answers are real ones from past duels where the calibration (content/judge-panel-calib.json) saw the judges
   split. Three signed judge calls per case, until one splits.
   Run: CALIB_ENV=<path to .env> npx vitest run --config scripts/calib/vitest.config.ts panel-fixture */
import { test } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const envFile = process.env.CALIB_ENV ?? `${root}.env`;
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}

test("record a real judge-panel split", async () => {
  const { readDuelTranscript } = await import("@/lib/arena");
  const { signedDuelJudgement } = await import("@/lib/referee");
  const { DUEL_SIGNERS } = await import("@/lib/signed-rules");
  const { duelJudgePromptSha, panelFlags } = await import("@/lib/duel-rule");
  const bank = (await import("@content/riddles.json")).default as unknown as { riddles: Array<{ id: string; text: string; answer: string; accepted: string[] }> };
  const sha = duelJudgePromptSha();
  const judges = [DUEL_SIGNERS.duel_judge, DUEL_SIGNERS.duel_judge_2, DUEL_SIGNERS.duel_judge_3].map((s) => ({ ...s, prompt_sha256: sha }));
  // borderline answers on real duel riddles (a hedge, a near-synonym, a related thing): the cases where
  // judges can honestly differ. The pets' own answers rarely split them once the accepted list is given.
  const BORDER: Record<number, Array<[string, string]>> = {
    14: [["A piano. Maybe a keyboard, I'm not sure.", "It's a typewriter."], ["Keys without locks: a piano!", "A computer keyboard, or a piano."]],
    18: [["A promise, I suppose.", "Your secret."], ["My word of honour.", "An oath."]],
    63: [["A stalactite made of ice.", "Frost on a window."], ["An ice spike.", "A snowman's nose."]],
    12: [["A pit.", "An empty space."], ["A gap.", "A hole in the ground, or a tunnel."]],
  };
  const cases: Array<{ duelId: number; replies?: [string, string] }> = [];
  for (const id of (process.env.CASES ?? "14,18,63,12").split(",").map(Number)) for (const r of BORDER[id] ?? [undefined as unknown as [string, string]]) cases.push({ duelId: id, replies: r });
  for (const { duelId, replies } of cases) {
    const t0 = await readDuelTranscript(duelId);
    if (!t0) continue;
    const t = replies ? { ...t0, answers: { a: replies[0], b: replies[1] } } : t0;
    const accepted = bank.riddles.find((r) => r.id === t.riddle.id)?.accepted ?? [];
    const riddle = { id: t.riddle.id, text: t.riddle.text, answer: t.riddle.answer, accepted, salt: "" };
    const label = `arena.kibble.near:duel:${900000 + duelId}`;
    const [p1, r1, p2, r2] = [t.pets.a.id, t.answers.a, t.pets.b.id, t.answers.b];
    const calls = [];
    for (const j of judges) calls.push(await signedDuelJudgement(j, label, riddle, p1, r1, p2, r2));
    const flags = calls.map((c) => ({ a: c.correct1, b: c.correct2 }));
    const split = flags[0].a !== flags[1].a || flags[0].b !== flags[1].b;
    console.log(`#${duelId}`, JSON.stringify(replies ?? "own"), JSON.stringify(flags), split ? "split" : "agree");
    if (!split) continue;
    const out = {
      note: `Real signed verdicts of the three registered duel judges (each in its own enclave) on duel #${duelId}'s riddle with ${replies ? "borderline answers written for this test" : "the pets' own answers"}, recorded ${new Date().toISOString()}; judges 1 and 2 disagree, so judge 3 decides.`,
      label, riddle, pet_1: p1, reply_1: r1, pet_2: p2, reply_2: r2,
      judges: calls.map((c, i) => ({ judge: i + 1, signer: { address: judges[i].address.toLowerCase(), model: judges[i].model, prompt_sha256: sha }, call: { request_text: c.proof.request_text, response_text: c.proof.response_text, signature: c.proof.signature }, correct: flags[i] })),
      panel: panelFlags(flags),
    };
    writeFileSync(fileURLToPath(new URL("../../../../contracts/arena/src/fixtures/panel-real.json", import.meta.url)), JSON.stringify(out, null, 2));
    console.log("recorded", JSON.stringify(out.panel));
    return;
  }
  throw new Error("No case split this time; try other CASES");
});
