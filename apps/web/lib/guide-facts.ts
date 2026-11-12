/* Every number the How it works guide shows, mirrored from the code that enforces it (design B, Isaac
   3 Nov). The guide never types a figure: it reads FACTS, and lib/guide-facts.test.ts greps each one out of
   the Rust or TypeScript source it names, so a change to the contract fails the test before the page lies.
   Fees the admin may change (feed, duel, job, market) are read live from each contract's config on the page;
   the values here are the fallbacks and are tested against the defaults in the source. */

export type Fact = {
  key: string;
  /** what the page prints */
  value: number;
  unit?: string;
  says: string;
  /** source path from the repo root */
  file: string;
  /** a regex with one capture group that yields the literal in that file */
  pattern: string;
  /** how the captured literal becomes `value` (default: the integer itself) */
  scale?: "yoctoNear" | "bpsPct" | "nsDays";
};

const PETS = "contracts/pets/src/lib.rs";
const PET = "contracts/pets/src/pet.rs";

export const FACTS: Fact[] = [
  // birth and growth
  { key: "neglectDays", value: 3, unit: "days", says: "without a visit and a pet turns sad", file: PET, pattern: "const NEGLECT_DAYS: u64 = (\\d+);" },
  { key: "shelterDays", value: 14, unit: "days", says: "asleep and alone before the shelter", file: PET, pattern: "pub const ABANDON_DAYS: u64 = (\\d+);" },
  { key: "xpThought", value: 3, says: "XP for a thought", file: PETS, pattern: "if [^\\n]*MIN_THOUGHT_XP[^\\n]*\\{\\s*Self::grant_xp\\(&pet_id, pet, (\\d+)\\);" },
  { key: "xpMeal", value: 8, says: "XP for a meal", file: PETS, pattern: "grant_xp\\(pet_id, pet, (\\d+)\\);" },
  { key: "mealNear", value: 0.01, unit: "NEAR", says: "a meal that earns XP", file: PETS, pattern: "const MEAL: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "xpDuelWin", value: 40, says: "XP for winning a duel", file: PETS, pattern: "duel_xp \\{\\s*Self::grant_xp\\(&pet_id, pet, (\\d+)\\);" },
  { key: "xpDuelLoss", value: 10, says: "XP for losing a duel", file: PETS, pattern: "if duel_xp \\{\\s*Self::grant_xp\\(&pet_id, pet, (10)\\);" },
  { key: "xpJob", value: 30, says: "XP for a job, plus 2 a star", file: PETS, pattern: "Self::grant_xp\\(&pet_id, pet, (30)\\);" },
  { key: "xpBreed", value: 20, says: "XP to each parent of a litter", file: PETS, pattern: "const XP_BREED: u32 = (\\d+);" },
  { key: "mealXpPerDay", value: 3, says: "meals a day that earn XP", file: PETS, pattern: "const MEAL_XP_PER_DAY: u8 = (\\d+);" },
  { key: "duelXpPerDay", value: 3, says: "duels a day that earn XP", file: PETS, pattern: "const DUEL_XP_PER_DAY: u8 = (\\d+);" },
  { key: "jobXpPerDay", value: 3, says: "jobs a day that earn XP", file: PETS, pattern: "const JOB_XP_PER_DAY: u8 = (\\d+);" },
  { key: "brainXpPerDay", value: 100, says: "XP a day Kibble's brain may grant", file: PETS, pattern: "const BRAIN_XP_PER_DAY: u32 = (\\d+);" },
  { key: "xpRaceYou", value: 20, says: "XP when you beat your pet to the riddle", file: "apps/web/lib/race.ts", pattern: "winner === \"you\" \\? (\\d+)" },
  { key: "xpRacePet", value: 10, says: "XP when your pet beats you", file: "apps/web/lib/race.ts", pattern: "winner === \"pet\" \\? (\\d+)" },
  { key: "xpStreak", value: 15, says: "XP every third day in a row of care", file: "apps/web/lib/week.ts", pattern: "export const STREAK_XP = (\\d+);" },
  { key: "xpChampion", value: 40, says: "XP for the Sunday champion", file: "apps/web/lib/tournament.ts", pattern: "const XP_CHAMPION = (\\d+);" },
  { key: "xpFinalist", value: 15, says: "XP for the Sunday finalist", file: "apps/web/lib/tournament.ts", pattern: "const XP_FINALIST = (\\d+);" },
  { key: "xpSeason", value: 60, says: "XP for a season's champion", file: "apps/web/lib/odds-ops.ts", pattern: "const SEASON_XP = (\\d+);" },
  // breeding
  { key: "breedMinLevel", value: 2, says: "level both parents need", file: PETS, pattern: "const BREED_MIN_LEVEL: u32 = (\\d+);" },
  { key: "breedRestDays", value: 2, unit: "days", says: "both parents rest after a litter", file: PETS, pattern: "const BREED_COOLDOWN: u64 = (\\d+) \\* NANOS_PER_DAY;" },
  { key: "breedFeePct", value: 10, unit: "%", says: "of the stud fee to the treasury", file: PETS, pattern: "const BREED_FEE_BPS: u128 = ([\\d_]+);", scale: "bpsPct" },
  // money
  { key: "sponsoredLockDays", value: 30, unit: "days", says: "a sponsored pet's first bowl can be eaten, not cashed out", file: PETS, pattern: "const SPONSORED_LOCK_NS: u64 = (\\d+) \\* NANOS_PER_DAY;" },
  { key: "feederStorage", value: 0.001, unit: "NEAR", says: "set aside once for a new feeder's record", file: PETS, pattern: "const FEEDER_STORAGE: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "savingsFeePct", value: 10, unit: "%", says: "of the savings yield to Kibble", file: PETS, pattern: "pub\\(crate\\) const SAVINGS_FEE_BPS: u128 = ([\\d_]+);", scale: "bpsPct" },
  { key: "minJar", value: 1, unit: "NEAR", says: "to open a savings jar", file: "contracts/pets/src/savings.rs", pattern: "pub const MIN_JAR: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "minSave", value: 0.1, unit: "NEAR", says: "to top a jar up", file: "contracts/pets/src/savings.rs", pattern: "pub const MIN_SAVE: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "giftPerDay", value: 1, unit: "NEAR", says: "an owner may gift from the bowl a day", file: "contracts/pets/src/orders.rs", pattern: "pub const GIFT_PER_DAY: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "ordersDays", value: 90, unit: "days", says: "a standing order lasts at most", file: "contracts/pets/src/orders.rs", pattern: "pub const MAX_ORDERS_NS: u64 = (\\d+) \\* NANOS_PER_DAY;" },
  { key: "ordersRuns", value: 4, says: "runs a day a standing order may make", file: "contracts/pets/src/orders.rs", pattern: "pub const MAX_RUNS_PER_DAY: u8 = (\\d+);" },
  { key: "maxAward", value: 0.05, unit: "NEAR", says: "the most a single prize from the treasury", file: PETS, pattern: "const MAX_AWARD: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "maxAwardsDay", value: 0.2, unit: "NEAR", says: "the most in prizes a day", file: PETS, pattern: "const MAX_AWARDS_PER_DAY: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "holdDays", value: 45, unit: "days", says: "the longest a market may hold a pet", file: PETS, pattern: "const MAX_HOLD: u64 = (\\d+) \\* NANOS_PER_DAY;" },
  { key: "autoAcceptDeposit", value: 0.01, unit: "NEAR", says: "refundable deposit for duel rules", file: "contracts/arena/src/lib.rs", pattern: "const AUTO_ACCEPT_DEPOSIT: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "sponsorMin", value: 1, unit: "NEAR", says: "the least that sponsors a Sunday", file: "contracts/pets/src/looks.rs", pattern: "const MIN_SPONSOR: u128 = ([\\d_]+);", scale: "yoctoNear" },
  { key: "sponsorFeePct", value: 5, unit: "%", says: "of a Sunday sponsorship to the treasury", file: "contracts/pets/src/looks.rs", pattern: "const SPONSOR_FEE_BPS: u128 = ([\\d_]+);", scale: "bpsPct" },
  { key: "adoptIntentsPct", value: 2, unit: "%", says: "Kibble's fee on adopting from another chain", file: "apps/web/lib/intents-adopt.ts", pattern: "export const ADOPT_FEE_BPS = (\\d+);", scale: "bpsPct" },
  { key: "xpNextBase", value: 40, says: "XP to leave level 1", file: PET, pattern: "pub fn xp_to_next\\(level: u32\\) -> u32 \\{\\s*(\\d+) \\+ 20" },
  { key: "xpNextStep", value: 20, says: "more XP needed at each level", file: PET, pattern: "pub fn xp_to_next\\(level: u32\\) -> u32 \\{\\s*40 \\+ (\\d+)" },
  { key: "maxLevel", value: 50, says: "the top level", file: PET, pattern: "&& self\\.level < (\\d+) \\{" },
  // caps, moods and clocks
  { key: "capBaseMilli", value: 40, unit: "milliNEAR", says: "a level-1 pet's daily cap, in thousandths of a NEAR", file: "contracts/pets/src/policy.rs", pattern: "let milli = (\\d+) \\+ 20 \\*" },
  { key: "capStepMilli", value: 20, unit: "milliNEAR", says: "added to the daily cap each level", file: "contracts/pets/src/policy.rs", pattern: "let milli = 40 \\+ (\\d+) \\*" },
  { key: "capMaxMilli", value: 1000, unit: "milliNEAR", says: "the daily cap's ceiling", file: "contracts/pets/src/policy.rs", pattern: "milli\\.min\\((\\d+)\\)" },
  { key: "stakeCapDiv", value: 2, says: "a duel stake is the daily cap divided by", file: "contracts/pets/src/policy.rs", pattern: "daily_cap\\(level\\) / (\\d+)" },
  { key: "piecesPerNear", value: 32, says: "pieces of kibble in a NEAR", file: PET, pattern: "const PIECE: u128 = [\\d_]+ / (\\d+);" },
  { key: "bowlPieces", value: 8, says: "pieces a full bowl shows", file: PET, pattern: "\\(self\\.balance / PIECE\\)\\.min\\((\\d+)\\)" },
  { key: "hungryBelow", value: 3, says: "a pet is hungry under this many pieces", file: PET, pattern: "if self\\.kibble\\(\\) < (\\d+) \\{" },
  { key: "ghostDays", value: 7, unit: "days", says: "asleep before a pet shows as a ghost", file: "apps/web/lib/pets.ts", pattern: "export const GHOST_DAYS = (\\d+);" },
  { key: "duelRounds", value: 3, says: "rounds of sudden death at most", file: "contracts/arena/src/signed.rs", pattern: "pub const MAX_ROUNDS: u8 = (\\d+);" },
  { key: "signInDays", value: 30, unit: "days", says: "one wallet sign-in lasts", file: "apps/web/lib/auth.ts", pattern: "const ACCOUNT_TTL = (\\d+) \\* 24 \\* 60 \\* 60 \\* 1000;" },
  { key: "sundayHourUtc", value: 10, unit: "UTC", says: "the hour Sunday's bracket starts", file: "apps/web/lib/tournament.ts", pattern: "d\\.getUTCDate\\(\\) \\+ \\(7 - day\\), (\\d+)\\);" },
  { key: "unstakeEpochs", value: 4, says: "epochs (about 7 to 8 hours each) before unstaked NEAR comes back", file: "contracts/pets/src/savings.rs", pattern: "pub const UNLOCK_EPOCHS: u64 = (\\d+);" },
  { key: "hireNear", value: 0.01, unit: "NEAR", says: "an app pays to hire a pet", file: "apps/web/app/api/hire/[id]/route.ts", pattern: "const PRICE_YOCTO = ([\\d_]+)n;", scale: "yoctoNear" },
];

const byKey = new Map(FACTS.map((f) => [f.key, f]));
/** A fact's value; throws on a key the page invented, so a typo fails the build, not the reader. */
export function fact(key: string): number {
  const f = byKey.get(key);
  if (!f) throw new Error(`No guide fact ${key}`);
  return f.value;
}
export const factText = (key: string) => { const f = byKey.get(key)!; return `${f.value}${f.unit ? (f.unit === "%" ? "%" : ` ${f.unit}`) : ""}`; };

/* Birth odds under pets v18.1 and earlier (pets born before 3 Nov 2026): one random byte (0–255) per
   trait used modulo 100 (modulo 6 for species), so results 0–55 come up three times in 256 and 56–99
   twice. The page shows these exact numbers, worked out here by counting all 256 bytes. */
export const PALETTES = ["Butterscotch", "Mint", "Lilac", "Coral", "Sky", "Ink"] as const;
export const PALETTE_WEIGHTS = [24, 19, 19, 19, 14, 5] as const;
export const PERSONALITY_IDS = ["grumpy", "hype", "anxious", "sage", "sleepy", "detective", "poet", "cheeky"] as const;
export const PERSONALITY_WEIGHTS = [16, 15, 14, 12, 12, 11, 10, 10] as const;
export const SPECIES = ["cat", "pup", "frog", "owl", "bot", "blob"] as const;
export const TRAITS = ["crown", "halo", "shades", "sparkle"] as const;

const BYTES = Array.from({ length: 256 }, (_, b) => b);
const pct = (n: number) => Math.round((n / 256) * 1000) / 10;
/** Percent per entry of a weighted roll over `byte % 100` (the contract's `weighted`). */
export function weightedOdds(weights: readonly number[]): number[] {
  const counts = weights.map(() => 0);
  for (const b of BYTES) {
    const roll = b % 100; let acc = 0;
    for (let i = 0; i < weights.length; i++) { acc += weights[i]; if (roll < acc) { counts[i]++; break; } }
  }
  return counts.map(pct);
}
export const speciesOdds = () => SPECIES.map((_, k) => pct(BYTES.filter((b) => b % 6 === k).length));
/** Any rare trait at adoption (`byte % 100` below 20), and each of the four (below 5 each). */
export const traitOdds = () => ({ any: pct(BYTES.filter((b) => b % 100 < 20).length), each: Math.round((BYTES.filter((b) => b % 100 < 5).length / 256) * 10000) / 100 });
/** A litter's trait chance for the contract's 5, 25 and 50 (`byte % 100 < odds`), and a comet (`== 0`). */
export const breedTraitOdds = () => [5, 25, 50].map((o) => pct(BYTES.filter((b) => b % 100 < o).length));
export const cometOdds = () => Math.round((BYTES.filter((b) => b % 100 === 0).length / 256) * 10000) / 100;
export const freshPersonalityOdds = () => pct(BYTES.filter((b) => b % 5 === 0).length);

/* The fair roll (pets release of 3 Nov, contracts/pets/src/pet.rs `pick`): each trait reads its own bytes and
   rejects the ones past the largest multiple of its choices, so the odds are the written weights exactly (to
   within a billionth). Deployed 3 Nov 2026 (pets v18.2, code hash HTCsQAzuv4F8Nv9ha6Z9cxGo9uKfTe1sZpdi9Q1LG6N6), so
   this is the default; PETS_FAIR_ROLL=0 would show the v18.1 byte-modulo odds above (pets born before it). */
export const fairRollLive = () => process.env.PETS_FAIR_ROLL !== "0";
export type BirthOdds = { fair: boolean; species: number[]; palette: number[]; personality: number[]; traitAny: number; traitEach: number; breed: number[]; comet: number; fresh: number };
export function birthOdds(fair = fairRollLive()): BirthOdds {
  if (fair) return { fair, species: SPECIES.map(() => Math.round(1000 / 6) / 10), palette: [...PALETTE_WEIGHTS], personality: [...PERSONALITY_WEIGHTS], traitAny: 20, traitEach: 5, breed: [5, 25, 50], comet: 1, fresh: 20 };
  const t = traitOdds();
  return { fair, species: speciesOdds(), palette: weightedOdds(PALETTE_WEIGHTS), personality: weightedOdds(PERSONALITY_WEIGHTS), traitAny: t.any, traitEach: t.each, breed: breedTraitOdds(), comet: cometOdds(), fresh: freshPersonalityOdds() };
}
