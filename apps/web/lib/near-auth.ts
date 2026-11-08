"use client";

import { useSyncExternalStore } from "react";
import { base64 } from "@scure/base";
import type { Auth0Client } from "@auth0/auth0-spa-js";
import { rpcPost } from "./browser-rpc";
import { transactionBytes } from "./guest-tx";
import { NEAR_AUTH, nearAuthEnabled, nearAuthPath, signInKind, txFromWire, type WireAction, type WireTx } from "./near-auth-rules";

/* Google or email sign-in through NEAR Auth (lib/near-auth-rules.ts says how it works). The sign-in itself is a
   popup at login.auth.near.org; its key is v1.signer's, derived for this sign-in, so nothing secret is kept
   here. The Kibble account it opens is one a code adoption made with that key (lib/guest.ts ownerKey). Each
   transaction is approved in a second popup there, then app/api/auth/near/sign has it signed and sent.
   Auth0 keeps its session in localStorage, so a reload stays signed in. */

export type NearAuthUser = { sub: string; email: string | null; via: "Google" | "email"; publicKey: string; accountId: string | null };

const KEY = "kibble.nearauth";
let user: NearAuthUser | null = null;
let restored = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function setUser(u: NearAuthUser | null) {
  user = u;
  try {
    if (u) localStorage.setItem(KEY, JSON.stringify(u));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the sign-in lasts this tab */
  }
  emit();
}

const callback = () => `${window.location.origin}/auth/near/callback`;
const SIGNED_OUT = "kibble.nearauth.signedout";
let clientPromise: Promise<Auth0Client> | null = null;
function client(): Promise<Auth0Client> {
  if (!clientPromise) {
    clientPromise = import("@auth0/auth0-spa-js").then(({ Auth0Client }) => new Auth0Client({ domain: NEAR_AUTH.domain, clientId: NEAR_AUTH.clientId, cacheLocation: "localstorage", authorizationParams: { redirect_uri: callback() } }));
  }
  return clientPromise;
}

/** A popup opened inside the click (before any await), so browsers let it through; Auth0 then points it at the login page. */
function openPopup(): Window {
  const w = 420;
  const h = 640;
  const left = window.screenX + (window.innerWidth - w) / 2;
  const top = window.screenY + (window.innerHeight - h) / 2;
  const popup = window.open("", "auth0:authorize:popup", `left=${left},top=${top},width=${w},height=${h},resizable,scrollbars=yes,status=1`);
  if (!popup) throw new Error("Allow pop-ups for this site to sign in with Google or email.");
  return popup;
}

async function rpcQuery<T>(params: Record<string, unknown>): Promise<T | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params }) });
  const j = (await r.json()) as { result?: T & { error?: string } };
  return j.result && !j.result.error ? j.result : null;
}

/** The ed25519 key v1.signer derives for this sign-in (the SDK's getPublicKey). */
async function derivedKey(sub: string): Promise<string> {
  const args = JSON.stringify({ path: nearAuthPath(sub), predecessor: NEAR_AUTH.fastAuthContract, domain_id: 1 });
  const r = await rpcQuery<{ result: number[] }>({ request_type: "call_function", finality: "final", account_id: NEAR_AUTH.mpcContract, method_name: "derived_public_key", args_base64: base64.encode(new TextEncoder().encode(args)) });
  const key = r ? (JSON.parse(new TextDecoder().decode(Uint8Array.from(r.result))) as unknown) : null;
  if (typeof key !== "string" || !key.startsWith("ed25519:")) throw new Error("NEAR didn't answer just now. Try again in a moment.");
  return key;
}

/** The newest Kibble account this key opens, or null. */
async function accountFor(publicKey: string): Promise<string | null> {
  const r = await fetch(`/api/auth/near/account?key=${encodeURIComponent(publicKey)}`, { cache: "no-store" });
  // not knowing is not "no account" (8 Nov scan: a 429 read as none prompted a second code)
  if (!r.ok) throw new Error("Couldn't look the account up");
  const j = (await r.json().catch(() => ({}))) as { accounts?: string[] };
  return j.accounts?.at(-1) ?? null;
}

/** Who is signed in, from Auth0's session; the account looked up again. */
async function readUser(c: Auth0Client): Promise<NearAuthUser | null> {
  const claims = await c.getIdTokenClaims();
  if (!claims?.sub) return null;
  const kept = user?.sub === claims.sub ? user : null;
  const publicKey = kept ? kept.publicKey : await derivedKey(claims.sub);
  const accountId = await accountFor(publicKey).catch(() => kept?.accountId ?? null);
  return { sub: claims.sub, email: typeof claims.email === "string" ? claims.email : null, via: signInKind(claims.sub), publicKey, accountId };
}

/** Restore a sign-in this browser remembers; runs once per page load and loads Auth0 only for players who signed in. */
async function restore() {
  if (restored || !nearAuthEnabled()) return;
  restored = true;
  try {
    const kept = localStorage.getItem(KEY);
    if (!kept) return;
    user = JSON.parse(kept) as NearAuthUser;
    emit();
    const c = await client();
    setUser((await c.isAuthenticated()) ? await readUser(c) : null);
  } catch {
    /* keep what was remembered: the next action asks again if the session is gone */
  }
}

