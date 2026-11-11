import { NextResponse } from "next/server";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64 } from "@scure/base";
import { transactionBytes, signedTxBytes } from "@/lib/guest-tx";
import { NEAR_AUTH, ed25519String, jwtClaims, mpcEd25519Signature, nearAuthEnabled, nearAuthGuard, nearAuthPath, signingTokenProblem, socialTxProblem, txFromWire, type WireTx } from "@/lib/near-auth-rules";
import { cached, near } from "@/lib/near";
import { insertDoc } from "@/lib/db";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { RELAYER, relayerSigner } from "@/lib/relayer";
import { verifiedNearAuthClaims } from "@/lib/near-auth-verify";
import { WRITE_RPC } from "@/lib/rpc-net";

export const runtime = "nodejs";
// v1.signer answers in a few blocks, then the signed transaction runs: both inside one request
export const maxDuration = 60;

/* NEAR Auth signing (lib/near-auth.ts). The player approved this exact transaction at login.auth.near.org and
   holds the JWT that carries its bytes. relayer.kibble.near submits that JWT to fast-auth.near `sign` (300 Tgas
   at most, unused gas refunded, 1 yocto for v1.signer), and sends the transaction with the signature v1.signer
   returns. The transaction's own gas and deposit come from the player's account. Before the relayer spends
   anything: the JWT is NEAR Auth's, for signing, unexpired, and for these bytes; the signer is a Kibble account
   whose full-access key is the one v1.signer derives for this sign-in; the call goes to Kibble (or the account
   itself); and the nonce is unused. The JWT's signature is checked here against NEAR Auth's published keys
   before any of that, and fast-auth.near checks it again on chain. */

type Permission = "FullAccess" | { FunctionCall: unknown };

async function accessKey(accountId: string, publicKey: string): Promise<{ permission: Permission; nonce: bigint } | null> {
  const r = await fetch(WRITE_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "final", account_id: accountId, public_key: publicKey } }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { result?: { permission?: Permission; nonce?: number | string } };
  return j.result?.permission ? { permission: j.result.permission, nonce: BigInt(j.result.nonce ?? 0) } : null;
}

