import type { NextConfig } from "next";
import { join } from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: { formats: ["image/webp"] },
  // pnpm workspace: trace from the repo root, and keep the big static assets and the local
  // file-store fallback out of the server bundle (Supabase is the store in production).
  outputFileTracingRoot: join(__dirname, "../.."),
  // no other site may frame Kibble: guest keys sign in the page without a wallet prompt, so a
  // framed page could be clickjacked into a duel or a link
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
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
