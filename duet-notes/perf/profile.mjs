// Profiles PlainSight as a phone: a 384×854 viewport, 4x CPU throttling, and Chrome DevTools' Fast 4G or
// Slow 4G network, one fresh browser profile per page (nothing cached). For each page it records the
// requests, the bytes over the wire (own code, own data, card images and other sites apart), main-thread
// time (taskMs: all of it, from Performance.getMetrics; longMs: in tasks over 50 ms, which block input), long tasks, and the time to usable: when the page's own content is showing, its loading
// message gone and, for pages of cards, the first card image in view loaded.
//
//   node duet-notes/perf/profile.mjs [base URL] [fast|slow|both] [runs] [page names, comma-separated]
//
// Needs Playwright and a Chromium (CHROMIUM=/path/to/chrome). Writes JSON to stdout; summary to stderr.
import { chromium } from "playwright";
import fs from "node:fs";

const base = process.argv[2] ?? "http://localhost:8137/";
const which = process.argv[3] ?? "both";
const runs = Number(process.argv[4] ?? 1);
const only = process.argv[5]?.split(",");
const DECK = fs.readFileSync(new URL("./deck-derevi.txt", import.meta.url), "utf8");

// Chrome DevTools' own presets (throughput in bytes a second, latency in ms, with its adjustments)
const NETWORKS = {
  fast: { latency: 60 * 2.75, downloadThroughput: 9e6 / 8 * 0.9, uploadThroughput: 1.5e6 / 8 * 0.9 },
  slow: { latency: 150 * 3.75, downloadThroughput: 1.6e6 / 8 * 0.9, uploadThroughput: 750e3 / 8 * 0.9 },
};

// Each page: its address, and the test for usable (run in the page, true once it's usable)
const visible = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.closest("[hidden]") && e.getClientRects().length > 0; })()`;
const firstImage = sel => `(() => { const img = document.querySelector(${JSON.stringify(sel)} + " img"); return !!img && img.complete && img.naturalWidth > 0; })()`;
const PAGES = {
  landing: { url: "", usable: `${visible("#landing")} && [...document.querySelectorAll("#landing img")].slice(0, 2).every(i => i.complete && i.naturalWidth)` },
  search: { url: "?q=cheap+green+elves+that+ramp", usable: `${visible("#gallery .card")} && ${firstImage("#gallery .card")}` },
  commander: { url: "?commander=kinnan-bonder-prodigy", usable: `${visible("#commander-page")} && ${firstImage("#commander-page .gallery .card")}` },
  trends: { url: "?trends", usable: `${visible("#trends-page")} && ${firstImage("#trends-page .gallery .card")}` },
  prices: { url: "?prices", usable: `${visible("#prices-page")} && ${firstImage("#prices-page .gallery .card")}` },
  tournaments: { url: "?tournaments", usable: `${visible("#tournaments-page")} && document.querySelectorAll("#tournaments-page table tr").length > 2` },
  deck: { url: "?deck", paste: DECK, usable: `${visible("#deck-results")} && ${firstImage("#deck-results .gallery .card")}` },
};

const exe = process.env.CHROMIUM ?? "/tmp/chromium";
const results = [];
for (const [net, conditions] of Object.entries(NETWORKS)) {
  if (which !== "both" && which !== net) continue;
  for (const [name, page] of Object.entries(PAGES)) {
    if (only && !only.includes(name)) continue;
    for (let run = 0; run < runs; run++) results.push({ net, name, run, ...(await profile(page, conditions)) });
  }
}
console.log(JSON.stringify(results, null, 1));

async function profile(page, conditions) {
  const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-gpu"] });
  const context = await browser.newContext({ viewport: { width: 384, height: 854 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    colorScheme: "dark", timezoneId: "America/Winnipeg", locale: "en-CA" });
  const p = await context.newPage();
  // Long tasks, from the start
  await p.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__long.push([e.startTime, e.duration]); })
      .observe({ type: "longtask", buffered: true });
  });
  const cdp = await context.newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, ...conditions });
  const reqs = new Map();
  cdp.on("Network.requestWillBeSent", e => reqs.set(e.requestId, { url: e.request.url, start: e.timestamp }));
  cdp.on("Network.loadingFinished", e => { const r = reqs.get(e.requestId); if (r) { r.bytes = e.encodedDataLength; r.end = e.timestamp; } });
  cdp.on("Network.loadingFailed", e => { const r = reqs.get(e.requestId); if (r) r.failed = e.errorText; });

  const t0 = Date.now();
  await p.goto(base + page.url, { waitUntil: "commit" });
  let pasted = null;
  if (page.paste) {
    await p.waitForSelector("#decklist", { state: "visible" });
    await p.fill("#decklist", page.paste);
    pasted = Date.now();
    await p.click("#deck-form button[type=submit]");
  }
  let usable = null;
  try {
    await p.waitForFunction(page.usable, null, { timeout: 120000, polling: 50 });
    usable = Date.now() - (pasted ?? t0);
  } catch { usable = null; }
  // Let the page settle: long tasks and requests that follow (galleries below, charts)
  await p.waitForTimeout(4000);
  const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  const long = await p.evaluate(() => window.__long);
  await browser.close();

  const kinds = { code: 0, data: 0, images: 0, other: 0 };
  const counts = { code: 0, data: 0, images: 0, other: 0 };
  const files = [];
  for (const r of reqs.values()) {
    if (r.url.startsWith("data:")) continue;
    const own = r.url.startsWith(base);
    const kind = !own ? (/cards\.scryfall\.io|svgs\.scryfall\.io/.test(r.url) ? "images" : "other")
      : /\.json(\?|$)/.test(r.url) ? "data" : "code";
    kinds[kind] += r.bytes ?? 0;
    counts[kind]++;
    if (own) files.push([r.url.slice(base.length), r.bytes ?? 0]);
  }
  return {
    usable, requests: counts, bytes: kinds,
    scriptMs: Math.round(metrics.ScriptDuration * 1000), taskMs: Math.round(metrics.TaskDuration * 1000),
    longMs: Math.round(long.reduce((s, [, d]) => s + d, 0)), longTasks: long.length, longestTask: Math.round(Math.max(0, ...long.map(l => l[1]))),
    blockingMs: Math.round(long.reduce((s, [, d]) => s + Math.max(0, d - 50), 0)),
    files: files.sort((a, b) => b[1] - a[1]),
  };
}
