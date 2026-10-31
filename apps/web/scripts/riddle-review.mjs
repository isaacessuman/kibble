#!/usr/bin/env node
/* The riddle review (31 Oct): a one-off pass of a second model over the whole checked bank, for riddle
   quality control (lib/riddle-quality.ts).
     1. read     a model of another family than the writer, solver and judge reads the riddles in
                 batches and, for each, names one category (word play, logic, objects, nature, numbers,
                 science, everyday) and any other answer that fits every clue as well as the riddle's
                 own and is not a variant of an accepted answer;
     2. confirm  each riddle flagged that way is put to a third model with the alternative named: does
                 it really fit every clue? Only a riddle both models call ambiguous is marked ambiguous,
                 so one model's whim can't retire a riddle.
   Writes "misc-riddle-review" to the store ({ riddles: { id: { category, ambiguous, alternatives } } });
   the hourly riddle-stats step retires the ambiguous ones (leaving every pool at least 12 riddles).
   With --write-content it also writes each bank riddle's category into content/riddles.json, and
   with --tag-store into each finished factory week in the store (the Merkle leaf has no category, so
   no pool root changes).
   Usage: node --env-file=<repo>/.env apps/web/scripts/riddle-review.mjs [--dry] [--limit N] [--write-content] [--tag-store]
   Prints counts and token use only. */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const BASE = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";
const KEY = process.env.NEAR_AI_API_KEY;
const SB = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SBK = process.env.SUPABASE_SERVICE_KEY;
if (!KEY || !SB || !SBK) throw new Error("run with --env-file pointing at the repo's .env (NEAR_AI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_KEY)");
const flag = (n) => process.argv.includes(`--${n}`);
const arg = (n, d) => (flag(n) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const LIMIT = Number(arg("limit", 100000));
const PER_CALL = 25;

// the writer is Claude Sonnet, the solver Gemini, the judge GLM: the reader and confirmer are other families
const READER = "openai/gpt-5.4"; // the mini model missed plain cases (a ball that could be a frisbee) in a probe
const CONFIRMER = "deepseek/deepseek-v4.1-flash";
const CATEGORIES = ["word play", "logic", "objects", "nature", "numbers", "science", "everyday"];

const sb = { apikey: SBK, Authorization: `Bearer ${SBK}`, "Content-Type": "application/json" };
async function storeList(prefix) {
  const r = await fetch(`${SB}/rest/v1/docs?key=like.${prefix}*&select=key,data&limit=500`, { headers: sb });
  if (!r.ok) throw new Error(`store list ${r.status}`);
  return r.json();
}
async function storeGet(key) {
  const r = await fetch(`${SB}/rest/v1/docs?key=eq.${encodeURIComponent(key)}&select=data`, { headers: sb });
  if (!r.ok) throw new Error(`store read ${r.status}`);
  return (await r.json())[0]?.data ?? null;
}
async function storePut(key, data) {
  const r = await fetch(`${SB}/rest/v1/docs?on_conflict=key`, { method: "POST", headers: { ...sb, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ key, kind: "misc", data, updated_at: new Date().toISOString() }) });
  if (!r.ok) throw new Error(`store write ${r.status}`);
}

