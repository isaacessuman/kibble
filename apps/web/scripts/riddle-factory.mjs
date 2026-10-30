#!/usr/bin/env node
/* The riddle factory (30 Oct): new original riddles, each one checked before it may enter a pool.
     1. write   a strong model writes original riddles at a difficulty, on a theme, avoiding answers
                the bank already has (no copying from riddle books: original wording, plain English)
     2. dedupe  near-duplicates of the bank or of each other are dropped (same answer, or most of the
                same words)
     3. solve   a model of another family answers each riddle blind (a hard one may use its hint); a
                riddle it can't answer the way the riddle says is ambiguous or unfair and is dropped
     4. measure the pet brains answer it exactly as in a duel (lib/signed-rules.ts petAnswerRequest:
                fixed prompt, temperature 0): small Qwen3.8-27B, medium/big Qwen3.6-35B. The result is
                kept on the riddle, and a riddle whose brains contradict its difficulty is refiled or
                dropped: easy must be cracked by the small brain, medium by the medium brain, and a
                hard riddle that every brain cracks is refiled as medium.
   Usage: node apps/web/scripts/riddle-factory.mjs --easy 280 --medium 280 --hard 300 [--out file] [--prefix r]
   Reads NEAR_AI_API_KEY from .env; prints counts only. Writes the accepted riddles (with their checks)
   to --out (default content/riddles-new.json); merging them into the bank is a separate, reviewed step. */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const env = Object.fromEntries(readFileSync(`${ROOT}.env`, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const KEY = env.NEAR_AI_API_KEY;
const BASE = "https://cloud-api.near.ai/v1";
const arg = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const WANT = { 1: Number(arg("easy", 0)), 2: Number(arg("medium", 0)), 3: Number(arg("hard", 0)) };
const OUT = arg("out", `${ROOT}content/riddles-new.json`);
const PREFIX = arg("prefix", "r");

const WRITER = "anthropic/claude-sonnet-5-5";
const SOLVER = "google/gemini-3.8-flash";
const BRAINS = { small: "Qwen/Qwen3.8-27B", medium: "Qwen/Qwen3.6-35B-A3B-FP8" };

// the duel's own pet-answer prompt, byte for byte (lib/signed-rules.ts)
const rules = readFileSync(`${ROOT}apps/web/lib/signed-rules.ts`, "utf8");
const PET_ANSWER_PROMPT = JSON.parse(rules.match(/export const PET_ANSWER_PROMPT =\s*\n\s*("(?:[^"\\]|\\.)*");/)[1]);

const THEMES = ["the sea", "kitchens", "weather", "the night sky", "music", "gardens", "tools", "animals", "time", "the body", "travel", "fire and ice", "letters and words", "money", "forests", "school", "sports", "machines", "the house", "colours", "numbers", "food", "clothes", "the city", "farms", "rivers", "mountains", "light and shadow", "games", "books", "insects", "birds", "trees", "the senses", "everyday objects", "jobs", "seasons", "the moon", "deserts", "maps"];
const LEVEL = { 1: "easy: a child of eight could solve it with a moment's thought", 2: "medium: needs a real think, with one clever turn", 3: "hard: a misdirection or double meaning that most adults need several tries to see, yet the answer is fair and obvious once told" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function chat(model, messages, extra = {}) {
  for (let k = 0; k < 5; k++) {
    try {
      const r = await fetch(`${BASE}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, ...extra }), signal: AbortSignal.timeout(180_000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.choices?.[0]?.message) return j.choices[0].message.content ?? "";
      if (r.status === 429 || r.status >= 500) { await sleep(2000 * (k + 1)); continue; }
      throw new Error(`${model} ${r.status} ${JSON.stringify(j).slice(0, 160)}`);
    } catch (e) {
      if (k === 4) throw e;
      await sleep(1500 * (k + 1));
    }
  }
}
const json = (s) => { const m = String(s).match(/\[[\s\S]*\]|\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; };

// the same answer check the game uses (lib/riddles.ts isCorrect, non-strict)
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/^(a|an|the) /, "").trim();
function isCorrect(answer, r) {
  const a = norm(answer);
  if (!a) return false;
  const words = a.split(/\s+/).length;
  return [r.answer, ...r.accepted].some((x) => {
    const n = norm(x);
    if (!n) return false;
    if (n === a || (n.length > 3 && n.includes(a) && a.length >= 3)) return true;
    return words <= 14 && ` ${a} `.includes(` ${n} `);
  });
}
const words = (s) => new Set(norm(s).split(/\s+/).filter((w) => w.length > 2));
const overlap = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, Math.min(A.size, B.size)); };

const bank = JSON.parse(readFileSync(`${ROOT}content/riddles.json`, "utf8")).riddles;
const prior = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).riddles : [];
const kept = [...prior];
const seenAnswers = new Set([...bank, ...kept].map((r) => norm(r.answer)));
const seenTexts = [...bank, ...kept].map((r) => r.text);
const stats = { written: 0, dup: 0, unsolved: 0, refiled: 0, dropped: 0, kept: 0, errors: 0 };
let nextId = Math.max(0, ...[...bank, ...kept].map((r) => Number(String(r.id).replace(/\D/g, "")) || 0)) + 1;
const save = () => writeFileSync(OUT, JSON.stringify({ made_by: "apps/web/scripts/riddle-factory.mjs", writer: WRITER, solver: SOLVER, brains: BRAINS, riddles: kept }, null, 1) + "\n");

async function write(difficulty, theme, n) {
  const avoid = [...seenAnswers].slice(-400).join(", ");
  const out = await chat(WRITER, [
    { role: "system", content: "You write original riddles for a family game. Write new riddles in your own words: never copy or lightly reword a well-known riddle. Each has exactly one fair answer of one to three words, a few accepted variants (synonyms, singular/plural, with or without 'a'), and a short hint that helps without giving it away. No wordplay that only works spoken or needs pictures. No rude, scary or sad themes. Reply with a JSON array only." },
    { role: "user", content: `Write ${n} riddles, difficulty ${LEVEL[difficulty]}, on the theme of ${theme}. Do not use any of these answers: ${avoid}. Format: [{"text": "...", "answer": "...", "accepted": ["..."], "hint": "..."}]` },
  ], { max_tokens: 6000, temperature: 0.9 });
  const list = json(out);
  return Array.isArray(list) ? list.filter((r) => r && typeof r.text === "string" && typeof r.answer === "string" && r.text.length > 15 && r.text.length < 400 && r.answer.length < 40) : [];
}
async function solve(r, hint = false) {
  const out = await chat(SOLVER, [{ role: "system", content: "Answer the riddle. Reply with the answer only: one to three words." }, { role: "user", content: hint ? `${r.text}\nHint: ${r.hint}` : r.text }], { max_tokens: 40, temperature: 0 });
  return String(out).trim();
}
async function petAnswer(model, r) {
  return chat(model, [{ role: "system", content: PET_ANSWER_PROMPT }, { role: "user", content: JSON.stringify({ market: "calibration", pet: "calibration", riddle: r.text }) }], { max_tokens: 120, temperature: 0, chat_template_kwargs: { enable_thinking: false } });
}

async function check(r, difficulty) {
  const accepted = [...new Set([r.answer, ...(Array.isArray(r.accepted) ? r.accepted : [])].map((x) => String(x).trim()).filter(Boolean))].slice(0, 8);
  const cand = { text: r.text.trim(), answer: r.answer.trim(), accepted, hint: String(r.hint ?? "").trim() };
  if (seenAnswers.has(norm(cand.answer)) || seenTexts.some((t) => overlap(t, cand.text) > 0.7)) { stats.dup++; return null; }
  // fair means solvable: blind, or for a hard riddle once given its hint ("obvious once told")
  let solved = await solve(cand);
  if (!isCorrect(solved, cand) && difficulty === 3 && cand.hint) solved = `${await solve(cand, true)} (with the hint)`;
  if (!isCorrect(solved.replace(/ \(with the hint\)$/, ""), cand)) { stats.unsolved++; return null; }
  const [small, medium] = await Promise.all([petAnswer(BRAINS.small, cand), petAnswer(BRAINS.medium, cand)]);
  const crack = { small: isCorrect(small, cand), medium: isCorrect(medium, cand) };
  let d = difficulty;
  if (d === 1 && !crack.small) d = crack.medium ? 2 : 3;
  if (d === 2 && !crack.medium) d = 3;
  if (d === 3 && crack.small && crack.medium) d = 2;
  if (d === 3 && !crack.medium && !crack.small) {
    // nobody's pet cracks it: only fair if the hint makes it reachable, keep a few for the hard pool
    if (Math.random() < 0.5) { stats.dropped++; return null; }
  }
  if (d !== difficulty) stats.refiled++;
  seenAnswers.add(norm(cand.answer));
  seenTexts.push(cand.text);
  return { id: `${PREFIX}${String(nextId++).padStart(4, "0")}`, difficulty: d, ...cand, checks: { solver: SOLVER, solver_answer: solved, small: crack.small, medium: crack.medium } };
}

const have = (d) => kept.filter((r) => r.difficulty === d).length;
const target = (d) => WANT[d] + prior.filter((r) => r.difficulty === d).length;
let round = 0;
while ([1, 2, 3].some((d) => have(d) < target(d)) && round < 400) {
  round++;
  const jobs = [];
  for (const d of [1, 2, 3]) {
    if (have(d) >= target(d)) continue;
    for (let w = 0; w < 4; w++) {
      const theme = THEMES[(round * 11 + d * 13 + w * 5) % THEMES.length];
      jobs.push(write(d, theme, 15).then(async (list) => {
        stats.written += list.length;
        const checked = await Promise.all(list.map((r) => check(r, d).catch(() => { stats.errors++; return null; })));
        for (const c of checked) {
          // a parallel check may pass an answer another kept a moment ago: keep the first
          if (!c || kept.some((k) => norm(k.answer) === norm(c.answer))) continue;
          if (have(c.difficulty) < target(c.difficulty)) { kept.push(c); stats.kept++; }
        }
      }).catch(() => { stats.errors++; }));
    }
  }
  await Promise.all(jobs);
  save();
  console.log(`round ${round}: easy ${have(1)}/${target(1)} medium ${have(2)}/${target(2)} hard ${have(3)}/${target(3)} · ${JSON.stringify(stats)}`);
}
save();
console.log("DONE", JSON.stringify(stats));
