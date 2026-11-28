import "server-only";
import riddles from "@content/riddles.json";
import { fetchSignature, sha256hex, verifyReply } from "./verify";
import type { Riddle } from "./riddles";
import { DUEL_JUDGE_PROMPT, judgeRequest, readJudge } from "./duel-rule";
import { MATCH_REFEREE_PROMPT, PET_ANSWER_PROMPT, PET_DUEL_PROMPT, PET_MOOD_PROMPT, matchRequest, petAnswerRequest, readContent, readWinner, riddleRefereeRequest } from "./signed-rules";

/* The referee for riddle markets, with proof. The odds contract settles a riddle market only on a
   verdict the referee model signed inside its enclave on NEAR AI Cloud (contracts/odds/src/referee.rs),
   so the request goes out as exact bytes we keep, and the enclave's signature over
   "<model>:sha256(request):sha256(response)" is fetched and checked here before anything is sent
   on chain. The contract checks the same things again, plus the registered key and prompt.

   The request shape is part of the contract's checks: two messages, the registered prompt
   (content/riddles.json `market_referee_prompt`) and one JSON question
   {market, riddle, answer, accepted, reply}. Change it only together with the contract: from odds
   upgrade 11 (round-4 audit A1) the contract rebuilds the request byte for byte
   (`referee::referee_request`), key order and max_tokens included.

   Upgrade 10 (lib/signed-rules.ts): the reply is the pet's own answer, itself a signed call to the
   pet-answer model, and a Sunday match is judged the same way by the match referee. The model and the
   prompt hash each market must use are the ones pinned on chain when it opened (`upgrade_10`). */

export const REFEREE_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
export const MARKET_REFEREE_PROMPT: string = riddles.market_referee_prompt;
/** What the admin registers on chain with set_referee_key. */
export const marketRefereePromptSha = () => sha256hex(MARKET_REFEREE_PROMPT);
const BASE_URL = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";

/** One signed model call, everything needed to check it again, on chain or in a browser. */
export type CallProof = {
  model: string;
  request_text: string;
  response_text: string;
  signature: string;
  signing_address: string;
  /** "<model>:<sha256 of request_text>:<sha256 of response_text>", what the enclave signed */
  signed_text: string;
};
/** A pet's signed answer (upgrade 10): `answer` is the reply's content exactly, the referee's "reply". */
export type AnswerProof = CallProof & { market: string; pet: string; answer: string };
/** Everything needed to check the verdict again, on chain or in a browser. */
export type RiddleProof = CallProof & {
  /** "<odds contract>:<market id>", as the referee was told */
  market: string;
  /** upgrade 10: the pet's own signed answer that the referee judged */
  answer_proof?: AnswerProof;
};
export type SignedRiddleVerdict = { cracked: boolean; reason: string; proof: RiddleProof };
/** A Sunday match's signed verdict (upgrade 10). */
export type MatchProof = CallProof & { slot: string };
/** The enclave a market's calls must come from, as pinned on chain (`upgrade_10`). */
export type PinnedSigner = { address: string; model: string; prompt_sha256: string; /** arena: a pet-answer signer registered as answering in character (rule 4) */ personal?: boolean; /** and with each round's mood (rule 5) */ moods?: boolean };

/** Read the verdict the way the contract does: the JSON object in the reply's content, "cracked": yes/no. */
export function readCracked(responseText: string): { cracked?: boolean; reason: string } {
  try {
    const content = (JSON.parse(responseText) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content ?? "";
    const v = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)) as { cracked?: unknown; reason?: unknown };
    const c = v.cracked;
    const cracked = typeof c === "boolean" ? c : typeof c === "string" && /^yes$/i.test(c) ? true : typeof c === "string" && /^no$/i.test(c) ? false : undefined;
    return { cracked, reason: typeof v.reason === "string" && v.reason.trim() ? v.reason.trim() : "The referee gave no reason." };
  } catch {
    return { reason: "The referee's reply was not a verdict." };
  }
}

