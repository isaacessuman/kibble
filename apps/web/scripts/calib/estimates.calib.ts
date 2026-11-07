/* Measures the estimate round on the duel brains (7 Nov). Plays CALIB_ROUNDS estimate rounds exactly as a
   rule-7 duel plays them: a seed gives each pet its own question (lib/estimate.ts estimatePicks), each pet is
   asked with lib/signed-rules.ts petAnswerRequest (PET_MOOD_PROMPT, a personality and a mood, temperature 0),
   and lib/estimate.ts closerOf decides. Two thirds pit two pets of one brain size (most duels), one third a
   small brain against a medium one. Reports how often a round is decided, drawn, or has an unreadable
   answer, and who wins. Writes content/estimates-probe.json.
   npx vitest run --config scripts/calib/vitest.config.ts scripts/calib/estimates.calib.ts */
import { test } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bank from "@content/estimates.json";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
for (const line of readFileSync(`${root}.env`, "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
const MINDS = ["grumpy", "hype", "anxious", "sage", "sleepy", "detective", "poet", "cheeky"];
const MOODS = ["careful", "bold", "curious", "stubborn", "dreamy", "steady", "playful", "practical"];
const PAIRS_PER_QUESTION = Number(process.env.CALIB_PAIRS ?? 3);

test("calibrate the estimate round", async () => {
  const { petAnswerRequest, DUEL_SIGNERS } = await import("@/lib/signed-rules");
  const { guessOf, closerOf, estimatePicks } = await import("@/lib/estimate");
  const { createHash } = await import("node:crypto");
  const models = { small: DUEL_SIGNERS.pet_small.model, medium: DUEL_SIGNERS.pet_medium.model } as const;
  const qs = bank.questions;
  const ask = async (model: string, text: string, mind: string, mood: string, pet: string) => {
    const body = petAnswerRequest(model, "calib:estimate", pet, text, mind, mood);
    for (let t = 0; t < 3; t++) {
      try {
        const r = await fetch(`${process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1"}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
        if (!r.ok) throw new Error(`${r.status}`);
        const j = (await r.json()) as { choices: Array<{ message: { content: string } }> };
        return j.choices[0]?.message?.content ?? "";
      } catch { await new Promise((ok) => setTimeout(ok, 2000 * (t + 1))); }
    }
    return null;
  };
  const n = Number(process.env.CALIB_ROUNDS ?? 300);
  const jobs = Array.from({ length: n }, (_, i) => {
    const seed = createHash("sha256").update(`calib-estimate-${i}`).digest("hex");
    const h = Buffer.from(seed, "hex");
    const sizes: [keyof typeof models, keyof typeof models] = i % 3 === 2 ? (h[5] & 1 ? ["small", "medium"] : ["medium", "small"]) : i % 3 === 0 ? ["small", "small"] : ["medium", "medium"];
    const ma = MINDS[h[0] % 8], mb = h[1] & 1 ? ma : MINDS[h[2] % 8];
    const mi = h[3] % 8, mj = (mi + 1 + (h[4] % 7)) % 8;
    return { i, seed, sizes, ma, mb, moodA: MOODS[mi], moodB: MOODS[mj], picks: estimatePicks(seed, qs.length) };
  });
  type Row = { sizes: string; qa: string; qb: string; a: string | null; b: string | null; ga: string | null; gb: string | null; winner: string; by: string };
  const rows: Row[] = [];
  const one = async (j: (typeof jobs)[number]) => {
    const [qa, qb] = [qs[j.picks.a], qs[j.picks.b]];
    const [a, b] = await Promise.all([ask(models[j.sizes[0]], qa.text, j.ma, j.moodA, "1"), ask(models[j.sizes[1]], qb.text, j.mb, j.moodB, "2")]);
    const ra = { truth: guessOf(qa.answer)!, guess: a === null ? null : guessOf(a) }, rb = { truth: guessOf(qb.answer)!, guess: b === null ? null : guessOf(b) };
    const w = closerOf(ra, rb);
    rows.push({ sizes: j.sizes.join("-"), qa: qa.id, qb: qb.id, a, b, ga: ra.guess?.toString() ?? null, gb: rb.guess?.toString() ?? null, winner: w.winner, by: w.by });
    if (rows.length % 50 === 0) console.log(`${rows.length}/${jobs.length}`);
  };
  const queue = [...jobs];
  await Promise.all(Array.from({ length: 8 }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await one(j); }));
  const pct = (xs: Row[], f: (r: Row) => boolean) => Math.round((1000 * xs.filter(f).length) / Math.max(xs.length, 1)) / 10;
  const groups = Object.fromEntries(["small-small", "medium-medium", "small-medium", "medium-small"].map((k) => { const xs = rows.filter((r) => r.sizes === k); return [k, { rounds: xs.length, decided_pct: pct(xs, (r) => r.winner !== "draw"), draw_pct: pct(xs, (r) => r.winner === "draw"), a_wins_pct: pct(xs, (r) => r.winner === "a"), unreadable_pct: pct(xs, (r) => r.ga === null || r.gb === null) }]; }));
  const summary = { measured_at: new Date().toISOString(), questions: qs.length, rounds: rows.length, decided_pct: pct(rows, (r) => r.winner !== "draw"), by_closer_pct: pct(rows, (r) => r.by === "closer"), groups };
  console.log(JSON.stringify(summary, null, 1));
  writeFileSync(`${root}content/estimates-probe.json`, JSON.stringify({ summary, rows }, null, 1) + "\n");
});
