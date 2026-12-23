// The Prices page
import { buildIndex, filterFn } from "./search.js";
import { usdRate, moneyFormatter } from "./currency.js";
import { slugOf, trendingCards } from "./deck.js";
import {
  getJson, $, money, percent1, percent, params, el, chipRow, currency, setMoney, getMeta, setLabel, setCode,
} from "./page.js";
import { getAliases, index, setIndex, getColumns } from "./tiles.js";
import { slugs, getNames, typeOf, typedGallery, loadDeckData, cardButton, showSections } from "./decks.js";
import { priceChart } from "./charts.js";
import {
  writeWatch, windowName, FINISHES, priceTag, readWatch, watching, onWatchChange, setOnWatchChange,
  getCardPrices, PRICE_WINDOWS, dollars, wholeDollars, dayName, priceChange, getPriceDays, estimated, onDays,
} from "./prices.js";
import { loadTrends } from "./trends.js";
import { getResultsIndex } from "./results.js";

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
const PRICE_BANDS = [1, 5, 20, 100]; // US dollars, shown as round amounts of the visitor's currency
const pricesMessage = text => {
  $("prices-message").textContent = text;
  $("prices-message").hidden = !text;
};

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
export async function showPrices() {
  const [meta, columns, rate, days, reserved] = await Promise.all([getMeta(), getColumns(),
    usdRate(currency), getPriceDays(), getJson("prices/reserved.json")]);
  setMoney(moneyFormatter(currency, rate));
  if (!index) setIndex(buildIndex(meta, columns));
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
  setOnWatchChange(() => showWatchlist().catch(err => console.error(err)));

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
    if (what === "reprints") getJson("prices/reprints.json").then(data => {
      reprints = data;
      showReprintList();
    }).catch(failed(["reprints-lede"]));
    if (what === "spec") Promise.all([loadDeckData(), loadTrends(), getCardPrices()]).then(([{ decks }, trends, p]) => {
      spec = { trends, p, k: 1 + decks.windows.indexOf(30) };
      showSpec();
    }).catch(failed(["spec-buys-lede", "buyouts-lede"]));
    if (what === "spikes") Promise.all([getResultsIndex(), getCardPrices()]).then(([results, p]) => {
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