const tokens = { in: 0, out: 0, calls: 0 };
async function chat(model, system, user, max_tokens) {
  const r = await fetch(`${BASE}/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens, temperature: 0, response_format: { type: "json_object" } }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${model} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  tokens.calls++;
  tokens.in += j.usage?.prompt_tokens ?? 0;
  tokens.out += j.usage?.completion_tokens ?? 0;
  const t = j.choices?.[0]?.message?.content ?? "{}";
  return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
}

const READ_PROMPT = `You review riddles for a children's riddle game where a judge accepts the riddle's answer or one of its accepted variants. The user message is a JSON list of riddles. For each riddle:
- "category": exactly one of ${CATEGORIES.map((c) => `"${c}"`).join(", ")}. word play: the trick is in letters, spelling, words or a double meaning of a word. logic: a puzzle you reason out (a situation, family relations, lateral thinking). numbers: counting or arithmetic. science: physics, space, the body, natural phenomena like echoes, shadows, light. nature: animals, plants, weather, landscapes. objects: a made thing (a clock, a towel, a key). everyday: an idea or part of daily life (time, a secret, footsteps, a name).
- "alternatives": other answers that fit EVERY clue of the riddle as well as its answer does, and are a different thing from the answer and every accepted variant (not a synonym, plural, or a more or less specific word for the same thing). Most good riddles have none: give [] unless a reasonable person would insist their different answer is also right.
Reply with JSON only: {"results":[{"id":string,"category":string,"alternatives":[string]}]}.`;
const CONFIRM_PROMPT = `You check one riddle for a children's riddle game, where a judge accepts only the riddle's answer and its accepted variants. Someone says another answer is just as right. Decide fairly: is the other answer a different thing that fits every clue of the riddle as well as the riddle's answer does, so a fair judge would have to accept it too? Reply with JSON only: {"ambiguous": true or false, "why": one short sentence}.`;

const contentBank = JSON.parse(readFileSync(`${ROOT}content/riddles.json`, "utf8"));
const weeks = (await storeList("misc-riddlebank-")).map((r) => r.data).filter((b) => b?.done && b.riddles?.length);
const batches = (await storeList("misc-riddles-")).map((r) => r.data).filter((b) => b?.riddles?.length);
const all = [...contentBank.riddles, ...weeks.flatMap((w) => w.riddles), ...batches.flatMap((b) => b.riddles)];
const seen = new Set();
const riddles = all.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, LIMIT);
console.log(`bank: ${contentBank.riddles.length} in content/riddles.json, ${weeks.length} factory weeks, ${batches.length} themed batches; reviewing ${riddles.length}`);

const review = {};
for (let i = 0; i < riddles.length; i += PER_CALL) {
  const chunk = riddles.slice(i, i + PER_CALL);
  const list = chunk.map((r) => ({ id: r.id, riddle: r.text, answer: r.answer, accepted: r.accepted }));
  let out;
  try {
    out = await chat(READER, READ_PROMPT, JSON.stringify(list), 4000);
  } catch (e) {
    console.log(`batch ${i / PER_CALL + 1}: ${e.message.slice(0, 120)}; trying once more`);
    out = await chat(READER, READ_PROMPT, JSON.stringify(list), 4000).catch(() => ({ results: [] }));
  }
  for (const x of out.results ?? []) {
    if (!chunk.some((r) => r.id === x.id)) continue;
    review[x.id] = { category: CATEGORIES.includes(x.category) ? x.category : undefined, ambiguous: false, alternatives: Array.isArray(x.alternatives) ? x.alternatives.map(String).filter(Boolean).slice(0, 3) : [] };
  }
  process.stdout.write(`\rread ${Math.min(i + PER_CALL, riddles.length)}/${riddles.length}`);
}
console.log("");

const unconfirmed = [];
const flagged = riddles.filter((r) => review[r.id]?.alternatives.length);
for (const r of flagged) {
  const ask = () => chat(CONFIRMER, CONFIRM_PROMPT, JSON.stringify({ riddle: r.text, answer: r.answer, accepted: r.accepted, other_answer: review[r.id].alternatives.join(" / ") }), 2500); // a reasoning model: room to think before its JSON
  const v = await ask().catch(() => ask()).catch((e) => { unconfirmed.push(`${r.id} (${e.message.slice(0, 60)})`); return {}; });
  review[r.id].ambiguous = v.ambiguous === true;
  review[r.id].model = `${READER} + ${CONFIRMER}`;
  if (v.ambiguous === true) review[r.id].why = String(v.why ?? "").slice(0, 200);
}

const byCat = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
for (const v of Object.values(review)) if (v.category) byCat[v.category]++;
const ambiguous = Object.entries(review).filter(([, v]) => v.ambiguous);
console.log(`reviewed ${Object.keys(review).length}; categories ${JSON.stringify(byCat)}; flagged by the reader ${flagged.length}; ambiguous after confirming ${ambiguous.length}`);
for (const [id, v] of ambiguous) console.log(`  ${id}: ${riddles.find((r) => r.id === id).answer} | also ${v.alternatives.join(", ")} | ${v.why ?? ""}`);
if (unconfirmed.length) console.log(`not confirmed (the confirmer failed; left unmarked): ${unconfirmed.join(", ")}`);
console.log(`model use: ${tokens.calls} calls, ${tokens.in} tokens in, ${tokens.out} out`);

if (flag("dry")) process.exit(0);
const prev = (await storeGet("misc-riddle-review")) ?? { riddles: {} };
await storePut("misc-riddle-review", { at: Date.now(), model: `${READER} + ${CONFIRMER}`, riddles: { ...prev.riddles, ...review } });
console.log("wrote misc-riddle-review");

if (flag("write-content")) {
  for (const r of contentBank.riddles) if (review[r.id]?.category) r.category = review[r.id].category;
  writeFileSync(`${ROOT}content/riddles.json`, JSON.stringify(contentBank, null, 2) + "\n");
  console.log("tagged content/riddles.json");
}
if (flag("tag-store")) {
  for (const row of await storeList("misc-riddlebank-")) {
    const b = row.data;
    if (!b?.done || !b.riddles?.length) continue; // only finished weeks: the factory still writes this week's
    for (const r of b.riddles) if (review[r.id]?.category) r.category = review[r.id].category;
    await storePut(row.key, b);
    console.log(`tagged ${row.key}`);
  }
}
