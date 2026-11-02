import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { InMemoryKeyStore, Near } from "near-kit";
import { NETWORK, PETS, near } from "./near";
import { getDoc, putDoc } from "./db";
import { SAVINGS_RATE_ESTIMATE } from "./pets";
import { MAX_TICKS_PER_RUN, wantsAnotherTick, type SavingsRun } from "./savings-pages";

/* The savings jar (pets v11, contracts/pets/src/savings.rs). The app reads each pet's jar and the
   contract's book, keeps a short history of the yield each cycle counted (so the jar can show the
   rate it really earned), and moves the cycle along once an hour with the relayer's key: the
   tick is open to anyone and can only advance the cycle, never move a pet's money elsewhere.
   Since 30 Oct a cycle counts and pays its jars a page per tick (there is no jar limit), so the
   hourly run ticks again while the contract has pages to go (lib/savings-pages.ts). */

export type Jar = { principal: string; fresh: string; withdrawing: string; earned: string };
export type Book = { pool: string; principal_total: string; queued: string; earned_total: string; cycle: { amount: string; ready_epoch: number; unstaked: boolean; payouts: Array<[string, string, string, string]> } | null; busy: boolean; last_count_at: number; last_yield: string; last_matured: string };
type Rates = { items: Array<{ at: number; since: number; yield: string; matured: string }> };
const RATES = "misc-savings-rates";
const YEAR_NS = 365 * 86_400 * 1e9;
export const toNear = (y: string | bigint) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;

const missing = (e: unknown) => /MethodNotFound/.test(e instanceof Error ? e.message : String(e));

/** The jar, or null on a contract without savings (v10). */
export async function jarOf(petId: string): Promise<Jar | null> {
  try {
    return (await near().view(PETS, "savings_of", { pet_id: petId })) as Jar;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** The paged cycle in progress (stage and how far its pages have gone), or null. */
export async function savingsRun(): Promise<SavingsRun | null> {
  try {
    return ((await near().view(PETS, "savings_run", {})) as SavingsRun | null) ?? null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export async function book(): Promise<Book | null> {
  try {
    return (await near().view(PETS, "savings_book", {})) as Book;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** The yearly rate the jars really earned over the last week of counts, or the estimate. */
export async function savingsRate(): Promise<{ rate: number; measured: boolean }> {
  const items = (await getDoc<Rates>(RATES).catch(() => null))?.items ?? [];
  const week = items.filter((r) => r.at > Date.now() * 1e6 - 7 * 86_400 * 1e9 && BigInt(r.matured) > 0n && r.since > 0);
  if (!week.length) return { rate: SAVINGS_RATE_ESTIMATE, measured: false };
  let y = 0, w = 0;
  for (const r of week) {
    const span = (r.at - r.since) / YEAR_NS;
    if (span <= 0) continue;
    y += toNear(r.yield);
    w += toNear(r.matured) * span;
  }
  // what the pets keep: Kibble takes 10% of the yield (contracts/pets SAVINGS_FEE_BPS, 26 Oct)
  return w > 0 ? { rate: (y / w) * 0.9, measured: true } : { rate: SAVINGS_RATE_ESTIMATE, measured: false };
}

/** Remember the count the contract made last, once. */
async function noteCount(b: Book) {
  if (!b.last_count_at) return;
  const doc = (await getDoc<Rates>(RATES).catch(() => null)) ?? { items: [] };
  const last = doc.items[doc.items.length - 1];
  if (last?.at === b.last_count_at) return;
  doc.items = [...doc.items, { at: b.last_count_at, since: last?.at ?? 0, yield: b.last_yield, matured: b.last_matured }].slice(-60);
  await putDoc(RATES, "misc", doc);
}

/** Move the savings cycle along (hourly), page after page while the contract has pages to go.
    Returns how many ticks went out, or why none did. */
/** The string a savings_tick returned ("counting", "weighed 3 of 9 jars", "nothing to unstake yet", "paid", …). */
function tickWord(out: unknown): string | null {
  const v = (out as { status?: { SuccessValue?: string } } | null)?.status?.SuccessValue;
  if (!v) return null;
  try { const s = JSON.parse(Buffer.from(v, "base64").toString("utf8")); return typeof s === "string" ? s : null; } catch { return null; }
}
/** A count, a weighing or a plan in progress goes on in the same run; anything else (nothing to unstake,
    paid, busy, empty, waiting on the pool) ends it, so no count is ever left open between hours. */
export function keepTicking(said: string): boolean {
  if (/^(counting|weighed|planned)/.test(said)) return true;
  const paid = /^paid (\d+) of (\d+)/.exec(said); // a payout spread over pages goes on until the last
  return !!paid && Number(paid[1]) < Number(paid[2]);
}

export async function tickSavings(): Promise<string> {
  const b = await book().catch(() => null);
  if (!b) return "no savings on this contract";
  await noteCount(b).catch(() => undefined);
  if (b.busy || (BigInt(b.principal_total) === 0n && BigInt(b.queued) === 0n && !b.cycle)) return b.busy ? "busy" : "empty";
  const account = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return "no relayer key";
  const signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account });
  let ticks = 0;
  let stage = "";
  while (ticks < MAX_TICKS_PER_RUN) {
    const out = await signer.call(PETS, "savings_tick", {}, { gas: "300 Tgas" });
    ticks++;
    // what the tick did, from its own answer: the view (final) can lag a tick behind, and reading it made
    // the run start a fresh count it then left half done, freezing the jars until the next hour (1 Nov scan)
    const said = tickWord(out);
    const [after, run] = await Promise.all([book().catch(() => null), savingsRun().catch(() => null)]);
    if (after) await noteCount(after).catch(() => undefined);
    stage = said ?? run?.stage ?? "";
    if (said !== null ? !keepTicking(said) : !after || !wantsAnotherTick(run, after.busy)) break;
  }
  return `ticked ${ticks}x${stage ? ` (${stage})` : ""}`;
}
