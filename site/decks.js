// What the pages about decks share: cards' names and links, the deck data, galleries, a page's sections, combos
import { buildIndex } from "./search.js";
import { usdRate, moneyFormatter } from "./currency.js";
import { slugFinder, slugOf, keyParam, nameLookup } from "./deck.js";
import {
  getJson, el, currency, setMoney, getMeta, chipRow, withCount, $, intoRow, setParams, percent,
} from "./page.js";
import {
  setIndex, getColumns, getAliases, index, cardInfo, openCard, whenShown, cardTile, imageUrl, withFlip, cardImg,
} from "./tiles.js";

let deckIndex; // decks/index.json
export const getDeckIndex = () => (deckIndex ??= getJson("decks/index.json").catch(err => { deckIndex = null; throw err; }));
let cardNames; // index/names.json
// Links name cards (deck.js: slugOf), as a card's number changes from deploy to deploy: once the names are in,
// they're what links are written with, and how a link's names are read back
export let linkNames = null, slugs = new Map();
export let namesIn = false; // every card's name is in linkNames, not only the commanders'
export const getNames = () => (cardNames ??= getJson("index/names.json").then(names => {
  // The commanders' names were in first (getLeaders): the same array, filled in, so what has it has every name
  linkNames = linkNames ? Object.assign(linkNames, names) : names;
  namesIn = true;
  slugs = slugFinder(linkNames); // as slugTable(names), looked up as needed
  return linkNames;
}).catch(err => { cardNames = null; throw err; }));
// Just the commanders' names (decks/leaders.json, under a fifth of the size), enough to read a commander's
// address and start its page
export const getLeaders = () => getJson("decks/leaders.json").then(({ cards, names }) => {
  if (linkNames) return;
  linkNames = [];
  let card = 0;
  cards.forEach((gap, i) => (linkNames[card += gap] = names[i]));
  slugs = new Map(linkNames.flatMap((name, c) => [[slugOf(name), c]]));
});
export const cardParam = (card, name = linkNames?.[card]) => (name ? slugOf(name) : String(card));
export const commanderParam = key => (linkNames ? keyParam(key, linkNames) : key);
export const frontName = name => name.split(" // ")[0];
// A crawled deck's page: Moxfield's ids are strings, Archidekt's numbers (build_decks.py)
export const openDeck = id => {
  const [site, href] = typeof id === "string" ? ["Moxfield", `https://moxfield.com/decks/${id}`] : ["Archidekt", `https://archidekt.com/decks/${id}`];
  return el("a", { className: "open", href, target: "_blank", rel: "noopener", textContent: `${site} ↗` });
};
const PAGE_ADDS = 30;
// The order card types are listed in; build_index.py picks each card's (card_type)
export const TYPE_ORDER = ["Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment", "Land"];
const TYPE_PLURALS = { Sorcery: "Sorceries" };

let deckBasics; // what every page about decks needs; loadDeckData adds the cards' names
export const loadDeckBasics = () => (deckBasics ??= Promise.all([getMeta(), getColumns(), getDeckIndex(), usdRate(currency)])
  .then(([meta, columns, decks, rate]) => {
    setMoney(moneyFormatter(currency, rate));
    setIndex(buildIndex(meta, columns));
    return decks;
  }).catch(err => { deckBasics = null; throw err; })); // try again next time
let deckData;
export function loadDeckData() {
  deckData ??= Promise.all([loadDeckBasics(), getNames(), getAliases()])
    .then(([decks, names, aliases]) => {
      let lookup; // for reading a pasted decklist: worked out the first time one is read
      return { names, get lookup() { return (lookup ??= nameLookup(names, aliases)); }, decks, files: new Set(decks.commanders.map(c => c[0])) };
    });
  deckData.catch(() => (deckData = null)); // try again next time
  return deckData;
}
export const commanderNames = (key, names) => key.split("-").map(n => names[n]).join(" & ");
export const typeOf = card => index.types[index.columns.kind[card]] ?? "Other";
export const cardButton = (card, names, label = names[card]) =>
  el("button", { type: "button", className: "term", textContent: label, onclick: async () => openCard((await cardInfo(card)).id, card) });
// A commander's tournament results (decks/results/<key>.json), fetched once however many sections read them
const resultFiles = new Map();
export const resultsFile = key => {
  if (!resultFiles.has(key)) resultFiles.set(key, getJson(`decks/results/${key}.json`).catch(err => { resultFiles.delete(key); throw err; }));
  return resultFiles.get(key);
};
const poolFiles = new Map();
export const listsFile = key => {
  if (!poolFiles.has(key)) poolFiles.set(key, getJson(`decks/results/lists/${key}.json`).catch(err => { poolFiles.delete(key); throw err; }));
  return poolFiles.get(key);
};
// The brackets decks have are the ones their builders gave them, most before the update of 2026-12-14
export const OLD_BRACKETS = "Most builders chose before December 14, 2026, when 2 was called Core, 3 Upgraded, 4 Optimized and 5 cEDH. "
  + "The old 4 and 5 are both 5 now, and the new 4 is the upper end of the old 3.";

