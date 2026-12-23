// Searches on the built index (python scripts/build_index.py): ranking is the product, and it rests on
// Scryfall Tagger's tags, which change under us. Skipped when site/index/ isn't built.
// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { parseQuery, buildIndex, search, nameSearch, termsNeeded, decodePosting } from "../site/search.js";
import { LAND_TAGS } from "../site/deck.js";

const dir = new URL("../site/index/", import.meta.url);
const built = existsSync(new URL("meta.json", dir));
const read = f => JSON.parse(readFileSync(new URL(f, dir)));
const index = built && buildIndex(read("meta.json"), read("columns.json"));
const names = built && read("names.json");
const posting = term => new Set(decodePosting(read(`t/${index.termIndex.get(term)}.json`)));
// The first n results' names, searched as search-page.js does
function top(q, n = 10) {
  const groups = parseQuery(q, index);
  const postings = new Map(termsNeeded(index, groups).map(t => [t, decodePosting(read(`t/${t}.json`))]));
  const results = groups.length ? search(index, groups, postings, {}) : nameSearch(index, names, q, {}, []);
  return results.slice(0, n).map(r => names[r.card]);
}

// [query, cards that should be in its first 10]: staples, so popularity shifts between builds don't matter
const QUERIES = [
  ["cheap green elves that ramp", ["Llanowar Elves", "Elvish Mystic", "Fyndhorn Elves"]],
  ["board wipe", ["Blasphemous Act", "Toxic Deluge", "Damnation"]],
  ["tutor an instant", ["Mystical Tutor"]],
  ["token doubler", ["Doubling Season", "Anointed Procession", "Parallel Lives"]],
  ["counterspell", ["Counterspell", "Arcane Denial", "Swan Song"]],
  ["draw cards", ["Rhystic Study"]],
  ["mana rock", ["Sol Ring", "Arcane Signet", "Fellwar Stone"]],
  ["flying dragons", ["Goldspan Dragon", "Terror of the Peaks"]],
  ["sol ring", ["Sol Ring"]],
];

test("known searches still find their staples", { skip: !built && "site/index/ not built" }, () => {
  for (const [q, want] of QUERIES) {
    const got = top(q);
    for (const card of want) assert.ok(got.includes(card), `"${q}" no longer has ${card} in its first 10: ${got.join(", ")}`);
  }
});

test("the tags the Lands section reads are still in the index, and sort its cards", { skip: !built && "site/index/ not built" }, () => {
  for (const t of LAND_TAGS) assert.ok(index.termIndex.has(t), `${t} is gone from the index; Lands would fail to load`);
  const [ramp, ritual, , , donate] = LAND_TAGS.map(posting);
  const card = name => names.indexOf(name);
  assert.ok(ramp.has(card("Sol Ring")) && !donate.has(card("Sol Ring")));
  assert.ok(ritual.has(card("Dark Ritual")));
  assert.ok(donate.has(card("Path to Exile")), "Path to Exile would count as our fast mana");
});
