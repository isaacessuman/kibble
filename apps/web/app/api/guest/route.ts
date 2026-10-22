import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { adoptAsGuest } from "@/lib/guest";
import { challengeNewcomer } from "@/lib/arena";
import { getDoc, putDoc } from "@/lib/db";
import { callerIp } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* One sponsored adoption per IP per hour, remembered in the store so every server instance agrees. */
const ipKey = (ip: string) => `misc-guest-ip-${createHash("sha256").update(ip).digest("hex").slice(0, 24)}`;

/** POST { nick, name, petsKey, arenaKey } → { accountId, pet, createTx, mintTx } */
export async function POST(req: Request) {
  const ip = callerIp(req);
  const dev = ip === "local" && process.env.NODE_ENV !== "production";
  const last = dev ? 0 : ((await getDoc<{ at: number }>(ipKey(ip)).catch(() => null))?.at ?? 0);
  if (Date.now() - last < 60 * 60 * 1000 && !dev) {
    return NextResponse.json({ error: "One adoption per hour, so everyone gets a turn" }, { status: 429 });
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
    return NextResponse.json({ ...result, challenge });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /taken|Nickname|format|paused|Name/.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
