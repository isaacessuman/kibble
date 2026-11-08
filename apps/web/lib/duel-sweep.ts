import "server-only";
import { getDoc, putDoc } from "./db";
import { getDuel, hasPendingSettle, runDuel, type Duel } from "./arena";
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
type State = { cursor: number; top: number; seen: Record<string, number>; at: number; fail?: Record<string, { n: number; at: number }> };
const FINAL: Duel["status"][] = ["settled", "cancelled"];

export async function sweepDuels(now = Date.now(), budgetMs = 45_000): Promise<{ checked: number; ran: number[]; failed: Array<{ id: number; error: string }>; cursor: number; top: number; auto: string[] }> {
  // owners' auto-accept rules first (arena auto_accept; nothing on an arena from before it): those duels run below
  const auto = await runAutoAccepts({ limit: 3 }).catch((e: unknown) => [`auto-accept failed: ${e instanceof Error ? e.message.slice(0, 80) : "unknown"}`]);
  const st = (await getDoc<State>(KEY).catch(() => null)) ?? { cursor: 60, top: 74, seen: {}, at: 0 };
  const ran: number[] = [];
  const failed: Array<{ id: number; error: string }> = [];
  let checked = 0;
  // never past the first id after the newest duel seen (8 Nov scan: the cursor crept past the end while no duel was
  // new, and once more than LOOK_AHEAD past `top` the walk below never ran again, and accepted duels went unrun)
  const start = Math.min(st.cursor, st.top + 1);
  let cursor = start;
  let movable = true;
  let misses = 0;
  let fresh = 0; // duels that settled in the last half hour: the ratings take them in this pass
  const ready: number[] = []; // accepted duels past their grace, run after the walk (state saved first)
  const fail = st.fail ?? {};
  for (let id = start; id <= st.top + LOOK_AHEAD && Date.now() - now < budgetMs; id++) {
    const d = await getDuel(id).catch(() => undefined);
    checked++;
    if (d === undefined) { movable = false; continue; } // unreadable: look again next pass
    if (d === null) {
      // past the newest duel: a gap of misses means the end (a pruned id below `top` is just skipped)
      if (id > st.top && ++misses >= 2) break;
      if (movable && id === cursor && id <= st.top) cursor++;
      continue;
    }
    st.top = Math.max(st.top, id);
    if (FINAL.includes(d.status)) {
      // the result to both owners (once), then the cursor can move past it
      // only recent ones: the first pass over old duels must not announce results from days ago
      const endedAt = Number(BigInt(String((d as Duel & { settled_at?: string }).settled_at ?? "0")) / 1_000_000n);
      if (d.status === "settled" && now - endedAt < 6 * 3_600_000) await notifyDuel(d).catch(() => 0);
      if (d.status === "settled" && now - endedAt < 30 * 60_000) fresh++;
      // a settle that landed although its call errored: write its transcript from what was sent
      if (d.status === "settled" && now - endedAt < 6 * 3_600_000 && (await hasPendingSettle(id))) await runDuel(id).then(() => ran.push(id)).catch((e: unknown) => failed.push({ id, error: e instanceof Error ? e.message.slice(0, 120) : "finish failed" }));
      if (movable && id === cursor) cursor++;
      delete st.seen[id];
      continue;
    }
    movable = false;
    if (d.status === "open" || d.status === "accepted") await notifyDuel(d).catch(() => 0);
    if (d.status !== "accepted") continue;
    st.seen[id] ??= now;
    if (now - st.seen[id] < GRACE_MS) continue;
    ready.push(id);
  }
  // keep what the walk learned even if a slow run below is cut off
  for (const k of Object.keys(fail)) if (!(k in st.seen)) delete fail[k];
  await putDoc(KEY, "misc", { ...st, cursor, at: now, fail } satisfies State).catch(() => undefined);
  // one duel that keeps failing (an enclave down, a reply the contract refuses) must not eat every pass:
  // duels that haven't failed go first, and a failing one waits 2, 4, 8… minutes (at most 15) between tries
  const waitOf = (id: number) => { const f = fail[id]; return f ? Math.min(15, 2 ** f.n) * 60_000 : 0; };
  const due = ready.filter((id) => !fail[id] || now - fail[id].at >= waitOf(id)).sort((x, y) => (fail[x]?.n ?? 0) - (fail[y]?.n ?? 0) || x - y);
  for (const id of due) {
    if (Date.now() - now >= budgetMs) break;
    // counted as a failed try before it runs: a run the function's time limit cuts off still backs off
    const before = fail[id];
    fail[id] = { n: (before?.n ?? 0) + 1, at: Date.now() };
    await putDoc(KEY, "misc", { ...st, cursor, at: now, fail } satisfies State).catch(() => undefined);
    try {
      await runDuel(id);
      ran.push(id);
      delete fail[id];
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 120) : "failed";
      failed.push({ id, error });
      // waiting for a bell, another runner's lease, a draw not yet on chain, or a settle on its own retry
      // clock is not the duel failing: put its count back as it was
      if (/bell|being run|already running|next pass|can't be drawn yet|tried again in/i.test(error)) { if (before) fail[id] = before; else delete fail[id]; }
    }
  }
  if (due.length) await putDoc(KEY, "misc", { ...st, cursor, at: now, fail } satisfies State).catch(() => undefined);
  // a duel just settled here: the ratings take it in now rather than at the hour
  // whoever ran it (this sweep or the accepter's page), so a rating never waits for the hourly round
  if (ran.length || fresh) await refreshElo().catch(() => undefined);
  return { checked, ran, failed, cursor, top: st.top, auto };
}
