// Serves a copy of PlainSight for measuring: the code from a folder of your own (site/, or a mockup's
// folder, whose index.html replaces the site's), the data from a local mirror of the live site that's filled
// in the first time a file is asked for, then never fetched again. Text is gzipped as GitHub Pages does,
// so the bytes over the wire are close to the live site's.
//
//   node duet-notes/perf/serve-mirror.mjs [port] [code folder ...]
//
// Code folders are looked in first, in order, then site/, then the mirror (MIRROR, default
// ~/plainsight-mirror). OFFLINE=1 serves only what the mirror already has.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const port = Number(process.argv[2] ?? 8137);
const folders = [...process.argv.slice(3).map(f => path.resolve(f)), path.join(repo, "site")];
const mirror = process.env.MIRROR ?? path.join(os.homedir(), "plainsight-mirror");
const LIVE = "https://grahamirwin.github.io/PlainSight/";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
  ".css": "text/css", ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2", ".webp": "image/webp", ".png": "image/png" };
const TEXT = new Set([".html", ".js", ".mjs", ".json", ".css", ".svg"]);
// Data folders the site builds; anything else is code and comes from the folders above
const DATA = /^(index|decks|prices)\//;
const inflight = new Map();

async function fromMirror(rel) {
  const file = path.join(mirror, rel);
  if (fs.existsSync(file)) return fs.promises.readFile(file);
  if (process.env.OFFLINE) return null;
  if (!inflight.has(rel)) {
    inflight.set(rel, (async () => {
      const res = await fetch(LIVE + rel);
      if (!res.ok) return null;
      const bytes = Buffer.from(await res.arrayBuffer()); // the file as built: decks/ stay gzipped, as deployed
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, bytes);
      return bytes;
    })().finally(() => inflight.delete(rel)));
  }
  return inflight.get(rel);
}

const gzipped = new Map(); // path -> gzip of it, by its modified time
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    if (rel.includes("..")) return res.writeHead(400).end();
    let bytes = null, mtime = 0;
    if (!DATA.test(rel)) {
      for (const f of folders) {
        const file = path.join(f, rel);
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          bytes = await fs.promises.readFile(file);
          mtime = fs.statSync(file).mtimeMs;
          break;
        }
      }
    }
    bytes ??= await fromMirror(rel);
    if (!bytes) return res.writeHead(404).end();
    const ext = path.extname(rel);
    const headers = { "Content-Type": TYPES[ext] ?? "application/octet-stream", "Cache-Control": "max-age=600",
      "Access-Control-Allow-Origin": "*" };
    if (TEXT.has(ext) && /gzip/.test(req.headers["accept-encoding"] ?? "")) {
      const key = rel + ":" + mtime;
      if (!gzipped.has(key)) gzipped.set(key, zlib.gzipSync(bytes, { level: 6 }));
      bytes = gzipped.get(key);
      headers["Content-Encoding"] = "gzip";
    }
    headers["Content-Length"] = bytes.length;
    res.writeHead(200, headers).end(bytes);
  } catch (err) {
    console.error(req.url, err.message);
    res.writeHead(500).end();
  }
}).listen(port, () => console.log(`http://localhost:${port} (code: ${folders.join(", ")}; data: ${mirror})`));
