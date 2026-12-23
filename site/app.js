// The site's shell: the theme, the currency, which part of the site shows, and starting that part's script
import { CURRENCIES } from "./currency.js";
import { params, $, el, currency, money, intoRow } from "./page.js";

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
$("intro").hidden = searching || landing || otherMode;
$("landing").hidden = !landing;
document.body.classList.toggle("landing-page", landing);
$("results").hidden = !searching;
$("search").hidden = landing || otherMode;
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

// Clicking the dimmed area outside a dialog closes it
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
}

// Back to the top of the page, smoothly unless the visitor would rather not
$("to-top").onclick = () => scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

// The part of the site the address asks for: its script, fetched only then (index.html asks for it early), what to run
// in it, and the element that says how it's going. The landing page needs none; a script's own imports come with it
const start = (load, run, message, loading, failed) => {
  const say = text => {
    $(message).textContent = text;
    $(message).hidden = !text;
  };
  say(loading);
  load().then(run).catch(err => {
    console.error(err);
    say(failed);
  });
};
if (deckMode) {
  start(() => import("./deck-page.js"), page => page.startDeck(), "deck-message", "", "Couldn't load the page. Please try again.");
} else if (cardKey !== null) {
  start(() => import("./card-page.js"), page => page.openCardPage(cardKey),
    "commander-message", "Loading decks…", "Couldn't load the deck data. Please try again.");
} else if (commandersMode) {
  start(() => import("./commander-page.js"), page => (commanderKey !== null ? page.openCommander(commanderKey) : page.showCommanders()),
    "commander-message", "Loading decks…", "Couldn't load the deck data. Please try again.");
} else if (tournamentsMode) {
  start(() => import("./tournaments-page.js"), page => (params.has("pilot") ? page.showPilot(Number(params.get("pilot"))) : page.showTournaments()),
    "tournaments-message", "Loading tournament results…", "Couldn't load the tournament results. Please try again.");
} else if (trendsMode) {
  start(() => import("./trends-page.js"), page => page.showTrends(),
    "trends-message", "Loading trends…", "Couldn't load the trends. Please try again.");
} else if (pricesMode) {
  start(() => import("./prices-page.js"), page => page.showPrices(),
    "prices-message", "Loading prices…", "Couldn't load the prices. Please try again.");
} else if (!landing) {
  start(() => import("./search-page.js"), page => searching && page.startSearch(), "message", searching ? "Searching…" : "",
    "Couldn't load the card index. Please refresh to try again.");
}