/** Send `body` as exact bytes, fetch the enclave's signature and check it against the model's
    attestation. `accept` reads the reply; an unreadable one is asked again once. Throws when no
    checked, signed reply comes back. */
async function signedCall<T>(body: { model: string }, accept: (responseText: string) => T | undefined, what: string): Promise<{ value: T; proof: CallProof }> {
  const apiKey = process.env.NEAR_AI_API_KEY;
  if (!apiKey) throw new Error("NEAR_AI_API_KEY is not set");
  let last = `${what} gave no usable reply`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const requestBytes = Buffer.from(JSON.stringify(body), "utf8");
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity", "x-no-aliasing": "true" },
      body: requestBytes,
      // 30 s: an enclave answers a riddle or a verdict in a few seconds; one that hangs is asked again
      // rather than holding a duel's run until the request is cut off (5 Nov)
      signal: AbortSignal.timeout(30_000),
    });
    const responseBytes = new Uint8Array(await r.arrayBuffer());
    const responseText = Buffer.from(responseBytes).toString("utf8");
    if (!r.ok) throw new Error(`${what} did not answer (${r.status})`);
    const value = accept(responseText);
    if (value === undefined) continue;
    const id = (JSON.parse(responseText) as { id?: string }).id;
    if (!id) throw new Error(`${what}'s reply has no id to fetch its signature by`);
    const sig = await fetchSignature(id, body.model, 8);
    if (!sig?.signature || !sig.signing_address || !sig.text) { last = "no signature from the enclave"; continue; }
    const check = await verifyReply({ model: body.model, requestBytes, responseBytes, sig });
    if (!check.verified || check.signedBy !== "model") { last = `the signature did not check out: ${check.reason ?? "signed by the gateway, not the model"}`; continue; }
    return { value, proof: { model: body.model, request_text: requestBytes.toString("utf8"), response_text: responseText, signature: sig.signature, signing_address: sig.signing_address.toLowerCase(), signed_text: sig.text } };
  }
  throw new Error(last);
}

/** A reply signed by an enclave other than the pinned one: the contract would refuse it, so nothing settles until
    the new key is registered on chain (it counts a day later). The operator is told at once (11 Nov scan). */
function pinMismatch(message: string, signer: PinnedSigner): Error {
  void import("./alert").then(({ alertOperator }) => alertOperator(`pin-${signer.model}`, `NEAR AI's ${signer.model} enclave is signing with a key other than the one pinned on chain (${signer.address.slice(0, 10)}…): ${message}. Duels and markets pinned to it can't settle until the new key is registered.`, 6 * 3_600_000)).catch(() => undefined);
  return new Error(message);
}

/** The pinned signer must be the enclave this app's prompt was registered for: otherwise the contract
    would refuse the call, so it isn't made. */
function checkPinned(signer: PinnedSigner, prompt: string, what: string) {
  if (sha256hex(prompt) !== signer.prompt_sha256) throw new Error(`the ${what} prompt registered on chain is not this app's (re-register it or update the app)`);
}

/** Upgrade 10: the pet answers `riddle` for `market` (a riddle market, or one match slot), in a call
    signed by the pet-answer enclave the market opened with. The answer is the reply's content as signed.
    With `personality` (a personal duel, arena rule 4) it answers as that personality (PET_DUEL_PROMPT). */
export async function signedPetAnswer(signer: PinnedSigner, market: string, pet: string, riddle: string, personality?: string, mood?: string): Promise<AnswerProof> {
  // the question's shape follows the duel's rule; the system prompt is whichever one the pinned signer was
  // registered with (the contract checks only its hash). While the answer keys switch one by one, a duel can
  // pin a plain rule with a newer key: it is then asked {market, pet, riddle} under that key's prompt.
  const want = personality === undefined ? PET_ANSWER_PROMPT : mood === undefined ? PET_DUEL_PROMPT : PET_MOOD_PROMPT;
  const prompt = [want, PET_ANSWER_PROMPT, PET_DUEL_PROMPT, PET_MOOD_PROMPT].find((p) => sha256hex(p) === signer.prompt_sha256);
  if (!prompt) checkPinned(signer, want, "pet-answer");
  const { value, proof } = await signedCall(petAnswerRequest(signer.model, market, pet, riddle, personality, mood, prompt), readContent, "the pet");
  if (proof.signing_address !== signer.address.toLowerCase()) throw pinMismatch("the pet's answer was signed by another enclave than the one pinned for this market", signer);
  return { ...proof, market, pet, answer: value };
}

