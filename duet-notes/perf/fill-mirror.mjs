// Fills the mirror (serve-mirror.mjs) with every term and card chunk file of the index, 8 at a time, for
// tests that read the whole index (tests/index.test.mjs, identity checks over many searches)
import { getJson, BASE } from "./data.mjs";
const meta = await getJson("index/meta.json");
const cols = await getJson("index/columns.json");
const files = [...meta.terms.map((_, i) => `index/t/${i}.json`), ...Array.from({ length: Math.ceil(cols.cmc.length / 64) }, (_, k) => `index/c/${k}.json`),
  "index/names.json", "index/released.json", "index/aliases.json"];
let i = 0, failed = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (i < files.length) { const f = files[i++]; const r = await fetch(BASE + f); if (!r.ok) failed++; await r.arrayBuffer(); }
}));
console.log(`${files.length} files, ${failed} failed`);
