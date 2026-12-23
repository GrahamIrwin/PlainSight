import {
  parseQuery, buildIndex, search, nameSearch, mainTerms, termsNeeded, decodePosting, parsePrice,
  isBudget, BUDGET_USD, SORTS, sortResults, randomSearches, filterFn,
} from "./search.js";
import { CURRENCIES, detectCurrency, usdRate, moneyFormatter } from "./currency.js";
import {
  nameLookup, parseDecklist, decodeShard, similarDecks, foldCopies, recommend, closestCommanders,
  spendOn, pairCuts, MAX_SWAPS, DECK_WORK, packShard, playCounts, distinctive, averageDeck, playedDifferently, buildName, buildTags, comboDecks, groupCombos, comboPrimer,
  decodeTrends, withCards, filterCommanders, trendingCommanders, trendingCards, commandersPlaying, risingCards, trendingCombos,
  cardResults, packageResults, MIN_RESULT_DECKS, finishesWith, playedMoreWith, winsMoreWith, synergyGraph, packageMap, packageGraph, playRateByMonth, resultsByMonth, winTies,
  pairCounts, tournamentCommanders, landAdvice, medianLands, LAND_TAGS, slugOf, slugFinder, cardFromParam, keyParam, keyFromParam,
  bracketCheck, givenBrackets, BRACKET_NAMES, FAST_MANA_CHANGERS, BRACKET_LIMITS, MAX_BUILDS, DECKS_PER_BUILD,
} from "./deck.js";

const PAGE_SIZE = 30;
const CHUNK = 64; // cards per index/c/<chunk>.json (CHUNK in build_index.py)
const COLOR_NAMES = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
// Searches that show off what the engine understands; the search box placeholder picks from these
const EXAMPLES = [
  "makes flying white creatures", "punishes non-basic lands", "artifact hate", "instant tutors",
  "budget board wipe", "double the number of tokens", "punish opponents for drawing cards",
  "opponents can't cast spells during my turn", "win the game", "discard my hand and draw seven",
  "cheap green elves that ramp", "steal an opponent's creature", "graveyard hate", "lifelink angels",
  "extra turns", "mana rocks", "copy a spell", "sacrifice outlet", "flying dragons", "blink creatures",
  "counterspell under $1", "creatures that untap lands", "reanimate creatures", "extra combat",
  "goblins that make treasure", "fog effects", "tap down creatures", "land destruction",
];
const pick = list => list[Math.floor(Math.random() * list.length)];
const $ = id => document.getElementById(id);
const form = $("search");
const params = new URLSearchParams(location.search);
const deckMode = params.has("deck");
const commanderKey = params.get("commander");
const cardKey = params.get("card"); // a card's page: the commanders whose decks play it
const commandersMode = params.has("commanders") || commanderKey !== null || cardKey !== null;
const trendsMode = params.has("trends");
const tournamentsMode = params.has("tournaments");
const pricesMode = params.has("prices");
const otherMode = deckMode || commandersMode || trendsMode || tournamentsMode || pricesMode;
const searching = !otherMode && [...params.keys()].some(k => k !== "sort" && k !== "search");
// The landing page: the site's own address, nothing after it (the search's empty page is ?search)
const landing = !otherMode && !searching && !params.has("search");

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
// A row of buttons, the one picked pressed: options = [[value, label, disabled, tooltip]]; pick(value)
const chipRow = (box, options, current, pick) => box.replaceChildren(...options.map(([value, label, off, title = ""]) =>
  el("button", { type: "button", ariaPressed: String(value === current), disabled: !!off, title, onclick: () => pick(value) },
    ...[label].flat())));
// A button's label with its count beside it, smaller ("Rising 31")
const withCount = (label, n) => [label, el("small", { textContent: n.toLocaleString() })];

// The site's own data files carry the deploy's version (deploy.yml puts it on this script's address),
// so a file is fetched once per deploy and then read from the browser's cache on any page, without
// asking the server again; a new deploy's are new addresses, so a stale deck file is never read with
// a fresh card index (which would show the wrong cards). Unversioned (serve.py): checked every time
const VERSION = new URL(import.meta.url).searchParams.get("v");
// Other names cards are printed under ([[name, card]]); none if the file's missing
let aliasData;
const getAliases = () => (aliasData ??= getJson("index/aliases.json").catch(() => []));
async function getJson(url) {
  const own = !/^https?:/.test(url);
  const res = await fetch(own && VERSION ? `${url}?v=${VERSION}` : url, { cache: !own ? "default" : VERSION ? "force-cache" : "no-cache" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  // Deploys gzip the deck files, names unchanged, to fit Pages' 1 GB (deploy.yml); JSON never starts with byte 0x1f
  const bytes = new Uint8Array(await res.arrayBuffer());
  return new Response(bytes[0] === 0x1f ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")) : bytes).json();
}

const imageUrl = (id, face = "front") => `https://cards.scryfall.io/normal/${face}/${id[0]}/${id[1]}/${id}.jpg`;
const year = days => new Date(Date.UTC(1993, 0, 1) + days * 864e5).getUTCFullYear();

// Readable, lowercase labels for terms: "tag:hate-nonbasic-land" -> "hate nonbasic land"
function featureLabel(f) {
  if (f.startsWith("CMC_")) return `mana value ${f.slice(4).replace("_plus", "+")}`;
  if (f.startsWith("tag:")) return f.slice(4).replaceAll("-", " ");
  if (f.startsWith("token:")) return `makes ${(COLOR_NAMES[f.slice(6)] ?? f.slice(6)).toLowerCase()} tokens`;
  return (COLOR_NAMES[f] ?? f).toLowerCase();
}

// === The form: the URL holds the search, so every search is a shareable link and Back works ===
for (const input of form.elements) {
  if (input.type === "checkbox") input.checked = params.getAll(input.name).includes(input.value);
  else if (input.name && params.has(input.name)) input.value = params.get(input.name);
}
// Colorless excludes every color, so checking it clears and grays out the color pips
function linkColorless(f) {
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
linkColorless(form);
form.addEventListener("submit", e => {
  e.preventDefault();
  if (metaSets) $("set-code").value = setCode($("set").value);
  const next = new URLSearchParams([...new FormData(form)].filter(([, v]) => v));
  if (params.get("sort")) next.set("sort", params.get("sort"));
  if (![...next.keys()].length) next.set("search", ""); // nothing to search for: the search's page, not the landing page
  location.search = next;
});

$("q").placeholder = `Describe a card, e.g. ${pick(EXAMPLES)}`;
// "Random search": any term the search knows, among ~2,000 (see randomSearches in search.js)
$("random").onclick = async () => {
  const choices = randomSearches(await getMeta()).filter(names => !names.includes(params.get("q")));
  location.search = new URLSearchParams({ q: pick(pick(choices)) });
};

// "/" jumps to the search box
document.addEventListener("keydown", e => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || document.querySelector("dialog[open]")) return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
  e.preventDefault();
  $("q").focus();
});

const activeFilters = params.getAll("c").length + params.getAll("t").length
  + ["min", "max", "price", "f", "s"].filter(k => params.get(k)).length;
if (activeFilters) {
  $("filter-count").textContent = activeFilters;
  $("filter-count").hidden = false;
  $("filters").open = true;
}
$("clear-filters").href = "?" + new URLSearchParams(params.get("q") ? { q: params.get("q") } : { search: "" });

const themeToggle = $("theme-toggle");
const showThemeLabel = () =>
  (themeToggle.textContent = document.documentElement.dataset.theme === "dark" ? "☀ Light" : "☾ Dark");
themeToggle.onclick = () => {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("theme", theme); } catch {}
  showThemeLabel();
};
showThemeLabel();

// Prices: shown in the visitor's currency (guessed from their browser, changeable, remembered).
// The exchange rate is only fetched once a search needs it.
const currency = detectCurrency();
let money = moneyFormatter(currency, currency === "USD" ? 1 : null);
$("currency").append(...CURRENCIES.map(c => el("option", { value: c, textContent: c })));
$("currency").value = currency;
$("currency").onchange = () => {
  try { localStorage.setItem("currency", $("currency").value); } catch {}
  location.reload();
};
$("money").dataset.symbol = money.symbol;
$("budget-money").dataset.symbol = money.symbol;
if (currency !== "USD") {
  $("price-label").textContent = `Max price (${currency})`;
  $("budget-label").textContent = `Max deck price (${currency})`;
}

// === Index files: each is downloaded only when something needs it (see build_index.py) ===
let metaPromise, metaSets;
function getMeta() {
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
const setLabel = (code, name) => `${name} (${code.toUpperCase()})`;
function setCode(text) {
  const t = text.trim().toLowerCase();
  const found = t && (metaSets ?? []).find(([code, name]) => [code, name.toLowerCase(), setLabel(code, name).toLowerCase()].includes(t));
  return found ? found[0] : "";
}
$("filters").addEventListener("toggle", () => $("filters").open && getMeta());

// === Search ===
const message = text => {
  $("message").textContent = text;
  $("message").hidden = !text;
};
$("intro").hidden = searching || landing || otherMode;
$("landing").hidden = !landing;
document.body.classList.toggle("landing-page", landing);
$("results").hidden = !searching;
form.hidden = landing || otherMode;
$("deck-view").hidden = !deckMode;
$("commander-view").hidden = !commandersMode;
$("trends-view").hidden = !trendsMode;
$("tournaments-view").hidden = !tournamentsMode;
$("prices-view").hidden = !pricesMode;
if (!landing) {
  const here = $(deckMode ? "mode-deck" : commandersMode ? "mode-commanders" : trendsMode ? "mode-trends"
    : tournamentsMode ? "mode-tournaments" : pricesMode ? "mode-prices" : "mode-cards");
  here.setAttribute("aria-current", "page");
  intoRow(here.parentElement, here);
  // The tab's title: the search, or the part of the site, until a commander's, card's or pilot's page has its name
  document.title = `${searching && params.get("q") ? `“${params.get("q")}”` : here.textContent} · PlainSight`;
}

let index;
let results = [];
let sorted = [];
let sort = SORTS[params.get("sort")] ? params.get("sort") : "match";
const sortData = {};

async function runSearch() {
  const query = params.get("q") ?? "";
  const num = k => (params.get(k) ? Number(params.get(k)) : null);
  // Price limits are typed in the visitor's currency; cards are filtered on US dollars
  const limit = num("price") ?? parsePrice(query);
  const filters = {
    colors: params.getAll("c"), types: params.getAll("t"), format: params.get("f") ?? "",
    min: num("min"), max: num("max"),
    maxPrice: limit !== null ? limit / (money.rate ?? 1) : isBudget(query) ? BUDGET_USD : null,
  };
  const set = index.sets.findIndex(([code]) => code === params.get("s"));
  if (set >= 0) filters.printedIn = new Set(decodePosting(await getJson(`index/s/${set}.json`)));
  // A name a card is printed under (Glittering Caves of Aglarond: Gemstone Caverns) is that card,
  // though its words would read as a search ("cave")
  const q = query.trim().toLowerCase();
  const printedAs = q ? (await getAliases()).filter(([name]) => name.toLowerCase() === q).map(([, card]) => card) : [];
  const groups = printedAs.length ? [] : parseQuery(query, index);
  if (printedAs.length) {
    results = nameSearch(index, [], query, filters, (await getAliases()).filter(([, card]) => printedAs.includes(card)));
  } else if (groups.length) {
    const postings = await Promise.all(termsNeeded(index, groups).map(async t => [t, decodePosting(await getJson(`index/t/${t}.json`))]));
    results = search(index, groups, new Map(postings), filters);
  } else if (query.trim() && filters.maxPrice === null) {
    results = nameSearch(index, await getJson("index/names.json"), query, filters, await getAliases());
  } else {
    results = search(index, [], new Map(), filters); // filters only
  }

  // A keyword and a tag can share a name ("metalcraft"), so show each label once
  const chips = [...new Set(mainTerms(groups).map(featureLabel))];
  if (filters.maxPrice !== null) chips.push(`under ${money.formatUsd(filters.maxPrice)}`);
  if (chips.length) {
    $("recognized").replaceChildren(el("span", { className: "label", textContent: "Matched" }),
      ...chips.map(c => el("span", { className: "term-chip", textContent: c })));
  } else if (query) {
    $("recognized").replaceChildren(el("span", { className: "muted", textContent: printedAs.length ? `Printed as “${query}”` : `Cards named “${query}”` }));
  }

  $("sort").replaceChildren(...Object.entries(SORTS).map(([value, label]) => el("option", { value, textContent: label })));
  $("sort").value = sort;
  await render();
}

$("sort").onchange = async () => {
  sort = $("sort").value;
  const next = new URLSearchParams(location.search);
  if (sort === "match") next.delete("sort");
  else next.set("sort", sort);
  history.replaceState(null, "", "?" + next);
  await render();
};

async function render() {
  if (sort === "newest" || sort === "oldest") sortData.released ??= await getJson("index/released.json");
  if (sort === "name") sortData.names ??= await getJson("index/names.json");
  sorted = sortResults(results, sort, index, sortData);
  $("count").textContent = sorted.length < results.length
    ? `${sorted.length.toLocaleString()} closest of ${results.length.toLocaleString()} matches`
    : `${sorted.length.toLocaleString()} ${sorted.length === 1 ? "card" : "cards"}`;
  message(sorted.length ? "" : "No cards match that. Try fewer filters, or describe it another way.");
  $("gallery").replaceChildren();
  shown = 0;
  await showMore();
}

// Card names and Scryfall ids come in chunks of CHUNK cards, fetched as results are shown
const chunks = new Map();
async function cardInfo(card) {
  const k = Math.floor(card / CHUNK);
  if (!chunks.has(k)) {
    chunks.set(k, getJson(`index/c/${k}.json`).catch(err => {
      chunks.delete(k); // a failed fetch is tried again next time, not kept
      throw err;
    }));
  }
  const [name, id, back] = (await chunks.get(k))[card % CHUNK];
  return { name, id, back: !!back };
}

// Turns a card's image over to src: edge-on, the other face in, and back (the face loaded first, so
// it never turns to a blank). `rotate` rather than `transform`, which the hover lift is using
async function turnOver(img, src) {
  const next = new Image();
  next.src = src;
  await next.decode().catch(() => {});
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    img.src = src;
    return;
  }
  const art = img.parentElement;
  await art.animate([{ rotate: "y 0deg" }, { rotate: "y 90deg" }], { duration: 140, easing: "ease-in" }).finished;
  img.src = src;
  art.animate([{ rotate: "y -90deg" }, { rotate: "y 0deg" }], { duration: 160, easing: "ease-out" });
}

// A double-faced card's tile, with a button over the top right of its art that turns it over
// (beside the tile, not in it: a button can't hold another)
function withFlip(tile, img, { id, back }) {
  if (!back) return tile;
  let face = "front";
  const flip = el("button", { type: "button", className: "flip", ariaLabel: "Flip card", title: "Flip card", textContent: "↻" });
  flip.onclick = () => {
    face = face === "front" ? "back" : "front";
    turnOver(img, imageUrl(id, face));
    flip.ariaPressed = String(face === "back");
  };
  return el("div", { className: "flip-wrap" }, tile, flip);
}

// A card's image, loaded once near the screen, its placeholder shimmering only while on screen: a
// shimmer apiece on a page of tiles costs a phone a style update every frame, and offscreen ones
// aren't loading anyway
const onScreen = new IntersectionObserver(entries => {
  for (const e of entries) e.target.parentElement?.classList.toggle("near", e.isIntersecting);
});
function cardImg(alt) {
  const img = el("img", { alt, loading: "lazy", decoding: "async" });
  img.onload = () => {
    img.classList.add("loaded");
    onScreen.unobserve(img);
  };
  onScreen.observe(img);
  return img;
}

// draw() now if el is showing, else the first time it shows (its section picked), the last asked
// for: a gallery in a hidden section doesn't look up or draw its cards until then
const waiting = new Map();
const showing = new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (!target.getClientRects().length || !waiting.has(target)) continue;
    const draw = waiting.get(target);
    waiting.delete(target);
    showing.unobserve(target);
    draw();
  }
});
function whenShown(el, draw) {
  if (el.getClientRects().length) return draw();
  waiting.set(el, draw);
  showing.observe(el);
}

// A card in a results gallery: image, name, price, a detail line and an optional bar (0 to 1)
// extra: a tone for the detail ("up" or "down"), faint (too little to go on), a note under it,
// a printing's own price (US cents) in place of the card's cheapest, and whether it's the foil
function cardTile(card, info, detail, bar, i, { tone, faint, note, price: own, foil: isFoil } = {}) {
  const { name, id } = info;
  const price = own ?? index.columns.price[card];
  const img = cardImg(name);
  img.src = imageUrl(id);
  const tile = el("button", { className: "card", type: "button", onclick: () => openCard(id, card, isFoil) },
    el("span", { className: "card-art" + (isFoil ? " foil-shimmer" : "") }, img),
    el("span", { className: "card-name", textContent: name }),
    el("span", { className: "card-meta" },
      el("span", { textContent: price >= 0 ? money.formatUsd(price / 100) : "No price" }),
      el("span", { textContent: detail, className: [tone, faint && "faint"].filter(Boolean).join(" ") })));
  if (note) tile.append(el("span", { className: "card-note", textContent: note }));
  tile.title = name;
  if (bar != null) tile.append(el("span", { className: "match-bar" }, el("span", { style: `width:${bar * 100}%` })));
  tile.style.setProperty("--i", i);
  return withFlip(tile, img, info);
}

let shown = 0;
let loading = false;
async function showMore() {
  if (loading || shown >= sorted.length) return;
  loading = true;
  const list = sorted;
  const page = list.slice(shown, shown + PAGE_SIZE);
  const infos = await Promise.all(page.map(r => cardInfo(r.card)));
  if (list !== sorted) { // re-sorted while loading: start over with the new order
    loading = false;
    return showMore();
  }
  page.forEach(({ card, score }, i) => {
    const detail = sortData.released && (sort === "newest" || sort === "oldest") ? String(year(sortData.released[card]))
      : score !== null ? `${Math.round(score * 100)}% match` : "";
    $("gallery").append(cardTile(card, infos[i], detail, score !== null && sort === "match" ? score : null, i));
  });
  shown += page.length;
  $("more").hidden = shown >= sorted.length;
  loading = false;
}
$("more").onclick = showMore;
// More results load as you scroll near the end
new IntersectionObserver(entries => entries[0].isIntersecting && showMore(), { rootMargin: "800px" })
  .observe($("sentinel"));

// === Browse all search terms ===
function termLink(term) {
  if (term.startsWith("CMC_")) {
    const mv = term.slice(4).replace("_plus", "");
    return `?min=${mv}` + (term.endsWith("_plus") ? "" : `&max=${mv}`);
  }
  // Tags, tokens and colors are searched by their readable label ("hate nonbasic land", "white")
  const q = /^(tag|token):/.test(term) || COLOR_NAMES[term] ? featureLabel(term) : term;
  return "?" + new URLSearchParams({ q });
}

$("browse-terms").onclick = async () => {
  $("terms").showModal();
  if ($("term-list").childElementCount) return;
  const meta = await getMeta();
  for (const [category, ids] of meta.categories) {
    const items = ids.map(i => {
      const term = meta.terms[i];
      const label = featureLabel(term);
      const aliases = meta.tag_names?.[term] ?? [];
      const a = el("a", { className: "term", href: termLink(term), title: aliases.join(", ") },
        label, el("small", { textContent: meta.counts[i].toLocaleString() }));
      a.dataset.search = [label, ...aliases].join(" ").toLowerCase();
      return a;
    });
    $("term-list").append(el("details", { open: ids.length <= 60 },
      el("summary", {}, category, el("small", { textContent: ids.length.toLocaleString() })),
      el("div", { className: "term-items" }, ...items)));
  }
};
$("term-filter").oninput = e => {
  const q = e.target.value.trim().toLowerCase();
  for (const a of $("term-list").querySelectorAll(".term")) a.hidden = q !== "" && !a.dataset.search.includes(q);
  for (const d of $("term-list").children) {
    d.hidden = q !== "" && !d.querySelector(".term:not([hidden])");
    d.open = q !== "" || d.querySelectorAll(".term").length <= 60;
  }
};

// Clicking the dimmed area outside a dialog closes it
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
}

// === Card details (fetched from Scryfall on click) ===
const modal = $("modal");
const foil = $("foil");
let current = null;
foil.onchange = updatePrice;

let deckIndex; // decks/index.json
const getDeckIndex = () => (deckIndex ??= getJson("decks/index.json").catch(err => { deckIndex = null; throw err; }));
let cardNames; // index/names.json
let columnsData; // index/columns.json, which the Prices page and the deck pages both use
const getColumns = () => (columnsData ??= getJson("index/columns.json").catch(err => { columnsData = null; throw err; }));
// Links name cards (deck.js: slugOf), as a card's number changes from deploy to deploy: once the names are in,
// they're what links are written with, and how a link's names are read back
let linkNames = null, slugs = new Map();
let namesIn = false; // every card's name is in linkNames, not only the commanders'
const getNames = () => (cardNames ??= getJson("index/names.json").then(names => {
  // The commanders' names were in first (getLeaders): the same array, filled in, so what has it has every name
  linkNames = linkNames ? Object.assign(linkNames, names) : names;
  namesIn = true;
  slugs = slugFinder(linkNames); // as slugTable(names), looked up as needed
  return linkNames;
}).catch(err => { cardNames = null; throw err; }));
// Just the commanders' names (decks/leaders.json, under a fifth of the size), enough to read a commander's
// address and start its page
const getLeaders = () => getJson("decks/leaders.json").then(({ cards, names }) => {
  if (linkNames) return;
  linkNames = [];
  let card = 0;
  cards.forEach((gap, i) => (linkNames[card += gap] = names[i]));
  slugs = new Map(linkNames.flatMap((name, c) => [[slugOf(name), c]]));
});
const cardParam = (card, name = linkNames?.[card]) => (name ? slugOf(name) : String(card));
const commanderParam = key => (linkNames ? keyParam(key, linkNames) : key);
const commanderPages = () => getDeckIndex().then(d => new Set(d.commanders.map(c => c[0]))); // the commanders with a page
// A card's commanders in tournaments (its results/card-commanders/ row, for tournamentCommanders), on its
// page in tournament decks: sorted by play rate or win rate
const tournamentRow = card => getJson(`decks/results/card-commanders/${Math.floor(card / CARD_BLOCK)}.json`)
  .then(rows => rows[card % CARD_BLOCK] ?? [], () => []);
const TOURNAMENT_SORTS = [["play", "Play rate"], ["win", "Win rate"]];
const tournamentCardLink = (card, sort, name) => "?" + new URLSearchParams({ card: cardParam(card, name), decks: "tournament", ...(sort === "win" && { sort }) });
const playingParts = c => [`${percent(c.share)} play it (${c.decks.toLocaleString()} of ${c.of.toLocaleString()} decks)`, `${percent1(c.rate)} win rate`];
const playingLede = (n, days) => `${n === 1 ? "The commander" : `The ${n.toLocaleString()} commanders`} whose tournament decks `
  + `played it in the last ${periodName(days)}. Faded: under ${MIN_RESULT_DECKS} decks with it, too few to go on.`;
let actionsFor;
async function showCardActions(card) {
  actionsFor = card;
  $("card-actions").hidden = card === undefined;
  $("as-commander").hidden = true;
  $("in-tournaments").hidden = true; // until showCardResults finds its tournament decks
  if (card === undefined) return;
  const name = linkNames?.[card] ?? (await cardInfo(card).catch(() => null))?.name;
  if (actionsFor !== card) return;
  $("in-decks").href = "?" + new URLSearchParams({ card: cardParam(card, name) });
  $("in-tournaments").href = tournamentCardLink(card, undefined, name);
  // A commander page for it alone, or else for the partners it's played with most
  const { commanders } = await getDeckIndex().catch(() => ({ commanders: [] }));
  const key = commanders.find(([k]) => k === String(card))?.[0] ?? commanders.find(([k]) => k.split("-").includes(String(card)))?.[0];
  if (key && actionsFor === card) {
    const leads = Object.fromEntries(await Promise.all(key.split("-").map(async c => [c, linkNames?.[c] ?? (await cardInfo(Number(c))).name])));
    if (actionsFor !== card) return;
    $("as-commander").href = "?" + new URLSearchParams({ commander: keyParam(key, leads) });
    $("as-commander").hidden = false;
  }
}

// In a card's details: how its decks did in tournaments, across commanders (the last year) and
// with the commander whose page or deck this is (that page's period)
async function showCardResults(card) {
  const box = $("card-results");
  box.hidden = true;
  box.replaceChildren();
  if (card === undefined) return;
  const lines = [];
  const here = tournament?.byCard.get(card);
  if (here) {
    lines.push(el("p", {}, el("strong", { className: here.lift > 0 ? "up" : "down", textContent: points(here.lift) }),
      ` with ${tournament.lead} in the last ${tournament.period}. ${here.story}`));
  }
  const [all, pairs] = await Promise.all([getResultsIndex(), tournamentRow(card)]);
  if (actionsFor !== card) return; // another card was opened meanwhile
  const i = all ? all.cards.indexOf(card) : -1;
  if (i >= 0) {
    const w = Math.max(0, all.windows.indexOf(365)); // the last year's: recent enough to go on
    const [decks, commanders, lift, evidence] = all.stats[i].slice(4 * w, 4 * w + 4);
    const fieldDecks = all.field[w][0];
    lines.push(el("p", {}, `In the last ${periodName(all.windows[w])}, ${percent1(decks / fieldDecks)} of ${fieldDecks.toLocaleString()} tournament decks play it (${decks.toLocaleString()} ${decks === 1 ? "deck" : "decks"}). `
      + (!commanders ? "Too few of any one commander's decks play it to compare."
        : Math.abs(evidence) < SIGNAL * 100 ? `No clear difference yet between decks with it and without it, within ${theCommanders(commanders)}.`
          : `Within ${theCommanders(commanders)}, decks with it had a win rate ${Math.abs(lift / 100).toFixed(1)} pts ${lift > 0 ? "higher" : "lower"} than decks without it.`),
      " ", el("a", { href: "?tournaments", textContent: "Tournaments →" })));
  }
  $("in-tournaments").hidden = !pairs.length; // its page in tournament decks, once some commander's have played it
  if (!lines.length) return;
  box.replaceChildren(el("span", { className: "label", textContent: "In cEDH tournaments" }), ...lines);
  box.hidden = false;
}

// In a card's details on a commander's page: that commander's decks with it over time, the cards they
// play more with it, the cards its tournament decks win more with (the results' period), and a graph of those
let cardContext = null; // the commander page's {key, lead, shard, names, results (has tournament results)}
const PAGE_WITH = 5;
const FEW_MONTH_DECKS = 20; // a month with fewer decks is drawn faded (tournament decks: MIN_RESULT_DECKS)
const frontName = name => name.split(" // ")[0];
const openByNumber = card => cardInfo(card).then(info => openCard(info.id, card));
function withRows(list, more, rows) {
  let shown = 0;
  more.onclick = () => {
    const page = shown ? 2 * PAGE_WITH : PAGE_WITH;
    list.append(...rows.slice(shown, shown + page));
    shown += page;
    more.hidden = shown >= rows.length;
  };
  list.replaceChildren();
  more.onclick();
}
let withTab = "details"; // the tab last picked, kept from card to card
// A chart over time (a card's, or a package's: name, "all of A + B"), in the boxes named <prefix>-kinds,
// -legend, -chart and -chart-note: the play rate by month (byMonth, playRateByMonth's) or, with tournament
// results (months, resultsByMonth's), its decks' win rate; kind, the one shown ("play" or "wins"), and
// pick(kind) to show another
function overTime(prefix, { name, lead, shard, byMonth, months }, kind, pick) {
  const box = part => $(`${prefix}-${part}`);
  const kinds = [["play", "Play rate"], ...(months.some(r => r.decks) ? [["wins", "Tournament win rate"]] : [])];
  if (!kinds.some(([k]) => k === kind)) kind = "play";
  chipRow(box("kinds"), kinds, kind, pick);
  box("kinds").hidden = kinds.length < 2;
  box("legend").hidden = kind !== "wins";
  if (kind === "play") {
    const every = (shard.months?.[1] ?? []).reduce((k, c) => k + c, 0) > shard.decks.length;
    box("chart-note").textContent = `The share of ${lead} decks made each month that play ${name}, from ${every ? "the newest" : "all"} `
      + `${shard.decks.length.toLocaleString()} decks. Faded: under ${FEW_MONTH_DECKS} decks that month.`;
    monthChart(box("chart"), byMonth, {
      label: `${name} play rate by month`, percent: true,
      value: r => (r.decks ? r.playing / r.decks : null), few: r => r.decks < FEW_MONTH_DECKS,
      tip: r => `${monthName(r.month)}: ${r.decks ? `${percent(r.playing / r.decks)} of ${decksText(r.decks)}` : "no decks"}`,
    });
  } else {
    box("legend").replaceChildren(el("span", { textContent: `Decks with ${name}` }),
      el("span", { className: "other", textContent: `All ${lead} decks` }));
    box("chart-note").textContent = `Share of games won by ${lead} tournament decks each month. Faded: under `
      + `${MIN_RESULT_DECKS} decks with ${name} that month.`;
    monthChart(box("chart"), months, {
      label: `${name} tournament win rate by month`, percent: true,
      value: r => (r.games ? r.wins / r.games : null), other: r => (r.allGames ? r.allWins / r.allGames : null),
      few: r => r.decks < MIN_RESULT_DECKS,
      tip: r => `${monthName(r.month)}: ${r.games ? `${percent(r.wins / r.games)} of ${r.games.toLocaleString()} games (${decksText(r.decks)})` : "no decks"}`
        + (r.allGames ? ` · all decks ${percent(r.allWins / r.allGames)}` : ""),
    });
  }
}
// Just the card's details, no tabs (opened anywhere but a commander page, or nothing more to show)
function plainCard() {
  modal.classList.remove("wide");
  $("with-tabs").hidden = true;
  for (const e of modal.querySelectorAll("[data-with]")) e.hidden = e.dataset.with !== "details";
}
async function showCardWith(card) {
  plainCard();
  const ctx = cardContext;
  if (!ctx || card === undefined || !ctx.shard.position.has(card)) return;
  if (!namesIn && (!await getNames().catch(() => null) || openedCard !== card)) return;
  const { shard, names, lead } = ctx;
  const name = frontName(names[card]);
  const decksWith = shard.plays[shard.position.get(card)];
  // From the first month with enough decks to go on: the few before it are mostly noise
  const byMonth = playRateByMonth(shard, card);
  byMonth.splice(0, Math.max(0, byMonth.findIndex(r => r.decks >= FEW_MONTH_DECKS)));
  const nameButton = c => el("button", { type: "button", className: "term", textContent: frontName(names[c]), title: names[c],
    onclick: () => openByNumber(c) });

  const played = playedMoreWith(shard, card);
  $("played-with-lede").textContent = `The share of all ${shard.decks.length.toLocaleString()} ${lead} decks that play each card, `
    + `then of the ${decksText(decksWith)} with ${name}.`;
  withRows($("played-with"), $("more-played-with"), played.map(x => el("li", {}, nameButton(x.card),
    el("small", { textContent: `${percent(x.base)} → ${percent(x.with)} of decks · ${decksText(x.decksWith)}` }))));

  // Over time: its play rate, and with tournament results, its decks' win rate
  let lists = null, months = [], wins = [], finishes = [], kind = "play";
  const drawTime = () => overTime("with", { name, lead, shard, byMonth, months }, kind, k => { kind = k; drawTime(); });

  const w = tournament?.w;
  // On a phone, fewer cards around it, so their names have room
  const graphOf = () => synergyGraph(shard, lists, card, w ?? 0,
    { aspect: graphAspect($("modal")), ...($("modal").clientWidth < 560 && { n: 8 }) });
  let graph = graphOf();
  // The tabs with something in them; the one picked last, or the first. Charts are drawn once they're
  // showing, at the size they're shown at
  const tabs = () => {
    const views = [
      ["details", "Card"],
      graph.nodes.length >= 3 && ["synergy", "Synergy"],
      played.length && ["played", withCount("Played more with", played.length)],
      wins.length && ["wins", withCount("Wins more with", wins.length)],
      finishes.length && ["finishes", withCount("Best finishes", finishes.length)],
      (byMonth.filter(r => r.decks).length >= 2 || months.some(r => r.decks)) && ["time", "Over time"],
    ].filter(Boolean);
    if (views.length < 2) return plainCard();
    modal.classList.add("wide"); // before drawing: the charts are drawn at the size they're shown at
    $("with-tabs").hidden = false;
    const current = views.some(([v]) => v === withTab) ? withTab : "details";
    showSections(modal, $("with-tabs"), views, current, v => { withTab = v; tabs(); }, "with");
    if (current === "synergy") synergyChart($("synergy"), graph, ctx, name, lists, w ?? 0);
    if (current === "time") drawTime();
  };
  tabs();
  if (!ctx.results || w === undefined) return;
  lists = await listsFile(ctx.key).catch(() => null);
  if (openedCard !== card || !lists) return;
  months = resultsByMonth(lists, card);
  wins = winsMoreWith(lists, card, w).filter(x => x.lift > 0 && x.evidence >= SIGNAL);
  graph = graphOf();
  const rate = s => percent(s.wins / s.games);
  $("wins-with-lede").textContent = `The win rate of ${lead} tournament decks with ${name} in the last ${tournament.period}: `
    + "without each card, then with it. Only clear differences are shown.";
  withRows($("wins-with"), $("more-wins-with"), wins.map(x => el("li", {}, nameButton(x.card),
    el("small", { textContent: `${rate(x.without)} → ${rate(x.with)} win rate · ${x.with.decks.toLocaleString()} decks with both, `
      + `${x.without.decks.toLocaleString()} without` }))));
  finishes = finishesWith(lists, tournament.finishes, card);
  $("finishes-with-lede").textContent = `${finishes.length.toLocaleString()} of the ${tournament.finishes.length.toLocaleString()} `
    + `top ${TOP_FINISH} finishes by ${lead} decks in the last ${tournament.period} played ${name}. Best place first, then the `
    + "biggest event. Records are won–lost–drawn.";
  withRows($("finishes-with"), $("more-finishes-with"), finishes.map(f => topFinish(ctx.key, f)));
  tabs();
}

