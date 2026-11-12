import { NextResponse, type NextRequest } from "next/server";

/* Script-blocking Content Security Policy (audit W19). Guest players' function-call keys live in
   localStorage (lib/session.ts), so any script that gets into the page could take their pets. Every
   request gets a fresh nonce: Next.js reads it from the request's CSP header and stamps it on its own
   scripts and inline bootstrap, app/layout.tsx stamps it on the theme script, and 'strict-dynamic' lets
   those trusted scripts load what they load (code-split chunks, the Telegram SDK at /tg).

   The wallet connector (@hot-labs/near-connect) runs each wallet (HOT, Meteor, MyNearWallet, Intear, ...)
   in a sandboxed srcdoc iframe. A srcdoc frame inherits THIS policy, so its inline scripts only run when
   the connector is built with `cspNonce` (lib/wallet.ts). That landed and HOT and Meteor were tested with it
   (26 Oct), so the script policy is enforced (ENFORCE); next.config.ts also enforces the parts that cannot
   break anything (frame-ancestors, object-src, base-uri, form-action). */
const ENFORCE = true;

const dev = process.env.NODE_ENV === "development";

/* Hosts a browser talks to directly. Supabase, NEAR AI Cloud, the Telegram Bot API, 1Click and
   nearblocks' API are only called from the server, so they are not here. */
const RPC = [
  "https://rpc.mainnet.fastnear.com", // lib/guest-sign.ts, app/odds/verify-card.tsx
  "https://free.rpc.fastnear.com", // near-kit's mainnet default (new Near() in client code)
  "https://rpc.mainnet.near.org",
  "https://archival-rpc.mainnet.near.org",
];
/* near-connect: the wallet list and each wallet's executor code are fetched by the page; the executors
   then run in the srcdoc frame under this policy, so their own API calls count here too. */
const WALLET_CONNECT = [
  "https://raw.githubusercontent.com", // manifest + HOT, Meteor, MyNearWallet, Ledger, OKX, Nightly executors
  "https://cdn.jsdelivr.net", // fallback manifest
  "https://wallet.intear.tech",
  "wss://logout-bridge-service.intear.tech",
  "https://near-mobile-production.aws.peersyst.tech",
  "https://trezu.app",
  "https://evm-on-near.dev",
  "https://h4n.app", // HOT
  "https://api0.herewallet.app", // HOT
  "https://my.herewallet.app", // HOT, MyNearWallet
  "https://mc.meteorwallet.app", // Meteor connect backend
  "wss://mc.meteorwallet.app",
  "https://helper.mainnet.near.org", // Meteor, MyNearWallet
  "https://c1.rpc.fastnear.com", // MyNearWallet RPC failover
  "https://c2.rpc.fastnear.com",
  "https://nearrpc.aurora.dev",
  "https://relmn.aurora.dev",
];
/* NEAR Auth (lib/near-auth.ts): the Google or email sign-in and each approval are popups (window.open, which this
   policy doesn't govern); the page itself only fetches Auth0's token endpoint on that one host. Listed only
   when the app's client id is set. */
const NEAR_AUTH_DOMAIN = process.env.NEXT_PUBLIC_NEAR_AUTH_DOMAIN || "login.auth.near.org";
const NEAR_AUTH = process.env.NEXT_PUBLIC_NEAR_AUTH_CLIENT_ID && /^[a-z0-9.-]+$/.test(NEAR_AUTH_DOMAIN) ? [`https://${NEAR_AUTH_DOMAIN}`] : [];
/* Kibble Town voice: the project's own LiveKit host and LiveKit's regional hosts, and only once voice is switched on */
const LIVEKIT_URL = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "";
const LIVEKIT = /^wss:\/\/[a-z0-9-]+\.livekit\.cloud$/.test(LIVEKIT_URL) ? [LIVEKIT_URL, LIVEKIT_URL.replace("wss:", "https:"), "wss://*.production.livekit.cloud", "https://*.production.livekit.cloud"] : [];
/* wallet icons shown by the picker (near-connect renders them in the page) */
const WALLET_IMG = [
  "https://app.hot-labs.org",
  "https://hot-labs.org", // HOT draws its logo and QR frame from here onto a canvas
  "https://meteorwallet.app",

  "https://raw.githubusercontent.com",
  "https://storage.herewallet.app",
  "https://www.mynearwallet.com",
  "https://res.cloudinary.com",
  "https://evm-on-near.dev",
];
/* wallet executor UIs pull these stylesheets/fonts inside their frame */
const WALLET_FONT_CSS = ["https://rsms.me", "https://fonts.cdnfonts.com"];
/* "open the native app" deep links: near-connect loads them in a hidden iframe */
const WALLET_APP_SCHEMES = ["hotwallet:", "meteorwallet:", "intear:", "near-mobile-wallet:", "intent:"];

