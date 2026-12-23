// A commander's page on a phone (384×854, 4x CPU throttling): when its cards show, and the longest and all the
// main-thread tasks over 50 ms (when a tap waits), each base URL a few times, medians.
//
//   node duet-notes/perf/worker.mjs <commander slug> <runs> <base URL ...>
import { chromium } from "playwright";
const [slug, runs, ...bases] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox"] });
const median = xs => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const got = new Map(bases.map(b => [b, []]));
for (let i = 0; i < Number(runs); i++) for (const base of bases) {
  const context = await browser.newContext({ viewport: { width: 384, height: 854 }, isMobile: true, hasTouch: true });
  const p = await context.newPage();
  await p.addInitScript(() => {
    window.long = [];
    new PerformanceObserver(l => window.long.push(...l.getEntries().map(e => e.duration))).observe({ type: "longtask", buffered: true });
    window.shift = 0;
    new PerformanceObserver(l => l.getEntries().forEach(e => (window.shift += e.value))).observe({ type: "layout-shift", buffered: true });
  });
  await (await context.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const start = Date.now();
  await p.goto(`${base}?commander=${slug}`, { waitUntil: "commit" });
  await p.waitForFunction(() => document.querySelector("#signature .card, #played .card")?.getClientRects().length);
  const shown = Date.now() - start;
  await p.waitForFunction(() => document.querySelectorAll("#builds button").length > 1);
  const builds = Date.now() - start;
  await p.waitForTimeout(2500);
  const { long, shift } = await p.evaluate(() => ({ long: window.long, shift: window.shift }));
  got.get(base).push([shown, builds, Math.max(0, ...long), long.reduce((a, b) => a + b, 0), shift]);
  await context.close();
}
for (const [base, rows] of got) {
  const [shown, builds, most, all, shift] = [0, 1, 2, 3, 4].map(k => median(rows.map(r => r[k])));
  console.log(`${base} cards ${shown} ms, builds ${builds} ms, longest task ${Math.round(most)} ms, all long tasks ${Math.round(all)} ms, layout shift ${shift.toFixed(3)}`);
}
await browser.close();
