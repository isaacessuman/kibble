import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Runs the brain calibration (not a test): npx vitest run --config scripts/calib/vitest.config.ts
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: { alias: { "@content": here("../../../../content"), "@": here("../.."), "server-only": here("./empty.ts") } },
  test: { include: ["scripts/calib/*.calib.ts"], root: here("../.."), testTimeout: 3_600_000, hookTimeout: 60_000 },
});
