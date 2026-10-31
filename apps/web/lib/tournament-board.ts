/* The Sunday bracket as a board (the tournament page's bracket, design 1 "Bracket board", Isaac's pick
   31 Oct): every round's matches from the seats and the winners so far, in commit order. The same rules
   as the contract (lib/signed-rules.ts slotPlan, nextSlot): round 1 pairs the seats as listed, an odd
   pet out waits for the next round (at its end), and each round pairs the winners in the order they won.
   A pet not known yet (a match still to play) is null. Pure, so it is tested on its own. */

export type BoardSlot = { round: number; index: number; k: number; a: string | null; b: string | null; winner: string | null };
export type BoardRound = { round: number; name: string; size: number; slots: BoardSlot[]; /** the odd pet out who waits for the next round (null while not known yet); see `hasBye` */ bye: string | null; hasBye: boolean };

/** What a round is called by how many pets are left in it. */
export function roundName(size: number, last: boolean): string {
  if (last || size === 2) return "Final";
  if (size <= 4) return "Semi-finals";
  if (size <= 8) return "Quarter-finals";
  return `Round of ${size}`;
}

/** The bracket for `seats` (round-1 order) with `winners` (pet ids, in commit order). */
export function board(seats: string[], winners: Array<string | null>): BoardRound[] {
  const out: BoardRound[] = [];
  let alive: Array<string | null> = seats.slice();
  let k = 0;
  for (let round = 1; alive.length > 1; round++) {
    const slots: BoardSlot[] = [];
    const next: Array<string | null> = [];
    for (let j = 0; j < Math.floor(alive.length / 2); j++) {
      const a = alive[2 * j], b = alive[2 * j + 1];
      const w = winners[k] ?? null;
      // a winner is only shown for a pair it belongs to (a stray record can't move a pet across the board)
      const winner = w && (w === a || w === b) ? w : null;
      slots.push({ round, index: j, k, a, b, winner });
      next.push(winner);
      k++;
    }
    const bye = alive.length % 2 === 1 ? alive[alive.length - 1] : null;
    if (alive.length % 2 === 1) next.push(bye);
    out.push({ round, name: "", size: alive.length, slots, bye, hasBye: alive.length % 2 === 1 });
    alive = next;
  }
  out.forEach((r, i) => (r.name = roundName(r.size, i === out.length - 1)));
  return out;
}

/** The seats a played bracket was drawn in, read back from its first round (and the pet that waited). */
export function seatsFromMatches(players: string[], matches: Array<{ round: number | string; a: string; b: string }>): string[] {
  const first = matches.filter((m) => Number(m.round) === 1).flatMap((m) => [m.a, m.b]);
  const rest = players.filter((p) => !first.includes(p));
  return [...first, ...rest];
}

/** The next match to be played (both pets known, no winner yet), or null. */
export const currentSlot = (rounds: BoardRound[]): BoardSlot | null => rounds.flatMap((r) => r.slots).find((s) => s.a && s.b && !s.winner) ?? null;

/** The pets still in: every seat not beaten in a match played so far. */
export function stillIn(seats: string[], rounds: BoardRound[]): Set<string> {
  const out = new Set(seats);
  for (const s of rounds.flatMap((r) => r.slots)) if (s.winner && s.a && s.b) out.delete(s.winner === s.a ? s.b : s.a);
  return out;
}
