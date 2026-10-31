import { NextResponse } from "next/server";
import { duelDraw, duelExists, duelRoundDraws, getDuel, readDuelTranscript } from "@/lib/arena";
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
  /** the round being played (sudden death: both right plays another, up to 3) */
  round: number;
  /** every round so far: its riddle, the answers kept, and the ruling once the judges gave it */
  rounds: Array<{ round: number; riddle: string | null; answers: { a: string | null; b: string | null }; correct: { a: boolean; b: boolean } | null }>;
};

/* GET /api/duel/ID/live → where a duel is right now, step by step, for the live show: the riddle once
   it is drawn on chain, each answer the moment it is kept, the verdict, then settled. It reads only what
   the runner already saves (lib/signed-match.ts keeps each answer and the verdict as they come back), so
   watching never changes a duel. Cached a second and a half: a crowd of viewers costs one read. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  // only a real duel is cached: a made-up number never writes to the store
  if (!(await duelExists(id).catch(() => false))) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  const live = await swr(`duel-live:${id}`, 1_500, () => read(id)).catch(() => null);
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
    return { ...base, step: "settled", settled: true, round: last?.round ?? 1, rounds, riddle: t ? { text: last?.riddle.text ?? t.riddle.text } : null, answers: { a: last?.answers.a ?? t?.answers.a ?? null, b: last?.answers.b ?? t?.answers.b ?? null }, verdict: t ? { winner: t.referee.winner, reason: t.referee.reason, correct: last?.correct ?? t.signed?.decision?.correct } : null };
  }
  if (duel.status === "cancelled") return { ...base, step: "over" };
  if (duel.status === "open") return base;
  if (duel.status === "locking" || duel.status === "accepting") return { ...base, step: "locking" };
  // accepted: each round's draw on chain (round 1 the duel's own; sudden death draws rounds 2 and 3), the
  // answers and the ruling the runner kept for it. A round both pets got right goes on to the next one.
  const [first, later] = await Promise.all([duelDraw(id).catch(() => null), duelRoundDraws(id).catch(() => [])]);
  const draws = [first, ...[2, 3].map((r) => later.find((d) => d.round === r) ?? null)];
  const rounds: DuelLive["rounds"] = [];
  for (let r = 1; r <= 3; r++) {
    const draw = draws[r - 1];
    if (!draw?.seed || draw.index === null) break;
    const [riddle, pa, pb, v] = await Promise.all([
      duelRiddleFor({ pool: draw.pool, root: draw.root, size: draw.size, index: draw.index }).then((x) => x.riddle.text).catch(() => null),
      getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_a, r)).catch(() => null),
      getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_b, r)).catch(() => null),
      getDoc<{ round?: { correct?: { a: boolean; b: boolean } }; decision?: { correct?: { a: boolean; b: boolean } } }>(duelVerdictKey(id, r)).catch(() => null),
    ]);
    rounds.push({ round: r, riddle, answers: { a: pa?.answer ?? null, b: pb?.answer ?? null }, correct: v?.round?.correct ?? v?.decision?.correct ?? null });
  }
  if (!rounds.length) return { ...base, step: "drawing" };
  const cur = rounds[rounds.length - 1];
  const tied = cur.correct && cur.correct.a && cur.correct.b;
  const common = { ...base, round: cur.round, rounds, riddle: cur.riddle ? { text: cur.riddle } : null, answers: cur.answers };
  // both right and rounds left: the next round is being drawn
  if (tied && cur.round < 3) return { ...common, step: "drawing", round: cur.round + 1, riddle: null, answers: { a: null, b: null }, verdict: { winner: "draw", reason: "Both right: sudden death", correct: cur.correct! } };
  if (cur.correct) {
    const w: "a" | "b" | "draw" = cur.correct.a && !cur.correct.b ? "a" : cur.correct.b && !cur.correct.a ? "b" : "draw";
    return { ...common, step: "settling", verdict: { winner: w, reason: "", correct: cur.correct } };
  }
  return { ...common, step: cur.answers.a && cur.answers.b ? "judging" : "answering" };
}
