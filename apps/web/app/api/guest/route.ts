import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { adoptAsGuest } from "@/lib/guest";
import { challengeNewcomer } from "@/lib/arena";
import { getDoc, putDoc } from "@/lib/db";
import { callerIp } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* One sponsored adoption per person per 30 days. A person is recognised two ways, either is enough:
   their IP (remembered in the store, so every server instance agrees) and a 30-day cookie in their
   browser. Anyone over the limit can still adopt straight away with their own wallet. */
const ipKey = (ip: string) => `misc-guest-ip-${createHash("sha256").update(ip).digest("hex").slice(0, 24)}`;
const MONTH = 30 * 24 * 60 * 60 * 1000;
const COOKIE = "kb_sponsored";
const LIMIT = "One sponsored pet per person each month. You can adopt another right now with your own wallet: choose 'My wallet'.";

/** POST { nick, name, petsKey, arenaKey } → { accountId, pet, createTx, mintTx } */
export async function POST(req: Request) {
  const ip = callerIp(req);
  const dev = ip === "local" && process.env.NODE_ENV !== "production";
  const last = dev ? 0 : ((await getDoc<{ at: number }>(ipKey(ip)).catch(() => null))?.at ?? 0);
  const cookieAt = Number(/(?:^|;\s*)kb_sponsored=(\d+)/.exec(req.headers.get("cookie") ?? "")?.[1] ?? 0);
  if (!dev && (Date.now() - last < MONTH || Date.now() - cookieAt < MONTH)) {
    return NextResponse.json({ error: LIMIT, limited: true }, { status: 429 });
  }
  let body: { nick?: string; name?: string; petsKey?: string; arenaKey?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 24) return NextResponse.json({ error: "Name must be 2 to 24 characters" }, { status: 400 });
  try {
    const result = await adoptAsGuest({
      nick: String(body.nick ?? ""),
      name,
      petsKey: String(body.petsKey ?? ""),
      arenaKey: String(body.arenaKey ?? ""),
    });
    if (ip !== "local") await putDoc(ipKey(ip), "misc", { at: Date.now() }).catch(() => undefined);
    // Judge challenges every newcomer; the arena then has something waiting for the new owner
    const challenge = await challengeNewcomer(result.pet.id).catch(() => null);
    const res = NextResponse.json({ ...result, challenge });
    res.cookies.set(COOKIE, String(Date.now()), { maxAge: MONTH / 1000, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
    return res;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /sponsored pets have/.test(message) ? 429 : /taken|Nickname|format|paused|Name/.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