// A graph in box: a hint line above (what's pointed at), the graph, and a legend of the kinds of line in it.
// graph = {nodes: [{key, x, y, kind}], edges: [{a, b, strength}]} (layout in a 0..1 box).
// Nodes: card art in circles ("center"/"package" big, "extra" small); node.have false or
// "none" faded with a dashed ring, "some" half faded. opts: {hint, legend: {together, apart},
// label(node) -> {text, art}, tip(node), onPick(node) or null, breadcrumb: [[text, onClick or null]], title}.
// Pointing at a node says why it's there; picking it calls onPick
// The ranked line colours: each fifth of the ranking, dark green to pale grey
const TIERS = 5;
const tierColor = t => `color-mix(in oklab, var(--tie-strong) ${100 - 25 * t}%, var(--tie-weak))`;
const tierStyle = t => `stroke: ${tierColor(t)}; stroke-width: ${6 - 1.1 * t}`; // and thick to thin
const GRAPH_SIZES = { package: 1.15, extra: 0.8 }; // the hub's 1.3, others 1
// The shape of the room a graph in box gets (width / height; see graphChart's height), for its layout
const graphAspect = box => Math.min(2.2, Math.max(0.6, ((box.clientWidth || 480) - 120) / 480));
// The graphs' view, kept from graph to graph: "play" (lines: how often cards are played together) or "win"
// (how the tournament decks playing both ends of each line do)
let graphView = "play";
let drawings = 0; // each drawing's clip shapes get ids of their own: with the same ids, a graph would clip by
// another's, which doesn't work from one that's hidden (the combos' graph while the packages' shows)
function graphChart(box, graph, opts) {
  const drawing = ++drawings;
  const { hint, legend, label: nameOf, tip, onPick = null, onHub = null, breadcrumb = null, title = "", win = null, lineTip = null } = opts;
  box.replaceChildren();
  // win: {lists, w, sets(node) -> its cards}, the tournament decks to tell win rates from (none: no Win rate)
  const ties = win?.lists ? winTies(win.lists, win.w, new Map(graph.nodes.map(n => [n.key, win.sets(n)])),
    graph.edges.map(e => [e.a, e.b])) : null;
  const canWin = ties && ties.decks >= 2 * MIN_RESULT_DECKS;
  const winView = canWin && graphView === "win";
  const crumbs = breadcrumb && el("nav", { className: "graph-crumbs", ariaLabel: "Graph" }, ...breadcrumb.flatMap(([text, go], i) => [
    i ? el("span", { className: "sep", ariaHidden: "true", textContent: "›" }) : "",
    go ? el("button", { type: "button", className: "link-button", textContent: text, onclick: go })
      : el("span", { textContent: text, ...(i === breadcrumb.length - 1 && { ariaCurrent: "page" }) })]));
  const views = canWin && el("div", { className: "chips type-filter graph-views", role: "group", ariaLabel: "Lines" });
  if (views) chipRow(views, [["play", "Play rate"], ["win", "Win rate"]], winView ? "win" : "play", v => {
    graphView = v;
    graphChart(box, graph, opts);
  });
  const noteBox = el("p", { className: "with-note" }), chart = el("div", { className: "synergy" });
  const legendBox = el("ul", { className: "synergy-legend" });
  box.append(...[crumbs, views, noteBox, chart, legendBox].filter(Boolean));
  // A node's numbers, and in Win rate its tournament decks'
  const winText = x => (x.decks ? `${percent1(x.wins / x.games)} win rate in ${decksText(x.decks)}` : "no tournament decks");
  const tipOf = n => {
    const x = winView && ties.nodes.get(n.key);
    return x ? `${tip(n)}; tournament decks with it: ${winText(x)} (all ${decksText(ties.decks)}: ${percent1(ties.rate)})` : tip(n);
  };
  if (graph.nodes.length < 3) { // nothing to draw: just the way back, if any
    for (const e of [noteBox, chart, legendBox]) e.remove();
    return;
  }
  // Filling the width up to a height, centred: on a phone, stretched taller and with smaller nodes to fit
  const W = Math.max(260, chart.clientWidth || 480), narrow = W < 520;
  chart.classList.toggle("narrow", narrow);
  const size = narrow ? 19 : 30;
  // Every name under its node, as wide as the room beside it allows. The hub (a card's or a package's own
  // node) is drawn bigger
  const byKey = new Map(graph.nodes.map(n => [n.key, n]));
  const hub = graph.nodes.find(n => n.kind === "center" || n.key === "pkg");
  // Packages: their names take a line a card, so more room under them
  const packages = graph.nodes.some(n => n.kind === "package" && n !== hub);
  const nameRows = n => (n.kind === "package" && n !== hub ? nameOf(n).text.split(" + ").length : 1);
  const charW = narrow ? 7.2 : 8.4, lineH = narrow ? 15 : 17, most = narrow ? 13 : 22;
  const [mx, top, bottom] = [size + 12 + (narrow ? 26 : 60), size * 1.3 + 8,
    size * 1.3 + 22 + (Math.max(1, ...graph.nodes.map(nameRows)) - 1) * lineH];
  const xs = graph.nodes.map(n => n.x), ys = graph.nodes.map(n => n.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [rx, ry] = [Math.max(0.1, Math.max(...xs) - x0), Math.max(0.1, Math.max(...ys) - y0)];
  let sx = (W - 2 * mx) / rx, sy = sx;
  const fit = Math.min(1, ((narrow ? 560 : 560) + (packages ? 80 : 0) - top - bottom) / (ry * sy));
  [sx, sy] = [sx * fit, sy * fit];
  const H = Math.round(top + bottom + ry * sy);
  const ox = (W - rx * sx) / 2;
  const at = n => [ox + (n.x - x0) * sx, top + (n.y - y0) * sy];
  const radius = n => Math.round(size * (n === hub ? 1.3 : GRAPH_SIZES[n.kind] ?? 1));
  const short = (t, chars) => (t.length > chars ? t.slice(0, Math.max(1, chars - 1)).trimEnd() + "…" : t);
  // Ringed green or red, in Win rate: nodes whose decks clearly win more or less
  const lift = new Map(winView ? [...ties.nodes].filter(([, x]) => x.lift !== null && Math.abs(x.evidence) >= SIGNAL).map(([k, x]) => [k, x.lift]) : []);
  // The room for a name under a node: the nearest node across whose circle or name is level with it (each
  // name centred under its node, so two level names share the space between them; a circle, half of it)
  const band = n => { const [, y] = at(n), r = radius(n); return [y - r, y + r + 4 + nameRows(n) * lineH]; };
  const room = n => {
    const [x, y] = at(n), r = radius(n), mine = [y + r, y + r + 4 + nameRows(n) * lineH];
    let least = 2 * W;
    for (const o of graph.nodes) {
      if (o === n) continue;
      const [ox2] = at(o), [lo, hi] = band(o);
      if (hi < mine[0] || lo > mine[1]) continue;
      // Its name, level with this one: share the gap; only its circle: up to its edge
      const nameLevel = at(o)[1] + radius(o) < mine[1] && at(o)[1] + radius(o) + nameRows(o) * lineH > mine[0];
      least = Math.min(least, nameLevel ? Math.abs(ox2 - x) : 2 * (Math.abs(ox2 - x) - radius(o) - 4));
    }
    return least;
  };
  // A node's name under it; a package's ("A + B") on two lines, each part shortened to fit; kept inside the edges
  const label = (n, x, y, r) => {
    const parts = n.kind === "package" && n !== hub ? nameOf(n).text.split(" + ") : [nameOf(n).text];
    const rows = chars => parts.map((p, i) => (i < parts.length - 1 ? short(p, chars - 2) + " +" : short(p, chars)));
    const chars = Math.max(6, Math.min(most, Math.floor((room(n) - 10) / charW)));
    const shown = rows(chars), half = Math.max(...shown.map(row => row.length)) * charW / 2;
    const attrs = { "text-anchor": "middle", x: Math.min(W - 2 - half - x, Math.max(2 + half - x, 0)).toFixed(1) };
    if (shown.length === 1) return svgEl("text", { ...attrs, y: r + (narrow ? 15 : 18) }, shown[0]);
    const t = svgEl("text", attrs);
    shown.forEach((row, i) => t.append(svgEl("tspan", { x: attrs.x, y: r + (narrow ? 15 : 18) + i * lineH }, row)));
    return t;
  };
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": title });
  const defs = svgEl("defs", {});
  // A node's cards' art: one card's, or a package's every card's, each in a slice of the circle (k of them:
  // the first's from the top round to the left, the rest on round; two cards, the left half and the right).
  // Each size's circle, and its slices for each k drawn at it
  const artsOf = n => [nameOf(n).art].flat().filter(a => a !== null && a !== undefined);
  const edge = (r, turn) => [r * Math.sin(turn), -r * Math.cos(turn)]; // turn: clockwise from the top
  const slice = (k, i) => [-(i + 1) * 2 * Math.PI / k, -i * 2 * Math.PI / k];
  for (const id of new Set(graph.nodes.map(n => `${radius(n)}-${artsOf(n).length > 1 ? artsOf(n).length : 1}`))) {
    const [r, k] = id.split("-").map(Number);
    const shapes = k === 1 ? [svgEl("circle", { r })] : Array.from({ length: k }, (_, i) => {
      const [from, to] = slice(k, i), [ax, ay] = edge(r, from), [bx, by] = edge(r, to);
      return svgEl("path", { d: `M0 0L${ax.toFixed(2)} ${ay.toFixed(2)}A${r} ${r} 0 ${k < 2 ? 1 : 0} 1 ${bx.toFixed(2)} ${by.toFixed(2)}Z` });
    });
    shapes.forEach((shape, i) => {
      const clip = svgEl("clipPath", { id: `syn-clip-${drawing}-${r}-${k}-${i}` });
      clip.append(shape);
      defs.append(clip);
    });
  }
  root.append(defs);
  // Played together: ranked, strongest first, and by their fifth of the ranking thick dark green to thin
  // pale grey; rarely together: dotted
  const lines = [];
  // How close a path (points) comes to the edge of a node it doesn't join: negative, under it
  const clearance = (pts, a, b) => Math.min(...graph.nodes.filter(n => n !== a && n !== b).map(n => {
    const [nx, ny] = at(n);
    let least = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i - 1], ux = pts[i][0] - px, uy = pts[i][1] - py;
      const t = Math.max(0, Math.min(1, ((nx - px) * ux + (ny - py) * uy) / (ux * ux + uy * uy || 1)));
      least = Math.min(least, Math.hypot(nx - px - t * ux, ny - py - t * uy));
    }
    return least - radius(n) - 6;
  }));
  const line = (a, b, attrs) => {
    const [x1, y1] = at(a), [x2, y2] = at(b);
    let node = svgEl("line", { x1, y1, x2, y2, ...attrs });
    // The layout keeps lines off the nodes they don't join; where it can't, the line bends around them
    if (clearance([[x1, y1], [x2, y2]], a, b) < 0) {
      const len = Math.hypot(x2 - x1, y2 - y1) || 1, [nx, ny] = [-(y2 - y1) / len, (x2 - x1) / len];
      const curve = bend => {
        const [cx, cy] = [(x1 + x2) / 2 + nx * bend, (y1 + y2) / 2 + ny * bend];
        return Array.from({ length: 21 }, (_, i) => {
          const t = i / 20, u = 1 - t;
          return [u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2];
        });
      };
      const bends = [0.15, 0.25, 0.35, 0.5, 0.7].flatMap(k => [k * len, -k * len]);
      const bend = bends.find(k => clearance(curve(k), a, b) >= 0)
        ?? bends.reduce((p, q) => (clearance(curve(q), a, b) > clearance(curve(p), a, b) ? q : p));
      const [cx, cy] = [(x1 + x2) / 2 + nx * bend, (y1 + y2) / 2 + ny * bend];
      node = svgEl("path", { d: `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`, fill: "none", ...attrs });
    }
    lines.push([node, a, b]);
    return node;
  };
  // Pointing at a line (a wider, unseen one over it, as lines are thin): it stands out, its numbers above
  const texts = new Map(); // each line's numbers
  const hitFor = (node, e) => {
    const hit = node.cloneNode(false);
    hit.removeAttribute("style");
    hit.removeAttribute("stroke-opacity");
    hit.setAttribute("class", "edge-hit");
    hit.addEventListener("pointerenter", () => focusLine(node, e));
    hit.addEventListener("pointerleave", () => focus(null));
    return hit;
  };
  const ranked = [...graph.edges].sort((p, q) => q.strength - p.strength);
  const together = ranked.filter(e => e.strength >= 0);
  // Win rate: each line green or red as the decks playing both its ends win more or less than the rest, the
  // clearer the darker; grey dots where too few decks play both to tell. The numbers when pointed at
  const pairWin = e => ties.pairs.get(`${e.a}|${e.b}`);
  if (winView) {
    for (const e of ranked) {
      const x = pairWin(e), known = x.lift !== null;
      const node = line(byKey.get(e.a), byKey.get(e.b), known
        ? { class: `tie win ${x.lift >= 0 ? "pos" : "neg"}`, "stroke-opacity": (0.2 + 0.8 * Math.min(1, Math.abs(x.evidence) / 3)).toFixed(2) }
        : { class: "tie few" });
      texts.set(e, `${nameOf(byKey.get(e.a)).text} with ${nameOf(byKey.get(e.b)).text}: tournament decks with both, ${known ? winText(x)
        : `too few to tell (${x.decks})`} (all ${decksText(ties.decks)}: ${percent1(ties.rate)})`);
      root.append(node, hitFor(node, e));
    }
  } else {
    for (const e of ranked) {
      const node = line(byKey.get(e.a), byKey.get(e.b), e.strength < 0 ? { class: "tie apart" }
        : { class: "tie", style: tierStyle(Math.floor(together.indexOf(e) * TIERS / together.length)) });
      if (lineTip) texts.set(e, lineTip(e, byKey.get(e.a), byKey.get(e.b)));
      root.append(node, ...(texts.has(e) ? [hitFor(node, e)] : []));
    }
  }
  // A legend sample: segments, each {class, style or opacity}
  const sample = (segments, long = 10) => {
    const svg = svgEl("svg", { viewBox: `0 0 ${(long + 2) * segments.length + 4} 10`, "aria-hidden": "true",
      style: `width: ${(long + 2) * segments.length + 4}px` });
    segments.forEach((attrs, i) => svg.append(svgEl("line", { x1: 3 + (long + 2) * i, y1: 5, x2: 3 + (long + 2) * i + long, y2: 5, ...attrs })));
    return svg;
  };
  const wins = winView ? ranked.map(pairWin) : [];
  legendBox.replaceChildren(...(winView ? [
    wins.some(x => x.lift !== null && x.lift >= 0) && [sample([0.6, 0.85, 1].map(o => ({ class: "tie win pos", "stroke-opacity": o }))),
      "Tournament decks with both win more than the rest (darker: clearer)"],
    wins.some(x => x.lift !== null && x.lift < 0) && [sample([0.6, 0.85, 1].map(o => ({ class: "tie win neg", "stroke-opacity": o }))),
      "Tournament decks with both win less than the rest"],
    wins.some(x => x.lift === null) && [sample([{ class: "tie few" }], 28), "Too few tournament decks with both to tell"],
  ] : [
    together.length && [sample(Array.from({ length: TIERS }, (_, t) => ({ class: "tie", style: tierStyle(t) }))), legend.together],
    ranked.length > together.length && [sample([{ class: "tie apart" }], 28), legend.apart],
    graph.nodes.some(n => n.held !== undefined) && [el("span", { className: "held-sample", textContent: "2/4" }),
      "Your deck has only some of its cards (2 of 4)"],
  ]).filter(Boolean).map(([svg, text]) => el("li", {}, svg, text)));
  // A package's name ("A + B") is drawn under it cut short to fit: it shows in full over the graph, in place
  // of the short one, while its node is pointed at
  const full = n => n.kind === "package" && n !== hub;
  const labels = new Map(); // each node's name under it
  const hoverName = svgEl("text", { class: "hover-name", "text-anchor": "middle" });
  const showName = n => {
    hoverName.replaceChildren();
    for (const [o, t] of labels) t.style.visibility = o === n && full(n) ? "hidden" : "";
    if (!n || !full(n)) return;
    const [x, y] = at(n), r = radius(n), rows = nameOf(n).text.split(" + ").map((p, i, all) => (i < all.length - 1 ? `${p} +` : p));
    const half = Math.max(...rows.map(row => row.length)) * charW / 2;
    const tx = Math.min(W - 2 - half, Math.max(2 + half, x));
    // under it, or above it at the bottom of the graph
    const below = y + r + 4 + rows.length * lineH <= H;
    rows.forEach((row, i) => hoverName.append(svgEl("tspan", { x: tx.toFixed(1),
      y: (below ? y + r + (narrow ? 15 : 18) + i * lineH : y - r - 8 - (rows.length - 1 - i) * lineH).toFixed(1) }, row)));
  };
  const focusLine = (shown, e) => {
    for (const [node] of lines) {
      node.classList.toggle("dim", node !== shown);
      node.classList.toggle("lit", node === shown);
    }
    noteBox.textContent = texts.get(e);
    showName(null);
  };
  const focus = n => {
    for (const [node, a, b] of lines) {
      node.classList.toggle("dim", !!n && a !== n && b !== n);
      node.classList.remove("lit");
    }
    noteBox.textContent = n ? tipOf(n) : winView ? "Each line: how the tournament decks with both its cards do. Point at one for its numbers." : hint;
    showName(n);
  };
  // As tall as its longest text, so pointing at a node doesn't change the page's height: when it's
  // scrolled to the bottom, that would move the graph out from under the pointer and back
  let tallest = 0;
  for (const n of [null, ...graph.nodes]) {
    focus(n);
    tallest = Math.max(tallest, noteBox.offsetHeight);
  }
  for (const text of texts.values()) {
    noteBox.textContent = text;
    tallest = Math.max(tallest, noteBox.offsetHeight);
  }
  noteBox.style.minHeight = `${tallest}px`;
  focus(null);
  for (const n of graph.nodes) {
    const [x, y] = at(n), r = radius(n);
    const have = n.have === false || n.have === "none" ? " missing" : n.have === "some" ? " partial" : "";
    const g = svgEl("g", { class: `node ${n.kind}${n === hub ? " hub" : ""}${lift.has(n.key) ? lift.get(n.key) > 0 ? " wins" : " loses" : ""}${have}`,
      transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` });
    g.append(svgEl("title", {}, tipOf(n)), svgEl("circle", { class: "back", r }));
    // Its card's art, or each of its cards' in its slice, centred on the slice's middle
    const arts = artsOf(n), k = arts.length;
    arts.forEach((a, i) => {
      const [dx, dy] = k > 1 ? edge(0.45 * r, (slice(k, i)[0] + slice(k, i)[1]) / 2) : [0, 0];
      const img = svgEl("image", { x: -r * 1.4 + dx, y: -r + dy, width: r * 2.8, height: r * 2,
        preserveAspectRatio: "xMidYMid slice", "clip-path": `url(#syn-clip-${drawing}-${r}-${k > 1 ? k : 1}-${i})` });
      cardInfo(a).then(info => img.setAttribute("href", artCrop(info.id)));
      g.append(img);
    });
    if (k > 1) for (let i = 0; i < k; i++) {
      const [ex, ey] = edge(r, slice(k, i)[1]);
      g.append(svgEl("line", { class: "split", x1: 0, y1: 0, x2: ex.toFixed(2), y2: ey.toFixed(2) }));
    }
    // A package's own node is named by the breadcrumb above: a name under it would run into its cards
    if (!(n === hub && n.kind === "package")) {
      labels.set(n, label(n, x, y, r));
      g.append(labels.get(n));
    }
    // Only some of a package's cards in your deck: how many, on a badge
    if (n.held !== undefined) {
      const text = `${n.held}/${n.cards.length}`, w = 9 + 7 * text.length, [bx, by] = [r * 0.62, -r * 0.92];
      g.append(svgEl("rect", { class: "held", x: (bx - w / 2).toFixed(1), y: (by - 9).toFixed(1), width: w, height: 18, rx: 9 }),
        svgEl("text", { class: "held", "text-anchor": "middle", x: bx.toFixed(1), y: (by + 4.5).toFixed(1) }, text));
    }
    g.append(svgEl("circle", { class: "ring", r }));
    // The hub picked only with onHub (a package's own node: its details)
    const pick = n === hub ? onHub : onPick;
    if (n !== hub || onHub) {
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", tipOf(n));
      if (pick) {
        g.addEventListener("click", () => pick(n));
        g.addEventListener("keydown", e => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          pick(n);
        });
      }
    }
    g.addEventListener("pointerenter", () => focus(n));
    g.addEventListener("pointerleave", () => focus(null));
    g.addEventListener("focus", () => focus(n));
    g.addEventListener("blur", () => focus(null));
    root.append(g);
  }
  root.append(hoverName); // last: over everything
  chart.append(root);
}

// The card dialog's synergy graph (synergyGraph's): the card in the middle, the cards its decks play more
// with it around it
// A graph line's numbers in words: how many of the decks play (or run) both its ends, and what share of those with each
const pairText = (c, a, b, verb = "play") => `${a} and ${b}: ${c.both.toLocaleString()} of ${decksText(c.decks)} ${verb} both, `
  + `${c.a ? percent(c.both / c.a) : "–"} of the ${decksText(c.a)} with ${a} and ${c.b ? percent(c.both / c.b) : "–"} of the ${decksText(c.b)} with ${b}`;
function synergyChart(box, graph, { names, lead, shard }, name, lists = null, w = 0) {
  const key = c => `c${c}`;
  graphChart(box, {
    nodes: graph.nodes.map(n => ({ ...n, key: key(n.card) })),
    edges: graph.edges.map(e => ({ ...e, a: key(e.a), b: key(e.b) })),
  }, {
    title: `Cards ${lead} decks play more with ${name}`,
    hint: "Point at a card for its numbers, or pick one to open it.",
    legend: {
      together: "Decks that play one tend to play the other (thicker: more so)",
      apart: "Decks play one or the other, rarely both",
    },
    label: n => ({ text: frontName(names[n.card]), art: n.card }),
    tip: n => {
      if (n.kind === "center") return names[n.card];
      const bits = [n.base !== undefined && `${percent(n.base)} → ${percent(n.with)} of decks with ${name} (${decksText(n.decksWith)})`,
        n.lift !== undefined && `tournament decks with both win ${n.lift > 0 ? "more" : "less"} than those with only ${name}`].filter(Boolean);
      return `${names[n.card]}: ${bits.join("; ")}`;
    },
    onPick: n => openByNumber(n.card),
    win: lists && { lists, w, sets: n => [n.card] },
    lineTip: (e, a, b) => pairText(pairCounts(shard, [a.card], [b.card]), frontName(names[a.card]), frontName(names[b.card])),
  });
}

// A commander's packages as a map (packageMap's) in box; picking one shows its graph (packageGraph's) in
// its place, with a way back, and picking a card there opens it. The package open is kept on the box, so
// drawing again (with the tournament decks, once loaded) stays on it. these: the decks' name ("these
// decks"); lists, w, period: the tournament decks, if any; have: a pasted deck's cards (a Set), if any.
// noun: "package", or "combo" for Commander Spellbook's combos (packages: [{cards: its pieces but the
// commander, makes: what it makes}]; least: the decks one needs to be on the map)
function packageCharts(box, { shard, packages, members, names, lead, these, lists = null, w = 0, period = "", have = null, noun = "package", least = null }) {
  const nouns = `${noun}s`, Nouns = noun === "combo" ? "Combos" : "Packages";
  const makes = new Map(packages.filter(p => p.makes).map(p => [p.cards.join("."), p.makes]));
  const what = cards => (makes.get(cards.join(".")) ? `; makes ${makes.get(cards.join("."))}` : "");
  const front = c => frontName(names[c]);
  const title = cards => cards.map(front).join(" + ");
  const m = members.length;
  const share = k => `${percent(k / m)} of ${these} (${decksText(k)})`;
  // "tournament decks with them: win rate 6.4 points higher than with none (120 decks against 300)"
  const higher = ({ lift, tested: [a, b] }, who, than) => `tournament decks with ${who}: win rate ${Math.abs(lift * 100).toFixed(1)} `
    + `points ${lift > 0 ? "higher" : "lower"} than with ${than} (${decksText(a)} against ${b.toLocaleString()})`;
  const yours = n => {
    if (!have) return [];
    if (n.kind !== "package") return n.have === false ? ["not in your deck"] : [];
    const k = n.cards.filter(c => have.has(c)).length;
    return [`your deck has ${k === n.cards.length ? "all of them" : k ? `${k} of them` : "none of them"}`];
  };
  const map = () => {
    delete box.dataset.open;
    // A pasted deck's: just the packages it runs (all its cards, or at least half), placed by the whole map
    const keep = have && (p => 2 * p.cards.filter(c => have.has(c)).length >= p.cards.length);
    const graph = packageMap(shard, packages, members, { lists, w, have, keep, least, aspect: graphAspect(box), ...(box.clientWidth < 520 && { n: 8 }) });
    if (graph.nodes.length < 3) {
      box.replaceChildren(el("p", { className: "muted deck-lede", textContent: have
        ? `Your deck runs too few of the ${nouns} ${lead} decks play to map (${graph.nodes.length}).`
        : `Too few ${nouns} in ${these} to map.` }));
      return;
    }
    graphChart(box, graph, {
      title: `${Nouns} ${these} play`,
      hint: `Each circle is a ${noun} ${have ? `${lead} decks play that your deck runs` : `${these} play`}, showing and named by `
        + `its cards; linked ones sit close together. Point at one for its numbers, or pick it to see its cards.`,
      legend: {
        together: "Decks that run one tend to run the other (thicker: more so)",
        apart: "Decks run one or the other, rarely both",
      },
      label: n => ({ text: title(n.cards), art: n.cards }),
      tip: n => `${n.cards.map(front).join(", ")}${what(n.cards)}: ${percent(n.decks / m)} of ${these} run all of them (${decksText(n.decks)})`
        + [...(n.lift === undefined ? [] : [higher(n, "them", "none")]), ...yours(n)].map(t => `; ${t}`).join(""),
      onPick: n => open(n.cards),
      win: lists && { lists, w, sets: n => n.cards },
      lineTip: (e, a, b) => pairText(pairCounts(shard, a.cards, b.cards, members), title(a.cards), title(b.cards), "run"),
    });
  };
  const open = cards => {
    box.dataset.open = cards.join(".");
    const graph = packageGraph(shard, cards, members, { lists, w, have, mine: !!have, aspect: graphAspect(box), ...(box.clientWidth < 520 && { extra: 4 }) });
    const k = graph.nodes[0].decks;
    if (graph.nodes.length < 3) { // too little of it in a pasted deck to draw: say so, with the way back
      graphChart(box, { nodes: [], edges: [] }, { breadcrumb: [[`All ${nouns}`, map], [title(cards), null]] });
      box.append(el("p", { className: "muted deck-lede", textContent: `Your deck runs ${graph.nodes.length - 1} of its `
        + `${cards.length} cards, and none of the cards decks with it add most.` }));
      return;
    }
    graphChart(box, graph, {
      title: `${title(cards)}: its cards, and the cards decks with it add most`,
      breadcrumb: [[`All ${nouns}`, map], [title(cards), null]],
      hint: `The ${noun} in the middle, ${have ? "the cards of it your deck runs" : "its cards"} beside it, linked to each other; further `
        + `out, the cards decks with it add most${have ? " that your deck runs too" : ""}. Pick a card to open it, or the ${noun} for `
        + "its price, tournament results and trends.",
      legend: {
        together: "Decks that play one tend to play the other (thicker: more so)",
        apart: "Decks play one or the other, rarely both",
      },
      label: n => ({ text: n.card === undefined ? title(cards) : front(n.card), art: n.card ?? cards }),
      tip: n => {
        if (n.key === "pkg") return `${cards.map(front).join(", ")}${what(cards)}: ${percent(k / m)} of ${these} run all of them (${decksText(k)})`
          + (n.lift === undefined ? "" : `; ${higher(n, "them", "none")}`) + `. Pick it for the ${noun}'s price, results and trends.`;
        const bits = n.kind === "extra"
          ? [`${percent(n.base)} of decks without the ${noun}, ${percent(n.with)} of the ${decksText(k)} with it`]
          : [`in ${share(n.decks)}`];
        if (n.lift !== undefined) bits.push(higher(n, `the ${noun} and it`, `the ${noun} alone`));
        return `${names[n.card]}: ${[...bits, ...yours(n)].join("; ")}`;
      },
      onPick: n => openByNumber(n.card),
      onHub: () => openPackage(cards, { shard, names, lead, these, lists, w, period, makes: makes.get(cards.join(".")), decks: k, all: m }),
      win: lists && { lists, w, sets: n => n.cards ?? [n.card] },
      lineTip: (e, a, b) => pairText(pairCounts(shard, a.cards ?? [a.card], b.cards ?? [b.card], members),
        a.cards ? title(a.cards) : front(a.card), b.cards ? title(b.cards) : front(b.card)),
    });
  };
  const opened = packages.find(p => p.cards.join(".") === box.dataset.open);
  opened ? open(opened.cards) : map();
}

// A package's (or combo's) details, opened from the middle of its graph: its cards and what they cost (each
// at its cheapest printing), cheaper cards for any of them, how its tournament decks do (lists, window w,
// "the last <period>"), and its play rate and tournament win rate over time. decks: of all (these), the
// ones running it; makes: what a combo makes
let packageKind = "play"; // the chart shown last, kept from package to package
async function openPackage(cards, { shard, names, lead, these, lists, w, period, makes, decks, all }) {
  const dialog = $("package-modal"), opened = cards.join(".");
  const still = () => dialog.open && dialog.dataset.cards === opened; // not closed, or another opened, meanwhile
  dialog.dataset.cards = opened;
  const front = c => frontName(names[c]);
  const title = cards.map(front).join(" + ");
  const price = c => index.columns.price[c], cost = c => (price(c) >= 0 ? money.formatUsd(price(c) / 100) : "no price");
  $("package-name").textContent = title;
  $("package-what").textContent = `${percent(decks / all)} of ${these} run all of them (${decksText(decks)})${makes ? `; makes ${makes}` : ""}.`;
  $("package-tiles").replaceChildren(...cards.map(c => miniCard(c, cost(c))));
  const priced = cards.filter(c => price(c) >= 0), total = priced.reduce((sum, c) => sum + price(c), 0);
  $("package-price").replaceChildren(...(priced.length ? [`${cards.length === 2 ? "Both" : `All ${cards.length}`} for `,
    el("strong", { textContent: money.formatUsd(total / 100) }), ", each at its cheapest printing"
      + (priced.length < cards.length ? ` (${cards.length - priced.length} without a price)` : "") + "."] : ["No prices for these cards."]));
  // In tournaments: as on Test a package
  $("package-tournaments").hidden = !lists;
  if (lists) {
    const { tiles, note } = packageView(lists, cards, w, lead, period);
    $("package-stats").replaceChildren(...tiles);
    $("package-stats-note").textContent = note;
  }
  $("package-alts").hidden = true;
  if (!dialog.open) dialog.showModal(); // before the chart: it's drawn at the size it's shown at
  // Over time: from the first month with enough decks, as a card's
  const byMonth = playRateByMonth(shard, cards);
  byMonth.splice(0, Math.max(0, byMonth.findIndex(r => r.decks >= FEW_MONTH_DECKS)));
  const months = lists ? resultsByMonth(lists, cards) : [];
  $("package-time").hidden = byMonth.filter(r => r.decks).length < 2 && !months.some(r => r.decks);
  const draw = () => overTime("package", { name: `all of ${title}`, lead, shard, byMonth, months }, packageKind, k => { packageKind = k; draw(); });
  if (!$("package-time").hidden) draw();
  // Cheaper cards for any of its cards
  const alts = await Promise.all(cards.map(altsOf));
  const rows = await Promise.all(cards.flatMap((c, i) => (alts[i]?.length ? [Promise.all(alts[i].map(cardInfo)).then(infos => el("li", {},
    el("small", { textContent: `For ${front(c)} (${cost(c)}): ` }),
    ...infos.flatMap((info, j) => [j ? ", " : "", el("button", { type: "button", className: "term", textContent: info.name,
      onclick: () => openCard(info.id, alts[i][j]) }), " ", el("small", { textContent: cost(alts[i][j]) })])))] : [])));
  if (!still() || !rows.length) return;
  $("package-alts-list").replaceChildren(...rows);
  $("package-alts").hidden = false;
}

// DECK_WORK (deck.js) done by deck-worker.js, off the page's own thread; here instead if the browser can't
let deckWorker, workId = 0;
const working = new Map(); // id -> [resolve, reject]
async function workOut(work, shard, options) {
  try {
    deckWorker ??= Object.assign(new Worker(new URL("./deck-worker.js", import.meta.url), { type: "module" }), {
      onmessage: ({ data: { id, result, error } }) => {
        const [done, fail] = working.get(id);
        working.delete(id);
        if (error) fail(new Error(error)); else done(result);
      },
      onerror: () => { // it couldn't start
        for (const [, fail] of working.values()) fail(new Error("deck-worker.js didn't start"));
        working.clear();
        deckWorker = null;
      },
    });
    const id = ++workId, packed = packShard(shard);
    return await new Promise((done, fail) => {
      working.set(id, [done, fail]);
      deckWorker.postMessage({ id, work, shard: packed, options }, [packed.counts.buffer, packed.all.buffer]);
    });
  } catch (err) {
    console.warn("Working out builds or packages on the page:", err);
    return DECK_WORK[work](shard, options);
  }
}

// A commander's packages (findPackages'), strongest first, compared among decks of the same build, as tuned
// and with as many Game Changers (packageGroups): [{cards: card numbers, combos: how many combos have all of it}]
async function commanderPackages(shard, { lands, builds, staples }) {
  return (await workOut("packages", shard, { lands, builds, gameChangers: new Set(index.game_changers ?? []),
    staples: new Set(staples.map(c => shard.position.get(c))) }))
    .map(p => p.cards.map(q => shard.cards[q]))
    .map(cards => ({ cards, combos: shard.combos.filter(c => cards.every(x => c.cards.includes(x))).length }));
}
// The positions in a shard (or lists file) of its lands
const landsIn = shard => new Set(shard.cards.flatMap((c, p) => (index.columns.types[c] & (1 << index.types.indexOf("Land")) ? [p] : [])));

// card: its number in the index, when known, for links to the commanders that play it
// foilFirst: show its foil price first (a foil printing's tile on the Prices page)
let foilFirst = false;
let openedCard = null; // its number in the index, when known
async function openCard(id, card, showFoil = false) {
  foilFirst = showFoil;
  openedCard = card ?? null;
  showAlternatives(openedCard);
  showCardActions(card);
  showCardResults(card);
  $("printings").replaceChildren();
  $("modal-name").textContent = "Loading…";
  $("modal-type").textContent = $("modal-set").textContent = $("price").textContent = "";
  $("foil-label").hidden = true;
  $("modal-img").src = imageUrl(id);
  $("modal-flip").hidden = true;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0; // another card opened from inside it starts at its top
  showCardWith(card); // after the dialog shows: its charts are drawn at the size they're shown at
  try {
    showPrinting(await getJson(`https://api.scryfall.com/cards/${id}`));
    const prints = await getJson(current.prints_search_uri);
    $("printings").replaceChildren(...prints.data.map(p => {
      const button = el("button", { type: "button", onclick: () => showPrinting(p) },
        el("span", { className: "set", textContent: p.set_name }),
        el("span", { className: "cost", textContent: printPrice(p) }),
        el("span", { className: "detail", textContent: `${p.set.toUpperCase()} #${p.collector_number} · ${p.released_at.slice(0, 4)}` }));
      button.dataset.id = p.id;
      return el("li", {}, button);
    }));
    markCurrent();
  } catch {
    $("modal-name").textContent = "Couldn't load card details from Scryfall.";
  }
}

const printPrice = p => (p.prices.usd ? money.formatUsd(+p.prices.usd)
  : p.prices.usd_foil ? `${money.formatUsd(+p.prices.usd_foil)} foil` : "—");

function showPrinting(card) {
  current = card;
  const face = card.image_uris ?? card.card_faces[0].image_uris;
  $("modal-img").src = face.normal;
  $("modal-img").alt = card.name;
  const faces = (card.card_faces ?? []).filter(f => f.image_uris);
  let showing = 0;
  $("modal-flip").hidden = faces.length < 2;
  $("modal-flip").onclick = () => {
    showing = 1 - showing;
    turnOver($("modal-img"), faces[showing].image_uris.normal);
  };
  $("modal-name").textContent = card.name;
  $("modal-type").textContent = card.type_line;
  $("modal-set").textContent = `${card.set_name} · ${card.rarity[0].toUpperCase() + card.rarity.slice(1)} · ${card.released_at.slice(0, 4)}`;
  $("scryfall-link").href = card.scryfall_uri;
  $("foil-label").hidden = !card.prices.usd_foil || !card.prices.usd;
  foil.checked = (!card.prices.usd || foilFirst) && !!card.prices.usd_foil;
  foilFirst = false; // just for the printing it opened on
  updatePrice();
  markCurrent();
}

function markCurrent() {
  for (const b of $("printings").querySelectorAll("button")) b.toggleAttribute("aria-current", b.dataset.id === current.id);
}

function updatePrice() {
  $("foil-wrapper").classList.toggle("foil-shimmer", foil.checked);
  const usd = foil.checked ? current.prices.usd_foil : current.prices.usd;
  // In the visitor's currency, with Scryfall's US price alongside when they differ
  $("price").textContent = !usd ? "No current price"
    : money.formatUsd(+usd) + (foil.checked ? " foil" : "")
      + (money.currency !== "USD" && money.rate ? `  ·  US$${usd}` : "");
  showHistory(current.id, foil.checked ? "usd_foil" : "usd");
  showWatchButton();
}

// === Deck recommendations (deck.js does the math, build_decks.py makes the data) ===
// Moxfield and Archidekt links are read by a small Cloudflare Worker (worker/deck-link.js):
// neither site lets other sites' pages call its API directly.
const DECK_LINK = "https://mtg-deck-link.grahamirwin.workers.dev";
const LINK = /^https?:\/\/(?:www\.)?(?:moxfield|archidekt)\.com\/\S+$/i;
// A crawled deck's page: Moxfield's ids are strings, Archidekt's numbers (build_decks.py)
const openDeck = id => {
  const [site, href] = typeof id === "string" ? ["Moxfield", `https://moxfield.com/decks/${id}`] : ["Archidekt", `https://archidekt.com/decks/${id}`];
  return el("a", { className: "open", href, target: "_blank", rel: "noopener", textContent: `${site} ↗` });
};
const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/;
const MAX_ADDS = 150;
const PAGE_ADDS = 30;
const MAX_DECKS = 30;
const PAGE_DECKS = 10;
const SHOW_CUTS = 16;
const CUT_BELOW = 0.1; // played by under 10% of similar decks
// The order card types are listed in; build_index.py picks each card's (card_type)
const TYPE_ORDER = ["Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment", "Land"];
const TYPE_PLURALS = { Sorcery: "Sorceries" };
const deckMessage = text => {
  $("deck-message").textContent = text;
  $("deck-message").hidden = !text;
};

let deckBasics; // what every page about decks needs; loadDeckData adds the cards' names
const loadDeckBasics = () => (deckBasics ??= Promise.all([getMeta(), getColumns(), getDeckIndex(), usdRate(currency)])
  .then(([meta, columns, decks, rate]) => {
    money = moneyFormatter(currency, rate);
    index = buildIndex(meta, columns);
    return decks;
  }).catch(err => { deckBasics = null; throw err; })); // try again next time
let deckData;
function loadDeckData() {
  deckData ??= Promise.all([loadDeckBasics(), getNames(), getAliases()])
    .then(([decks, names, aliases]) => {
      let lookup; // for reading a pasted decklist: worked out the first time one is read
      return { names, get lookup() { return (lookup ??= nameLookup(names, aliases)); }, decks, files: new Set(decks.commanders.map(c => c[0])) };
    });
  deckData.catch(() => (deckData = null)); // try again next time
  return deckData;
}
const commanderNames = (key, names) => key.split("-").map(n => names[n]).join(" & ");
// The same, short: each up to a comma or its back face ("Derevi", "Gwen Stacy"), where there's little room
const shortNames = (key, names) => key.split("-").map(n => names[n].split(" // ")[0].split(", ")[0]).join(" & ");
const typeOf = card => index.types[index.columns.kind[card]] ?? "Other";
const cardButton = (card, names, label = names[card]) =>
  el("button", { type: "button", className: "term", textContent: label, onclick: async () => openCard((await cardInfo(card)).id, card) });

// The decklist to compare: what was pasted, or the list behind a pasted link.
// Returns { list, name?, site? }, or { error }.
let fetched = { link: null };
async function readDeck(input) {
  const link = input.trim();
  if (!LINK.test(link)) return { list: input };
  if (fetched.link === link) return fetched; // switching commanders doesn't fetch it again
  deckMessage("Fetching the deck…");
  try {
    const res = await fetch(`${DECK_LINK}/?url=${encodeURIComponent(link)}`);
    const data = await res.json();
    if (!res.ok) return { error: data.error };
    fetched = { ...data, link };
    return fetched;
  } catch {
    return { error: "Couldn't fetch that deck. Try again, or paste its list." };
  }
}

