import type { AnswerProof, MatchProof, PinnedSigner } from "./referee";
import type { RiddleReveal } from "./riddle-pool-math";
import type { Decision } from "./duel-rule";

/* One match of a signed Sunday bracket (upgrade 10), played so a flaky enclave can't cost it: each signed
   call is tried again a few times with backoff (34 of 74 signed match calls failed in the 28 Oct
   calibration, nearly all HTTP and signature errors that pass on a second try), and every signed answer
   and verdict is kept the moment it comes back, first write wins (insertDoc), like a riddle market's
   answer. A run cut off between calls, or one that gives up for now, leaves what it got for the next
   one: a pet answers each slot once, and the referee judges exactly those answers.
   No server-only imports, so the tests can drive it with a fake signer and an in-memory store. */

export type Keep = { get<T>(key: string): Promise<T | null>; insert(key: string, data: unknown): Promise<boolean> };
/** Whether a kept signed answer was asked exactly `riddle`, as `mind` in `mood` (an unreadable request counts:
    the contract is the final check). One asked other bytes would fail settlement on every pass. */
export function askedQuestion(p: { request_text: string }, riddle: string, mind?: string, mood?: string): boolean {
  let q: Record<string, unknown> | null = null;
  try { q = JSON.parse((JSON.parse(p.request_text) as { messages: Array<{ content: string }> }).messages[1].content); } catch { return true; }
  return !!q && q.riddle === riddle && q.personality === mind && q.mood === mood;
}
export type Verdict = {
  winner: "a" | "b" | "draw"; reason: string; proof: MatchProof; decision?: Decision;
  /** a sudden-death round: who was read first and the judge's ruling on each pet */
  round?: { order: Decision["order"]; correct: { a: boolean; b: boolean } };
};
export type Signers = {
  /** `personality`: a personal duel (arena rule 4) asks each pet as its own */
  answer(signer: PinnedSigner, slot: string, pet: string, riddle: string, personality?: string, mood?: string): Promise<AnswerProof>;
  verdict(signer: PinnedSigner, slot: string, petA: string, petB: string, riddle: RiddleReveal, replyA: string, replyB: string): Promise<Verdict>;
};
export type RetryOpts = { tries?: number; baseMs?: number; until?: number; sleep?: (ms: number) => Promise<void>; /** a panel: how long judges 1 and 2 get before judge 3 is asked too */ panelWaitMs?: number };

/** Errors another try can't fix: the prompt or enclave pinned on chain isn't this app's, no API key, or
    a request the cloud refuses as such (4xx other than timeouts and rate limits). */
export function permanent(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  if (/registered on chain is not this app's|signed by another enclave|NEAR_AI_API_KEY/.test(m)) return true;
  const status = /did not answer \((\d{3})\)/.exec(m)?.[1];
  return !!status && status.startsWith("4") && status !== "408" && status !== "429";
}

/** `fn`, tried up to `tries` times, waiting baseMs, 3×baseMs, … between, never starting a wait that
    would end after `until`. The last error is thrown. */
export async function withRetry<T>(fn: () => Promise<T>, o: RetryOpts = {}): Promise<T> {
  const tries = o.tries ?? 3, base = o.baseMs ?? 2_000, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let k = 0; ; k++) {
    try {
      return await fn();
    } catch (e) {
      const wait = base * 3 ** k;
      if (k + 1 >= tries || permanent(e) || (o.until !== undefined && Date.now() + wait > o.until)) throw e;
      await sleep(wait);
    }
  }
}

const slotKey = (week: string, slot: string) => `misc-tournament-signed-${week}-${slot.replace(/[^A-Za-z0-9]+/g, "-")}`;
export const answerKey = (week: string, slot: string, pet: string) => `${slotKey(week, slot)}-pet-${pet}`;
export const verdictKey = (week: string, slot: string) => `${slotKey(week, slot)}-verdict`;

/** Whatever was stored first under `key`, else `make()`'s value stored there (and that, if a parallel run
    stored first). A kept value `ok` refuses (another slot's, half written) is made again but never replaces it. */
export async function once<T>(keep: Keep, key: string, ok: (v: T) => boolean, make: () => Promise<T>): Promise<T> {
  const have = await keep.get<T>(key).catch(() => null);
  if (have && ok(have)) return have;
  const fresh = await make();
  if (have) return fresh;
  await keep.insert(key, fresh).catch(() => false);
  const won = await keep.get<T>(key).catch(() => null);
  return won && ok(won) ? won : fresh;
}

/** Play one signed match: both answers (in parallel, each kept on its own), then the verdict on them:
    the match referee's, or (Odds upgrade 18) the match judges' with `panel`, judge 1 being `referee`. */
