/* Measures the SIGNED path the live markets settle on (since odds upgrade 10): every pet answers with
   the pinned pet-answer model at temperature 0, whatever its level, so level-based opening prices are
   wrong for riddle and Sunday markets (audit 27 Oct). Writes content/signed-odds.json:
   - riddle: the share of hard riddles (the riddle of the day draws hard ones) the pinned model cracks,
     judged by the market referee exactly as resolve_riddle_signed is;
   - match: how often a Sunday match is won by pet A, by pet B, or drawn (a draw goes to the higher
     level on chain), judged by the pinned match referee. */
import { test } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bank from "@content/riddles.json";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
for (const line of readFileSync(`${root}.env`, "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}

test("calibrate the signed path", async () => {
  const { upgrade10 } = await import("@/lib/odds");
  const { signedPetAnswer, signedRiddleVerdict, signedMatchVerdict } = await import("@/lib/referee");
  const u = await upgrade10();
  if (!u?.pet_answer || !u?.match_referee) throw new Error("no pinned signers on chain");
  const pa = u.pet_answer as never, mr = u.match_referee as never;
  type R = { id: string; text: string; answer: string; accepted: string[]; difficulty: 1 | 2 | 3 };
  const all = (bank as unknown as { riddles: R[] }).riddles;
  const hard = all.filter((r) => r.difficulty === 3);
  const twice = async <T,>(f: () => Promise<T>) => { for (let k = 0; ; k++) { try { return await f(); } catch (e) { if (k >= 3) throw e; await new Promise((r) => setTimeout(r, 4000 * (k + 1))); } } };
  const PETS = ["3", "7", "11"];
  // riddles: each hard riddle, for three pets (their id is in the request, so answers can differ)
  const rid = { cracked: 0, tried: 0, failed: 0 };
  const perRiddle: Record<string, number> = {};
  const rjobs = process.env.CALIB_MATCH_ONLY ? [] : hard.flatMap((r) => PETS.map((pet) => ({ r, pet })));
  for (let i = 0; i < rjobs.length; i += 6) await Promise.all(rjobs.slice(i, i + 6).map(async ({ r, pet }) => {
    try {
      const market = `odds.kibble.near:calib-${r.id}`;
      const a = await twice(() => signedPetAnswer(pa, market, pet, r.text));
      const v = await twice(() => signedRiddleVerdict(market, r, a.answer, true));
      rid.tried++; if (v.cracked) { rid.cracked++; perRiddle[r.id] = (perRiddle[r.id] ?? 0) + 1; }
    } catch { rid.failed++; }
  }));
  console.log("riddles", JSON.stringify(rid));
  // Sunday matches: a sample of riddles of every difficulty, two different pets
  const match = { a: 0, b: 0, draw: 0, failed: 0 };
  // Sunday rounds use difficulty 1, 2, then 3: kept apart
  const byD: Record<string, { a: number; b: number; draw: number }> = {};
  const sample = process.env.CALIB_RIDDLE_ONLY ? [] : process.env.CALIB_MATCH_ALL ? all : all.filter((_, i) => i % 2 === 0);
  const N = Number(process.env.CALIB_PAR ?? 4);
  for (let i = 0; i < sample.length; i += N) await Promise.all(sample.slice(i, i + N).map(async (r, k) => {
    try {
      const slot = `odds.kibble.near:calib-w:${i + k}:1`;
      const [x, y] = ["3", "7"];
      const [ax, ay] = await Promise.all([twice(() => signedPetAnswer(pa, slot, x, r.text)), twice(() => signedPetAnswer(pa, slot, y, r.text))]);
      const v = await twice(() => signedMatchVerdict(mr, slot, x, y, r, ax.answer, ay.answer));
      match[v.winner]++;
      (byD[r.difficulty] ??= { a: 0, b: 0, draw: 0 })[v.winner]++;
    } catch (e) { match.failed++; console.log("match failed:", String(e instanceof Error ? e.message : e).slice(0, 140)); }
  }));
  console.log("matches", JSON.stringify(match));
  const decided = match.a + match.b + match.draw;
  const out = {
    measured_at: new Date().toISOString(), path: "signed (upgrade 10): pinned pet-answer model at temperature 0, market referee", pet_answer_model: (u.pet_answer as { model?: string }).model,
    riddle: { hard_riddles: hard.length, pets: PETS.length, cracked: rid.cracked, tried: rid.tried, failed: rid.failed, rate: rid.tried ? Math.round((rid.cracked / rid.tried) * 1000) / 1000 : null },
    match_by_difficulty: byD,
    match: { ...match, p_a: decided ? match.a / decided : null, p_b: decided ? match.b / decided : null, p_draw: decided ? match.draw / decided : null },
  };
  writeFileSync(`${root}content/${process.env.CALIB_MATCH_ONLY ? "signed-odds-match.json" : process.env.CALIB_RIDDLE_ONLY ? "signed-odds-riddle.json" : "signed-odds.json"}`, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out));
});
