import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { requireOwner } from "@/lib/auth";
import { circleOf, joinCircle, leaveCircle, openCircle } from "@/lib/circle";

export const runtime = "nodejs";

/* GET → the pet's care circle (public: names, who fed it). POST {action}:
   - "open" (owner token in Authorization) → the invite code;
   - "join" {code, name, account?} → the member id and a secret for leaving;
   - "leave" {member, secret} or with the owner token. */

/** The signed-in owner's account, checked against the chain (a sold pet's old token opens nothing). */
const ownerOf = async (req: Request, petId: string) => {
  const s = await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), petId).catch(() => null);
  return s?.accountId ?? null;
};

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  return NextResponse.json({ circle: await circleOf(id).catch(() => null) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { action?: string; code?: string; name?: string; account?: string; member?: string; secret?: string };
  try {
    await rateLimit("circle", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    if (b.action === "open") {
      const owner = await ownerOf(req, id);
      if (!owner) return NextResponse.json({ error: "Sign in as the owner first" }, { status: 401 });
      return NextResponse.json(await openCircle(id, owner));
    }
    if (b.action === "join") return NextResponse.json(await joinCircle(id, b.code ?? "", b.name, b.account));
    if (b.action === "leave" && b.member) {
      await leaveCircle(id, b.member, { secret: b.secret, owner: (await ownerOf(req, id)) ?? undefined });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "That didn't work") }, { status: 400 });
  }
}