// A gallery of cards with a type filter, PAGE_ADDS cards at a time. Returns a function that
// shows picks: [{card, type, detail, bar}]
export const typeLabel = t => (t === "All" ? "All" : TYPE_PLURALS[t] ?? `${t}s`);
export function typedGallery(types, gallery, more) {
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

const PAGE_COMMANDERS = 30;
export const MIN_AVERAGE_DECKS = 10; // tournament decks (or top cuts) for an average of them
export const ALIKE_DECKS = 50; // as build_decks.py: a commander with fewer has its alike commanders as a first guess
export const commanderMessage = text => {
  $("commander-message").textContent = text;
  $("commander-message").hidden = !text;
};
export const commanderLink = key => "?" + new URLSearchParams({ commander: commanderParam(key) });
// From tournament results (the Tournaments page, a pilot's): the commander's page on its Tournaments tab,
// its cEDH decks (bracket 5) picked
export const tournamentLink = key => `${commanderLink(key)}&view=tournaments&bracket=5`;

// Changes some of the URL's parameters (null: leaves it out), so a view is a link to share
// A page's sections, one at a time: `views` ([[name, label]]) as buttons in `box`, and in `root`
// each one's elements (data-<attr>="name") shown only for it, and controls some of them share
// (data-<attr>s="name name ...") only for those. pick(name): another was picked
export function showSections(root, box, views, current, pick, attr = "view") {
  for (const e of root.querySelectorAll(`[data-${attr}]`)) e.hidden = e.dataset[attr] !== current;
  for (const e of root.querySelectorAll(`[data-${attr}s]`)) e.hidden = !e.dataset[`${attr}s`].split(" ").includes(current);
  chipRow(box, views, current, pick);
  intoRow(box, box.querySelector('[aria-pressed="true"]'));
}

// A page's sections (showSections), the one in the URL (view=) shown and kept there. views:
// [[name, label]], those with nothing in them (every panel hidden) left out; how: {name: text} for
// howBox; first: the one shown first when it's there. Returns a function that shows them again,
// for when a section's panels change, or with a name, to show that one. onShow(name): called once it shows,
// to draw what's drawn at its size
export function pageSections(page, box, views, howBox, how, first = null, onShow = () => {}) {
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

// Partners, overlapped: the one behind shows its name and cost above the other. A swap button over the
// top right of tile (the pair, or the tile holding it: beside it, as a button can't be in a link) brings
// the one behind forward; focusing a card does too, until focus moves on
export function overlap(cards, className = "", tile = null) {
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
export function commanderGallery(gallery, moreButton) {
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

// Cards grouped by type (as card numbers), each opening its details
export function typeGroups(cards, names) {
  const by = new Map();
  for (const c of cards) by.set(typeOf(c), [...(by.get(typeOf(c)) ?? []), c]);
  return [...TYPE_ORDER, "Other"].filter(t => by.has(t)).map(t => el("div", { className: "type-group" },
    el("h3", {}, typeLabel(t), el("small", { textContent: by.get(t).length })),
    el("div", { className: "term-items" }, ...by.get(t).sort((a, b) => a - b).map(c => cardButton(c, names)))));
}
// Scryfall Tagger tags, readably: "gives-pp-counters" -> "Gives +1/+1 counters"
// Combos and packages, PAGE_COMBOS at a time. rows: [{cards: elements, meta: text and elements, how:
// async () => elements explaining it, test: cards to test}]. test: showResults' tester. "How it works" and "Test
// in tournaments" each open a box in the row.
const PAGE_COMBOS = 10;
export function showRows(list, more, rows, test = null) {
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
export const joined = (items, by = "+") => items.flatMap((x, i) => (i ? [el("span", { className: "plus", textContent: by }), x] : [x]));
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
export function miniCard(card, caption = "", className = "") {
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
export function comboRow({ core, options }, decks, missing = null) {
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
export async function comboSteps({ id, how }, choice) {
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

export function tagLabel(tag) {
  const label = tag.replaceAll("-", " ").replace(/\bpp\b/g, "+1/+1").replace(/\bmm\b/g, "−1/−1");
  return label[0].toUpperCase() + label.slice(1);
}
export const decksText = k => `${k.toLocaleString()} ${k === 1 ? "deck" : "decks"}`;
// "15% play it (13 decks)": the share of decks that play a card, and how many that is
// (toLocaleString's format, from one formatter: making one a call is slow, and pages show thousands)
const thousands = new Intl.NumberFormat().format;
export const played = (decks, share) => `${percent(share)} play it (${thousands(decks)} ${decks === 1 ? "deck" : "decks"})`;