export async function playSignedMatch(
  deps: { keep: Keep; sign: Signers; retry?: RetryOpts },
  m: { week: string; slot: string; pet: PinnedSigner; referee: PinnedSigner; a: string; b: string; riddle: RiddleReveal; panel?: Panel },
): Promise<Played> {
  // a judged match keeps its verdicts apart from a referee's ("-judge"): they are other calls
  return playSigned(deps, { slot: m.slot, a: m.a, b: m.b, signerA: m.pet, signerB: m.pet, referee: m.referee, riddle: m.riddle, answerKey: (pet) => answerKey(m.week, m.slot, pet), verdictKey: `${verdictKey(m.week, m.slot)}${m.panel ? "-judge" : ""}`, panel: m.panel });
}

/** Round 1's keys are a coin-toss duel's; a sudden-death duel's later rounds add "-r<round>". */
export const duelAnswerKey = (duelId: number, pet: string, round = 1) => `misc-duel-signed-${duelId}${round > 1 ? `-r${round}` : ""}-pet-${pet}`;
export const duelVerdictKey = (duelId: number, round = 1) => `misc-duel-signed-${duelId}${round > 1 ? `-r${round}` : ""}-verdict`;

/** Play one signed duel (arena, verifiability 28 Oct): each pet answers with the pet-answer enclave of its
    own brain size pinned at accept, then the pinned duel referee judges exactly those answers. `label` is
    "<arena>:duel:<id>" (the arena's `duel_signers` view gives it); a sudden-death round passes its
    `round` and its own label (lib/duel-rule.ts roundLabel). Kept and retried like a Sunday match. */
export async function playSignedDuel(
  deps: { keep: Keep; sign: Signers; retry?: RetryOpts },
  d: { duelId: number; round?: number; label: string; a: string; b: string; signerA: PinnedSigner; signerB: PinnedSigner; referee: PinnedSigner; riddle: RiddleReveal; panel?: Panel; minds?: { a: string; b: string }; moods?: { a: string; b: string } },
): Promise<Played> {
  const round = d.round ?? 1;
  return playSigned(deps, { slot: d.label, a: d.a, b: d.b, signerA: d.signerA, signerB: d.signerB, referee: d.referee, riddle: d.riddle, answerKey: (pet) => duelAnswerKey(d.duelId, pet, round), verdictKey: duelVerdictKey(d.duelId, round), panel: d.panel, minds: d.minds, moods: d.moods });
}

/** A judge panel's two (or three) rulings agree on both pets. */
const sameRuling = (x?: Verdict["round"], y?: Verdict["round"]) => !!x && !!y && x.correct.a === y.correct.a && x.correct.b === y.correct.b;

/** Judges 2 and 3 of a panel (judge 1 is the `referee`). */
export type Panel = { second: PinnedSigner; third: PinnedSigner };
/** One judge's ruling, with its seat on the panel (1 to 3). */
export type Ruling = { judge: 1 | 2 | 3; v: Verdict };
/** What a match or a duel round played: both answers and the verdicts to send, in sending order. With a
    panel, `rulings` holds two judges that agree, or all three; `v`, `v2` and `v3` are its verdicts in that
    order (the contracts read each verdict's judge from the model it asked, so any order settles). */
export type Played = { pa: AnswerProof; pb: AnswerProof; v: Verdict; v2?: Verdict; v3?: Verdict; rulings?: Ruling[] };

/** The verdicts to send from what each judge gave (undefined: it failed for now), in seat order: judges 1
    and 2 when they agree, all three when all three answered (each pet's majority, which is any agreeing
    pair's ruling), else the two that answered when they agree; null when the ones that answered don't
    settle it yet (one or none came back, or two that disagree while the third is down). The contracts'
    rule (signed::panel_flags). Judges 1 and 2 first, as contracts before 1 Nov required. */
export function panelPick(got: Array<Verdict | undefined>): Ruling[] | null {
  return pickPanel(got, (x, y) => sameRuling(x.round, y.round));
}

/** `panelPick` for any kind of verdict: `same` says whether two rulings agree. */
export function pickPanel<V>(got: Array<V | undefined>, same: (x: V, y: V) => boolean): Array<{ judge: 1 | 2 | 3; v: V }> | null {
  const have: Array<{ judge: 1 | 2 | 3; v: V }> = [];
  got.forEach((v, i) => { if (v !== undefined) have.push({ judge: (i + 1) as 1 | 2 | 3, v }); });
  if (got[0] !== undefined && got[1] !== undefined && same(got[0], got[1])) return have.slice(0, 2);
  if (have.length === 3) return have;
  if (have.length === 2 && same(have[0].v, have[1].v)) return have;
  return null;
}

/** Ask a three-judge panel: judges 1 and 2 at once, judge 3 as soon as one of them fails, they differ, or
    they haven't both answered within `waitMs` (a model that hangs rather than fails, 1 Nov). Returns the
    rulings to send (`pickPanel`) the moment they settle it; throws the last error when the judges that
    answered don't (the ones that failed are asked again next time; `ask` keeps what came back). */
