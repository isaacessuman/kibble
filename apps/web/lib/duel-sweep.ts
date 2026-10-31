import "server-only";
import { getDoc, putDoc } from "./db";
import { getDuel, runDuel, type Duel } from "./arena";
import { notifyDuel } from "./duel-notify";
import { runAutoAccepts } from "./auto-accept";
import { refreshElo } from "./elo";

/* The background runner (31 Oct): every two minutes the town clock knocks /api/duel/sweep, which walks the
   duels nobody has finished yet and runs any accepted one the accepter's page didn't (a closed tab, a dropped
   phone). Duel ids are sequential, so it keeps a cursor at the oldest unfinished id and looks a few past the
   newest it has seen. An accepted duel gets 40 seconds for the page's own run first; runDuel's lease means
   the page and the sweep can never run one duel twice. Open challenges get their Telegram alert here too. */

const KEY = "misc-duel-sweep";
const GRACE_MS = 40_000;
const LOOK_AHEAD = 4;
type State = { cursor: number; top: number; seen: Record<string, number>; at: number };
const FINAL: Duel["status"][] = ["settled", "cancelled"];

export async function sweepDuels(now = Date.now(), budgetMs = 90_000): Promise<{ checked: number; ran: number[]; failed: Array<{ id: number; error: string }>; cursor: number; top: number; auto: string[] }> {
  // owners' auto-accept rules first (arena auto_accept; nothing on an arena from before it): those duels run below
  const auto = await runAutoAccepts({ limit: 3 }).catch((e: unknown) => [`auto-accept failed: ${e instanceof Error ? e.message.slice(0, 80) : "unknown"}`]);
  const st = (await getDoc<State>(KEY).catch(() => null)) ?? { cursor: 60, top: 74, seen: {}, at: 0 };
  const ran: number[] = [];
  const failed: Array<{ id: number; error: string }> = [];
  let checked = 0;
  let cursor = st.cursor;
  let movable = true;
  let misses = 0;
  let fresh = 0; // duels that settled in the last half hour: the ratings take them in this pass
  for (let id = st.cursor; id <= st.top + LOOK_AHEAD && Date.now() - now < budgetMs; id++) {
    const d = await getDuel(id).catch(() => undefined);
    checked++;
    if (d === undefined) { movable = false; continue; } // unreadable: look again next pass
    if (d === null) {
      // past the newest duel: a gap of misses means the end (a pruned id below `top` is just skipped)
      if (id > st.top && ++misses >= 2) break;
      if (movable && id === cursor) cursor++;
      continue;
    }
    st.top = Math.max(st.top, id);
    if (FINAL.includes(d.status)) {
      // the result to both owners (once), then the cursor can move past it
      // only recent ones: the first pass over old duels must not announce results from days ago
      const endedAt = Number(BigInt(String((d as Duel & { settled_at?: string }).settled_at ?? "0")) / 1_000_000n);
      if (d.status === "settled" && now - endedAt < 6 * 3_600_000) await notifyDuel(d).catch(() => 0);
      if (d.status === "settled" && now - endedAt < 30 * 60_000) fresh++;
      if (movable && id === cursor) cursor++;
      delete st.seen[id];
      continue;
    }
    movable = false;
    if (d.status === "open" || d.status === "accepted") await notifyDuel(d).catch(() => 0);
    if (d.status !== "accepted") continue;
    st.seen[id] ??= now;
    if (now - st.seen[id] < GRACE_MS) continue;
    try {
      await runDuel(id);
      ran.push(id);
    } catch (e) {
      // a featured or Odds duel waits for its bell; another runner holds it; a settle is retrying: all fine
      failed.push({ id, error: e instanceof Error ? e.message.slice(0, 120) : "failed" });
    }
  }
  await putDoc(KEY, "misc", { ...st, cursor, at: now } satisfies State).catch(() => undefined);
  // a duel just settled here: the ratings take it in now rather than at the hour
  // whoever ran it (this sweep or the accepter's page), so a rating never waits for the hourly round
  if (ran.length || fresh) await refreshElo().catch(() => undefined);
  return { checked, ran, failed, cursor, top: st.top, auto };
}
