import "server-only";
import bank from "@content/riddles.json";
import { getDoc, listPrefix, putDoc } from "./db";
import { isCorrect, weekKey, type Riddle } from "./riddles";
import { PET_ANSWER_PROMPT } from "./signed-rules";
import { keywordCategory } from "./riddle-quality-math";

/* The weekly riddle factory (30 Oct, Isaac: "a hundred new ones added weekly"), the server side of
   scripts/riddle-factory.mjs. Each step writes a few original riddles at the difficulty the week needs
   most and keeps only those that pass every check: not a near-copy of a riddle we have, solved blind by
   a model of another family the way the riddle says, and answered by the pet brains exactly as in a duel
   (fixed prompt, temperature 0), which files it at the difficulty they show. The week's riddles are kept
   in the store as "misc-riddlebank-<week>"; the bank is content/riddles.json plus every finished week.
   Each step is one request (a request may take about 26 s): a write step drafts a few riddles and keeps
   them as pending, the next step checks the pending ones in parallel. The hourly background clock runs
   a few steps an hour. */

export const WEEKLY_TARGET = { 1: 34, 2: 33, 3: 33 } as const;
const WRITER = "anthropic/claude-sonnet-5-5";
const SOLVER = "google/gemini-3.8-flash";
const BRAINS = { small: "Qwen/Qwen3.8-27B", medium: "Qwen/Qwen3.6-35B-A3B-FP8" };
const PER_STEP = 8;
const BASE = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";
const THEMES = ["the sea", "kitchens", "weather", "the night sky", "music", "gardens", "tools", "animals", "time", "the body", "travel", "fire and ice", "letters and words", "money", "forests", "school", "sports", "machines", "the house", "colours", "numbers", "food", "clothes", "the city", "farms", "rivers", "mountains", "light and shadow", "games", "books", "insects", "birds", "trees", "the senses", "everyday objects", "jobs", "seasons", "the moon", "deserts", "maps"];
const LEVEL: Record<number, string> = { 1: "easy: a child of eight could solve it with a moment's thought", 2: "medium: needs a real think, with one clever turn", 3: "hard: a misdirection or double meaning that most adults need several tries to see, yet the answer is fair and obvious once told" };
/** Variants that would match almost any reply (lib/riddles.ts keeps the same list for its own batches). */
const VAGUE = new Set(["it", "its", "thing", "something", "anything", "nothing", "everything", "one", "you", "me", "light", "air", "time", "life", "love", "yes", "no", "answer", "riddle", "this", "that", "what"]);

export type Checked = Riddle & { checks: { solver: string; solver_answer: string; small: boolean; medium: boolean }; week: string };
type Draft = { difficulty: 1 | 2 | 3; text: string; answer: string; accepted: string[]; hint: string };
export type WeekBatch = { week: string; riddles: Checked[]; done: boolean; at: number; pending?: Draft[];
  /** writes in a row that gave no riddle, and until when the factory rests after them (1 Nov scan: it called
      the writer 13 times an hour and kept nothing), with the start of the last empty reply to see why */
  empty?: number; restUntil?: number; lastReply?: string };
const docKey = (week: string) => `misc-riddlebank-${week}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/^(a|an|the) /, "").trim();
const words = (s: string) => new Set(norm(s).split(/\s+/).filter((w) => w.length > 2));
const overlap = (a: string, b: string) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, Math.min(A.size, B.size)); };

async function chat(model: string, messages: Array<{ role: string; content: string }>, extra: Record<string, unknown> = {}, ms = 8_000): Promise<string> {
  const r = await fetch(`${BASE}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, ...extra }), signal: AbortSignal.timeout(ms) });
  const j = (await r.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> };
  if (!r.ok) throw new Error(`${model} ${r.status}`);
  return j.choices?.[0]?.message?.content ?? "";
}

/** A streamed reply, cut at `ms`: whatever arrived by then (a slow writer gives fewer riddles, never none). */
async function chatUntil(model: string, messages: Array<{ role: string; content: string }>, extra: Record<string, unknown>, ms: number): Promise<string> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  let text = "";
  try {
    const r = await fetch(`${BASE}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, ...extra, stream: true }), signal: stop.signal });
    if (!r.ok || !r.body) throw new Error(`${model} ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const l of lines) {
        if (!l.startsWith("data: ") || l.includes("[DONE]")) continue;
        try { text += (JSON.parse(l.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? ""; } catch { /* a partial line */ }
      }
    }
  } catch (e) {
    if (!stop.signal.aborted) throw e;
  } finally {
    clearTimeout(timer);
  }
  return text;
}

