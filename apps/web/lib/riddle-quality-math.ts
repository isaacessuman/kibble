import { isCorrect } from "./riddle-match";

/* Riddle quality control (31 Oct, Isaac: duels must be fair and informative, since Kibble Odds and the
   pet market price pets by their record). From every settled duel and Sunday match: how often each riddle
   was drawn and how often each side got it right. From that:
   - retire riddles that tell nothing (both pets right in 90% or more of at least 6 draws, or neither) or
     are ambiguous (the judge and the plain-words match disagree more than once, or a second model found
     another fair answer the riddle doesn't accept);
   - file each riddle at the difficulty its measured solve rate shows, once it has enough draws;
   - tag each riddle with one category, so each pet's record by kind of riddle shows from real results.
   The duels' next pool version (lib/duel-pool-versions.ts) leaves the retired riddles out and files the
   rest at their measured difficulty. No server-only imports: the tests use it. */

export const CATEGORIES = ["word play", "logic", "objects", "nature", "numbers", "science", "everyday"] as const;
export type Category = (typeof CATEGORIES)[number];
export const isCategory = (c: unknown): c is Category => typeof c === "string" && (CATEGORIES as readonly string[]).includes(c);

type Text = { text: string; answer: string };
const has = (s: string, re: RegExp) => re.test(s.toLowerCase());
const NATURE = /\b(tree|trees|leaf|leaves|flower|seed|grass|river|sea|ocean|wave|rain|snow|snowman|cloud|clouds|wind|storm|weather|mountain|forest|egg|bird|bee|fish|cat|dog|cow|frog|spider|web|horse|owl|animal|caterpillar|butterfly|tide|icicle|ice|fire|volcano|desert|sand|pearl|shell|feather|nest|garden|soil|stone|rock|honey)s?\b/;
const SCIENCE = /\b(echo|shadow|gravity|magnet|electric\w*|lightning|thunder|rainbow|sun|moon|star|stars|planet|earth|orbit|comet|atom|oxygen|steam|vapor|vapour|temperature|thermometer|reflection|mirror|light|sound|heart|brain|lungs|breath|blood|bones?|skeleton|teeth|tooth|eye|eyes|fingerprint|dna|eclipse|telescope|compass|battery|melt\w*|freez\w*|evaporat\w*)\b/;
const EVERYDAY = /\b(tomorrow|yesterday|today|time|age|silence|secret|promise|name|footsteps|hole|darkness|dark|nothing|future|past|joke|dream|sleep|word|news|cold|hunger|memory|mistake|smile|age|birthday|friend|friendship|trust|question|answer|wait|queue|traffic|breakfast|dinner|lunch|bill|money|coin|stamp)\b/;

/** One category by keyword rules: letters and spelling make word play; counting makes numbers; "how can",
    family puzzles and a person's situation make logic; then the answer's kind (nature, science, everyday
    ideas), and a made thing (a clock, a towel) is an object. The one-off model pass
    (scripts/riddle-review.mjs) overrides this for the riddles it read. */
export function keywordCategory(r: Text): Category {
  const t = r.text, a = r.answer;
  if (has(t, /\b(letters?|spell\w*|alphabet|vowels?|syllables?|words?|rhymes?|backwards?|anagram|palindrome)\b/) || has(a, /\b(letter|the letter|word|spelling|alphabet)\b/) || /^(the )?letter [a-z]$/i.test(a.trim())) return "word play";
  if (has(t, /\b(how many|how much|count|counting|numbers?|digits?|odd|even|half|halves|dozen|twice|double|plus|minus|add|subtract|multiply|divide|sum|total|percent)\b/) || has(a, /^\d+$|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|number|half|dozen)\b/)) return "numbers";
  if (has(t, /\b(how (can|could|is it possible|did|does)|explain|who is|whose|which (one|door|road|box)|a man|a woman|father|mother|son|daughter|brother|sister|uncle|aunt|grandfather|grandmother|doctor|surgeon|prisoner|guard|truth|lies|liar)\b/)) return "logic";
  if (has(a, SCIENCE)) return "science";
  if (has(a, NATURE)) return "nature";
  if (has(a, EVERYDAY)) return "everyday";
  return "objects";
}

/** A riddle's category: its own tag, then the model pass's, then the keyword rules. */
export const categoryOf = (r: Text & { id?: string; category?: string }, review?: Record<string, { category?: string }>): Category =>
  isCategory(r.category) ? r.category : isCategory(r.id && review?.[r.id]?.category) ? (review![r.id!].category as Category) : keywordCategory(r);

