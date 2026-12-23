// cEDH tournament results as pages show them: win rates, differences, finishes
import { MIN_RESULT_DECKS, packageResults } from "./deck.js";
import { getJson, percent1, percent, el } from "./page.js";
import { cardParam, decksText, cardButton, typeOf, played, commanderParam } from "./decks.js";

// A card's commanders in tournaments (its results/card-commanders/ row, for tournamentCommanders), on its
// page in tournament decks: sorted by play rate or win rate
export const tournamentRow = card => getJson(`decks/results/card-commanders/${Math.floor(card / CARD_BLOCK)}.json`)
  .then(rows => rows[card % CARD_BLOCK] ?? [], () => []);
export const TOURNAMENT_SORTS = [["play", "Play rate"], ["win", "Win rate"]];
export const tournamentCardLink = (card, sort, name) => "?" + new URLSearchParams({ card: cardParam(card, name), decks: "tournament", ...(sort === "win" && { sort }) });
export const playingParts = c => [`${percent(c.share)} play it (${c.decks.toLocaleString()} of ${c.of.toLocaleString()} decks)`, `${percent1(c.rate)} win rate`];
export const playingLede = (n, days) => `${n === 1 ? "The commander" : `The ${n.toLocaleString()} commanders`} whose tournament decks `
  + `played it in the last ${periodName(days)}. Faded: under ${MIN_RESULT_DECKS} decks with it, too few to go on.`;

