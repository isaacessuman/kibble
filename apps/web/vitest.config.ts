import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests live next to the code as *.test.ts; the Playwright suites in tests/ run separately.
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  // kibble-kit from its source, so the tests run straight after a fresh clone and install (no build first)
  resolve: { alias: { "@content": here("../../content"), "@": here("."), "kibble-kit": here("../../packages/kibble-kit/src/index.ts") } },
  test: { include: ["lib/**/*.test.ts", "app/**/*.test.ts"], exclude: ["tests/**", "node_modules/**"], passWithNoTests: true },
});
