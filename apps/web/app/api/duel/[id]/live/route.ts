import { NextResponse } from "next/server";
import { arenaEstimates, arenaPersonal, drawHold, duelDraw, duelExists, duelRoundDraws, duelSigners, getDuel, poolSet, readDuelTranscript } from "@/lib/arena";
import { pathPick } from "@/lib/duel-pools";
import { panelFlags } from "@/lib/duel-rule";
import { marketForDuel } from "@/lib/odds";
import { cached } from "@/lib/near";
import { getDoc } from "@/lib/db";
import { duelRiddleFor } from "@/lib/duel-pool-versions";
import { duelAnswerKey, duelVerdictKey } from "@/lib/signed-match";
import { swr } from "@/lib/swr";

export const runtime = "nodejs";

export type LiveStep = "waiting" | "locking" | "drawing" | "answering" | "judging" | "settling" | "settled" | "over";
export type DuelLive = {
  id: number;
  status: string;
  step: LiveStep;
  riddle: { text: string } | null;
  /** each pet's answer as soon as its enclave sends it back (signed duels) */
  answers: { a: string | null; b: string | null };
  verdict: { winner: "a" | "b" | "draw"; reason: string; correct?: { a: boolean; b: boolean } } | null;
  settled: boolean;
  /** the round being played (sudden death: both right plays another, up to 3; a personal duel, both wrong too) */
  round: number;
  /** a personal duel (arena rule 4): each pet answers as its personality, and both wrong plays on */
  personal?: boolean;
  /** a rule-7 duel: three tied rounds go to an estimate round, each pet on its own question */
  estimates?: boolean;
  /** every round so far: its riddle, the answers kept, and the ruling once the judges gave it */
  rounds: Array<{ round: number; riddle: string | null; answers: { a: string | null; b: string | null }; correct: { a: boolean; b: boolean } | null }>;
  /** a duel with a Kibble Odds market (a showtime): the bell it runs at (ms), while that is still ahead */
  showtime?: number | null;
  /** the duel's Kibble Odds market, if it has one (its page links straight to it) */
  market?: string | null;
};