// The tournament list to compare your deck with (?deck&from=<commander file name>.<its number in
// results/lists/>&pilot=<who played it>): the cards build_decks.py kept for it (basic lands aren't),
// and where it was played, from the pilot's history. {ref, key, pilot, lead, cards: Set, text, label}
let fromDeck = null;
let borrowed = null; // a tournament list being looked at as if it were yours: not saved as your deck
// A commander's average deck to compare a deck with (its page's "Compare your deck with it"):
// ref "avg.<commander>", its cards (but basic lands) in the URL by name (listed: slugs joined by "."; or, in
// older links, encoded: numbers in base 36), and the build's name
async function averageTarget(ref, listed, encoded, build) {
  const { names } = await loadDeckData();
  const key = keyFromParam(ref.slice(4), slugs);
  const cards = (listed ? listed.split(".").map(c => cardFromParam(c, slugs)) : (encoded ?? "").split(".").filter(Boolean).map(c => parseInt(c, 36)))
    .filter(c => c !== null && names[c] !== undefined);
  if (!key || !cards.length) throw new Error(`No cards for ${ref}`);
  const lead = commanderNames(key, names);
  return {
    ref, key, lead, cards: new Set(cards), average: true,
    params: { from: `avg.${keyParam(key, names)}`, names: cards.map(c => cardParam(c)).join("."), ...(build && { of: build }) },
    text: [...key.split("-").map(c => `1 ${names[c]} *CMDR*`), ...cards.map(c => `1 ${names[c]}`)].join("\n"),
    label: `The average ${lead} deck${build ? ` (${build})` : ""}`,
  };
}

async function tournamentDeck(ref, pilot) {
  const [who, ...at] = ref.split("."); // at: [its tournament's TopDeck id, standing], or (an older link) [its place in the lists]
  const { names } = await loadDeckData();
  const key = keyFromParam(who, slugs);
  if (!key) throw new Error(`No tournament deck ${ref}`);
  const [lists, block] = await Promise.all([getJson(`decks/results/lists/${key}.json`),
    pilot ? getJson(`decks/results/pilots/${Math.floor(pilot / PILOT_BLOCK)}.json`).catch(() => ({})) : {}]);
  const i = at.length === 1 ? Number(at[0])
    : (lists.events ?? []).findIndex(([t, standing]) => lists.tournaments[t] === at[0] && standing === Number(at[1]));
  const deck = lists.decks[i];
  if (!deck) throw new Error(`No tournament deck ${ref}`);
  let p = 0;
  const cards = deck.slice(4).map(gap => lists.cards[p += gap]);
  const [name, rows = []] = block[pilot] ?? [];
  const row = rows.find(r => r[8] === key && r[11] === i);
  const lead = commanderNames(key, names);
  const event = lists.events?.[i];
  return {
    ref: event ? `${keyParam(key, names)}.${lists.tournaments[event[0]]}.${event[1]}` : ref, key, pilot, lead, cards: new Set(cards),
    text: [...key.split("-").map(c => `1 ${names[c]} *CMDR*`), ...cards.map(c => `1 ${names[c]}`)].join("\n"),
    label: row ? `${name || "A pilot"}'s ${lead} list from ${row[1]}: ${ordinal(row[4])} of ${row[2]} on ${dateName(row[0])}, ${row[5]}–${row[6]}–${row[7]}`
      : `A ${lead} tournament list that won ${deck[2]} of its ${deck[1]} games`,
  };
}

// Your deck against the tournament list: the cards in one and not the other, each ranked by how the
// commander's tournament decks with it did against those without (cardResults, over the period its
// page shows first): theirs that win most first, as cards to add; yours that win least, to cut
const showAgainstAdds = typedGallery($("against-adds-types"), $("against-adds"), $("more-against-adds"));
const showAgainstCuts = typedGallery($("against-cuts-types"), $("against-cuts"), $("more-against-cuts"));
async function showAgainst(target, mine, ownKey) {
  const results = await resultsFile(target.key).catch(() => null);
  const w = results && firstPeriod(results);
  const tested = new Map(results ? cardResults(results, w).map(x => [x.card, x]) : []);
  const lift = card => tested.get(card)?.lift;
  // cards with a result first, best (sign 1) or worst (-1) first; the rest after
  const order = sign => (a, b) => (lift(a) === undefined) - (lift(b) === undefined) || sign * ((lift(b) ?? 0) - (lift(a) ?? 0));
  const tile = card => (tested.has(card) ? resultTile(tested.get(card), results.totals[w][0])
    : { card, type: typeOf(card), bar: null, detail: "Few decks", faint: true, note: "Too few tournament decks with it, or without it, to compare" });
  const yours = new Set(mine);
  const adds = [...target.cards].filter(c => !yours.has(c)).sort(order(1));
  const cuts = mine.filter(c => !target.cards.has(c)).sort(order(-1));
  $("against-lede").textContent = `${target.label}. ${mine.length - cuts.length} of your cards are in it; it has ${adds.length} yours doesn't, and yours has ${cuts.length} it doesn't. `
    + (results ? `▲ and ▼: how much higher or lower the win rate of ${target.lead} tournament decks with the card is than of those without it, `
      + `in the last ${periodName(results.windows[w])}. A card can stand for a style of build, so weigh them together.` : "There are no tournament results to rank them by.")
    + (ownKey !== target.key ? " Your deck's commander isn't theirs, so expect many differences." : "");
  const theirs = target.average ? "the average deck" : "their list";
  $("against-heading").textContent = `Against ${theirs}`;
  $("against-adds-heading").textContent = `In ${theirs}, not yours: what to add`;
  $("against-cuts-heading").textContent = `In yours, not ${theirs}: what to cut`;
  $("against-adds-lede").textContent = adds.length ? (results ? "The biggest win rate boosts first. Faded: too few decks to be sure yet." : "")
    : `Your deck has every card in ${theirs}.`;
  $("against-cuts-lede").textContent = cuts.length ? (results ? "The lowest win rates first." : "")
    : `Every card in your deck is in ${theirs}.`;
  await Promise.all([showAgainstAdds(adds.map(tile)), showAgainstCuts(cuts.map(tile))]);
}

// A commander's tournament decks (results/lists/), or only those that made the top cut, as a shard
// to match a deck with: each named for its record, its number in the lists file as its id
let deckPool = params.get("decks") ?? "public"; // public, tournament or topcut
// The budget for cards to add: in the visitor's currency (null: none), for all of them together or for each
let budget = { amount: Number(params.get("budget")) || null, all: params.get("spend") === "all" };
// A commander's tournament results (decks/results/<key>.json), fetched once however many sections read them
const resultFiles = new Map();
const resultsFile = key => {
  if (!resultFiles.has(key)) resultFiles.set(key, getJson(`decks/results/${key}.json`).catch(err => { resultFiles.delete(key); throw err; }));
  return resultFiles.get(key);
};
const poolFiles = new Map();
const listsFile = key => {
  if (!poolFiles.has(key)) poolFiles.set(key, getJson(`decks/results/lists/${key}.json`).catch(err => { poolFiles.delete(key); throw err; }));
  return poolFiles.get(key);
};
async function tournamentPool(key, topCut) {
  const [{ cards, decks, tournaments = [], events = [] }, { windows }] = await Promise.all([listsFile(key), resultsFile(key)]);
  return Object.assign(decodeShard({ cards, decks: decks.flatMap(([w, games, wins, cut, ...gaps], i) => (topCut && cut !== 2 ? []
    : [[i, `Won ${wins} of ${games} games${cut === 2 ? ", made the top cut" : ""}`, periodName(windows[w]), gaps]])) }),
  { events: events.map(([t, standing]) => [tournaments[t], standing]) }); // each deck's [tournament, standing], for links
}

// === Your decks: the last 12 you got recommendations for, kept in this browser. An entry: { name (a
// link's deck name, or a pasted list's commander), commander (names, " + " between partners), site (a
// link's: Moxfield or Archidekt), art (the first commander's Scryfall id: the printing its line names, else
// the index's), input (the link or list) }.
// A link is its own deck; a pasted list replaces the last list for the same commander
const DECKS_KEY = "decks";
function readDecks() {
  try { return JSON.parse(localStorage.getItem(DECKS_KEY)) ?? []; } catch { return []; }
}
function writeDecks(list) {
  try { localStorage.setItem(DECKS_KEY, JSON.stringify(list)); } catch {}
  showDecks();
}
function saveDeck(deck) {
  const isLink = LINK.test(deck.input.trim());
  const same = d => (isLink ? d.input.trim() === deck.input.trim() : !LINK.test(d.input.trim()) && d.commander === deck.commander);
  writeDecks([deck, ...readDecks().filter(d => !same(d))].slice(0, 12));
}
function showDecks() {
  const decks = readDecks(), current = $("decklist").value.trim();
  $("deck-picker").hidden = !decks.length;
  $("deck-count").textContent = decks.length;
  $("saved-decks").replaceChildren(...decks.map(d => el("div", { className: "saved-deck", ariaCurrent: String(d.input.trim() === current) },
    el("button", { type: "button", className: "pick", onclick: () => {
      $("deck-picker").open = false;
      $("decklist").value = d.input;
      $("deck-form").requestSubmit();
    } },
      d.art ? el("img", { src: artCrop(d.art), alt: "", loading: "lazy" }) : el("span", { className: "no-art" }),
      el("span", {}, el("b", { textContent: d.name }),
        el("small", { textContent: d.site ? `${d.commander} · ${d.site}` : d.name === d.commander ? "Pasted list" : d.commander }))),
    el("button", { type: "button", className: "forget", textContent: "×", title: `Forget ${d.name}`, ariaLabel: `Forget ${d.name}`,
      onclick: () => writeDecks(readDecks().filter(x => x.input !== d.input)) }))));
}
// The menu closes on a click outside it (not a × whose row is gone), or Escape
document.addEventListener("click", e => { if (e.target.isConnected && !$("deck-picker").contains(e.target)) $("deck-picker").open = false; });
$("deck-picker").addEventListener("keydown", e => {
  if (e.key === "Escape" && $("deck-picker").open) { $("deck-picker").open = false; $("deck-picker").querySelector("summary").focus(); }
});

// key: compare with this commander's decks instead of the deck's own commander
async function findSimilar(key) {
  const input = $("decklist").value;
  if (input !== borrowed) try { localStorage.setItem("decklist", input); } catch {}
  // A link goes in the address bar, so the page can be shared or bookmarked
  history.replaceState(null, "", "?" + new URLSearchParams({ deck: LINK.test(input.trim()) ? input.trim() : "",
    ...(fromDeck && (fromDeck.params ?? { from: fromDeck.ref, ...(fromDeck.pilot && { pilot: fromDeck.pilot }) })) }));
  $("deck-results").hidden = true;
  const deck = await readDeck(input);
  if (deck.error) return deckMessage(deck.error);
  deckMessage("Loading decks…");
  const [{ names, lookup, decks, files }, signatures] = await Promise.all([loadDeckData(), getJson("decks/signatures.json")]);
  const parsed = parseDecklist(deck.list, lookup);
  // The commander: as marked in the list, or else the most-played commander among its cards
  let commanders = parsed.commanders;
  // None marked: the cards at the bottom (Moxfield's exports put the commanders there), if they're
  // a commander with decks; or else a guess: the most played pair of partners, or commander, in it
  if (!commanders.length && files.has([...parsed.possible].sort((a, b) => a - b).join("-"))) {
    commanders = parsed.possible;
    for (const c of commanders) parsed.cards.add(c);
  }
  const has = k => k.split("-").every(c => parsed.cards.has(+c));
  const guessed = !commanders.length && (decks.commanders.find(([k]) => k.includes("-") && has(k))
    ?? decks.commanders.find(([k]) => !k.includes("-") && has(k)));
  if (guessed) commanders = guessed[0].split("-").map(Number);
  const mine = [...parsed.cards].filter(c => !BASIC.test(names[c]) && !commanders.includes(c));
  if (!mine.length) return deckMessage("Couldn't find any card names in that list. Paste one card per line, like “1 Sol Ring”.");
  if (input !== borrowed && commanders.length) {
    const commander = commanders.map(c => names[c]).join(" + ");
    const saved = { name: deck.name || commander, commander, ...(deck.site && { site: deck.site }), input };
    const lead = commanders[0], named = parsed.printings.get(lead);
    // The printing's id from its set's prices (as the deck's worth finds it), if that number is this card
    const printed = named ? getSetPrices(named.set).then(set => set[named.number]?.card === lead ? set[named.number].id : null) : Promise.resolve(null);
    printed.then(id => id ?? cardInfo(lead).then(info => info.id)).then(art => saveDeck({ ...saved, art }), () => saveDeck(saved));
  }

  // Lands, only for your own deck: a tournament list or average deck looked at as yours has no basic lands
  const landTags = input !== borrowed ? getLandTags().catch(() => null) : null;
  const ownKey = commanders.length ? [...commanders].sort((a, b) => a - b).join("-") : null;
  const closest = closestCommanders(decks, signatures, mine, 8);
  key ??= files.has(ownKey) ? ownKey : closest[0]?.key;
  if (!key) return deckMessage("Couldn't find any decks like this one yet.");
  const count = decks.commanders.find(c => c[0] === key)[1];
  const shard = decodeShard(await getJson(`decks/${key}.json`));
  // Its commander's tournament results (another commander's say nothing about this deck)
  const tourney = key === ownKey && shard.results ? await resultsFile(key).catch(() => null) : null;
  // The decks to match it with (?decks=): public ones, or its commander's tournament decks, or those
  // that made the top cut, when there are MIN_AVERAGE_DECKS of them
  const totals = tourney?.totals.at(-1);
  const poolSizes = { public: count, ...(totals && { tournament: totals[0], topcut: totals[4] }) };
  const pool = poolSizes[deckPool] >= MIN_AVERAGE_DECKS ? deckPool : "public";
  setParams({ decks: pool === "public" ? null : pool });
  let matched = shard;
  if (pool !== "public") {
    try {
      matched = await tournamentPool(key, pool === "topcut");
    } catch {
      return deckMessage("Couldn't load the tournament decks. Please try again.");
    }
  }
  const poolDecks = { public: "decks", tournament: "tournament decks", topcut: "top-cut tournament decks" }[pool];
  const similar = similarDecks(matched, mine);
  const { adds, cuts, neighbors } = recommend(matched, similar, mine);
  const tags = await landTags;
  const lands = tags && landAdvice(new Map([...parsed.copies].filter(([c]) => !commanders.includes(c))), landFacts(tags));

  // Summary: which deck, whose decks it's compared with, and what wasn't recognized
  const lead = commanderNames(key, names);
  const tw = tourney && firstPeriod(tourney);
  const tested = tourney ? cardResults(tourney, tw) : [];
  tournament = tourney && { lead, period: periodName(tourney.windows[tw]),
    byCard: new Map(tested.map(x => [x.card, { ...x, story: resultTile(x, tourney.totals[tw][0]).story }])) };
  const summary = [];
  const note = text => summary.push(el("span", { className: "muted", textContent: text }));
  if (deck.site) summary.push(el("span", { className: "term-chip", textContent: `${deck.name} (${deck.site})` }));
  summary.push(el("span", { className: "label", textContent: "compared with" }));
  if (totals) { // which of its decks: public, tournament or top cut
    const box = el("span", { className: "chips type-filter", role: "group", ariaLabel: "Compare with" });
    chipRow(box, [["public", "Public decks"], ["tournament", "Tournament decks"], ["topcut", "Top cut"]].map(([s, label]) => {
      const few = poolSizes[s] < MIN_AVERAGE_DECKS;
      return [s, withCount(label, poolSizes[s]), few, few ? `Too few to compare with: ${MIN_AVERAGE_DECKS} decks or more` : ""];
    }), pool, s => { deckPool = s; findSimilar(key).then(() => $("deck-results").scrollIntoView()); });
    summary.push(box);
  } else {
    summary.push(el("a", { className: "term", href: commanderLink(key), textContent: `${count.toLocaleString()} ${lead} decks` }));
  }
  if (ownKey && key !== ownKey && !files.has(ownKey)) {
    note(`There aren't enough ${commanderNames(ownKey, names)} decks yet, so these are the closest commander's.`);
  } else if (!ownKey) {
    note("No commander found in your list. Mark it with *CMDR* to compare with its decks.");
  } else if (guessed && key === ownKey) {
    note("Guessed your commander. Mark it with *CMDR* if that's wrong.");
  } else if (key === ownKey && count < ALIKE_DECKS && shard.alike.length) {
    note(`Only ${decksText(count)} with ${lead} yet: “Decks like yours with other commanders” starts with the most alike, with more decks to compare with.`);
  }
  if (parsed.unknown.length) {
    summary.push(el("span", { className: "muted", title: parsed.unknown.join("\n"),
      textContent: `${parsed.unknown.length} unrecognized ${parsed.unknown.length === 1 ? "line" : "lines"}` }));
  }
  $("deck-summary").replaceChildren(...summary);
  showDeckValue([...mine, ...commanders], parsed.printings).then(() => deckSections(), err => {
    console.error(err); // no prices built: the page goes without
    $("deck-value-panel").hidden = true;
  });

  // Cards to add, within the deck's color identity, filterable by type
  const { identity } = index.columns;
  const colors = (commanders.length ? commanders : [...parsed.cards]).reduce((m, c) => m | identity[c], 0);
  const offered = adds.filter(a => (identity[a.card] & ~colors) === 0);
  const tileOf = a => ({ card: a.card, type: typeOf(a.card), detail: `in ${a.decks} of ${neighbors} decks`, bar: a.decks / neighbors, ...tournamentNote(a.card) });
  const picks = offered.slice(0, MAX_ADDS).map(tileOf);
  $("adds-lede").textContent = `What the ${neighbors} ${poolDecks} most like yours play that yours doesn't, favoring cards they play more than most ${lead} ${poolDecks} do.`;
  // Within a budget (budget= in the visitor's currency, spend=all: for all of them together, else for each),
  // each with a card of yours to take out for it, when the decks compared with are your commander's
  const priceOf = card => index.columns.price[card];
  const drawAdds = () => {
    const { amount, all } = budget;
    setParams({ budget: amount, spend: amount !== null && all ? "all" : null });
    chipRow($("add-budget-for"), [[false, "Each card"], [true, "All together"]], all, v => { budget = { amount, all: v }; drawAdds(); });
    $("add-budget-note").hidden = amount === null;
    if (amount === null) return showAdds(picks);
    const cents = amount / (money.rate ?? 1) * 100;
    const chosen = all ? new Set(spendOn(offered.slice(0, MAX_ADDS), priceOf, cents).map(a => a.card))
      : new Set(offered.filter(a => priceOf(a.card) >= 0 && priceOf(a.card) <= cents).map(a => a.card));
    const within = offered.filter(a => chosen.has(a.card)).slice(0, MAX_ADDS).map(tileOf);
    const swaps = key === ownKey ? pairCuts(matched, similar.slice(0, neighbors).map(r => r.deck), within.map(p => p.card), cuts, typeOf) : new Map();
    const most = money.formatUsd(cents / 100), sum = money.formatUsd(within.reduce((s, p) => s + priceOf(p.card), 0) / 100);
    const cardsText = `${within.length.toLocaleString()} ${within.length === 1 ? "card" : "cards"}`;
    $("add-budget-note").textContent = (!within.length ? `None of the cards to add costs ${most} or less.`
      : all ? `${cardsText} for ${sum} in all: the ones that do the most for ${most}, up to ${MAX_SWAPS}.`
        : `${cardsText} at ${most} or less each.`)
      + (within.length ? ` By each card's cheapest printing.${swaps.size ? " “Instead of” is the card of yours that the similar decks playing it leave out the most." : ""}` : "");
    return showAdds(within.map(p => {
      const swap = swaps.get(p.card);
      const without = swap && (swap.of === 1 ? "the one deck with this card doesn't play"
        : swap.without === swap.of ? `none of the ${decksText(swap.of)} with this card play` : `${swap.without} of the ${decksText(swap.of)} with this card don't play`);
      const instead = swap && `Instead of ${frontName(names[swap.card])}, which ${without}`;
      return { ...p, note: [instead, p.note].filter(Boolean).join(" · ") || undefined };
    }));
  };
  $("add-budget-money").dataset.symbol = money.symbol;
  $("add-budget").value = budget.amount ?? "";
  $("add-budget").oninput = () => {
    const typed = $("add-budget").value.trim();
    budget = { ...budget, amount: typed !== "" && Number(typed) >= 0 ? Number(typed) : null };
    drawAdds();
  };
  await drawAdds();

  // Combos: Commander Spellbook's that this commander's decks play, in your deck or one card from it
  // (a card in your colors, not another commander)
  const inDeck = new Set([...mine, ...commanders]);
  const shardLeaders = key.split("-").map(Number);
  const known = comboDecks(shard, shard.decks.map((_, d) => d), c => shardLeaders.includes(c));
  const away = combo => combo.cards.filter(c => !inDeck.has(c));
  const complete = known.filter(c => !away(c).length);
  const near = known.filter(c => away(c).length === 1 && !shardLeaders.includes(away(c)[0]) && (identity[away(c)[0]] & ~colors) === 0);
  const decksSay = k => `${k.toLocaleString()} ${lead} ${k === 1 ? "deck plays" : "decks play"} it`;
  $("deck-combos-panel").hidden = !shard.combos.length;
  $("deck-combos-lede").textContent = complete.length
    ? `Combos from Commander Spellbook in your deck, of those at least 2% of ${lead} decks play.`
    : `None of the combos at least 2% of ${lead} decks play (from Commander Spellbook) is in your deck.`;
  showRows($("deck-combos"), $("more-deck-combos"), groupCombos(complete).map(g => comboRow(g, decksSay)));
  $("combos-export").hidden = !complete.length;
  $("copy-combos").textContent = "Copy for a primer";
  $("copy-combos").onclick = async () => {
    try {
      await navigator.clipboard.writeText(comboPrimer(complete, names));
      $("copy-combos").textContent = "Copied";
    } catch {
      $("copy-combos").textContent = "Couldn't copy";
    }
  };
  $("near-combos-lede").textContent = near.length
    ? `Combos your deck is one card from (marked), most played first.`
    : `No combo ${lead} decks play is one card from your deck.`;
  showRows($("near-combos"), $("more-near-combos"), near.map(c => comboRow({ core: c.cards, options: [{ card: null, decks: c.decks, combo: c }] },
    decksSay, away(c)[0])));

  // Its bracket: what its cards allow, and what the decks most like it call themselves
  showBracket({ cards: [...inDeck], shard, own: key === ownKey, lead, names, pool,
    alike: pool === "public" ? similar.slice(0, neighbors).map(r => r.deck) : null });

  // Packages this commander's decks play, how much of each your deck has: found the first time they show
  // (that takes a moment for a commander with many decks), drawn at the size they're shown at
  let packages = null, finding = null, combos = null, packageLists = null;
  const shown = deckShown = {};
  delete $("deck-packages").dataset.open;
  $("deck-packages-panel").hidden = false;
  const drawPackages = () => {
    const box = $("deck-packages");
    if (!box.offsetParent) return;
    // Packages or combos, the one picked last
    chipRow($("deck-packages-as"), [["packages", "Packages"], ["combos", "Combos"]], deckPackagesAs, v => {
      deckPackagesAs = v;
      delete box.dataset.open;
      drawPackages();
    });
    const all = shard.decks.map((_, d) => d);
    if (deckPackagesAs === "combos") {
      // Each group of combos as its most played one, its pieces but the commander (as on the commander page)
      if (!combos) {
        const leaders = key.split("-").map(Number), seen = new Set();
        combos = groupCombos(comboDecks(shard, all, c => leaders.includes(c)).filter(c => c.decks && c.decks >= 0.01 * all.length))
          .flatMap(({ options }) => {
            const cards = options[0].combo.cards.filter(c => !leaders.includes(c)), k = cards.join(".");
            if (!cards.length || seen.has(k)) return [];
            seen.add(k);
            return [{ cards, makes: options[0].combo.makes.join(", ") }];
          });
      }
      packageCharts(box, { shard, packages: combos, members: all, names, lead, these: "these decks", noun: "combo",
        least: Math.max(3, 0.01 * all.length), lists: packageLists, w: tw ?? 0, period: tournament?.period ?? "", have: inDeck });
    } else {
      if (!packages) {
        finding ??= commanderPackages(shard, { lands: landsIn(shard), staples: decks.staples ?? [] }).then(found => {
          packages = found;
          if (deckShown === shown) drawPackages();
        });
        box.replaceChildren(el("p", { className: "muted", textContent: "Finding the packages…" }));
        return;
      }
      packageCharts(box, { shard, packages, members: all, names, lead, these: "these decks",
        lists: packageLists, w: tw ?? 0, period: tournament?.period ?? "", have: inDeck });
    }
    if (tourney && !packageLists) listsFile(key).then(data => {
      if (packageLists || deckShown !== shown) return;
      packageLists = data;
      drawPackages();
    }, () => {});
  };

  // Cuts only make sense against decks with your own commander: another's never play its cards
  $("cuts-section").hidden = key !== ownKey;
  const rare = cuts.filter(c => c.share < CUT_BELOW).slice(0, SHOW_CUTS);
  $("cuts-lede").textContent = rare.length ? `Your cards that the most similar ${poolDecks} rarely play, the rarest first.`
    : `None: similar ${poolDecks} play almost all of your cards.`;
  await showCuts(rare.map(c => ({ card: c.card, type: typeOf(c.card), detail: `in ${percent(c.share)} of similar decks`,
    bar: c.share, ...tournamentNote(c.card) })));

  // Lands: what the deck wants, and what decks like it play (top-cut tournament lists too, when there are enough)
  $("deck-lands-panel").hidden = !lands;
  if (lands) {
    const leaders = key.split("-").length;
    const topCut = totals?.[4] >= MIN_AVERAGE_DECKS ? (pool === "topcut" ? matched : await tournamentPool(key, true).catch(() => null)) : null;
    const off = lands.lands - lands.suggested, isLand = c => typeOf(c) === "Land";
    const picks = off < 0
      ? adds.filter(a => isLand(a.card) && (identity[a.card] & ~colors) === 0).sort((a, b) => b.decks - a.decks).slice(0, LAND_PICKS)
        .map(a => ({ card: a.card, type: "Land", detail: `in ${a.decks} of ${neighbors} decks`, bar: a.decks / neighbors, ...tournamentNote(a.card) }))
      : off > 0 ? cuts.filter(c => isLand(c.card)).slice(0, LAND_PICKS)
        .map(c => ({ card: c.card, type: "Land", detail: `in ${percent(c.share)} of similar decks`, bar: c.share, ...tournamentNote(c.card) }))
      : [];
    await showLands(lands, { expected: 100 - commanders.length, picks, typical: [
      [`${poolDecks[0].toUpperCase()}${poolDecks.slice(1)} like yours`,
        medianLands(matched, similar.slice(0, neighbors).map(r => r.deck), leaders, frontIsLand), poolDecks],
      [`${shortNames(key, names)} decks`, medianLands(shard, shard.decks, leaders, frontIsLand), "decks"],
      ...(topCut ? [["Top-cut lists", medianLands(topCut, topCut.decks, leaders, frontIsLand), "lists"]] : []),
    ] });
  }

  // The tournament check: your cards whose decks win less, and cards whose decks win more that you don't play
  $("deck-tournament").hidden = !tourney;
  if (tourney) {
    const decksThere = tourney.totals[tw][0];
    const yours = new Set(mine);
    $("deck-tournament-lede").textContent = `From ${decksThere.toLocaleString()} ${lead} decks in cEDH tournaments in the last ${tournament.period}. `
      + "Each card's decks are measured against the commander's other decks. A card can stand for a style of build, "
      + "so weigh them together rather than one at a time. Open a card for the full numbers.";
    const less = tested.filter(x => yours.has(x.card) && x.lift < 0 && x.evidence <= -SIGNAL).sort((a, b) => a.lift - b.lift);
    const more = tested.filter(x => !yours.has(x.card) && (identity[x.card] & ~colors) === 0 && x.lift > 0 && x.evidence >= SIGNAL)
      .sort((a, b) => b.lift - a.lift);
    $("mine-less-lede").textContent = less.length ? "Decks with these have a lower win rate than decks without them."
      : "None of your cards clearly lowers the win rate of the decks that play it.";
    $("missing-more-lede").textContent = more.length ? "Decks with these have a higher win rate than decks without them."
      : "Every card with a clearly higher win rate is already in your deck.";
    await Promise.all([showMineLess(less.map(x => resultTile(x, decksThere))), showMissingMore(more.map(x => resultTile(x, decksThere)))]);

    // Made the cut, for this deck: its cards whose share of decks differs most between those that made
    // their event's top cut and those that missed it, and the cards those that made it play more that
    // it doesn't (in its colors)
    const groups = await listsFile(key).then(lists => cutGroups(lists, tw), () => null);
    const enough = groups?.every(g => g.decks >= MIN_AVERAGE_DECKS);
    $("deck-cut").hidden = !enough;
    if (enough) {
      const its = playedDifferently(...groups, { only: c => yours.has(c), n: Infinity });
      const missing = playedDifferently(...groups, { only: c => !yours.has(c) && !commanders.includes(c)
        && (identity[c] & ~colors) === 0, n: Infinity }).more;
      $("deck-cut-lede").textContent = `Your cards whose share of decks differs most between ${lead} decks that made their `
        + `event's top cut and those that missed it, in the last ${tournament.period}, and the cards the ones that made it `
        + "play more that yours doesn't. Faded: could well be chance.";
      $("deck-cut-legend").replaceChildren(...vsLegend(groups));
      $("deck-cut-rows").replaceChildren(...vsRows(groups, [["Your cards they play more", its.more],
        ["Your cards they play less", its.less], ["Not in your deck: they play more", missing]], names));
    }
  }

  // The similar decks, each opening to the cards they play that yours doesn't
  const have = new Set(mine);
  const items = foldCopies(similar.filter(r => r.similarity > 0), MAX_DECKS).map((r, i) => {
    const meta = `${r.shared} cards in common · ${pool === "public" ? "updated" : "played in the last"} ${r.deck.updated}`
      + (r.copies ? ` · ${r.copies} near-${r.copies === 1 ? "copy" : "copies"}` : "");
    const details = el("details", {},
      el("summary", {},
        el("span", { className: "sim", textContent: `${Math.round(r.similarity * 100)}%` }),
        el("span", { className: "deck-name", textContent: r.deck.name || "Untitled deck" }),
        pool === "public" ? openDeck(r.deck.id) : compareLink(key, r.deck.id, 0, ...(matched.events?.[r.deck.id] ?? [])),
        el("span", { className: "deck-meta", textContent: meta })));
    details.addEventListener("toggle", () => {
      const theirs = [...r.deck.cards].map(p => matched.cards[p]).filter(c => !have.has(c)).sort((a, b) => a - b);
      details.append(el("div", { className: "deck-body" },
        el("p", { textContent: theirs.length ? `${theirs.length} cards they play that you don't, most popular first:` : "They play no cards you don't." }),
        el("div", { className: "term-items" }, ...theirs.map(c => cardButton(c, names)))));
    }, { once: true });
    return el("li", { hidden: i >= PAGE_DECKS }, details);
  });
  $("similar").replaceChildren(...items);
  $("more-decks").hidden = items.length <= PAGE_DECKS;
  $("more-decks").onclick = () => {
    items.forEach(li => (li.hidden = false));
    $("more-decks").hidden = true;
  };

  // Other commanders, to compare with their decks instead
  const others = closest.filter(c => c.key !== key);
  if (files.has(ownKey) && key !== ownKey) others.unshift({ key: ownKey, decks: decks.commanders.find(c => c[0] === ownKey)[1] });
  // With few decks of its own to go on, the commanders most alike its come first, with more decks to compare with
  if (key === ownKey && count < ALIKE_DECKS && shard.alike.length) {
    const alike = shard.alike.slice(0, 4).map(([k]) => ({ key: k, decks: decks.commanders.find(c => c[0] === k)?.[1] ?? 0 }));
    others.splice(0, others.length, ...alike, ...others.filter(c => !alike.some(a => a.key === c.key)));
  }
  $("others-section").hidden = !others.length;
  $("others").replaceChildren(...others.slice(0, 8).map(c => el("button", {
    type: "button", className: "term", onclick: () => findSimilar(c.key).then(() => $("deck-results").scrollIntoView()),
  }, commanderNames(c.key, names), el("small", { textContent: c.decks.toLocaleString() }))));

  // Against a tournament list, when there's one to compare with
  $("against-panel").hidden = !fromDeck;
  if (fromDeck) await showAgainst(fromDeck, mine, ownKey);

  deckMessage("");
  $("deck-results").hidden = false;
  deckSections = pageSections($("deck-results"), $("deck-views"), [["against", fromDeck?.average ? "Against the average deck"
    : "Against their list"], ["adds", "Cards to add"],
    ["cuts", "Cards to cut"], ["lands", "Lands"], ["bracket", "Bracket"], ["combos", "Combos"], ["packages", "Packages & combos"], ["tournament", "Tournament check"], ["similar", "Similar decks"],
    ["worth", "What it's worth"]], $("deck-how"), {
    against: "Their list against yours: what's in theirs and not yours, and in yours and not theirs, each ranked by how "
      + "the commander's tournament decks with it did against those without.",
    adds: "The decks most like yours (by the cards you share, rare ones counting for more) vote on cards. Cards any "
      + "deck with this commander plays count for less, so the list is what decks like yours play more than usual. "
      + "Tournament decks and Top cut (beside “compared with”) match it with the commander's cEDH tournament lists of "
      + "the last 2 years, or only those that made the top cut, instead of public decks.",
    cuts: "Your cards that the decks most like yours rarely play.",
    lands: landsHow(),
    combos: "Combos from Commander Spellbook that this commander's decks play: in your deck, or one card away (a card "
      + "in your colors).",
    bracket: "The Commander Brackets as Wizards' update of December 14, 2026 has them. By its cards: Game Changers (Scryfall's "
      + `list) none in brackets 1 and 2, up to ${BRACKET_LIMITS.clash} in 3 with none of them fast mana (${FAST_MANA_CHANGERS.join(", ")}), up to `
      + `${BRACKET_LIMITS.highPower} in 4 with ${BRACKET_LIMITS.highPowerFastMana} of them fast mana; two-card combos (Commander Spellbook's, of two cards needing nothing else, among those `
      + "this commander's decks play) and more than one extra turn from bracket 4; mass land denial only in 5 (Scryfall "
      + "Tagger's tags for the last two, and for tutors, which no bracket limits). What a bracket also asks of a deck's intent (how "
      + "many turns before it wins, bracket 1's theme) can't be read from its list. Decks like yours: the brackets the builders of "
      + "the decks most like it gave them on Moxfield and Archidekt, most of them before the update.",
    tournament: "How the commander's cEDH tournament decks with each card did against those without it.",
    similar: "The decks behind these picks, and commanders whose decks play the most of your cards.",
    worth: "Each card at its cheapest printing, now and 30 days and a year ago (over the cards priced then).",
    packages: `Cards ${lead} decks play together far more often than chance (as on the commander page), each package a `
      + "circle, linked when the same decks run them; or their combos (Commander Spellbook's, in 1% of the decks or more), "
      + "the same way. Only the ones your deck runs, all of their cards or at least half (a badge says how many). Pick one "
      + "for its cards and the cards decks with it add most.",
  }, fromDeck ? "against" : "adds", v => v === "packages" && drawPackages());
}
let deckShown = null; // the deck shown last, so what's loaded late for one shown before is dropped

// === Bracket: which of the Commander Brackets a deck's cards allow (bracketCheck), rule by rule, and the
// brackets the decks most like it were given (alike: those decks, null when they're tournament lists) ===
let bracketTags = null; // Tagger's mass land denial, extra turn and tutor cards (index/t/), fetched once
const BRACKET_TAGS = ["tag:mass-land-denial", "tag:extra-turn", "tag:tutor"];
const getBracketTags = () => (bracketTags ??= Promise.all(BRACKET_TAGS.map(t => index.termIndex.has(t)
  ? getJson(`index/t/${index.termIndex.get(t)}.json`).then(gaps => new Set(decodePosting(gaps))) : new Set()))
  .catch(err => { bracketTags = null; throw err; }));
const bracketName = b => (b <= 2 ? "Bracket 1 or 2" : `Bracket ${b}`);
const bracketNote = b => (b <= 2 ? `${BRACKET_NAMES[1]} or ${BRACKET_NAMES[2]}, by what the deck is for` : BRACKET_NAMES[b]);
// The brackets decks have are the ones their builders gave them, most before the update of 2026-12-14
const OLD_BRACKETS = "Most builders chose before December 14, 2026, when 2 was called Core, 3 Upgraded, 4 Optimized and 5 cEDH. "
  + "The old 4 and 5 are both 5 now, and the new 4 is the upper end of the old 3.";
