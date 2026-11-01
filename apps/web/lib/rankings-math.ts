/* The leaderboard's boards (Isaac's pick 1 Nov: design 1 "Hall of fame stage", with every recommendation):
   each board ranks the town's pets by one thing that means something, all of it read from the chain, and
   compares with a daily snapshot for "this week" and each pet's move. Pure, so it is tested on its own. */

export type BoardKey = "skill" | "thriving" | "richest" | "champions" | "loved" | "oldest";
export const BOARDS: Array<{ key: BoardKey; label: string; unit: string; week: boolean }> = [
  { key: "skill", label: "Skill", unit: "rating", week: true },
  { key: "thriving", label: "Thriving", unit: "NEAR ahead", week: true },
  { key: "richest", label: "Richest", unit: "NEAR in the bowl", week: true },
  { key: "champions", label: "Champions", unit: "points", week: true },
  { key: "loved", label: "Most loved", unit: "feeders", week: true },
  { key: "oldest", label: "Oldest", unit: "days", week: false },
];

/** What a board knows about one pet. `value` orders it (higher first); `tie` breaks a tie (higher first). */
export type Entry = { id: string; value: number; tie?: number };
export type Ranked = Entry & { rank: number };

/** Higher first, then the tie-break, then the older pet (lower id). Equal values share no rank: the list is a list. */
export function rank(entries: Entry[]): Ranked[] {
  return [...entries]
    .sort((a, b) => b.value - a.value || (b.tie ?? 0) - (a.tie ?? 0) || Number(a.id) - Number(b.id))
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

/** The snapshot kept once a day: each board's value for each pet. */
export type Snapshot = { day: string; at: number; values: Partial<Record<BoardKey, Record<string, number>>> };

/** The snapshot to compare with: the newest at least six days old, else the oldest at least a day old
    (so the first week compares with what there is, and says since when). */
export function baseline(snaps: Snapshot[], now: number): Snapshot | null {
  const DAY = 86_400_000;
  const old = snaps.filter((s) => now - s.at >= DAY).sort((a, b) => b.at - a.at);
  return old.find((s) => now - s.at >= 6 * DAY) ?? old[old.length - 1] ?? null;
}

/** Each pet's move on a board since the baseline: places gained (positive) or lost; null for a pet that
    wasn't on the board then. */
export function moves(now: Ranked[], before: Record<string, number> | undefined): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  if (!before) { for (const e of now) out[e.id] = null; return out; }
  const then = rank(Object.entries(before).map(([id, value]) => ({ id, value })));
  const at = new Map(then.map((e) => [e.id, e.rank]));
  for (const e of now) out[e.id] = at.has(e.id) ? at.get(e.id)! - e.rank : null;
  return out;
}

/** "This week": what each pet gained on a board since the baseline (a pet new since then counts from 0). */
export function gains(now: Entry[], before: Record<string, number> | undefined): Entry[] {
  return now.map((e) => ({ id: e.id, value: e.value - (before?.[e.id] ?? (before ? 0 : e.value)), tie: e.value }));
}

/** Champions: a Sunday title is worth 10 points, a season point 1 (titles first, then the season). */
export const championPoints = (titles: number, seasonPoints: number) => titles * 10 + seasonPoints;

/** Thriving: what the pet earned on its own, less what its thoughts cost at today's price for its brain. */
export const thrivingValue = (earnedNear: number, thoughts: number, priceNear: number) => earnedNear - thoughts * priceNear;