export async function askPanel<V>(ask: (k: 0 | 1 | 2) => Promise<V>, same: (x: V, y: V) => boolean, waitMs = 20_000): Promise<Array<{ judge: 1 | 2 | 3; v: V }>> {
  const got: Array<V | undefined> = [undefined, undefined, undefined];
  let last: unknown;
  const pending = new Map<number, Promise<number>>(), started = new Set<number>();
  const start = (k: 0 | 1 | 2) => {
    if (started.has(k)) return;
    started.add(k);
    pending.set(k, ask(k).then((v) => { got[k] = v; return k; }, (e) => { last = e; return k; }));
  };
  start(0);
  start(1);
  let tid: ReturnType<typeof setTimeout> | undefined;
  const timer = new Promise<"wait">((r) => { tid = setTimeout(() => r("wait"), waitMs); });
  let waited = false, pick = pickPanel(got, same);
  try {
    while (!pick && (pending.size || !started.has(2))) {
      if (!pending.size) { start(2); continue; } // the two disagree
      const k = await Promise.race([...pending.values(), ...(waited ? [] : [timer])]);
      if (k === "wait") { waited = true; start(2); continue; }
      pending.delete(k);
      if (got[k] === undefined) start(2); // a judge failed: bring in the third
      pick = pickPanel(got, same);
    }
  } finally {
    clearTimeout(tid);
  }
  if (!pick) throw last instanceof Error ? last : new Error("the judges that answered don't agree yet; the one that failed is asked again next time");
  return pick;
}

async function playSigned(
  deps: { keep: Keep; sign: Signers; retry?: RetryOpts },
  m: { slot: string; a: string; b: string; signerA: PinnedSigner; signerB: PinnedSigner; referee: PinnedSigner; riddle: RiddleReveal; answerKey: (pet: string) => string; verdictKey: string; panel?: Panel; minds?: { a: string; b: string }; moods?: { a: string; b: string } },
): Promise<Played> {
  const { keep, sign, retry } = deps;
  // a kept answer counts only if it was asked this very question (riddle, personality, mood): one asked
  // with other bytes would fail settlement on every pass, so it is asked again instead
  const askedThis = (p: AnswerProof, mind?: string, mood?: string) => askedQuestion(p, m.riddle.text, mind, mood);
  const answer = (pet: string, signer: PinnedSigner, mind?: string, mood?: string) =>
    once<AnswerProof>(keep, m.answerKey(pet), (p) => p.pet === pet && p.market === m.slot && typeof p.answer === "string" && !!p.signature && askedThis(p, mind, mood), () => withRetry(() => sign.answer(signer, m.slot, pet, m.riddle.text, mind, mood), retry));
  // both answers are asked even when one fails, so the one that came back is kept for the next run
  const [ra, rb] = await Promise.allSettled([answer(m.a, m.signerA, m.minds?.a, m.moods?.a), answer(m.b, m.signerB, m.minds?.b, m.moods?.b)]);
  if (ra.status === "rejected") throw ra.reason;
  if (rb.status === "rejected") throw rb.reason;
  const pa = ra.value, pb = rb.value;
  // a kept verdict counts only for these very answers: it notes the signatures of the two it judged
  const on: [string, string] = [pa.signature, pb.signature];
  const judged = (v: Verdict & { on?: string[] }) => v.proof?.slot === m.slot && !!v.proof.signature && v.on?.[0] === on[0] && v.on?.[1] === on[1];
  // each judge's verdict is kept on its own key ("-j2", "-j3" after judge 1's)
  const judge = (signer: PinnedSigner, key: string) =>
    once<Verdict & { on?: string[] }>(keep, key, judged, async () => ({ ...(await withRetry(() => sign.verdict(signer, m.slot, m.a, m.b, m.riddle, pa.answer, pb.answer), retry)), on }));
  if (!m.panel) return { pa, pb, v: await judge(m.referee, m.verdictKey) };
  // the judge panel: judges 1 and 2 at once (both kept even when one fails); judge 3 as soon as one of
  // them fails, they differ, or they haven't both answered within panelWaitMs (a model that hangs rather
  // than fails, 1 Nov). Any two that agree settle it the moment they are in, so one model down stops nothing
  const seats = [m.referee, m.panel.second, m.panel.third], keys = [m.verdictKey, `${m.verdictKey}-j2`, `${m.verdictKey}-j3`];
  const pick = await askPanel((k) => judge(seats[k], keys[k]), (x, y) => sameRuling(x.round, y.round), retry?.panelWaitMs);
  return { pa, pb, v: pick[0].v, v2: pick[1]?.v, v3: pick[2]?.v, rulings: pick };
}