const MIN_GIVEN = 10; // decks like yours giving a bracket: fewer are too few to go on
let bracketShown = null;
async function showBracket({ cards, shard, own, lead, names, alike }) {
  const shown = bracketShown = {};
  const panel = $("deck-bracket-panel");
  let tags;
  try {
    tags = await getBracketTags();
  } catch {
    panel.hidden = false;
    $("bracket-lede").textContent = "Couldn't load what the bracket check needs. Please try again.";
    return;
  }
  if (bracketShown !== shown) return;
  const [landDenial, extraTurns, tutors] = tags;
  const gameChangers = new Set(index.game_changers ?? []);
  const fastMana = new Set(FAST_MANA_CHANGERS.map(n => names.indexOf(n)).filter(c => c >= 0));
  const { least, rules } = bracketCheck(cards, { gameChangers, fastMana, landDenial, extraTurns, tutors, combos: shard.combos });
  const rule = key => rules.find(r => r.key === key);
  const gc = rule("gameChangers"), combos = rule("combos"), mld = rule("landDenial"), turns = rule("extraTurns"), tut = rule("tutors");
  const n = (k, one, many = `${one}s`) => `${k.toLocaleString()} ${k === 1 ? one : many}`;
  const fastText = gc.fast.length ? `${gc.fast.length} of them fast mana` : "none of them fast mana";
  $("bracket-lede").textContent = "Which of the Commander Brackets (as Wizards' update of December 14, 2026 has them) your deck's "
    + "cards allow, rule by rule. A bracket also asks about intent, like how many turns your deck takes to win, which a list "
    + "can't show: talk it over with your table.";

  // The verdict, its Game Changers, and what decks like it call themselves
  const given = alike && givenBrackets(alike);
  const mostGiven = given?.given >= MIN_GIVEN ? given.counts.reduce((best, c) => (c[1] > best[1] ? c : best)) : null;
  $("bracket-stats").replaceChildren(
    statTile("Its cards allow", bracketName(least), bracketNote(least)),
    statTile("Game Changers", String(gc.cards.length), gc.cards.length ? fastText : "none in the deck"),
    ...(mostGiven ? [statTile("Decks like yours say", `Bracket ${mostGiven[0]}`,
      `${mostGiven[1].toLocaleString()} of the ${given.given.toLocaleString()} that give one (of the ${alike.length.toLocaleString()} most alike)`)] : []));

  // A row per rule: what decides it, and its cards
  const cardsRow = list => (list.length ? [el("div", { className: "combo-cards" }, ...list.map(c => miniCard(c)))] : []);
  const row = (title, verdict, over, text, extra = []) => el("li", {},
    el("h3", {}, title, el("small", { className: over ? "over" : "", textContent: verdict })), el("p", { textContent: text }), ...extra);
  const allows = b => (b <= 2 ? "any bracket" : b === 5 ? "bracket 5 only" : `bracket ${b} and up`);
  const { clash, highPower, highPowerFastMana } = BRACKET_LIMITS;
  const gcText = !gc.cards.length ? "None in your deck, so this allows any bracket."
    : gc.least === 3 ? `${n(gc.cards.length, "Game Changer")}, ${fastText}: bracket 3 allows up to ${clash}, none of them fast mana.`
    : gc.least === 4 ? `${n(gc.cards.length, "Game Changer")}, ${fastText}: bracket 3 allows ${clash} with none fast mana, and 4 allows up to ${highPower}, ${highPowerFastMana} of them fast mana.`
    : `${n(gc.cards.length, "Game Changer")}, ${fastText}: more than bracket 4 allows (${highPower}, ${highPowerFastMana} of them fast mana), so only 5.`;
  const ofCombos = `of the ${n(shard.combos.length, "Commander Spellbook combo")} ${own ? lead : `${lead} (the closest commander's)`} decks play most`;
  $("bracket-rules").replaceChildren(
    row("Game Changers", allows(gc.least), gc.least > 3, gcText, cardsRow(gc.cards)),
    row("Two-card combos", allows(combos.least), combos.least > 3, combos.combos.length
      ? `${n(combos.combos.length, "two-card combo")} in your deck, ${ofCombos}: brackets 1 to 3 don't allow them when you mean to win with them. A combo that needs an opponent's cards doesn't count.`
      : `None in your deck, ${ofCombos}. Combos fewer of these decks play aren't checked.`,
    combos.combos.length ? [el("div", { className: "combo-cards" }, ...combos.combos.map(c => el("span", { className: "pair-row" }, ...joined(c.cards.map(x => miniCard(x))))))] : []),
    row("Mass land denial", allows(mld.least), mld.least > 3, mld.cards.length
      ? `${n(mld.cards.length, "card")} that Scryfall Tagger marks as mass land denial, which only bracket 5 allows.`
      : "None in your deck (by Scryfall Tagger's mass land denial tag).", cardsRow(mld.cards)),
    row("Extra turns", allows(turns.least), turns.least > 3, !turns.cards.length ? "None in your deck (by Scryfall Tagger's extra turn tag)."
      : turns.cards.length === 1 ? "1 card that takes an extra turn: any bracket, as long as you don't mean to take more than one."
      : `${n(turns.cards.length, "card")} that take extra turns: brackets 1 to 3 ask that you don't mean to take more than one, so 4 unless you don't.`,
    cardsRow(turns.cards)),
    row("Tutors", "no limit", false, tut.cards.length ? `${n(tut.cards.length, "tutor")} (Scryfall Tagger's tutor tag): no bracket limits them, but a table will want to know.`
      : "None in your deck (by Scryfall Tagger's tutor tag). No bracket limits them.",
    tut.cards.length ? [el("div", { className: "term-items" }, ...tut.cards.map(c => cardButton(c, names)))] : []));

  // The brackets decks like it were given
  $("bracket-given-box").hidden = !alike;
  if (alike) {
    $("bracket-given-lede").textContent = given.given && given.given < MIN_GIVEN
      ? `Only ${n(given.given, "deck")} of the ${alike.length.toLocaleString()} most like yours ${given.given === 1 ? "was" : "were"} given a bracket by ${given.given === 1 ? "its builder" : "their builders"}: too few to go on.`
      : given.given
      ? `The brackets their builders gave ${given.given.toLocaleString()} of the ${alike.length.toLocaleString()} decks most like yours (the rest gave none). ${OLD_BRACKETS}`
      : `None of the ${alike.length.toLocaleString()} decks most like yours was given a bracket by its builder.`;
    $("bracket-given").replaceChildren(...(given.given >= MIN_GIVEN ? given.counts.map(([b, k]) => el("li", {},
      el("span", { textContent: `${b} ${BRACKET_NAMES[b]}` }),
      el("span", { className: "bar" }, el("span", { style: `width:${(k / given.given) * 100}%` })),
      el("small", { textContent: `${percent(k / given.given)} (${n(k, "deck")})` }))) : []));
  }
  panel.hidden = false;
  deckSections(); // its button, if the page's sections were drawn before this was ready
}

// What landAdvice needs to know of a card: whether its front is a land or it has one on its back, its
// mana value, and whether Scryfall Tagger has it as ramp, a ritual or card draw (index/t/ LAND_TAGS, fetched once)
let landTagData = null;
const getLandTags = () => (landTagData ??= Promise.all(LAND_TAGS.map(t => getJson(`index/t/${index.termIndex.get(t)}.json`)
  .then(gaps => new Set(decodePosting(gaps))))).catch(err => { landTagData = null; throw err; }));
const frontIsLand = card => typeOf(card) === "Land";
const landFacts = ([ramp, ritual, advantage, cantrip, donate]) => card => ({
  land: frontIsLand(card), spellLand: !frontIsLand(card) && Boolean(index.columns.types[card] & (1 << index.types.indexOf("Land"))),
  cmc: index.columns.cmc[card], ramp: ramp.has(card) && !donate.has(card), ritual: ritual.has(card), draw: advantage.has(card) || cantrip.has(card),
});

// The Lands section. Stat tiles: the count landAdvice suggests, the deck's, and what other decks typically play
// (typical: [[label, medianLands(), "decks" or "lists"]]). Then the lands to add or to cut to get there (picks:
// gallery tiles), and where the count comes from: the curve, and the cards that stand in for lands
const STAND_INS = [ // [row key, chip, what they are, what each counts as]
  ["fast", "Fast mana", "Ramp costing 0 or 1 (rituals aside)", "¾ of a land"],
  ["cheap", "Cheap ramp and card draw", "Ramp and card draw costing 2 or less", "about ¼ of a land"],
  ["spellLands", "Spells with a land on the back", "Spells that can be played as a land instead", "half a land"],
];
let landsWhy = "fast"; // the stand-ins shown
// Lands' "How these are worked out", the formula in MathML (browsers draw it themselves)
const mBar = '<mover accent="true"><mi>m</mi><mo>―</mo></mover>'; // ― (U+2015): the bar that shows over m
const landsHow = () => Object.assign(document.createElement("span"), { innerHTML: "Frank Karsten's formula for 99-card decks, "
  + "with fast mana and spells with a land on the back counting for more:"
  + `<math display="block"><mtext>lands</mtext><mo>=</mo><mn>31.42</mn><mo>+</mo><mn>3.13</mn><mspace width="0.2em"/>${mBar}`
  + '<mo>−</mo><mfrac><mn>3</mn><mn>4</mn></mfrac><mi>f</mi><mo>−</mo><mn>0.28</mn><mspace width="0.2em"/><mi>c</mi>'
  + "<mo>−</mo><mfrac><mn>1</mn><mn>2</mn></mfrac><mi>s</mi></math>"
  + '<span class="formula-terms">'
  + `<math>${mBar}</math><span>the average mana value of the cards that aren't lands</span>`
  + "<math><mi>f</mi></math><span>fast mana: ramp costing 0 or 1, rituals aside</span>"
  + "<math><mi>c</mi></math><span>the other ramp and card draw costing 2 or less</span>"
  + "<math><mi>s</mi></math><span>spells with a land on the back</span></span>"
  + "Rounded to a whole land. Karsten counts fast mana as 0.28 "
  + "like any cheap ramp: over 142,000 public decks, at 0.28 cEDH decks played 5 lands under the formula and casual ones 2, "
  + "and at ¾ every bracket is about as far under it. Ramp and card draw are Scryfall Tagger's tags. What decks typically "
  + "play is the middle of their land counts (basic lands are what's left of 100 after the commander and the other cards). "
  + "Lands to add are the ones the decks most like yours play that yours doesn't; lands to cut, yours they play least." });
const LAND_PICKS = 12; // lands to add or cut: plenty for a deck a few lands off
const landsText = n => `${n.toLocaleString()} ${n === 1 ? "land" : "lands"}`;
// Lands to the nearest half, in words: "about 2½ lands"
function aboutLands(x) {
  const h = Math.round(x * 2) / 2;
  return h ? `about ${Math.floor(h) || ""}${h % 1 ? "½" : ""} ${h > 1 ? "lands" : "land"}` : "under half a land";
}
function showLands(advice, { expected, typical, picks }) {
  const { lands, suggested } = advice, off = lands - suggested;
  $("lands-lede").textContent = "How many lands your deck wants for its mana curve and the cheap ramp and card draw it plays."
    + (advice.cards !== expected ? ` Your list has ${advice.cards} cards besides the commander, not ${expected}, so this is for what's there.` : "");
  $("lands-stats").replaceChildren(
    statTile("Suggested", landsText(suggested), "for its curve and ramp"),
    statTile("Your deck", landsText(lands), off ? `${Math.abs(off)} ${off < 0 ? "fewer" : "more"} than suggested` : "just as suggested"),
    ...typical.filter(([, t]) => t.decks).map(([label, t, noun]) =>
      statTile(label, landsText(Math.round(t.median)), `typical of ${t.decks.toLocaleString()} ${noun}`)));

  // Short of it: lands the decks most like it play; over it: its lands they play least
  $("land-picks-box").hidden = !off;
  if (off) {
    const by = `${landsText(Math.abs(off))}`;
    $("land-picks-heading").textContent = off < 0 ? "Lands to add" : "Lands to cut";
    $("land-picks-lede").textContent = off < 0
      ? `Your deck is ${by} short. ` + (picks.length ? "The lands the decks most like yours play that yours doesn't, "
        + "the most played first. A basic land does the job too." : "The decks most like yours play no lands yours doesn't: add basic lands.")
      : `Your deck has ${by} more than suggested. ` + (picks.length ? "Your lands the decks most like yours play least, "
        + "the least played first. Or cut a basic land." : "Cut basic lands.");
    showLandPicks(picks);
  }

  // Where it comes from: the curve calls for so many lands, and cheap ramp and card draw stand in for some
  const curveLands = Math.round(advice.rows.filter(r => r.key === "base" || r.key === "curve").reduce((t, r) => t + r.amount, 0));
  const standIn = curveLands - suggested;
  $("lands-why-heading").textContent = `Where ${suggested} comes from`;
  $("lands-curve-lede").textContent = `Its curve: the ${advice.spells} cards that aren't lands cost ${advice.mv.toFixed(1)} on average, `
    + `which on its own calls for about ${landsText(curveLands)}.`;
  const most = Math.max(...advice.curve, 1);
  $("mana-curve").ariaLabel = "Cards that aren't lands by mana value: " + advice.curve.map((k, mv) => `${mv === 7 ? "7 or more" : mv}: ${k}`).join(", ");
  $("mana-curve").replaceChildren(...advice.curve.map((k, mv) => el("div", { className: "col" },
    el("span", { textContent: k || "" }),
    el("span", { className: "bar", style: `height:calc(${k / most} * (100% - 40px))` }),
    el("span", { className: "mv", textContent: mv === 7 ? "7+" : String(mv) }))));
  const groups = STAND_INS.map(([key, label, what, each]) => ({ key, label, what, each, row: advice.rows.find(r => r.key === key) }))
    .filter(g => g.row.n);
  $("lands-why-lede").textContent = !groups.length ? "None of its cards is ramp or card draw costing 2 or less, so nothing stands in for a land."
    : standIn > 0 ? `These cards stand in for ${standIn} of those, leaving ${suggested}:`
    : "These cards stand in for less than one of those:";
  if (!groups.some(g => g.key === landsWhy)) landsWhy = groups[0]?.key;
  const pick = () => {
    const g = groups.find(x => x.key === landsWhy);
    chipRow($("lands-why-as"), groups.map(x => [x.key, withCount(x.label, x.row.n)]), landsWhy, k => { landsWhy = k; pick(); });
    $("lands-group-lede").textContent = g ? `${g.what}. Each counts as ${g.each}: ${aboutLands(-g.row.amount)} for `
      + `${g.row.n === 1 ? "this one" : `these ${g.row.n}`}.` : "";
    return showLandsWhy(g ? g.row.cards.map(c => ({ card: c, type: typeOf(c), detail: `mana value ${index.columns.cmc[c]}` })) : []);
  };
  return pick();
}
let deckSections = () => {}; // shows the deck's sections again, as one fills in later (its worth)

// A gallery of cards with a type filter, PAGE_ADDS cards at a time. Returns a function that
// shows picks: [{card, type, detail, bar}]
const typeLabel = t => (t === "All" ? "All" : TYPE_PLURALS[t] ?? `${t}s`);
function typedGallery(types, gallery, more) {
  let view;
  async function show() {
    const current = view;
    const counts = {};
    for (const p of current.picks) counts[p.type] = (counts[p.type] ?? 0) + 1;
    chipRow(types, ["All", ...TYPE_ORDER, "Other"].filter(t => t === "All" || counts[t])
      .map(t => [t, withCount(typeLabel(t), t === "All" ? current.picks.length : counts[t])]),
    current.type, t => { view = { ...current, type: t, shown: PAGE_ADDS }; show(); });
    const list = current.type === "All" ? current.picks : current.picks.filter(p => p.type === current.type);
    const page = list.slice(0, current.shown);
    const infos = await Promise.all(page.map(a => cardInfo(a.card)));
    if (current !== view) return; // filtered again while loading
    gallery.replaceChildren(...page.map((a, i) => cardTile(a.card, a.id ? { ...infos[i], id: a.id } : infos[i],
      a.detail, a.bar, i % PAGE_ADDS, a)));
    more.hidden = current.shown >= list.length;
  }
  more.onclick = () => {
    view = { ...view, shown: view.shown + PAGE_ADDS };
    show();
  };
  return picks => {
    view = { picks, type: "All", shown: PAGE_ADDS };
    return whenShown(gallery, show);
  };
}
const showAdds = typedGallery($("add-types"), $("adds"), $("more-adds"));
const showCuts = typedGallery($("cut-types"), $("cuts"), $("more-cuts"));
const showMineLess = typedGallery($("mine-less-types"), $("mine-less"), $("more-mine-less"));
const showMissingMore = typedGallery($("missing-more-types"), $("missing-more"), $("more-missing-more"));
const showLandPicks = typedGallery($("land-picks-types"), $("land-picks"), $("more-land-picks"));
const showLandsWhy = typedGallery($("lands-why-types"), $("lands-why"), $("more-lands-why"));

// === Commanders: every commander with decks, and what their decks play ===
const PAGE_COMMANDERS = 30;
const SIGNATURE_SHOWN = 60;
const PAGE_LISTS = 20;
const MIN_AVERAGE_DECKS = 10; // tournament decks (or top cuts) for an average of them
const ALIKE_DECKS = 50; // as build_decks.py: a commander with fewer has its alike commanders as a first guess
const BRACKETS = ["Any", ...BRACKET_NAMES.slice(1).map((name, i) => `${i + 1} ${name}`)];
const BASIC_OF = { W: "Plains", U: "Island", B: "Swamp", R: "Mountain", G: "Forest" };
const commanderMessage = text => {
  $("commander-message").textContent = text;
  $("commander-message").hidden = !text;
};
let packagesAs = null; // a commander's packages as a "graph" or a "list" (null: a graph, if there are enough)
let combosAs = null; // the same for its combos
let deckPackagesAs = "packages"; // the deck page's packages graph: of "packages" or "combos"
const commanderLink = key => "?" + new URLSearchParams({ commander: commanderParam(key) });
// From tournament results (the Tournaments page, a pilot's): the commander's page on its Tournaments tab,
// its cEDH decks (bracket 5) picked
const tournamentLink = key => `${commanderLink(key)}&view=tournaments&bracket=5`;

// Changes some of the URL's parameters (null: leaves it out), so a view is a link to share
// A page's sections, one at a time: `views` ([[name, label]]) as buttons in `box`, and in `root`
// each one's elements (data-<attr>="name") shown only for it, and controls some of them share
// (data-<attr>s="name name ...") only for those. pick(name): another was picked
function showSections(root, box, views, current, pick, attr = "view") {
  for (const e of root.querySelectorAll(`[data-${attr}]`)) e.hidden = e.dataset[attr] !== current;
  for (const e of root.querySelectorAll(`[data-${attr}s]`)) e.hidden = !e.dataset[`${attr}s`].split(" ").includes(current);
  chipRow(box, views, current, pick);
  intoRow(box, box.querySelector('[aria-pressed="true"]'));
}
// Scrolls a phone's sideways row (a page's sections, the site's parts) to show the one picked, when it's off the edge
function intoRow(row, picked) {
  if (picked) row.scrollLeft = Math.max(0, picked.offsetLeft - row.offsetLeft - (row.clientWidth - picked.offsetWidth) / 2);
}

// A page's sections (showSections), the one in the URL (view=) shown and kept there. views:
// [[name, label]], those with nothing in them (every panel hidden) left out; how: {name: text} for
// howBox; first: the one shown first when it's there. Returns a function that shows them again,
// for when a section's panels change, or with a name, to show that one. onShow(name): called once it shows,
// to draw what's drawn at its size
function pageSections(page, box, views, howBox, how, first = null, onShow = () => {}) {
  let view = new URLSearchParams(location.search).get("view");
  const draw = (pick = null) => {
    if (pick) {
      view = pick;
      setParams({ view: pick });
    }
    const shown = views.filter(([v]) => [...page.querySelectorAll(`[data-view="${v}"] .panel`)].some(p => !p.hidden));
    if (!shown.some(([v]) => v === view)) view = shown.some(([v]) => v === first) ? first : shown[0]?.[0];
    showSections(page, box, shown, view, draw);
    howBox.replaceChildren(how[view] ?? ""); // text, or a node (lands' formula)
    onShow(view);
  };
  draw();
  return draw;
}

// Back to the top of the page, smoothly unless the visitor would rather not
$("to-top").onclick = () => scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

function setParams(changes) {
  const url = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(changes)) v === null ? url.delete(k) : url.set(k, v);
  history.replaceState(null, "", "?" + url);
}

// Partners, overlapped: the one behind shows its name and cost above the other. A swap button over the
// top right of tile (the pair, or the tile holding it: beside it, as a button can't be in a link) brings
// the one behind forward; focusing a card does too, until focus moves on
function overlap(cards, className = "", tile = null) {
  const pair = el("span", { className: `pair ${className}` }, ...cards);
  let chosen = false; // the second in front
  const show = second => {
    if (cards[0].classList.contains("back") === second) return;
    pair.classList.add("shuffled");
    cards[0].classList.toggle("back", second);
    cards[1].classList.toggle("back", !second);
  };
  cards[1].classList.add("back");
  pair.addEventListener("focusin", e => show(cards[1].contains(e.target)));
  pair.addEventListener("focusout", () => show(chosen));
  const swap = el("button", { type: "button", className: "flip swap", ariaLabel: "Swap commanders", title: "Swap commanders",
    ariaPressed: "false", textContent: "⇄" });
  swap.onclick = () => {
    show(chosen = !chosen);
    swap.ariaPressed = String(chosen);
  };
  return el("div", { className: "flip-wrap" }, tile ? tile(pair) : pair, swap);
}

// A gallery of commanders, PAGE_COMMANDERS at a time, each opening its page. Returns a function
// that shows a list: [{key, name, detail}]
function commanderGallery(gallery, moreButton) {
  let list = [];
  let shown = 0;
  const more = async () => {
    const current = list;
    moreButton.hidden = true;
    const page = current.slice(shown, shown + PAGE_COMMANDERS);
    const infos = await Promise.all(page.map(c => Promise.all(c.key.split("-").map(k => cardInfo(+k)))));
    if (current !== list) return; // shown another list while loading
    gallery.append(...page.map((c, i) => {
      const imgs = infos[i].map(info => {
        const img = cardImg("");
        img.src = imageUrl(info.id);
        return img;
      });
      const tile = art => { // c.href: where it links (null: nowhere); c.detail: a line, or several; c.faint: too little to go on
        const a = el("a", { className: c.faint ? "card faint" : "card", ...(c.href !== null && { href: c.href ?? commanderLink(c.key) }), title: c.name }, art,
          el("span", { className: "card-name", textContent: c.name }),
          el("span", { className: "card-meta" }, ...[c.detail].flat().map(text => el("span", { textContent: text }))));
        a.style.setProperty("--i", i);
        return a;
      };
      return imgs.length > 1 ? overlap(imgs, "card-art", tile) : withFlip(tile(el("span", { className: "card-art" }, ...imgs)), imgs[0], infos[i][0]);
    }));
    shown += page.length;
    moreButton.hidden = shown >= current.length;
  };
  moreButton.onclick = more;
  return items => {
    list = items;
    shown = 0;
    gallery.replaceChildren();
    return whenShown(gallery, more);
  };
}
const showCommanderList = commanderGallery($("commanders"), $("more-commanders"));
const showAlike = commanderGallery($("alike"), $("more-alike"));

async function showCommanders() {
  const { names, decks } = await loadDeckData();
  const all = decks.commanders.map(([key, count]) => ({ key, name: commanderNames(key, names), detail: `${count.toLocaleString()} decks` }));
  $("random-commander").onclick = () => (location.search = commanderLink(pick(all).key));
  // The Trends filters, over all time
  $("commander-list").insertBefore($("trend-form"), $("commanders"));
  const trends = { themes: [] }; // filled in once the filters are used
  const readFilters = trendFilters(trends, ["commanders"]);
  const update = () => {
    const f = readFilters(0);
    const kept = f.active && trends.commanders && new Set(filterCommanders(trends.commanders, f).map(c => c.key));
    const q = $("commander-filter").value.trim().toLowerCase();
    const matches = all.filter(c => (!kept || kept.has(c.key)) && c.name.toLowerCase().includes(q));
    $("commander-count").textContent = `${matches.length.toLocaleString()} ${matches.length === 1 ? "commander" : "commanders"}`
      + (q || f.active ? "" : ` · ${decks.decks.toLocaleString()} decks`);
    showCommanderList(matches);
  };
  $("commander-filter").oninput = update;
  $("trend-form").addEventListener("input", update);
  update();
  whenFiltering(trends, update);
  commanderMessage("");
  $("commander-list").hidden = false;
}

// Cards grouped by type (as card numbers), each opening its details
function typeGroups(cards, names) {
  const by = new Map();
  for (const c of cards) by.set(typeOf(c), [...(by.get(typeOf(c)) ?? []), c]);
  return [...TYPE_ORDER, "Other"].filter(t => by.has(t)).map(t => el("div", { className: "type-group" },
    el("h3", {}, typeLabel(t), el("small", { textContent: by.get(t).length })),
    el("div", { className: "term-items" }, ...by.get(t).sort((a, b) => a - b).map(c => cardButton(c, names)))));
}

const showPlayed = typedGallery($("played-types"), $("played"), $("more-played"));
const showSignature = typedGallery($("signature-types"), $("signature"), $("more-signature"));
// Scryfall Tagger tags, readably: "gives-pp-counters" -> "Gives +1/+1 counters"
// Combos and packages, PAGE_COMBOS at a time. rows: [{cards: elements, meta: text and elements, how:
// async () => elements explaining it, test: cards to test}]. test: showResults' tester. "How it works" and "Test
// in tournaments" each open a box in the row.
const PAGE_COMBOS = 10;
function showRows(list, more, rows, test = null) {
  let shown = 0;
  list.replaceChildren();
  // A button that opens a box under the row with what show() gives, the first time it's opened
  const opener = (label, show) => {
    const box = el("div", { className: "combo-box", hidden: true });
    const button = el("button", { type: "button", className: "link-button", textContent: label, ariaExpanded: "false",
      onclick: async () => {
        const open = button.ariaExpanded !== "true";
        button.ariaExpanded = String(open);
        box.hidden = !open;
        if (open && !box.childElementCount) {
          box.append(el("p", { className: "muted", textContent: "Loading…" }));
          box.replaceChildren(...await show());
        }
      } });
    return [button, box];
  };
  const row = r => {
    const opens = [r.how && opener("How it works", r.how), ...(r.more ?? []).map(([label, show]) => opener(label, show)),
      test && r.test && opener("Test in tournaments", () => test(r.test)
        .catch(() => [el("p", { className: "muted", textContent: "Couldn't load the tournament decks." })]))].filter(Boolean);
    return el("li", {}, el("div", { className: "combo-cards" }, ...r.cards),
      el("p", { className: "combo-meta" }, ...r.meta),
      ...(opens.length ? [el("p", { className: "combo-meta combo-actions" }, ...opens.flatMap(([button], i) => [...(i ? [" · "] : []), button]))] : []),
      ...opens.map(([, box]) => box));
  };
  more.onclick = () => {
    list.append(...rows.slice(shown, shown + PAGE_COMBOS).map(row));
    shown += PAGE_COMBOS;
    more.hidden = shown >= rows.length;
  };
  more.onclick();
}
const joined = (items, by = "+") => items.flatMap((x, i) => (i ? [el("span", { className: "plus", textContent: by }), x] : [x]));
// A small card image that opens the card, with a caption under it (optional). Looked up once near the
// screen: lists make their rows (and so these) ahead of showing them, and a hidden section's aren't near it
const lookUps = new WeakMap();
const nearScreen = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    nearScreen.unobserve(e.target);
    lookUps.get(e.target)();
  }
}, { rootMargin: "600px" });
function miniCard(card, caption = "", className = "") {
  const img = cardImg("");
  const tile = el("button", { type: "button", className: `card mini ${className}` }, el("span", { className: "card-art" }, img),
    ...(caption ? [el("span", { className: "card-meta", textContent: caption })] : []));
  lookUps.set(tile, () => cardInfo(card).then(info => {
    img.alt = tile.title = info.name;
    img.src = imageUrl(info.id);
    tile.onclick = () => openCard(info.id, card);
  }));
  nearScreen.observe(tile);
  return tile;
}
// A row for a group of combos (see groupCombos): its cards, the one that differs as choices (each with
// its decks), the other pieces it needs, and what it makes. decks(k): how to say how many decks play
// it. missing: a card to add, marked (one card away)
function comboRow({ core, options }, decks, missing = null) {
  const card = (c, caption = "") => (c === missing ? miniCard(c, "Not in your deck", "missing") : miniCard(c, caption));
  const first = options[0].combo;
  const choices = options.length > 1 ? [el("span", { className: "choices" },
    ...joined(options.map(o => card(o.card, `${o.decks.toLocaleString()} ${o.decks === 1 ? "deck" : "decks"}`)), "or"))] : [];
  return {
    cards: [...joined([...core.map(c => card(c)), ...choices]),
      ...first.needs.map(n => el("span", { className: "plus need", textContent: `+ any ${n}` }))],
    meta: [`${decks(options[0].decks)} · ${first.makes.join(", ") || "a combo"}`],
    how: () => comboSteps(first, options.length > 1 && options[0].card),
    test: first.cards,
  };
}
// Text with mana symbols ({G}, {2/W}, {T}) as Scryfall's images
const withSymbols = text => text.split(/(\{[^}]+\})/).filter(Boolean).map(part => (/^\{.+\}$/.test(part)
  ? el("img", { className: "mana", alt: part, src: `https://svgs.scryfall.io/card-symbols/${part.slice(1, -1).replace("/", "")}.svg` })
  : part));
// How a combo works, from Commander Spellbook: what it needs first, then its steps. choice: the card
// these steps are for, of a group's choices
async function comboSteps({ id, how }, choice) {
  const lines = text => text.split("\n").map(t => t.trim()).filter(Boolean);
  const before = [...lines(how.easy), ...lines(how.notable), ...(how.mana ? [`${how.mana} available.`] : [])];
  return [
    ...(choice ? [el("p", { className: "muted", textContent: `With ${(await cardInfo(choice)).name}; the others work the same way.` })] : []),
    ...(before.length ? [el("h4", { textContent: "First" }), el("ul", {}, ...before.map(t => el("li", {}, ...withSymbols(t))))] : []),
    el("h4", { textContent: "Then" }),
    el("ol", {}, ...lines(how.steps).map(t => el("li", {}, ...withSymbols(t)))),
    el("p", { className: "muted" }, "From ",
      el("a", { href: `https://commanderspellbook.com/combo/${id}/`, target: "_blank", rel: "noopener", textContent: "Commander Spellbook ↗" })),
  ];
}

function tagLabel(tag) {
  const label = tag.replaceAll("-", " ").replace(/\bpp\b/g, "+1/+1").replace(/\bmm\b/g, "−1/−1");
  return label[0].toUpperCase() + label.slice(1);
}

