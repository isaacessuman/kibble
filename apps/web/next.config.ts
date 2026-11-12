import type { NextConfig } from "next";
import { join } from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // dev only: 127.0.0.1 stands in for the old address when testing the move (lib/move.ts)
  allowedDevOrigins: ["127.0.0.1"],
  images: { formats: ["image/webp"] },
  // pnpm workspace: trace from the repo root, and keep the big static assets and the local
  // file-store fallback out of the server bundle (Supabase is the store in production).
  outputFileTracingRoot: join(__dirname, "../.."),
  // no other site may frame Kibble (guest keys sign in the page without a wallet prompt, so a framed
  // page could be clickjacked into a duel or a link) except Telegram Web, which shows the Mini App in a
  // frame. frame-ancestors replaces X-Frame-Options in every current browser, so that header is gone.
  // Telegram stays allowed on every path for now: the Mini App at /tg links to /pet, /shop, /predict and /earn
  // inside the same frame, so a /tg-only rule would break it on Telegram Web (audit W19, pending).
  // The script-src CSP (W19) needs a per-request nonce, so it lives in proxy.ts (enforced since the wallet
  // connectors were tested with it, 26 Oct). The directives here cannot break anything and stay enforced
  // everywhere, including API routes and static files the proxy skips.
  async redirects() {
    // the hired-errands board folded into Errands (3 Nov)
    return [{ source: "/errands/wanted", destination: "/errands", permanent: true }, { source: "/errands/post", destination: "/errands", permanent: true }, { source: "/lottery", destination: "/odds/lottery", permanent: false }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'self' https://web.telegram.org; object-src 'none'; base-uri 'self'; form-action 'self'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }];
  },
  outputFileTracingExcludes: {
    "*": ["./public/**", "./.kibble-data/**", "../../design-system/**", "../../website-design/**", "../../art/**", "../../target/**", "../../contracts/**"],
  },
};

export default nextConfig;
