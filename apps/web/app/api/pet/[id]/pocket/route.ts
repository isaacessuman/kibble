import { NextResponse } from "next/server";
import { isAddress, type Hex } from "viem";
import { requireOwner } from "@/lib/auth";
import { addStamp, baseNonce, broadcast, EXPLORER, pocketOf, pocketState, prepareUsdcTransfer, stampsOf, toRsv, type Unsigned } from "@/lib/pocket";
import { getDoc, putDoc } from "@/lib/db";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { swr } from "@/lib/swr";

export const runtime = "nodejs";

/* The pocket. GET → the pet's Base address, balances and passport stamps. POST { token, step:
   "prepare", to, amount } → an unsigned USDC transfer and the hash for the contract to sign.
   POST { token, step: "broadcast", hash, signature, what } → the signed transaction goes to
   Base and the spend gets a stamp. The signing itself happens in the owner's wallet, through
   pets.kibble.near's pocket_sign, never here. */

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // each read asks Base and the chain: a cap per caller, and one answer shared for 15 s
  try {
    await rateLimit("pocket-get", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const out = await swr(`pocket:${id}`, 15_000, async () => {
      const [state, stamps, view] = await Promise.all([pocketState(id), stampsOf(id), pocketOf(id).catch(() => null)]);
      // v11's count against Base's: signatures below inheritedBelow were an earlier owner's
      const nonce = view ? await baseNonce(state.address).catch(() => null) : null;
      return { ...state, stamps, epoch: view?.epoch ?? null, // a nonce sent to the signer may have been signed even if the call failed (issued_below, 5 Nov): counted as out
      nextNonce: view ? Math.max(view.next_nonce, view.issued_below ?? 0) : null, inheritedBelow: view?.inherited_below ?? null, baseNonce: nonce };
    });
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The pocket is out of reach" }, { status: 502 });
  }
}

type Pending = { tx: Unsigned; hash: Hex; to: Hex; amount: string; by: string; at: number };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; step?: string; to?: string; amount?: string; hash?: string; signature?: unknown; what?: string };
  try {
    await rateLimit("pocket", callerIp(req), 30, 60 * 60 * 1000);
    const session = await requireOwner(body.token, id);
    if (body.step === "prepare") {
      const to = String(body.to ?? "");
      if (!isAddress(to)) return NextResponse.json({ error: "That is not a Base address" }, { status: 400 });
      const amount = String(body.amount ?? "");
      if (!/^\d+(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0 || Number(amount) > 50) return NextResponse.json({ error: "Amount in USDC, up to 50" }, { status: 400 });
      const p = await prepareUsdcTransfer(id, to as Hex, amount);
      const pending: Pending = { tx: p.tx, hash: p.hash, to: to as Hex, amount, by: session.accountId, at: Date.now() };
      await putDoc(`pocket-pending-${id}-${p.hash.slice(2, 18)}`, "misc", pending);
      // v10 signs `payload`; v11 signs `{ epoch, tx }` and hashes it itself (the client picks by `version`)
      return NextResponse.json({ hash: p.hash, payload: Array.from(Buffer.from(p.hash.slice(2), "hex")), tx: p.tx, version: p.version, epoch: p.epoch, contractTx: p.contractTx });
    }
    if (body.step === "broadcast") {
      const hash = String(body.hash ?? "");
      if (!/^0x[0-9a-f]{64}$/.test(hash)) return NextResponse.json({ error: "Bad hash" }, { status: 400 });
      const pending = await getDoc<Pending>(`pocket-pending-${id}-${hash.slice(2, 18)}`);
      if (!pending || pending.hash !== hash) return NextResponse.json({ error: "No prepared transaction with that hash. Prepare it again." }, { status: 409 });
      const rsv = toRsv((body.signature ?? {}) as Parameters<typeof toRsv>[0]);
      const txHash = await broadcast(pending.tx, rsv);
      const what = String(body.what ?? "").slice(0, 80) || "a spend";
      await addStamp(id, { at: Date.now(), chain: "base", txHash, to: pending.to, amount: pending.amount, what, by: session.accountId });
      await addEvent(id, { kind: "paid", at: Date.now(), text: `Your owner spent ${pending.amount} USDC from your pocket on Base for ${what}. The stamp is in your passport.`, ref: `pocket-${txHash}` });
      return NextResponse.json({ txHash, explorer: `${EXPLORER}/tx/${txHash}` });
    }
    return NextResponse.json({ error: "step must be prepare or broadcast" }, { status: 400 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The pocket did not answer";
    if (/hash this transaction differently/.test(message)) return NextResponse.json({ error: message }, { status: 409 });
    if (/owner|permission/.test(message)) return NextResponse.json({ error: message.slice(0, 200) }, { status: 403 });
    // the pocket's own answers (too little USDC, Base refusing, a revert, not yet mined) are shown as they are
    if (/pocket holds|would refuse|reverted|not yet mined/.test(message)) return NextResponse.json({ error: message.slice(0, 240) }, { status: 409 });
    console.error("pocket", message.slice(0, 500));
    return NextResponse.json({ error: "The pocket did not answer. Try again in a moment." }, { status: 500 });
  }
}
