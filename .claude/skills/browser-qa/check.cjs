// Real-browser check: screenshots at phone and desktop size, plus the problems people notice first.
// Usage: node .claude/skills/browser-qa/check.cjs <base-url> [path ...] [--out dir]
// Needs Playwright (preinstalled in Claude's cloud; on a laptop: npm i -g playwright && npx playwright install chromium).
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : "/tmp/browser-qa";
const [base, ...paths] = args;
if (!base) { console.error("Usage: check.cjs <base-url> [path ...] [--out dir]"); process.exit(2); }
const VIEWS = [{ name: "phone", width: 360, height: 780, mobile: true }, { name: "desktop", width: 1280, height: 800 }];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  let problems = 0;
  for (const p of paths.length ? paths : ["/"]) {
    for (const v of VIEWS) {
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, isMobile: !!v.mobile, hasTouch: !!v.mobile, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      const res = await page.goto(new URL(p, base).href, { waitUntil: "networkidle" }).catch((e) => ({ status: () => String(e) }));
      const findings = await page.evaluate((isPhone) => {
        const f = [];
        const doc = document.documentElement;
        if (doc.scrollWidth > window.innerWidth + 1) f.push(`page scrolls sideways (${doc.scrollWidth}px wide)`);
        const small = [...document.querySelectorAll("a,button,input,select,textarea,[role=button]")]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && isPhone && (r.height < 40 || r.width < 40); })
          .map((el) => (el.innerText || el.getAttribute("aria-label") || el.name || el.tagName).trim().slice(0, 30));
        if (small.length) f.push(`tap targets under 40px: ${[...new Set(small)].slice(0, 8).join(", ")}`);
        const noLabel = [...document.querySelectorAll("input:not([type=hidden]),select,textarea")]
          .filter((el) => !el.labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")).length;
        if (noLabel) f.push(`${noLabel} form field(s) without a label`);
        const noAlt = [...document.images].filter((i) => !i.hasAttribute("alt")).length;
        if (noAlt) f.push(`${noAlt} image(s) without alt text`);
        if (!document.title) f.push("page has no <title>");
        return f;
      }, !!v.mobile);
      const file = path.join(out, `${p.replace(/[^\w]+/g, "_") || "home"}-${v.name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      const all = [...findings, ...errors.map((e) => `console: ${e.slice(0, 160)}`)];
      problems += all.length;
      console.log(`${p} [${v.name}] status ${res?.status?.()} -> ${file}`);
      all.forEach((x) => console.log(`  - ${x}`));
      await ctx.close();
    }
  }
  await browser.close();
  console.log(problems ? `${problems} thing(s) to look at. Open the screenshots too.` : "No automatic findings. Still open the screenshots and look.");
})();
