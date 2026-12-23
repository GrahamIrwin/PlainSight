// The commanders, and a commander's page
import {
  BRACKET_NAMES, filterCommanders, keyFromParam, decodeShard, playCounts, distinctive, averageDeck, buildName,
  buildTags, comboDecks, groupCombos, risingCards, MAX_BUILDS, DECKS_PER_BUILD, playedDifferently, cardResults,
  MIN_RESULT_DECKS, cardFromParam,
} from "./deck.js";
import {
  $, pick, params, getJson, COLOR_NAMES, el, chipRow, withCount, money, setParams, percent, percent1,
} from "./page.js";
import { imageUrl, index, cardInfo, withFlip, openCard, cardTile, artCrop } from "./tiles.js";
import {
  commanderGallery, loadDeckData, commanderNames, commanderMessage, commanderLink, typedGallery, linkNames,
  slugs, getNames, getLeaders, loadDeckBasics, namesIn, cardParam, commanderParam, openDeck, TYPE_ORDER, typeOf,
  resultsFile, listsFile, OLD_BRACKETS, typeLabel, MIN_AVERAGE_DECKS, ALIKE_DECKS, showSections, overlap,
  typeGroups, showRows, joined, miniCard, comboRow, tagLabel, decksText, played,
} from "./decks.js";
import { monthName, monthChart } from "./charts.js";
import { whenFiltering, trendFilters, DEFAULT_DAYS, whenNewShown, isNew } from "./trends.js";
import {
  periodName, getResultsIndex, tournamentNote, tournament, setTournament, cutGroups, vsLegend, vsRows, SAME,
  SIGNAL, PAGE_FINISHES, points, firstPeriod, resultTile, perGame, vsPoints, pointsTone, statTile, packageView,
  TOP_FINISH, pilotLink, topFinish,
} from "./results.js";
import { cardContext, setCardContext, packageCharts, workOut, commanderPackages, landsIn } from "./graphs.js";

// === Commanders: every commander with decks, and what their decks play ===
const SIGNATURE_SHOWN = 60;
const PAGE_LISTS = 20;
const BRACKETS = ["Any", ...BRACKET_NAMES.slice(1).map((name, i) => `${i + 1} ${name}`)];
const BASIC_OF = { W: "Plains", U: "Island", B: "Swamp", R: "Mountain", G: "Forest" };
let packagesAs = null; // a commander's packages as a "graph" or a "list" (null: a graph, if there are enough)
let combosAs = null; // the same for its combos
const showCommanderList = commanderGallery($("commanders"), $("more-commanders"));
const showAlike = commanderGallery($("alike"), $("more-alike"));

export async function showCommanders() {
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

const showPlayed = typedGallery($("played-types"), $("played"), $("more-played"));
const showSignature = typedGallery($("signature-types"), $("signature"), $("more-signature"));

// A commander's page, by what its address calls it. Its name comes from leaders.json, so what shows first (its
// signature and most played cards) doesn't wait for every card's name; the rest of the page does (see below)
export async function openCommander(who) {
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
  setCardContext({ key, lead, shard, names, results: !!results });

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
  setTournament(null);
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
const showWinsMore = typedGallery($("wins-more-types"), $("wins-more"), $("more-wins-more"));
const showWinsLess = typedGallery($("wins-less-types"), $("wins-less"), $("more-wins-less"));
const showResultsNew = typedGallery($("results-new-types"), $("results-new"), $("more-results-new"));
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
    setTournament({ lead, period: period(), w, finishes, byCard: new Map(cards.map(x => [x.card, { ...x, story: tile(x).story }])) });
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
const TOP_PILOTS = 2; // the pilots a commander's results are shown without
const SHOWN_PILOTS = 24;
const showRising = typedGallery($("rising-types"), $("rising"), $("more-rising"));
const showNewCards = typedGallery($("new-types"), $("new-cards"), $("more-new"));