// A commander's page, by what its address calls it. Its name comes from leaders.json, so what shows first (its
// signature and most played cards) doesn't wait for every card's name; the rest of the page does (see below)
async function openCommander(who) {
  const basics = loadDeckBasics(), all = getNames();
  for (const p of [basics, all]) p.catch(() => {}); // awaited, and their errors shown, below
  await getLeaders().catch(() => {});
  let key = keyFromParam(who, slugs);
  if (!key?.split("-").every(c => linkNames?.[c])) { // not one of them, or no such file: look through every card
    await all;
    key = keyFromParam(who, slugs);
  }
  const shard = key && getJson(`decks/${key}.json`); // no need to wait for the index
  shard?.catch?.(() => {});
  // Links that open on another part of the page need every card's name first
  if (params.has("view") || params.has("results") || params.has("package") || params.get("bracket") === "5") await all;
  await showCommander(key, await basics, shard);
}
async function showCommander(key, decks, file) {
  const names = linkNames; // the commanders' names, and once getNames is done, every card's
  const allNamed = namesIn;
  const entry = decks.commanders.find(c => c[0] === key);
  if (!entry) {
    await showCommanders();
    return commanderMessage("There aren't enough decks with that commander yet. Here are the commanders that have some.");
  }
  const lead = commanderNames(key, names);
  setParams({ commander: commanderParam(key) }); // an older link's numbers, as names: copied, it stays put
  document.title = `${lead} · PlainSight`;
  const leaders = key.split("-").map(Number);
  const [shard, infos] = await Promise.all([file.then(decodeShard), Promise.all(leaders.map(cardInfo))]);
  const results = shard.results ? await resultsFile(key).catch(() => null) : null;
  const n = shard.decks.length;
  cardContext = { key, lead, shard, names, results: !!results };

  const art = infos.map(({ name, id }, i) =>
    el("button", { type: "button", className: "card", onclick: () => openCard(id, leaders[i]) }, el("img", { src: imageUrl(id), alt: name })));
  $("commander-opening").replaceChildren(...infos.map(({ id }) => el("img", { src: artCrop(id), alt: "" })));
  $("commander-art").replaceChildren(art.length > 1 ? overlap(art) : withFlip(art[0], art[0].querySelector("img"), infos[0]));
  const identity = leaders.reduce((m, c) => m | index.columns.identity[c], 0);
  const colors = [..."WUBRG"].filter((_, i) => identity & (1 << i));
  $("commander-name").textContent = lead;
  $("commander-meta").textContent = [`${n.toLocaleString()} decks`, colors.map(c => COLOR_NAMES[c]).join(", ") || "Colorless",
    shard.price >= 0 && `typical deck ${money.formatUsd(shard.price / 100)}`, shard.bracket && `bracket ${shard.bracket}`]
    .filter(Boolean).join(" · ");
  // How often it leads a cEDH tournament deck against a public one: who it's built for
  $("commander-events").hidden = true;
  // Fetched once the page shows (results/index.json is over 200 KB), so it doesn't hold up the decks
  const showEvents = () => shard.results && getResultsIndex().then(all => {
    const w = all?.windows.indexOf(365) ?? -1, row = all?.commanders.find(c => c[0] === key);
    const ours = row?.[1][w * 6], field = all?.field[w]?.[0];
    if (w < 0 || !ours || !field || cardContext?.key !== key) return;
    const inEvents = ours / field, inPublic = entry[1] / decks.decks, times = inEvents / inPublic;
    const pct = x => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;
    $("commander-events").textContent = `In ${pct(inEvents)} of the last year's cEDH tournament decks (${ours.toLocaleString()}) `
      + `and ${pct(inPublic)} of public decks (${entry[1].toLocaleString()}): `
      + (times >= 1.5 ? `${Math.round(times)} times as common in tournaments`
        : times <= 2 / 3 ? `${Math.round(1 / times)} times as common in public decks` : "about as common in both");
    $("commander-events").hidden = false;
  });
  // What its decks are known for, each finding more commanders like it on Trends
  $("commander-themes").hidden = !shard.themes.length;
  $("commander-themes").replaceChildren(el("span", { className: "label", textContent: "Known for" }),
    ...shard.themes.map(t => el("a", { className: "term", textContent: tagLabel(t),
      href: "?" + new URLSearchParams({ trends: "", w: "all", theme: tagLabel(t) }) })));

  // Builds: lands are left out of telling them apart (they mostly show a deck's budget)
  const lands = landsIn(shard);
  // Each build is named for the Tagger tag it leans on most that a bigger build isn't named for;
  // failing that, a word its deck names share, or its most distinctive card
  const skip = new Set(lead.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'+-]*/gu));
  const named = new Set();
  const builds = [], groups = [{ name: "All decks", members: shard.decks.map((_, d) => d), all: true }];
  let buildsFound = false; // until then, the page shows all the decks
  const findingBuilds = workOut("builds", shard, { lands }).then(async found => {
    for (const members of found) {
      const tags = buildTags(shard, members);
      const tag = tags.find(t => !named.has(t));
      named.add(tag);
      builds.push({
        members, tags,
        name: tag ? tagLabel(tag) : buildName(shard, members, skip)
          ?? (await getNames())[shard.cards[distinctive(shard, members, { n: 1, ignore: lands })[0]]],
      });
    }
    groups.push(...builds);
    buildsFound = true;
  });
  if (params.has("build")) await findingBuilds; // a link to one of them
  // The build's decks of one bracket (the one its builder gave it), or all of them. The URL holds
  // both (the build by name), so a view of a commander is a link to share.
  let build = groups.find(g => g.name === params.get("build")) ?? groups[0];
  let bracket = Math.max(0, BRACKETS.findIndex((_, b) => b && String(b) === params.get("bracket")));
  const showBuilds = () => {
    const none = buildsFound && !builds.length;
    $("builds-lede").textContent = none ? `Too few ${lead} decks, or too alike, to tell builds apart.` : "";
    $("builds-lede").hidden = !none;
    $("builds-row").hidden = none;
    chipRow($("builds"), groups.map((g, i) =>
      [g, withCount(g.name, i ? `${Math.round(g.members.length / n * 100)}%` : n)]), build, g => { build = g; showBuilds(); showBuild(); });
    // Room for the ones being found, so little moves when they come
    if (!buildsFound) $("builds").append(...Array.from({ length: Math.min(MAX_BUILDS - 1, Math.floor(n / DECKS_PER_BUILD)) },
      () => el("span", { className: "chip-coming", ariaHidden: "true", textContent: "\u00a0" })));
  };
  if (n < 2 * DECKS_PER_BUILD) await findingBuilds; // none, found at once
  showBuilds();
  if (!buildsFound) findingBuilds.then(() => {
    showBuilds();
    showBuildsHow();
  }).catch(console.error);

  // Packages, with the decks in groups of alike ones (see packageGroups), each with the combos it's part of
  // (Displacer Kitten and Teferi: with Sol Ring, or Mana Vault, ...)
  // Found the first time the Combos & packages view shows: they take a while for a commander with thousands of decks
  let packages = null, findingPackages = null;
  const getPackages = () => (findingPackages ??= findingBuilds.then(() =>
    commanderPackages(shard, { lands, builds: builds.map(b => b.members), staples: decks.staples ?? [] })).then(found => (packages = found)));

  const ofBracket = (members, b) => members.filter(d => shard.decks[d].bracket === b);
  $("bracket-filter").hidden = !shard.decks.some(d => d.bracket);
  function showBuild() {
    if (!ofBracket(build.members, bracket).length) bracket = 0;
    setParams({ build: build.all ? null : build.name, bracket: bracket || null });
    showBuildsHow();
    chipRow($("brackets"), BRACKETS.map((label, b) => {
      const k = b ? ofBracket(build.members, b).length : build.members.length;
      return [b, withCount(label, k), !k];
    }), bracket, b => { bracket = b; showBuild(); });
    return showGroup(!bracket ? build : { ...build, all: false, members: ofBracket(build.members, bracket),
      name: [build.all ? "" : build.name, `bracket ${bracket}`].filter(Boolean).join(", ") });
  }
  function showBuildsHow() {
    const given = build.members.length - ofBracket(build.members, 0).length;
    $("commander-builds-how").textContent = (builds.length
      ? `Builds: ${lead} decks split into ${builds.length} by the cards they play (lands left out: they mostly show a budget), `
        + "each named for the kind of card (Scryfall Tagger tag) it plays more of than the rest. " : "")
      + `Brackets are the ones each deck's builder gave it: ${percent(given / build.members.length)} of these decks have one. ${OLD_BRACKETS}`
      + (bracket === 5 && tournament ? ` With bracket 5, cards also show how their decks did in tournaments in the last ${tournament.period}.` : "");
  }

  let current;
  async function showGroup(g) {
    current = g;
    const all = g.all;
    const counts = playCounts(shard, g.members);
    const share = p => counts[p] / g.members.length;
    const detail = p => played(counts[p], share(p));

    const tile = p => ({ card: shard.cards[p], type: typeOf(shard.cards[p]), detail: detail(p), bar: share(p), ...cedh(shard.cards[p]) });

    // Signature cards: what sets these decks apart from other commanders' decks (all of them),
    // or from the commander's other decks (a build)
    $("signature-lede").textContent = all
      ? "What these decks play far more than other commanders' decks."
      : `What this build plays far more than other ${lead} decks`
        + (g.tags?.length ? `: ${g.tags.map(t => tagLabel(t).toLowerCase()).join(", ")}.` : ".");
    const signatureCards = (all ? shard.signature.map(c => shard.position.get(c)).filter(p => p !== undefined)
      : distinctive(shard, g.members, { n: SIGNATURE_SHOWN, ignore: lands })).slice(0, SIGNATURE_SHOWN).map(tile);
    showSignature(signatureCards);

    const playedCards = [...counts.keys()].filter(p => counts[p]).sort((a, b) => counts[b] - counts[a] || a - b).map(tile);
    showPlayed(playedCards);
    if (view === "cards") await Promise.all([...signatureCards, ...playedCards].map(t => cardInfo(t.card))); // so they show with the page
    if (current !== g) return; // another build or bracket, picked meanwhile
    combosOf = g; // shown when the Combos & packages view is (showViews)
    if (view === "combos" && testPackage !== undefined) showCombos(g);
    showCommanderTrends(g, counts);

    // Decklists, newest first, each opening to its cards
    let shown = 0;
    $("lists").replaceChildren();
    const moreLists = () => {
      $("lists").append(...g.members.slice(shown, shown + PAGE_LISTS).map(d => {
        const deck = shard.decks[d];
        const details = el("details", {},
          el("summary", {},
            el("span", { className: "deck-name", textContent: deck.name || "Untitled deck" }),
            openDeck(deck.id),
            el("span", { className: "deck-meta", textContent: `updated ${deck.updated} · ${deck.cards.length} cards besides basic lands` })));
        details.addEventListener("toggle", async () => details.append(el("div", { className: "deck-body type-groups" },
          ...typeGroups([...deck.cards].map(p => shard.cards[p]), await getNames()))), { once: true });
        return el("li", {}, details);
      }));
      shown += PAGE_LISTS;
      $("more-lists").hidden = shown >= g.members.length;
    };
    $("more-lists").onclick = moreLists;
    moreLists();

    const average = showAverage(g).catch(() => ($("average-lede").textContent = "Couldn't load the average deck. Please refresh to try again."));
    if (view === "average") await average; // else it's still loading as the page shows
  }

  // The average deck, of the build's public decks (and bracket), or of every tournament deck, or
  // those that made the top cut (?avg=): as many spells and nonbasic lands as those decks play on
  // average, then basic lands, split evenly between the colors, to make 100 cards
  const tourney = results?.totals.at(-1); // [decks, ...] over every window, top cuts at 4
  const averageFroms = [["public", "Public decks"], ...(tourney ? [["tournament", "Tournament decks"], ["topcut", "Top cut"]] : [])];
  let averageFrom = averageFroms.some(([s]) => s === params.get("avg")) ? params.get("avg") : "public";
  let tournamentShard; // the commander's tournament decks, shaped like a shard for averageDeck
  const getTournamentShard = () => (tournamentShard ??= getJson(`decks/results/lists/${key}.json`).then(({ cards, decks }) => ({
    cards,
    decks: decks.map(([, , , topCut, ...gaps]) => { let p = 0; return { topCut, cards: gaps.map(gap => (p += gap)) }; }),
    lands: landsIn({ cards }),
  })).catch(err => { tournamentShard = null; throw err; }));
  // The cards these tournament decks play most differently from the build's public decks (and
  // bracket's), each a row with a dot on a 0–100% track for its share of the public decks, of every
  // tournament deck and of the top-cut ones (the middle dot tells a card every cEDH deck plays from one
  // the decks that made the cut lean on more)
  let averageShown;
  async function showAverage(g) {
    const shown = averageShown = {};
    const n = { public: g.members.length, tournament: tourney?.[0], topcut: tourney?.[4] };
    if (n[averageFrom] < MIN_AVERAGE_DECKS) averageFrom = "public";
    setParams({ avg: averageFrom === "public" ? null : averageFrom });
    chipRow($("average-from"), averageFroms.map(([s, label]) => {
      const few = s !== "public" && n[s] < MIN_AVERAGE_DECKS;
      return [s, withCount(label, n[s]), few, few ? `Too few to average: ${MIN_AVERAGE_DECKS} decks or more` : ""];
    }), averageFrom, s => { averageFrom = s; showAverage(current); });
    $("average-from").hidden = averageFroms.length < 2;

    let from = shard, members = g.members, landsOf = lands, name = g.all ? "" : g.name;
    if (averageFrom !== "public") {
      try {
        from = await getTournamentShard();
      } catch {
        $("average-lede").textContent = "Couldn't load the tournament decks. Please try again.";
        return;
      }
      if (averageShown !== shown) return;
      members = from.decks.flatMap((d, i) => (averageFrom === "topcut" && d.topCut !== 2 ? [] : [i]));
      landsOf = from.lands;
      name = averageFrom === "topcut" ? "tournament decks that made the top cut" : "tournament decks";
    }
    await getNames(); // for the basic lands and the list to copy
    if (averageShown !== shown) return;
    const counts = playCounts(from, members);
    const share = p => counts[p] / members.length;
    const average = averageDeck(from, members, landsOf);
    const basics = Math.max(0, 100 - leaders.length - average.spells.length - average.lands.length);
    const kinds = colors.length ? colors.map(c => BASIC_OF[c]) : ["Wastes"];
    const basicCounts = kinds.map((b, i) => [names.indexOf(b), Math.floor(basics / kinds.length) + (i < basics % kinds.length)])
      .filter(([, k]) => k);
    const decksOf = `${members.length.toLocaleString()} ${averageFrom === "public" ? "public" : "cEDH tournament"} decks`;
    $("average-lede").textContent = (averageFrom === "public" ? `From ${decksOf}`
      : `From ${decksOf} of the last ${periodName(results.windows.at(-1))}${averageFrom === "topcut" ? " that made the top cut" : ""}, any build or bracket`)
      + `: ${average.spells.length} spells and ${average.lands.length + basics} lands (${basics} basic).`;
    const picks = [...average.spells, ...average.lands].map(p => ({ card: from.cards[p], detail: played(counts[p], share(p)), bar: share(p), ...cedh(from.cards[p]) }))
      .concat(basicCounts.map(([card, k]) => ({ card, detail: `× ${k}`, bar: null, copies: k })));
    const byType = new Map();
    for (const pick of picks) byType.set(typeOf(pick.card), [...(byType.get(typeOf(pick.card)) ?? []), pick]);
    const sections = [...TYPE_ORDER, "Other"].filter(t => byType.has(t)).map(t => [t, byType.get(t)]);
    const listText = () => [...leaders.map(c => `1 ${names[c]} *CMDR*`),
      ...sections.flatMap(([, list]) => list.map(a => `${a.copies ?? 1} ${names[a.card]}`))].join("\n") + "\n";
    $("copy-average").textContent = "Copy list";
    $("copy-average").onclick = async () => {
      try {
        await navigator.clipboard.writeText(listText());
        $("copy-average").textContent = "Copied";
      } catch {
        $("copy-average").textContent = "Couldn't copy";
      }
    };
    $("compare-average").href = "?" + new URLSearchParams({ deck: "", from: `avg.${commanderParam(key)}`,
      names: [...average.spells, ...average.lands].map(p => cardParam(from.cards[p])).join("."), ...(name && { of: name }) });
    $("download-average").onclick = () => {
      const a = el("a", { download: `${lead}${name ? ` (${name})` : ""} average deck.txt`,
        href: URL.createObjectURL(new Blob([listText()], { type: "text/plain" })) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href));
    };

    // Its cards, by type
    const averageInfos = await Promise.all(sections.map(([, list]) => Promise.all(list.map(a => cardInfo(a.card)))));
    if (averageShown !== shown) return; // another build, or other decks, picked while loading
    $("average").replaceChildren(...sections.flatMap(([t, list], s) => [
      el("h3", {}, typeLabel(t), el("small", { textContent: list.reduce((k, a) => k + (a.copies ?? 1), 0) })),
      el("div", { className: "gallery" }, ...list.map((a, i) => cardTile(a.card, averageInfos[s][i], a.detail, a.bar, i, a))),
    ]));
  }

  // Combos and packages these decks play, each with how many of them play all of it
  let combosOf = null, combosShown = null; // the group whose combos and packages are wanted, and are shown
  let combosNext = null; // and are being shown, once the packages are found
  async function showCombos(g) {
    combosNext = g;
    if (!packages) {
      $("combos-lede").textContent = "Finding the combos and packages…";
      try {
        await getPackages();
      } catch (err) {
        console.error(err);
        $("combos-lede").textContent = "Couldn't work out the combos and packages. Please refresh to try again.";
        return;
      }
      if (combosNext !== g) return; // another build or bracket picked meanwhile
    }
    combosShown = g;
    const m = g.members.length, these = g.all ? `${lead} decks` : "these decks";
    const combos = groupCombos(comboDecks(shard, g.members, c => leaders.includes(c)).filter(c => c.decks && c.decks >= 0.01 * m));
    $("combos-lede").textContent = combos.length
      ? `Combos in 1% of ${these} or more, most played first.`
      : `None of Commander Spellbook's combos is in 1% of ${these}.`;
    showRows($("combos"), $("more-combos"), combos.map(group => ({ ...comboRow(group, k => `${percent(k / m)} of ${these} (${k.toLocaleString()})`),
      more: [["Decks playing it", () => decksPlaying(group.options[0].combo.cards, g.members, group.options.length > 1 && group.options[0].card)]] })), testPackage);
    // For the graph: each group's most played combo, its pieces but the commander (every deck has it)
    const seen = new Set();
    comboPackages = combos.flatMap(({ options }) => {
      const cards = options[0].combo.cards.filter(c => !leaders.includes(c)), key = cards.join(".");
      if (!cards.length || seen.has(key)) return [];
      seen.add(key);
      return [{ cards, makes: options[0].combo.makes.join(", ") }];
    });
    shard.sets ??= shard.decks.map(d => new Set(d.cards));
    const counted = packages.map(({ cards, combos }) => {
      const ps = cards.map(c => shard.position.get(c));
      return { cards, combos, decks: g.members.reduce((k, d) => k + ps.every(p => shard.sets[d].has(p)), 0) };
    }).filter(p => p.decks >= Math.max(3, 0.03 * m)).sort((a, b) => b.decks - a.decks);
    $("packages-lede").textContent = counted.length
      ? `Cards ${these} play together far more often than chance would have it.`
      : `No cards that ${these} play together far more often than chance would have it.`;
    showRows($("packages"), $("more-packages"), counted.map(p => ({
      cards: joined(p.cards.map(c => miniCard(c))),
      meta: [`${percent(p.decks / m)} of ${these} play all of them (${p.decks.toLocaleString()})`,
        ...(p.combos ? [` · part of ${p.combos === 1 ? "a combo" : `${p.combos} combos`}`] : [])],
      test: p.cards,
    })), testPackage);
    // As a graph or a list: a graph needs 3 packages or more (packageMap shows the same ones, at most 12)
    if (g.name !== packagesOf) { // another build or bracket: back to the maps
      delete $("packages-graph").dataset.open;
      delete $("combos-graph").dataset.open;
    }
    packagesOf = g.name;
    // Combos the same way: a graph of 3 or more
    const showCombosAs = () => {
      const as = comboPackages.length >= 3 ? combosAs ?? "graph" : "list";
      chipRow($("combos-as"), [["graph", "Graph", comboPackages.length < 3, comboPackages.length < 3 ? "Too few combos for a graph" : ""],
        ["list", "List"]], as, a => { combosAs = a; showCombosAs(); });
      $("combos-as").hidden = !comboPackages.length;
      $("combos-graph").hidden = as !== "graph";
      $("combos-list").hidden = as === "graph";
      drawCombos();
    };
    const showAs = () => {
      const as = counted.length >= 3 ? packagesAs ?? "graph" : "list";
      chipRow($("packages-as"), [["graph", "Graph", counted.length < 3, counted.length < 3 ? "Too few packages for a graph" : ""],
        ["list", "List"]], as, a => { packagesAs = a; showAs(); });
      $("packages-as").hidden = !counted.length;
      $("packages-graph").hidden = as !== "graph";
      $("packages-list").hidden = as === "graph";
      drawPackages();
    };
    // Combos or packages, one at a time
    const tabs = [["combos", "Combos", combos.length], ["packages", "Packages", counted.length]];
    const pickTab = name => {
      comboTab = name;
      for (const [t] of tabs) $(`${t}-tab`).hidden = t !== name;
      chipRow($("combo-tabs"), tabs.map(([t, label, k]) => [t, withCount(label, k)]), name, pickTab);
      showAs();
      showCombosAs();
    };
    pickTab(comboTab);
  }
  let comboTab = "combos";
  // The newest of these decks (members) playing every card of a combo but the commander, linked as the
  // decklists below are; choice: the card of a group of combos its first one has (the others aren't counted)
  const PLAYING_SHOWN = 12;
  async function decksPlaying(cards, members, choice = null) {
    const ps = cards.filter(c => !leaders.includes(c)).map(c => shard.position.get(c));
    shard.sets ??= shard.decks.map(d => new Set(d.cards));
    const playing = members.filter(d => ps.every(p => p !== undefined && shard.sets[d].has(p)));
    const newest = playing.map(d => shard.decks[d]).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, PLAYING_SHOWN);
    return [el("ul", { className: "found-list combo-decks" }, ...newest.map(deck => el("li", {},
      el("span", { className: "deck-name", textContent: deck.name || "Untitled deck" }), " ", openDeck(deck.id), " ",
      el("small", { textContent: `updated ${deck.updated}` })))),
    el("p", { className: "muted", textContent: ((choice ? `With ${(await cardInfo(choice)).name}: ` : "") + (playing.length > PLAYING_SHOWN
      ? `the newest ${PLAYING_SHOWN} of the ${decksText(playing.length)} playing it.`
      : `${playing.length === 1 ? "the one deck" : `all ${decksText(playing.length)}`} playing it.`)).replace(/^./, c => c.toUpperCase()) })];
  }
  // The packages graph, of the decks shown: drawn only when it shows, at the size it's shown at; first
  // without the tournament decks, then again with them once they're loaded
  let packageLists = null, packagesOf = null;
  function drawPackages() {
    const box = $("packages-graph");
    if (!box.offsetParent || !current) return;
    if (combosShown !== current) return; // drawn once the view shows them
    packageCharts(box, { shard, packages, members: current.members, names, lead, these: "these decks",
      lists: packageLists, w: tournament?.w ?? 0, period: tournament?.period ?? "" });
    if (results && !packageLists) listsFile(key).then(data => { if (!packageLists) { packageLists = data; drawPackages(); drawCombos(); } }, () => {});
  }
  // Either graph drawn once it shows, if it didn't then (the page still loading, say): drawn at its size
  for (const [id, draw] of [["packages-graph", () => drawPackages()], ["combos-graph", () => drawCombos()]]) {
    new ResizeObserver(() => { if ($(id).offsetParent && !$(id).childElementCount) draw(); }).observe($(id));
  }
  // The combos graph, the same way: on the map, the combos in 1% of the decks or more, as listed
  let comboPackages = [];
  function drawCombos() {
    const box = $("combos-graph");
    if (!box.offsetParent || !current || combosShown !== current) return;
    packageCharts(box, { shard, packages: comboPackages, members: current.members, names, lead, these: "these decks",
      lists: packageLists, w: tournament?.w ?? 0, period: tournament?.period ?? "", noun: "combo",
      least: Math.max(3, 0.01 * current.members.length) });
    if (results && !packageLists) listsFile(key).then(data => { if (!packageLists) { packageLists = data; drawPackages(); drawCombos(); } }, () => {});
  }

  // Trends: what the decks made lately play more of, for a window of days (index.json's windows)
  const windows = (decks.windows ?? []).map((days, i) => ({ days, since: decks.since[i] }));
  let shownWindow = windows.findIndex(w => w.days === DEFAULT_DAYS && w.since !== null);
  if (shownWindow < 0) shownWindow = windows.findIndex(w => w.since !== null);
  function showCommanderTrends(g, counts) {
    const recentOf = w => (w.since === null ? [] : g.members.filter(d => shard.decks[d].made >= w.since));
    chipRow($("commander-windows"), windows.map((w, i) => [i, withCount(`${w.days} days`, w.since === null ? "–" : recentOf(w).length),
      w.since === null, w.since === null ? "Not enough data yet" : ""]).reverse(),
    shownWindow, i => { shownWindow = i; showCommanderTrends(g, counts); });
    const w = windows[shownWindow];
    const recent = w ? recentOf(w) : [];
    const whose = g.all ? `${lead}'s` : "these";
    $("commander-trends-lede").textContent = !w
      ? "Not enough data yet: decks show up here once the crawler knows when they were made."
      : `${recent.length.toLocaleString()} of ${whose} ${g.members.length.toLocaleString()} decks were made in the last ${w.days} days.`;
    const pick = (p, detail, bar) => ({ card: shard.cards[p], type: typeOf(shard.cards[p]), detail, bar, ...cedh(shard.cards[p]) });
    showRising(recent.length ? risingCards(shard, g.members, recent)
      .map(x => pick(x.p, `${percent(x.was)} → ${played(x.decks, x.share)}`, x.share)) : []);
    whenNewShown($("new-cards"), released => showNewCards([...counts.keys()].filter(p => counts[p] && isNew(released, shard.cards[p]))
      .sort((a, b) => counts[b] - counts[a] || a - b)
      .map(p => pick(p, played(counts[p], counts[p] / g.members.length), counts[p] / g.members.length))));
  }

  // The page's sections, one at a time (in the URL); a link into the tournament results opens on them
  const views = [["cards", "Cards"], ["trends", "Trends"], ...(results ? [["tournaments", "Tournaments"]] : []),
    ["combos", "Combos & packages"], ...(shard.alike.length ? [["alike", "Alike commanders"]] : []),
    ["average", "Average deck"], ["decklists", "Decklists"]];
  const deckCount = new Map(decks.commanders);
  $("alike-lede").textContent = "The commanders whose decks play the most of the same cards, and the cards that make them alike."
    + (entry[1] < ALIKE_DECKS ? ` With ${decksText(entry[1])} of its own, a first guess: from the commanders with ${ALIKE_DECKS} or more.` : "");
  const fillAlike = () => showAlike(shard.alike.map(([other, pct, why]) => ({ key: other, name: commanderNames(other, names),
    detail: [`${pct}% alike · ${decksText(deckCount.get(other) ?? 0)}`, `Both play ${why.map(c => names[c]).join(", ")}`] })));
  let view = views.some(([v]) => v === params.get("view")) ? params.get("view")
    : results && (params.has("results") || params.has("package")) ? "tournaments" : "cards";
  const how = {
    cards: "Signature cards: what these decks play far more often than other commanders' decks do (or, for a build, "
      + `than ${lead}'s other decks). Most played: every card, by the share of these decks that play it.`,
    trends: "Rising: cards the decks made in the period play more often than these decks do overall, from a few decks up "
      + "counting for more (1% to 4% beats 60% to 66%). New cards: first printed in the last few months.",
    tournaments: "cEDH tournaments of 16 players or more. Points are 5 for a win and 1 for a draw. Each card's decks are "
      + "measured against the commander's other decks, so the commander's own strength doesn't count: ▲ and ▼ are how "
      + "many points higher or lower their win rate is, allowing for how few decks play it. It's the decks that won, so a "
      + "card can stand for a style of build. Faded: too few decks to be sure yet. Made the cut: among decks in events "
      + "with a top cut, the cards whose share of decks differs most between those that made it and those that missed it "
      + "(cards at least 15% of either plays), faded when the difference is under 2 standard errors. Pilots: who played "
      + "its decks, and how it does without the ones who won the most.",
    combos: "Combos from Commander Spellbook that these decks play every card of; combos that differ in one card are "
      + "shown as one, with each choice's decks. Packages: cards these decks play together far more often than chance, "
      + "compared among decks of the same build, as tuned and with as many Game Changers, so cards don't go together "
      + `just for being in the same kind of deck. Staples every deck plays and ${lead}'s precon are left out.`,
    average: "As many spells and nonbasic lands as these decks play on average, picking the cards they play most, then "
      + "basic lands, split evenly between the colors, to make 100 cards. Every deck counts the same. Public decks: the "
      + "build and bracket picked above. Tournament decks: every cEDH tournament list of the last 2 years, wherever it "
      + `placed; Top cut: only those that made their event's top cut. Each needs ${MIN_AVERAGE_DECKS} decks or more.`,
    decklists: "Public decks from Moxfield and Archidekt, newest first, with their cards.",
    alike: "Each commander is the cards at least 10% of its decks play, by how many of them do and by how few "
      + "commanders' decks play each (Sol Ring and Command Tower count for almost nothing), as decks are compared "
      + "with yours on Deck recommendations. Two commanders are as alike as those lists are: 100% would be the same "
      + "cards, played as much. Both play: the shared cards that count the most. Commanders with 50 decks or more.",
  };
  let testPackage; // tries a package in the tournament decks (null: it has none); undefined until every name is in
  const showViews = () => {
    showSections($("commander-page"), $("commander-views"), views, view, v => {
      view = v;
      setParams({ view: v === "cards" ? null : v });
      showViews();
    });
    $("commander-how").textContent = how[view];
    $("commander-source").hidden = view !== "tournaments";
    if (view === "trends") showMonths(); // drawn at the size it's shown at
    if (view === "combos" && testPackage !== undefined) {
      if (combosOf && combosShown !== combosOf) showCombos(combosOf);
      drawPackages();
      drawCombos();
    }
  };

  // Decks made per month, over every deck of its (not only the newest the page has)
  function showMonths() {
    $("commander-months-box").hidden = !shard.months;
    if (!shard.months) return;
    const [first, counts] = shard.months;
    const [y, m] = first.split("-").map(Number);
    const rows = counts.map((decks, i) => ({ decks,
      month: `${y + Math.floor((m - 1 + i) / 12)}-${String((m - 1 + i) % 12 + 1).padStart(2, "0")}` }));
    const thisMonth = new Date().toISOString().slice(0, 7);
    const total = counts.reduce((k, c) => k + c, 0);
    monthChart($("commander-months"), rows, { label: `${lead} decks made per month`, bars: true,
      value: r => r.decks, few: r => r.month === thisMonth,
      tip: r => `${monthName(r.month)}${r.month === thisMonth ? " so far" : ""}: ${decksText(r.decks)} made` });
    $("commander-months-note").textContent = `${decksText(total)} with a known date, by the month each was made on Moxfield or Archidekt.`
      + (rows.at(-1).month === thisMonth ? " This month's bar (faded) counts only the days so far." : "");
  }
  showViews();

  // Tournament results; picking bracket 5 also notes each card's on its tile
  tournament = null;
  $("results-panel").hidden = !results;
  const cedh = card => (bracket === 5 ? tournamentNote(card) : {});
  // What names cards other than commanders: the alike commanders' shared cards, tournament results, combos and packages
  const fillRest = () => {
    fillAlike();
    testPackage = results ? showResults(key, results, names, () => (bracket === 5 ? showBuild() : drawPackages())) : null;
  };
  if (allNamed) fillRest();
  await showBuild();
  if (!allNamed) getNames().then(() => {
    fillRest();
    showViews(); // the one picked meanwhile
    if (bracket === 5) showBuild();
  }).catch(err => {
    console.error(err);
    commanderMessage("Couldn't load part of this page. Please refresh to try again.");
  });
  commanderMessage("");
  $("commander-page").hidden = false;
  showEvents();
  if (view === "trends") showMonths(); // again, now the page shows: drawn at the size it's shown at
  drawPackages();
}

// === Made the cut against missed it ===
// A commander's tournament decks (results/lists/<key>.json) from events with a top cut, in the period
// (w: a window's number; a deck counts in its narrowest window and every longer one), split by whether
// they made the cut: [missed, made], each {key, name, plays: Map card -> decks playing it, decks}
function cutGroups(lists, w) {
  const groups = [{ key: "missed", name: "missed the cut" }, { key: "made", name: "made the cut" }]
    .map(g => ({ ...g, plays: new Map(), decks: 0 }));
  for (const [narrowest, , , cut, ...gaps] of lists.decks) {
    if (narrowest > w || !cut) continue;
    const g = groups[cut - 1];
    g.decks++;
    let p = 0;
    for (const gap of gaps) {
      const card = lists.cards[p += gap];
      g.plays.set(card, (g.plays.get(card) ?? 0) + 1);
    }
  }
  return groups;
}
const OVERLAP = 0.04; // dots this close (of the 0–100% track) share a pop-up
const shareText = x => (x > 0 && x < 0.005 ? "<1%" : percent(x)); // one deck in 231 isn't none
const decksText = k => `${k.toLocaleString()} ${k === 1 ? "deck" : "decks"}`;
const groupLabel = g => `${g.name[0].toUpperCase()}${g.name.slice(1)} (${decksText(g.decks)})`;
// The two groups' dots, and how to read a row
const vsLegend = groups => [...groups.map(g => el("span", { className: g.key, textContent: groupLabel(g) })),
  el("p", { className: "vs-how", textContent: "Each row: how many of each group's decks play the card. The arrow runs from missed to made: "
    + "the longer it is, the bigger the difference." })];
// The items of a .vs-rows list: a 0–100% scale, then for each of sections ([label, rows], rows as
// playedDifferently's) a heading and a row per card: its name, a dot for its share of each group's
// decks, and the shares. A row whose difference could well be chance (under 2 standard errors) is faded.
function vsRows(groups, sections, names) {
  const row = r => {
    const shares = groups.map(g => (g.plays.get(r.card) ?? 0) / g.decks);
    const low = Math.min(...shares), high = Math.max(...shares), gap = Math.round(100 * (shares[1] - shares[0]));
    return el("li", { className: Math.abs(r.evidence) < SIGNAL ? "faint" : "" },
      cardButton(r.card, names),
      el("div", { className: "vs-track" },
        el("span", { className: `span ${shares[1] >= shares[0] ? "up" : "down"}`, style: `left:${low * 100}%;width:${(high - low) * 100}%` }),
        ...groups.map((g, i) => {
          // pointing at (or tapping, or tabbing to) a dot pops up its share, and those of the dots on top
          // of it (too close to point at apart, on a phone), opening toward the middle of the track
          const tip = groups.flatMap((x, j) => (Math.abs(shares[j] - shares[i]) < OVERLAP
            ? [`${groupLabel(x).replace(/ \(.*/, "")}: ${shareText(shares[j])} (${decksText(x.plays.get(r.card) ?? 0)})`] : [])).join("\n");
          const side = shares[i] < 0.35 ? " tip-start" : shares[i] > 0.65 ? " tip-end" : "";
          const dot = el("span", { className: `dot ${g.key}${side}`, style: `left:${shares[i] * 100}%`, tabIndex: 0, role: "img",
            ariaLabel: `${names[r.card]}, ${tip.replaceAll("\n", ", ")}` });
          dot.dataset.tip = tip;
          return dot;
        })),
      // "20 pts more", over the shares (made the cut's first), each in its dot's colour
      el("span", { className: "shares", title: groups.map((g, i) => `${groupLabel(g).replace(/ \(.*/, "")}: ${shareText(shares[i])} `
        + `(${decksText(g.plays.get(r.card) ?? 0)} of ${g.decks.toLocaleString()})`).reverse().join("\n") },
        el("span", { className: "gap", textContent: `${Math.abs(gap)} pts ${gap >= 0 ? "more" : "less"}` }),
        el("span", {}, el("span", { className: "made", textContent: shareText(shares[1]) }), " vs ",
          el("span", { className: "missed", textContent: shareText(shares[0]) }))));
  };
  const scale = el("li", { className: "scale", ariaHidden: "true" }, el("span"),
    el("div", { className: "vs-track" }, ...["0%", "50%", "100%"].map(x => el("span", { textContent: x }))), el("span"));
  // Each section VS_PAGE rows at a time, a "Show more" under it for the next
  const section = ([label, rows]) => {
    if (!rows.length) return [];
    let shown = Math.min(VS_PAGE, rows.length);
    const more = el("li", { className: "more", hidden: shown >= rows.length },
      el("button", { type: "button", className: "btn-quiet", textContent: "Show more", onclick: () => {
        more.before(...rows.slice(shown, shown + VS_PAGE).map(row));
        shown += VS_PAGE;
        more.hidden = shown >= rows.length;
      } }));
    return [el("li", { className: "group", textContent: label }), ...rows.slice(0, shown).map(row), more];
  };
  return [scale, ...sections.flatMap(section)];
}
const VS_PAGE = 6;

// === A commander's cEDH tournament results (decks/results/<key>.json, from TopDeck.gg) ===
const RESULT_PERIODS = { 90: "3 months", 180: "6 months", 365: "year", 730: "2 years" };
const MIN_PERIOD_DECKS = 150; // the period shown first: the shortest with this many decks
const SAME = 0.01; // a win rate this close to the field's is about the same
const SIGNAL = 2; // standard errors: a difference this clear or more counts (see cardResults)
const PAGE_FINISHES = 10;
const showWinsMore = typedGallery($("wins-more-types"), $("wins-more"), $("more-wins-more"));
const showWinsLess = typedGallery($("wins-less-types"), $("wins-less"), $("more-wins-less"));
const showResultsNew = typedGallery($("results-new-types"), $("results-new"), $("more-results-new"));
const percent1 = x => `${(x * 100).toFixed(1)}%`;
// "win rate +4 pts with it": how much higher (or lower) a win rate is with a card than without
const winChange = (withIt, without) => {
  const d = Math.round((withIt - without) * 100);
  return d ? `win rate ${d > 0 ? "+" : "−"}${Math.abs(d)} pts with it` : "same win rate with it or without";
};
const points = x => `${x > 0 ? "▲" : x < 0 ? "▼" : ""} ${Math.abs(x * 100).toFixed(1)} pts`.trim();
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
// A decklist link, named for where it is
function listLink(href) {
  let host = "";
  try { host = new URL(href).hostname.replace(/^www\./, ""); } catch { return null; }
  const site = { "topdeck.gg": "TopDeck", "moxfield.com": "Moxfield", "archidekt.com": "Archidekt" }[host] ?? "Decklist";
  return el("a", { className: "open", href, target: "_blank", rel: "noopener", textContent: `${site} ↗` });
}
// The period shown first: the shortest with MIN_PERIOD_DECKS decks, else the longest
function firstPeriod(results) {
  const w = results.totals.findIndex(t => t[0] >= MIN_PERIOD_DECKS);
  return w < 0 ? results.windows.length - 1 : w;
}
const periodName = days => RESULT_PERIODS[days] ?? `${days} days`;
// A card tile for one of cardResults' results, among a commander's `decks` tournament decks
function resultTile(x, decks) {
  return {
    card: x.card, type: typeOf(x.card), bar: null, detail: points(x.lift), tone: x.lift > 0 ? "up" : "down",
    faint: Math.abs(x.evidence) < SIGNAL,
    note: `Win rate ${percent(x.winRate)} with it, ${percent(x.winRateWithout)} without · ${played(x.decks, x.share)}`,
    story: `Win rate ${percent1(x.winRate)} with it (over ${x.games.toLocaleString()} games), ${percent1(x.winRateWithout)} without.`
      + (x.conversion === null || x.conversionWithout === null ? ""
        : ` ${percent1(x.conversion)} of decks with it made the top cut, ${percent1(x.conversionWithout)} without.`)
      + ` ${x.decks.toLocaleString()} of ${decks.toLocaleString()} decks play it.`
      + (Math.abs(x.evidence) < SIGNAL ? " Too few decks to be sure yet." : ""),
  };
}
// Match points a game: 5 for a win, 1 for a draw. With draws, the average deck scores a little
// over 1.2, not 1.25. Two shown this close are about the same
const perGame = (games, wins, draws) => (games ? (5 * wins + draws) / games : 0);
const SAME_POINTS = 0.05;
const vsPoints = (x, field) => (Math.abs(x - field) < SAME_POINTS ? "About the same as"
  : `${x > field ? "▲" : "▼"} ${Math.abs(x - field).toFixed(2)} vs`) + ` ${field.toFixed(2)} for all decks`;
const pointsTone = (x, field) => (Math.abs(x - field) < SAME_POINTS ? "" : x > field ? "up" : "down");
// value: text, or a node such as a link
function statTile(label, value, note, tone) {
  return el("div", { className: "stat" }, el("span", { className: "label", textContent: label }),
    el("span", { className: "stat-value" }, value),
    el("span", { className: `stat-note ${tone ?? ""}`, textContent: note }));
}