function policy(nonce: string): string {
  return [
    "default-src 'self'",
    // 'self' and telegram.org only matter to CSP2 browsers; CSP3 browsers use the nonce + strict-dynamic
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://telegram.org${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${WALLET_FONT_CSS.join(" ")}`,
    `font-src 'self' data: https://fonts.gstatic.com ${WALLET_FONT_CSS.join(" ")}`,
    `img-src 'self' data: blob: ${WALLET_IMG.join(" ")}`,
    "media-src 'self' blob:",
    `connect-src 'self' ${[...RPC, ...WALLET_CONNECT, ...NEAR_AUTH, ...LIVEKIT].join(" ")}`,
    // NEAR_AUTH is the one login host, and only once sign-in is switched on: its silent token renewal runs in an iframe
    `frame-src 'self' ${[...WALLET_APP_SCHEMES, ...NEAR_AUTH].join(" ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://web.telegram.org",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/* A pet page for a pet that doesn't exist answers 404 (1 Nov scan). The site-wide loading screen streams
   every page, so a page's own notFound() comes too late to change the status: the check is made here,
   from the chain, before the page starts. Answers are kept a while per instance; a failed read lets the
   page decide as before. */
const PET_PATH = /^\/(?:pet|passport|market)\/([^/]+)/;
// a market stall is a pet's (/market/wanted and the market's own pages aren't ids); a duel page is checked the same way (12 Nov)
const NOT_PET = new Set(["wanted", "offers", "sell", "mine"]);
const DUEL_PATH = /^\/duel\/([^/]+)/;
const known = new Map<string, { ok: boolean; at: number }>();
async function petExists(id: string): Promise<boolean> {
  return exists(id, "pets.kibble.near", "nft_token", { token_id: id });
}
async function duelExists(id: string): Promise<boolean> {
  return /^\d{1,9}$/.test(id) && exists(`duel:${id}`, "arena.kibble.near", "get_duel", { duel_id: Number(id) });
}
async function exists(key: string, account: string, method: string, args: Record<string, unknown>): Promise<boolean> {
  const id = key.replace(/^duel:/, "");
  if (!/^\d{1,10}$/.test(id)) return false;
  const k = known.get(key);
  if (k && Date.now() - k.at < (k.ok ? 10 * 60_000 : 60_000)) return k.ok;
  try {
    // the keyed endpoint (NEAR_RPC_URL, server-side only) when set, the free one otherwise
    const r = await fetch(process.env.NEAR_RPC_URL || "https://rpc.mainnet.fastnear.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "optimistic", account_id: account, method_name: method, args_base64: btoa(JSON.stringify(args)) } }),
      signal: AbortSignal.timeout(1500),
    });
    const j = (await r.json()) as { result?: { result: number[] } };
    if (!j.result) return true;
    const ok = new TextDecoder().decode(new Uint8Array(j.result.result)) !== "null";
    if (known.size > 2000) known.clear();
    known.set(key, { ok, at: Date.now() });
    return ok;
  } catch {
    return true;
  }
}

export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = policy(nonce);

  // Next.js takes the nonce from the request's CSP header; the layout reads x-nonce for the theme script
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  const path = request.nextUrl.pathname;
  const pet = PET_PATH.exec(path)?.[1], duel = DUEL_PATH.exec(path)?.[1];
  const missing = (pet !== undefined && !NOT_PET.has(pet) && !(await petExists(pet))) || (duel !== undefined && !(await duelExists(duel)));
  // a path no page answers: Next renders the not-found page with a real 404
  const response = missing
    ? NextResponse.rewrite(new URL("/__no-such-pet", request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(ENFORCE ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", csp);
  // no page uses the camera or location (AR opens the phone's own viewer): refuse them; the microphone only for the pet page's hold-to-talk
  response.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), browsing-topics=()");
  return response;
}

export const config = {
  matcher: [
    {
      // pages only: not API routes, build assets, image optimisation or files from public/
      source: "/((?!api/|_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|webp|avif|svg|ico|mp4|webm|vtt|json|txt|xml|woff2?|css|js|map|glb|gltf|bin|mp3|m4a|ogg|wav)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
