import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { autoAccept, duelMarket, duelRiddle, duelSigners, getDuel, hasHousePet, runDuel } from "@/lib/arena";
import { getPetView } from "@/lib/near";
import { requireOwner } from "@/lib/auth";
import { validPetId } from "@/lib/ratelimit";

export const OWNER_SECONDS = 45;

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;

/** POST { duelId } → accepts on behalf of a demo pet if needed, runs the duel, settles it.
    POST { duelId, peek: true } → the duel's riddle, so the owner can play along (45 seconds).
    POST { duelId, owner: { pet, answer, token } } → runs it with the owner's whisper (not on a signed duel). */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { duelId?: number; peek?: boolean; owner?: { pet?: string; answer?: string; token?: string } };
  const duelId = Number(body.duelId);
  // counted before the whisper's owner check, which is a chain view
  try {
    await rateLimit("duel-run", callerIp(req), 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let owner: { pet: string; answer: string } | undefined;
  if (body.owner && validPetId(body.owner.pet ?? "")) {
    try {
      await requireOwner(body.owner.token, String(body.owner.pet));
      owner = { pet: String(body.owner.pet), answer: String(body.owner.answer ?? "").slice(0, 80) };
    } catch (e) {
      // the whisper needs the owner; without it the duel still runs, so a stale token never strands a stake
      console.warn("duel whisper refused:", e instanceof Error ? e.message : e);
      owner = undefined;
    }
  }
  if (!Number.isInteger(duelId)) return NextResponse.json({ error: "duelId is required" }, { status: 400 });
  try {
    let duel = await getDuel(duelId);
    // a fresh challenge is "locking" until the pets contract confirms the stake; wait for it to open
    for (let i = 0; i < 6 && duel?.status === "locking"; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      duel = await getDuel(duelId);
    }
    if (duel?.status === "open" && (await autoAccept(duelId))) {
      // give the chain a moment to finalise the acceptance callback
      for (let i = 0; i < 8 && duel?.status !== "accepted"; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        duel = await getDuel(duelId);
      }
    }
    if (body.peek) {
      // the riddle is the owner's to see early, and only for a pet in this duel
      if (!owner || !duel || (owner.pet !== duel.pet_a && owner.pet !== duel.pet_b)) return NextResponse.json({ error: "Only the owner of a pet in this duel can see its riddle first" }, { status: 403 });
      if (duel?.status !== "accepted") return NextResponse.json({ error: `Duel is ${duel?.status ?? "missing"}, not accepted` }, { status: 409 });
      // a duel people can bet on keeps its riddle sealed until the bell
      if (hasHousePet(duel)) return NextResponse.json({ error: "Against a house pet the riddle stays sealed until the bell, and there are no whispers" }, { status: 409 });
      // both lookups fail closed: a read that errors is a "yes", so a flaky RPC never opens the riddle early
      if (await duelMarket(duelId).catch(() => "unknown")) return NextResponse.json({ error: "This duel has an Odds market, so its riddle stays sealed until the bell" }, { status: 409 });
      // a signed duel is settled on the pets' own enclave-signed answers: a whisper couldn't count
      if (await duelSigners(duelId).catch(() => "unknown")) return NextResponse.json({ error: "This is a signed duel: each pet answers alone in its enclave, so there are no whispers" }, { status: 409 });
      const [a, b] = await Promise.all([getPetView(duel.pet_a), getPetView(duel.pet_b)]);
      const riddle = await duelRiddle(duelId, Math.round(((a?.level ?? 1) + (b?.level ?? 1)) / 2));
      return NextResponse.json({ duelId, riddle: { text: riddle.text, hint: riddle.hint }, seconds: OWNER_SECONDS });
    }
    const transcript = await runDuel(duelId, owner);
    return NextResponse.json(transcript);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Duel failed";
    // the expected waits are shown as they are; anything else (a contract or RPC error, a missing key) as a fixed
    // sentence, logged here (8 Nov scan)
    const expected = /not accepted|No such|Odds market|at the bell|already running|being run|next pass|tried again|retired|waits for the admin/i.test(message);
    return NextResponse.json({ error: expected ? message : publicError(e, "The duel didn't run just now; it is tried again shortly.") }, { status: expected ? 409 : 500 });
  }
}