// ------------------------------------------------------------------ stats

/** One riddle drawn once: which pets answered, whether each was right, and where the verdict came from:
    "judge" (the signed judge said right/wrong per side) or "match" (only a winner was ruled, so each side
    is read with isCorrect). `mismatch` counts sides where a judge's word and isCorrect disagree. */
export type Play = {
  riddle: string; pets: [string, string]; right: [boolean, boolean]; source: "judge" | "match";
  mismatch?: { judgeWrongButMatches: number; judgeRightButNoMatch: number };
};

export type RiddleStat = {
  draws: number; rightA: number; rightB: number; bothRight: number; noneRight: number; judged: number;
  judgeWrongButMatches: number; judgeRightButNoMatch: number;
};
export type RiddleStats = {
  at: number; v: 1;
  /** every source already counted: "duel-<id>" (a duel transcript), "tournament-<week>" (a finished Sunday) */
  counted: string[];
  riddles: Record<string, RiddleStat>;
  /** each pet's results by riddle id: [right, total] */
  pets: Record<string, Record<string, [number, number]>>;
};
export const emptyStats = (): RiddleStats => ({ at: 0, v: 1, counted: [], riddles: {}, pets: {} });
const emptyStat = (): RiddleStat => ({ draws: 0, rightA: 0, rightB: 0, bothRight: 0, noneRight: 0, judged: 0, judgeWrongButMatches: 0, judgeRightButNoMatch: 0 });

/** Fold plays into the stats (in place) and return them. */
export function addPlays(stats: RiddleStats, plays: Play[]): RiddleStats {
  for (const p of plays) {
    const s = (stats.riddles[p.riddle] ??= emptyStat());
    s.draws++;
    if (p.right[0]) s.rightA++;
    if (p.right[1]) s.rightB++;
    if (p.right[0] && p.right[1]) s.bothRight++;
    if (!p.right[0] && !p.right[1]) s.noneRight++;
    if (p.source === "judge") s.judged++;
    s.judgeWrongButMatches += p.mismatch?.judgeWrongButMatches ?? 0;
    s.judgeRightButNoMatch += p.mismatch?.judgeRightButNoMatch ?? 0;
    p.pets.forEach((pet, i) => {
      if (!pet) return;
      const rec = ((stats.pets[pet] ??= {})[p.riddle] ??= [0, 0]);
      rec[1]++;
      if (p.right[i]) rec[0]++;
    });
  }
  return stats;
}

type RiddleLike = { id: string; answer: string; accepted: string[] };
/** A judge's per-side verdict next to the plain-words match: the disagreements, side by side. */
function judged(riddle: RiddleLike | undefined, answers: [string, string], right: [boolean, boolean]) {
  const m = { judgeWrongButMatches: 0, judgeRightButNoMatch: 0 };
  if (!riddle) return m;
  answers.forEach((ans, i) => {
    const match = isCorrect(ans ?? "", riddle);
    if (match && !right[i]) m.judgeWrongButMatches++;
    if (!match && right[i]) m.judgeRightButNoMatch++;
  });
  return m;
}

/** The shape of a settled duel transcript this needs (lib/arena.ts DuelTranscript, with the sudden-death
    rounds when the duel had them). */
export type TranscriptLike = {
  duelId: number; riddle: { id: string }; answers: { a: string; b: string }; pets: { a: { id: string }; b: { id: string } };
  referee?: { winner?: string };
  signed?: { riddle?: { id: string; answer: string; accepted: string[] }; decision?: { correct?: { a: boolean; b: boolean } } };
  rounds?: Array<{ riddle: { id: string }; answers: { a: string; b: string }; correct: { a: boolean; b: boolean } }>;
};

/** The plays in one duel: each sudden-death round, else the judged first round, else round one read by
    isCorrect against the riddle's accepted answers. */
