// Reads the site's data files through the mirror (serve-mirror.mjs), as the browser does: gzip unzipped
import zlib from "node:zlib";
export const BASE = process.env.BASE ?? "http://localhost:8137/";
export async function getJson(rel) {
  const res = await fetch(BASE + rel);
  if (!res.ok) throw new Error(`${res.status} ${rel}`);
  let bytes = Buffer.from(await res.arrayBuffer());
  if (bytes[0] === 0x1f) bytes = zlib.gunzipSync(bytes);
  return JSON.parse(bytes.toString("utf8"));
}
