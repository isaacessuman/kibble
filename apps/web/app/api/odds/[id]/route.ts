import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { market, notes, riddlePreimage, riddlePreimage3, riddleSeal, riddleSeal2, riddleSeal3, riddleDrawOf, rulingOf, trades } from "@/lib/odds";
import { getDoc } from "@/lib/db";
import { duelCommit, readDuelTranscript, storedDuelRiddle } from "@/lib/arena";
import type { RiddleProof } from "@/lib/referee";
import { shownAnswer } from "@/lib/signed-rules";

export const runtime = "nodejs";

type Reveal = { draw?: { seed: string; index: number; size: number; root: string }; id: string; text: string; answer: string; replies: Array<{ label: string; text: string; right?: boolean }>; verdict: string; hash: string; preimage?: string; recomputed?: boolean; proof?: RiddleProof & { salt?: string } };

/** One market and its trade log (the last 400 trades), for the charts. Once the answer is in, a
    riddle or duel market also carries the riddle it used, so anyone can hash it themselves and
    compare with the seal on chain. Before that, nothing: the riddle is secret until sealed. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad market id" }, { status: 400 });
  try {
    const [m, t, n] = await Promise.all([market(id), trades(id), notes(id)]);
    if (!m) return NextResponse.json({ error: "No such market" }, { status: 404 });
    // a flagged market may carry an admin ruling waiting out its day (the admin page and the Rules page show it)
    const ruling = m.proposal?.flagged_by ? await rulingOf(id).catch(() => null) : null;
    let reveal: Reveal | null = null;
    if (m.kind.kind === "riddle") {
      const r = await getDoc<{ riddle: { id: string; text: string; answer: string; accepted: string[] }; hash: string; salt?: string; answer?: string; cracked?: boolean; reason?: string; proof?: RiddleProof }>(`odds-riddle-${id}`).catch(() => null);
      if (r && r.cracked !== undefined && r.answer) {
        // the hash is worked out again here from what is shown, never just read back from the store
        const ver = (r as { v?: number }).v;
        // v4 (upgrade 14): drawn from the market's pool, unsalted; its draw is shown with it
        const v3 = ver === 3 || ver === 4;
        const salt = ver === 4 ? "" : r.salt;
        const hash = ver === 4 || r.salt ? (v3 ? riddleSeal3(r.riddle, salt ?? "") : riddleSeal2(r.riddle, salt ?? "")) : riddleSeal(r.riddle);
        const d = ver === 4 ? await riddleDrawOf(id).catch(() => null) : null;
        // (5 Nov scan: /api/odds/46 showed "An encore.</think>An encore — …") the answer as the Sunday
        // matches show it, after the model's leaked reasoning (lib/signed-rules.ts shownAnswer); the
        // signed bytes in the proof are untouched
        reveal = { id: r.riddle.id, text: r.riddle.text, answer: r.riddle.answer, replies: [{ label: "The pet", text: shownAnswer(r.answer), right: r.cracked }], verdict: r.cracked ? "Cracked it" : "Missed", hash, preimage: ver === 4 || r.salt ? (v3 ? riddlePreimage3(r.riddle, salt ?? "") : riddlePreimage(r.riddle, salt ?? "")) : undefined, recomputed: hash === (m.sealed_hash ?? r.hash),
          draw: d?.seed ? { seed: d.seed, index: d.picks[0], size: d.pools.sizes[d.pools.plan[0]], root: d.pools.roots[d.pools.plan[0]] } : undefined,
          // the referee's signed verdict, so the Resolution panel can check it in the browser:
          // sha256 both texts, recover the EIP-191 signer of signed_text, compare with the key on chain
          proof: r.proof ? { ...r.proof, salt: r.salt } : undefined };
      }
    } else if (m.kind.kind === "duel" && m.status !== "open") {
      const [d, c, full] = await Promise.all([readDuelTranscript(m.kind.duel_id).catch(() => null), duelCommit(m.kind.duel_id), storedDuelRiddle(m.kind.duel_id)]);
      // a featured duel committed a salted hash when its market opened (lib/arena.ts commitDuelRiddle): reveal the salt
      // a signed duel keeps the riddle it settled with; a drawn one is unsalted, with the chain's draw
      const salted = d?.signed ? { r: d.signed.riddle, salt: d.signed.riddle.salt } : c && full ? { r: full, salt: c.salt } : null;
      const hash = d ? (salted ? riddleSeal3(salted.r, salted.salt) : riddleSeal(d.riddle)) : "";
      if (d) reveal = {
        id: d.riddle.id, text: d.riddle.text, answer: d.riddle.answer,
        // the sealed riddle is round 1's: its answers are marked by round 1's ruling, not by the duel's result (7 Nov
        // scan: a duel won in round 2 marked the round-1 answers ✕); the rounds after it are told in the verdict
        replies: [{ label: d.pets.a.name, text: shownAnswer(d.answers.a), right: d.rounds?.[0]?.correct?.a ?? d.referee.winner === "a" }, { label: d.pets.b.name, text: shownAnswer(d.answers.b), right: d.rounds?.[0]?.correct?.b ?? d.referee.winner === "b" }],
        verdict: (d.rounds?.length ?? 0) > 1 ? `Round 1 of ${d.estimate ? 4 : d.rounds!.length}, the riddle sealed with this market. ${d.referee.reason} Every round: /duel/${m.kind.duel_id}.` : d.referee.reason, hash, preimage: salted ? riddlePreimage3(salted.r, salted.salt) : undefined, recomputed: hash === m.sealed_hash,
        draw: d.signed?.draw ? { seed: d.signed.draw.seed, index: d.signed.draw.index, size: d.signed.draw.size, root: d.signed.draw.root } : undefined,
      };
    }
    // whether the riddle (a Sunday's seats and riddles) has been drawn: the Rules card's "drawn" stage. A duel's draw is its seal.
    const drawn = m.kind.kind === "duel" ? m.sealed : m.kind.kind === "season" ? false : !m.open && !!(await riddleDrawOf(id).catch(() => null))?.seed;
    return NextResponse.json({ market: { ...m, drawn }, ruling: ruling ? { outcome: ruling[0], effectiveAt: Number(BigInt(ruling[1]) / 1_000_000n) } : null, trades: t, reveal, notes: n }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Odds did not answer") }, { status: 502 });
  }
}
