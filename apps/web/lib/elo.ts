import "server-only";
import { getDoc, listDocs, listPrefix, putDoc, releaseLease, takeLease } from "./db";
import { cached, forget } from "./near";
import { getDuel, openDuels, type Duel, type DuelTranscript } from "./arena";
import type { Tournament } from "./tournament";
import { bestOpponents, computeTable, unrated, type EloTable, type Game, type PetRating } from "./elo-math";

export * from "./elo-math";

/* Skill ratings (31 Oct; the math is lib/elo-math.ts). The games come from three places, joined by duel id:
   - the arena itself (get_duel for every id): each settled duel with its owners, winner and settle time.
     Complete for every duel still on chain; ended duels are pruned after 30 days (lib/arena-prune.ts).
   - the duel transcripts in the docs store (duel-ID): every duel this server ran, kept after a prune. A
     duel known only from here takes its owners from the ledger (lib/ledger.ts), as they were when it settled.
   - the Sunday tournaments (misc-tournament-WEEK): every match, in bracket order. Their pairings are drawn by
     the bracket, not chosen by an owner, so they count whoever owns the pets; a walkover doesn't count.
   The table is kept in one doc (misc-elo), refreshed by the hourly round and after each duel settles: only
   new duel ids and duels still in play are read again from the chain. */

const KEY = "misc-elo";
const LEASE = "misc-elo-run";
/** a run of empty ids past the newest known duel before the scan stops: a cancelled or expired challenge is
    deleted, and on 31 Oct ids 39–62 were all gone */
const GAP = 40;
const PER_PASS = 400;
const WALKOVER = "The other pet has left the town.";

type Store = { games: Record<string, Game>; pending: number[]; maxId: number; table: EloTable; at: number };
const empty = (): Store => ({ games: {}, pending: [], maxId: 0, table: { pets: {}, games: 0, skipped: 0, at: 0 }, at: 0 });
type View = Duel & { settled_at?: string | null };
const LIVE = new Set<Duel["status"]>(["open", "accepted", "locking", "accepting"]);

/** A duel ended without being played (the owners' day-later draw): left out of the ratings. */
export const unplayed = (d: { reason?: string | null }) => /^No verdict within a day/.test(d.reason ?? "");
const fromChain = (d: View, transcriptAt?: number): Game => ({
  id: `duel-${d.id}`, seq: d.id, source: "duel", a: d.pet_a, b: d.pet_b, winner: d.winner ?? "draw", ownerA: d.owner_a, ownerB: d.owner_b,
  // the arena's settle time where it has one (duels since 28 Oct), else the transcript's, else when it was made
  at: d.settled_at ? Math.floor(Number(d.settled_at) / 1e6) : transcriptAt ?? Math.floor(d.created_at / 1e6),
});

/** Who owned a pet at `t`, from the ledger's changes of hands. */
function ownerAt(owners: Record<string, Array<{ owner: string; since: number }>>, pet: string, t: number): string | null {
  let who: string | null = null;
  for (const o of owners[pet] ?? []) if (o.since <= t) who = o.owner;
  return who;
}

async function inBatches<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += n) out.push(...(await Promise.all(xs.slice(i, i + n).map(f))));
  return out;
}

