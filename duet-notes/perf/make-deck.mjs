// Writes a real public deck of a commander as a plain decklist (for the profiler's pasted deck)
//   node duet-notes/perf/make-deck.mjs <commander slug> <deck number> > out.txt
import { getJson } from "./data.mjs";
import { decodeShard, slugTable, keyFromParam } from "../../site/deck.js";
const [slug, n = "0"] = process.argv.slice(2);
const names = await getJson("index/names.json");
const key = keyFromParam(slug, slugTable(names));
const shard = decodeShard(await getJson(`decks/${key}.json`));
const deck = shard.decks[Number(n)];
const lines = [...key.split("-").map(c => `1 ${names[c]} *CMDR*`), ...[...deck.cards].map(p => `1 ${names[shard.cards[p]]}`)];
const basics = 99 - deck.cards.length - (key.split("-").length - 1);
console.log(lines.join("\n") + `\n${Math.floor(basics / 3)} Forest\n${Math.floor(basics / 3)} Island\n${basics - 2 * Math.floor(basics / 3)} Plains`);
console.error(`${names[key]}: ${deck.name}, ${deck.cards.length} cards`);
