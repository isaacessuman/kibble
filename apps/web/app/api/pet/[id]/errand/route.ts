import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { errandsOf, finishErrand, prepareErrand, purseOf } from "@/lib/errands";
import { getPetView } from "@/lib/near";
import { ERRANDS, parseErrand, type ErrandKind } from "@/lib/errand-plan";

export const runtime = "nodejs";
export const maxDuration = 60;

const KINDS = new Set<string>(ERRANDS.map((e) => e.kind));

/** GET (Authorization: Bearer <owner token>) → the pet's purses (bowl, jar, pocket) and its recent errands.
    The pocket is only shown to the owner. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || undefined;
  try {
    const view = await getPetView(id);
    if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    let owner = false;
    try { await requireOwner(token, id); owner = true; } catch { /* a visitor: purses without the pocket */ }
    const purse = await purseOf(view, owner);
    return NextResponse.json({ owner, purse: { ...purse, pocketUsdc: owner ? purse.pocketUsdc : 0 }, errands: await errandsOf(id), kinds: ERRANDS }, { headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not read the purses" }, { status: 502 });
  }
}

/** POST { token, step: "prepare", kind, args } | { token, step: "parse", text } | { token, step: "done", id, txHash, baseTx? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; step?: string; kind?: string; args?: Record<string, unknown>; text?: string; id?: string; txHash?: string; baseTx?: string };
  try {
    await rateLimit("errand", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let session;
  try { session = await requireOwner(body.token, id); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the pet's owner can send it on errands" }, { status: 403 }); }
  try {
    if (body.step === "parse") {
      const view = await getPetView(id);
      if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
      const purse = await purseOf(view, true);
      const parsed = parseErrand(String(body.text ?? "").slice(0, 300), purse);
      if (!parsed) return NextResponse.json({ errand: null });
      return NextResponse.json({ errand: parsed });
    }
    if (body.step === "prepare") {
      const kind = String(body.kind ?? "");
      if (!KINDS.has(kind)) return NextResponse.json({ error: "Not an errand I know" }, { status: 400 });
      const args = body.args && typeof body.args === "object" ? body.args : {};
      return NextResponse.json(await prepareErrand(id, session, kind as ErrandKind, args), { headers: { "Cache-Control": "no-store" } });
    }
    if (body.step === "done") {
      const eid = String(body.id ?? "");
      if (!/^[a-z0-9]{6,12}$/.test(eid)) return NextResponse.json({ error: "Bad errand id" }, { status: 400 });
      return NextResponse.json(await finishErrand(id, session, eid, String(body.txHash ?? ""), body.baseTx ? String(body.baseTx).slice(0, 80) : undefined));
    }
    return NextResponse.json({ error: "step must be parse, prepare or done" }, { status: 400 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The errand did not go through";
    return NextResponse.json({ error: message }, { status: /No such/.test(message) ? 404 : /isn't final|not the errand|failed on chain/.test(message) ? 409 : 400 });
  }
}
