/* Calibrates the judge panel (arena, 31 Oct) before judges 2 and 3 are registered: every settled duel's real,
   signed answers are judged again by the two new judges (Qwen3.6-35B and Qwen3.8-27B, under the duel judge
   prompt and its seed order), and each pet's ruling is compared with the judge that settled it (GLM-5.3-flash)
   and with the riddle's own answer list (lib/riddles.ts isCorrect). No pet answers again: two judge calls per
   duel. Writes content/judge-panel-calib.json.
   Run: CALIB_ENV=<path to .env> npx vitest run --config scripts/calib/vitest.config.ts judge-panel */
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

test("calibrate the judge panel", async () => {
  const { recentDuelTranscripts } = await import("@/lib/arena");
  const { signedDuelJudgement } = await import("@/lib/referee");
  const { DUEL_SIGNERS } = await import("@/lib/signed-rules");
  const { duelJudgePromptSha, decide } = await import("@/lib/duel-rule");
  const { isCorrect } = await import("@/lib/riddles");
  const { createHash } = await import("node:crypto");
  const ts = (await recentDuelTranscripts(Number(process.env.CALIB_LIMIT ?? 80))).filter((t) => t.answers?.a && t.answers?.b);
  const judges = { j1: { ...DUEL_SIGNERS.duel_judge, prompt_sha256: duelJudgePromptSha() }, j2: { ...DUEL_SIGNERS.duel_judge_2, prompt_sha256: duelJudgePromptSha() }, j3: { ...DUEL_SIGNERS.duel_judge_3, prompt_sha256: duelJudgePromptSha() } };
  type Row = { duel: number; riddle: string; answer: string; side: "a" | "b"; reply: string; glm: boolean; j2?: boolean; j3?: boolean; list: boolean };
  const rows: Row[] = [];
  const errors: string[] = [];
  for (const t of ts) {
    const sd = t.signed;
    // the duel's own seed when it was drawn, else a fixed one from its id (any order is fair; it only must be fixed)
    const seed = sd?.draw?.seed ?? createHash("sha256").update(`calib:${t.duelId}`).digest("hex");
    const bFirst = decide(seed, false, false).order === "b_first";
    const r = { text: t.riddle.text, answer: t.riddle.answer, accepted: sd?.riddle.accepted ?? [] };
    const got: Record<string, { a: boolean; b: boolean } | null> = {};
    for (const [name, signer] of Object.entries(judges)) {
      try {
        const j = await signedDuelJudgement(signer, `arena.kibble.near:duel:${t.duelId}:calib`, r, bFirst ? t.pets.b.id : t.pets.a.id, bFirst ? t.answers.b : t.answers.a, bFirst ? t.pets.a.id : t.pets.b.id, bFirst ? t.answers.a : t.answers.b);
        got[name] = bFirst ? { a: j.correct2, b: j.correct1 } : { a: j.correct1, b: j.correct2 };
      } catch (e) {
        got[name] = null;
        errors.push(`#${t.duelId} ${name}: ${(e instanceof Error ? e.message : String(e)).slice(0, 100)}`);
      }
    }
    for (const side of ["a", "b"] as const) {
      rows.push({ duel: t.duelId, riddle: t.riddle.text.slice(0, 80), answer: t.riddle.answer, side, reply: t.answers[side].slice(0, 120), glm: got.j1?.[side] as boolean, j2: got.j2?.[side], j3: got.j3?.[side], list: isCorrect(t.answers[side], r) });
    }
  }
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].glm === undefined) rows.splice(i, 1);
  const agree = (k: "glm" | "j2" | "j3" | "list", vs: "glm" | "list") => { const xs = rows.filter((x) => x[k] !== undefined); return { n: xs.length, same: xs.filter((x) => x[k] === x[vs]).length }; };
  // the panel's ruling: GLM and judge 2 agreeing stands; otherwise the majority with judge 3
  const panel = rows.filter((x) => x.j2 !== undefined && x.j3 !== undefined).map((x) => ({ ...x, panel: x.glm === x.j2 ? x.glm : [x.glm, x.j2, x.j3].filter(Boolean).length >= 2 }));
  const summary = {
    duels: ts.length, answers: rows.length,
    j2_vs_glm: agree("j2", "glm"), j3_vs_glm: agree("j3", "glm"), glm_vs_list: agree("glm", "list"), j2_vs_list: agree("j2", "list"), j3_vs_list: agree("j3", "list"),
    panel_vs_list: { n: panel.length, same: panel.filter((x) => x.panel === x.list).length },
    panel_changed_glm: panel.filter((x) => x.panel !== x.glm).length,
    needed_third: panel.filter((x) => x.glm !== x.j2).length,
    disagreements: rows.filter((x) => x.j2 !== x.glm || x.j3 !== x.glm || x.list !== x.glm),
    errors,
  };
  writeFileSync(fileURLToPath(new URL("../../../../content/judge-panel-calib.json", import.meta.url)), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, disagreements: summary.disagreements.length }, null, 2));
});