/** Every finished factory week, oldest first: these riddles join the bank. */
export async function factoryWeeks(): Promise<WeekBatch[]> {
  const rows = await listPrefix<WeekBatch>("misc-riddlebank-", 500).catch(() => [] as Array<{ key: string; data: WeekBatch }>);
  return rows.map((r) => r.data).filter((b) => b?.done && b.riddles?.length).sort((a, b) => (a.week < b.week ? -1 : 1));
}

/** The whole checked bank: content/riddles.json, then each finished week in order. */
export async function checkedBank(): Promise<Riddle[]> {
  const weeks = await factoryWeeks();
  return [...(bank.riddles as Riddle[]), ...weeks.flatMap((w) => w.riddles)];
}

/** One step of this week's batch: write a few riddles at the difficulty most behind, keep the ones that
    pass. Returns where the week stands. */
export async function factoryStep(week = weekKey()): Promise<{ week: string; have: Record<number, number>; kept: number; done: boolean; why?: Record<string, number> }> {
  const batch = (await getDoc<WeekBatch>(docKey(week)).catch(() => null)) ?? { week, riddles: [], done: false, at: Date.now() };
  const count = (d: number) => batch.riddles.filter((r) => r.difficulty === d).length;
  const have = { 1: count(1), 2: count(2), 3: count(3) };
  if (batch.done) return { week, have, kept: 0, done: true };
  const behind = ([1, 2, 3] as const).filter((d) => have[d] < WEEKLY_TARGET[d]).sort((a, b) => have[a] / WEEKLY_TARGET[a] - have[b] / WEEKLY_TARGET[b]);
  const difficulty = behind[0];
  if (!difficulty) {
    batch.done = true;
    await putDoc(docKey(week), "misc", batch);
    return { week, have, kept: 0, done: true };
  }
  const known = [...(await checkedBank()), ...batch.riddles];
  const answers = new Set(known.map((r) => norm(r.answer)));
  const why = { written: 0, malformed: 0, duplicate: 0, unfair: 0, failed: 0 };
  // two kinds of step, one request each: write drafts when none wait, else check the waiting drafts
  if (!batch.pending?.length) {
    // resting after empty writes: done for now (the clock stops knocking), tried again after the rest
    if (batch.restUntil && Date.now() < batch.restUntil) return { week, have, kept: 0, done: true, why: { ...why, resting: 1 } as typeof why };
    const theme = THEMES[(Date.now() / 3_600_000 | 0) % THEMES.length];
    const out = await chatUntil(WRITER, [
      { role: "system", content: "You write original riddles for a family game. Write new riddles in your own words: never copy or lightly reword a well-known riddle. Each has exactly one fair answer of one to three words, a few accepted variants (synonyms, singular/plural, with or without 'a'), and a short hint that helps without giving it away. No wordplay that only works spoken or needs pictures. No rude, scary or sad themes. Reply with a JSON array only." },
      { role: "user", content: `Write ${PER_STEP} riddles, difficulty ${LEVEL[difficulty]}, on the theme of ${theme}. Do not use any of these answers: ${[...answers].slice(-300).join(", ")}. Format: [{"text": "...", "answer": "...", "accepted": ["..."], "hint": "..."}]` },
    ], { max_tokens: 3000, temperature: 0.9 }, 18_000);
    // each object on its own, so a reply cut off at the end still gives the riddles before it
    const drafts: Draft[] = [];
    for (const m of out.matchAll(/\{[^{}]*\}/g)) {
      let x: { text?: unknown; answer?: unknown; accepted?: unknown; hint?: unknown };
      try { x = JSON.parse(m[0]); } catch { why.malformed++; continue; }
      if (typeof x.text !== "string" || typeof x.answer !== "string" || x.text.length < 15 || x.text.length > 400 || x.answer.length > 40) { why.malformed++; continue; }
      const answer = x.answer.trim();
      const accepted = [...new Set([answer, ...(Array.isArray(x.accepted) ? x.accepted : [])].map((a) => String(a).trim().toLowerCase()))].filter((a) => { const n = norm(a); return n.length >= 3 && !VAGUE.has(n); }).slice(0, 8);
      drafts.push({ difficulty, text: x.text.trim(), answer, accepted, hint: typeof x.hint === "string" ? x.hint.trim().slice(0, 160) : "" });
    }
    why.written = drafts.length;
    batch.pending = drafts;
    batch.at = Date.now();
    // two empty writes in a row: rest six hours instead of calling the writer again and again
    batch.empty = drafts.length ? 0 : (batch.empty ?? 0) + 1;
    if (!drafts.length) batch.lastReply = out.slice(0, 200);
    if ((batch.empty ?? 0) >= 2) { batch.restUntil = Date.now() + 6 * 3_600_000; batch.empty = 0; }
    await putDoc(docKey(week), "misc", batch);
    return { week, have, kept: 0, done: false, why };
  }
  const pending = batch.pending;
  batch.pending = [];
  const checked = await Promise.all(pending.map(async (r): Promise<Checked | null> => {
    if (answers.has(norm(r.answer)) || known.some((k) => overlap(k.text, r.text) > 0.7)) { why.duplicate++; return null; }
    try {
      let withHintBudget = false;
      const ask = (model: string, system: string, user: string, extra: Record<string, unknown>) => chat(model, [{ role: "system", content: system }, { role: "user", content: user }], extra, withHintBudget ? 8_000 : 10_000);
      const pet = (model: string) => ask(model, PET_ANSWER_PROMPT, JSON.stringify({ market: "calibration", pet: "calibration", riddle: r.text }), { max_tokens: 120, temperature: 0, chat_template_kwargs: { enable_thinking: false } });
      const solve = (withHint: boolean) => ask(SOLVER, "Answer the riddle. Reply with the answer only: one to three words.", withHint ? `${r.text}\nHint: ${r.hint}` : r.text, { max_tokens: 40, temperature: 0 });
      const [solved, small, medium] = await Promise.all([solve(false), pet(BRAINS.small), pet(BRAINS.medium)]);
      // fair means solvable: blind, or for a hard riddle once given its hint ("obvious once told")
      let fair = isCorrect(solved, r);
      if (!fair && r.difficulty === 3 && r.hint) { withHintBudget = true; fair = isCorrect(await solve(true), r); }
      if (!fair) { why.unfair++; return null; }
      const crack = { small: isCorrect(small, r), medium: isCorrect(medium, r) };
      let d: number = r.difficulty;
      if (d === 1 && !crack.small) d = crack.medium ? 2 : 3;
      if (d === 2 && !crack.medium) d = 3;
      if (d === 3 && crack.small && crack.medium) d = 2;
      return { id: "", difficulty: d, category: keywordCategory(r), text: r.text, answer: r.answer, accepted: r.accepted, hint: r.hint, week, checks: { solver: SOLVER, solver_answer: solved.trim().slice(0, 60), small: crack.small, medium: crack.medium } };
    } catch {
      why.failed++;
      return null;
    }
  }));
  let kept = 0;
  for (const c of checked) {
    if (!c || batch.riddles.some((k) => norm(k.answer) === norm(c.answer))) continue;
    if (batch.riddles.filter((r) => r.difficulty === c.difficulty).length >= WEEKLY_TARGET[c.difficulty as 1 | 2 | 3]) continue;
    c.id = `${week.toLowerCase().replace("-", "")}f${String(batch.riddles.length + 1).padStart(3, "0")}`;
    batch.riddles.push(c);
    kept++;
  }
  const now = { 1: batch.riddles.filter((r) => r.difficulty === 1).length, 2: batch.riddles.filter((r) => r.difficulty === 2).length, 3: batch.riddles.filter((r) => r.difficulty === 3).length };
  batch.done = now[1] >= WEEKLY_TARGET[1] && now[2] >= WEEKLY_TARGET[2] && now[3] >= WEEKLY_TARGET[3];
  batch.at = Date.now();
  await putDoc(docKey(week), "misc", batch);
  return { week, have: now, kept, done: batch.done, why };
}
