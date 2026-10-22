import { NextResponse } from "next/server";
import { InMemoryKeyStore, Near, decodeSignedDelegateAction } from "near-kit";
import { ARENA, NETWORK, PETS } from "@/lib/near";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Meta transactions (NEP-366). A guest signs a delegate action with its own restricted key and
   sends it here; relayer.kibble.near wraps it in a transaction and pays the gas. The relayer
   only forwards: it checks the sender is a guest, the receiver is one of the two Kibble
   contracts, the single action is a function call on the guest's own allow-list with no
   deposit and modest gas. The guest's key permissions are enforced by the protocol as well. */

const RELAYER = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
const MAX_GAS = 100_000_000_000_000n;
const ALLOWED: Record<string, Set<string>> = {
  [PETS]: new Set(["link_owner", "retire", "set_outfit", "set_stud_fee"]),
  [ARENA]: new Set(["create_duel", "accept_duel", "cancel_duel", "apply"]),
};
const GUEST_SUFFIXES = [".guests.kibble.near", ".players.kibble.near"];

let relayer: Near | undefined;
function signer(): Near {
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) throw new Error("The relayer is not configured");
  if (!relayer) relayer = new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [RELAYER]: key }), defaultSignerId: RELAYER });
  return relayer;
}

/** The contract's own words out of a panic: "Smart contract panicked: panicked at src/lib.rs:1:1:\nNo such duel". */
function panicMessage(text: string): string | null {
  const m = text.match(/Smart contract panicked: (?:panicked at [^\s:]+:\d+:\d+:\\?n?)?([^"\\]+)/);
  return m ? m[1].trim() : null;
}

type Call = { methodName?: string; args?: unknown; gas?: bigint | string | number; deposit?: bigint | string | number };

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { payload?: string };
  if (typeof body.payload !== "string" || body.payload.length > 8_000) return NextResponse.json({ error: "Send the signed delegate action as payload" }, { status: 400 });
  let signed;
  try {
    signed = decodeSignedDelegateAction(body.payload);
  } catch {
    return NextResponse.json({ error: "That is not a signed delegate action" }, { status: 400 });
  }
  const d = signed.signedDelegate.delegateAction as unknown as { senderId: string; receiverId: string; actions: Array<Record<string, Call>> };
  if (!GUEST_SUFFIXES.some((s) => d.senderId.endsWith(s))) return NextResponse.json({ error: "The relayer pays gas for guest accounts only" }, { status: 403 });
  const allowed = ALLOWED[d.receiverId];
  if (!allowed) return NextResponse.json({ error: "The relayer only forwards calls to the Kibble contracts" }, { status: 403 });
  if (d.actions.length !== 1) return NextResponse.json({ error: "One action at a time" }, { status: 400 });
  const [kind, call] = Object.entries(d.actions[0])[0] ?? [];
  if (kind !== "functionCall" || !call?.methodName || !allowed.has(call.methodName)) return NextResponse.json({ error: `That call is not one a guest may relay` }, { status: 403 });
  if (BigInt(call.deposit ?? 0) !== 0n) return NextResponse.json({ error: "Relayed calls carry no deposit" }, { status: 403 });
  if (BigInt(call.gas ?? 0) > MAX_GAS) return NextResponse.json({ error: "Too much gas" }, { status: 403 });
  try {
    await rateLimit("relay", d.senderId, 60, 60 * 60 * 1000, "That is a lot of relayed calls for one hour.");
    await rateLimit("relay-ip", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const outcome = await signer().transaction(RELAYER).signedDelegateAction(signed).send();
    const status = (outcome as { status?: Record<string, unknown> }).status ?? {};
    const failure = "Failure" in status ? JSON.stringify(status.Failure).slice(0, 300) : null;
    const receipts = (outcome as { receipts_outcome?: Array<{ outcome?: { status?: Record<string, unknown> } }> }).receipts_outcome ?? [];
    const receiptFailure = receipts.map((r) => r.outcome?.status).find((s) => s && "Failure" in s);
    if (failure || receiptFailure) {
      const text = JSON.stringify(failure ?? receiptFailure);
      return NextResponse.json({ error: panicMessage(text) ?? "The relayed call failed", detail: text.slice(0, 300) }, { status: 409 });
    }
    return NextResponse.json({ hash: (outcome as { transaction?: { hash?: string } }).transaction?.hash ?? null, relayer: RELAYER, status: "ok" });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The relayer could not send that";
    return NextResponse.json({ error: panicMessage(message) ?? message.slice(0, 300) }, { status: 502 });
  }
}
