/* Layout check: loads every page at 1440, 1024, 768 and 375 px and reports two things that
   should never happen: the page scrolling sideways, and text squeezed into a column so narrow it
   wraps a word or two per line (a card laid out by the screen's width inside a narrow column).
   Run against a dev server: pnpm check:layout [base-url]. Big display headlines on a phone can
   trip the second check by design; look at what it names before fixing anything.
   The rule it guards: a component lays itself out by the space it has (container queries or
   auto-fit grids), not by the width of the screen. */
import { chromium } from "@playwright/test";
const base = process.argv[2] ?? "http://localhost:3000";
const pages = ["/", "/adopt", "/my", "/town", "/arena", "/tournament", "/jobs", "/market", "/breed", "/leaderboard", "/race", "/shelter", "/guide", "/judges", "/prove?pet=1", "/passport/1", "/pet/1?jar=preview", "/pet/3", "/pet/1/letter", "/admin?preview=1", "/predict", "/trade"];
const widths = [1440, 1024, 768, 375];
const b = await chromium.launch();
const out = [];
for (const w of widths) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
  const p = await ctx.newPage();
  for (const path of pages) {
    try {
      await p.goto(base + path, { waitUntil: "networkidle", timeout: 45000 });
      await p.waitForTimeout(1200);
      if (path.includes("jar=preview")) await p.evaluate(() => [...document.querySelectorAll(".kb-jar button")].find((x) => x.textContent.trim() === "Add to savings")?.click()).catch(() => {});
      await p.waitForTimeout(300);
      const r = await p.evaluate(() => {
        const over = document.documentElement.scrollWidth - innerWidth;
        const bad = [];
        for (const el of document.querySelectorAll("body *")) {
          const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ");
          if (own.length < 28) continue;
          if (/display-(lg|xl)|h1/.test(el.className.toString()) || /^H[12]$/.test(el.tagName)) continue;
          const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") continue;
          const rect = el.getBoundingClientRect(); if (!rect.width) continue;
          const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
          const lines = rect.height / lh;
          const words = own.split(/\s+/).length;
          // squeezed: about one or two words a line, in a box narrower than ~9 em (display headlines excepted)
          if (rect.width < parseFloat(cs.fontSize) * 9 && lines >= 4 && words / lines < 2.2) bad.push(`${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ")[0]} w=${Math.round(rect.width)} "${own.slice(0, 40)}"`);
        }
        return { over, bad: bad.slice(0, 4) };
      });
      if (r.over > 1 || r.bad.length) out.push(`${w}px ${path}: ${r.over > 1 ? `scrolls sideways by ${r.over}px; ` : ""}${r.bad.join(" | ")}`);
    } catch (e) { out.push(`${w}px ${path}: failed to load (${String(e).slice(0, 80)})`); }
  }
  await ctx.close();
}
await b.close();
console.log(out.length ? out.join("\n") : "clean: no sideways scroll and no squeezed text on any page at any width");
