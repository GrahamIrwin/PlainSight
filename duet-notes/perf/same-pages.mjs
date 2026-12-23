// Checks that two copies of the site show the same pages: each page, and each of its sections (every button of
// its section-views rows, and the Combos & packages view's tabs and Graph | List), at a computer's width, its
// text and graphs compared, main against a branch (both through serve-mirror.mjs).
//
//   node duet-notes/perf/same-pages.mjs <main's base URL> <branch's base URL> [page addresses ...]
import { chromium } from "playwright";
import fs from "node:fs";

const [a, b] = process.argv.slice(2, 4);
const DECK = fs.readFileSync(new URL("./deck-derevi.txt", import.meta.url), "utf8");
const pages = process.argv.slice(4).length ? process.argv.slice(4) : [
  "?commander=kinnan-bonder-prodigy", "?commander=derevi-empyrial-tactician", "?commander=thrasios-triton-hero_tymna-the-weaver",
  "?commander=atraxa-praetors-voice&view=combos", "?commander=edgar-markov&bracket=3", "?commander=derevi-empyrial-tactician&bracket=5",
  "?q=cheap+green+elves+that+ramp", "?q=board+wipe&sort=price", "?q=sol+ring", "?trends", "?trends&w=7", "?prices", "?prices&view=reserve",
  "?tournaments", "?commanders", "?card=sol-ring", "?card=rhystic-study&decks=tournament", "?deck", "?tournaments&pilot=1",
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox", "--disable-gpu"] });
// What a page shows: its text, and each graph's and chart's drawing (their shapes, as their markup)
const SHOWN = `(() => {
  const main = document.querySelector("main") ?? document.body;
  const svgs = [...main.querySelectorAll("svg")].filter(s => s.getClientRects().length).map(s => s.outerHTML.replace(/id="[^"]*"|url\\(#[^)]*\\)|clip-path="[^"]*"/g, ""));
  return main.innerText + "\\n" + svgs.join("\\n");
})()`;
async function sections(base, address) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", timezoneId: "America/Winnipeg", locale: "en-CA" });
  const p = await context.newPage();
  await p.goto(base + address);
  if (address.startsWith("?deck")) {
    await p.fill("#decklist", DECK);
    await p.click("#deck-form button[type=submit]");
  }
  await settle(p);
  const shown = [["page", await p.evaluate(SHOWN)]];
  // Every section: its button pressed, then (in a commander's Combos & packages) its tabs and Graph | List
  for (const row of ["#deck-views", "#commander-views", "#trend-views", "#price-views", "#tour-views", "#results-parts"]) {
    const labels = await p.$$eval(`${row}:not([hidden]) button`, bs => bs.filter(x => x.getClientRects().length && !x.disabled).map(x => x.textContent));
    for (const [i, label] of labels.entries()) {
      await p.click(`${row} button >> nth=${i}`);
      await settle(p);
      shown.push([`${row} ${label}`, await p.evaluate(SHOWN)]);
      for (const sub of ["#combo-tabs", "#packages-as", "#combos-as", "#deck-packages-as"]) {
        const subs = await p.$$eval(`${sub}:not([hidden]) button`, bs => bs.filter(x => x.getClientRects().length && !x.disabled).map(x => x.textContent));
        for (const [j, s] of subs.entries()) {
          await p.click(`${sub} button >> nth=${j}`);
          await settle(p);
          shown.push([`${row} ${label} ${sub} ${s}`, await p.evaluate(SHOWN)]);
        }
      }
    }
  }
  await context.close();
  return shown;
}
async function settle(p) {
  await p.waitForLoadState("networkidle").catch(() => {});
  await p.waitForFunction(() => ![...document.querySelectorAll("[id$=-message]")].some(m => !m.hidden && /Loading|Searching|Fetching/.test(m.textContent)), null, { timeout: 60000 }).catch(() => {});
  let last = null, same = 0;
  for (let i = 0; i < 40 && same < 3; i++) {
    await p.waitForTimeout(300);
    const now = await p.evaluate(SHOWN);
    same = now === last && !/Finding the/.test(now) ? same + 1 : 0;
    last = now;
  }
}

let differ = 0, compared = 0;
await Promise.all(Array.from({length:5},async()=>{let address;const q=pages;while((address=q.shift())!==undefined){
  const [x, y] = await Promise.all([sections(a, address), sections(b, address)]);
  const labels = x.map(([l]) => l).join(" | "), labelsB = y.map(([l]) => l).join(" | ");
  if (labels !== labelsB) { differ++; console.log(`✗ ${address}: different sections\n  ${labels}\n  ${labelsB}`); }
  const bad = x.filter(([l, t]) => y.some(([m]) => m === l) && t !== y.find(([m]) => m === l)[1]);
  compared += x.length;
  if (bad.length) {
    differ++;
    for (const [l, t] of bad) {
      const u = y.find(([m]) => m === l)[1];
      let k = 0;
      while (k < t.length && t[k] === u[k]) k++;
      console.log(`✗ ${address} ${l}: first difference at ${k}\n  main:   ${JSON.stringify(t.slice(Math.max(0, k - 80), k + 120))}\n  branch: ${JSON.stringify(u.slice(Math.max(0, k - 80), k + 120))}`);
    }
  } else console.log(`✓ ${address}: ${x.length} sections the same`);
}}));
await browser.close();
console.log(differ ? `${differ} of pages differ` : `All pages (${compared} sections) the same`);
process.exit(differ ? 1 : 0);
