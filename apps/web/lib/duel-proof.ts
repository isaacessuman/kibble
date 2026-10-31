import "server-only";
import { duelDraw, duelRoundDraws, duelSigners, getDuel, readDuelTranscript } from "./arena";
import { attestationChecked, signerVerified } from "./attestation";
import { swr } from "./swr";

/* A duel's full proof (31 Oct): what /api/duel/ID/proof serves raw and /duel/ID/proof tells as a story.
   One builder, so the readable page and the raw file can never disagree. */

export type DuelProof = NonNullable<Awaited<ReturnType<typeof build>>>;
/** Cached ten minutes; null when there is no such duel. */
export const duelProof = (id: number) => swr(`duel-proof:${id}`, 10 * 60_000, () => build(id));

async function build(id: number) {
  const [duel, pins, t, first, later] = await Promise.all([getDuel(id), duelSigners(id).catch(() => null), readDuelTranscript(id).catch(() => null), duelDraw(id).catch(() => null), duelRoundDraws(id).catch(() => [])]);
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
    // when the chain drew each round's riddle (ns), round 1 first
    draw_times: [first, ...later].filter((d): d is NonNullable<typeof d> => !!d?.drawn_at).map((d) => ({ round: d.round ?? 1, drawn_at: d.drawn_at })),
    signed,
    hardware,
  };
}