export function playsOfDuel(t: TranscriptLike, byId: (id: string) => RiddleLike | undefined): Play[] {
  const pets: [string, string] = [t.pets?.a?.id, t.pets?.b?.id];
  if (t.rounds?.length) {
    return t.rounds.map((r) => {
      const right: [boolean, boolean] = [!!r.correct.a, !!r.correct.b];
      const answers: [string, string] = [r.answers.a, r.answers.b];
      return { riddle: r.riddle.id, pets, right, source: "judge" as const, mismatch: judged(byId(r.riddle.id), answers, right) };
    });
  }
  const id = t.riddle?.id;
  if (!id) return [];
  const answers: [string, string] = [t.answers?.a ?? "", t.answers?.b ?? ""];
  const c = t.signed?.decision?.correct;
  if (c) {
    const right: [boolean, boolean] = [!!c.a, !!c.b];
    return [{ riddle: id, pets, right, source: "judge", mismatch: judged(t.signed?.riddle ?? byId(id), answers, right) }];
  }
  const r = t.signed?.riddle ?? byId(id);
  if (!r) return [];
  return [{ riddle: id, pets, right: [isCorrect(answers[0], r), isCorrect(answers[1], r)], source: "match" }];
}

/** The shape of a finished Sunday this needs (lib/tournament.ts Tournament). */
export type TournamentLike = { week: string; matches: Array<{ a: string; b: string; riddle: string; answerA: string; answerB: string; proof?: { riddle: { id: string; answer: string; accepted: string[] } } }> };

/** The plays in a Sunday: each match's riddle (by its proof, else found by its text), read by isCorrect. */
export function playsOfTournament(t: TournamentLike, byText: (text: string) => RiddleLike | undefined): Play[] {
  const out: Play[] = [];
  for (const m of t.matches ?? []) {
    const r = m.proof?.riddle ?? byText(m.riddle);
    if (!r || !m.a || !m.b) continue;
    out.push({ riddle: r.id, pets: [m.a, m.b], right: [isCorrect(m.answerA ?? "", r), isCorrect(m.answerB ?? "", r)], source: "match" });
  }
  return out;
}

// ------------------------------------------------------------------ retire and file

export const RULES = {
  /** the fewest draws before a riddle can be retired as telling nothing */
  minDrawsToRetire: 6,
  /** both right (or both wrong) in at least this share of draws tells nothing */
  tellsNothing: 0.9,
  /** the judge and the plain-words match disagreeing more than this many times is ambiguous */
  maxMismatches: 1,
  /** the fewest draws before the measured solve rate files a riddle */
  minDrawsToFile: 8,
  /** solve rate (share of answers right) at or above which a riddle is easy, then medium; below, hard */
  easyAt: 0.75,
  mediumAt: 0.4,
  /** a pool never shrinks below this many riddles by retirement: the least-bad retired ones stay */
  minPool: 12,
};