/** POST { token, tx } → { hash, outcome } */
export async function POST(req: Request) {
  if (!nearAuthEnabled()) return NextResponse.json({ error: "Google sign-in is not set up here" }, { status: 404 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: unknown; tx?: WireTx };
  if (typeof body.token !== "string" || body.token.length > 20_000) return NextResponse.json({ error: "Send the approval token" }, { status: 400 });
  let bytes: Uint8Array;
  let claims: Record<string, unknown>;
  try {
    bytes = transactionBytes(txFromWire(body.tx as WireTx));
    claims = jwtClaims(body.token);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Bad request" }, { status: 400 });
  }
  const w = body.tx as WireTx;
  const bad = signingTokenProblem(claims, bytes) ?? socialTxProblem(w);
  if (bad) return NextResponse.json({ error: bad }, { status: 403 });
  try {
    await rateLimit("nearauth-pre", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  // the same floor as guests' relayed calls (8 Nov scan): a 300 Tgas sign call costs the relayer far more, and the site's
  // own jobs run from this account too
  const spendable = await cached("relayer:balance", 60_000, async () => Number(await near().getBalance(RELAYER))).catch(() => null);
  if (spendable !== null && spendable < 0.3) return NextResponse.json({ error: "Kibble's relayer is low on gas right now. Try again later." }, { status: 503 });
  // the token's signature, checked here against NEAR Auth's published keys, so a made-up token never costs the
  // relayer a sign call (fast-auth.near checks it again on chain)
  try {
    claims = await verifiedNearAuthClaims(body.token, NEAR_AUTH.signingAudience);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "That approval didn't check out" }, { status: 403 });
  }
  const again = signingTokenProblem(claims, bytes);
  if (again) return NextResponse.json({ error: again }, { status: 403 });

  // the key is the one this sign-in derives, and the signer holds it as a full-access key with an older nonce
  const derived = await near().view<string>(NEAR_AUTH.mpcContract, "derived_public_key", { path: nearAuthPath(String(claims.sub)), predecessor: NEAR_AUTH.fastAuthContract, domain_id: 1 }).catch(() => null);
  if (!derived) return NextResponse.json({ error: "NEAR didn't answer just now. Try again in a moment." }, { status: 503 });
  if (derived !== w.publicKey) return NextResponse.json({ error: "That transaction is not signed with this sign-in's key" }, { status: 403 });
  const key = await accessKey(w.signerId, w.publicKey).catch(() => null);
  if (!key || key.permission !== "FullAccess") return NextResponse.json({ error: "This sign-in doesn't hold that account's key" }, { status: 403 });
  if (BigInt(w.nonce) <= key.nonce) return NextResponse.json({ error: "That transaction was already used. Try again." }, { status: 409 });

  // each transaction is signed once, even if two requests race past the nonce check
  const hash = sha256(bytes);
  if (!(await insertDoc(`misc-nearauth-sign-${Buffer.from(hash).toString("hex")}`, "misc", { by: w.signerId, at: Date.now() }))) return NextResponse.json({ error: "That transaction was already sent" }, { status: 409 });
  try {
    await rateLimit("nearauth", w.signerId, 30, 60 * 60 * 1000, "That is a lot of Google-signed calls for one hour.");
    // each call can cost the relayer up to 300 Tgas, and the relayer also pays every guest's gas: the daily
    // budget stays well inside what it holds (11 Nov scan: 100 a day per account and 1000 for the site could
    // drain it to its floor and stop every guest)
    await rateLimit("nearauth-day", w.signerId, 40, 24 * 60 * 60 * 1000, "That is this account's Google-signed calls for today. Try again tomorrow, or connect a NEAR wallet.");
    await rateLimit("nearauth-all", "site", 200, 24 * 60 * 60 * 1000, "The site has signed a lot today; try again later.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }

  let signature: Uint8Array;
  try {
    const out = await relayerSigner().call<{ status?: { SuccessValue?: string } }>(
      NEAR_AUTH.fastAuthContract,
      "sign",
      { guard_id: nearAuthGuard(), verify_payload: body.token, sign_payload: Array.from(bytes), algorithm: "eddsa" },
      { gas: "300 Tgas", attachedDeposit: "1 yocto" },
    );
    const value = out?.status?.SuccessValue;
    if (!value) throw new Error("fast-auth.near returned no signature");
    // fast-auth.near returns v1.signer's answer as JSON
    const decoded = JSON.parse(new TextDecoder().decode(base64.decode(value))) as unknown;
    signature = mpcEd25519Signature(typeof decoded === "string" ? JSON.parse(decoded) : decoded);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("nearauth sign", message.slice(0, 500));
    return NextResponse.json({ error: /panicked/.test(message) ? "NEAR Auth refused that approval. Sign in again and retry." : "The MPC signer didn't answer. Try again in a minute." }, { status: 502 });
  }
  if (!ed25519.verify(signature, hash, txFromWire(w).publicKey)) {
    console.error("nearauth sign: the MPC signature doesn't verify for", ed25519String(txFromWire(w).publicKey));
    return NextResponse.json({ error: "The MPC signature didn't check out" }, { status: 502 });
  }
  try {
    const outcome = await relayerSigner().rpc.sendTransaction(signedTxBytes(bytes, signature));
    return NextResponse.json({ hash: base58.encode(hash), outcome, relayer: RELAYER });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The transaction could not be sent";
    console.error("nearauth send", message.slice(0, 500));
    return NextResponse.json({ error: message.length < 200 ? message : "The transaction could not be sent", hash: base58.encode(hash) }, { status: 502 });
  }
}
