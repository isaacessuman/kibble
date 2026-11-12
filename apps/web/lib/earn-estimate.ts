/* The /money estimator (Isaac's pick A, 12 Nov): what a year of each way to earn could come to, as a range
   from a bad run to a good one, never one big number. Every rate here is the contract's or the site's own:
   - duels: the winner takes the loser's stake less the arena's 10% fee (arena get_config, fee_bps 1000)
   - Kibble Odds: a buy pays about 6% × (1 − price) in fees (lib/odds-math.ts), so 3% at even odds
   - savings jar: rNEAR's rate less Kibble's 10% of the yield (contracts/pets savings)
   - stud fee: the stud's owner gets 90% (contracts/pets breed)
   - a thought: thoughtNear(level) from lib/pets.ts, paid from the bowl */
import { thoughtNear } from "./pets";

export const DUEL_FEE = 0.1;
export const ODDS_FEE_AT_EVEN = 0.06 * (1 - 0.5);
export const JAR_CUT = 0.1;
export const STUD_SHARE = 0.9;
/** How far the bad and the good run sit from the win rate the player expects, in points. */
export const SWING = 0.1;

export type EstimateIn = {
  /** rNEAR's APY in percent, read live (null: not known just now) */
  apy: number | null;
  /** NEAR staked as rNEAR from the player's own wallet */
  wallet: number;
  /** NEAR in the pet's savings jar */
  jar: number;
  duelsPerWeek: number; stake: number; /** the share of decided duels the pet wins, 0..1 */ duelWin: number;
  betsPerWeek: number; betSize: number; /** the share of even-odds bets the player gets right, 0..1 */ betWin: number;
  studFee: number; studsPerMonth: number;
  thoughtsPerDay: number; level: number;
};
export type Range = { low: number; mid: number; high: number };
export type Line = { id: string; label: string; to: "wallet" | "bowl"; year: Range };
export type Estimate = { lines: Line[]; wallet: Range; bowl: Range; total: Range };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const flat = (v: number): Range => ({ low: v, mid: v, high: v });
const add = (a: Range, b: Range): Range => ({ low: a.low + b.low, mid: a.mid + b.mid, high: a.high + b.high });

/** One decided duel's expected result for a stake and a win rate. */
export const duelEdge = (stake: number, win: number) => stake * ((1 - DUEL_FEE) * win - (1 - win));
/** One even-odds bet: a win pays the stake back twice, less the fee taken on the way in. */
export const betEdge = (size: number, win: number) => size * (win * 2 * (1 - ODDS_FEE_AT_EVEN) - 1);

export function estimate(i: EstimateIn): Estimate {
  const rate = (i.apy ?? 0) / 100;
  const swing = (edge: (w: number) => number, w: number, per: number): Range =>
    ({ low: per * edge(clamp01(w - SWING)), mid: per * edge(clamp01(w)), high: per * edge(clamp01(w + SWING)) });
  const lines: Line[] = [
    { id: "rnear", label: "rNEAR from your wallet", to: "wallet", year: flat(i.wallet * rate) },
    { id: "jar", label: "Savings jar", to: "bowl", year: flat(i.jar * rate * (1 - JAR_CUT)) },
    { id: "duels", label: "Riddle duels", to: "bowl", year: swing((w) => duelEdge(i.stake, w), i.duelWin, i.duelsPerWeek * 52) },
    { id: "bets", label: "Kibble Odds bets", to: "wallet", year: swing((w) => betEdge(i.betSize, w), i.betWin, i.betsPerWeek * 52) },
    { id: "stud", label: "Stud fees", to: "bowl", year: flat(i.studFee * STUD_SHARE * i.studsPerMonth * 12) },
    { id: "thoughts", label: "Its thoughts", to: "bowl", year: flat(-i.thoughtsPerDay * thoughtNear(Math.max(1, i.level)) * 365) },
  ];
  const sum = (to?: "wallet" | "bowl") => lines.filter((l) => !to || l.to === to).reduce((a, l) => add(a, l.year), flat(0));
  return { lines, wallet: sum("wallet"), bowl: sum("bowl"), total: sum() };
}
