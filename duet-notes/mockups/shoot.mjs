// Screenshots of a mockup (or the site): the landing page, a search, Kinnan's page and Prices, at 1280 and 384
// wide, dark and light, as WebP in <out>/. Serve the mockup first:
//   node duet-notes/perf/serve-mirror.mjs 8140 duet-notes/mockups/a-polish
//   node duet-notes/mockups/shoot.mjs http://localhost:8140/ duet-notes/mockups/a-polish/shots
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const PAGES = [["landing", ""], ["search", "?q=cheap+green+elves+that+ramp"], ["commander", "?commander=kinnan-bonder-prodigy"], ["prices", "?prices"]];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox", "--disable-gpu"] });
for (const [width, height, device] of [[1280, 900, "desktop"], [384, 854, "phone"]]) {
  for (const theme of ["dark", "light"]) {
    for (const [name, address] of PAGES) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: device === "phone" ? 2 : 1, isMobile: device === "phone", colorScheme: theme });
      await context.addInitScript(t => localStorage.setItem("theme", t), theme);
      const p = await context.newPage();
      await p.goto(base + address);
      await p.waitForLoadState("networkidle").catch(() => {});
      await p.waitForTimeout(1200);
      const png = path.join(out, `${name}-${device}-${theme}.png`);
      await p.screenshot({ path: png, fullPage: false });
      execFileSync("python3", ["-c", `from PIL import Image; im=Image.open(${JSON.stringify(png)}).convert("RGB"); im=im.resize((im.width//2, im.height//2)) if im.width>1000 and ${device === "phone" ? "True" : "False"} else im; im.save(${JSON.stringify(png.replace(/png$/, "webp"))}, quality=70)`]);
      fs.rmSync(png);
      await context.close();
    }
  }
}
await browser.close();
console.log("shots in", out);
