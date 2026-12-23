// The Tournaments page, and a pilot's
import { filterCommanders } from "./deck.js";
import { $, el, percent1, params, chipRow, withCount, getJson, percent } from "./page.js";
import { index, cardInfo, whenShown, artCrop, imageUrl, withFlip, openCard } from "./tiles.js";
import {
  typedGallery, loadDeckData, commanderNames, typeOf, tournamentLink, pageSections, played, overlap, cardButton,
  typeGroups,
} from "./decks.js";
import { whenNewShown, isNew, whenFiltering, trendFilters } from "./trends.js";
import {
  perGame, SAME, points, SAME_POINTS, pointsTone, SIGNAL, periodName, statTile, getResultsIndex, pilotLink,
  PAGE_FINISHES, winChange, ordinal, vsPoints, dateName, finishItem, PILOT_BLOCK, listLink, compareLink,
} from "./results.js";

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

export async function showTournaments() {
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
const showPilotCards = typedGallery($("pilot-cards-types"), $("pilot-cards"), $("more-pilot-cards"));
export async function showPilot(id) {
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
