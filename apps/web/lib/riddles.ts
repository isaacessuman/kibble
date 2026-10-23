import "server-only";
import bank from "@content/riddles.json";
import { getDoc, insertDoc, putDoc } from "./db";
import { modelFor } from "./brain";
import OpenAI from "openai";

/* The riddle pool: the bank in content/riddles.json plus a fresh themed batch the enclave writes
   each week, with the tournament, so the pool keeps growing. Duels and the tournament draw from
   the whole pool; the daily race keeps to the bank so "today's riddle" never changes mid-day. */

export type Riddle = { id: string; difficulty: number; text: string; answer: string; accepted: string[]; hint: string; theme?: string };
const THEMES = ["the sea", "kitchens", "weather", "the night sky", "music", "the garden", "tools", "animals", "time", "the body", "travel", "fire and ice", "letters and words", "money", "the forest"];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/^(a|an|the) /, "").trim();
/** Whether an answer names the riddle's answer or one of its accepted variants. */
export function isCorrect(answer: string, riddle: { answer: string; accepted: string[] }) {
  const a = norm(answer);
  if (!a) return false;
  return [riddle.answer, ...riddle.accepted].some((x) => {
    const n = norm(x);
    return n === a || a.includes(n) || (n.length > 3 && n.includes(a) && a.length >= 3);
  });
}

/** ISO-ish week key: the Sunday-based week number of the year. */
export const weekKey = (d = new Date()) => {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.floor((d.getTime() - start) / (7 * 86_400_000));
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
};
const key = (week: string) => `misc-riddles-${week}`;

/** Every riddle available right now: the bank plus the last four weekly batches. */
export async function riddlePool(): Promise<Riddle[]> {
  const out: Riddle[] = bank.riddles as Riddle[];
  const weeks: string[] = [];
  for (let i = 0; i < 4; i++) weeks.push(weekKey(new Date(Date.now() - i * 7 * 86_400_000)));
  const batches = await Promise.all(weeks.map((w) => getDoc<{ riddles: Riddle[] }>(key(w)).catch(() => null)));
  return out.concat(...batches.map((b) => b?.riddles ?? []));
}

/** One riddle at a difficulty, from the whole pool; fresh ones are preferred two times in three. */
export async function pickRiddle(difficulty: 1 | 2 | 3): Promise<Riddle> {
  const pool = await riddlePool();
  const at = pool.filter((r) => r.difficulty === difficulty);
  const fresh = at.filter((r) => r.id.startsWith("w"));
  const from = fresh.length && Math.random() < 0.66 ? fresh : at.length ? at : pool;
  return from[Math.floor(Math.random() * from.length)] ?? (bank.riddles[0] as Riddle);
}

/** Write this week's batch if it is not there yet: twelve riddles on one theme, four per difficulty,
    each with its answer, accepted variants and a hint. Claimed in the store so it is written once. */
export async function freshRiddles(week = weekKey()): Promise<{ week: string; theme: string; count: number; written: boolean }> {
  const k = key(week);
  const have = await getDoc<{ theme: string; riddles: Riddle[] }>(k).catch(() => null);
  if (have?.riddles?.length) return { week, theme: have.theme, count: have.riddles.length, written: false };
  if (!(await insertDoc(k, "misc", { theme: "", riddles: [], at: Date.now() }).catch(() => false))) {
    return { week, theme: "", count: 0, written: false };
  }
  const theme = THEMES[Math.floor(Math.random() * THEMES.length)];
  const ai = new OpenAI({ apiKey: process.env.NEAR_AI_API_KEY, baseURL: process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1", timeout: 60_000, maxRetries: 1 });
  const r = await ai.chat.completions.create({
    model: modelFor(5),
    messages: [
      { role: "system", content: `You write classic riddles for a children's game. Reply with JSON only: {"riddles":[{"difficulty":1|2|3,"text":string,"answer":string,"accepted":[string],"hint":string}]}. Twelve riddles on the theme given, four at each difficulty (1 easy, 2 medium, 3 hard). Each riddle is one to three sentences ending in a question; the answer is a single common noun phrase such as "a shadow"; accepted lists three to five variants (plural, without the article, a synonym); the hint is one short sentence that does not give it away. No emoji, no names, nothing unkind.` },
      { role: "user", content: `Theme: ${theme}.` },
    ],
    max_tokens: 1800,
    temperature: 0.9,
    ...({ chat_template_kwargs: { enable_thinking: false }, response_format: { type: "json_object" } } as object),
  });
  const text = r.choices[0]?.message?.content ?? "{}";
  let parsed: { riddles?: Array<Partial<Riddle>> } = {};
  try {
    parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    parsed = {};
  }
  const riddles: Riddle[] = (parsed.riddles ?? [])
    .filter((x) => typeof x.text === "string" && typeof x.answer === "string" && x.text.length > 15 && x.answer.length > 1)
    .slice(0, 12)
    .map((x, i) => ({
      id: `${week.toLowerCase().replace("-", "")}-${i + 1}`,
      difficulty: [1, 2, 3].includes(Number(x.difficulty)) ? Number(x.difficulty) : 2,
      text: String(x.text).trim().slice(0, 240),
      answer: String(x.answer).trim().toLowerCase().slice(0, 40),
      accepted: Array.isArray(x.accepted) ? x.accepted.map((a) => String(a).toLowerCase().trim()).filter(Boolean).slice(0, 6) : [],
      hint: typeof x.hint === "string" ? x.hint.trim().slice(0, 120) : "",
      theme,
    }));
  if (riddles.length < 6) {
    await putDoc(k, "misc", { theme, riddles: [], at: Date.now() - 100_000 }).catch(() => undefined);
    return { week, theme, count: 0, written: false };
  }
  await putDoc(k, "misc", { theme, riddles, at: Date.now() });
  return { week, theme, count: riddles.length, written: true };
}
