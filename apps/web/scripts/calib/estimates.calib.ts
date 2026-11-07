/* Measures the estimate bank on the duel brains (7 Nov): every question asked exactly as a rule-7 duel's
   estimate round asks it (lib/signed-rules.ts petAnswerRequest with PET_MOOD_PROMPT, a personality and a
   mood, temperature 0), to two pets of one brain size at a time, as most duels are. For each question: how
   often an answer has a readable number (lib/estimate.ts guessOf), how often both pets give the same number
   (an exact tie goes to the seed), and how far off they are. Writes content/estimates-probe.json.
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

test("calibrate the estimate bank", async () => {
  const { petAnswerRequest, DUEL_SIGNERS } = await import("@/lib/signed-rules");
  const { guessOf } = await import("@/lib/estimate");
  const models = { small: DUEL_SIGNERS.pet_small.model, medium: DUEL_SIGNERS.pet_medium.model } as const;
  const qs = bank.questions.slice(0, Number(process.env.CALIB_LIMIT ?? 1000));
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
  // a fixed pick of pairs per question: two different personalities or the same, always two moods
  let s = 7;
  const rnd = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return s % n; };
  const jobs = qs.flatMap((q) => (Object.keys(models) as Array<keyof typeof models>).flatMap((size) => Array.from({ length: PAIRS_PER_QUESTION }, () => {
    const ma = MINDS[rnd(8)], mb = rnd(2) ? ma : MINDS[rnd(8)];
    const i = rnd(8), j = (i + 1 + rnd(7)) % 8;
    return { q, size, ma, mb, moodA: MOODS[i], moodB: MOODS[j] };
  })));
  type Row = { size: string; a: string | null; b: string | null; read: [boolean, boolean]; tie: boolean; err: [number | null, number | null] };
  const out: Record<string, { text: string; answer: string; rows: Row[] }> = {};
  let done = 0;
  const one = async (j: (typeof jobs)[number]) => {
    const truth = Number(guessOf(j.q.answer)) / 1000;
    const [a, b] = await Promise.all([ask(models[j.size], j.q.text, j.ma, j.moodA, "1"), ask(models[j.size], j.q.text, j.mb, j.moodB, "2")]);
    const ga = a === null ? null : guessOf(a), gb = b === null ? null : guessOf(b);
    const rel = (g: bigint | null) => (g === null ? null : Math.abs(Number(g) / 1000 - truth) / Math.max(truth, 1e-9));
    (out[j.q.id] ??= { text: j.q.text, answer: j.q.answer, rows: [] }).rows.push({ size: j.size, a, b, read: [ga !== null, gb !== null], tie: ga !== null && ga === gb, err: [rel(ga), rel(gb)] });
    if (++done % 50 === 0) console.log(`${done}/${jobs.length}`);
  };
  const queue = [...jobs];
  await Promise.all(Array.from({ length: 8 }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await one(j); }));
  const rows = Object.values(out).flatMap((q) => q.rows);
  const share = (f: (r: Row) => boolean) => Math.round((1000 * rows.filter(f).length) / rows.length) / 10;
  const summary = {
    measured_at: new Date().toISOString(), questions: qs.length, pairs: rows.length,
    both_read_pct: share((r) => r.read[0] && r.read[1]), exact_tie_pct: share((r) => r.tie),
    by_size: Object.fromEntries((Object.keys(models) as string[]).map((size) => { const rs = rows.filter((r) => r.size === size); return [size, { pairs: rs.length, both_read_pct: Math.round((1000 * rs.filter((r) => r.read[0] && r.read[1]).length) / rs.length) / 10, exact_tie_pct: Math.round((1000 * rs.filter((r) => r.tie).length) / rs.length) / 10 }]; })),
  };
  console.log(summary);
  writeFileSync(`${root}content/estimates-probe.json`, JSON.stringify({ summary, questions: out }, null, 1) + "\n");
});