export type Review = Record<string, { category?: string; ambiguous?: boolean; alternatives?: string[]; model?: string }>;
export type Retired = { reasons: string[]; draws: number };
export type RiddleQuality = {
  at: number; v: 1;
  retired: Record<string, Retired>;
  /** riddles filed at their measured difficulty (1 easy, 2 medium, 3 hard), where that differs from the authored one */
  difficulty: Record<string, 1 | 2 | 3>;
  /** each riddle's measured solve rate, where it has enough draws to file it */
  solveRate: Record<string, number>;
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
export const solveRate = (s: RiddleStat) => (s.draws ? (s.rightA + s.rightB) / (2 * s.draws) : 0);

/** Why a riddle should be retired, from its stats and the model review; empty when it stays. */
export function retireReasons(s: RiddleStat | undefined, review?: Review[string]): string[] {
  const out: string[] = [];
  if (s && s.draws >= RULES.minDrawsToRetire) {
    if (s.bothRight / s.draws >= RULES.tellsNothing) out.push(`tells nothing: both pets right in ${s.bothRight} of ${s.draws} draws (${pct(s.bothRight / s.draws)})`);
    if (s.noneRight / s.draws >= RULES.tellsNothing) out.push(`tells nothing: neither pet right in ${s.noneRight} of ${s.draws} draws (${pct(s.noneRight / s.draws)})`);
  }
  if (s && s.judgeWrongButMatches + s.judgeRightButNoMatch > RULES.maxMismatches) {
    out.push(`ambiguous: the judge and the accepted answers disagreed ${s.judgeWrongButMatches + s.judgeRightButNoMatch} times (${s.judgeWrongButMatches} ruled wrong though accepted, ${s.judgeRightButNoMatch} ruled right though not accepted)`);
  }
  if (review?.ambiguous) out.push(`ambiguous: ${review.model ?? "a second model"} found another fair answer${review.alternatives?.length ? ` (${review.alternatives.slice(0, 3).join(", ")})` : ""}`);
  return out;
}

/** The difficulty a solve rate shows. */
export const measuredDifficulty = (rate: number): 1 | 2 | 3 => (rate >= RULES.easyAt ? 1 : rate >= RULES.mediumAt ? 2 : 3);

/** The quality verdict for a bank: retired riddles with reasons, measured difficulties. No pool may drop under
    RULES.minPool riddles in play (or all it has, if fewer), by retirement or by riddles moving to another
    difficulty: a pool that would keeps its own riddles from moving out first (when the pool they'd go to
    can spare them), then its least-bad retired riddles (ambiguous ones go first). `groups` are the lists
    pools are built from (the whole bank for Sundays, the checked bank for duels); each is held to the floor. */
export function judgeBank(bank: Array<{ id: string; difficulty: number }>, stats: RiddleStats, review: Review = {}, at = Date.now(), groups: Array<Set<string>> = []): RiddleQuality {
  const q: RiddleQuality = { at, v: 1, retired: {}, difficulty: {}, solveRate: {} };
  for (const r of bank) {
    const s = stats.riddles[r.id];
    if (s && s.draws >= RULES.minDrawsToFile) {
      const rate = solveRate(s);
      q.solveRate[r.id] = Math.round(rate * 1000) / 1000;
      const d = measuredDifficulty(rate);
      if (d !== r.difficulty) q.difficulty[r.id] = d;
    }
    const why = retireReasons(s, review[r.id]);
    if (why.length) q.retired[r.id] = { reasons: why, draws: s?.draws ?? 0 };
  }
  const lists = [bank, ...groups.map((g) => bank.filter((r) => g.has(r.id)))];
  const at_ = (r: { id: string; difficulty: number }) => q.difficulty[r.id] ?? r.difficulty;
  const live = (list: typeof bank, d: number) => list.filter((r) => at_(r) === d && !q.retired[r.id]).length;
  const floor = (list: typeof bank, d: number) => Math.min(RULES.minPool, list.filter((r) => r.difficulty === d || at_(r) === d).length);
  // twice over: putting one pool right can only take from pools that could spare it, but a second pass
  // settles any group the first one touched
  for (let pass = 0; pass < 2; pass++) for (const list of lists) for (const d of [1, 2, 3]) {
    // 1. its own riddles stay instead of moving away, while the pool they'd join keeps its floor in every list
    const leaving = list.filter((r) => r.difficulty === d && at_(r) !== d && !q.retired[r.id]);
    while (live(list, d) < floor(list, d) && leaving.length) {
      const r = leaving.shift()!;
      const to = at_(r);
      if (lists.some((l) => l.some((x) => x.id === r.id) && live(l, to) - 1 < floor(l, to))) continue;
      delete q.difficulty[r.id];
    }
    // 2. then its least-bad retired riddles come back (one that was also re-filed elsewhere comes back here)
    const back = list.filter((r) => q.retired[r.id] && (at_(r) === d || r.difficulty === d)).sort((a, b) => {
      const amb = (id: string) => (q.retired[id].reasons.some((x) => x.startsWith("ambiguous")) ? 1 : 0);
      return amb(a.id) - amb(b.id) || q.retired[a.id].draws - q.retired[b.id].draws;
    });
    while (live(list, d) < floor(list, d) && back.length) {
      const r = back.shift()!;
      delete q.retired[r.id];
      if (at_(r) !== d) delete q.difficulty[r.id];
    }
  }
  return q;
}

/** The riddles in play: the retired ones left out, each filed at its measured difficulty (else its own).
    Pools are built from this (lib/duel-pools.ts poolsOf); a riddle's Merkle leaf never includes its
    difficulty, so filing it elsewhere changes which pool it is in, never its leaf. */
export function inPlay<R extends { id: string; difficulty: number }>(bank: R[], q?: Pick<RiddleQuality, "retired" | "difficulty"> | null): R[] {
  if (!q) return bank;
  return bank.filter((r) => !q.retired[r.id]).map((r) => (q.difficulty[r.id] && q.difficulty[r.id] !== r.difficulty ? { ...r, difficulty: q.difficulty[r.id] } : r));
}

/** A pet's record by category: right and total answers, from its results by riddle. */
export function categoryRecord(byRiddle: Record<string, [number, number]> | undefined, categoryOfId: (id: string) => Category | undefined): Record<Category, { right: number; total: number }> {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, { right: 0, total: 0 }])) as Record<Category, { right: number; total: number }>;
  for (const [id, [right, total]] of Object.entries(byRiddle ?? {})) {
    const c = categoryOfId(id);
    if (!c) continue;
    out[c].right += right;
    out[c].total += total;
  }
  return out;
}
