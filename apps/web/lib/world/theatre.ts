/* The arena's theatre in Kibble Town: a duel played again on the sand, round by round, from what the duel kept
   (its transcript: every riddle, both answers and the judges' ruling). Nothing here is made up: a duel with no
   rounds kept shows the one round its transcript has, and a ruling the record doesn't hold is left out. */

export type TheatreRound = { round: number; riddle: string; answers: { a: string; b: string }; correct: { a: boolean; b: boolean } | null; reason: string | null };
export type TheatreDuel = {
  id: number; at: number; tx: string | null;
  winner: "a" | "b" | "draw"; reason: string;
  names: { a: string; b: string };
  rounds: TheatreRound[];
};

type TranscriptIn = {
  duelId: number; settledAt: number; tx?: string;
  riddle: { text: string }; answers: { a: string; b: string };
  referee: { winner: "a" | "b" | "draw"; reason: string };
  pets: { a: { name: string }; b: { name: string } };
  signed?: { decision?: { correct?: { a: boolean; b: boolean } } };
  rounds?: Array<{ round: number; riddle: { text: string }; answers: { a: string; b: string }; correct: { a: boolean; b: boolean }; reason: string }>;
};

export function theatreOf(t: TranscriptIn): TheatreDuel {
  const rounds: TheatreRound[] = t.rounds?.length
    ? t.rounds.map((r) => ({ round: r.round, riddle: r.riddle.text, answers: r.answers, correct: r.correct, reason: r.reason || null }))
    : [{ round: 1, riddle: t.riddle.text, answers: t.answers, correct: t.signed?.decision?.correct ?? null, reason: null }];
  return { id: t.duelId, at: t.settledAt, tx: t.tx ?? null, winner: t.referee.winner, reason: t.referee.reason, names: { a: t.pets.a.name, b: t.pets.b.name }, rounds };
}

/** One beat of the show: what the board, the caption and each pet's bubble say, and for how long. */
export type Beat = {
  ms: number; round: number; caption: string;
  say: { a: string | null; b: string | null }; tone: { a: "say" | "right" | "wrong"; b: "say" | "right" | "wrong" };
  answers: { a: string | null; b: string | null }; correct: { a: boolean; b: boolean } | null;
  riddle: string; end: boolean;
};

/** A reading pace: long enough to read, never a crawl. */
const read = (text: string, min = 2200) => Math.min(9000, Math.max(min, text.length * 55));

/** The show for a duel: for each round, the riddle, both pets thinking, each answer, the ruling; then the result. */
export function beatsOf(d: TheatreDuel): Beat[] {
  const out: Beat[] = [];
  const none = { a: null, b: null }, plain = { a: "say", b: "say" } as const;
  d.rounds.forEach((r, i) => {
    const base = { round: r.round, riddle: r.riddle, correct: null, end: false };
    const tag = d.rounds.length > 1 ? `Round ${r.round}: ` : "";
    out.push({ ...base, ms: read(r.riddle, 3200), caption: `${tag}the riddle`, say: none, tone: plain, answers: none });
    out.push({ ...base, ms: 1800, caption: "Both pets are thinking…", say: { a: "…", b: "…" }, tone: plain, answers: none });
    out.push({ ...base, ms: read(r.answers.a), caption: `${d.names.a} answers`, say: { a: r.answers.a, b: "…" }, tone: plain, answers: { a: r.answers.a, b: null } });
    out.push({ ...base, ms: read(r.answers.b), caption: `${d.names.b} answers`, say: { a: null, b: r.answers.b }, tone: plain, answers: r.answers });
    if (r.correct) {
      const t = (ok: boolean) => (ok ? "right" : "wrong") as "right" | "wrong";
      const line = r.correct.a && r.correct.b ? "Both right: another riddle" : !r.correct.a && !r.correct.b ? "Both wrong" : `${r.correct.a ? d.names.a : d.names.b} is right`;
      out.push({ ...base, ms: 2800, caption: `The judges rule: ${i < d.rounds.length - 1 ? line : line.replace(": another riddle", "")}`, say: { a: r.correct.a ? "✓ right" : "✗ wrong", b: r.correct.b ? "✓ right" : "✗ wrong" }, tone: { a: t(r.correct.a), b: t(r.correct.b) }, answers: r.answers, correct: r.correct });
    }
  });
  const last = d.rounds[d.rounds.length - 1];
  const won = d.winner === "draw" ? "A draw: both stakes go home" : `${d.winner === "a" ? d.names.a : d.names.b} wins!`;
  out.push({ round: last?.round ?? 1, riddle: last?.riddle ?? "", ms: read(d.reason, 5000), caption: `${won} ${d.reason}`.trim(), say: { a: null, b: null }, tone: plain, answers: last?.answers ?? none, correct: last?.correct ?? null, end: true });
  return out;
}
