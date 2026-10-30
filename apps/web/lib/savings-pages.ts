/* Savings cycles run in pages (pets contract, 30 Oct: no more 60-jar cap). Each `savings_tick`
   weighs, plans or pays one page of jars, so the hourly run keeps ticking while the contract has
   pages to go. While jars are weighed and planned (a few ticks) the contract refuses save and
   unsave, so those pages go back to back. Pure helpers, kept apart from lib/savings.ts so they test
   without the server. */

export type SavingsStage = "Weighing" | "Planning" | "Waiting" | "Paying";
export type SavingsRun = { stage: SavingsStage; cursor: number; of: number; planned: number; jars_frozen: boolean; to_pay: string; started_at: number };

/** Ticks one hourly run may send at most: about 4,000 jars counted and paid (200 weighed, 100
    planned or 40 paid a tick), well inside the background function's 15 minutes. */
export const MAX_TICKS_PER_RUN = 150;

/** Whether to tick again right away: a count is being weighed or planned, or a cycle being paid,
    and no promise to the pool is in flight. */
export function wantsAnotherTick(run: SavingsRun | null, busy: boolean): boolean {
  if (busy || !run) return false;
  return run.stage === "Weighing" || run.stage === "Planning" || run.stage === "Paying";
}

/** A refusal from the contract while jars are counted, in plain words for the jar card. */
export function savingsRefusal(e: unknown): string | null {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  if (/being counted for this cycle's payout/.test(text)) return "The jars are being counted for this cycle's payout. Try again in a few minutes.";
  return null;
}
