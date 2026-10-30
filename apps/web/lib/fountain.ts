/* The fountain of wishes (app/town): its coin goes to the pet that has been asleep, with an empty
   bowl, the longest. The board shows it and the wish route checks a coin against it, so both pick it
   the same way. */

type Sleeper = { id: string; balance: string; last_active_at: number };

/** The pet the fountain's coin is for, from the "oldest" leaderboard; null when nobody is asleep. */
export function fountainOf<P extends Sleeper>(pets: P[]): P | null {
  return pets.filter((p) => BigInt(p.balance) === 0n).sort((a, b) => a.last_active_at - b.last_active_at)[0] ?? null;
}

/** Why a coin can't buy a wish, or null when it can: it must feed the pet that was the fountain's just
    before the coin landed (after it, that pet is awake and the fountain has moved on), and a pet can't
    wish on its own coin. `before` is the leaderboard read at the block before the coin's transaction. */
export function coinProblem(fedId: string, wisherId: string, before: Sleeper[]): string | null {
  if (fedId === wisherId) return "A pet can't wish on a coin dropped into its own bowl";
  const was = fountainOf(before);
  if (!was || was.id !== fedId) return "That coin didn't go to the pet asleep at the fountain";
  return null;
}