/** Fold new games in and recompute the table. Safe to call any time; one run at a time. */
export async function refreshElo(now = Date.now()): Promise<{ games: number; pets: number; added: number; busy?: boolean }> {
  const held = await takeLease(LEASE, 120_000).catch(() => false as const);
  if (!held) return { games: 0, pets: 0, added: 0, busy: true };
  try {
    const s = (await getDoc<Store>(KEY).catch(() => null)) ?? empty();
    const before = Object.keys(s.games).length;
    const transcripts = new Map((await listDocs<DuelTranscript>("duel", 1000).catch(() => [])).map((d) => [d.data.duelId, d.data]));

    // the chain: duels still in play, then new ids until a run of empty ones
    const pending = new Set<number>();
    const look = async (id: number) => {
      const d = (await getDuel(id)) as View | null;
      if (d?.status === "settled" && !unplayed(d)) s.games[`duel-${id}`] = fromChain(d, transcripts.get(id)?.settledAt);
      else if (d?.status === "settled") delete s.games[`duel-${id}`];
      else if (d && LIVE.has(d.status)) pending.add(id);
      return d;
    };
    await inBatches(s.pending, 5, look);
    // read at least up to the newest duel anything knows of (a transcript, an open challenge)
    const known = Math.max(0, ...transcripts.keys(), ...(await openDuels().catch(() => [] as Duel[])).map((d) => d.id));
    // at most PER_PASS new ids a pass, so a chain that answers every id can't hold the round up; the rest wait an hour
    const stop = Math.max(known, s.maxId) + PER_PASS;
    for (let id = s.maxId + 1, misses = 0; (misses < GAP || id <= known) && id <= stop; ) {
      const ids = Array.from({ length: 5 }, (_, i) => id + i);
      const got = await inBatches(ids, 5, look);
      got.forEach((d, i) => { if (d) { misses = 0; s.maxId = Math.max(s.maxId, ids[i]); } else misses++; });
      id += 5;
    }
    s.pending = [...pending].sort((x, y) => x - y);

    // transcripts of duels no longer on chain (pruned): owners from the ledger as they were then
    const missing = [...transcripts.values()].filter((t) => !s.games[`duel-${t.duelId}`] && !pending.has(t.duelId));
    if (missing.length) {
      const book = await getDoc<{ owners: Record<string, Array<{ owner: string; since: number }>> }>("misc-ledger").catch(() => null);
      const owners = book?.owners ?? {};
      for (const t of missing) {
        if (unplayed(t.referee)) continue;
        const a = t.pets.a.id, b = t.pets.b.id;
        s.games[`duel-${t.duelId}`] = { id: `duel-${t.duelId}`, seq: t.duelId, source: "duel", a, b, winner: t.referee.winner, at: t.settledAt, ownerA: ownerAt(owners, a, t.settledAt), ownerB: ownerAt(owners, b, t.settledAt) };
      }
    }

    // the Sunday tournaments, every finished week (a week's doc is rewritten as it is paid; same games)
    const weeks = [...(await listPrefix<Tournament>("misc-tournament-2", 200).catch(() => [])).map((d) => d.data), await getDoc<Tournament>("misc-tournament-last").catch(() => null)];
    for (const t of weeks) {
      if (!t?.week || !Array.isArray(t.matches)) continue;
      t.matches.forEach((m, i) => {
        if (!m.a || !m.b || m.reason === WALKOVER || (m.winner !== m.a && m.winner !== m.b)) return;
        s.games[`sunday-${t.week}-${i}`] = { id: `sunday-${t.week}-${i}`, seq: i, source: "sunday", a: m.a, b: m.b, winner: m.winner === m.a ? "a" : "b", at: t.at + i };
      });
    }

    s.table = computeTable(Object.values(s.games), now);
    s.at = now;
    await putDoc(KEY, "misc", s);
    forget("elo:table");
    const total = Object.keys(s.games).length;
    return { games: s.table.games, pets: Object.keys(s.table.pets).length, added: total - before };
  } finally {
    await releaseLease(LEASE, held);
  }
}

const readTable = async () => (await getDoc<Store>(KEY).catch(() => null))?.table ?? null;

/** The stored table (a minute's memory per server). Before any table exists the first read builds it
    (once: another run building it means an empty table now, and no memory of that). An empty answer is
    never remembered: on 31 Oct a read made before the first build kept Judge at 1200 with no games on a
    server, and in the CDN, after the table was there (eloReady tells the API not to cache it). */
export async function eloTable(): Promise<EloTable> {
  try {
    return await cached("elo:table", 60_000, async () => {
      let t = await readTable();
      if (!t) {
        await refreshElo().catch(() => undefined);
        t = await readTable();
      }
      if (!t) throw NOT_YET;
      return t;
    });
  } catch (e) {
    if (e === NOT_YET) return empty().table;
    throw e;
  }
}
const NOT_YET = new Error("no Elo table yet");

/** Whether a table has been built: until then every pet reads 1200 and the API must not be cached. */
export const eloReady = async () => (await eloTable()).at > 0;

/** One pet's rating, form, streak and week's change (1200 and blank before its first counted game). */
export async function ratingOf(pet: string): Promise<PetRating> {
  return (await eloTable()).pets[pet] ?? unrated(pet);
}

/** Whether the stored table is older than `ms` (or missing): the API refreshes it in the background then. */
export const eloStale = async (ms = 2 * 60 * 60 * 1000) => Date.now() - (await eloTable()).at > ms;

/** The best-matched opponents for a pet among `ids` (every pet that can duel), closest rating first. */
export async function opponentsFor(pet: string, ids: string[], n = 8) {
  const t = await eloTable();
  const me = t.pets[pet] ?? unrated(pet);
  return bestOpponents(me, ids.map((id) => t.pets[id] ?? unrated(id)), n);
}

/** Both pets' ratings for a duel market's opening price (lib/opening-odds.ts duelOpening); undefined if the
    table can't be read, so the market opens on the brains alone. */
export async function duelElo(a: string, b: string): Promise<import("./opening-odds").DuelElo | undefined> {
  const t = await eloTable().catch(() => null);
  if (!t) return undefined;
  const ra = t.pets[a] ?? unrated(a), rb = t.pets[b] ?? unrated(b);
  return { a: { rating: ra.rating, games: ra.games }, b: { rating: rb.rating, games: rb.games } };
}
