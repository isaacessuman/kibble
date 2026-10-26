import type { NextConfig } from "next";
import { join } from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: { formats: ["image/webp"] },
  // pnpm workspace: trace from the repo root, and keep the big static assets and the local
  // file-store fallback out of the server bundle (Supabase is the store in production).
  outputFileTracingRoot: join(__dirname, "../.."),
  // no other site may frame Kibble (guest keys sign in the page without a wallet prompt, so a framed
  // page could be clickjacked into a duel or a link) except Telegram Web, which shows the Mini App in a
  // frame. frame-ancestors replaces X-Frame-Options in every current browser, so that header is gone.
  // Telegram stays allowed on every path for now: the Mini App at /tg links to /pet, /shop, /predict and /earn
  // inside the same frame, so a /tg-only rule would break it on Telegram Web (audit W19, pending).
  // A script-src CSP is pending too (W19): it needs testing against the wallet connectors first.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'self' https://web.telegram.org" },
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
