// Medians of profile.mjs's runs, as a Markdown table: node summary.mjs results.json [other.json to compare]
import fs from "node:fs";
const [a, b] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, "utf8")));
const med = xs => { const s = xs.filter(x => x != null).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : null; };
const group = rs => { const g = new Map(); for (const r of rs) { const k = r.net + " " + r.name; g.set(k, [...(g.get(k) ?? []), r]); } return g; };
const row = rs => ({
  usable: med(rs.map(r => r.usable)), req: med(rs.map(r => r.requests.code + r.requests.data)), img: med(rs.map(r => r.requests.images)),
  kb: med(rs.map(r => (r.bytes.code + r.bytes.data) / 1024)), dataKb: med(rs.map(r => r.bytes.data / 1024)), imgKb: med(rs.map(r => r.bytes.images / 1024)),
  task: med(rs.map(r => r.taskMs)), long: med(rs.map(r => r.longMs)), longest: med(rs.map(r => r.longestTask)), blocking: med(rs.map(r => r.blockingMs)),
});
const ga = group(a), gb = b && group(b);
const f = (x, d = 0) => (x == null ? "–" : (x / (d ? 1000 : 1)).toFixed(d ? 1 : 0));
console.log("| network | page | time to usable (s) | own requests | own KB | of it data KB | images (KB) | main thread (ms) | in long tasks | longest task | blocking |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const [k, rs] of ga) {
  const x = row(rs), y = gb?.get(k) && row(gb.get(k));
  const c = (key, d) => (y ? `${f(x[key], d)} → ${f(y[key], d)}` : f(x[key], d));
  const [net, page] = k.split(" ");
  console.log(`| ${net} 4G | ${page} | ${c("usable", 1)} | ${c("req")} | ${c("kb")} | ${c("dataKb")} | ${f(x.img)} (${f(x.imgKb)}) | ${c("task")} | ${c("long")} | ${c("longest")} | ${c("blocking")} |`);
}
