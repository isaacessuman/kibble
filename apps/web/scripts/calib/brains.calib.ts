/* Measures how often each brain cracks a riddle of each difficulty, judged by the same signed referee
   the riddle markets settle on, so markets can open at measured odds (Isaac, 27 Oct). Writes
   content/brain-odds.json. Costs about 2 × 52 × 3 pet answers and as many referee calls in NEAR AI credits. */
import { test } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bank from "@content/riddles.json";
import personalities from "@content/personalities.json";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
for (const line of readFileSync(`${root}.env`, "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}

const TIERS = [{ tier: "small", level: 3 }, { tier: "medium", level: 7 }, { tier: "big", level: 12 }] as const;
const RUNS = Number(process.env.CALIB_RUNS ?? 2);

test("calibrate brains", async () => {
  const { petAnswer } = await import("@/lib/arena");
  const { signedRiddleVerdict } = await import("@/lib/referee");
  type R = { id: string; text: string; answer: string; accepted: string[]; difficulty: 1 | 2 | 3 };
  const riddles = (bank as unknown as { riddles: R[] }).riddles.slice(0, Number(process.env.CALIB_LIMIT ?? 1000));
  const pers = personalities.personalities.map((p) => p.id);
  const jobs: Array<{ tier: string; level: number; r: R; k: number }> = [];
  for (const t of TIERS) for (const r of riddles) for (let k = 0; k < RUNS; k++) jobs.push({ tier: t.tier, level: t.level, r, k });
  const tally: Record<string, { cracked: number; tried: number; failed: number }> = {};
  let done = 0;
  const one = async (j: (typeof jobs)[number]) => {
    const key = `${j.tier}:${j.r.difficulty}`;
    tally[key] ??= { cracked: 0, tried: 0, failed: 0 };
    try {
      const pet = { id: "0", name: "Calibration", species: "pup", personality_id: pers[(j.k + j.r.id.length) % pers.length], level: j.level } as never;
      const twice = async <T,>(f: () => Promise<T>) => { try { return await f(); } catch { await new Promise((r) => setTimeout(r, 3000)); return f(); } };
      const reply = await twice(() => petAnswer(pet, j.r.text, undefined, j.level));
      const v = await twice(() => signedRiddleVerdict(`calibration:${j.tier}:${j.r.id}:${j.k}`, j.r, reply, false));
      tally[key].tried++;
      if (v.cracked) tally[key].cracked++;
    } catch {
      tally[key].failed++;
    }
    if (++done % 25 === 0) console.log(`${done}/${jobs.length}`);
  };
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map(one));
  const rates: Record<string, Record<string, { rate: number; cracked: number; tried: number }>> = {};
  for (const [key, v] of Object.entries(tally)) {
    const [tier, d] = key.split(":");
    rates[tier] ??= {};
    rates[tier][d] = { rate: v.tried ? Math.round((v.cracked / v.tried) * 1000) / 1000 : 0, cracked: v.cracked, tried: v.tried };
  }
  const out = { measured_at: new Date().toISOString(), runs_per_riddle: RUNS, riddles: riddles.length, referee: "market referee (signed)", rates, failed: Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, v.failed])) };
  writeFileSync(`${root}content/brain-odds.json`, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out.rates));
});