/** Sign in with Google or email (a popup; a full-page redirect when pop-ups are blocked). */
export async function nearAuthLogin(): Promise<NearAuthUser | null> {
  let popup: Window | null = null;
  // after a sign out the next sign-in asks again (8 Nov scan): the session at login.auth.near.org survives a local
  // sign out, so on a shared computer the next person would otherwise come in as the last one
  const fresh = (() => { try { return localStorage.getItem(SIGNED_OUT) === "1"; } catch { return false; } })();
  const authorizationParams = fresh ? { prompt: "login" as const } : undefined;
  try {
    popup = openPopup();
  } catch {
    const c = await client();
    await c.loginWithRedirect({ appState: { returnTo: window.location.pathname + window.location.search }, ...(authorizationParams ? { authorizationParams } : {}) });
    return null;
  }
  const c = await client();
  await c.loginWithPopup(authorizationParams ? { authorizationParams } : {}, { popup, timeoutInSeconds: 300 });
  try { localStorage.removeItem(SIGNED_OUT); } catch { /* private mode */ }
  const u = await readUser(c);
  setUser(u);
  return u;
}

/** Finish a redirect sign-in (app/auth/near/callback). Returns where to go next. */
export async function nearAuthFinishRedirect(): Promise<string> {
  const c = await client();
  const { appState } = await c.handleRedirectCallback<{ returnTo?: string }>();
  setUser(await readUser(c));
  const to = appState?.returnTo;
  return typeof to === "string" && to.startsWith("/") && !to.startsWith("//") ? to : "/";
}

export async function nearAuthLogout() {
  setUser(null);
  try { localStorage.setItem(SIGNED_OUT, "1"); } catch { /* private mode */ }
  const c = await client();
  // only this site's Auth0 session ends; the player's Google account stays signed in
  await c.logout({ openUrl: false }).catch(() => undefined);
}

/** The signed-in player's ID token, for the server to check that they hold this sign-in (a code adoption
    adds its key only then). Renewed quietly when it is close to expiring. */
export async function nearAuthIdToken(): Promise<string> {
  if (!user) throw new Error("Sign in with Google or email first.");
  const c = await client();
  let claims = await c.getIdTokenClaims();
  if (!claims?.__raw || typeof claims.exp !== "number" || claims.exp * 1000 < Date.now() + 60_000) {
    await c.getTokenSilently({ cacheMode: "off", timeoutInSeconds: 15 }).catch(() => undefined);
    claims = await c.getIdTokenClaims();
  }
  if (!claims?.__raw || claims.sub !== user.sub) throw new Error("Your Google or email sign-in has expired. Sign in again, then adopt.");
  return claims.__raw;
}

/** Look the account up again (after a code adoption made one for this key). */
export async function nearAuthRefresh() {
  if (!user) return;
  const accountId = await accountFor(user.publicKey).catch(() => user?.accountId ?? null);
  if (user && accountId !== user.accountId) setUser({ ...user, accountId });
}

/** One transaction from the signed-in account: approved at login.auth.near.org, signed by v1.signer, sent by the
    site (app/api/auth/near/sign). The account pays its own gas and deposits. Call it from a click. */
export async function nearAuthSend(receiverId: string, actions: WireAction[]): Promise<unknown> {
  const popup = openPopup();
  try {
    const u = user;
    if (!u) throw new Error("Sign in with Google or email first.");
    if (!u.accountId) throw new Error("This sign-in has no Kibble account yet. Adopt a pet with a code and its NEAR account is made for you.");
    popup.document.title = "NEAR Auth";
    popup.document.body.textContent = "Preparing your transaction…";
    const [key, block] = await Promise.all([
      rpcQuery<{ nonce: number | string }>({ request_type: "view_access_key", finality: "optimistic", account_id: u.accountId, public_key: u.publicKey }),
      rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "block", params: { finality: "final" } }) }).then((r) => r.json() as Promise<{ result?: { header?: { hash?: string } } }>),
    ]);
    if (!key) throw new Error(`${u.accountId} doesn't hold this sign-in's key.`);
    const blockHash = block.result?.header?.hash;
    if (!blockHash) throw new Error("NEAR didn't answer just now. Try again in a moment.");
    const tx: WireTx = { signerId: u.accountId, publicKey: u.publicKey, nonce: (BigInt(key.nonce) + 1n).toString(), receiverId, blockHash, actions };
    const bytes = transactionBytes(txFromWire(tx));
    const c = await client();
    // the approval page shows this exact transaction; the token that comes back carries its bytes
    const token = await c.getTokenWithPopup({ authorizationParams: { audience: NEAR_AUTH.signingAudience, scope: "transaction:sign", transaction: Array.from(bytes) } }, { popup, timeoutInSeconds: 300 });
    if (!token) throw new Error("NEAR Auth didn't approve it. Nothing was sent.");
    const r = await fetch("/api/auth/near/sign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, tx }) });
    const d = (await r.json().catch(() => ({}))) as { outcome?: unknown; error?: string };
    if (!r.ok) throw new Error(d.error ?? "The transaction did not go through");
    return d.outcome;
  } finally {
    if (!popup.closed) popup.close();
  }
}

/** A JSON function call for nearAuthSend. */
export const wireCall = (methodName: string, args: Record<string, unknown>, gas: string, deposit: string): WireAction => ({ kind: "functionCall", methodName, args: base64.encode(new TextEncoder().encode(JSON.stringify(args))), gas, deposit });

const subscribe = (l: () => void) => { listeners.add(l); if (typeof window !== "undefined") void restore(); return () => { listeners.delete(l); }; };
const getSnapshot = () => user;
const getServerSnapshot = () => null;

export function nearAuthUser(): NearAuthUser | null {
  return user;
}

/** The NEAR Auth sign-in, for the nav and the adopt page. */
export function useNearAuth() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { user: current, enabled: nearAuthEnabled() };
}

export { subscribe as subscribeNearAuth };
