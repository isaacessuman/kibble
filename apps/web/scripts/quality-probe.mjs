import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const b = await chromium.launch(); 
// contrast offenders on the landing page, light
let ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
let page = await ctx.newPage(); await page.goto(process.argv[2] || "http://localhost:3000/"); await page.waitForTimeout(1500);
const axe = await new AxeBuilder({ page }).withTags(["wcag2aa"]).withRules(["color-contrast"]).analyze();
for (const v of axe.violations) for (const n of v.nodes.slice(0, 12)) console.log("CONTRAST", n.target.join(" "), "|", (n.any[0]?.data ? `${n.any[0].data.fgColor} on ${n.any[0].data.bgColor} ratio ${n.any[0].data.contrastRatio} need ${n.any[0].data.expectedContrastRatio}` : ""), "|", n.html.slice(0, 90));
await ctx.close();
// overflow offenders on the pet page, phone
ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
page = await ctx.newPage(); await page.goto("http://localhost:3000/pet/2"); await page.waitForTimeout(1500);
const wide = await page.evaluate(() => { const w = document.documentElement.clientWidth; const out = []; for (const el of document.querySelectorAll("body *")) { const r = el.getBoundingClientRect(); if (r.right > w + 1 && r.width > 40) out.push(`${el.tagName.toLowerCase()}.${(el.className && typeof el.className === "string" ? el.className.split(" ")[0] : "")} right=${Math.round(r.right)} w=${Math.round(r.width)} text=${(el.textContent || "").trim().slice(0, 40)}`); } return out.slice(0, 15); });
console.log("OVERFLOW offenders:"); wide.forEach((l) => console.log("  ", l));
await b.close();
