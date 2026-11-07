import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { readToken } from "@/lib/auth";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { arrive, leave, nftsOf, report, visitorsNow, allowedCollections } from "@/lib/visitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACCOUNT = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;
const TOKEN = /^[\w:.\-]{1,128}$/;

/** GET → today's visitors (public). GET ?nfts=ACCOUNT → the NFTs that wallet could bring (public chain data). */
let cached: { at: number; visitors: unknown } | null = null;
export async function GET(req: Request) {
  const u = new URL(req.url);
  const nfts = u.searchParams.get("nfts");
  try {
    await rateLimit("visitor-get", callerIp(req), 600, 60 * 60 * 1000);
    if (nfts) {
      if (!ACCOUNT.test(nfts) || nfts.length > 64) return NextResponse.json({ error: "Bad account" }, { status: 400 });
      await rateLimit("visitor-list", callerIp(req), 30, 60 * 60 * 1000);
      return NextResponse.json({ nfts: await nftsOf(nfts), collections: allowedCollections() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!cached || Date.now() - cached.at > 15_000) cached = { at: Date.now(), visitors: await visitorsNow() };
    return NextResponse.json({ visitors: cached.visitors }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const m = publicError(e, "Could not read");
    return NextResponse.json({ error: m }, { status: /slow down|too many|again in/i.test(m) ? 429 : 502 });
  }
}

/** POST {token, action: "arrive", contract, tokenId} | {token, action: "leave"} | {token, action: "report", account}.
    The token is the wallet-wide sign-in (NEP-413): the visitor is whoever signed, never a name in the body. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; action?: string; contract?: string; tokenId?: string; account?: string };
  const session = readToken(body.token);
  if (!session || session.kind !== "account") return NextResponse.json({ error: "Sign in with your wallet first" }, { status: 403 });
  const me = session.accountId;
  try {
    await rateLimit("visitor", me, 20, 60 * 60 * 1000);
    if (body.action === "arrive") {
      const contract = String(body.contract ?? ""), tokenId = String(body.tokenId ?? "");
      if (!ACCOUNT.test(contract) || !TOKEN.test(tokenId)) return NextResponse.json({ error: "Bad token" }, { status: 400 });
      const visitor = await arrive(me, contract, tokenId); cached = null;
      return NextResponse.json({ visitor });
    }
    if (body.action === "leave") { await leave(me); cached = null; return NextResponse.json({ ok: true }); }
    if (body.action === "report") {
      const who = String(body.account ?? "");
      if (!ACCOUNT.test(who) || who === me) return NextResponse.json({ error: "Bad account" }, { status: 400 });
      const reports = await report(who, me); cached = null;
      return NextResponse.json({ reports });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Could not do that") }, { status: 400 });
  }
}