/** Upgrade 10: the match referee judges two pets' signed answers for one slot of a Sunday bracket. */
export async function signedMatchVerdict(signer: PinnedSigner, slot: string, petA: string, petB: string, riddle: Pick<Riddle, "text" | "answer" | "accepted">, replyA: string, replyB: string): Promise<{ winner: "a" | "b" | "draw"; reason: string; proof: MatchProof }> {
  checkPinned(signer, MATCH_REFEREE_PROMPT, "match-referee");
  let reason = "";
  const { value, proof } = await signedCall(matchRequest(signer.model, slot, petA, petB, riddle, replyA, replyB), (t) => { const v = readWinner(t); reason = v.reason; return v.winner; }, "the match referee");
  if (proof.signing_address !== signer.address.toLowerCase()) throw pinMismatch("the match verdict was signed by another enclave than the one pinned for this market", signer);
  return { winner: value, reason, proof: { ...proof, slot } };
}

/** The duel judge (arena, 30 Oct): whether each of two signed answers, listed in the order the duel's draw
    seed sets, is correct (lib/duel-rule.ts). The contract decides the winner from these flags. */
export async function signedDuelJudgement(signer: PinnedSigner, duel: string, riddle: Pick<Riddle, "text" | "answer" | "accepted">, pet1: string, reply1: string, pet2: string, reply2: string): Promise<{ correct1: boolean; correct2: boolean; reason: string; proof: MatchProof }> {
  checkPinned(signer, DUEL_JUDGE_PROMPT, "duel judge");
  let got: { correct1?: boolean; correct2?: boolean; reason: string } = { reason: "" };
  const { proof } = await signedCall(judgeRequest(signer.model, duel, riddle, pet1, reply1, pet2, reply2), (t) => { got = readJudge(t); return got.correct1 !== undefined && got.correct2 !== undefined ? true : undefined; }, "the duel judge");
  if (proof.signing_address !== signer.address.toLowerCase()) throw pinMismatch("the duel judgement was signed by another enclave than the one pinned for this duel", signer);
  return { correct1: got.correct1!, correct2: got.correct2!, reason: got.reason, proof: { ...proof, slot: duel } };
}

/** Ask the referee whether `reply` cracks `riddle`, for market `market`, and return its verdict with
    the enclave's signature, already checked against the model's attestation. Throws when no signed
    yes/no comes back (the market then waits for the next pass, or voids a day after its close).
    `exact`: the reply goes in byte for byte (upgrade 10: it must equal the pet's signed answer);
    otherwise it is cut to 600 characters as before. */
export async function signedRiddleVerdict(market: string, riddle: Pick<Riddle, "text" | "answer" | "accepted">, reply: string, exact = false, judge?: PinnedSigner): Promise<SignedRiddleVerdict> {
  // odds upgrade 19: one of a market's three riddle judges, each asked the referee's own request with its model
  if (judge) checkPinned(judge, MARKET_REFEREE_PROMPT, "riddle judge");
  const body = riddleRefereeRequest(judge?.model ?? REFEREE_MODEL, MARKET_REFEREE_PROMPT, market, riddle, exact ? reply : reply.slice(0, 600));
  let reason = "";
  const { value, proof } = await signedCall(body, (t) => { const v = readCracked(t); reason = v.reason; return v.cracked; }, judge ? "the riddle judge" : "the referee");
  if (judge && proof.signing_address !== judge.address.toLowerCase()) throw pinMismatch("the riddle verdict was signed by another enclave than the judge pinned for this market", judge);
  return { cracked: value, reason, proof: { ...proof, market } };
}