// A package's results in a commander's tournament decks (lists, over window w, "the last <periodText>"): stat
// tiles, and a note on them
// The Difference tile: the gap between two win rates as they are, and the range the real one most likely
// lies in (SIGNAL spreads either way), as words and as a bar around 0; clear (sure) when the range
// leaves out 0. who: "it" or "them"
const ptsText = x => `${Math.abs(x * 100).toFixed(1)} pts`;
function gapTile(gap, spread, sure, who) {
  const [lo, hi] = [gap - SIGNAL * spread, gap + SIGNAL * spread];
  const dir = x => (x >= 0 ? "higher" : "lower");
  const tone = sure ? (gap > 0 ? "up" : "down") : "";
  const tile = statTile("Difference", el("span", { className: sure ? "" : "unsure", textContent: points(gap) }), sure
    ? `Clearly ${dir(gap)} with ${who}: somewhere from ${ptsText(gap > 0 ? lo : hi)} to ${ptsText(gap > 0 ? hi : lo)} ${dir(gap)}`
    : `Too few games to be sure: somewhere from ${ptsText(lo)} ${dir(lo)} to ${ptsText(hi)} ${dir(hi)}`, tone);
  // The bar: an axis, lower to the left of 0 and higher to the right; the range on it, the gap a dot in it,
  // and the range's ends under it (one label for both when they're too close to tell apart)
  const most = 1.1 * Math.max(Math.abs(lo), Math.abs(hi), 0.02), at = x => 50 + 50 * x / most;
  const pts = x => `${x > 0 ? "▲" : x < 0 ? "▼" : ""}${Math.abs(x * 100).toFixed(1)}`;
  const end = (x, text) => el("span", { className: `end${at(x) < 12 ? " start" : at(x) > 88 ? " stop" : ""}`, style: `left:${at(x)}%`, textContent: text });
  tile.append(el("span", { className: `gap-range ${tone}`, ariaHidden: "true" },
    el("span", { className: "axis" }, el("span", { textContent: "lower" }), el("span", { textContent: "0" }), el("span", { textContent: "higher" })),
    el("span", { className: "track" }, el("span", { className: "zero" }),
      el("span", { className: "range", style: `left:${at(lo)}%;right:${100 - at(hi)}%` }),
      el("span", { className: "dot", style: `left:${at(gap)}%` })),
    el("span", { className: "ends" }, ...(at(hi) - at(lo) < 26 ? [end(gap, `${pts(lo)} to ${pts(hi)} pts`)]
      : [end(lo, pts(lo)), end(hi, pts(hi))]))));
  return tile;
}
function packageView(data, cards, w, lead, periodText) {
  const r = packageResults(data, cards, w);
  const one = cards.length === 1;
  const sides = s => `${s.decks.toLocaleString()} ${s.decks === 1 ? "deck" : "decks"}, ${s.games.toLocaleString()} games`
    + (s.cutDecks ? `; ${percent(s.cuts / s.cutDecks)} made the top cut` : "");
  const sure = r.lift !== null && Math.abs(r.evidence) >= SIGNAL;
  return {
    tiles: [
      statTile(`${one ? "With it" : "With all of them"}: win rate`, r.all.games ? percent1(r.all.wins / r.all.games) : "–", sides(r.all)),
      statTile(`${one ? "Without it" : "With none"}: win rate`, r.none.games ? percent1(r.none.wins / r.none.games) : "–", sides(r.none)),
      r.lift === null ? statTile("Difference", "–", `Too few decks ${r.all.decks ? "without" : "with"} ${one ? "it" : "them"} to compare`)
        : gapTile(r.gap, r.spread, sure, one ? "it" : "them"),
    ],
    note: (r.some.decks ? `${r.some.decks.toLocaleString()} ${r.some.decks === 1 ? "deck plays" : "decks play"} only some of them, left out. ` : "")
      + `In the last ${periodText}. The range is where the real difference most likely is, given how many games each side played `
      + "(two standard errors either way); a card can stand for a style of build rather than win on its own.",
  };
}
// Every commander's results and each card's across commanders (decks/results/index.json; null: none yet)
let resultsIndex;
const getResultsIndex = () => (resultsIndex ??= getJson("decks/results/index.json").catch(() => null));
// "the one commander with enough decks with it and without it to compare" / "each of the 5 commanders ..."
const theCommanders = n => (n === 1 ? "the one commander" : `each of the ${n} commanders`) + " with enough decks with it and without it to compare";
// A note for a card tile: how the card did in the current commander's tournament decks
function tournamentNote(card) {
  const r = tournament?.byCard.get(card);
  return r ? { note: `In tournaments: ${points(r.lift)}` } : {};
}
// The commander page's results for the period shown, for card details and bracket 5's notes:
// {lead, period, byCard: card -> cardResults' result, with a story: the whole of it, in words}
let tournament = null;
// onPeriod: called after another period is picked
function showResults(key, results, names, onPeriod) {
  const leads = key.split("-").map(c => names[c]);
  const lead = leads.join(" & ");
  $("results-source").href = "https://edhtop16.com/commander/" + encodeURIComponent([...leads].sort().join(" / "));
  const usable = w => results.totals[w][0] >= 2 * MIN_RESULT_DECKS;
  const first = firstPeriod(results);
  let w = results.windows.indexOf(Number(params.get("results")));
  if (w < 0) w = first;
  const period = () => periodName(results.windows[w]);
  // Its parts, one at a time: a link with a package to test opens on that
  let part = params.has("package") ? "test" : "cards";
  const showParts = () => {
    showSections($("results-panel"), $("results-parts"), [["cards", "Cards"], ["topcut", "Made the cut"],
      ["finishes", "Best finishes"], ["pilots", "Pilots"], ["test", "Test a package"]], part, p => { part = p; showParts(); }, "part");
    showCut();
  };
  showParts();

  // Made the cut: the cards the decks that made their event's top cut play most differently from those
  // that missed it, over the period (the decks one by one, fetched the first time it's shown)
  async function showCut() {
    if (part !== "topcut") return;
    const shownW = w;
    $("topcut-lede").textContent = "Loading the tournament decks…";
    let data;
    try {
      data = await getLists();
    } catch {
      $("topcut-lede").textContent = "Couldn't load the tournament decks. Please try again.";
      return;
    }
    if (shownW !== w || part !== "topcut") return; // another period or part picked meanwhile
    const groups = cutGroups(data, w);
    const few = groups.find(g => g.decks < MIN_AVERAGE_DECKS);
    $("topcut-legend").replaceChildren(...(few ? [] : vsLegend(groups)));
    if (few) {
      $("topcut-lede").textContent = `Too few ${lead} decks ${few.name} in the last ${period()} to compare `
        + `(${decksText(few.decks)}; ${MIN_AVERAGE_DECKS} or more). Try a longer period.`;
      $("topcut-rows").replaceChildren();
      return;
    }
    const { more, less } = playedDifferently(...groups, { n: Infinity });
    $("topcut-lede").textContent = `The cards whose share of decks differs most between ${lead} decks that made their `
      + `event's top cut and those that missed it, in the last ${period()}. Faded: could well be chance.`;
    $("topcut-rows").replaceChildren(...vsRows(groups, [["Decks that made the cut play more", more],
      ["Decks that made the cut play less", less]], names));
  }

  // A package of cards to test (one or more; in the URL): the decks one by one, fetched the first time
  let pkg = (params.get("package") ?? "").split(".").filter(Boolean).map(c => cardFromParam(c, slugs)).filter(c => c !== null && names[c] !== undefined);
  let lists, byName;
  const getLists = () => (lists ??= listsFile(key).then(data => {
    byName = new Map();
    for (const c of data.cards) for (const n of [names[c], names[c].split(" // ")[0]]) byName.set(n.toLowerCase(), c);
    $("package-cards").replaceChildren(...data.cards.map(c => el("option", { value: names[c] })));
    return data;
  }));
  async function showPackage() {
    setParams({ package: pkg.length ? pkg.map(c => cardParam(c)).join(".") : null });
    $("package-chips").replaceChildren(...pkg.map(c => el("button", {
      type: "button", className: "term", title: `Take ${names[c]} out`,
      onclick: () => { pkg = pkg.filter(x => x !== c); showPackage(); },
    }, names[c], el("span", { ariaHidden: "true", textContent: "×" }))));
    $("package-result").hidden = !pkg.length;
    $("package-note").textContent = "";
    if (!pkg.length) return;
    const shown = pkg, data = await getLists();
    if (shown !== pkg) return; // changed while loading
    const { tiles, note } = packageView(data, pkg, w, lead, period());
    $("package-result").replaceChildren(...tiles);
    $("package-note").textContent = note;
  }
  // The example to test: a niche card, one that some but not most of its decks play (over two years)
  const last = results.windows.length - 1;
  const niche = results.cards.filter((_, i) => Math.abs(results.stats[i][5 * last] / results.totals[last][0] - 0.15) <= 0.1);
  const example = pick(niche.length ? niche : results.cards);
  $("package-input").placeholder = example === undefined ? "Add a card" : `Add a card, e.g. ${names[example]}`;
  $("package-input").onfocus = () => getLists();
  $("package-input").onchange = async () => {
    const typed = $("package-input").value.trim();
    if (!typed) return;
    await getLists();
    const card = byName.get(typed.toLowerCase());
    if (card === undefined) {
      $("package-note").textContent = `No ${lead} tournament deck plays “${typed}”. Pick a card from the list as you type.`;
      return;
    }
    if (!pkg.includes(card)) pkg = [...pkg, card];
    $("package-input").value = "";
    showPackage();
  };

  function show() {
    setParams({ results: w === first ? null : results.windows[w] });
    chipRow($("results-windows"), results.windows.map((days, i) => [i, withCount(`Last ${periodName(days)}`, results.totals[i][0])]),
      w, i => { w = i; show(); showPackage(); showCut(); onPeriod(); });

    // The headline: how its decks do against every deck in these tournaments
    const [decks, games, wins, cutDecks, cuts, draws = 0] = results.totals[w];
    const [, fieldGames, fieldWins, fieldCutDecks, fieldCuts, fieldDraws = 0] = results.field[w];
    const rate = wins / games, fieldRate = fieldWins / fieldGames;
    const ppg = perGame(games, wins, draws), fieldPpg = perGame(fieldGames, fieldWins, fieldDraws);
    const vs = (x, field) => (Math.abs(x - field) < SAME ? "About the same as" : points(x - field) + " vs")
      + ` ${percent1(field)} for all decks`;
    const tone = d => (Math.abs(d) < SAME ? "" : d > 0 ? "up" : "down");
    $("results-lede").textContent = `${lead} decks in cEDH tournaments of 16 players or more.`;
    $("results-stats").replaceChildren(
      statTile("Tournament decks", decks.toLocaleString(), `in the last ${period()}, ${games.toLocaleString()} games`),
      statTile("Points per game", ppg.toFixed(2), vsPoints(ppg, fieldPpg), pointsTone(ppg, fieldPpg)),
      statTile("Win rate", percent1(rate), vs(rate, fieldRate), tone(rate - fieldRate)),
      cutDecks && fieldCutDecks
        ? statTile("Made the top cut", percent1(cuts / cutDecks), vs(cuts / cutDecks, fieldCuts / fieldCutDecks), tone(cuts / cutDecks - fieldCuts / fieldCutDecks))
        : statTile("Made the top cut", "–", "No events with a top cut"));

    // Pilots: who played its decks, and how it does without the ones who won the most
    const pilots = (results.pilots ?? []).map(([id, name, ...flat]) => {
      const [decks, games, wins] = flat.slice(6 * w, 6 * w + 3);
      return { id, name, decks, games, wins };
    }).filter(p => p.decks).sort((a, b) => b.decks - a.decks || b.wins - a.wins);
    $("pilots-section").hidden = !pilots.length;
    const best = [...pilots].sort((a, b) => b.wins - a.wins).slice(0, TOP_PILOTS);
    const bestGames = best.reduce((k, p) => k + p.games, 0), bestWins = best.reduce((k, p) => k + p.wins, 0);
    $("pilots-lede").textContent = `${pilots.length.toLocaleString()} ${pilots.length === 1 ? "pilot" : "pilots"}, most decks first.`
      + (pilots.length > TOP_PILOTS && games > bestGames
        ? ` Without its ${TOP_PILOTS} with the most wins (${best.map(p => p.name).join(" and ")}), its win rate is `
          + `${percent1((wins - bestWins) / (games - bestGames))} (${percent1(rate)} with them, ${percent1(fieldRate)} for all decks).`
        : "");
    const pilotChip = p => el("a", {
      className: "term", href: pilotLink(p.id), title: `${p.decks} ${p.decks === 1 ? "deck" : "decks"}, ${p.wins} wins in ${p.games} games`,
    }, p.name || "Unknown", el("small", { textContent: `${p.decks} ${p.decks === 1 ? "deck" : "decks"} · ${p.games ? percent(p.wins / p.games) : "–"} win rate` }));
    const showAll = el("button", { type: "button", className: "term", textContent: `All ${pilots.length.toLocaleString()} →`,
      onclick: () => $("pilots").replaceChildren(...pilots.map(pilotChip)) });
    $("pilots").replaceChildren(...pilots.slice(0, SHOWN_PILOTS).map(pilotChip), pilots.length > SHOWN_PILOTS ? showAll : "");

    // Cards: how much more (or less) often the decks playing each one win
    const cards = cardResults(results, w);
    const tile = x => resultTile(x, decks);
    // Its best finishes in the period, newest first, each with its decklist
    const since = new Date(Date.now() - results.windows[w] * 864e5).toISOString().slice(0, 10);
    const finishes = results.top.filter(f => f[0] >= since);
    tournament = { lead, period: period(), w, finishes, byCard: new Map(cards.map(x => [x.card, { ...x, story: tile(x).story }])) };
    const few = !usable(w) ? `There are too few ${lead} decks in the last ${period()} to compare cards. Try a longer period.` : "";
    const more = cards.filter(x => x.lift > 0 && x.evidence >= SIGNAL).sort((a, b) => b.lift - a.lift);
    $("wins-more-lede").textContent = few || (more.length
      ? "Decks with these win more than the commander's other decks. Open a card for the numbers."
      : `No card clearly raises the win rate of these ${decks.toLocaleString()} decks.`);
    showWinsMore(more.map(tile));
    whenNewShown($("results-new"), released => {
      const newer = cards.filter(x => isNew(released, x.card)).sort((a, b) => b.lift - a.lift);
      $("results-new-lede").textContent = few || (newer.length
        ? `New cards in ${MIN_RESULT_DECKS} or more of these decks, best results first.`
        : `No new card is in ${MIN_RESULT_DECKS} or more of these decks yet.`);
      showResultsNew(newer.map(tile));
    });
    const less = cards.filter(x => x.lift < 0 && x.evidence <= -SIGNAL).sort((a, b) => a.lift - b.lift);
    $("wins-less-lede").textContent = few || (less.length
      ? "Decks with these win less: worth a second look."
      : "No card clearly lowers the win rate of these decks.");
    showWinsLess(less.map(tile));

    $("finishes-lede").textContent = finishes.length
      ? `${finishes.length.toLocaleString()} top ${TOP_FINISH} finishes, newest first. Records are won–lost–drawn.`
      : `No top ${TOP_FINISH} finishes in the last ${period()}.`;
    let shown = 0;
    $("finishes").replaceChildren();
    $("more-finishes").onclick = () => {
      $("finishes").append(...finishes.slice(shown, shown + PAGE_FINISHES).map(f => topFinish(key, f)));
      shown += PAGE_FINISHES;
      $("more-finishes").hidden = shown >= finishes.length;
    };
    $("more-finishes").onclick();
  }
  show();
  showPackage();
  // To test a package from elsewhere on the page, over the period shown here: elements to show
  // (every deck plays the commander, so it's left out)
  return async cards => {
    const { tiles, note } = packageView(await getLists(), cards.filter(c => !key.split("-").includes(String(c))));
    return [el("div", { className: "result-stats" }, ...tiles), el("p", { className: "muted deck-lede", textContent: note })];
  };
}
const TOP_FINISH = 4; // TOP_FINISH in build_decks.py
const TOP_PILOTS = 2; // the pilots a commander's results are shown without
const SHOWN_PILOTS = 24;
const pilotLink = id => `?tournaments&pilot=${id}`;
const dateName = date => new Date(date).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });
// A tournament deck in a list: its place, event and decklist, and a line of what else is known
// (`lead`: nodes before it, such as links). key and deck: the deck in results/lists/<key>.json, for a
// link that compares your deck with it in Deck recommendations (-1: not there); pilot: who played it. The link
// names it by its commander, its tournament's TopDeck id and its standing: its place in the lists changes as events age out
const compareLink = (key, deck, pilot, tournament = "", standing = 0) => el("a", {
  className: "open", href: "?" + new URLSearchParams({ deck: "", from: tournament ? `${commanderParam(key)}.${tournament}.${standing}` : `${key}.${deck}`,
    ...(pilot && { pilot }) }), textContent: "Compare",
  title: "Compare your deck with this list: what each plays that the other doesn't, ranked by how tournament decks with those cards won",
});
function finishItem(standing, event, link, lead, facts, key = "", deck = -1, pilot = 0, tournament = "") {
  return el("li", { className: "finish" },
    el("span", { className: "place", textContent: ordinal(standing) }),
    el("span", { className: "deck-name", textContent: event }),
    el("span", { className: "finish-links" }, listLink(link) ?? "", key && deck >= 0 ? compareLink(key, deck, pilot, tournament, standing) : ""),
    el("span", { className: "deck-meta" }, ...lead.flatMap(node => [node, " · "]), facts.join(" · ")));
}
// A row of a commander's results/<key>.json top, as finishItem shows it
const topFinish = (key, [date, event, size, standing, won, lost, drew, link, pilot, pilotName, deck = -1, tournament = ""]) =>
  finishItem(standing, event, link, pilot ? [el("a", { href: pilotLink(pilot), textContent: pilotName || "Unknown pilot" })] : [],
    [`of ${size} players`, dateName(date), `${won}–${lost}–${drew}`], key, deck, pilot, tournament);

// === Tournaments: every commander's results, and the cards that win across commanders ===
const PAGE_ROWS = 25;
const DEFAULT_MIN_DECKS = 20;
const tournamentsMessage = text => {
  $("tournaments-message").textContent = text;
  $("tournaments-message").hidden = !text;
};
const showTourMore = typedGallery($("tour-more-types"), $("tour-more"), $("more-tour-more"));
const showTourNew = typedGallery($("tour-new-types"), $("tour-new"), $("more-tour-new"));
const showTourLess = typedGallery($("tour-less-types"), $("tour-less"), $("more-tour-less"));
const artCrop = id => `https://cards.scryfall.io/art_crop/front/${id[0]}/${id[1]}/${id}.jpg`;
const SORTS_BY = { decks: r => r.decks, ppg: r => r.ppg, wins: r => r.rate, cut: r => r.cut ?? -1 };
const PILOT_SORTS = { points: r => r.points, ...SORTS_BY };
const FOUND_PILOTS = 12; // in a search's results
// Rows of a leaderboard from totals one window after another: those of window w
function totalsRow(flat, w) {
  const [decks, games, wins, cutDecks, cuts, draws] = flat.slice(6 * w, 6 * w + 6);
  return { decks, games, rate: games ? wins / games : 0, points: 5 * wins + draws, ppg: perGame(games, wins, draws),
    cut: cutDecks ? cuts / cutDecks : null };
}
// A leaderboard's numbers: decks (and their share of all fieldDecks, if given), then each of `columns`, compared with
// every deck's (field) where it has one
function rankCells(r, fieldDecks, field, columns) {
  const vs = (x, f) => (f === null || Math.abs(x - f) < SAME ? "" : points(x - f));
  const cells = {
    points: () => el("td", { className: "num" }, r.points.toLocaleString()),
    ppg: () => el("td", { className: "num" }, r.ppg.toFixed(2), el("small", {
      className: pointsTone(r.ppg, field.ppg), textContent: Math.abs(r.ppg - field.ppg) < SAME_POINTS ? ""
        : `${r.ppg > field.ppg ? "▲" : "▼"} ${Math.abs(r.ppg - field.ppg).toFixed(2)}` })),
    wins: () => el("td", { className: "num" }, percent1(r.rate), el("small", { className: r.rate > field.rate ? "up" : "down", textContent: vs(r.rate, field.rate) })),
    cut: () => el("td", { className: "num" }, r.cut === null ? "–" : percent1(r.cut),
      el("small", { className: r.cut > field.cut ? "up" : "down", textContent: r.cut === null ? "" : vs(r.cut, field.cut) })),
  };
  return [el("td", { className: "num" }, r.decks.toLocaleString(),
    fieldDecks ? el("small", { className: "share", textContent: percent1(r.decks / fieldDecks) + " of decks" }) : ""),
    ...columns.map(c => cells[c]())];
}
// Points a sort is by, in words
const SORT_NAMES = { decks: "tournament decks", points: "match points", ppg: "match points per game", wins: "win rate",
  cut: "share of decks making the top cut" };

async function showTournaments() {
  const [all, { names, files }] = await Promise.all([getResultsIndex(), loadDeckData()]);
  if (!all) return tournamentsMessage("No tournament results yet.");
  // The Trends filters, less what doesn't apply: bracket (every deck here is cEDH), deck price (a
  // casual deck's) and min decks (the table has its own, of tournament decks). Disabled fields
  // aren't read, counted or put in the URL. Strategies are from a commander's casual decks.
  const tform = $("trend-form");
  $("tour-filters").append(tform);
  for (const name of ["b", "budget", "min"]) {
    for (const input of tform.querySelectorAll(`[name="${name}"]`)) {
      input.disabled = true;
      input.closest("fieldset, .field").hidden = true;
    }
  }
  const trends = { themes: [] }; // filled in once the filters are used
  const readFilters = trendFilters(trends, ["tournaments"]);
  let themesOf = new Map();
  const totals = all.windows.length;
  let w = all.windows.indexOf(Number(params.get("results")));
  if (w < 0) w = all.windows.indexOf(180) >= 0 ? all.windows.indexOf(180) : totals - 1;
  let by = SORTS_BY[params.get("by")] ? params.get("by") : "decks";
  $("tour-min").value = params.get("min") ?? DEFAULT_MIN_DECKS;
  const commanders = all.commanders.map(([key, flat]) => ({ key, name: commanderNames(key, names), flat }));

  function show() {
    const days = all.windows[w];
    chipRow($("tour-windows"), all.windows.map((d, i) => [i, withCount(`Last ${periodName(d)}`, all.field[i][0])]),
      w, i => { w = i; show(); });
    const fieldDecks = all.field[w][0];
    const field = totalsRow(all.field[w], 0);
    const rows = commanders.map(c => ({ ...c, ...totalsRow(c.flat, w) })).filter(r => r.decks);
    $("tour-stats").replaceChildren(
      statTile("Tournament decks", fieldDecks.toLocaleString(), `with decklists, in the last ${periodName(days)}`),
      statTile("Commanders", rows.length.toLocaleString(), `${rows.filter(r => r.decks >= DEFAULT_MIN_DECKS).length.toLocaleString()} with ${DEFAULT_MIN_DECKS} decks or more`),
      statTile("Win rate", percent1(field.rate), "of the average deck: about 1 game in 5, as draws keep it under 1 in 4"),
      statTile("Points per game", field.ppg.toFixed(2), "by the average deck: 5 for a win, 1 for a draw"));
    showLeaderboard(rows, field);
    whenShown($("ranking").parentElement, drawRanking);

    // Cards, across commanders: each compared only within the commanders that play it
    const cards = all.cards.flatMap((card, i) => {
      const [decks, n, lift, evidence] = all.stats[i].slice(4 * w, 4 * w + 4);
      return n ? [{ card, decks, n, lift: lift / 10000, evidence: evidence / 100 }] : [];
    });
    const tile = x => ({
      card: x.card, type: typeOf(x.card), bar: null, detail: points(x.lift), tone: x.lift > 0 ? "up" : "down",
      faint: Math.abs(x.evidence) < SIGNAL,
      note: `${played(x.decks, x.decks / fieldDecks)} · ${x.n} ${x.n === 1 ? "commander" : "commanders"}`,
    });
    const more = cards.filter(x => x.lift > 0 && x.evidence >= SIGNAL).sort((a, b) => b.lift - a.lift);
    const less = cards.filter(x => x.lift < 0 && x.evidence <= -SIGNAL).sort((a, b) => a.lift - b.lift);
    $("tour-more-lede").textContent = more.length ? "Their decks win more than the same commanders' decks without them."
      : "No card clearly raises its decks' win rate yet.";
    whenNewShown($("tour-new"), released => {
      const newer = cards.filter(x => isNew(released, x.card)).sort((a, b) => b.lift - a.lift);
      $("tour-new-lede").textContent = newer.length ? "New cards that enough decks play to compare, best results first."
        : "No new card is in enough decks to compare yet.";
      showTourNew(newer.map(tile));
    });
    $("tour-less-lede").textContent = less.length ? "Their decks win less: often a sign of a slower or older style of deck."
      : "No card clearly lowers its decks' win rate yet.";
    showTourMore(more.map(tile));
    showTourLess(less.map(tile));
  }

  // The commanders, sorted and filtered, PAGE_ROWS at a time
  let shownRows = PAGE_ROWS;
  let current = { rows: [], field: null };
  function showLeaderboard(rows, field) {
    current = { rows, field };
    shownRows = PAGE_ROWS;
    drawRows();
  }
  async function drawRows() {
    const { rows, field } = current;
    const min = Number($("tour-min").value) || 1;
    const q = $("tour-filter").value.trim().toLowerCase();
    // The filters, which also put the period, sort and min decks in the URL
    const days = all.windows[w];
    const f = readFilters(0, [...(days === 180 ? [] : [["results", days]]), ...(by === "decks" ? [] : [["by", by]]),
      ...(min === DEFAULT_MIN_DECKS ? [] : [["min", min]])]);
    const kept = f.active && new Set(filterCommanders(rows.map(r => ({
      key: r.key, identity: r.key.split("-").reduce((m, c) => m | index.columns.identity[c], 0),
      themes: themesOf.get(r.key) ?? [], price: -1, bracket: 0, made: [0],
    })), { ...f, window: 0, min: 0, maxPrice: null, brackets: [] }).map(c => c.key));
    const list = rows.filter(r => r.decks >= min && r.name.toLowerCase().includes(q) && (!kept || kept.has(r.key)))
      .sort((a, b) => SORTS_BY[by](b) - SORTS_BY[by](a) || b.decks - a.decks);
    for (const th of document.querySelectorAll("#tour-table th")) {
      const sort = th.querySelector("button")?.dataset.sort;
      if (sort === by) th.setAttribute("aria-sort", "descending");
      else th.removeAttribute("aria-sort");
    }
    $("tour-commanders-lede").textContent = `${list.length.toLocaleString()} commanders with ${min} decks or more`
      + (f.active ? " that match the filters" : "") + `, by ${SORT_NAMES[by]}.`;
    const page = list.slice(0, shownRows);
    const infos = await Promise.all(page.map(r => Promise.all(r.key.split("-").map(c => cardInfo(+c)))));
    if (current.rows !== rows) return;
    $("tour-rows").replaceChildren(...page.map((r, i) => {
      const href = files.has(r.key) ? tournamentLink(r.key) : "https://edhtop16.com/commander/"
        + encodeURIComponent(r.key.split("-").map(c => names[c]).sort().join(" / "));
      return el("tr", {},
        el("td", { className: "rank", textContent: i + 1 }),
        el("td", {}, el("a", { className: "who", href, ...(files.has(r.key) ? {} : { target: "_blank", rel: "noopener" }) },
          el("span", { className: "thumbs" }, ...infos[i].map(info => el("img", { src: artCrop(info.id), alt: "", loading: "lazy" }))),
          el("span", { textContent: r.name }))),
        ...rankCells(r, all.field[w][0], field, ["ppg", "wins", "cut"]));
    }));
    $("more-tour").hidden = shownRows >= list.length;
  }
  $("more-tour").onclick = () => { shownRows += PAGE_ROWS; drawRows(); };
  $("tour-filter").oninput = () => { shownRows = PAGE_ROWS; drawRows(); };
  $("tour-min").oninput = $("tour-filter").oninput;
  tform.addEventListener("input", () => { shownRows = PAGE_ROWS; drawRows(); });
  for (const button of document.querySelectorAll("#tour-table th button")) {
    button.onclick = () => { by = button.dataset.sort; shownRows = PAGE_ROWS; show(); };
  }

  // Pilot rankings (decks/results/ranking.json): the pilots with a few decks or more, for the period
  // shown, PAGE_ROWS at a time. Fetched (200 KB) the first time Pilots shows
  let ranking;
  let rankBy = "points", shownRanked = PAGE_ROWS;
  async function drawRanking() {
    const data = await (ranking ??= getJson("decks/results/ranking.json").catch(() => null));
    $("ranking").hidden = !data;
    if (!data) return;
    const v = data.windows.indexOf(all.windows[w]);
    const min = Number($("ranking-min").value) || 1;
    const field = totalsRow(all.field[w], 0);
    const list = data.pilots.map(([id, name, ...flat]) => ({ id, name, ...totalsRow(flat, v) }))
      .filter(r => r.decks >= min).sort((a, b) => PILOT_SORTS[rankBy](b) - PILOT_SORTS[rankBy](a) || b.decks - a.decks);
    for (const th of document.querySelectorAll("#ranking-table th")) {
      if (th.querySelector("button")?.dataset.sort === rankBy) th.setAttribute("aria-sort", "descending");
      else th.removeAttribute("aria-sort");
    }
    $("ranking-lede").textContent = `${list.length.toLocaleString()} pilots with ${min} decks or more in the last ${periodName(all.windows[w])}, `
      + `by ${SORT_NAMES[rankBy]}.`;
    $("ranking-rows").replaceChildren(...list.slice(0, shownRanked).map((r, i) => el("tr", {},
      el("td", { className: "rank", textContent: i + 1 }),
      el("td", {}, el("a", { className: "who", href: pilotLink(r.id), textContent: r.name || "Unknown pilot" })),
      ...rankCells(r, null, field, ["points", "ppg", "wins", "cut"]))));
    $("more-ranking").hidden = shownRanked >= list.length;
  }
  $("more-ranking").onclick = () => { shownRanked += PAGE_ROWS; drawRanking(); };
  $("ranking-min").oninput = () => { shownRanked = PAGE_ROWS; drawRanking(); };
  for (const button of document.querySelectorAll("#ranking-table th button")) {
    button.onclick = () => { rankBy = button.dataset.sort; shownRanked = PAGE_ROWS; drawRanking(); };
  }

  // Highlights: the last month's standout commanders (see highlights() in build_decks.py)
  const h = all.highlights;
  const leadOf = key => (files.has(key) ? el("a", { href: tournamentLink(key), textContent: commanderNames(key, names) }) : commanderNames(key, names));
  const whoPlayed = ([, decks, , pilots]) => `${decks} decks` + (pilots ? ` by ${pilots} ${pilots === 1 ? "pilot" : "pilots"}` : "");
  const tiles = h ? [
    h.best && statTile("Best results", leadOf(h.best[0]), `${h.best[2].toFixed(2)} points a game (all decks: ${h.field.toFixed(2)}), ${whoPlayed(h.best)}`),
    h.breakout && statTile("Breakout", leadOf(h.breakout[0]),
      `${whoPlayed(h.breakout)}: ${percent1(h.breakout[1] / h.decks)} of all decks, `
        + (h.breakout[4] ? `up from ${percent1(h.breakout[4])} the ${h.before} days before` : `with none the ${h.before} days before`)),
    h.rising && statTile("Rising", leadOf(h.rising[0]), `${h.rising[4].toFixed(2)} → ${h.rising[2].toFixed(2)} points a game, ${whoPlayed(h.rising)}`),
  ].filter(Boolean) : [];
  $("highlights-section").hidden = !tiles.length;
  $("highlights-heading").textContent = h ? `The last ${h.days} days` : "";
  $("highlights").replaceChildren(...tiles);
  show();
  whenFiltering(trends, () => {
    themesOf = new Map(trends.commanders.map(c => [c.key, c.themes]));
    drawRows();
  });

  // Search: pilots by name, with what they play (decks/results/pilots.json, fetched once the search is used)
  let pilotIndex, found = [];
  const getPilots = () => (pilotIndex ??= getJson("decks/results/pilots.json").then(list => list.map(([id, name, decks, ...flat]) => {
    const played = [];
    for (let i = 0; i < flat.length; i += 2) played.push([flat[i], flat[i + 1]]);
    return { id, name, decks, played, lower: name.toLowerCase() };
  })).catch(err => { pilotIndex = null; throw err; }));
  const decksOf = n => `${n.toLocaleString()} ${n === 1 ? "deck" : "decks"}`;
  const leadLink = key => (files.has(key) ? el("a", { href: tournamentLink(key), textContent: commanderNames(key, names) }) : commanderNames(key, names));
  async function searchPilots() {
    const typed = $("pilot-input").value.trim(), q = typed.toLowerCase();
    $("pilot-note").textContent = "";
    $("pilot-results").hidden = q.length < 2;
    found = [];
    if (q.length < 2) return;
    let pilots;
    try { pilots = await getPilots(); } catch { $("pilot-note").textContent = "Couldn't load the pilots. Please try again."; return; }
    if ($("pilot-input").value.trim().toLowerCase() !== q) return; // typed on meanwhile
    found = pilots.filter(p => p.lower.includes(q));
    $("pilot-results").hidden = !found.length;
    if (!found.length) {
      $("pilot-note").textContent = `No pilot in these tournaments is named like “${typed}”.`;
      return;
    }
    $("pilot-results").replaceChildren(el("h3", { className: "sub-heading" }, `Pilots: ${found.length.toLocaleString()}`),
      el("ul", { className: "found-list" }, ...found.slice(0, FOUND_PILOTS).map(p => el("li", {},
        el("a", { href: pilotLink(p.id), textContent: p.name || "Unknown pilot" }), " ",
        el("small", {}, decksOf(p.decks), p.played.length ? ": " : "", ...p.played.slice(0, 3).flatMap(([key, n], i) =>
          [i ? ", " : "", leadLink(key), ` ${n}`]), p.played.length > 3 ? `, and ${p.played.length - 3} more` : "")))),
      found.length > FOUND_PILOTS ? el("p", { className: "muted", textContent: `And ${(found.length - FOUND_PILOTS).toLocaleString()} more: type more of the name.` }) : "");
  }
  $("pilot-input").onfocus = () => getPilots().catch(() => {});
  $("pilot-input").oninput = searchPilots;
  // Enter: the pilot of exactly that name (the one with most decks), or the only one found
  $("pilot-input").onkeydown = e => {
    if (e.key !== "Enter") return;
    const q = $("pilot-input").value.trim().toLowerCase();
    const pick = found.find(p => p.lower === q) ?? (found.length === 1 ? found[0] : null);
    if (pick) location.search = pilotLink(pick.id);
  };
  tournamentsMessage("");
  $("tournaments-page").hidden = false;
  pageSections($("tournaments-page"), $("tour-views"), [["commanders", "Commanders"], ["pilots", "Pilots"], ["cards", "Cards"]],
    $("tour-how"), {
      commanders: "cEDH tournaments of 16 players or more. Commanders by decks, points per game (5 for a win, 1 for a draw), "
        + "win rate or top cut, each compared with every deck's.",
      pilots: "Players with 5 or more tournament decks in two years, by match points, points per game, games won or top "
        + "cuts. Search a pilot by name at the top.",
      cards: "Each card's decks are measured against the same commander's decks without it, then averaged over the "
        + "commanders that play it, so a card isn't credited for the commanders it's played with. ▲ and ▼ are how many "
        + "points higher or lower their win rate is. A card can stand for a style of deck (turbo lists play Rite of Flame, "
        + "slower ones Force of Will), so read these as what winning decks play, not proof a card wins on its own. Faded: "
        + "too few decks to be sure yet.",
    });
}

// === A pilot's page: every tournament deck they played (decks/results/pilots/<block>.json) ===
const PILOT_BLOCK = 64; // PILOT_BLOCK in build_decks.py
const showPilotCards = typedGallery($("pilot-cards-types"), $("pilot-cards"), $("more-pilot-cards"));
async function showPilot(id) {
  const [all, { names, files }, block, ranked] = await Promise.all([getResultsIndex(), loadDeckData(),
    Number.isInteger(id) && id > 0 ? getJson(`decks/results/pilots/${Math.floor(id / PILOT_BLOCK)}.json`).catch(() => ({})) : {},
    getJson("decks/results/ranking.json").catch(() => null)]);
  if (!block[id]) return tournamentsMessage("There's no such pilot in these tournament results.");
  const [name, rows, liked = [], , rivals = []] = block[id];
  document.title = `${name || "Unknown pilot"} · PlainSight`;
  $("pilot-name").textContent = name || "Unknown pilot";
  // Who they meet most: [pilot, name, events together, events they placed higher at]
  $("pilot-rivals-panel").hidden = !rivals.length;
  $("pilot-rivals").replaceChildren(...rivals.map(([other, otherName, together, ahead]) => el("a", {
    className: "term", href: pilotLink(other) }, otherName || "Unknown pilot",
  el("small", { textContent: `${together} events, ahead at ${ahead}` }))));

  // Their record, against every deck's over the same two years
  let games = 0, wins = 0, draws = 0, cutEvents = 0, cuts = 0;
  for (const [, , , cut, standing, won, lost, drew] of rows) {
    games += won + lost + drew;
    wins += won;
    draws += drew;
    cutEvents += cut > 0;
    cuts += cut > 0 && standing <= cut;
  }
  const [, fieldGames, fieldWins, fieldCutDecks, fieldCuts, fieldDraws = 0] = all?.field.at(-1) ?? [];
  const ppg = perGame(games, wins, draws), fieldPpg = perGame(fieldGames, fieldWins, fieldDraws);
  const vs = (x, field) => (!field ? "" : (Math.abs(x - field) < SAME ? "About the same as" : points(x - field) + " vs")
    + ` ${percent1(field)} for all decks`);
  const tone = (x, field) => (!field || Math.abs(x - field) < SAME ? "" : x > field ? "up" : "down");
  const rate = games ? wins / games : 0, fieldRate = fieldGames && fieldWins / fieldGames;
  const cutRate = cutEvents ? cuts / cutEvents : 0, fieldCut = fieldCutDecks && fieldCuts / fieldCutDecks;
  $("pilot-stats").replaceChildren(
    statTile("Tournament decks", rows.length.toLocaleString(), `in the last ${periodName(all?.windows.at(-1) ?? 730)}, ${games.toLocaleString()} games`),
    statTile("Points per game", games ? ppg.toFixed(2) : "–", fieldGames ? vsPoints(ppg, fieldPpg) : "", fieldGames ? pointsTone(ppg, fieldPpg) : ""),
    statTile("Win rate", games ? percent1(rate) : "–", vs(rate, fieldRate), tone(rate, fieldRate)),
    cutEvents ? statTile("Made the top cut", `${cuts} of ${cutEvents}`, vs(cutRate, fieldCut), tone(cutRate, fieldCut))
      : statTile("Made the top cut", "–", "No events with a top cut"));

  // Commanders: what they played, most decks first, each with how they did on it
  const leadName = (key, lead) => (key ? commanderNames(key, names) : lead) || "Unknown commander";
  const leadLink = (key, lead) => (files.has(key) ? el("a", { href: tournamentLink(key), textContent: leadName(key, lead) }) : leadName(key, lead));
  const byCommander = new Map();
  for (const [, , , , , won, lost, drew, key, lead] of rows) {
    const c = byCommander.get(key || lead) ?? { key, lead, decks: 0, games: 0, wins: 0 };
    byCommander.set(key || lead, { ...c, decks: c.decks + 1, games: c.games + won + lost + drew, wins: c.wins + won });
  }
  const theirs = [...byCommander.values()].sort((a, b) => b.decks - a.decks || b.wins - a.wins);
  $("pilot-commanders").replaceChildren(el("span", { className: "label", textContent: "Plays" }), ...theirs.map(c =>
    el(files.has(c.key) ? "a" : "span", { className: "term", ...(files.has(c.key) ? { href: tournamentLink(c.key) } : {}),
      title: `${c.decks} ${c.decks === 1 ? "deck" : "decks"}, ${c.wins} wins in ${c.games} games` },
    leadName(c.key, c.lead), el("small", { textContent: `${c.decks} ${c.decks === 1 ? "deck" : "decks"} · ${c.games ? percent(c.wins / c.games) : "–"} win rate` }))));

  // The header: their main commander's art, how long and how much they've played, their rank and best finish
  const main = theirs.find(c => c.key);
  if (main) {
    const leaders = main.key.split("-").map(Number);
    const infos = await Promise.all(leaders.map(cardInfo));
    const art = infos.map(({ name: card, id: image }, i) =>
      el("button", { type: "button", className: "card", onclick: () => openCard(image, leaders[i]) }, el("img", { src: imageUrl(image), alt: card })));
    $("pilot-art").replaceChildren(art.length > 1 ? overlap(art) : withFlip(art[0], art[0].querySelector("img"), infos[0]));
  }
  const since = new Date(rows.at(-1)[0]).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  let rank = "";
  if (ranked) {
    const last = ranked.windows.length - 1;
    const order = ranked.pilots.map(([pilot, , ...flat]) => [pilot, totalsRow(flat, last).points]).sort((a, b) => b[1] - a[1]);
    const i = order.findIndex(([pilot]) => pilot === id);
    if (i >= 0) rank = ` · #${(i + 1).toLocaleString()} of ${order.length.toLocaleString()} ranked pilots by match points`;
  }
  $("pilot-meta").textContent = `${rows.length.toLocaleString()} tournament ${rows.length === 1 ? "deck" : "decks"} since ${since}${rank}`;
  const best = [...rows].sort((a, b) => a[4] / a[2] - b[4] / b[2] || b[2] - a[2])[0]; // the highest place for the field's size
  $("pilot-best").hidden = !best;
  $("pilot-best").replaceChildren(el("span", { className: "label", textContent: "Best finish" }),
    `${ordinal(best[4])} of ${best[2]} at ${best[1]}, ${dateName(best[0])}, with `, leadLink(best[8], best[9]));

  // Favorite cards: what they play more than other pilots of the same commanders (pilot_cards in build_decks.py)
  const known = rows.filter(r => r[8]);
  const knownGames = known.reduce((k, r) => k + r[5] + r[6] + r[7], 0), knownWins = known.reduce((k, r) => k + r[5], 0);
  $("pilot-cards-lede").textContent = liked.length
    ? `Cards they play in more of their ${known.length} decks than other pilots of the same commanders do, the most more first. `
      + "For each: how many other tournament decks of those commanders play it, and how much higher or lower their win rate is with it than without it."
    : "Favorite cards need 2 or more of their decks to play a card more than other pilots' decks do.";
  await showPilotCards(liked.map(([card, decks, g, k, expected]) => ({
    card, type: typeOf(card), detail: `in ${decks} of ${known.length} decks`, bar: decks / known.length,
    note: `In ${percent(Math.min(1, expected / known.length))} of others' decks`
      + (g && knownGames > g ? ` · ${winChange(k / g, (knownWins - k) / (knownGames - g))}` : ""),
  })));

  showListsOverTime(id, rows, theirs, names, leadName);

  // Their tournaments, newest first
  let shown = 0;
  $("pilot-events").replaceChildren();
  $("more-pilot-events").onclick = () => {
    $("pilot-events").append(...rows.slice(shown, shown + PAGE_FINISHES).map(([date, event, size, , standing, won, lost, drew, key, lead, link, deck = -1, tournament = ""]) =>
      finishItem(standing, event, link, [leadLink(key, lead)], [`of ${size} players`, dateName(date), `${won}–${lost}–${drew}`], key, deck, id, tournament)));
    shown += PAGE_FINISHES;
    $("more-pilot-events").hidden = shown >= rows.length;
  };
  $("more-pilot-events").onclick();
  tournamentsMessage("");
  $("pilot-page").hidden = false;
}

