// A card's page
import { commandersPlaying, tournamentCommanders, cardFromParam } from "./deck.js";
import { $, el, params, chipRow, withCount, getJson, setParams, percent, percent1 } from "./page.js";
import { imageUrl, openCard, index, cardInfo } from "./tiles.js";
import {
  getDeckIndex, commanderGallery, cardParam, commanderMessage, tagLabel, getNames, commanderNames,
  tournamentLink, slugs,
} from "./decks.js";
import { loadTrends } from "./trends.js";
import {
  CARD_BLOCK, tournamentRow, TOURNAMENT_SORTS, tournamentCardLink, playingParts, playingLede, periodName,
  getResultsIndex,
} from "./results.js";

const commanderPages = () => getDeckIndex().then(d => new Set(d.commanders.map(c => c[0]))); // the commanders with a page

// === A card's page: the commanders whose decks play it, by what those decks are known for ===
const TREND_SHARE = 0.15; // TREND_SHARE in build_decks.py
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

// A link names its card (an older one numbers it): read once the names are in
export const openCardPage = param => getNames().then(() => showCardPage(cardFromParam(param, slugs)));
