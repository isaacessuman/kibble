import type { NextConfig } from "next";
import { join } from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: { formats: ["image/webp"] },
  // pnpm workspace: trace from the repo root, and keep the big static assets and the local
  // file-store fallback out of the server bundle (Supabase is the store in production).
  outputFileTracingRoot: join(__dirname, "../.."),
  outputFileTracingIncludes: { "/pet/[id]/opengraph-image": ["./public/pets/og/**"] },
  outputFileTracingExcludes: {
    "*": ["./public/**", "./.kibble-data/**", "../../design-system/**", "../../website-design/**", "../../art/**", "../../target/**", "../../contracts/**"],
  },
};

export default nextConfig;
