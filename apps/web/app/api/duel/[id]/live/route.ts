import { NextResponse } from "next/server";
import { duelDraw, getDuel, readDuelTranscript } from "@/lib/arena";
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
};

/* GET /api/duel/ID/live → where a duel is right now, step by step, for the live show: the riddle once
   it is drawn on chain, each answer the moment it is kept, the verdict, then settled. It reads only what
   the runner already saves (lib/signed-match.ts keeps each answer and the verdict as they come back), so
   watching never changes a duel. Cached a second and a half: a crowd of viewers costs one read. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  const live = await swr(`duel-live:${id}`, 1_500, () => read(id)).catch(() => null);
  if (!live) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  return NextResponse.json(live, { headers: { "cache-control": "no-store" } });
}

async function read(id: number): Promise<DuelLive | null> {
  const duel = await getDuel(id);
  if (!duel) return null;
  const base: DuelLive = { id, status: duel.status, step: "waiting", riddle: null, answers: { a: null, b: null }, verdict: null, settled: false };
  if (duel.status === "settled") {
    const t = await readDuelTranscript(id);
    return { ...base, step: "settled", settled: true, riddle: t ? { text: t.riddle.text } : null, answers: { a: t?.answers.a ?? null, b: t?.answers.b ?? null }, verdict: t ? { winner: t.referee.winner, reason: t.referee.reason, correct: t.signed?.decision?.correct } : null };
  }
  if (duel.status === "cancelled") return { ...base, step: "over" };
  if (duel.status === "open") return base;
  if (duel.status === "locking" || duel.status === "accepting") return { ...base, step: "locking" };
  // accepted: drawn yet? then the riddle, each kept answer and the kept verdict
  const draw = await duelDraw(id).catch(() => null);
  if (!draw?.seed || draw.index === null) return { ...base, step: "drawing" };
  const riddle = await duelRiddleFor({ pool: draw.pool, root: draw.root, size: draw.size, index: draw.index }).then((r) => ({ text: r.riddle.text })).catch(() => null);
  const [pa, pb, v] = await Promise.all([
    getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_a)).catch(() => null),
    getDoc<{ answer?: string }>(duelAnswerKey(id, duel.pet_b)).catch(() => null),
    getDoc<{ winner?: "a" | "b" | "draw"; reason?: string; decision?: { correct?: { a: boolean; b: boolean } } }>(duelVerdictKey(id)).catch(() => null),
  ]);
  const answers = { a: pa?.answer ?? null, b: pb?.answer ?? null };
  if (v?.winner) return { ...base, step: "settling", riddle, answers, verdict: { winner: v.winner, reason: v.reason ?? "", correct: v.decision?.correct } };
  return { ...base, step: answers.a && answers.b ? "judging" : "answering", riddle, answers };
}
