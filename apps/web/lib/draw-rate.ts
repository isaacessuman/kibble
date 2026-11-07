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
   measured rate is pulled toward the model's own estimate by PRIOR duels' worth, and kept within the bounds.

   Personal duels (rule 4, 3 Nov) are counted apart: each pet answers as its personality and both wrong plays
   on, so the old duels say little about them. There "same" is one brain size and one personality (the two
   still answer alike); every other pairing is "mixed". Until a few have been played, the model leads. */
export const DRAW_FLOOR = 0.2;
export const DRAW_CEIL = 0.7;
const PRIOR = 4;

type Tally = { draws: number; duels: number };
export type DrawStats = { same: Tally; mixed: Tally; personal?: { same: Tally; mixed: Tally } };

export const drawStats = () =>
  cached("odds:draw-stats", 10 * 60_000, async (): Promise<DrawStats> => {
    const ts = await recentDuelTranscripts(80);
    const out: Required<DrawStats> = { same: { draws: 0, duels: 0 }, mixed: { draws: 0, duels: 0 }, personal: { same: { draws: 0, duels: 0 }, mixed: { draws: 0, duels: 0 } } };
    for (const t of ts) {
      if (!t.rounds?.length || !t.pets?.a || !t.pets?.b) continue;
      // rule 7 (estimate round) all but never draws: its duels say nothing about the Draw price of the others
      if (t.rule === 7) continue;
      const tier = duelTier(t.pets.a.level) === duelTier(t.pets.b.level);
      // rule 4: "same" is one size and one personality (they answer alike); rule 5 (moods): one size, whatever
      // the personalities, since one model in two moods still ties most rounds (measured ~80%)
      const same = tier && (t.rule === 5 || t.minds?.a === t.minds?.b);
      const tally = (t.rule ?? 0) >= 4 ? out.personal[same ? "same" : "mixed"] : out[tier ? "same" : "mixed"];
      tally.duels++;
      if (t.referee?.winner === "draw") tally.draws++;
    }
    return out;
  });

/** The chance a duel between pets of these levels ends in a draw: measured, pulled toward `model`, bounded.
    `personal`: the duel will be personal (rule 4), and whether the two pets share a personality. */
export function measuredDraw(stats: DrawStats, la: number, lb: number, model: number, personal?: { sameMind: boolean }): number {
  const tier = duelTier(la) === duelTier(lb);
  const p = stats.personal ?? { same: { draws: 0, duels: 0 }, mixed: { draws: 0, duels: 0 } };
  const s = personal ? p[tier && personal.sameMind ? "same" : "mixed"] : tier ? stats.same : stats.mixed;
  const blended = (s.draws + PRIOR * model) / (s.duels + PRIOR);
  return Math.min(DRAW_CEIL, Math.max(DRAW_FLOOR, blended));
}
