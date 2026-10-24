import "server-only";
import { freshRiddles, pickRiddle } from "./riddles";
import { PETS, brainForPets, forget, getPetsPage, getTotalPets, type PetView } from "./near";
import { petAnswer, refereeVerdict } from "./arena";
import { addEvent } from "./store";
import { getDoc, putDoc } from "./db";
import { markets as oddsMarkets, resolveTournament, type Market } from "./odds";

/* The Sunday tournament. The eight pets with the best duel records that are awake step into a
   bracket of riddles. Each round every pair gets one riddle, both answer in character, and the
   referee model picks the better answer (a draw goes to the higher level, then the older pet).
   The champion is paid a prize from the treasury by the contract's capped `award`, and gains
   XP; the finalist gains some too. Nobody stakes anything: the house pays, the pets play. */

export const PRIZE = "50000000000000000000000"; // 0.05 NEAR, the contract's cap per award
const XP_CHAMPION = 40;
const XP_FINALIST = 15;
const SIZE = 8;

export type Match = { round: number; a: string; b: string; riddle: string; answerA: string; answerB: string; winner: string; reason: string };
export type Tournament = { week: string; at: number; players: Array<{ id: string; name: string; species: string; level: number; wins: number }>; matches: Match[]; champion: string | null; finalist: string | null; prize: string; paid: boolean };

/** ISO week key, e.g. 2026-W43. */
export function weekOf(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - start.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The week's open tournament market on Kibble Odds, if any. */
export async function weekMarket(week: string): Promise<Market | null> {
  const short = week.replace(/^\d{4}-/, "");
  return (await oddsMarkets(false)).find((m) => m.kind.kind === "tournament" && m.kind.week === short && m.status === "open") ?? null;
}

export const lastTournament = () => getDoc<Tournament>("misc-tournament-last");
export const tournamentOf = (week: string) => getDoc<Tournament>(`misc-tournament-${week}`);

export async function runTournament(force = false): Promise<Tournament> {
  const week = weekOf();
  const existing = await tournamentOf(week).catch(() => null);
  if (existing && !force) return existing;
  const total = await getTotalPets().catch(() => 0);
  const pets: PetView[] = [];
  for (let from = 0; from < Math.min(total, 300); from += 100) pets.push(...(await getPetsPage(from, 100).catch(() => [] as PetView[])));
  // a week with a Kibble Odds market plays exactly the field the market listed
  const oddsMarket = await weekMarket(week).catch(() => null);
  const byIdAll = new Map(pets.map((p) => [p.id, p]));
  const field = oddsMarket
    ? oddsMarket.outcomes.map((id) => byIdAll.get(id)).filter((p): p is PetView => !!p)
    : pets
        .filter((p) => p.mood !== "asleep")
        .sort((a, b) => b.duel_wins - a.duel_wins || b.level - a.level || Number(a.id) - Number(b.id))
        .slice(0, SIZE);
  const t: Tournament = { week, at: Date.now(), players: field.map((p) => ({ id: p.id, name: p.name, species: p.species, level: p.level, wins: p.duel_wins })), matches: [], champion: null, finalist: null, prize: PRIZE, paid: false };
  if (field.length < 2) {
    await putDoc(`misc-tournament-${week}`, "misc", t);
    await putDoc("misc-tournament-last", "misc", t);
    return t;
  }
  const byId = new Map(field.map((p) => [p.id, p]));
  let alive = field.map((p) => p.id);
  let round = 1;
  while (alive.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < alive.length; i += 2) {
      const a = byId.get(alive[i])!;
      const bId = alive[i + 1];
      if (!bId) { next.push(a.id); continue; } // a bye
      const b = byId.get(bId)!;
      const riddle = await pickRiddle(round >= 3 ? 3 : round === 2 ? 2 : 1);
      const [answerA, answerB] = await Promise.all([petAnswer(a, riddle.text), petAnswer(b, riddle.text)]);
      const verdict = await refereeVerdict(riddle, answerA, answerB);
      const winner = verdict.winner === "a" ? a.id : verdict.winner === "b" ? b.id : a.level !== b.level ? (a.level > b.level ? a.id : b.id) : a.id;
      t.matches.push({ round, a: a.id, b: b.id, riddle: riddle.text, answerA, answerB, winner, reason: verdict.reason.slice(0, 200) });
      next.push(winner);
    }
    alive = next;
    round += 1;
  }
  t.champion = alive[0];
  if (oddsMarket && t.champion) await resolveTournament(oddsMarket.id, t.champion).catch(() => undefined);
  const last = t.matches[t.matches.length - 1];
  t.finalist = last ? (last.winner === last.a ? last.b : last.a) : null;
  // the prize and the XP, from the brain's restricted key
  try {
    await brainForPets().call(PETS, "award", { pet_id: t.champion, amount: PRIZE, reason: `tournament:${week}` }, { gas: "30 Tgas" });
    t.paid = true;
    await brainForPets().call(PETS, "add_xp", { pet_id: t.champion, xp: XP_CHAMPION }, { gas: "30 Tgas" });
    if (t.finalist) await brainForPets().call(PETS, "add_xp", { pet_id: t.finalist, xp: XP_FINALIST }, { gas: "30 Tgas" });
    forget(`pet:${t.champion}`);
  } catch {
    /* recorded as unpaid; the admin can see it */
  }
  await putDoc(`misc-tournament-${week}`, "misc", t);
  await putDoc("misc-tournament-last", "misc", t);
  // a fresh themed batch of riddles for the week ahead, so the pool keeps growing
  await freshRiddles().catch(() => undefined);
  // every player's diary says how it went
  const champ = byId.get(t.champion)!;
  await Promise.all(
    field.map((p) => {
      const mine = t.matches.filter((m) => m.a === p.id || m.b === p.id);
      const won = mine.filter((m) => m.winner === p.id).length;
      const text = p.id === t.champion
        ? `You won the Sunday tournament: ${mine.length} riddles, ${mine.length} wins, and a prize of 0.05 NEAR from the house.`
        : `You played in the Sunday tournament and won ${won} of ${mine.length} riddles. ${champ.name} took the cup.`;
      return addEvent(p.id, { kind: "duel", at: Date.now(), text, ref: `tournament-${week}` });
    }),
  );
  return t;
}