// === Made the cut against missed it ===
// A commander's tournament decks (results/lists/<key>.json) from events with a top cut, in the period
// (w: a window's number; a deck counts in its narrowest window and every longer one), split by whether
// they made the cut: [missed, made], each {key, name, plays: Map card -> decks playing it, decks}
export function cutGroups(lists, w) {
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
const groupLabel = g => `${g.name[0].toUpperCase()}${g.name.slice(1)} (${decksText(g.decks)})`;
// The two groups' dots, and how to read a row
export const vsLegend = groups => [...groups.map(g => el("span", { className: g.key, textContent: groupLabel(g) })),
  el("p", { className: "vs-how", textContent: "Each row: how many of each group's decks play the card. The arrow runs from missed to made: "
    + "the longer it is, the bigger the difference." })];
// The items of a .vs-rows list: a 0–100% scale, then for each of sections ([label, rows], rows as
// playedDifferently's) a heading and a row per card: its name, a dot for its share of each group's
// decks, and the shares. A row whose difference could well be chance (under 2 standard errors) is faded.
export function vsRows(groups, sections, names) {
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
export const SAME = 0.01; // a win rate this close to the field's is about the same
export const SIGNAL = 2; // standard errors: a difference this clear or more counts (see cardResults)
export const PAGE_FINISHES = 10;
// "win rate +4 pts with it": how much higher (or lower) a win rate is with a card than without
export const winChange = (withIt, without) => {
  const d = Math.round((withIt - without) * 100);
  return d ? `win rate ${d > 0 ? "+" : "−"}${Math.abs(d)} pts with it` : "same win rate with it or without";
};
export const points = x => `${x > 0 ? "▲" : x < 0 ? "▼" : ""} ${Math.abs(x * 100).toFixed(1)} pts`.trim();
export const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
// A decklist link, named for where it is
export function listLink(href) {
  let host = "";
  try { host = new URL(href).hostname.replace(/^www\./, ""); } catch { return null; }
  const site = { "topdeck.gg": "TopDeck", "moxfield.com": "Moxfield", "archidekt.com": "Archidekt" }[host] ?? "Decklist";
  return el("a", { className: "open", href, target: "_blank", rel: "noopener", textContent: `${site} ↗` });
}
// The period shown first: the shortest with MIN_PERIOD_DECKS decks, else the longest
export function firstPeriod(results) {
  const w = results.totals.findIndex(t => t[0] >= MIN_PERIOD_DECKS);
  return w < 0 ? results.windows.length - 1 : w;
}
export const periodName = days => RESULT_PERIODS[days] ?? `${days} days`;
// A card tile for one of cardResults' results, among a commander's `decks` tournament decks
export function resultTile(x, decks) {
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
export const perGame = (games, wins, draws) => (games ? (5 * wins + draws) / games : 0);
export const SAME_POINTS = 0.05;
export const vsPoints = (x, field) => (Math.abs(x - field) < SAME_POINTS ? "About the same as"
  : `${x > field ? "▲" : "▼"} ${Math.abs(x - field).toFixed(2)} vs`) + ` ${field.toFixed(2)} for all decks`;
export const pointsTone = (x, field) => (Math.abs(x - field) < SAME_POINTS ? "" : x > field ? "up" : "down");
// value: text, or a node such as a link
export function statTile(label, value, note, tone) {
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
export function packageView(data, cards, w, lead, periodText) {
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
export const getResultsIndex = () => (resultsIndex ??= getJson("decks/results/index.json").catch(() => null));
// "the one commander with enough decks with it and without it to compare" / "each of the 5 commanders ..."
export const theCommanders = n => (n === 1 ? "the one commander" : `each of the ${n} commanders`) + " with enough decks with it and without it to compare";
// A note for a card tile: how the card did in the current commander's tournament decks
export function tournamentNote(card) {
  const r = tournament?.byCard.get(card);
  return r ? { note: `In tournaments: ${points(r.lift)}` } : {};
}
// The commander page's results for the period shown, for card details and bracket 5's notes:
// {lead, period, byCard: card -> cardResults' result, with a story: the whole of it, in words}
export let tournament = null;
export const setTournament = shown => { tournament = shown; };
export const TOP_FINISH = 4; // TOP_FINISH in build_decks.py
export const pilotLink = id => `?tournaments&pilot=${id}`;
export const dateName = date => new Date(date).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });
// A tournament deck in a list: its place, event and decklist, and a line of what else is known
// (`lead`: nodes before it, such as links). key and deck: the deck in results/lists/<key>.json, for a
// link that compares your deck with it in Deck recommendations (-1: not there); pilot: who played it. The link
// names it by its commander, its tournament's TopDeck id and its standing: its place in the lists changes as events age out
export const compareLink = (key, deck, pilot, tournament = "", standing = 0) => el("a", {
  className: "open", href: "?" + new URLSearchParams({ deck: "", from: tournament ? `${commanderParam(key)}.${tournament}.${standing}` : `${key}.${deck}`,
    ...(pilot && { pilot }) }), textContent: "Compare",
  title: "Compare your deck with this list: what each plays that the other doesn't, ranked by how tournament decks with those cards won",
});
export function finishItem(standing, event, link, lead, facts, key = "", deck = -1, pilot = 0, tournament = "") {
  return el("li", { className: "finish" },
    el("span", { className: "place", textContent: ordinal(standing) }),
    el("span", { className: "deck-name", textContent: event }),
    el("span", { className: "finish-links" }, listLink(link) ?? "", key && deck >= 0 ? compareLink(key, deck, pilot, tournament, standing) : ""),
    el("span", { className: "deck-meta" }, ...lead.flatMap(node => [node, " · "]), facts.join(" · ")));
}
// A row of a commander's results/<key>.json top, as finishItem shows it
export const topFinish = (key, [date, event, size, standing, won, lost, drew, link, pilot, pilotName, deck = -1, tournament = ""]) =>
  finishItem(standing, event, link, pilot ? [el("a", { href: pilotLink(pilot), textContent: pilotName || "Unknown pilot" })] : [],
    [`of ${size} players`, dateName(date), `${won}–${lost}–${drew}`], key, deck, pilot, tournament);

export const PILOT_BLOCK = 64; // PILOT_BLOCK in build_decks.py
export const CARD_BLOCK = 16; // CARD_BLOCK in build_decks.py: cards per decks/card-commanders/ file
