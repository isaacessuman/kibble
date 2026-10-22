import { chromium } from "@playwright/test";
const [svg, out] = process.argv.slice(2);
const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 1400, height: 760 }, deviceScaleFactor: 2 })).newPage();
await page.goto("file://" + svg); await page.waitForTimeout(800); await page.screenshot({ path: out }); await b.close();
