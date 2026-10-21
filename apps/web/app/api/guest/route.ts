import { NextResponse } from "next/server";
import { adoptAsGuest } from "@/lib/guest";

export const runtime = "nodejs";

/* Simple per-process rate limit: one sponsored adoption per IP per hour. */
const recent = new Map<string, number>();

/** POST { nick, name, petsKey, arenaKey } → { accountId, pet, createTx, mintTx } */
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const last = recent.get(ip) ?? 0;
  if (Date.now() - last < 60 * 60 * 1000 && ip !== "local") {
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
    recent.set(ip, Date.now());
    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /taken|Nickname|format|paused|Name/.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
