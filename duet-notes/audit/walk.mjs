// Walks every page at a computer's and a phone's width, dark and light: a screenshot of each, the console's
// errors, an axe-core accessibility scan (WCAG 2.1 AA), layout overflow (wider than the window) and the tab
// order's first stops. Writes duet-notes/audit/shots/ and walk.json.
//
//   node duet-notes/audit/walk.mjs [base URL]
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:8137/";
const here = path.dirname(new URL(import.meta.url).pathname);
const shots = path.join(here, "shots");
fs.mkdirSync(shots, { recursive: true });
const axe = fs.readFileSync(path.join(here, "../perf/node_modules/axe-core/axe.min.js"), "utf8");
const DECK = fs.readFileSync(path.join(here, "../perf/deck-derevi.txt"), "utf8");
const PAGES = [["landing", ""], ["search", "?q=cheap+green+elves+that+ramp"], ["commander", "?commander=kinnan-bonder-prodigy"],
  ["commanders", "?commanders"], ["trends", "?trends"], ["prices", "?prices"], ["tournaments", "?tournaments"],
  ["pilot", "?tournaments&pilot=1"], ["card", "?card=sol-ring"], ["deck", "?deck"]];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox", "--disable-gpu"] });
const report = [];
for (const [width, height, device] of [[1280, 900, "desktop"], [384, 854, "phone"]]) {
  for (const theme of ["dark", "light"]) {
    for (const [name, address] of PAGES) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: device === "phone" ? 2 : 1,
        isMobile: device === "phone", hasTouch: device === "phone", colorScheme: theme });
      await context.addInitScript(t => localStorage.setItem("theme", t), theme);
      const p = await context.newPage();
      const errors = [];
      p.on("pageerror", e => errors.push(e.message));
      p.on("console", m => m.type() === "error" && !/goatcounter|gc\.zgo\.at|ERR_NAME_NOT_RESOLVED/.test(m.text()) && errors.push(m.text()));
      await p.goto(base + address);
      if (name === "deck") {
        await p.fill("#decklist", DECK);
        await p.click("#deck-form button[type=submit]");
      }
      await p.waitForLoadState("networkidle").catch(() => {});
      await p.waitForTimeout(1500);
      await p.screenshot({ path: path.join(shots, `${name}-${device}-${theme}.png`), fullPage: false });
      const overflow = await p.evaluate(() => {
        const w = document.documentElement.clientWidth;
        return [...document.querySelectorAll("body *")].filter(e => {
          const r = e.getBoundingClientRect();
          return r.width && r.right > w + 1 && getComputedStyle(e).position !== "fixed" && !e.closest(".table-wrap, .printings, [style*=overflow]");
        }).slice(0, 5).map(e => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${[...e.classList].join(".")} ${Math.round(e.getBoundingClientRect().right)}px`);
      });
      let a11y = [];
      if (theme === "dark" || device === "desktop") {
        await p.addScriptTag({ content: axe });
        a11y = await p.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } }))
          .violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, examples: v.nodes.slice(0, 3).map(n => n.target.join(" ")) })));
      }
      // The first tab stops, as a keyboard user meets them
      const tabs = [];
      if (device === "desktop" && theme === "dark") {
        await p.evaluate(() => document.activeElement?.blur());
        for (let i = 0; i < 8; i++) {
          await p.keyboard.press("Tab");
          tabs.push(await p.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()} ${(e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 30)}` : ""; }));
        }
      }
      report.push({ name, device, theme, errors, overflow, a11y, tabs });
      console.log(`${name} ${device} ${theme}: ${errors.length} errors, ${overflow.length} overflowing, ${a11y.length} axe rules failed`);
      await context.close();
    }
  }
}
await browser.close();
fs.writeFileSync(path.join(here, "walk.json"), JSON.stringify(report, null, 1));
