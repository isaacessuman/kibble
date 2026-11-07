import { NextResponse } from "next/server";
import { getDoc } from "@/lib/db";
import { accessKeyState } from "@/lib/near";
import { nearAuthKeyDoc, type NearAuthAccounts } from "@/lib/guest";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* The Kibble accounts a NEAR Auth key opens (lib/near-auth.ts): recorded when a code adoption made one with that
   key (lib/guest.ts), and returned only while the chain still shows the key on the account. Keys and accounts
   are public on chain, so this says nothing the chain doesn't. */

/** GET ?key=ed25519:… → { accounts: string[] } */
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(key)) return NextResponse.json({ error: "Send key=ed25519:…" }, { status: 400 });
  // each look-up can make up to 20 RPC calls (7 Nov scan): a sign-in needs a handful
  try { await rateLimit("auth-account", callerIp(req), 30, 60 * 60 * 1000, "Too many sign-in look-ups for now. Try again in a while."); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const doc = await getDoc<NearAuthAccounts>(nearAuthKeyDoc(key)).catch(() => null);
  const accounts: string[] = [];
  for (const a of doc?.accounts ?? []) if ((await accessKeyState(a, key)) === "yes") accounts.push(a);
  return NextResponse.json({ accounts }, { headers: { "Cache-Control": "no-store" } });
}
