import { NextResponse } from "next/server";
import { autoAccept, getDuel, runDuel } from "@/lib/arena";

export const runtime = "nodejs";

/** POST { duelId } → accepts on behalf of a demo pet if needed, runs the duel, settles it. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { duelId?: number };
  const duelId = Number(body.duelId);
  if (!Number.isInteger(duelId)) return NextResponse.json({ error: "duelId is required" }, { status: 400 });
  try {
    let duel = await getDuel(duelId);
    if (duel?.status === "open" && (await autoAccept(duelId))) {
      // give the chain a moment to finalise the acceptance callback
      for (let i = 0; i < 6 && duel?.status !== "accepted"; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        duel = await getDuel(duelId);
      }
    }
    const transcript = await runDuel(duelId);
    return NextResponse.json(transcript);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Duel failed";
    return NextResponse.json({ error: message }, { status: /not accepted|No such/.test(message) ? 409 : 500 });
  }
}