// A pilot's lists over time, for each commander they played 2 or more kept decks of: the cards in
// some of those lists but not all, with their games won with each and without; their earlier events
// against their later; and event by event, what changed from the list before (results/lists/<key>.json)
const PAGE_VERSIONS = 10;
const showChanged = typedGallery($("pilot-changed-types"), $("pilot-changed"), $("more-pilot-changed"));
function showListsOverTime(pilot, rows, theirs, names, leadName) {
  const kept = key => rows.filter(r => r[8] === key && r[11] >= 0).reverse(); // oldest first
  const listed = theirs.filter(c => c.key && kept(c.key).length >= 2);
  $("pilot-lists-panel").hidden = !listed.length;
  if (!listed.length) return;
  let chosen = listed[0].key;
  // [games, wins] of some of these decks
  const record = decks => decks.reduce(([g, k], { row }) => [g + row[5] + row[6] + row[7], k + row[5]], [0, 0]);
  const rateOf = ([g, k]) => (g ? percent(k / g) : "–");
  async function draw() {
    const key = chosen;
    chipRow($("pilot-lists-commanders"), listed.map(c => [c.key, withCount(leadName(c.key), kept(c.key).length)]),
      key, k => { chosen = k; draw(); });
    const lists = await getJson(`decks/results/lists/${key}.json`);
    if (key !== chosen) return; // another commander was picked meanwhile
    const decks = kept(key).map(row => {
      let p = 0;
      return { row, cards: new Set(lists.decks[row[11]].slice(4).map(gap => lists.cards[p += gap])) };
    });
    const n = decks.length;
    const half = Math.floor(n / 2);
    $("pilot-lists-lede").textContent = `Their ${n} ${leadName(key)} lists from tournaments, from ${dateName(decks[0].row[0])} to ${dateName(decks.at(-1).row[0])}. `
      + (n >= 4 ? `Their win rate was ${rateOf(record(decks.slice(0, half)))} in their first ${half} events and ${rateOf(record(decks.slice(half)))} in their last ${n - half}. ` : "")
      + "A few events are few games, so read the differences loosely.";

    // Cards in some lists but not all, the clearest difference in games won first: a difference
    // counts for more with more games on both sides (weighted as in pooled() in build_decks.py)
    const all = record(decks);
    const changed = [...new Set(decks.flatMap(d => [...d.cards]))].flatMap(card => {
      const having = decks.filter(d => d.cards.has(card));
      if (having.length === n) return [];
      const [g, k] = record(having);
      const [gw, kw] = [all[0] - g, all[1] - k];
      return g && gw ? [{ card, decks: having.length, g, k, gw, kw, rate: k / g, without: kw / gw }] : [];
    }).map(x => ({ ...x, clear: Math.abs(x.rate - x.without) * Math.sqrt(1 / (1 / x.g + 1 / x.gw)) }))
      .sort((a, b) => b.clear - a.clear || b.decks - a.decks);
    $("pilot-changed-lede").textContent = changed.length
      ? "In some of these lists but not all. ▲ and ▼: how much higher or lower their win rate was with it than without it, "
        + "the clearest differences first, counting more games for more."
      : "They played the same cards every time.";
    showChanged(changed.map(x => ({
      card: x.card, type: typeOf(x.card), bar: x.decks / n, detail: points(x.rate - x.without),
      tone: x.rate > x.without ? "up" : x.rate < x.without ? "down" : "",
      note: `In ${x.decks} of ${n} lists · win rate ${percent(x.rate)} with it, ${percent(x.without)} without`,
    })));

    // Event by event, newest first, each against the list before it
    const byName = (a, b) => names[a].localeCompare(names[b]);
    const items = decks.map((d, i) => {
      const before = decks[i - 1];
      const added = before ? [...d.cards].filter(c => !before.cards.has(c)).sort(byName) : [];
      const cut = before ? [...before.cards].filter(c => !d.cards.has(c)).sort(byName) : [];
      const [date, event, size, , standing, won, lost, drew, , , link, deck, tournament = ""] = d.row;
      const games = won + lost + drew;
      const change = !before ? "their first list here" : added.length || cut.length ? `+${added.length} −${cut.length} since the last` : "no changes since the last";
      const details = el("details", {},
        el("summary", {},
          el("span", { className: "sim", textContent: games ? percent(won / games) : "–", title: "Win rate" }),
          el("span", { className: "deck-name", textContent: event }),
          el("span", { className: "finish-links" }, listLink(link) ?? "", compareLink(key, deck, pilot, tournament, standing)),
          el("span", { className: "deck-meta", textContent: [dateName(date), `${ordinal(standing)} of ${size}`, `${won}–${lost}–${drew}`, change].join(" · ") })));
      details.addEventListener("toggle", () => details.append(el("div", { className: "deck-body" },
        ...(before ? [
          el("p", { className: "added", textContent: added.length ? `Added (${added.length}):` : "Nothing added." }),
          el("div", { className: "term-items" }, ...added.map(c => cardButton(c, names))),
          el("p", { className: "cut", textContent: cut.length ? `Cut (${cut.length}):` : "Nothing cut." }),
          el("div", { className: "term-items" }, ...cut.map(c => cardButton(c, names))),
        ] : [el("p", { textContent: `${d.cards.size} cards besides basic lands:` }), ...typeGroups([...d.cards], names)]))), { once: true });
      return el("li", {}, details);
    }).reverse();
    let shown = 0;
    $("pilot-versions").replaceChildren();
    $("more-pilot-versions").onclick = () => {
      $("pilot-versions").append(...items.slice(shown, shown + PAGE_VERSIONS));
      shown += PAGE_VERSIONS;
      $("more-pilot-versions").hidden = shown >= items.length;
    };
    $("more-pilot-versions").onclick();
  }
  draw().catch(err => {
    console.error(err);
    $("pilot-lists-lede").textContent = "Couldn't load their lists. Please try again.";
  });
}

// === Trends ===
const DEFAULT_DAYS = 30;
const NEW_DAYS = 120; // a card first printed this recently is new
const MAX_TRENDING = 300;
const percent = x => `${Math.round(x * 100)}%`;
// "15% play it (13 decks)": the share of decks that play a card, and how many that is
// (toLocaleString's format, from one formatter: making one a call is slow, and pages show thousands)
const thousands = new Intl.NumberFormat().format;
const played = (decks, share) => `${percent(share)} play it (${thousands(decks)} ${decks === 1 ? "deck" : "decks"})`;
let releasedPromise; // index/released.json: first release, in days since 1993-01-01
const getReleased = () => (releasedPromise ??= getJson("index/released.json").catch(err => { releasedPromise = null; throw err; }));
// draw(released) once el, which shows new cards, is on screen, so a page fetches those dates only to show them
const whenNewShown = (el, draw) => whenShown(el, () => getReleased().then(draw, () => {}));
const today = Math.floor((Date.now() - Date.UTC(1993, 0, 1)) / 864e5);
const isNew = (released, card) => released[card] >= today - NEW_DAYS;
const showRising = typedGallery($("rising-types"), $("rising"), $("more-rising"));
const showNewCards = typedGallery($("new-types"), $("new-cards"), $("more-new"));
const showRisingCommanders = commanderGallery($("rising-commanders"), $("more-rising-commanders"));
const showPopularCommanders = commanderGallery($("popular-commanders"), $("more-popular-commanders"));
const showTrendRising = typedGallery($("trend-rising-types"), $("trend-rising"), $("more-trend-rising"));
const showTrendPlayed = typedGallery($("trend-played-types"), $("trend-played"), $("more-trend-played"));
const showTrendNew = typedGallery($("trend-new-types"), $("trend-new"), $("more-trend-new"));
const trendsMessage = text => {
  $("trends-message").textContent = text;
  $("trends-message").hidden = !text;
};

let trendData; // decks/trends.json, with each commander's name and colors
let trendCombos; // decks/trend-combos.json
// The combo at index in trend-combos.json, from its block of decks/trend-combo-details/ (fetched the first
// time one of the block's is asked for): how it works, as comboSteps wants it, and the commanders playing it
// most ([[commander file name, its decks playing it]])
const COMBO_BLOCK = 100; // COMBO_BLOCK in build_decks.py
const comboBlocks = new Map();
async function trendComboDetails(index) {
  const k = Math.floor(index / COMBO_BLOCK);
  if (!comboBlocks.has(k)) {
    comboBlocks.set(k, getJson(`decks/trend-combo-details/${k}.json`));
    comboBlocks.get(k).catch(() => comboBlocks.delete(k)); // try again next time
  }
  const [mana, easy, notable, steps, commanders] = (await comboBlocks.get(k))[index % COMBO_BLOCK];
  return { how: { mana, easy, notable, steps }, commanders };
}
// The commanders whose decks play a Trends combo most, each linked to its page's combos: its decks
// playing it, and their share of its decks
async function comboCommanders(index, trends, names) {
  const { commanders } = await trendComboDetails(index);
  const made = new Map(trends.commanders.map(c => [c.key, c.made[0]]));
  return [el("ul", { className: "found-list combo-commanders" }, ...commanders.map(([key, decks]) => el("li", {},
    el("a", { href: `${commanderLink(key)}&view=combos`, textContent: commanderNames(key, names) }), " ",
    el("small", { textContent: `${decksText(decks)}${made.get(key) ? `, ${percent(decks / made.get(key))} of its decks` : ""}` })))),
  el("p", { className: "muted", textContent: commanders.length >= 24 ? "The 24 commanders playing it in the most decks."
    : "Every commander playing it, most decks first." })];
}
function loadTrends() {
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
// Most of each commander's cards, for a filtered Trends: decks/trend-cards/<identity>.json, only for
// the color identities of the commanders it keeps (one, with a color filter)
const identityCards = new Map();
function loadTrendCards(trends, scope) {
  return Promise.all([...new Set(scope.map(c => c.identity))].map(colors => {
    if (!identityCards.has(colors)) {
      const loading = getJson(`decks/trend-cards/${colors}.json`).then(rows => withCards(trends.commanders, rows));
      loading.catch(() => identityCards.delete(colors)); // try again next time
      identityCards.set(colors, loading);
    }
    return identityCards.get(colors);
  }));
}

// On pages that don't need Trends' data (decks/trends.json, a few hundred KB) but for their filters:
// fetches it into `trends` once the filters are opened (or open already, from the URL), then done()
function whenFiltering(trends, done) {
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
function trendFilters(trends, lead) {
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

async function showTrends() {
  const [{ decks }, trends, released] = await Promise.all([loadDeckData(), loadTrends(), getReleased()]);
  const windows = [{ days: null, since: 0 }, ...decks.windows.map((days, i) => ({ days, since: decks.since[i] }))];
  const fromUrl = windows.findIndex(w => String(w.days ?? "all") === params.get("w"));
  let w = windows[fromUrl]?.since != null ? fromUrl : windows.findIndex(x => x.days === DEFAULT_DAYS && x.since !== null);
  if (w < 0) w = 0;

  const readFilters = trendFilters(trends, ["trends"]);

  let shownFor;
  async function update() {
    const f = readFilters(w, [["w", windows[w].days ?? "all"]]);
    const { active } = f;
    chipRow($("trend-windows"), windows.map((x, i) => [i, x.days ? `${x.days} days` : "All time",
      x.since === null, x.since === null ? "Not enough data yet" : ""]).reverse(), w, i => { w = i; update(); });

    const scope = active ? filterCommanders(trends.commanders, f) : trends.commanders;
    const { popular, rising, total, recent } = trendingCommanders(scope, w);
    const days = windows[w].days;
    $("trend-summary").textContent = !scope.length ? "No commanders match these filters."
      : (days ? `${recent.toLocaleString()} decks made in the last ${days} days, of ` : "")
        + `${total.toLocaleString()} decks by ${scope.length.toLocaleString()} commanders`;
    $("rising-commanders-panel").hidden = $("rising-cards-panel").hidden = !days;
    showRisingCommanders(rising.map(c => ({ key: c.key, name: c.name,
      detail: `${c.made[w]} new decks · ${c.ratio.toFixed(1)}× its usual share` })));
    $("popular-commanders-lede").textContent = days ? `Most decks made in the last ${days} days.` : "Most decks of all time.";
    showPopularCommanders(popular.map(c => ({ key: c.key, name: c.name,
      detail: `${c.made[w].toLocaleString()} ${days ? "new " : ""}decks` })));

    // Cards: over every deck at once, or the filtered commanders' (which needs most of their cards)
    const asked = shownFor = {};
    if (active) {
      trendsMessage("Loading cards…");
      await loadTrendCards(trends, scope);
      if (asked !== shownFor) return;
      trendsMessage("");
    }
    const cards = trendingCards(active ? scope : [trends.everything], w);
    const pick = (x, detail) => ({ card: x.card, type: typeOf(x.card), detail, bar: x.share });
    showTrendRising(cards.rising.slice(0, MAX_TRENDING).map(x => pick(x, `${percent(x.was)} → ${played(x.decks, x.share)}`)));
    $("trend-played-lede").textContent = days ? `The share of the decks made in the last ${days} days that play each card.`
      : "The share of all these decks that play each card.";
    showTrendPlayed(cards.popular.slice(0, MAX_TRENDING).map(x => pick(x, played(x.decks, x.share))));
    showTrendNew(cards.popular.filter(x => isNew(released, x.card)).slice(0, MAX_TRENDING)
      .map(x => pick(x, played(x.decks, x.share))));

    // Combos: over the decks of the color identities kept (the other filters don't narrow them), once
    // their section shows: they're another 150 KB
    $("rising-combos-panel").hidden = !days;
    whenShown($("trends-page").querySelector('[data-view="combos"]'), () => drawCombos(asked, f, scope, days));
  }
  async function drawCombos(asked, { active }, scope, days) {
    trendCombos ??= getJson("decks/trend-combos.json").catch(() => null);
    const { names: deckNames } = await loadDeckData();
    const comboData = await trendCombos;
    if (asked !== shownFor || !comboData) return;
    const combos = trendingCombos(comboData, active ? new Set(scope.map(c => c.identity)) : null, w);
    const these = days ? `the decks made in the last ${days} days` : "all these decks";
    $("trend-combos-note").hidden = !active;
    $("trend-combos-note").textContent = "Combos follow the color filter: the decks of the kept commanders' color identities, "
      + "whatever the other filters.";
    // Combos that differ in one card as one, as on a commander's page
    const rows = (list, say) => groupCombos(list).map(group => {
      const row = comboRow(group, () => say(group.options[0].combo));
      const first = group.options[0].combo;
      row.how = async () => comboSteps({ id: first.id, how: (await trendComboDetails(first.index)).how }, group.options.length > 1 && group.options[0].card);
      row.more = [["Commanders playing it", () => comboCommanders(first.index, trends, deckNames)]];
      return row;
    });
    $("trend-rising-combos-lede").textContent = `Combos ${these} play more often than these decks do overall, from a few `
      + "decks up counting for more.";
    showRows($("trend-rising-combos"), $("more-trend-rising-combos"), rows(combos.rising.slice(0, MAX_TRENDING),
      x => `${percent1(x.was)} → ${percent1(x.share)} of decks (${decksText(x.decks)})`));
    $("trend-played-combos-lede").textContent = `The share of ${these} that play every card of each combo.`;
    showRows($("trend-played-combos"), $("more-trend-played-combos"), rows(combos.popular.slice(0, MAX_TRENDING),
      x => `${percent1(x.share)} of decks (${decksText(x.decks)})`));
    $("trend-new-combos-lede").textContent = `Combos with a card first printed in the last few months, by how many of ${these} play them.`;
    showRows($("trend-new-combos"), $("more-trend-new-combos"), rows(combos.popular.filter(x => x.cards.some(c => isNew(released, c)))
      .slice(0, MAX_TRENDING), x => `${percent1(x.share)} of decks (${decksText(x.decks)})`));
  }
  $("trend-form").addEventListener("input", async () => {
    await update();
    sections();
  });
  await update();
  trendsMessage("");
  $("trends-page").hidden = false;
  const sections = pageSections($("trends-page"), $("trend-views"), [["commanders", "Commanders"], ["cards", "Cards"], ["combos", "Combos"]], $("trends-how"), {
    commanders: "Rising: commanders whose share of the decks made in the period beats their share of all decks the most, "
      + "relative to it, so going from 1% to 4% beats 60% to 66%. Most popular: the most decks made in the period. The "
      + "filters keep the commanders that pass them (color identity: exactly those colors).",
    cards: "Rising cards: what the period's new decks play more often than these commanders' decks do overall. Most played: "
      + "the share of the period's decks that play each card. New cards: first printed in the last few months. With "
      + "filters, the cards are those of the commanders that pass them.",
    combos: "Commander Spellbook's combos that decks play every card of (the commander counting). Rising: played more by "
      + "the period's new decks than by all the decks, relative to how many play them, so 1% to 3% beats 20% to 25%. Most "
      + "played: the share of the period's decks. New: with a card first printed in the last few months. Combos that "
      + "differ in one card show as one. The color filter keeps the decks of those color identities; the other filters "
      + "don't narrow combos.",
  });
}

// Cheaper cards that do the same thing (prices/alts/<block>.json, from build_prices.py's
// alternatives()), under a card's prices in its details
const ALT_BLOCK = 256; // ALT_BLOCK in build_prices.py
const altBlocks = new Map();
// A card's cheaper alternatives (card numbers; undefined: none)
async function altsOf(card) {
  const k = Math.floor(card / ALT_BLOCK);
  if (!altBlocks.has(k)) altBlocks.set(k, getJson(`prices/alts/${k}.json`).catch(() => ({}))); // none for that block: {}
  return (await altBlocks.get(k))[card % ALT_BLOCK];
}
async function showAlternatives(card) {
  $("card-alts").hidden = true;
  if (card === null || !index) return;
  const alts = await altsOf(card);
  if (!alts || openedCard !== card) return;
  const infos = await Promise.all(alts.map(cardInfo));
  if (openedCard !== card) return;
  $("alts").replaceChildren(...alts.map((alt, i) => el("li", {},
    el("button", { type: "button", className: "term", textContent: infos[i].name, onclick: () => openCard(infos[i].id, alt) }), " ",
    el("small", { textContent: index.columns.price[alt] >= 0 ? `from ${money.formatUsd(index.columns.price[alt] / 100)}` : "" }))));
  $("card-alts").hidden = false;
}

// === Watchlist: printings to keep an eye on, kept in this browser, and shared as a link ===
// An entry: { card (its number), id (the printing's Scryfall id), finish ("usd" or "usd_foil"), set }
const WATCH_KEY = "watchlist";
function readWatch() {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY)) ?? []; } catch { return []; }
}
function writeWatch(list) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); } catch {}
}
const watching = (list, id, finish) => list.findIndex(w => w.id === id && w.finish === finish);
// In a link: card.id.finish (the card by name; an older link's by number; 0 nonfoil, 1 foil), comma-separated
const WATCH_FINISHES = ["usd", "usd_foil"];
const watchParam = list => list.map(w => `${w.name ? slugOf(w.name) : w.slug ?? w.card ?? ""}.${w.id}.${WATCH_FINISHES.indexOf(w.finish)}`).join(",");
const fromWatchParam = text => text.split(",").map(x => x.split(".")).filter(x => x.length === 3)
  .map(([card, id, f]) => ({ ...(/^\d+$/.test(card) ? { card: Number(card) } : { card: null, slug: card || undefined }), id,
    finish: WATCH_FINISHES[Number(f)] ?? "usd" }));
// Watched printings with their cards' numbers today, found by name (a number changes from deploy to deploy).
// Ones saved before names were kept look theirs up on Scryfall by the printing, once (save: then kept)
async function watchedCards(list, save) {
  if (!list.length) return []; // nothing to look up: the names (about 280 KB) aren't needed
  await getNames();
  let named = false;
  for (const w of list.filter(w => !w.name && !w.slug)) {
    try {
      w.name = (await getJson(`https://api.scryfall.com/cards/${w.id}`)).name;
      named = true;
    } catch {}
    await new Promise(done => setTimeout(done, 100)); // Scryfall asks for 50 to 100 ms between requests
  }
  if (named && save) writeWatch(list);
  return list.map(w => ({ ...w, card: slugs.get(w.slug ?? (w.name && slugOf(w.name))) ?? w.card })).filter(w => Number.isInteger(w.card));
}
let onWatchChange = () => {}; // the Prices page redraws its list
function showWatchButton() {
  const finish = foil.checked ? "usd_foil" : "usd";
  const on = watching(readWatch(), current.id, finish) >= 0;
  const button = $("watch-button");
  button.textContent = on ? "★ Watching" : "☆ Watch its price";
  button.ariaPressed = String(on);
  button.title = on ? "On your watchlist (the Prices tab): click to take it off" : "Add this printing to your watchlist, on the Prices tab";
  button.hidden = openedCard === null; // its tile on the Prices page needs the card's number
  button.onclick = () => {
    const list = readWatch();
    const k = watching(list, current.id, finish);
    if (k >= 0) list.splice(k, 1);
    else list.push({ card: openedCard, id: current.id, finish, set: current.set_name, name: current.name });
    writeWatch(list);
    showWatchButton();
    onWatchChange();
  };
}

// === Prices (build_prices.py makes the data in prices/) ===
// A deck's worth: its cards at their cheapest printings now, against 30 days and a year ago, and
// the cards that moved most in 30 days (prices/cards.json)
let cardPrices;
const showDeckMovers = typedGallery($("deck-movers-types"), $("deck-movers"), $("more-deck-movers"));
// A set's printings' prices (prices/sets/set-<code>.json: {number: {id, card, finish: [now, then PRICE_WINDOWS days
// before]}}), each fetched once
const setPrices = new Map();
const getSetPrices = code => setPrices.get(code)
  ?? setPrices.set(code, getJson(`prices/sets/set-${code}.json`).catch(() => ({}))).get(code);
const windowName = w => (w === 365 ? "a year" : `${w} days`);

// The deck's worth: each card at the printing its line names ("(CMM) 400 *F*"), else at its cheapest,
// and how it changed over the period picked (w= in the URL, as on the Prices tab)
async function showDeckValue(deck, printings = new Map()) {
  cardPrices ??= getJson("prices/cards.json").catch(err => { cardPrices = null; throw err; });
  const p = await cardPrices;
  const codes = [...new Set(deck.map(c => printings.get(c)?.set).filter(Boolean))];
  const sets = Object.fromEntries(await Promise.all(codes.map(async code => [code, await getSetPrices(code)])));
  // Each card's [now, then each of PRICE_WINDOWS before] (-1: none)
  const at = new Map(deck.map(c => {
    // Only if that printing is this card ("(SNC) 197" for Tivit is Lord Xander: a mistyped number)
    const named = printings.get(c), printing = named && sets[named.set][named.number];
    const own = printing?.card === c && printing[named.finish];
    return [c, own ? { prices: own, named, id: printing.id }
      : { prices: [p.now[c], ...PRICE_WINDOWS.map(w => p[w]?.[c] ?? -1)] }];
  }));
  const now = c => at.get(c).prices[0];
  const then = (c, w) => at.get(c).prices[1 + PRICE_WINDOWS.indexOf(w)] ?? -1;
  const priced = deck.filter(c => now(c) >= 0);
  if (!priced.length) {
    $("deck-value-panel").hidden = true;
    return;
  }
  const worth = cards => cards.reduce((sum, c) => sum + now(c), 0);
  const named = priced.filter(c => at.get(c).named).length;
  const fromUrl = Number(params.get("w"));
  let w = PRICE_WINDOWS.includes(fromUrl) ? fromUrl : 30;
  let order = ["rising", "falling"].includes(params.get("order")) ? params.get("order") : "all";

  function show() {
    setParams({ w: w === 30 ? null : w, order: order === "all" ? null : order });
    chipRow($("deck-value-windows"), PRICE_WINDOWS.map(x => [x, x === 365 ? "1 year" : `${x} days`,
      !priced.some(c => then(c, x) >= 0)]), w, x => { w = x; show(); });
    // The change over the cards priced both then and now
    const both = priced.filter(c => then(c, w) >= 0);
    const total = worth(both), was = both.reduce((sum, c) => sum + then(c, w), 0), diff = total - was;
    $("deck-value-lede").replaceChildren(
      (named === priced.length ? "At the printings in your list"
        : named ? `At the printings in your list (the cheapest printing for the ${priced.length - named} without a priced one named)`
        : "At each card's cheapest printing")
        + `, the ${priced.length} cards with a price are worth ${wholeDollars(worth(priced))}`
        + (priced.length < deck.length ? ` (${deck.length - priced.length} have none)` : ""),
      ...(both.length ? [`: ${diff >= 0 ? "up" : "down"} ${wholeDollars(Math.abs(diff))} (`,
        el("span", { className: diff > 0 ? "up" : diff < 0 ? "down" : "", textContent: priceChange(total, was) }),
        `) in ${windowName(w)}` + (both.length < priced.length ? ` (the ${both.length} cards with a price then)` : "")] : []),
      ".");
    // Every card by price, most first; or rising or falling, the biggest change first
    const ratio = c => now(c) / then(c, w);
    const lists = {
      all: [...priced].sort((a, b) => now(b) - now(a)),
      rising: priced.filter(c => then(c, w) > 0 && ratio(c) > 1).sort((a, b) => ratio(b) - ratio(a)),
      falling: priced.filter(c => then(c, w) > 0 && ratio(c) < 1).sort((a, b) => ratio(a) - ratio(b)),
    };
    if (!lists[order].length) order = "all";
    chipRow($("deck-value-order"), [["all", withCount("All cards", lists.all.length)],
      ["rising", withCount("Rising", lists.rising.length), !lists.rising.length],
      ["falling", withCount("Falling", lists.falling.length), !lists.falling.length]], order, o => { order = o; show(); });
    return showDeckMovers(lists[order].map(c => {
      const { named: printing, id } = at.get(c);
      const tile = { card: c, id, type: typeOf(c), price: now(c), foil: printing?.finish > 0 };
      return order === "all" ? tile : { ...tile, ...priceTag(now(c), then(c, w), `${windowName(w)} ago`,
        printing ? [index.sets.find(([code]) => code === printing.set)?.[1], FINISHES[printing.finish]] : []) };
    }));
  }
  $("deck-value-panel").hidden = false;
  await show();
}

const PRICE_WINDOWS = [7, 30, 90, 365]; // WINDOWS in build_prices.py
const PRICE_BANDS = [1, 5, 20, 100]; // US dollars, shown as round amounts of the visitor's currency
const FINISHES = ["", "foil", "etched"];
const GAP_DAYS = 21; // longer stretches without prices are drawn dashed
const HISTORY_RANGES = [[90, "3 months"], [365, "1 year"], [1095, "3 years"], [null, "All"]];
const pricesMessage = text => {
  $("prices-message").textContent = text;
  $("prices-message").hidden = !text;
};
const dollars = cents => money.formatUsd(cents / 100);
const wholeDollars = cents => (cents >= 10000 ? money.formatUsdWhole(cents / 100) : dollars(cents));
const dayName = day => new Date(Date.UTC(1993, 0, 1) + day * 864e5)
  .toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// "+38%", "−4.5%": a change in price, to a tenth of a percent when it's under 10%
function priceChange(now, was) {
  const x = (now / was - 1) * 100;
  const digits = Math.abs(x) < 9.95 ? 1 : 0;
  return (x > 0 ? "+" : x < 0 ? "−" : "")
    + Math.abs(x).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) + "%";
}
let priceDays; // prices/days.json: the days with prices
const getPriceDays = () => (priceDays ??= getJson("prices/days.json"));
// Estimated prices, [days since the point before, change in cents (null: none until the next point),
// ...] (build_prices.py's daily()), flat between points, as [[day, cents, true, starts after none]]
function estimated(points = []) {
  const out = [];
  let d = 0, c = 0, on = false;
  for (let k = 0; k < points.length; k += 2) {
    d += points[k];
    if (on && points[k] > 1) out.push([d - 1, c, true]);
    const starts = !on;
    on = points[k + 1] !== null;
    if (on) out.push([d, (c += points[k + 1]), true, starts]);
  }
  return out;
}
// A stretch with no prices between two points: estimates run unbroken until one starts again after
// none; between ours (or ours and an estimate), more than GAP_DAYS apart
const priceGap = (a, b) => (a[2] && b[2] ? !!b[3] : b[0] - a[0] > GAP_DAYS);
// A series' price on each day with prices: series = [[day, cents or null]], where it changed
function onDays(series, days) {
  const out = [];
  let k = 0, c = null;
  for (const d of days) {
    while (k < series.length && series[k][0] <= d) c = series[k++][1];
    if (c !== null) out.push([d, c]);
  }
  return out;
}

// A price tag, the same on every tab: the price now, its change since `was` (green up, red down),
// and under it the printing (set, foil) and what it cost then, saying when ("$80.96 30 days ago")
function priceTag(now, was, when, printing = []) {
  const has = was > 0;
  return {
    price: now, detail: has ? priceChange(now, was) : "", tone: has && now > was ? "up" : has && now < was ? "down" : "",
    note: [...printing, has && `${dollars(was)} ${when}`].filter(Boolean).join(" · "),
  };
}

// A printing's row ([card, id, set, finish, now, ...]) as a tile, against its price w days before
function pricePick(r, sets, was, w) {
  const [card, id, set, finish, now] = r;
  return { card, id, type: typeOf(card), foil: finish > 0, ...priceTag(now, was, `${windowName(w)} ago`, [sets[set], FINISHES[finish]]) };
}
// A round amount of the visitor's currency near `usd` dollars: 1, 2 or 5 times a power of ten
function roundLocal(usd) {
  const x = usd * (money.rate ?? 1);
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 5, 10].map(m => m * p).reduce((a, b) => (Math.abs(Math.log(b / x)) < Math.abs(Math.log(a / x)) ? b : a));
}
// How big a change (|ln(now / then)|) a list of rises or falls is complete down to, for printings at
// `cents` or more: each band of prices keeps only its biggest changes (movers-<w>.json's cutoffs)
function completeTo(data, cents, finish, rose) {
  const first = Math.max(0, data.bands.findLastIndex(b => b <= cents));
  let cut = 0;
  for (const g of finish ? [finish === "foil" ? 1 : 0] : [0, 1]) {
    for (let b = first; b < data.bands.length; b++) cut = Math.max(cut, data.cutoffs[g][b][rose ? 1 : 0]);
  }
  return cut;
}

