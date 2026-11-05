import "server-only";
import { getDoc, insertDoc, listPrefix, putDoc } from "./db";
import { getPetView, getPetsPage, getTotalPets, type PetView } from "./near";
import { chatCountKey, isOwnChat, loadMemory } from "./store";
import { markets } from "./odds";
import { mondayOf, pairByLevel, tally, type Tally } from "./rivalry-rules";
import { grantEarned } from "./shop";

/* Weekly rivalries, read from what already happened: meals from the chain index (lib/stats.ts),
   chats from the diary, riddles from the odds contract. The pairs are fixed once per week (Monday,
   by level, kept in the store) so nobody can be re-paired mid-week. */

const DAY = 86_400_000;
type Week = { monday: string; pairs: Array<[string, string]>; bye: string | null; levels: Record<string, number>; at: number; result?: Record<string, string | null> };
const key = (monday: string) => `rivalry-${monday}`;
const isHouse = (a: string) => /(^|\.)kibble\.near$/.test(a) && !/\.(guests|players)\.kibble\.near$/.test(a);

async function livePets(): Promise<PetView[]> {
  const total = await getTotalPets().catch(() => 0);
  const out: PetView[] = [];
  for (let from = 0; from < Math.min(total + 20, 500); from += 100) {
    const page = await getPetsPage(from, 100).catch(() => [] as PetView[]);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out.filter((p) => !p.abandoned);
}

/** This week's pairs, made on first use (the hourly check makes them early on Monday). */
export async function weekPairs(now = Date.now()): Promise<Week> {
  const monday = mondayOf(now);
  const have = await getDoc<Week>(key(monday)).catch(() => null);
  if (have) return have;
  const pets = await livePets();
  const { pairs, bye } = pairByLevel(pets.map((p) => ({ id: p.id, level: p.level })));
  const w: Week = { monday, pairs, bye, levels: Object.fromEntries(pets.map((p) => [p.id, p.level])), at: now };
  // one set of pairs per week, even if two requests race
  if (!(await insertDoc(key(monday), "misc", w).catch(() => false))) return (await getDoc<Week>(key(monday))) ?? w;
  return w;
}

/** A pet's care points this week (or the week starting `monday`). */
export async function pointsOf(petId: string, monday: string): Promise<Tally> {
  const start = Date.parse(`${monday}T00:00:00Z`), end = start + 7 * DAY;
  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
  const days: Record<string, { meals?: number; chats?: number }> = {};
  const idx = await getDoc<{ rows: Array<{ t: number; from: string; m: string; ok: boolean; pet?: string }> }>("misc-stats-index").catch(() => null);
  for (const r of idx?.rows ?? []) {
    if (!r.ok || r.pet !== petId || r.t < start || r.t >= end || isHouse(r.from)) continue;
    if (r.m !== "feed" && r.m !== "ft_on_transfer") continue;
    const d = (days[dayOf(r.t)] ??= {});
    d.meals = (d.meals ?? 0) + 1;
  }
  // chats from the per-day counts kept as turns are saved (lib/store.ts appendMessages), which never shrink;
  // the message log folds at 28 and is capped at 40, so a chatty pet's score fell mid-week when counted from
  // it (5 Nov scan). The log still counts for days from before the counts were kept: a day takes the larger.
  const live: Record<string, number> = {};
  const mem = await loadMemory(petId).catch(() => null);
  for (const m of mem?.messages ?? []) {
    if (!isOwnChat(m) || m.at < start || m.at >= end) continue;
    live[dayOf(m.at)] = (live[dayOf(m.at)] ?? 0) + 1;
  }
  const prefix = chatCountKey(petId, "");
  const counted = await listPrefix<{ n?: number }>(prefix, 30).catch(() => []);
  const kept: Record<string, number> = {};
  for (const { key, data } of counted) {
    const day = key.slice(prefix.length);
    const t = Date.parse(`${day}T00:00:00Z`);
    if (t >= start && t < end) kept[day] = Number(data?.n ?? 0);
  }
  for (const day of new Set([...Object.keys(live), ...Object.keys(kept)])) {
    const n = Math.max(live[day] ?? 0, kept[day] ?? 0);
    if (n > 0) (days[day] ??= {}).chats = n;
  }
  const all = await markets(false).catch(() => []);
  const cracked = all.filter((m) => m.kind.kind === "riddle" && m.kind.pet === petId && m.status === "resolved" && m.winner === 0 && m.kind.day >= monday && Date.parse(`${m.kind.day}T00:00:00Z`) < end).length;
  return tally(days, cracked);
}

export type RivalryView = {
  monday: string; endsAt: number;
  me: { id: string; name: string; species: string; level: number; tally: Tally };
  them: { id: string; name: string; species: string; level: number; tally: Tally } | null;
  bye: boolean;
};

export async function rivalryOf(petId: string, now = Date.now()): Promise<RivalryView | null> {
  const w = await weekPairs(now);
  const pair = w.pairs.find((p) => p.includes(petId));
  const meV = await getPetView(petId).catch(() => null);
  if (!meV) return null;
  const endsAt = Date.parse(`${w.monday}T00:00:00Z`) + 7 * DAY;
  const side = async (v: PetView) => ({ id: v.id, name: v.name, species: v.species, level: w.levels[v.id] ?? v.level, tally: await pointsOf(v.id, w.monday) });
  if (!pair) return { monday: w.monday, endsAt, me: await side(meV), them: null, bye: true };
  const otherId = pair[0] === petId ? pair[1] : pair[0];
  const otherV = await getPetView(otherId).catch(() => null);
  const [me, them] = await Promise.all([side(meV), otherV ? side(otherV) : Promise.resolve(null)]);
  return { monday: w.monday, endsAt, me, them, bye: false };
}

/** The hourly check, early each week: settle last week's rivalries (winners noted, ties none) and pair this week. */
export async function rivalryTick(now = Date.now()): Promise<string> {
  const lastMonday = mondayOf(now - 7 * DAY);
  const last = await getDoc<Week>(key(lastMonday)).catch(() => null);
  let settled = 0;
  if (last && !last.result) {
    const result: Record<string, string | null> = {};
    for (const [a, b] of last.pairs) {
      const [pa, pb] = await Promise.all([pointsOf(a, lastMonday), pointsOf(b, lastMonday)]);
      result[`${a}-${b}`] = pa.points === pb.points ? null : pa.points > pb.points ? a : b;
      settled++;
    }
    await putDoc(key(lastMonday), "misc", { ...last, result });
  }
  // the prize: each winner of last week's rivalries gets the rivalry ribbon (once per pet and week;
  // a failed grant is retried by the next hourly run)
  const done = (await getDoc<Week>(key(lastMonday)).catch(() => null))?.result ?? {};
  for (const winner of Object.values(done)) {
    if (!winner) continue;
    const mark = `misc-ribbon-${lastMonday}-${winner}`;
    if (await getDoc<{ ok: boolean }>(mark).catch(() => null)) continue;
    try {
      await grantEarned(winner, "rivalry-ribbon", `rivalry:${lastMonday}`);
      await putDoc(mark, "misc", { ok: true, at: Date.now() });
    } catch (e) {
      console.error("rivalry ribbon", winner, e instanceof Error ? e.message.slice(0, 120) : e);
    }
  }
  const w = await weekPairs(now);
  return `rivalries: ${w.pairs.length} pairs this week${settled ? `, ${settled} settled from last week` : ""}`;
}
