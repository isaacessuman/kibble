import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { status } from "@/lib/intents";
import { getPetView } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { getDoc, insertDoc, putDoc } from "@/lib/db";
import { claimMatches } from "@/lib/claim-code";
import { issueToken, paidMessageYocto } from "@/lib/auth";
import { visitorMessageNear } from "@/lib/pets";
import { feedTierTerms } from "@/lib/feed-terms";
import { feedFeeBps } from "@/lib/feed-tx";

export const runtime = "nodejs";

/** "USDC from Polygon", from what 1-Click tells us about the origin. */
function chainWord(d: Record<string, string>) {
  const asset = String(d.originAsset ?? "");
  const chain = asset.includes(":137_") ? "Polygon" : asset.includes("base-") || asset.includes("base.") ? "Base" : asset.includes(":56_") || asset.includes("bsc") ? "BNB Chain" : asset.includes("sol") ? "Solana" : asset.includes("tron") ? "TRON" : asset.includes("arb") ? "Arbitrum" : "another chain";
  const sym = asset.includes("usdc") || /USDC/i.test(String(d.originSymbol ?? "")) ? "USDC" : asset.includes("usdt") ? "USDT" : "";
  return `${sym ? sym + " " : ""}from ${chain}`.trim();
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const url = new URL(req.url);
  const depositAddress = url.searchParams.get("depositAddress") ?? "";
  if (!/^[A-Za-z0-9._:-]{2,120}$/.test(depositAddress)) return NextResponse.json({ error: "depositAddress is required" }, { status: 400 });
  // each look asks 1-Click: the feed sheet polls every few seconds while a swap runs, so the limit is generous
  try {
    await rateLimit("feed-status", callerIp(req), 600, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  // only deposits for quotes this site issued count, and the pet was fixed when the quote was made:
  // anyone can read a deposit address off the chain, so nothing here trusts the query string
  const quoted = await getDoc<{ petId: string; claim?: string; level?: number }>(`intents-quote-${depositAddress}`).catch(() => null);
  const petId = quoted?.petId && validPetId(quoted.petId) ? quoted.petId : "";
  try {
    const s = await status(depositAddress);
    if (s.status === "SUCCESS" && petId) {
      // the pet remembers where the kibble came from; the fresh view keeps the chain diff from repeating it
      const d = (s.swapDetails ?? {}) as Record<string, string>;
      const view = await getPetView(petId);
      if (view) {
        const out = Number(d.amountOutFormatted ?? 0).toFixed(3).replace(/\.?0+$/, "");
        await addEvent(petId, { kind: "fed", at: Date.now(), text: `Someone fed you ${d.amountInFormatted ?? "some"} ${chainWord(d)} through NEAR Intents: ${out} NEAR of kibble arrived in your bowl.`, ref: `intents-${depositAddress}` }, view);
      }
      // the feeder may talk to the pet: one message per visitor price (by its level) that arrived, granted once per deposit,
      // and only to the browser holding the secret behind the quote's claim code
      const key = `talk-intents-${depositAddress}`;
      // priced at the level the feeder saw when quoting when the feed lifted the pet a tier (as wallet feeds are,
      // lib/feed-terms.ts), and nothing for a pet that is gone: its kibble went back to 1-Click (5 Nov scan)
      const outYocto = BigInt(String(d.amountOut ?? "0"));
      const terms = view && quoted?.level ? feedTierTerms(outYocto, quoted.level, view.level, await feedFeeBps().catch(() => 200)) : null;
      const messages = !view ? 0 : terms ? terms.messages : Math.min(50, Number(outYocto / paidMessageYocto(view.level)));
      const sid = `i${depositAddress.slice(2, 16)}`;
      const claimed = messages >= 1 && (await claimMatches({ claim: quoted?.claim }, req.headers.get("x-claim")));
      // the same browser asking again (an answer that never reached it): the session it was given, never a fresh one
      if (claimed && !(await insertDoc(key, "talk", { petId, messages, at: Date.now() }))) {
        const granted = await getDoc<{ petId?: string; messages?: number }>(key).catch(() => null);
        if (granted?.petId === petId && (granted.messages ?? 0) >= 1) {
          await insertDoc(`talk-${sid}`, "talk", { remaining: granted.messages, paid: terms ? terms.paid : visitorMessageNear(view?.level ?? 1) }).catch(() => false);
          const left = await getDoc<{ remaining?: number }>(`talk-${sid}`).catch(() => null);
          if (left) {
            const token = issueToken({ petId, accountId: `intents:${depositAddress.slice(0, 10)}`, kind: "paid", sid, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
            return NextResponse.json({ ...s, talk: { token, messages: left.remaining ?? 0 } }, { headers: NO_STORE });
          }
        }
      } else if (claimed) {
        {
          // the price paid is kept, as paidSession does: without it a pet whose price rises later is charged
          // its bigger thought for one credit a message
          await putDoc(`talk-${sid}`, "talk", { remaining: messages, paid: terms ? terms.paid : visitorMessageNear(view?.level ?? 1) });
          const token = issueToken({ petId, accountId: `intents:${depositAddress.slice(0, 10)}`, kind: "paid", sid, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
          // carries a chat token: never stored by a browser or proxy cache
          return NextResponse.json({ ...s, talk: { token, messages } }, { headers: NO_STORE });
        }
      }
    }
    return NextResponse.json(s, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Status failed") }, { status: e instanceof Error && /status: 404\b/.test(e.message) ? 404 : 502 });
  }
}
