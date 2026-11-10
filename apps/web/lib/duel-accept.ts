/* Whether an accept really took (10 Nov: Paa Kofi vs Judge, duel #111). An accept_duel transaction "succeeds"
   even when the stake doesn't lock: the pets contract answers false, the arena logs "accept failed: stake not
   locked" and puts the duel back to open. The page had marked it "accepting" and, since a status never moves
   backwards there (a stale read must not bring the Accept button back), it showed "Locking both stakes" for
   ever. Here: after an accept, the chain's own status decides, and a duel back to open is said so. */

/** How far along a duel's status is, so a stale read never moves the page backwards. */
export const STAGE: Record<string, number> = { open: 0, locking: 0, accepting: 1, accepted: 2, settled: 3, cancelled: 3 };

/** Said when an accept went through but the arena couldn't lock the stake (the pets contract's lock_stake_for). */
export const ACCEPT_NOT_LOCKED = "The stake wasn't locked, so the duel didn't start and the challenge is still open. The pet may be listed for sale, asleep, short of food it can stake (food from a sponsor or Telegram Stars is for eating only), or over its level's stake limit counting its other duels.";

/** After this long with the chain saying "open", an accept the page sent is taken as one that didn't lock. */
export const ACCEPT_GRACE_MS = 8_000;

/** The page's duel status after a read of the chain's. `acceptSentAt`: when this page's accept call came back
    (null if it sent none). Forward moves always apply; a read behind the page is ignored as stale, except "open"
    after an accept this page sent, once the grace has passed: that accept didn't lock. */
export function mergeStatus(local: string, remote: string, acceptSentAt: number | null, now: number): string {
  if (local === remote || STAGE[remote] === undefined) return local;
  if (STAGE[remote] >= (STAGE[local] ?? 0)) return remote;
  if (remote === "open" && local === "accepting" && acceptSentAt !== null && now - acceptSentAt >= ACCEPT_GRACE_MS) return "open";
  return local;
}

export type AcceptResult = "accepted" | "open" | "unknown";

/** After an accept call came back: the duel's status on chain until it says one way or the other. "open" only
    when two reads in a row say so after a first wait, so a node a block behind can't call a good accept failed. */
export async function confirmAccept(read: () => Promise<string | null>, opts: { tries?: number; waitMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<AcceptResult> {
  const { tries = 10, waitMs = 1500, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = opts;
  let opens = 0;
  for (let i = 0; i < tries; i++) {
    await sleep(waitMs);
    const s = await read().catch(() => null);
    if (s === "accepted" || s === "settled") return "accepted";
    if (s === "cancelled") return "open";
    opens = s === "open" ? opens + 1 : 0;
    if (opens >= 2) return "open";
  }
  return "unknown";
}

/** The duel's status as the live feed has it (no-store), for confirmAccept in the browser. */
export const liveStatus = (duelId: number) => async (): Promise<string | null> => {
  const r = await fetch(`/api/duel/${duelId}/live`, { cache: "no-store" });
  if (r.status === 404) return "cancelled";
  if (!r.ok) return null;
  const d = (await r.json()) as { status?: string };
  return typeof d.status === "string" ? d.status : null;
};
