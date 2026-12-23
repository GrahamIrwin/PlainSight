// Where a page's main-thread time goes: loads it as a phone (384×854, 4x CPU, no network throttling, so
// only the JavaScript is measured) with the V8 profiler on, and prints the functions with the most
// self time and total time (inclusive), by name and line.
//
//   node duet-notes/perf/cpuprofile.mjs "<page address after the base>" [base URL] [seconds to run]
import { chromium } from "playwright";
import fs from "node:fs";

const page = process.argv[2] ?? "?commander=kinnan-bonder-prodigy";
const base = process.argv[3] ?? "http://localhost:8137/";
const seconds = Number(process.argv[4] ?? 15);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 384, height: 854 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
const p = await context.newPage();
const cdp = await context.newCDPSession(p);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
await cdp.send("Profiler.enable");
await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
await cdp.send("Profiler.start");
await p.goto(base + page, { waitUntil: "commit" });
if (process.env.PASTE) {
  await p.waitForSelector("#decklist", { state: "visible" });
  await p.fill("#decklist", fs.readFileSync(process.env.PASTE, "utf8"));
  await p.click("#deck-form button[type=submit]");
}
await p.waitForTimeout(seconds * 1000);
const { profile } = await cdp.send("Profiler.stop");
await browser.close();
if (process.env.SAVE) fs.writeFileSync(process.env.SAVE, JSON.stringify(profile));

// Self time per node, then per function; total time: a function's own and every call under it, counted once
const dt = new Map();
profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i + 1] ?? 0)));
const byId = new Map(profile.nodes.map(n => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const label = n => `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}`;
const self = new Map(), total = new Map();
for (const [id, us] of dt) {
  const n = byId.get(id);
  self.set(label(n), (self.get(label(n)) ?? 0) + us);
  const seen = new Set();
  for (let x = id; x !== undefined; x = parent.get(x)) {
    const l = label(byId.get(x));
    if (seen.has(l)) continue;
    seen.add(l);
    total.set(l, (total.get(l) ?? 0) + us);
  }
}
const top = (m, k) => [...m].filter(([l]) => !/^\((root|program|idle)\)/.test(l)).sort((a, b) => b[1] - a[1]).slice(0, k)
  .map(([l, us]) => `${String(Math.round(us / 1000)).padStart(6)} ms  ${l}`).join("\n");
console.log(`Self time:\n${top(self, 25)}\n\nTotal time:\n${top(total, 30)}`);
