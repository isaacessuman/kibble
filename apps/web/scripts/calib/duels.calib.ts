/* Measures head-to-head duels between brains: both pets answer the same riddle and the duel referee
   picks the better answer, as in a real duel. Sides alternate so the referee's position bias cancels.
   Writes content/duel-odds.json. About 4 × 52 duels, three model calls each. */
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
const LEVEL = { small: 3, medium: 7, big: 12 } as const;
const PAIRS: Array<[keyof typeof LEVEL, keyof typeof LEVEL]> = [["small", "small"], ["small", "medium"], ["medium", "big"], ["small", "big"]];

test("calibrate duels", async () => {
  const { petAnswer, refereeVerdict } = await import("@/lib/arena");
  type R = { id: string; text: string; answer: string; accepted: string[]; difficulty: 1 | 2 | 3 };
  const riddles = (bank as unknown as { riddles: R[] }).riddles.slice(0, Number(process.env.CALIB_LIMIT ?? 1000));
  const pers = personalities.personalities.map((p) => p.id);
  const out: Record<string, { first: number; second: number; draws: number; failed: number }> = {};
  const jobs = PAIRS.flatMap(([x, y]) => riddles.map((r, k) => ({ x, y, r, k })));
  let done = 0;
  const twice = async <T,>(f: () => Promise<T>) => { try { return await f(); } catch { await new Promise((r) => setTimeout(r, 3000)); return f(); } };
  const one = async (j: (typeof jobs)[number]) => {
    const key = `${j.x}-${j.y}`;
    out[key] ??= { first: 0, second: 0, draws: 0, failed: 0 };
    try {
      const pet = (lv: number, s: number) => ({ id: "0", name: "Calibration", species: "pup", personality_id: pers[(j.k + s) % pers.length], level: lv }) as never;
      const [ax, ay] = await Promise.all([twice(() => petAnswer(pet(LEVEL[j.x], 0), j.r.text, undefined, LEVEL[j.x])), twice(() => petAnswer(pet(LEVEL[j.y], 3), j.r.text, undefined, LEVEL[j.y]))]);
      const xFirst = j.k % 2 === 0;
      const v = await twice(() => refereeVerdict(j.r, xFirst ? ax : ay, xFirst ? ay : ax));
      if (v.winner === "draw") out[key].draws++;
      else if ((v.winner === "a") === xFirst) out[key].first++;
      else out[key].second++;
    } catch {
      out[key].failed++;
    }
    if (++done % 25 === 0) console.log(`${done}/${jobs.length}`);
  };
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map(one));
  const res = { measured_at: new Date().toISOString(), riddles: riddles.length, note: "first = the first brain named in the pair; sides alternate to cancel position bias", pairs: out };
  writeFileSync(`${root}content/duel-odds.json`, JSON.stringify(res, null, 2) + "\n");
  console.log(JSON.stringify(out));
});
