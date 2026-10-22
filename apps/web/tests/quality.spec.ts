import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";

/* The quality sweep: every page in light and dark, phone and desktop. Reports horizontal
   overflow and serious or critical accessibility violations, and saves screenshots to
   test-results/quality for a human look. Run with `pnpm --filter web test:quality`. */

const PAGES = ["/", "/adopt", "/my", "/town", "/guide", "/prove", "/breed", "/tournament", "/passport/1", "/judges", "/arena", "/race", "/shelter", "/market", "/jobs", "/leaderboard", "/pet/2", "/duel/4", "/admin"];
const MODES = [
  { name: "desktop-light", width: 1280, height: 900, scheme: "light" as const },
  { name: "desktop-dark", width: 1280, height: 900, scheme: "dark" as const },
  { name: "phone-light", width: 390, height: 844, scheme: "light" as const },
  { name: "phone-dark", width: 390, height: 844, scheme: "dark" as const },
];

const OUT = "test-results/quality";
const report: string[] = [];

for (const mode of MODES) {
  test.describe(mode.name, () => {
    test.use({ viewport: { width: mode.width, height: mode.height }, colorScheme: mode.scheme });
    for (const path of PAGES) {
      test(`${path}`, async ({ page }) => {
        mkdirSync(OUT, { recursive: true });
        const res = await page.goto(path);
        expect(res?.status(), `${path} status`).toBeLessThan(400);
        await page.waitForTimeout(1200);
        const overflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        const file = `${OUT}/${mode.name}${path.replace(/\//g, "_") || "_home"}.png`;
        await page.screenshot({ path: file, fullPage: true });
        const lines: string[] = [];
        if (overflow.scroll > overflow.client + 1) lines.push(`OVERFLOW ${overflow.scroll}px > ${overflow.client}px`);
        for (const v of bad) lines.push(`A11Y ${v.impact} ${v.id}: ${v.help} (${v.nodes.length} nodes) e.g. ${v.nodes[0]?.target.join(" ")}`);
        report.push(`${mode.name} ${path}: ${lines.length ? lines.join(" | ") : "ok"}`);
        writeFileSync(`${OUT}/report.txt`, report.join("\n"));
        expect.soft(overflow.scroll, `${mode.name} ${path} horizontal overflow`).toBeLessThanOrEqual(overflow.client + 1);
        expect.soft(bad, `${mode.name} ${path} a11y: ${bad.map((v) => v.id).join(", ")}`).toHaveLength(0);
      });
    }
  });
}
