/* Free adoption codes for "Play as guest". A code is handed out only while the shelter (guests.kibble.near) can pay for
   it and every free code still waiting to be used, and a little is always left for what else the shelter pays for. */

export const FREE_NOTE = "Play as guest";
/** Left in the shelter so the free button can't spend it: enough for the five backup codes judges may need. */
export const SHELTER_RESERVE_NEAR = 4;
/** An unused free code stops holding its share of the shelter after this long. The code itself still works if the money is there. */
export const FREE_HOLD_MS = 24 * 60 * 60 * 1000;

export type FreeCodeRow = { created: number; note?: string; used?: unknown; revoked?: number };

export const waitingFreeCodes = (codes: FreeCodeRow[], now: number) => codes.filter((c) => c.note === FREE_NOTE && !c.used && !c.revoked && now - c.created < FREE_HOLD_MS).length;

/** How many more free pets the shelter can promise right now. */
export function freePetsLeft(balanceNear: number, costNear: number, waiting: number): number {
  if (!(balanceNear > 0) || !(costNear > 0)) return 0;
  return Math.max(0, Math.floor((balanceNear - SHELTER_RESERVE_NEAR) / costNear) - waiting);
}