// A line chart of prices: points = [[day, cents]], one per day with a price. Lines across more than
// GAP_DAYS without prices are dashed. A crosshair and the day's price follow the pointer
const SVG = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text) node.textContent = text;
  return node;
}
function niceTicks(lo, hi, n) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  return ticks;
}
function priceChart(box, points, label) {
  box.replaceChildren();
  if (points.length < 2) return;
  // Drawn at the size it's shown at, so its text is the page's size (the box must be showing)
  const W = Math.max(280, box.clientWidth || 640);
  const [H, L, R, T, B] = [Math.min(240, Math.round(W * 0.42)), 74, 14, 30, 26];
  const x0 = points[0][0], x1 = points.at(-1)[0];
  let lo = Math.min(...points.map(p => p[1])), hi = Math.max(...points.map(p => p[1]));
  const pad = Math.max((hi - lo) * 0.1, hi * 0.02, 1);
  lo = Math.max(0, lo - pad);
  hi += pad;
  const x = d => L + ((d - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const y = c => T + (1 - (c - lo) / (hi - lo)) * (H - T - B);
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${label}: ${dollars(points[0][1])} on ${dayName(x0)}, ${dollars(points.at(-1)[1])} on ${dayName(x1)}` });
  for (const c of niceTicks(lo, hi, 3)) {
    root.append(svgEl("line", { class: "grid", x1: L, x2: W - R, y1: y(c), y2: y(c) }),
      svgEl("text", { class: "tick", x: L - 8, y: y(c) + 4, "text-anchor": "end" }, wholeDollars(c)));
  }
  root.append(svgEl("text", { class: "tick", x: L, y: H - 6 }, dayName(x0)),
    svgEl("text", { class: "tick", x: W - R, y: H - 6, "text-anchor": "end" }, dayName(x1)));
  // Over more than a year and a half, each new year too, where it fits between the ends
  if (x1 - x0 > 540) {
    let shown = -Infinity; // where the last year's label went: one at most every 48px
    for (let year = new Date(Date.UTC(1993, 0, 1) + x0 * 864e5).getUTCFullYear() + 1; ; year++) {
      const d = (Date.UTC(year, 0, 1) - Date.UTC(1993, 0, 1)) / 864e5;
      if (x(d) > W - R - 110) break;
      if (x(d) - L < 110 || x(d) - shown < 48) continue;
      shown = x(d);
      root.append(svgEl("line", { class: "grid", x1: x(d), x2: x(d), y1: H - B, y2: H - B + 5 }),
        svgEl("text", { class: "tick", x: x(d), y: H - 6, "text-anchor": "middle" }, String(year)));
    }
  }
  // Each step is a line of ours, a lighter one to or from an estimate, or dashed across a gap
  const paths = { line: "", est: "", gap: "" };
  const dots = [];
  const xy = ([d, c]) => `${x(d).toFixed(1)},${y(c).toFixed(1)}`;
  points.forEach((p, k) => {
    const prev = points[k - 1], next = points[k + 1];
    if (prev) paths[priceGap(prev, p) ? "gap" : prev[2] || p[2] ? "est" : "line"] += `M${xy(prev)}L${xy(p)}`;
    // A day of ours with no other close by would be no line at all: a dot instead
    if (!p[2] && (!prev || priceGap(prev, p) || prev[2]) && (!next || priceGap(p, next) || next[2])) {
      dots.push(svgEl("circle", { class: "dot", cx: x(p[0]), cy: y(p[1]), r: 3 }));
    }
  });
  root.append(...Object.entries(paths).map(([cls, d]) => svgEl("path", { class: cls, d })), ...dots);
  const cross = svgEl("line", { class: "cross", y1: T - 6, y2: H - B, visibility: "hidden" });
  const dot = svgEl("circle", { class: "dot", r: 4.5, visibility: "hidden" });
  const tip = el("span", { className: "tip", hidden: true });
  root.append(cross, dot);
  root.addEventListener("pointermove", e => {
    const rect = root.getBoundingClientRect();
    const day = x0 + ((((e.clientX - rect.left) / rect.width) * W - L) / (W - L - R)) * (x1 - x0);
    let k = points.findIndex(p => p[0] >= day);
    if (k < 0) k = points.length - 1;
    else if (k > 0 && day - points[k - 1][0] < points[k][0] - day) k--;
    const [d, c, est] = points[k];
    for (const [node, attrs] of [[cross, { x1: x(d), x2: x(d) }], [dot, { cx: x(d), cy: y(c) }]]) {
      for (const [a, v] of Object.entries({ ...attrs, visibility: "visible" })) node.setAttribute(a, v);
    }
    tip.textContent = `${dayName(d)} · ${est ? "about " : ""}${c >= 100000 ? wholeDollars(c) : dollars(c)}`;
    tip.style.left = `${Math.min(88, Math.max(12, (x(d) / W) * 100))}%`;
    tip.hidden = false;
  });
  root.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  box.append(root, tip);
}

// A chart by month, in the price chart's look: rows = [{month: "YYYY-MM", ...}], one per month in order.
// value(row): its height (a share with percent, else a count), null for none; a line, or bars with bars.
// other(row): a second, grey line to compare with. few(row): drawn faded (too few decks to go on).
// tip(row): what pointing at the month says
const monthName = month => new Date(`${month}-15`).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
function monthChart(box, rows, { value, other = null, few = () => false, tip, label, percent: isShare = false, bars = false }) {
  box.replaceChildren();
  if (!rows.length) return;
  const W = Math.max(260, box.clientWidth || 640);
  const [H, L, R, T, B] = [Math.min(W < 520 ? 220 : 300, Math.max(170, Math.round(W * 0.45))), isShare ? 42 : 48, 10, 30, 26];
  const values = rows.map(value), others = rows.map(r => (other ? other(r) : null));
  const top = Math.max(...values, ...others, isShare ? 0.05 : 1); // nulls count as 0
  const ticks = niceTicks(0, top * 1.05, W < 420 ? 3 : 4);
  const hi = Math.max(top * 1.08, ticks.at(-1));
  const step = (W - L - R) / rows.length;
  const x = i => L + (i + 0.5) * step;
  const y = v => T + (1 - v / hi) * (H - T - B);
  const tick = v => (isShare ? `${+(v * 100).toFixed(1)}%` : v.toLocaleString());
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${label}, ${monthName(rows[0].month)} to ${monthName(rows.at(-1).month)}` });
  for (const v of ticks) {
    root.append(svgEl("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      svgEl("text", { class: "tick", x: L - 8, y: y(v) + 4, "text-anchor": "end" }, tick(v)));
  }
  // The first and last months, and each January between where it fits
  const ends = rows.length > 1 ? [[0, "start"], [rows.length - 1, "end"]] : [[0, "middle"]];
  for (const [i, anchor] of ends) {
    root.append(svgEl("text", { class: "tick", x: anchor === "start" ? L : anchor === "end" ? W - R : x(i), y: H - 6, "text-anchor": anchor }, monthName(rows[i].month)));
  }
  let shown = -Infinity;
  rows.forEach((r, i) => {
    if (!r.month.endsWith("-01") || x(i) - L < 80 || W - R - x(i) < 80 || x(i) - shown < 44) return;
    shown = x(i);
    root.append(svgEl("line", { class: "grid", x1: x(i), x2: x(i), y1: H - B, y2: H - B + 5 }),
      svgEl("text", { class: "tick", x: x(i), y: H - 6, "text-anchor": "middle" }, r.month.slice(0, 4)));
  });
  if (bars) {
    const width = Math.max(1, step - Math.min(2, step / 3));
    rows.forEach((r, i) => values[i] && root.append(svgEl("rect", { class: `bar${few(r) ? " faint" : ""}`,
      x: (x(i) - width / 2).toFixed(1), y: y(values[i]).toFixed(1), width: width.toFixed(1), height: (y(0) - y(values[i])).toFixed(1),
      rx: Math.min(2, width / 2) })));
  } else {
    // A step between months with a value: faded when either month has few decks; a month on its own: a dot
    const lineOf = (vs, cls, faintCls) => {
      const paths = { [cls]: "", [faintCls]: "" };
      const dots = [];
      const pt = i => `${x(i).toFixed(1)},${y(vs[i]).toFixed(1)}`;
      vs.forEach((v, i) => {
        if (v === null) return;
        if (i && vs[i - 1] !== null) paths[few(rows[i]) || few(rows[i - 1]) ? faintCls : cls] += `M${pt(i - 1)}L${pt(i)}`;
        else if (vs[i + 1] == null) dots.push(svgEl("circle", { class: `dot${few(rows[i]) ? " faint" : ""}`, cx: x(i), cy: y(v), r: 2.5 }));
      });
      return [...Object.entries(paths).map(([c, d]) => svgEl("path", { class: c, d })), ...dots];
    };
    if (other) root.append(...lineOf(others, "other", "other faint"));
    root.append(...lineOf(values, "line", "line faint"));
  }
  const cross = svgEl("line", { class: "cross", y1: T - 6, y2: H - B, visibility: "hidden" });
  const dot = svgEl("circle", { class: "dot", r: 4.5, visibility: "hidden" });
  const tipBox = el("span", { className: "tip", hidden: true });
  root.append(cross, dot);
  root.addEventListener("pointermove", e => {
    const rect = root.getBoundingClientRect();
    const i = Math.min(rows.length - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width * W - L) / step)));
    cross.setAttribute("x1", x(i));
    cross.setAttribute("x2", x(i));
    cross.setAttribute("visibility", "visible");
    if (values[i] !== null && !bars) {
      dot.setAttribute("cx", x(i));
      dot.setAttribute("cy", y(values[i]));
    }
    dot.setAttribute("visibility", values[i] !== null && !bars ? "visible" : "hidden");
    tipBox.textContent = tip(rows[i]);
    tipBox.hidden = false;
    // Kept inside the chart
    const half = tipBox.offsetWidth / 2, at = (x(i) / W) * rect.width;
    tipBox.style.left = `${Math.min(rect.width - half, Math.max(half, at))}px`;
  });
  root.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tipBox.hidden = true;
  });
  box.append(root, tipBox);
}

// A printing's price history, under its price in its details
let historyRange = 365;
async function showHistory(id, finish) {
  $("price-history").hidden = true;
  try {
    const [days, shard] = await Promise.all([getPriceDays(), getJson(`prices/p/${id.slice(0, 3)}.json`)]);
    const prices = shard[id] ?? {};
    const key = [finish, "usd_etched", "usd_foil", "usd"].find(k => prices[k]);
    if (current?.id !== id || !key) return;
    const all = [...onDays(prices[key], days), ...estimated(prices[key + "_d"])].sort((a, b) => a[0] - b[0]);
    if (all.length < 2) return;
    const draw = () => {
      const points = historyRange ? all.filter(p => p[0] >= days.at(-1) - historyRange) : all;
      // Only the periods that show something the next one up doesn't
      chipRow($("history-ranges"), HISTORY_RANGES.filter(([r]) => !r || all[0][0] < days.at(-1) - r / 2), historyRange,
        r => { historyRange = r; draw(); });
      priceChart($("history-chart"), points, `${current.name} price`);
      const ours = points.filter(p => !p[2]);
      $("history-note").textContent = points.length < 2 ? "Not enough prices in this period."
        : (ours.length ? `${ours.length} days of TCGplayer prices since ${dayName(ours[0][0])}.` : "No TCGplayer prices in this period.")
          + (ours.length < points.length ? " The lighter line is estimated between them, from another price guide's daily prices"
            + " scaled to meet TCGplayer's." : "")
          + (points.some((p, k) => k && priceGap(points[k - 1], p))
            ? " Dashed lines cross stretches with no prices." : "");
    };
    if (historyRange && all[0][0] >= days.at(-1) - historyRange / 2) historyRange = null;
    // How much it changed: over a month, a year and as far back as it goes (2 years or more)
    const latest = all.at(-1);
    const before = w => all.findLast(p => p[0] <= latest[0] - w && latest[0] - w - p[0] <= Math.max(7, w / 10));
    const spans = [[30, "in 30 days"], [365, "in a year"]].map(([w, label]) => [before(w), label])
      .concat(latest[0] - all[0][0] > 730 ? [[all[0], `since ${year(all[0][0])}`]] : [])
      .filter(([p]) => p && p[1] > 0);
    $("history-change").replaceChildren(...spans.flatMap(([p, label], k) => [k ? " · " : "",
      el("span", { className: latest[1] > p[1] ? "up" : latest[1] < p[1] ? "down" : "", textContent: priceChange(latest[1], p[1]) }),
      ` ${label}`]));
    $("history-change").hidden = !spans.length;
    $("price-history").hidden = false;
    draw();
  } catch (err) {
    console.error(err); // no price history built: the details go without it
  }
}

const showPriceRising = typedGallery($("price-rising-types"), $("price-rising"), $("more-price-rising"));
const showPriceFalling = typedGallery($("price-falling-types"), $("price-falling"), $("more-price-falling"));
const showReserved = typedGallery($("reserved-types"), $("reserved"), $("more-reserved"));
const PRICE_VIEWS = [["movers", "Rising & falling"], ["spec", "Spec buys"], ["buyouts", "Buyouts"],
  ["spikes", "Tournament spikes"], ["reprints", "Reprints"], ["reserve", "Reserve list"], ["watch", "Watchlist"]];
const priceHow = view => ({
  movers: "Each printing's price now against the start of the period picked, among the printings at the amount picked or more on both days.",
  spec: `Cards in ${percent1(SPEC_SHARE)} or more of the Commander decks made in the last 30 days, and ${SPEC_PLAYED} times `
    + `their share of all decks or more, while their cheapest printing's price moved less than ${percent(SPEC_FLAT)} in those 30 days.`,
  buyouts: `Cards whose cheapest printing rose ${percent(BUYOUT_RISE)} or more in 30 days, while the Commander decks made in `
    + `those days play them no more than usual (under ${BUYOUT_PLAYED} times their share of all decks): a buyout, `
    + "speculation, or demand from another format.",
  spikes: `Cards in ${SPIKE_DECKS} or more of the last 90 days' cEDH tournament decks, and ${SPIKE_PLAYED} times their share `
    + "of the year's or more, with their cheapest printing's price change in those 90 days. Winning players pick up new "
    + "cards first, so prices can follow.",
  reprints: `Cards with a new paper printing out in the last ${REPRINT_DAYS} days: the older printing that was cheapest `
    + `${REPRINT_BEFORE} days before it came out (about when reprints are announced), and how it has moved since.`,
  reserve: "Cards Wizards of the Coast has promised never to reprint. The total is one of each at its cheapest nonfoil "
    + "printing; tournament-legal only leaves out Collectors' Edition, 30th Anniversary, gold-bordered and oversized "
    + "printings. Between the days we have TCGplayer's prices, the lighter line is estimated from another price guide's "
    + "daily prices, scaled to meet them.",
  watch: "Your watchlist is kept in this browser. Copy a link to share it: whoever opens it can add it to theirs.",
})[view];
const showWatched = typedGallery($("watch-types"), $("watch"), $("more-watch"));
const showSpikes = typedGallery($("spikes-types"), $("spikes"), $("more-spikes"));
const SPIKE_DECKS = 30; // at least this many tournament decks in the last 90 days play a spike
const SPIKE_PLAYED = 1.5; // and that many times its share of the year's
const showReprints = typedGallery($("reprints-types"), $("reprints"), $("more-reprints"));
const REPRINT_DAYS = 120, REPRINT_BEFORE = 45; // the same in build_prices.py
const showSpecBuys = typedGallery($("spec-buys-types"), $("spec-buys"), $("more-spec-buys"));
const showBuyouts = typedGallery($("buyouts-types"), $("buyouts"), $("more-buyouts"));
// Spec buys and buyouts: Commander play (the share of the decks made in the last 30 days against
// the share of all decks) against each card's cheapest price, now and 30 days ago (prices/cards.json)
const SPEC_SHARE = 0.003; // at least this share of new decks play a spec buy (fewer is mostly noise)
const SPEC_PLAYED = 1.5; // and that many times its usual share of decks
const SPEC_FLAT = 0.1; // while its price moved less than this
const BUYOUT_RISE = 0.3; // a buyout's price rose this much
const BUYOUT_PLAYED = 1.15; // while its share of new decks is no more than this many times its usual
async function showPrices() {
  const [meta, columns, rate, days, reserved] = await Promise.all([getMeta(), getColumns(),
    usdRate(currency), getPriceDays(), getJson("prices/reserved.json")]);
  money = moneyFormatter(currency, rate);
  index ??= buildIndex(meta, columns);
  const movers = {};
  const fromUrl = Number(params.get("w"));
  let w = PRICE_WINDOWS.includes(fromUrl) ? fromUrl : 30;
  let finish = ["nonfoil", "foil"].includes(params.get("finish")) ? params.get("finish") : "";
  // "And up" amounts, round in the visitor's currency; filtered on in US cents
  const amounts = PRICE_BANDS.map(roundLocal);
  const toCents = amount => Math.round((amount / (money.rate ?? 1)) * 100);
  let band = Math.max(0, amounts.indexOf(Number(params.get("price"))));
  const bandName = i => money.formatUsdWhole(amounts[i] / (money.rate ?? 1));
  let order = "rising";
  // The reserve list: every printing, or just the ones to play with (not Collectors' Edition's,
  // 30th Anniversary's, gold-bordered or oversized)
  let playable = params.get("rl") === "legal";
  // Which section shows: a shared watchlist opens on it
  let view = params.has("watch") ? "watch" : PRICE_VIEWS.some(([v]) => v === params.get("view")) ? params.get("view") : "movers";
  for (const id of ["spec-buys-lede", "buyouts-lede", "spikes-lede", "reprints-lede"]) $(id).textContent = "Loading…";
  for (const id of ["spec-panel", "buyouts-panel", "spikes-panel", "reprints-panel"]) $(id).hidden = false;

  // Filters: like the card search's, on each printing's card (and the printing's own set)
  const form = $("price-form");
  for (const f of meta.formats) $("price-format").append(el("option", { value: f, textContent: f[0].toUpperCase() + f.slice(1) }));
  for (const box of form.querySelectorAll('[name="c"]')) box.checked = params.getAll("c").includes(box.value);
  for (const k of ["min", "max", "f"]) form.elements[k].value = params.get(k) ?? "";
  const fromSet = meta.sets.find(([code]) => code === params.get("s"));
  if (fromSet) $("price-set").value = setLabel(...fromSet);
  $("price-filters").open = ["c", "min", "max", "f", "s"].some(k => params.has(k));
  let cardOk, setName, filterParams;
  const readFilters = () => {
    const data = new FormData(form);
    const num = k => (data.get(k) === "" || data.get(k) === null ? null : Number(data.get(k)));
    const f = { colors: data.getAll("c"), format: data.get("f") ?? "", min: num("min"), max: num("max") };
    const code = setCode($("price-set").value);
    setName = code ? meta.sets.find(([c]) => c === code)[1] : null;
    cardOk = filterFn(index, f);
    filterParams = [...f.colors.map(c => ["c", c]), ...["min", "max"].filter(k => f[k] !== null).map(k => [k, f[k]]),
      ...(f.format ? [["f", f.format]] : []), ...(code ? [["s", code]] : [])];
    const active = f.colors.length + (f.min !== null || f.max !== null) + !!f.format + !!code;
    $("price-filter-count").textContent = active;
    $("price-filter-count").hidden = !active;
  };
  const rowOk = (r, sets) => (!finish || (finish === "foil") === (r[3] > 0)) && cardOk(r[0]) && (!setName || sets[r[2]] === setName);

  // The reserve list: one of every card over time, and each printing
  const totalOf = () => (playable ? reserved.playable : reserved.total);
  const drawTotal = () => priceChart($("reserved-chart"), totalOf().map(([d, c, , est]) => [d, c, !!est]),
    "One of every reserve list card");
  const showList = () => {
    const k = PRICE_WINDOWS.indexOf(w);
    const was = r => r[5 + k];
    const rows = reserved.rows.filter(r => rowOk(r, reserved.sets) && (!playable || r.at(-1)));
    const sorted = order === "priciest" ? rows.sort((a, b) => b[4] - a[4])
      : rows.filter(r => Math.min(was(r), r[4]) >= toCents(amounts[0]))
        .sort((a, b) => (order === "rising" ? -1 : 1) * (a[4] / was(a) - b[4] / was(b)));
    chipRow($("reserved-sorts"), [["rising", "Rising"], ["falling", "Falling"], ["priciest", "Most expensive"]], order,
      o => { order = o; showList(); });
    showReserved(sorted.map(r => pricePick(r, reserved.sets, was(r), w)));
  };

  // The watchlist: yours, or one from a link (watch=...)
  const shared = params.has("watch") ? fromWatchParam(params.get("watch")) : null;
  const showWatchlist = async () => {
    const list = await watchedCards(shared ?? readWatch(), !shared);
    $("watch-panel").hidden = !list.length;
    $("watch-empty").hidden = !!list.length;
    showViews();
    if (!list.length) return;
    const shards = {};
    const series = await Promise.all(list.map(async w => {
      const shard = await (shards[w.id.slice(0, 3)] ??= getJson(`prices/p/${w.id.slice(0, 3)}.json`).catch(() => ({})));
      const prices = shard[w.id] ?? {};
      return [...onDays(prices[w.finish] ?? [], days), ...estimated(prices[w.finish + "_d"])].sort((a, b) => a[0] - b[0]);
    }));
    const at = (points, back) => points.findLast(p => p[0] <= points.at(-1)[0] - back);
    $("watch-heading").textContent = shared ? "A shared watchlist" : "Your watchlist";
    $("watch-lede").textContent = shared ? "Printings someone shared with you." : "Printings you're watching, in this browser.";
    $("watch-keep").hidden = !shared;
    $("watch-keep").onclick = () => {
      const mine = readWatch();
      for (const w of shared) if (watching(mine, w.id, w.finish) < 0) mine.push(w);
      writeWatch(mine);
      $("watch-keep").textContent = "Added to your watchlist";
      $("watch-keep").disabled = true;
    };
    $("watch-share").onclick = async () => {
      const link = `${location.origin}${location.pathname}?prices&watch=${watchParam(list)}`;
      try {
        await navigator.clipboard.writeText(link);
        $("watch-share").textContent = "Link copied";
      } catch {
        prompt("A link to this list:", link);
      }
    };
    await showWatched(list.map((w, k) => {
      const points = series[k];
      const printing = [w.set, w.finish !== "usd" && "foil"];
      if (!points.length) return { card: w.card, id: w.id, type: typeOf(w.card), price: -1, note: printing.filter(Boolean).join(" · ") };
      const now = points.at(-1)[1], month = at(points, 30);
      return { card: w.card, id: w.id, type: typeOf(w.card), foil: w.finish !== "usd", ...priceTag(now, month?.[1], "30 days ago", printing) };
    }));
  };
  onWatchChange = () => showWatchlist().catch(err => console.error(err));

  // Spec buys and buyouts, once Trends' data is in (fetched after the rest of the page)
  let spec = null;
  const showSpec = () => {
    if (!spec) return;
    const { trends, p, k } = spec;
    const { popular, recent } = trendingCards([trends.everything], k);
    const floor = toCents(amounts[band]);
    const ok = c => cardOk(c) && Math.min(p.now[c], p["30"][c]) >= floor;
    const ratio = c => p.now[c] / p["30"][c];
    const played = new Map(popular.map(x => [x.card, x]));
    const deckShare = x => `${percent1(x.share)} of new decks, usually ${percent1(x.was)}`;
    const buys = popular.filter(x => x.share >= SPEC_SHARE && x.share >= SPEC_PLAYED * x.was && ok(x.card)
      && Math.abs(ratio(x.card) - 1) < SPEC_FLAT).sort((a, b) => b.share / b.was - a.share / a.was);
    const outs = [];
    p.now.forEach((now, c) => {
      const x = played.get(c);
      if (ok(c) && ratio(c) >= 1 + BUYOUT_RISE && (!x || x.share < BUYOUT_PLAYED * x.was)) outs.push(c);
    });
    outs.sort((a, b) => ratio(b) - ratio(a));
    $("spec-buys-lede").textContent = `Far more Commander decks play them these 30 days (${recent.toLocaleString()} new decks), `
      + "and the price hasn't caught up yet.";
    $("buyouts-lede").textContent = `Up ${percent(BUYOUT_RISE)} or more in 30 days, while Commander decks play them no more than usual.`;
    showSpecBuys(buys.map(x => ({ card: x.card, type: typeOf(x.card), price: p.now[x.card],
      detail: `${(x.share / x.was).toFixed(1)}× played`, tone: "up",
      note: `${deckShare(x)} · price ${priceChange(p.now[x.card], p["30"][x.card])} in 30 days` })));
    showBuyouts(outs.map(c => {
      const tag = priceTag(p.now[c], p["30"][c], "30 days ago");
      return { card: c, type: typeOf(c), ...tag,
        note: `${tag.note} · ` + (played.has(c) ? deckShare(played.get(c)) : "in no new Commander decks") };
    }));
  };

  // Tournament spikes: cards in far more of the last 90 days' cEDH tournament decks than of the
  // year's (decks/results/index.json), and how their cheapest price moved in those 90 days
  let spikes = null;
  const showSpikeList = () => {
    if (!spikes) return;
    const { results, p } = spikes;
    const [q, y] = [90, 365].map(d => results.windows.indexOf(d));
    const floor = toCents(amounts[band]);
    const list = results.cards.map((card, k) => {
      const st = results.stats[k];
      const decks = st[q * 4], yearDecks = st[y * 4];
      const share = decks / results.field[q][0], was = yearDecks / results.field[y][0];
      return { card, decks, share, was };
    }).filter(x => x.decks >= SPIKE_DECKS && x.share >= SPIKE_PLAYED * x.was && cardOk(x.card) && p.now[x.card] >= floor)
      .sort((a, b) => b.share / b.was - a.share / a.was);
    $("spikes-lede").textContent = `Far more cEDH tournament decks play them these 90 days (${results.field[q][0].toLocaleString()} decks).`;
    showSpikes(list.map(x => {
      const now = p.now[x.card], then = p["90"][x.card];
      return {
        card: x.card, type: typeOf(x.card), price: now, detail: `${(x.share / x.was).toFixed(1)}× played`, tone: "up",
        note: `${percent1(x.share)} of tournament decks, usually ${percent1(x.was)}` + (then > 0 ? ` · price ${priceChange(now, then)} in 90 days` : ""),
      };
    }));

  };

  // Reprints: how the older printing moved since a reprint was coming (prices/reprints.json)
  let reprints = null;
  const showReprintList = () => {
    if (!reprints) return;
    const floor = toCents(amounts[band]);
    const rows = reprints.rows.filter(r => cardOk(r[0]) && (!setName || reprints.sets[r[3]] === setName || reprints.sets[r[2]] === setName)
      && Math.min(r[5], r[6]) >= floor);
    rows.sort((a, b) => a[6] / a[5] - b[6] / b[5]);
    $("reprints-lede").textContent = `Older printings since a reprint came out (in the last ${REPRINT_DAYS} days), the biggest falls first.`;
    showReprints(rows.map(([card, id, oldSet, newSet, out, was, now, fresh]) => {
      const tag = priceTag(now, was, "before the reprint", [reprints.sets[oldSet]]);
      return { card, id, type: typeOf(card), ...tag, note: tag.note + (fresh >= 0 ? ` · the reprint ${dollars(fresh)}` : "") };
    }));

  };

  const showViews = () => {
    $("price-how").textContent = priceHow(view);
    const watched = (shared ?? readWatch()).length;
    showSections($("prices-page"), $("price-views"),
      PRICE_VIEWS.map(([v, label]) => [v, v === "watch" && watched ? `${label} (${watched})` : label]), view, v => {
        view = v;
        update();
        if (view === "reserve") drawTotal(); // drawn at the size it's shown at
      });
  };

  let shownFor;
  async function update() {
    readFilters();
    showViews();
    showSpec();
    showSpikeList();
    showReprintList();
    const extra = [...(view !== "movers" ? [["view", view]] : []), ["w", w], ...(finish ? [["finish", finish]] : []),
      ...(band ? [["price", amounts[band]]] : []), ...(playable ? [["rl", "legal"]] : []), ...filterParams,
      ...(shared ? [["watch", params.get("watch")]] : [])];
    history.replaceState(null, "", "?" + new URLSearchParams([["prices", ""], ...extra]));
    chipRow($("price-windows"), PRICE_WINDOWS.map(x => [x, x === 365 ? "1 year" : `${x} days`]), w,
      x => { w = x; update(); });
    chipRow($("price-finishes"), [["", "Any finish"], ["nonfoil", "Nonfoil"], ["foil", "Foil"]], finish, x => { finish = x; update(); });
    chipRow($("price-bands"), amounts.map((_, i) => [i, `${bandName(i)} and up`]), band,
      i => { band = i; update(); });
    $("price-summary").textContent = `${dayName(days.at(-1))} against ${dayName(days.at(-1) - w)}`;
    const total = totalOf();
    $("reserved-lede").textContent = `One of each of its ${total.at(-1)[2]} cards: ${wholeDollars(total.at(-1)[1])} today, `
      + `${wholeDollars(total[0][1])} in ${new Date(Date.UTC(1993, 0, 1) + total[0][0] * 864e5).toLocaleDateString(undefined,
        { month: "short", year: "numeric", timeZone: "UTC" })}.`;
    chipRow($("reserved-printings"), [[false, "All printings"], [true, "Tournament-legal only"]], playable, x => {
      playable = x;
      update();
      drawTotal();
    });
    if (view === "reserve") showList();
    loadFor(view);

    const asked = shownFor = {};
    movers[w] ??= getJson(`prices/movers-${w}.json`);
    const data = await movers[w];
    if (asked !== shownFor) return;
    const cents = toCents(amounts[band]);
    const size = r => Math.abs(Math.log(r[4] / r[5]));
    const keep = data.rows.filter(r => Math.min(r[4], r[5]) >= cents && rowOk(r, data.sets));
    // Each list stops where some band's biggest changes run out, so it's never missing one
    const [upTo, downTo] = [true, false].map(rose => completeTo(data, cents, finish, rose));
    const picks = list => list.map(r => pricePick(r, data.sets, r[5], w));
    $("price-rising-lede").hidden = $("price-falling-lede").hidden = true; // the buttons above say it
    showPriceRising(picks(keep.filter(r => r[4] > r[5] && size(r) >= upTo).sort((a, b) => size(b) - size(a))));
    showPriceFalling(picks(keep.filter(r => r[4] < r[5] && size(r) >= downTo).sort((a, b) => size(b) - size(a))));
  }
  form.addEventListener("input", update);
  form.addEventListener("submit", e => e.preventDefault());

  // Look up a card by name: the most played that match first, those starting with it before
  const LOOKUP_SHOWN = 12;
  let names;
  const lookup = async () => {
    const typed = $("price-lookup").value.trim(), q = typed.toLowerCase();
    $("price-lookup-note").textContent = "";
    $("price-lookup-results").hidden = true;
    if (q.length < 2) return;
    try { names ??= await getNames(); } catch { $("price-lookup-note").textContent = "Couldn't load the card names. Please try again."; return; }
    if ($("price-lookup").value.trim().toLowerCase() !== q) return; // typed on meanwhile
    const found = [];
    names.forEach((name, card) => name.toLowerCase().includes(q) && found.push(card));
    for (const [name, card] of await getAliases()) if (name.toLowerCase().includes(q) && !found.includes(card)) found.push(card);
    found.sort((a, b) => !names[a].toLowerCase().startsWith(q) - !names[b].toLowerCase().startsWith(q) || a - b);
    if (!found.length) {
      $("price-lookup-note").textContent = `No card is named like “${typed}”.`;
      return;
    }
    const price = card => index.columns.price[card];
    $("price-lookup-results").replaceChildren(el("h3", { className: "sub-heading" }, `Cards: ${found.length.toLocaleString()}`),
      el("ul", { className: "found-list" }, ...found.slice(0, LOOKUP_SHOWN).map(card => el("li", {}, cardButton(card, names), " ",
        el("small", { textContent: price(card) >= 0 ? `from ${dollars(price(card))}` : "no price" })))),
      found.length > LOOKUP_SHOWN ? el("p", { className: "muted", textContent: `And ${(found.length - LOOKUP_SHOWN).toLocaleString()} more: type more of the name.` }) : "");
    $("price-lookup-results").hidden = false;
  };
  $("price-lookup").oninput = lookup;
  $("price-lookup").onfocus = () => getNames().then(n => (names ??= n)).catch(() => {});
  $("price-lookup").onkeydown = async e => { // Enter: the first one found
    if (e.key === "Enter") $("price-lookup-results").querySelector("button")?.click();
  };
  // Each section's data is fetched the first time it shows (Spec buys' and Buyouts' alike), so the
  // one shown first isn't held up by the rest: on a phone they're over a MB
  const failed = ids => () => ids.forEach(id => ($(id).textContent = "Couldn't load this. Please try again."));
  const loaded = new Set();
  function loadFor(v) {
    const what = v === "buyouts" ? "spec" : v;
    if (loaded.has(what)) return;
    loaded.add(what);
    const prices = () => (cardPrices ??= getJson("prices/cards.json").catch(err => { cardPrices = null; throw err; }));
    if (what === "reprints") getJson("prices/reprints.json").then(data => {
      reprints = data;
      showReprintList();
    }).catch(failed(["reprints-lede"]));
    if (what === "spec") Promise.all([loadDeckData(), loadTrends(), prices()]).then(([{ decks }, trends, p]) => {
      spec = { trends, p, k: 1 + decks.windows.indexOf(30) };
      showSpec();
    }).catch(failed(["spec-buys-lede", "buyouts-lede"]));
    if (what === "spikes") Promise.all([getResultsIndex(), prices()]).then(([results, p]) => {
      if (!results) return failed(["spikes-lede"])();
      spikes = { results, p };
      showSpikeList();
    }).catch(failed(["spikes-lede"]));
  }
  await update();
  onWatchChange();
  pricesMessage("");
  $("prices-page").hidden = false;
  if (view === "reserve") drawTotal();
}

// === A card's page: the commanders whose decks play it, by what those decks are known for ===
const TREND_SHARE = 0.15; // TREND_SHARE in build_decks.py
const CARD_BLOCK = 16; // CARD_BLOCK in build_decks.py: cards per decks/card-commanders/ file
const MAX_STRATEGIES = 12;
const showCardCommanders = commanderGallery($("card-commanders"), $("more-card-commanders"));
// A card's page: its art (opening its details), its name, and a link to its page in the other kind of decks
function showCardHead(info, card, tournaments) {
  document.title = `${info.name}${tournaments ? " in tournaments" : ""} · PlainSight`;
  $("card-art").replaceChildren(el("button", { type: "button", className: "card", onclick: () => openCard(info.id, card) },
    el("img", { src: imageUrl(info.id), alt: info.name })));
  $("card-name").textContent = info.name;
  $("card-switch").href = "?" + new URLSearchParams({ card: cardParam(card), ...(!tournaments && { decks: "tournament" }) });
  $("card-switch").textContent = tournaments ? "View in commander decks →" : "View in tournament decks →";
}
async function showCardPage(card) {
  if (params.get("decks") === "tournament") return showCardTournaments(card);
  const trends = await loadTrends();
  if (!Number.isInteger(card) || card < 0 || card >= index.n) return commanderMessage("There's no such card.");
  const [info, pairs] = await Promise.all([cardInfo(card),
    getJson(`decks/card-commanders/${Math.floor(card / CARD_BLOCK)}.json`).then(rows => rows[card % CARD_BLOCK] ?? [])]);
  showCardHead(info, card, false);
  setParams({ card: cardParam(card) });
  const { everything } = trends;
  const i = everything.cards.indexOf(card);
  const decksWith = i < 0 ? 0 : everything.plays[0][i];
  const playing = commandersPlaying(trends.commanders, pairs);
  $("card-meta").textContent = `In ${decksWith.toLocaleString()} of ${everything.made[0].toLocaleString()} decks (${percent(decksWith / everything.made[0])})`;
  $("card-lede").textContent = playing.length
    ? `${playing.length.toLocaleString()} commanders whose decks play it often (at least ${percent(TREND_SHARE)} of them), most often first. Pick a strategy to see the commanders known for it.`
    : `No commander's decks play it often enough to show here (at least ${percent(TREND_SHARE)} of them).`;
  // Strategies: what the commanders that play it are known for, by how many of their decks play it
  const weight = new Map();
  for (const c of playing) for (const t of c.themes) weight.set(t, (weight.get(t) ?? 0) + c.decks);
  const strategies = [null, ...[...weight].sort((a, b) => b[1] - a[1]).slice(0, MAX_STRATEGIES).map(([t]) => t)];
  const show = strategy => {
    showCardCommanders(playing.filter(c => strategy === null || c.themes.includes(strategy)).map(c => ({ key: c.key, name: c.name,
      detail: `${c.decks.toLocaleString()} of ${c.made[0].toLocaleString()} decks (${percent(c.share)})` })));
  };
  const showThemes = picked => chipRow($("card-themes"), strategies.map(t => [t, withCount(t === null ? "All" : tagLabel(trends.themes[t]),
    t === null ? playing.length : playing.filter(c => c.themes.includes(t)).length)]), picked, t => { showThemes(t); show(t); });
  showThemes(null);
  show(null);
  commanderMessage("");
  $("card-page").hidden = false;
}

// A card's page in tournament decks (?card=<number>&decks=tournament, &sort=win): the commanders whose
// tournament decks played it lately, by play rate or win rate, each linked to its page's Tournaments tab
async function showCardTournaments(card) {
  const names = await getNames();
  if (!Number.isInteger(card) || names[card] === undefined) return commanderMessage("There's no such card.");
  const [all, pairs, pages] = await Promise.all([getResultsIndex(), tournamentRow(card), commanderPages()]);
  if (!all) return commanderMessage("Couldn't load the tournament results. Please try again.");
  showCardHead(await cardInfo(card), card, true);
  setParams({ card: cardParam(card) });
  $("card-heading").textContent = "Commanders that play it in tournaments";
  $("card-themes").ariaLabel = "Sort by";
  const { w, playing } = tournamentCommanders(all, pairs);
  const i = all.cards.indexOf(card), field = all.field[w][0];
  const decks = i >= 0 ? all.stats[i][4 * w] : playing.reduce((k, c) => k + c.decks, 0);
  $("card-meta").textContent = `In ${decks.toLocaleString()} of ${field.toLocaleString()} tournament decks in the last `
    + `${periodName(all.windows[w])} (${percent1(decks / field)})`;
  $("card-lede").textContent = playing.length ? playingLede(playing.length, all.windows[w])
    : `No commander's tournament decks played it in the last ${periodName(all.windows.at(-1))}.`;
  const draw = sort => {
    history.replaceState(null, "", tournamentCardLink(card, sort));
    chipRow($("card-themes"), TOURNAMENT_SORTS, sort, draw);
    showCardCommanders(tournamentCommanders(all, pairs, sort).playing.map(c => ({ key: c.key, name: commanderNames(c.key, names),
      detail: playingParts(c), href: pages.has(c.key) ? tournamentLink(c.key) : null, faint: c.few })));
  };
  if (playing.length) draw(params.get("sort") === "win" ? "win" : "play");
  commanderMessage("");
  $("card-page").hidden = false;
}


if (commandersMode) {
  commanderMessage("Loading decks…");
  // A link names its card or commander (an older one numbers it): read once the names are in (a commander's, once the commanders' are)
  (cardKey !== null ? getNames().then(() => showCardPage(cardFromParam(cardKey, slugs)))
    : commanderKey !== null ? openCommander(commanderKey) : showCommanders()).catch(err => {
    console.error(err);
    commanderMessage("Couldn't load the deck data. Please try again.");
  });
}

if (tournamentsMode) {
  tournamentsMessage("Loading tournament results…");
  (params.has("pilot") ? showPilot(Number(params.get("pilot"))) : showTournaments()).catch(err => {
    console.error(err);
    tournamentsMessage("Couldn't load the tournament results. Please try again.");
  });
}

if (trendsMode) {
  trendsMessage("Loading trends…");
  showTrends().catch(err => {
    console.error(err);
    trendsMessage("Couldn't load the trends. Please try again.");
  });
}

if (pricesMode) {
  pricesMessage("Loading prices…");
  showPrices().catch(err => {
    console.error(err);
    pricesMessage("Couldn't load the prices. Please try again.");
  });
}

if (deckMode) {
  const link = params.get("deck");
  try { $("decklist").value = link || (localStorage.getItem("decklist") ?? ""); } catch { $("decklist").value = link; }
  showDecks();
  const run = () => findSimilar().catch(err => {
    console.error(err);
    deckMessage("Couldn't load the deck data. Please try again.");
  });
  $("deck-form").addEventListener("submit", e => {
    e.preventDefault();
    run();
  });
  if (params.get("from")) { // a tournament list, or a commander's average deck, to compare your deck with
    const average = params.get("from").startsWith("avg.");
    deckMessage(average ? "Loading the average deck…" : "Loading the tournament list…");
    (average ? averageTarget(params.get("from"), params.get("names"), params.get("cards"), params.get("of"))
      : tournamentDeck(params.get("from"), Number(params.get("pilot")) || 0)).then(deck => {
      fromDeck = deck;
      setParams(deck.params ? { ...deck.params, cards: null } : { from: deck.ref }); // an older link, by name: copied, it stays put
      $("compare-target-text").textContent = deck.label;
      $("compare-target").hidden = false;
      $("compare-instead").onclick = () => {
        fromDeck = null;
        $("compare-target").hidden = true;
        $("decklist").value = borrowed = deck.text;
        run();
      };
      if ($("decklist").value.trim()) return run();
      deckMessage("Paste your deck, or a Moxfield or Archidekt link, to compare it with this list.");
    }).catch(err => {
      console.error(err);
      deckMessage(`Couldn't load that ${average ? "average deck" : "tournament list"}. Please try again.`);
    });
  } else if (link) run(); // a shared ?deck=<link>
}

// === Start: everything above is set up, so run the search in the URL ===
if (searching) {
  message("Searching…");
  try {
    const [meta, columns, rate] = await Promise.all([getMeta(), getColumns(), usdRate(currency)]);
    money = moneyFormatter(currency, rate);
    index = buildIndex(meta, columns);
    await runSearch();
  } catch (err) {
    console.error(err);
    message("Couldn't load the card index. Please refresh to try again.");
  }
}
