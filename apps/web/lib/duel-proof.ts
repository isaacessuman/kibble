import "server-only";
import { duelDraw, duelRoundDraws, duelSigners, getDuel, readDuelTranscript } from "./arena";
import { attestationChecked, signerVerified } from "./attestation";
import { swr } from "./swr";

/* A duel's full proof (31 Oct): what /api/duel/ID/proof serves raw and /duel/ID/proof tells as a story.
   One builder, so the readable page and the raw file can never disagree. */

export type DuelProof = NonNullable<Awaited<ReturnType<typeof build>>>;
/** Null when there is no such duel. Only a settled duel's proof is cached (ten minutes): one still open or
    being played is read fresh, so its page never shows the duel as it was before it finished. */
export async function duelProof(id: number) {
  const d = await getDuel(id);
  if (!d) return null;
  if (d.status !== "settled") return build(id);
  const v = await swr(`duel-proof-settled:${id}`, 10 * 60_000, () => build(id));
  // signed (pinned) and settled, but its transcript wasn't written yet when this was cached: read it again
  if (v && v.pins && !v.signed && !/^No verdict within a day/.test(v.duel.reason ?? "")) return build(id);
  return v;
}

async function build(id: number) {
  // a failed read throws (nothing is cached) rather than reading as "no signatures" for ten minutes
  const [duel, pins, t, first, later] = await Promise.all([getDuel(id), duelSigners(id), readDuelTranscript(id), duelDraw(id), duelRoundDraws(id).catch(() => [])]);
  if (!duel) return null;
  const signed = t?.signed ?? null;
  // every enclave that signed something in this duel, checked against its model's attestation now
  const calls = signed ? (signed.rounds?.length ? signed.rounds : [{ answers: signed.answers, verdict: signed.verdict, panel: undefined }]).flatMap((r) => [r.answers.a, r.answers.b, r.verdict, r.panel?.verdict_2, r.panel?.verdict_3]).concat(signed.estimate ? [signed.estimate.answers.a, signed.estimate.answers.b] : []) : [];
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
    // when Kibble recorded the result, seconds after the payout (ms); the arena's own settled_at is the
    // round-1 draw for a drawn duel, on purpose (an Odds market treats the result as fixed from the draw)
    recorded_at: t?.settledAt ?? null,
    // when the chain drew each round's riddle (ns), round 1 first
    // (the arena's round list already holds round 1 on newer duels: keep it once)
    draw_times: [first ?? later.find((d) => (d?.round ?? 1) === 1), ...later.filter((d) => (d?.round ?? 1) !== 1)].filter((d): d is NonNullable<typeof d> => !!d?.drawn_at).map((d) => ({ round: d.round ?? 1, drawn_at: d.drawn_at })),
    signed,
    // a rule-7 duel's estimate round as the transcript read it (the numbers off each signed reply)
    transcript_estimate: t?.estimate ? { guesses: t.estimate.guesses } : null,
    // the reason with the pets' names: a judge says "pet 1" in its reading order, which a round's seed may
    // have set B first; arena code before 8 Nov recorded that sentence as it was (7 Nov scan, #97 and #101)
    named_reason: t?.referee?.reason ?? null,
    hardware,
  };
}
