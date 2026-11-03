import "server-only";
import { cached } from "./near";
import { recentDuelTranscripts } from "./arena";
import { duelTier } from "./signed-rules";

/* How often duels really end in a draw (3 Nov, Isaac): the opening price of a duel market's Draw follows the
   arena's own results instead of a model that treats the two pets' answers as independent. They aren't: two
   pets of the same brain size answer a signed duel with the same model, the same fixed prompt, at
   temperature 0, so they give the same answer and draw nearly every time; pets of different sizes draw only
   when both models miss. So the rate is kept apart for the two kinds of pairing, from every sudden-death duel
   (the ones with rounds), each pet's brain read from its level at the time. A few duels say little, so the
   measured rate is pulled toward the model's own estimate by PRIOR duels' worth, and kept within the bounds. */
export const DRAW_FLOOR = 0.2;
export const DRAW_CEIL = 0.7;
const PRIOR = 4;

export type DrawStats = { same: { draws: number; duels: number }; mixed: { draws: number; duels: number } };

export const drawStats = () =>
  cached("odds:draw-stats", 10 * 60_000, async (): Promise<DrawStats> => {
    const ts = await recentDuelTranscripts(80);
    const out: DrawStats = { same: { draws: 0, duels: 0 }, mixed: { draws: 0, duels: 0 } };
    for (const t of ts) {
      if (!t.rounds?.length || !t.pets?.a || !t.pets?.b) continue;
      const kind = duelTier(t.pets.a.level) === duelTier(t.pets.b.level) ? "same" : "mixed";
      out[kind].duels++;
      if (t.referee?.winner === "draw") out[kind].draws++;
    }
    return out;
  });

/** The chance a duel between pets of these levels ends in a draw: measured, pulled toward `model`, bounded. */
export function measuredDraw(stats: DrawStats, la: number, lb: number, model: number): number {
  const s = duelTier(la) === duelTier(lb) ? stats.same : stats.mixed;
  const blended = (s.draws + PRIOR * model) / (s.duels + PRIOR);
  return Math.min(DRAW_CEIL, Math.max(DRAW_FLOOR, blended));
}
