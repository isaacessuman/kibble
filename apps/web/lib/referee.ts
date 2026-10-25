import "server-only";
import riddles from "@content/riddles.json";
import { fetchSignature, sha256hex, verifyReply } from "./verify";
import type { Riddle } from "./riddles";

/* The referee for riddle markets, with proof. The odds contract settles a riddle market only on a
   verdict the referee model signed inside its enclave on NEAR AI Cloud (contracts/odds/src/referee.rs),
   so the request goes out as exact bytes we keep, and the enclave's signature over
   "<model>:sha256(request):sha256(response)" is fetched and checked here before anything is sent
   on chain. The contract checks the same things again, plus the registered key and prompt.

   The request shape is part of the contract's checks: two messages, the registered prompt
   (content/riddles.json `market_referee_prompt`) and one JSON question
   {market, riddle, answer, accepted, reply}. Change it only together with the contract. */

export const REFEREE_MODEL = "z-ai/glm-5.3-flash";
export const MARKET_REFEREE_PROMPT: string = riddles.market_referee_prompt;
/** What the admin registers on chain with set_referee_key. */
export const marketRefereePromptSha = () => sha256hex(MARKET_REFEREE_PROMPT);
const BASE_URL = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";

/** Everything needed to check the verdict again, on chain or in a browser. */
export type RiddleProof = {
  /** "<odds contract>:<market id>", as the referee was told */
  market: string;
  model: string;
  request_text: string;
  response_text: string;
  signature: string;
  signing_address: string;
  /** "<model>:<sha256 of request_text>:<sha256 of response_text>", what the enclave signed */
  signed_text: string;
};
export type SignedRiddleVerdict = { cracked: boolean; reason: string; proof: RiddleProof };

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

/** Ask the referee whether `reply` cracks `riddle`, for market `market`, and return its verdict with
    the enclave's signature, already checked against the model's attestation. Throws when no signed
    yes/no comes back (the market then waits for the next pass, or voids a day after its close). */
export async function signedRiddleVerdict(market: string, riddle: Pick<Riddle, "text" | "answer" | "accepted">, reply: string): Promise<SignedRiddleVerdict> {
  const apiKey = process.env.NEAR_AI_API_KEY;
  if (!apiKey) throw new Error("NEAR_AI_API_KEY is not set");
  const question = JSON.stringify({ market, riddle: riddle.text, answer: riddle.answer, accepted: riddle.accepted, reply: reply.slice(0, 600) });
  const body = {
    model: REFEREE_MODEL,
    messages: [{ role: "system", content: MARKET_REFEREE_PROMPT }, { role: "user", content: question }],
    max_tokens: 160,
    temperature: 0,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: "json_object" },
  };
  let last = "the referee gave no yes or no";
  for (let attempt = 0; attempt < 2; attempt++) {
    const requestBytes = Buffer.from(JSON.stringify(body), "utf8");
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity", "x-no-aliasing": "true" },
      body: requestBytes,
      signal: AbortSignal.timeout(60_000),
    });
    const responseBytes = new Uint8Array(await r.arrayBuffer());
    const responseText = Buffer.from(responseBytes).toString("utf8");
    if (!r.ok) throw new Error(`the referee did not answer (${r.status})`);
    const { cracked, reason } = readCracked(responseText);
    if (cracked === undefined) continue;
    const id = (JSON.parse(responseText) as { id?: string }).id;
    if (!id) throw new Error("the referee's reply has no id to fetch its signature by");
    const sig = await fetchSignature(id, REFEREE_MODEL, 8);
    if (!sig?.signature || !sig.signing_address || !sig.text) { last = "no signature from the enclave"; continue; }
    const check = await verifyReply({ model: REFEREE_MODEL, requestBytes, responseBytes, sig });
    if (!check.verified || check.signedBy !== "model") { last = `the signature did not check out: ${check.reason ?? "signed by the gateway, not the model"}`; continue; }
    return {
      cracked,
      reason,
      proof: { market, model: REFEREE_MODEL, request_text: requestBytes.toString("utf8"), response_text: responseText, signature: sig.signature, signing_address: sig.signing_address.toLowerCase(), signed_text: sig.text },
    };
  }
  throw new Error(last);
}
