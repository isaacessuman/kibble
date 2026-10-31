/* Skill rating bits (lib/elo.ts) shared by the market stall, the pet page and the arena: the last five
   results as little chips, a streak in words, and a matchup's fairness in words. */

const TONE: Record<string, { bg: string; label: string }> = {
  W: { bg: "var(--mint)", label: "won" },
  L: { bg: "var(--coral)", label: "lost" },
  D: { bg: "var(--sky)", label: "drew" },
};

/** "WWLDW" as five chips, oldest first; read out as words. */
export function FormChips({ form }: { form: string }) {
  const xs = form.split("").filter((c) => c in TONE);
  return (
    <span role="img" aria-label={`Last ${xs.length}: ${xs.map((c) => TONE[c].label).join(", ")}`} style={{ display: "inline-flex", gap: 4, verticalAlign: "middle" }}>
      {xs.map((c, i) => (
        <span key={i} aria-hidden="true" style={{ width: 22, height: 22, borderRadius: 6, background: TONE[c].bg, color: "var(--ink)", fontWeight: 800, fontSize: 12, display: "inline-grid", placeItems: "center" }}>{c}</span>
      ))}
    </span>
  );
}

/** "W3" → "3 wins in a row". */
export function streakWords(streak: string): string {
  const m = /^([WLD])(\d+)$/.exec(streak);
  if (!m) return "No duels yet";
  const n = Number(m[2]);
  const word = { W: n === 1 ? "win" : "wins", L: n === 1 ? "loss" : "losses", D: n === 1 ? "draw" : "draws" }[m[1] as "W" | "L" | "D"];
  return n === 1 ? `Last duel: a ${word}` : `${n} ${word} in a row`;
}

/** A matchup in words, for the opponent picker (GET /api/arena/opponents). */
export const fairnessWord = (f: "fair" | "tough" | "easy") => ({ fair: "Fair fight", tough: "Tough one", easy: "Easy pick" })[f];
