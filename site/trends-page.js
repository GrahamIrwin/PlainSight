// The Trends page
import { withCards, groupCombos, filterCommanders, trendingCommanders, trendingCards, trendingCombos } from "./deck.js";
import { $, getJson, el, percent, params, chipRow, percent1 } from "./page.js";
import { whenShown } from "./tiles.js";
import {
  commanderGallery, typedGallery, commanderNames, commanderLink, decksText, loadDeckData, typeOf, pageSections,
  showRows, comboRow, comboSteps, played,
} from "./decks.js";
import { DEFAULT_DAYS, getReleased, isNew, loadTrends, trendFilters } from "./trends.js";

const MAX_TRENDING = 300;
const showRisingCommanders = commanderGallery($("rising-commanders"), $("more-rising-commanders"));
const showPopularCommanders = commanderGallery($("popular-commanders"), $("more-popular-commanders"));
const showTrendRising = typedGallery($("trend-rising-types"), $("trend-rising"), $("more-trend-rising"));
const showTrendPlayed = typedGallery($("trend-played-types"), $("trend-played"), $("more-trend-played"));
const showTrendNew = typedGallery($("trend-new-types"), $("trend-new"), $("more-trend-new"));
const trendsMessage = text => {
  $("trends-message").textContent = text;
  $("trends-message").hidden = !text;
};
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

export async function showTrends() {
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
