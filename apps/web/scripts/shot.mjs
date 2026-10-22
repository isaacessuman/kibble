import { chromium } from "@playwright/test";
const [url, out, w] = [process.argv[2], process.argv[3], Number(process.argv[4] || 1440)];
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: w, height: 900 } }); const page = await ctx.newPage();
if (process.env.SESSION) await page.addInitScript((s) => localStorage.setItem("kibble.guest", s), process.env.SESSION);
if (process.env.FAKE_HOUR) await page.addInitScript((h) => { const R = Date; const fixed = new R(); fixed.setHours(h, 30, 0, 0); const t = fixed.getTime(); class D extends R { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } } globalThis.Date = D; }, Number(process.env.FAKE_HOUR));
await page.goto(url); await page.waitForTimeout(2500); await page.screenshot({ path: out, fullPage: false }); await b.close();