/* GET /api/duel/ID/live → where a duel is right now, step by step, for the live show: the riddle once
   it is drawn on chain, each answer the moment it is kept, the verdict, then settled. It reads only what
   the runner already saves (lib/signed-match.ts keeps each answer and the verdict as they come back), so
   watching never changes a duel. Cached a second and a half: a crowd of viewers costs one read. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  // only a real duel is cached: a made-up number never writes to the store
  // 404 only when the chain says the duel isn't there; a read that failed is a 503 to try again (5 Nov scan: a
  // rate-limited view read as "gone" and the page showed an open challenge as called off)
  const exists = await duelExists(id).catch(() => null);
  if (exists === null) return NextResponse.json({ error: "NEAR didn't answer just now" }, { status: 503 });
  if (!exists) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  let live: DuelLive | null;
  try { live = await swr(`duel-live:${id}`, 1_500, () => read(id)); } catch { return NextResponse.json({ error: "NEAR didn't answer just now" }, { status: 503 }); }
  if (!live) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  return NextResponse.json(live, { headers: { "cache-control": "no-store" } });
}

async function read(id: number): Promise<DuelLive | null> {
  const duel = await getDuel(id);
  if (!duel) return null;
  const base: DuelLive = { id, status: duel.status, step: "waiting", riddle: null, answers: { a: null, b: null }, verdict: null, settled: false, round: 1, rounds: [] };
  if (duel.status === "settled") {
    const t = await readDuelTranscript(id);
    const rounds = (t?.rounds ?? []).map((r) => ({ round: r.round, riddle: r.riddle.text, answers: r.answers, correct: r.correct }));
    const last = t?.rounds?.[t.rounds.length - 1];
    return { ...base, step: "settled", settled: true, personal: (t?.rule ?? 0) >= 4, estimates: t?.rule === 7, round: last?.round ?? 1, rounds, riddle: t ? { text: last?.riddle.text ?? t.riddle.text } : null, answers: { a: last?.answers.a ?? t?.answers.a ?? null, b: last?.answers.b ?? t?.answers.b ?? null }, verdict: t ? { winner: t.referee.winner, reason: t.referee.reason, correct: last?.correct ?? t.signed?.decision?.correct } : null };
  }
  if (duel.status === "cancelled") return { ...base, step: "over" };
  // a showtime duel: betting is open until its bell, and the arena holds the riddle draw until then
  const hold = await drawHold(id).catch(() => null);
  const showtime = hold ? Number(BigInt(hold) / 1_000_000n) : null;
  if (showtime && showtime > Date.now()) base.showtime = showtime;
  base.market = (await marketForDuel(id).catch(() => null))?.id ?? null;
  // not pinned yet: whether the accept would make it a personal duel (the answer signers in force now)
  if (duel.status === "open") return { ...base, personal: await arenaPersonal().catch(() => false), estimates: await arenaEstimates().catch(() => false) };
  if (duel.status === "locking" || duel.status === "accepting") return { ...base, step: "locking" };
  // accepted: each round's draw on chain (round 1 the duel's own; sudden death draws rounds 2 and 3), the
  // answers and the ruling the runner kept for it. A round both pets got right goes on to the next one.
  const [first, later] = await Promise.all([duelDraw(id).catch(() => null), duelRoundDraws(id).catch(() => [])]);
  const draws = [first, ...[2, 3].map((r) => later.find((d) => d.round === r) ?? null)];
  const draw4 = later.find((d) => d.round === 4) ?? null;
  // a judge panel duel: judges 2 (and 3 when 1 and 2 differ) count too, as the contract counts them
  const pins = await cached(`duel-pins:${id}`, 60_000, () => duelSigners(id)).catch(() => null);
  const panel = (pins?.judges?.length ?? 0) === 3;
  // only a rule-3 duel plays on when both are right; an older rule-2 duel settles that by the seed's coin toss.
  // A personal duel (rule 4) plays on when both are wrong too, and its later rounds' draws are only seeds
  // a duel with no pinned rule (an unsigned one, or pins that can't be read) never plays on: no "drawing" forever
  const sudden = (pins?.rule ?? 0) >= 3;
  const personal = (pins?.rule ?? 0) >= 4;
  if (personal) base.personal = true;
  if (pins?.rule === 7) base.estimates = true;
  type Kept = { round?: { correct?: { a: boolean; b: boolean } }; decision?: { correct?: { a: boolean; b: boolean } } } | null;
  const flags = (v: Kept) => v?.round?.correct ?? v?.decision?.correct ?? null;
  const ruling = async (r: number, v1: Kept): Promise<{ a: boolean; b: boolean } | null> => {
    const c1 = flags(v1);
    if (!panel) return c1;
    // any two judges that agree rule the round, as the contract counts them, even when judge 1 never answered
    // (5 Nov scan: such a round showed "judging" until the duel settled); all three: each pet's majority
    const [c2, c3] = await Promise.all([1, 2].map(async (k) => flags(await getDoc<Kept>(`${duelVerdictKey(id, r)}-j${k + 1}`).catch(() => null))));
    const got = [c1, c2, c3].filter((c): c is { a: boolean; b: boolean } => !!c);
    if (got.length === 3) return panelFlags(got);
    if (got.length === 2 && got[0].a === got[1].a && got[0].b === got[1].b) return got[0];
    return null;
  };
  const rounds: DuelLive["rounds"] = [];
  const played: Array<{ pool: number; index: number; correct: { a: boolean; b: boolean } }> = [];
  for (let r = 1; r <= 3; r++) {
    const d = draws[r - 1];
    if (!d?.seed) break;
    // a personal duel's later round: the pool its tied rounds lead to, and that pool's pick from the seed
    // a personal or moods duel's later round follows its tied rounds, whatever index the chain stored
    const draw = personal && r > 1
      ? played.length === r - 1 ? await poolSet(d.pools_version).then((set) => { const p = pathPick(played, d.seed!, set.sizes); return { ...d, ...p, root: set.roots[p.pool], size: set.sizes[p.pool] }; }).catch(() => null) : null
      : d;
    if (!draw || draw.index === null) break;
    const index = draw.index;
    const [riddle, pa, pb, v] = await Promise.all([
      duelRiddleFor({ pool: draw.pool, root: draw.root, size: draw.size, index }).then((x) => x.riddle.text).catch(() => null),
      getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_a, r)).catch(() => null),
      getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_b, r)).catch(() => null),
      getDoc<{ round?: { correct?: { a: boolean; b: boolean } }; decision?: { correct?: { a: boolean; b: boolean } } }>(duelVerdictKey(id, r)).catch(() => null),
    ]);
    const correct = await ruling(r, v);
    rounds.push({ round: r, riddle, answers: { a: pa?.answer ?? null, b: pb?.answer ?? null }, correct });
    if (correct) played.push({ pool: draw.pool, index, correct });
  }
  if (!rounds.length) return { ...base, step: "drawing" };
  const cur = rounds[rounds.length - 1];
  const tied = cur.correct && cur.correct.a === cur.correct.b && (cur.correct.a || personal);
  const common = { ...base, round: cur.round, rounds, riddle: cur.riddle ? { text: cur.riddle } : null, answers: cur.answers };
  // a tied round with rounds left: the next round is being drawn
  // a rule-7 duel tied in all three: the estimate round (each pet's own question) is drawn, then answered; no
  // judge, so it settles the moment both answers are in (7 Nov scan: it read as a draw until then)
  if (tied && cur.round === 3 && pins?.rule === 7) {
    const [pa, pb] = await Promise.all([duel.pet_a, duel.pet_b].map((p) => getDoc<{ answer?: string }>(duelAnswerKey(id, p, 4)).catch(() => null)));
    const answers = { a: pa?.answer ?? null, b: pb?.answer ?? null };
    const four = { round: 4, riddle: draw4?.seed ? "Each pet guesses the straight-line distance between two cities, its own pair" : null, answers, correct: null };
    return { ...common, round: 4, rounds: [...rounds, four], riddle: four.riddle ? { text: four.riddle } : null, answers, step: !draw4?.seed ? "drawing" : answers.a && answers.b ? "settling" : "answering" };
  }
  if (tied && sudden && cur.round < 3) return { ...common, step: "drawing", round: cur.round + 1, riddle: null, answers: { a: null, b: null }, verdict: { winner: "draw", reason: cur.correct!.a ? "Both right: sudden death" : "Both missed: another round", correct: cur.correct! } };
  if (cur.correct) {
    const w: "a" | "b" | "draw" = cur.correct.a && !cur.correct.b ? "a" : cur.correct.b && !cur.correct.a ? "b" : "draw";
    return { ...common, step: "settling", verdict: { winner: w, reason: "", correct: cur.correct } };
  }
  return { ...common, step: cur.answers.a && cur.answers.b ? "judging" : "answering" };
}
