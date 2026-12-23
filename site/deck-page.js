// Deck recommendations
import { decodePosting } from "./search.js";
import {
  cardFromParam, keyParam, keyFromParam, cardResults, decodeShard, parseDecklist, similarDecks, foldCopies,
  recommend, closestCommanders, spendOn, pairCuts, MAX_SWAPS, playedDifferently, comboDecks, groupCombos,
  comboPrimer, landAdvice, medianLands, FAST_MANA_CHANGERS, BRACKET_LIMITS, BRACKET_NAMES, bracketCheck,
  givenBrackets, LAND_TAGS,
} from "./deck.js";
import { $, getJson, params, el, chipRow, withCount, money, setParams, percent } from "./page.js";
import { artCrop, index, cardInfo } from "./tiles.js";
import {
  slugs, cardParam, loadDeckData, commanderNames, typedGallery, typeOf, resultsFile, listsFile, frontName,
  openDeck, cardButton, MIN_AVERAGE_DECKS, ALIKE_DECKS, commanderLink, pageSections, showRows, comboRow,
  decksText, OLD_BRACKETS, joined, miniCard,
} from "./decks.js";
import { getCardPrices, windowName, PRICE_WINDOWS, FINISHES, wholeDollars, priceChange, priceTag } from "./prices.js";
import {
  ordinal, dateName, PILOT_BLOCK, firstPeriod, periodName, resultTile, cutGroups, vsLegend, vsRows, SIGNAL,
  tournamentNote, tournament, setTournament, compareLink, statTile,
} from "./results.js";
import { packageCharts, commanderPackages, landsIn } from "./graphs.js";

// === Deck recommendations (deck.js does the math, build_decks.py makes the data) ===
// Moxfield and Archidekt links are read by a small Cloudflare Worker (worker/deck-link.js):
// neither site lets other sites' pages call its API directly.
const DECK_LINK = "https://mtg-deck-link.grahamirwin.workers.dev";
const LINK = /^https?:\/\/(?:www\.)?(?:moxfield|archidekt)\.com\/\S+$/i;
const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/;
const MAX_ADDS = 150;
const MAX_DECKS = 30;
const PAGE_DECKS = 10;
const SHOW_CUTS = 16;
const CUT_BELOW = 0.1; // played by under 10% of similar decks
const deckMessage = text => {
  $("deck-message").textContent = text;
  $("deck-message").hidden = !text;
};
// The same, short: each up to a comma or its back face ("Derevi", "Gwen Stacy"), where there's little room
const shortNames = (key, names) => key.split("-").map(n => names[n].split(" // ")[0].split(", ")[0]).join(" & ");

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
  setTournament(tourney && { lead, period: periodName(tourney.windows[tw]),
    byCard: new Map(tested.map(x => [x.card, { ...x, story: resultTile(x, tourney.totals[tw][0]).story }])) });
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
const showAdds = typedGallery($("add-types"), $("adds"), $("more-adds"));
const showCuts = typedGallery($("cut-types"), $("cuts"), $("more-cuts"));
const showMineLess = typedGallery($("mine-less-types"), $("mine-less"), $("more-mine-less"));
const showMissingMore = typedGallery($("missing-more-types"), $("missing-more"), $("more-missing-more"));
const showLandPicks = typedGallery($("land-picks-types"), $("land-picks"), $("more-land-picks"));
const showLandsWhy = typedGallery($("lands-why-types"), $("lands-why"), $("more-lands-why"));
let deckPackagesAs = "packages"; // the deck page's packages graph: of "packages" or "combos"
const showDeckMovers = typedGallery($("deck-movers-types"), $("deck-movers"), $("more-deck-movers"));
// A set's printings' prices (prices/sets/set-<code>.json: {number: {id, card, finish: [now, then PRICE_WINDOWS days
// before]}}), each fetched once
const setPrices = new Map();
const getSetPrices = code => setPrices.get(code)
  ?? setPrices.set(code, getJson(`prices/sets/set-${code}.json`).catch(() => ({}))).get(code);

// The deck's worth: each card at the printing its line names ("(CMM) 400 *F*"), else at its cheapest,
// and how it changed over the period picked (w= in the URL, as on the Prices tab)
async function showDeckValue(deck, printings = new Map()) {
  const p = await getCardPrices();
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

export function startDeck() {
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
