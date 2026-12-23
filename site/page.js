// What every page uses: elements, the site's data files, the address, the visitor's currency
import { detectCurrency, moneyFormatter } from "./currency.js";

export const COLOR_NAMES = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
export const pick = list => list[Math.floor(Math.random() * list.length)];
export const $ = id => document.getElementById(id);
export const params = new URLSearchParams(location.search);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
// A row of buttons, the one picked pressed: options = [[value, label, disabled, tooltip]]; pick(value)
export const chipRow = (box, options, current, pick) => box.replaceChildren(...options.map(([value, label, off, title = ""]) =>
  el("button", { type: "button", ariaPressed: String(value === current), disabled: !!off, title, onclick: () => pick(value) },
    ...[label].flat())));
// A button's label with its count beside it, smaller ("Rising 31")
export const withCount = (label, n) => [label, el("small", { textContent: n.toLocaleString() })];

// The site's own data files carry the deploy's version (deploy.yml puts it on every script's address),
// so a file is fetched once per deploy and then read from the browser's cache on any page, without
// asking the server again; a new deploy's are new addresses, so a stale deck file is never read with
// a fresh card index (which would show the wrong cards). Unversioned (serve.py): checked every time
const VERSION = new URL(import.meta.url).searchParams.get("v");
export async function getJson(url) {
  const own = !/^https?:/.test(url);
  const res = await fetch(own && VERSION ? `${url}?v=${VERSION}` : url, { cache: !own ? "default" : VERSION ? "force-cache" : "no-cache" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  // Deploys gzip the deck files, names unchanged, to fit Pages' 1 GB (deploy.yml); JSON never starts with byte 0x1f
  const bytes = new Uint8Array(await res.arrayBuffer());
  return new Response(bytes[0] === 0x1f ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")) : bytes).json();
}
export const year = days => new Date(Date.UTC(1993, 0, 1) + days * 864e5).getUTCFullYear();
// Colorless excludes every color, so checking it clears and grays out the color pips
export function linkColorless(f) {
  const colorless = f.querySelector('[name="c"][value="C"]');
  const sync = () => {
    for (const pip of f.querySelectorAll('[name="c"]:not([value="C"])')) {
      pip.disabled = colorless.checked;
      if (colorless.checked) pip.checked = false;
    }
  };
  colorless.addEventListener("change", sync);
  sync();
}

// Prices: shown in the visitor's currency (guessed from their browser, changeable, remembered).
// The exchange rate is only fetched once a search needs it.
export const currency = detectCurrency();
export let money = moneyFormatter(currency, currency === "USD" ? 1 : null);
export const setMoney = formatter => { money = formatter; }; // once the rate's in

// index/meta.json: the search's terms, the sets and formats. Like every index file, downloaded only when something needs it
let metaPromise;
export let metaSets;
export function getMeta() {
  metaPromise ??= getJson("index/meta.json").then(meta => {
    metaSets = meta.sets;
    $("updated").textContent = `updated ${new Date(meta.updated).toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" })}`;
    for (const f of meta.formats) $("format").append(el("option", { value: f, textContent: f[0].toUpperCase() + f.slice(1) }));
    $("format").value = params.get("f") ?? "";
    $("sets").append(...meta.sets.map(([code, name]) => el("option", { value: setLabel(code, name) })));
    const chosen = meta.sets.find(([code]) => code === params.get("s"));
    if (chosen) $("set").value = setLabel(...chosen);
    return meta;
  });
  return metaPromise;
}
// The set box shows "Bloomburrow (BLB)"; the URL holds the code. Typing just the name or code works too.
export const setLabel = (code, name) => `${name} (${code.toUpperCase()})`;
export function setCode(text) {
  const t = text.trim().toLowerCase();
  const found = t && (metaSets ?? []).find(([code, name]) => [code, name.toLowerCase(), setLabel(code, name).toLowerCase()].includes(t));
  return found ? found[0] : "";
}
// Scrolls a phone's sideways row (a page's sections, the site's parts) to show the one picked, when it's off the edge
export function intoRow(row, picked) {
  if (picked) row.scrollLeft = Math.max(0, picked.offsetLeft - row.offsetLeft - (row.clientWidth - picked.offsetWidth) / 2);
}

export function setParams(changes) {
  const url = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(changes)) v === null ? url.delete(k) : url.set(k, v);
  history.replaceState(null, "", "?" + url);
}
export const percent1 = x => `${(x * 100).toFixed(1)}%`;
export const percent = x => `${Math.round(x * 100)}%`;
