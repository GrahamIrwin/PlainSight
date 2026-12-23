// What decks have started playing lately: its data and filters, for the Trends page and others
import { decodeTrends } from "./deck.js";
import { getJson, $, el, params, linkColorless, money } from "./page.js";
import { whenShown, index } from "./tiles.js";
import { loadDeckData, commanderNames, tagLabel } from "./decks.js";

export const DEFAULT_DAYS = 30;
const NEW_DAYS = 120; // a card first printed this recently is new
let releasedPromise; // index/released.json: first release, in days since 1993-01-01
export const getReleased = () => (releasedPromise ??= getJson("index/released.json").catch(err => { releasedPromise = null; throw err; }));
// draw(released) once el, which shows new cards, is on screen, so a page fetches those dates only to show them
export const whenNewShown = (el, draw) => whenShown(el, () => getReleased().then(draw, () => {}));
const today = Math.floor((Date.now() - Date.UTC(1993, 0, 1)) / 864e5);
export const isNew = (released, card) => released[card] >= today - NEW_DAYS;

let trendData; // decks/trends.json, with each commander's name and colors
export function loadTrends() {
  trendData ??= Promise.all([loadDeckData(), getJson("decks/trends.json")]).then(([{ names }, data]) => {
    const trends = decodeTrends(data);
    for (const c of trends.commanders) {
      c.name = commanderNames(c.key, names);
      c.identity = c.key.split("-").reduce((m, card) => m | index.columns.identity[card], 0);
    }
    return trends;
  });
  return trendData;
}

// On pages that don't need Trends' data (decks/trends.json, a few hundred KB) but for their filters:
// fetches it into `trends` once the filters are opened (or open already, from the URL), then done()
export function whenFiltering(trends, done) {
  const load = () => loadTrends().then(data => {
    Object.assign(trends, data);
    $("trend-themes").replaceChildren(...data.themes.map(t => el("option", { value: tagLabel(t) })));
    done();
  }).catch(err => console.error(err));
  if ($("trend-filters").open) load();
  else $("trend-filters").addEventListener("toggle", load, { once: true });
}

// The Trends filters, shared with the commander list and the Tournaments tab: restored from the URL, then a function of the
// period that reads them as filterCommanders' options (with how many are active) and puts them in
// the URL after `lead` and `extra`, so a filtered view is a link to share
export function trendFilters(trends, lead) {
  const tform = $("trend-form");
  for (const input of tform.elements) {
    if (input.type === "checkbox") input.checked = params.getAll(input.name).includes(input.value);
    else if (input.name && params.has(input.name)) input.value = params.get(input.name);
  }
  linkColorless(tform);
  $("trend-themes").replaceChildren(...trends.themes.map(t => el("option", { value: tagLabel(t) })));
  $("clear-trend-filters").href = "?" + new URLSearchParams(lead.map(k => [k, ""]));
  tform.addEventListener("submit", e => e.preventDefault());
  $("trend-filters").open = [...new FormData(tform)].some(([, v]) => v);
  return (window, extra = []) => {
    const data = new FormData(tform);
    const colors = data.getAll("c");
    const theme = data.get("theme").trim().toLowerCase();
    const f = {
      window,
      colors: !colors.length ? null : colors.includes("C") ? 0 : colors.reduce((m, c) => m | (1 << "WUBRG".indexOf(c)), 0),
      maxPrice: data.get("budget") ? Math.round((data.get("budget") / (money.rate ?? 1)) * 100) : null,
      themes: theme ? new Set(trends.themes.flatMap((t, i) => (tagLabel(t).toLowerCase().includes(theme) ? [i] : []))) : null,
      brackets: data.getAll("b").map(Number),
      kind: data.get("kind"),
      min: Number(data.get("min")) || 0,
    };
    f.active = (f.colors !== null) + (f.maxPrice !== null) + !!f.themes + !!f.brackets.length + !!f.kind + !!f.min;
    $("trend-filter-count").textContent = f.active;
    $("trend-filter-count").hidden = !f.active;
    const view = new URLSearchParams(location.search).get("view");
    history.replaceState(null, "", "?" + new URLSearchParams([...lead.map(k => [k, ""]), ...extra,
      ...[...data].filter(([, v]) => v), ...(view ? [["view", view]] : [])]));
    return f;
  };
}
