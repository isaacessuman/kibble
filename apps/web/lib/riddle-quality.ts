import "server-only";
import { getDoc, listKeys, putDoc, releaseLease, takeLease } from "./db";
import { riddlePool, type Riddle } from "./riddles";
import {
  CATEGORIES, addPlays, categoryOf, categoryRecord, emptyStats, judgeBank, playsOfDuel, playsOfTournament,
  type Category, type Review, type RiddleQuality, type RiddleStats, type TournamentLike, type TranscriptLike,
} from "./riddle-quality-math";

/* The store side of riddle quality control (lib/riddle-quality-math.ts has the rules):
   - "misc-riddle-stats": per riddle, times drawn and times each side was right; per pet, its results by
     riddle; and every duel and Sunday already counted, so each hourly pass only reads what is new;
   - "misc-riddle-review": the one-off second-model pass over the bank (scripts/riddle-review.mjs): each
     riddle's category and whether it has another fair answer it doesn't accept;
   - "misc-riddle-quality": the verdict, rebuilt each pass: retired riddles with reasons, measured
     difficulties. Pools, the duels' next pool version and picks use it (inPlay). */

export const STATS_KEY = "misc-riddle-stats";
export const QUALITY_KEY = "misc-riddle-quality";
export const REVIEW_KEY = "misc-riddle-review";
/** the most new duels or Sundays one pass reads (the rest wait for the next hour) */
const PER_PASS = 150;

export type ReviewDoc = { at: number; model: string; riddles: Review };

export const riddleStats = async () => (await getDoc<RiddleStats>(STATS_KEY).catch(() => null)) ?? emptyStats();
export const riddleQuality = () => getDoc<RiddleQuality>(QUALITY_KEY).catch(() => null);
export const riddleReview = async () => (await getDoc<ReviewDoc>(REVIEW_KEY).catch(() => null))?.riddles ?? {};

/** Count the duels and Sundays settled since the last pass, then rebuild the quality verdict. */
export async function refreshRiddleStats(now = Date.now()): Promise<Record<string, unknown>> {
  const lease = await takeLease("misc-riddle-stats-run", 120_000).catch(() => false as const);
  if (!lease) return { busy: true };
  try {
    const stats = await riddleStats();
    const counted = new Set(stats.counted);
    const all = await riddlePool();
    const byId = new Map(all.map((r) => [r.id, r]));
    const byText = new Map(all.map((r) => [r.text.trim(), r]));
    // duel transcripts ("duel-<id>", written once at settlement) and finished Sundays ("misc-tournament-<week>")
    const duels = (await listKeys("duel-", 2000)).filter((k) => /^duel-\d+$/.test(k) && !counted.has(k));
    const sundays = (await listKeys("misc-tournament-2", 200)).filter((k) => /^misc-tournament-\d{4}-W\d+$/.test(k) && !counted.has(k));
    let plays = 0, read = 0;
    for (const key of [...sundays, ...duels].slice(0, PER_PASS)) {
      const doc = await getDoc<TranscriptLike | TournamentLike>(key).catch(() => undefined);
      if (doc === undefined) continue; // the store didn't answer: try again next pass
      read++;
      const p = !doc ? [] : key.startsWith("duel-") ? playsOfDuel(doc as TranscriptLike, (id) => byId.get(id)) : playsOfTournament(doc as TournamentLike, (t) => byText.get(t.trim()));
      addPlays(stats, p);
      plays += p.length;
      stats.counted.push(key);
    }
    stats.at = now;
    if (read) await putDoc(STATS_KEY, "misc", stats);
    // the duel pools are built from the checked bank only (lib/duel-pool-versions.ts): held to the floor too
    const { checkedBank } = await import("./riddle-factory");
    const checked = await checkedBank().then((b) => new Set(b.map((r) => r.id)), () => null);
    const quality = judgeBank(all, stats, await riddleReview(), now, checked ? [checked] : []);
    await putDoc(QUALITY_KEY, "misc", quality);
    return { counted: read, plays, waiting: Math.max(0, duels.length + sundays.length - read), riddles: Object.keys(stats.riddles).length, retired: Object.keys(quality.retired).length, refiled: Object.keys(quality.difficulty).length };
  } finally {
    await releaseLease("misc-riddle-stats-run", lease);
  }
}

/** Each category's id → category map for every riddle in the pool (its tag, the review's, the keyword rules'). */
async function categoriesById(): Promise<Map<string, Category>> {
  const [all, review] = await Promise.all([riddlePool(), riddleReview()]);
  return new Map(all.map((r: Riddle) => [r.id, categoryOf(r, review)]));
}

/** A pet's riddle record by category, from real duels and Sundays only: right answers out of total. */
export async function petCategoryRecord(petId: string): Promise<{ pet: string; at: number; total: { right: number; total: number }; categories: Array<{ category: Category; right: number; total: number }> }> {
  const [stats, cats] = await Promise.all([riddleStats(), categoriesById()]);
  const rec = categoryRecord(stats.pets[petId], (id) => cats.get(id));
  const categories = CATEGORIES.map((category) => ({ category, ...rec[category] }));
  const total = categories.reduce((s, c) => ({ right: s.right + c.right, total: s.total + c.total }), { right: 0, total: 0 });
  return { pet: petId, at: stats.at, total, categories };
}
