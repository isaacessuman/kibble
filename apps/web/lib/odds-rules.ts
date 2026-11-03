/* The odds contract's rules as numbers, named after the constants in contracts/odds/src (lib.rs, pool.rs).
   The contract does not expose them in a view, so they are mirrored here and a test (odds-rules.test.ts)
   reads the Rust source and fails when one drifts: the rules page shows these, never a typed number. */

export type Rule = { key: string; constant: string; file: "lib.rs" | "pool.rs"; rust: string; value: string; unit?: string; says: string };

export const RULES: Rule[] = [
  { key: "minTrade", constant: "MIN_TRADE", file: "lib.rs", rust: "10_000_000_000_000_000_000_000", value: "0.01", unit: "NEAR", says: "Smallest buy" },
  { key: "minSell", constant: "MIN_SELL", file: "lib.rs", rust: "1_000_000_000_000_000_000_000", value: "0.001", unit: "NEAR", says: "Smallest partial sell (or sell the whole position)" },
  { key: "feeRate", constant: "FEE_RATE_BPS", file: "lib.rs", rust: "600", value: "0.06", says: "Fee = 0.06 × p × (1 − p) per share (a sale at its average price; a buy at the price before it, 6% × (1 − p) of the amount)" },
  { key: "protocolCut", constant: "PROTOCOL_CUT_BPS", file: "lib.rs", rust: "5_000", value: "50%", says: "Kibble's share of the house half; the rest to the backers" },
  { key: "positionStorage", constant: "POSITION_STORAGE_V7", file: "lib.rs", rust: "6_000_000_000_000_000_000_000", value: "0.006", unit: "NEAR", says: "Storage for your first position in a market" },
  { key: "accountStorage", constant: "ACCOUNT_STORAGE", file: "lib.rs", rust: "4_000_000_000_000_000_000_000", value: "0.004", unit: "NEAR", says: "Storage for an account's trade history, once" },
  { key: "challenge", constant: "CHALLENGE_NS", file: "lib.rs", rust: "2 * 3_600_000_000_000", value: "2", unit: "hours", says: "Dispute window after a result is proposed" },
  { key: "challengeLong", constant: "CHALLENGE_LONG_NS", file: "lib.rs", rust: "NS_DAY", value: "1", unit: "day", says: "The long window, when the pool has a lot riding on the day" },
  { key: "bondMin", constant: "FLAG_BOND", file: "lib.rs", rust: "100_000_000_000_000_000_000_000", value: "0.1", unit: "NEAR", says: "Smallest dispute bond" },
  { key: "bondMax", constant: "FLAG_BOND_MAX", file: "lib.rs", rust: "1_000_000_000_000_000_000_000_000", value: "1", unit: "NEAR", says: "Largest dispute bond" },
  { key: "flagDeadline", constant: "FLAG_DEADLINE_NS", file: "lib.rs", rust: "3 * NS_DAY", value: "3", unit: "days", says: "The admin's time to rule, from the proposal" },
  { key: "bondRelease", constant: "BOND_RELEASE_NS", file: "lib.rs", rust: "14 * NS_DAY", value: "14", unit: "days", says: "A bond nobody ruled on comes back after" },
  { key: "rulingLock", constant: "RULING_LOCK_NS", file: "lib.rs", rust: "24 * 3_600_000_000_000", value: "24", unit: "hours", says: "An announced admin ruling waits in public" },
  { key: "notePause", constant: "NOTE_PAUSE_NS", file: "lib.rs", rust: "10 * 60_000_000_000", value: "10", unit: "min", says: "Trading pauses after a clarification note" },
  { key: "maxNotes", constant: "MAX_NOTES", file: "lib.rs", rust: "20", value: "20", says: "Notes a market may carry" },
  { key: "sealWindow", constant: "SEAL_WINDOW_NS", file: "lib.rs", rust: "2 * 3_600_000_000_000", value: "2", unit: "hours", says: "A duel's riddle seal must land within this of the bell" },
  { key: "minLifetime", constant: "MIN_LIFETIME_NS", file: "lib.rs", rust: "3_600_000_000_000", value: "1", unit: "hour", says: "A market trades for at least" },
  { key: "marketsPerDay", constant: "MAX_MARKETS_PER_DAY", file: "lib.rs", rust: "30", value: "30", says: "New markets in a UTC day" },
  { key: "openMarkets", constant: "MAX_OPEN_MARKETS", file: "lib.rs", rust: "100", value: "100", says: "Markets open at once" },
  { key: "dayReserve", constant: "MAX_DAY_RESERVE_BPS", file: "lib.rs", rust: "40_000", value: "4×", says: "A day's new markets may stake at most this much of the pool's value" },
  { key: "minReserve", constant: "MIN_RESERVE", file: "lib.rs", rust: "50_000_000_000_000_000_000_000", value: "0.05", unit: "NEAR", says: "Least a market puts at stake" },
  { key: "minOpen", constant: "MIN_OPEN_PPM", file: "lib.rs", rust: "20_000", value: "2%", says: "Lowest opening price of any outcome" },
  { key: "minOpenTwo", constant: "MIN_OPEN_PPM_TWO", file: "lib.rs", rust: "50_000", value: "5%", says: "Lowest opening price on a two-way (or duel) market" },
  { key: "maxOutcomes", constant: "MAX_OUTCOMES", file: "lib.rs", rust: "16", value: "16", says: "Most outcomes a market may have" },
  { key: "maxFills", constant: "MAX_FILLS", file: "lib.rs", rust: "10", value: "10", says: "Fills kept in your trade history" },
  { key: "tradeLog", constant: "TRADE_LOG", file: "lib.rs", rust: "60", value: "60", says: "Trades kept on a market's tape" },
  { key: "prune", constant: "PRUNE_AFTER_NS", file: "lib.rs", rust: "30 * NS_DAY", value: "30", unit: "days", says: "Tape and basis prunable after the close" },
  { key: "dustGrace", constant: "DUST_GRACE_NS", file: "lib.rs", rust: "180 * NS_DAY", value: "180", unit: "days", says: "Only rounding dust is swept, and only after" },
  { key: "maxSeasonWeeks", constant: "MAX_SEASON_WEEKS", file: "lib.rs", rust: "20", value: "20", says: "Sundays in a season at most" },
  { key: "brainLock", constant: "BRAIN_LOCK_NS", file: "lib.rs", rust: "NS_DAY", value: "1", unit: "day", says: "A change of brain waits in public" },
  { key: "refereeLock", constant: "REFEREE_LOCK_NS", file: "lib.rs", rust: "NS_DAY", value: "1", unit: "day", says: "A change of judge keys waits in public" },
  { key: "perfFee", constant: "PERF_FEE_BPS", file: "pool.rs", rust: "1_500", value: "15%", says: "Backers' fee on a gain when they withdraw" },
  { key: "minDeposit", constant: "MIN_DEPOSIT", file: "pool.rs", rust: "1_000_000_000_000_000_000_000_000", value: "1", unit: "NEAR", says: "Smallest backing deposit" },
];
export const rule = (key: string): Rule => { const r = RULES.find((x) => x.key === key); if (!r) throw new Error(`no rule ${key}`); return r; };
export const num = (key: string) => rule(key).value + (rule(key).unit ? ` ${rule(key).unit}` : "");
