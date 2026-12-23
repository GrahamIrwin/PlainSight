// A card's details, over any page (tiles.js: openCard)
import {
  keyParam, finishesWith, playedMoreWith, winsMoreWith, synergyGraph, playRateByMonth, resultsByMonth,
  pairCounts,
} from "./deck.js";
import { $, el, percent1, withCount, percent, getJson, money, chipRow, year } from "./page.js";
import { cardInfo, openByNumber, imageUrl, turnOver, index, openCard } from "./tiles.js";
import {
  getDeckIndex, linkNames, cardParam, namesIn, getNames, frontName, listsFile, showSections, decksText,
} from "./decks.js";
import { priceGap, priceChart } from "./charts.js";
import {
  readWatch, writeWatch, watching, onWatchChange, dayName, priceChange, getPriceDays, estimated, onDays,
} from "./prices.js";
import {
  tournamentCardLink, tournamentRow, SIGNAL, points, periodName, getResultsIndex, theCommanders, tournament,
  TOP_FINISH, topFinish,
} from "./results.js";
import {
  cardContext, FEW_MONTH_DECKS, withRows, overTime, graphAspect, graphChart, pairText, altsOf,
} from "./graphs.js";

// === Card details (fetched from Scryfall on click) ===
const modal = $("modal");
const foil = $("foil");
let current = null;
foil.onchange = updatePrice;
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
let withTab = "details"; // the tab last picked, kept from card to card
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

// card: its number in the index, when known, for links to the commanders that play it
// foilFirst: show its foil price first (a foil printing's tile on the Prices page)
let foilFirst = false;
let openedCard = null; // its number in the index, when known
export async function showCardDetails(id, card, showFoil = false) {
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
const HISTORY_RANGES = [[90, "3 months"], [365, "1 year"], [1095, "3 years"], [null, "All"]];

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
