// When a commander's page shows its cards if index/names.json takes 3 seconds longer to come (a slow phone's
// connection, say), and that every commander's link reads back the same from decks/leaders.json as from every
// card's name.
//
//   node duet-notes/perf/names-late.mjs [base URL ...]
import { chromium } from "playwright";
import { slugOf, slugFinder, keyFromParam, keyParam } from "../../site/deck.js";
import { getJson } from "./data.mjs";

const [names, leaders, index] = await Promise.all(["index/names.json", "decks/leaders.json", "decks/index.json"].map(f => getJson(f)));
const known = [];
let card = 0;
leaders.cards.forEach((gap, i) => (known[card += gap] = leaders.names[i]));
const few = new Map(known.flatMap((name, c) => [[slugOf(name), c]])), all = slugFinder(names);
const differ = index.commanders.filter(([key]) => {
  const link = keyParam(key, names);
  return keyFromParam(link, few) !== keyFromParam(link, all);
});
console.log(`${index.commanders.length} commanders' links, ${differ.length} read differently ${JSON.stringify(differ)}`);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/tmp/chromium", args: ["--no-sandbox"] });
for (const base of process.argv.slice(2)) {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await p.route(/names\.json/, async r => { await new Promise(done => setTimeout(done, 3000)); await r.continue(); });
  const start = Date.now();
  await p.goto(base + "?commander=derevi-empyrial-tactician", { waitUntil: "commit" });
  await p.waitForSelector("#signature .card, #played .card");
  console.log(`${base}: cards shown after ${Date.now() - start} ms`);
}
await browser.close();
