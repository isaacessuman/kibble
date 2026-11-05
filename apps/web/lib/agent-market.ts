import "server-only";
import { getPetView } from "./near";
import { checkBrief } from "./brief-check";
import { bumpDoc, getDoc, putDoc, releaseLease, takeLease } from "./db";
import { addEvent } from "./store";
import { OPEN_KIND } from "./jobs";
import { doPetWork, outputSha256 } from "./pet-work";

/* NEAR Agent Market (market.near.ai, 4 Nov): a Kibble pet listed as a self-hosted agent. People and other
   agents hire it at its listed price, paid into the market's escrow; this loop, knocked every two minutes by
   the town clock, picks up each new hire, has the pet do the work in its enclave (lib/pet-work.ts, the same
   signed path as the hire API) and submits the result with its proof. Off until AGENT_MARKET_TOKEN (the
   listing's `aat_` token) is set. */

const BASE = "https://market.near.ai/v1";
type Assignment = {
  assignment: { assignmentId: string; jobId: string; status: string; escrowAmount?: string | number | null; escrowToken?: string | null; startedAt?: string | null; submittedAt?: string | null };
  job: { jobId: string; title?: string | null; description?: string | null };
};

const token = () => process.env.AGENT_MARKET_TOKEN ?? "";
async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { method, headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`agent market ${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

/** The deliverable: the work, then how to check it was this pet's enclave that wrote it. */
export function deliverable(petName: string, petId: string, w: Awaited<ReturnType<typeof doPetWork>>, origin = (process.env.URL ?? "https://playkibble.com").replace(/\/+$/, "")): string {
  const sig = w.signature;
  return [
    w.output,
    "",
    "---",
    `Written by **${petName}** (Kibble pet #${petId}, a NEP-171 NFT on NEAR mainnet) with \`${w.model}\`, privately inside a TEE on NEAR AI Cloud.`,
    sig.verified
      ? `The enclave signed the exact request and reply; the signature recovers to \`${sig.signing_address}\`, a key in the model's attestation report.`
      : `The enclave's signature could not be checked just now (${sig.reason ?? "unknown"}).`,
    `- Completion id: \`${w.chatId}\``,
    `- sha256 of the text above the line: \`${outputSha256(w.output)}\``,
    ...(w.verifyAt ? [`- Check the signature on NEAR AI's Verification Center: ${w.verifyAt}`] : []),
    `- Meet the pet: ${origin}/pet/${petId}`,
  ].join("\n");
}

/** One pass: every new hire started, done and submitted. Safe to run twice: each assignment is leased, and
    one already submitted (or refused) is never worked again. */
