/* Where a market is in its life, for the rules page and the Rules card (design B, Isaac 3 Nov): one
   model, so the page's beads and the card's "where this market is" never disagree. Pure: no clock of its
   own, no contract calls. */

export type StageKey = "open" | "paused" | "closed" | "drawn" | "proposed" | "dispute" | "disputed" | "final" | "void";
/** The six beads, with the clay icon and tint each wears on the rules page and the Rules card (design B). */
export const STAGES: Array<{ key: Exclude<StageKey, "paused" | "disputed" | "void">; name: string; icon: string; tone: "mint" | "gold" | "lilac" | "kibble" | "sky" | "coral" }> = [
  { key: "open", name: "Open", icon: "🐾", tone: "mint" }, { key: "closed", name: "Closed", icon: "🔒", tone: "lilac" }, { key: "drawn", name: "Drawn", icon: "📜", tone: "kibble" }, { key: "proposed", name: "Proposed", icon: "🧠", tone: "gold" }, { key: "dispute", name: "Dispute", icon: "🛡️", tone: "sky" }, { key: "final", name: "Final", icon: "✅", tone: "mint" },
];
export const VOID_BEAD = { icon: "⚠️", tone: "coral" as const };
type Kind = "duel" | "riddle" | "tournament" | "season";
export type StageInput = { kind: Kind; status: "open" | "resolved" | "void"; open: boolean; close_at: number; final_at?: number | null; paused_until?: number | null; guardian_paused?: boolean; sealed: boolean; /** the riddle (and a Sunday's seats) drawn on chain; a duel's is its seal */ drawn?: boolean; proposal?: { at: number; flagged_by: string | null } | null };
export type Stage = { key: StageKey; /** index on the strip (0..5); paused sits on open, disputed on dispute, void on final */ at: number; label: string; next: { what: string; at: number | null } | null };

const DAY = 86_400_000;
/** The latest a result may arrive before the market can be voided (riddle and duel a day, Sunday and season a week). */
export const resultDueBy = (m: Pick<StageInput, "kind" | "close_at">) => m.close_at + (m.kind === "duel" || m.kind === "riddle" ? DAY : 7 * DAY);

export function stageOf(m: StageInput, now: number): Stage {
  if (m.status === "void") return { key: "void", at: 5, label: "Void: refunds", next: { what: "Claim your refund", at: null } };
  if (m.status === "resolved") return { key: "final", at: 5, label: "Final", next: { what: "Claim any time; claims never expire", at: null } };
  if (m.proposal) {
    if (m.proposal.flagged_by) return { key: "disputed", at: 4, label: "Disputed: the admin rules", next: { what: "A ruling, or the deadline (later if a ruling was announced)", at: m.proposal.at + 3 * DAY } };
    return { key: "dispute", at: 4, label: "Result proposed: dispute window", next: { what: "Final, unless disputed", at: m.final_at ?? null } };
  }
  if (now < m.close_at) {
    if (m.guardian_paused) return { key: "paused", at: 0, label: "Paused by the admin", next: { what: "Trading resumes when the admin lifts it", at: null } };
    if (m.paused_until && m.paused_until > now) return { key: "paused", at: 0, label: m.kind === "season" ? "Paused: Sunday play" : "Paused: clarification", next: { what: "Trading resumes", at: m.paused_until } };
    return { key: "open", at: 0, label: "Open", next: { what: m.kind === "duel" ? "The bell: trading stops" : "Trading closes", at: m.close_at } };
  }
  if (m.guardian_paused) return { key: "closed", at: 1, label: "Closed: paused by the admin", next: { what: "The admin lifts it, or voids", at: null } };
  if (m.kind === "season") return { key: "closed", at: 1, label: "Closed: the Sundays play out", next: { what: "A result once every Sunday has ended, or the market voids", at: resultDueBy(m) } };
  const drawn = m.kind === "duel" ? m.sealed : (m.drawn ?? m.sealed);
  if (drawn) return { key: "drawn", at: 2, label: m.kind === "duel" ? "Sealed: the duel is on" : "Riddle drawn: the pets answer", next: { what: "A result is proposed, or the market voids", at: resultDueBy(m) } };
  if (m.kind === "duel" && now > m.close_at + 2 * 3_600_000) return { key: "closed", at: 1, label: "No seal in time: this market voids", next: { what: "Voided when read, a day after the bell", at: m.close_at + DAY } };
  return { key: "closed", at: 1, label: m.kind === "duel" ? "Closed: waiting for the seal" : "Closed: waiting for the draw", next: { what: m.kind === "duel" ? "The seal (within 2 hours of the bell)" : "The draw, then a result", at: m.kind === "duel" ? m.close_at + 2 * 3_600_000 : resultDueBy(m) } };
}
