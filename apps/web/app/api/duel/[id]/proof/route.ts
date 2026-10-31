import { NextResponse } from "next/server";
import { duelExists, duelSigners, getDuel, readDuelTranscript } from "@/lib/arena";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { attestationChecked, signerVerified } from "@/lib/attestation";
import { swr } from "@/lib/swr";

export const runtime = "nodejs";

/* GET /api/duel/ID/proof → everything that decided a duel, for anyone to check again: the duel as the
   arena holds it, the enclave keys it pinned before the duel (duel_signers), every signed answer and
   judge ruling kept (each the exact request, reply, signature and signed text), the settlement
   transaction, and Kibble's own check of each signing enclave's hardware attestation (NEAR AI Cloud's
   attestation needs an API key, so the result is published here). Nothing here is private: the duel
   page already shows the answers. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  try {
    await rateLimit("duel-proof", callerIp(req), 60, 10 * 60 * 1000);
  } catch {
    return NextResponse.json({ error: "Too many requests for now. Give it a few minutes." }, { status: 429 });
  }
  // only a real duel is cached: a made-up number never writes to the store
  if (!(await duelExists(id).catch(() => false))) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  const out = await swr(`duel-proof:${id}`, 10 * 60_000, () => build(id)).catch(() => null);
  if (!out) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  return NextResponse.json(out, { headers: { "Cache-Control": "public, max-age=60" } });
}

async function build(id: number) {
  const [duel, pins, t] = await Promise.all([getDuel(id), duelSigners(id).catch(() => null), readDuelTranscript(id).catch(() => null)]);
  if (!duel) return null;
  const signed = t?.signed ?? null;
  // every enclave that signed something in this duel, checked against its model's attestation now
  const calls = signed ? (signed.rounds?.length ? signed.rounds : [{ answers: signed.answers, verdict: signed.verdict, panel: undefined }]).flatMap((r) => [r.answers.a, r.answers.b, r.verdict, r.panel?.verdict_2, r.panel?.verdict_3]) : [];
  const signers = [...new Map(calls.filter((c): c is NonNullable<typeof c> => !!c).map((c) => [`${c.model}|${c.signing_address.toLowerCase()}`, { model: c.model, signer: c.signing_address.toLowerCase() }])).values()];
  const hardware = await Promise.all(signers.map(async (s) => {
    const att = await attestationChecked(s.model).catch(() => null);
    return { ...s, checked_at: att?.at ?? null, verified: att && !att.error ? signerVerified(att, s.signer) : null, note: !att || att.error ? "Could not reach NEAR AI's attestation right now" : signerVerified(att, s.signer) ? "Intel TDX quote and NVIDIA GPU evidence checked with a fresh nonce; this key belongs to a machine that passed" : "Not among the machines that pass right now (enclave machines rotate; the signature itself still checks against the key the arena pinned)" };
  }));
  return {
    duel_id: id,
    contract: "arena.kibble.near",
    how_to_check: [
      "Each signed call: signed_text must equal `<model>:sha256(request_text):sha256(response_text)`, and the ECDSA signature over signed_text must recover to signing_address.",
      "signing_address must be the key the arena pinned for that role before the duel (pins: pet_a, pet_b, referee = judge 1, judges = 1, 2, 3).",
      "The riddle: /api/arena/riddle-pool?duel=ID gives the draw; the riddle's proof rebuilds the pool root locked on chain.",
      "The winner: the arena contract re-checks every signature itself in settle_duel_signed and decides from the judges' right/wrong flags; see the settlement transaction.",
    ],
    duel,
    pins,
    settled_tx: t?.tx ?? null,
    signed,
    hardware,
  };
}
