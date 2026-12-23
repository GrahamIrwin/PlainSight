// Checks that the sped-up search.js and deck.js give exactly what main's do, on the live site's data
// (through serve-mirror.mjs): the index's tag words, every random search's ranking, every card name's slug,
// and real commanders' builds, deck groups and packages.
//
//   node duet-notes/perf/same-results.mjs <main's site folder> [commander slugs ...]
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { getJson } from "./data.mjs";

const oldSite = path.resolve(process.argv[2] ?? "/home/claude/main-site/site");
const newSite = path.resolve(new URL("../../site", import.meta.url).pathname);
const load = async (site, f) => import(pathToFileURL(path.join(site, f)).href);
const [oldSearch, newSearch, oldDeck, newDeck] = await Promise.all([load(oldSite, "search.js"), load(newSite, "search.js"),
  load(oldSite, "deck.js"), load(newSite, "deck.js")]);
const same = (label, a, b) => { assert.deepStrictEqual(b, a, label); return 1; };
let checks = 0;

// The index's tag words, and searches
const [meta, columns, names] = await Promise.all([getJson("index/meta.json"), getJson("index/columns.json"), getJson("index/names.json")]);
const oldIndex = oldSearch.buildIndex(meta, columns), newIndex = newSearch.buildIndex(meta, columns);
checks += same("tag variants", oldIndex.tagVariants, newIndex.tagVariants);
checks += same("vocabulary", [...oldIndex.vocab], [...newIndex.vocab]);
checks += same("implied types", oldIndex.implies, newIndex.implies);
checks += same("index keys", Object.keys(oldIndex), Object.keys(newIndex));
const queries = [...new Set([...oldSearch.randomSearches(meta).flat(),
  "cheap green elves that ramp", "punishes non-basic lands", "artifact hate", "instant tutors", "budget board wipe",
  "double the number of tokens", "opponents can't cast spells during my turn", "win the game", "makes flying white creatures",
  "goblins that make treasure", "counterspell under $1", "creatures that untap lands", "nonbasic hate", "steal an opponent's creature"])];
const postingCache = new Map();
const posting = async t => postingCache.get(t) ?? postingCache.set(t, oldSearch.decodePosting(await getJson(`index/t/${t}.json`))).get(t);
let searched = 0;
for (const q of queries) {
  const a = oldSearch.parseQuery(q, oldIndex), b = newSearch.parseQuery(q, newIndex);
  same(`query groups: ${q}`, a, b);
  const terms = oldSearch.termsNeeded(oldIndex, a);
  const postings = new Map(await Promise.all(terms.map(async t => [t, await posting(t)])));
  same(`ranking: ${q}`, oldSearch.search(oldIndex, a, postings, {}), newSearch.search(newIndex, b, postings, {}));
  searched++;
}
checks += searched;
console.log(`${searched} searches rank the same`);

// Slugs: every name's, through the finder's table (after a few lookups) and its first lookups (a new finder each)
const table = oldDeck.slugTable(names);
const finder = newDeck.slugFinder(names);
let slugged = 0;
for (const [slug, card] of table) { assert.equal(finder.get(slug), card, slug); slugged++; }
for (const slug of ["no-such-card", "", "sol-ring", "kinnan-bonder-prodigy", ...[...table.keys()].filter((_, i) => i % 97 === 0)]) {
  assert.equal(newDeck.slugFinder(names).get(slug), table.get(slug), `first lookup of ${slug}`);
  slugged++;
}
checks += slugged;
console.log(`${slugged} slugs find the same card`);

// Commanders: builds, deck groups and packages, as the commander page works them out
const commanders = process.argv.slice(3).length ? process.argv.slice(3)
  : ["kinnan-bonder-prodigy", "derevi-empyrial-tactician", "atraxa-praetors-voice", "thrasios-triton-hero_tymna-the-weaver",
    "edgar-markov", "teysa-karlov", "ojer-axonil-deepest-might"];
const decks = await getJson("decks/index.json");
for (const slug of commanders) {
  const key = oldDeck.keyFromParam(slug, table);
  assert.equal(newDeck.keyFromParam(slug, finder), key, `key of ${slug}`);
  const raw = await getJson(`decks/${key}.json`);
  const [a, b] = [oldDeck.decodeShard(raw), newDeck.decodeShard(raw)];
  const landsIn = shard => new Set(shard.cards.flatMap((c, p) => (columns.types[c] & (1 << meta.types.indexOf("Land")) ? [p] : [])));
  const lands = landsIn(a);
  const buildsA = oldDeck.findBuilds(a, { ignore: lands }), buildsB = newDeck.findBuilds(b, { ignore: lands });
  same(`builds of ${slug}`, buildsA, buildsB);
  const gc = new Set(meta.game_changers ?? []);
  const groupsA = oldDeck.packageGroups(a, buildsA, { lands, gameChangers: gc });
  const groupsB = newDeck.packageGroups(b, buildsB, { lands, gameChangers: gc });
  same(`deck groups of ${slug}`, groupsA, groupsB);
  const staples = new Set((decks.staples ?? []).map(c => a.position.get(c)));
  same(`packages of ${slug}`, oldDeck.findPackages(a, { lands, staples, groups: groupsA }), newDeck.findPackages(b, { lands, staples, groups: groupsB }));
  checks += 4;
  // And as deck-worker.js works them out, from a shard handed over to it
  if (newDeck.DECK_WORK) {
    const handed = () => newDeck.unpackShard(structuredClone(newDeck.packShard(b)));
    same(`the worker's builds of ${slug}`, buildsA, newDeck.DECK_WORK.builds(handed(), { lands }));
    const found = oldDeck.findPackages(a, { lands, staples, groups: groupsA });
    same(`the worker's packages of ${slug}`, found, newDeck.DECK_WORK.packages(handed(), { lands, staples, gameChangers: gc }));
    same(`the worker's packages of ${slug}, its builds known`, found,
      newDeck.DECK_WORK.packages(handed(), { lands, staples, gameChangers: gc, builds: buildsA }));
    checks += 3;
  }
  console.log(`${slug}: ${a.decks.length} decks, ${buildsA.length} builds, the same builds, groups and packages`);
}
console.log(`All ${checks.toLocaleString()} checks the same.`);