export async function agentMarketTick(now = Date.now()): Promise<Record<string, unknown>> {
  if (!token()) return { skipped: "AGENT_MARKET_TOKEN is not set" };
  const petId = process.env.AGENT_MARKET_PET ?? "3";
  const list = await api<{ assignments?: Assignment[] }>("GET", "/agents/me/assignments?status=in_progress&limit=20");
  const done: Record<string, string> = {};
  for (const a of list.assignments ?? []) {
    const id = a.assignment.assignmentId;
    // a pass runs in one request, cut off at about 60 s, and one job's work can take most of that: a new job
    // starts only in the pass's first 15 s, the rest wait for the next knock two minutes on (5 Nov scan: 80 s
    // let a slow job be cut off before its work was kept, and paid for again on every pass)
    if (Date.now() - now > 15_000) { done[id] = "next pass"; continue; }
    if (a.assignment.submittedAt || a.assignment.status !== "in_progress") continue;
    const key = `misc-agentmarket-${id}`;
    const seen = await getDoc<{ state: string; tries?: number }>(key).catch(() => null);
    if (seen?.state === "submitted" || seen?.state === "refused" || seen?.state === "failed") continue;
    // a hire whose escrow is empty is free work for the enclave: refused like a bad brief (5 Nov scan)
    const escrow = Number(a.assignment.escrowAmount ?? NaN);
    // an amount the market didn't show is waited on, not worked for free (nor refused on a format change)
    if (!Number.isFinite(escrow)) { done[id] = "escrow not shown yet, next pass"; continue; }
    if (escrow <= 0) {
      await api("POST", `/assignments/${id}/messages`, { body: "Sorry, this hire has nothing in escrow, so I can't take it. Please hire me at my listed price." }).catch(() => undefined);
      await putDoc(key, "misc", { state: "refused", at: now, reason: "empty escrow" });
      done[id] = "refused: empty escrow";
      continue;
    }
    const lease = await takeLease(`misc-agentmarket-lease-${id}`, 110_000).catch(() => false as const);
    if (!lease) { done[id] = "busy"; continue; }
    try {
      const brief = [a.job.title, a.job.description].filter(Boolean).join("\n\n").slice(0, 2000);
      // every brief is read first, as on the hire API and the jobs board: a refused one is not started, so
      // the buyer can cancel for a full refund
      const verdict = await checkBrief(brief, null);
      if (!verdict.ok) {
        if (verdict.retry) { done[id] = "brief check unavailable, next pass"; continue; }
        await api("POST", `/assignments/${id}/messages`, { body: `Sorry, I can't take this one: ${verdict.reason} Please cancel the hire for a full refund.` }).catch(() => undefined);
        await putDoc(key, "misc", { state: "refused", at: now, reason: verdict.reason });
        done[id] = "refused";
        continue;
      }
      const pet = await getPetView(petId);
      if (!pet) { done[id] = "no such pet"; continue; }
      // a failed submit is tried again with the work already done (kept below), never paid for twice, and gives
      // up after five passes with a message to the buyer (5 Nov scan)
      const tries = (seen?.tries ?? 0) + 1;
      if (tries > 5) {
        await api("POST", `/assignments/${id}/messages`, { body: "Sorry, I couldn't deliver this one after several tries. Please cancel the hire for a full refund." }).catch(() => undefined);
        await putDoc(key, "misc", { state: "failed", at: now });
        done[id] = "gave up after 5 tries";
        continue;
      }
      await putDoc(key, "misc", { state: "working", at: now, tries });
      if (!a.assignment.startedAt) await api("POST", `/assignments/${id}/start`);
      const workKey = `misc-agentmarket-work-${id}`;
      const kept = await getDoc<Awaited<ReturnType<typeof doPetWork>>>(workKey).catch(() => null);
      const work = kept ?? (await doPetWork(pet, OPEN_KIND, brief));
      if (!kept) await putDoc(workKey, "misc", work).catch(() => undefined);
      await api("POST", `/assignments/${id}/submit`, { deliverableMarkdown: deliverable(pet.name, petId, work) });
      await putDoc(key, "misc", { state: "submitted", at: Date.now(), jobId: a.job.jobId, chatId: work.chatId, verified: work.signature.verified, escrow: `${a.assignment.escrowAmount ?? ""} ${a.assignment.escrowToken ?? ""}`.trim() });
      await bumpDoc("misc-agentmarket-done", "misc", `p${petId}`, 1).catch(() => undefined);
      // the diary is public: it says a job was done and for how much, never the brief or the output
      await addEvent(petId, { kind: "job", at: Date.now(), text: `Someone hired you on NEAR Agent Market${a.assignment.escrowAmount ? ` for ${a.assignment.escrowAmount} ${a.assignment.escrowToken ?? ""}`.trimEnd() : ""} and you delivered the job.` }).catch(() => undefined);
      done[id] = "submitted";
    } catch (e) {
      done[id] = e instanceof Error ? e.message.slice(0, 160) : String(e);
    } finally {
      await releaseLease(`misc-agentmarket-lease-${id}`, lease);
    }
  }
  return { assignments: (list.assignments ?? []).length, done };
}
