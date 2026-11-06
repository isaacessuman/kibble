import { NextResponse } from "next/server";
import { getDoc } from "@/lib/db";
import { accessKeyState } from "@/lib/near";
import { nearAuthKeyDoc, type NearAuthAccounts } from "@/lib/guest";

export const runtime = "nodejs";

/* The Kibble accounts a NEAR Auth key opens (lib/near-auth.ts): recorded when a code adoption made one with that
   key (lib/guest.ts), and returned only while the chain still shows the key on the account. Keys and accounts
   are public on chain, so this says nothing the chain doesn't. */

/** GET ?key=ed25519:… → { accounts: string[] } */
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(key)) return NextResponse.json({ error: "Send key=ed25519:…" }, { status: 400 });
  const doc = await getDoc<NearAuthAccounts>(nearAuthKeyDoc(key)).catch(() => null);
  const accounts: string[] = [];
  for (const a of doc?.accounts ?? []) if ((await accessKeyState(a, key)) === "yes") accounts.push(a);
  return NextResponse.json({ accounts }, { headers: { "Cache-Control": "no-store" } });
}
