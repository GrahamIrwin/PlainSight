// The page's scripts (site/*.js): each page's list in index.html, asked for early, is what its script really imports
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const read = name => readFileSync(new URL(`../site/${name}`, import.meta.url), "utf8");
const importsOf = name => [...read(name).matchAll(/^(?:import [^;]*?|\} )from "\.\/([\w-]+\.js)";$/gm)].map(m => m[1]);
// Everything a script imports, and what those import
function closure(name, seen = new Set()) {
  for (const next of importsOf(name)) if (!seen.has(next)) closure(next, seen.add(next));
  return seen;
}

test("index.html asks early for every script a page needs, and no other", () => {
  const code = read("index.html").match(/const every = [\s\S]*?\n      \};/)[0];
  const pages = new Function(`${code} return PAGES;`)();
  const scripts = { landing: null, search: "search-page.js", deck: "deck-page.js", card: "card-page.js", commander: "commander-page.js",
    tournaments: "tournaments-page.js", trends: "trends-page.js", prices: "prices-page.js" };
  assert.deepEqual(Object.keys(pages).sort(), Object.keys(scripts).sort());
  for (const [page, script] of Object.entries(scripts)) {
    const needs = new Set([...closure("app.js"), ...(script ? [script, ...closure(script)] : [])]);
    assert.deepEqual([...pages[page]].sort(), [...needs].sort(), page);
    if (script) assert.ok(read("app.js").includes(`import("./${script}")`), script);
  }
});

test("no script imports itself, however far round: they'd run in an order that isn't the one written", () => {
  for (const name of readdirSync(new URL("../site/", import.meta.url)).filter(f => f.endsWith(".js"))) {
    assert.ok(!closure(name).has(name), name);
  }
});

test("every import is written the way the deploy versions it (\"./name.js\")", () => {
  for (const name of readdirSync(new URL("../site/", import.meta.url)).filter(f => f.endsWith(".js"))) {
    for (const [, from] of read(name).matchAll(/(?:from |import\()(["'`][^"'`]*["'`])/g)) assert.match(from, /^"\.\/[\w-]+\.js"$/, name);
  }
});
