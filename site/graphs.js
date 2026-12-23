// Graphs of cards and packages, a package's details, and the work done in deck-worker.js
import {
  MIN_RESULT_DECKS, winTies, packageMap, packageGraph, pairCounts, playRateByMonth, resultsByMonth, DECK_WORK,
  packShard,
} from "./deck.js";
import { $, el, chipRow, percent, percent1, money, getJson } from "./page.js";
import { cardInfo, artCrop, openByNumber, index, openCard } from "./tiles.js";
import { decksText, frontName, miniCard } from "./decks.js";
import { monthName, monthChart, svgEl } from "./charts.js";
import { SIGNAL, packageView } from "./results.js";

// In a card's details on a commander's page: that commander's decks with it over time, the cards they
// play more with it, the cards its tournament decks win more with (the results' period), and a graph of those
export let cardContext = null; // the commander page's {key, lead, shard, names, results (has tournament results)}
export const setCardContext = context => { cardContext = context; };
const PAGE_WITH = 5;
export const FEW_MONTH_DECKS = 20; // a month with fewer decks is drawn faded (tournament decks: MIN_RESULT_DECKS)
export function withRows(list, more, rows) {
  let shown = 0;
  more.onclick = () => {
    const page = shown ? 2 * PAGE_WITH : PAGE_WITH;
    list.append(...rows.slice(shown, shown + page));
    shown += page;
    more.hidden = shown >= rows.length;
  };
  list.replaceChildren();
  more.onclick();
}
// A chart over time (a card's, or a package's: name, "all of A + B"), in the boxes named <prefix>-kinds,
// -legend, -chart and -chart-note: the play rate by month (byMonth, playRateByMonth's) or, with tournament
// results (months, resultsByMonth's), its decks' win rate; kind, the one shown ("play" or "wins"), and
// pick(kind) to show another
export function overTime(prefix, { name, lead, shard, byMonth, months }, kind, pick) {
  const box = part => $(`${prefix}-${part}`);
  const kinds = [["play", "Play rate"], ...(months.some(r => r.decks) ? [["wins", "Tournament win rate"]] : [])];
  if (!kinds.some(([k]) => k === kind)) kind = "play";
  chipRow(box("kinds"), kinds, kind, pick);
  box("kinds").hidden = kinds.length < 2;
  box("legend").hidden = kind !== "wins";
  if (kind === "play") {
    const every = (shard.months?.[1] ?? []).reduce((k, c) => k + c, 0) > shard.decks.length;
    box("chart-note").textContent = `The share of ${lead} decks made each month that play ${name}, from ${every ? "the newest" : "all"} `
      + `${shard.decks.length.toLocaleString()} decks. Faded: under ${FEW_MONTH_DECKS} decks that month.`;
    monthChart(box("chart"), byMonth, {
      label: `${name} play rate by month`, percent: true,
      value: r => (r.decks ? r.playing / r.decks : null), few: r => r.decks < FEW_MONTH_DECKS,
      tip: r => `${monthName(r.month)}: ${r.decks ? `${percent(r.playing / r.decks)} of ${decksText(r.decks)}` : "no decks"}`,
    });
  } else {
    box("legend").replaceChildren(el("span", { textContent: `Decks with ${name}` }),
      el("span", { className: "other", textContent: `All ${lead} decks` }));
    box("chart-note").textContent = `Share of games won by ${lead} tournament decks each month. Faded: under `
      + `${MIN_RESULT_DECKS} decks with ${name} that month.`;
    monthChart(box("chart"), months, {
      label: `${name} tournament win rate by month`, percent: true,
      value: r => (r.games ? r.wins / r.games : null), other: r => (r.allGames ? r.allWins / r.allGames : null),
      few: r => r.decks < MIN_RESULT_DECKS,
      tip: r => `${monthName(r.month)}: ${r.games ? `${percent(r.wins / r.games)} of ${r.games.toLocaleString()} games (${decksText(r.decks)})` : "no decks"}`
        + (r.allGames ? ` · all decks ${percent(r.allWins / r.allGames)}` : ""),
    });
  }
}

// A graph in box: a hint line above (what's pointed at), the graph, and a legend of the kinds of line in it.
// graph = {nodes: [{key, x, y, kind}], edges: [{a, b, strength}]} (layout in a 0..1 box).
// Nodes: card art in circles ("center"/"package" big, "extra" small); node.have false or
// "none" faded with a dashed ring, "some" half faded. opts: {hint, legend: {together, apart},
// label(node) -> {text, art}, tip(node), onPick(node) or null, breadcrumb: [[text, onClick or null]], title}.
// Pointing at a node says why it's there; picking it calls onPick
// The ranked line colours: each fifth of the ranking, dark green to pale grey
const TIERS = 5;
const tierColor = t => `color-mix(in oklab, var(--tie-strong) ${100 - 25 * t}%, var(--tie-weak))`;
const tierStyle = t => `stroke: ${tierColor(t)}; stroke-width: ${6 - 1.1 * t}`; // and thick to thin
const GRAPH_SIZES = { package: 1.15, extra: 0.8 }; // the hub's 1.3, others 1
// The shape of the room a graph in box gets (width / height; see graphChart's height), for its layout
export const graphAspect = box => Math.min(2.2, Math.max(0.6, ((box.clientWidth || 480) - 120) / 480));
// The graphs' view, kept from graph to graph: "play" (lines: how often cards are played together) or "win"
// (how the tournament decks playing both ends of each line do)
let graphView = "play";
let drawings = 0; // each drawing's clip shapes get ids of their own: with the same ids, a graph would clip by
// another's, which doesn't work from one that's hidden (the combos' graph while the packages' shows)
export function graphChart(box, graph, opts) {
  const drawing = ++drawings;
  const { hint, legend, label: nameOf, tip, onPick = null, onHub = null, breadcrumb = null, title = "", win = null, lineTip = null } = opts;
  box.replaceChildren();
  // win: {lists, w, sets(node) -> its cards}, the tournament decks to tell win rates from (none: no Win rate)
  const ties = win?.lists ? winTies(win.lists, win.w, new Map(graph.nodes.map(n => [n.key, win.sets(n)])),
    graph.edges.map(e => [e.a, e.b])) : null;
  const canWin = ties && ties.decks >= 2 * MIN_RESULT_DECKS;
  const winView = canWin && graphView === "win";
  const crumbs = breadcrumb && el("nav", { className: "graph-crumbs", ariaLabel: "Graph" }, ...breadcrumb.flatMap(([text, go], i) => [
    i ? el("span", { className: "sep", ariaHidden: "true", textContent: "›" }) : "",
    go ? el("button", { type: "button", className: "link-button", textContent: text, onclick: go })
      : el("span", { textContent: text, ...(i === breadcrumb.length - 1 && { ariaCurrent: "page" }) })]));
  const views = canWin && el("div", { className: "chips type-filter graph-views", role: "group", ariaLabel: "Lines" });
  if (views) chipRow(views, [["play", "Play rate"], ["win", "Win rate"]], winView ? "win" : "play", v => {
    graphView = v;
    graphChart(box, graph, opts);
  });
  const noteBox = el("p", { className: "with-note" }), chart = el("div", { className: "synergy" });
  const legendBox = el("ul", { className: "synergy-legend" });
  box.append(...[crumbs, views, noteBox, chart, legendBox].filter(Boolean));
  // A node's numbers, and in Win rate its tournament decks'
  const winText = x => (x.decks ? `${percent1(x.wins / x.games)} win rate in ${decksText(x.decks)}` : "no tournament decks");
  const tipOf = n => {
    const x = winView && ties.nodes.get(n.key);
    return x ? `${tip(n)}; tournament decks with it: ${winText(x)} (all ${decksText(ties.decks)}: ${percent1(ties.rate)})` : tip(n);
  };
  if (graph.nodes.length < 3) { // nothing to draw: just the way back, if any
    for (const e of [noteBox, chart, legendBox]) e.remove();
    return;
  }
  // Filling the width up to a height, centred: on a phone, stretched taller and with smaller nodes to fit
  const W = Math.max(260, chart.clientWidth || 480), narrow = W < 520;
  chart.classList.toggle("narrow", narrow);
  const size = narrow ? 19 : 30;
  // Every name under its node, as wide as the room beside it allows. The hub (a card's or a package's own
  // node) is drawn bigger
  const byKey = new Map(graph.nodes.map(n => [n.key, n]));
  const hub = graph.nodes.find(n => n.kind === "center" || n.key === "pkg");
  // Packages: their names take a line a card, so more room under them
  const packages = graph.nodes.some(n => n.kind === "package" && n !== hub);
  const nameRows = n => (n.kind === "package" && n !== hub ? nameOf(n).text.split(" + ").length : 1);
  const charW = narrow ? 7.2 : 8.4, lineH = narrow ? 15 : 17, most = narrow ? 13 : 22;
  const [mx, top, bottom] = [size + 12 + (narrow ? 26 : 60), size * 1.3 + 8,
    size * 1.3 + 22 + (Math.max(1, ...graph.nodes.map(nameRows)) - 1) * lineH];
  const xs = graph.nodes.map(n => n.x), ys = graph.nodes.map(n => n.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [rx, ry] = [Math.max(0.1, Math.max(...xs) - x0), Math.max(0.1, Math.max(...ys) - y0)];
  let sx = (W - 2 * mx) / rx, sy = sx;
  const fit = Math.min(1, ((narrow ? 560 : 560) + (packages ? 80 : 0) - top - bottom) / (ry * sy));
  [sx, sy] = [sx * fit, sy * fit];
  const H = Math.round(top + bottom + ry * sy);
  const ox = (W - rx * sx) / 2;
  const at = n => [ox + (n.x - x0) * sx, top + (n.y - y0) * sy];
  const radius = n => Math.round(size * (n === hub ? 1.3 : GRAPH_SIZES[n.kind] ?? 1));
  const short = (t, chars) => (t.length > chars ? t.slice(0, Math.max(1, chars - 1)).trimEnd() + "…" : t);
  // Ringed green or red, in Win rate: nodes whose decks clearly win more or less
  const lift = new Map(winView ? [...ties.nodes].filter(([, x]) => x.lift !== null && Math.abs(x.evidence) >= SIGNAL).map(([k, x]) => [k, x.lift]) : []);
  // The room for a name under a node: the nearest node across whose circle or name is level with it (each
  // name centred under its node, so two level names share the space between them; a circle, half of it)
  const band = n => { const [, y] = at(n), r = radius(n); return [y - r, y + r + 4 + nameRows(n) * lineH]; };
  const room = n => {
    const [x, y] = at(n), r = radius(n), mine = [y + r, y + r + 4 + nameRows(n) * lineH];
    let least = 2 * W;
    for (const o of graph.nodes) {
      if (o === n) continue;
      const [ox2] = at(o), [lo, hi] = band(o);
      if (hi < mine[0] || lo > mine[1]) continue;
      // Its name, level with this one: share the gap; only its circle: up to its edge
      const nameLevel = at(o)[1] + radius(o) < mine[1] && at(o)[1] + radius(o) + nameRows(o) * lineH > mine[0];
      least = Math.min(least, nameLevel ? Math.abs(ox2 - x) : 2 * (Math.abs(ox2 - x) - radius(o) - 4));
    }
    return least;
  };
  // A node's name under it; a package's ("A + B") on two lines, each part shortened to fit; kept inside the edges
  const label = (n, x, y, r) => {
    const parts = n.kind === "package" && n !== hub ? nameOf(n).text.split(" + ") : [nameOf(n).text];
    const rows = chars => parts.map((p, i) => (i < parts.length - 1 ? short(p, chars - 2) + " +" : short(p, chars)));
    const chars = Math.max(6, Math.min(most, Math.floor((room(n) - 10) / charW)));
    const shown = rows(chars), half = Math.max(...shown.map(row => row.length)) * charW / 2;
    const attrs = { "text-anchor": "middle", x: Math.min(W - 2 - half - x, Math.max(2 + half - x, 0)).toFixed(1) };
    if (shown.length === 1) return svgEl("text", { ...attrs, y: r + (narrow ? 15 : 18) }, shown[0]);
    const t = svgEl("text", attrs);
    shown.forEach((row, i) => t.append(svgEl("tspan", { x: attrs.x, y: r + (narrow ? 15 : 18) + i * lineH }, row)));
    return t;
  };
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": title });
  const defs = svgEl("defs", {});
  // A node's cards' art: one card's, or a package's every card's, each in a slice of the circle (k of them:
  // the first's from the top round to the left, the rest on round; two cards, the left half and the right).
  // Each size's circle, and its slices for each k drawn at it
  const artsOf = n => [nameOf(n).art].flat().filter(a => a !== null && a !== undefined);
  const edge = (r, turn) => [r * Math.sin(turn), -r * Math.cos(turn)]; // turn: clockwise from the top
  const slice = (k, i) => [-(i + 1) * 2 * Math.PI / k, -i * 2 * Math.PI / k];
  for (const id of new Set(graph.nodes.map(n => `${radius(n)}-${artsOf(n).length > 1 ? artsOf(n).length : 1}`))) {
    const [r, k] = id.split("-").map(Number);
    const shapes = k === 1 ? [svgEl("circle", { r })] : Array.from({ length: k }, (_, i) => {
      const [from, to] = slice(k, i), [ax, ay] = edge(r, from), [bx, by] = edge(r, to);
      return svgEl("path", { d: `M0 0L${ax.toFixed(2)} ${ay.toFixed(2)}A${r} ${r} 0 ${k < 2 ? 1 : 0} 1 ${bx.toFixed(2)} ${by.toFixed(2)}Z` });
    });
    shapes.forEach((shape, i) => {
      const clip = svgEl("clipPath", { id: `syn-clip-${drawing}-${r}-${k}-${i}` });
      clip.append(shape);
      defs.append(clip);
    });
  }
  root.append(defs);
  // Played together: ranked, strongest first, and by their fifth of the ranking thick dark green to thin
  // pale grey; rarely together: dotted
  const lines = [];
  // How close a path (points) comes to the edge of a node it doesn't join: negative, under it
  const clearance = (pts, a, b) => Math.min(...graph.nodes.filter(n => n !== a && n !== b).map(n => {
    const [nx, ny] = at(n);
    let least = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i - 1], ux = pts[i][0] - px, uy = pts[i][1] - py;
      const t = Math.max(0, Math.min(1, ((nx - px) * ux + (ny - py) * uy) / (ux * ux + uy * uy || 1)));
      least = Math.min(least, Math.hypot(nx - px - t * ux, ny - py - t * uy));
    }
    return least - radius(n) - 6;
  }));
  const line = (a, b, attrs) => {
    const [x1, y1] = at(a), [x2, y2] = at(b);
    let node = svgEl("line", { x1, y1, x2, y2, ...attrs });
    // The layout keeps lines off the nodes they don't join; where it can't, the line bends around them
    if (clearance([[x1, y1], [x2, y2]], a, b) < 0) {
      const len = Math.hypot(x2 - x1, y2 - y1) || 1, [nx, ny] = [-(y2 - y1) / len, (x2 - x1) / len];
      const curve = bend => {
        const [cx, cy] = [(x1 + x2) / 2 + nx * bend, (y1 + y2) / 2 + ny * bend];
        return Array.from({ length: 21 }, (_, i) => {
          const t = i / 20, u = 1 - t;
          return [u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2];
        });
      };
      const bends = [0.15, 0.25, 0.35, 0.5, 0.7].flatMap(k => [k * len, -k * len]);
      const bend = bends.find(k => clearance(curve(k), a, b) >= 0)
        ?? bends.reduce((p, q) => (clearance(curve(q), a, b) > clearance(curve(p), a, b) ? q : p));
      const [cx, cy] = [(x1 + x2) / 2 + nx * bend, (y1 + y2) / 2 + ny * bend];
      node = svgEl("path", { d: `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`, fill: "none", ...attrs });
    }
    lines.push([node, a, b]);
    return node;
  };
  // Pointing at a line (a wider, unseen one over it, as lines are thin): it stands out, its numbers above
  const texts = new Map(); // each line's numbers
  const hitFor = (node, e) => {
    const hit = node.cloneNode(false);
    hit.removeAttribute("style");
    hit.removeAttribute("stroke-opacity");
    hit.setAttribute("class", "edge-hit");
    hit.addEventListener("pointerenter", () => focusLine(node, e));
    hit.addEventListener("pointerleave", () => focus(null));
    return hit;
  };
  const ranked = [...graph.edges].sort((p, q) => q.strength - p.strength);
  const together = ranked.filter(e => e.strength >= 0);
  // Win rate: each line green or red as the decks playing both its ends win more or less than the rest, the
  // clearer the darker; grey dots where too few decks play both to tell. The numbers when pointed at
  const pairWin = e => ties.pairs.get(`${e.a}|${e.b}`);
  if (winView) {
    for (const e of ranked) {
      const x = pairWin(e), known = x.lift !== null;
      const node = line(byKey.get(e.a), byKey.get(e.b), known
        ? { class: `tie win ${x.lift >= 0 ? "pos" : "neg"}`, "stroke-opacity": (0.2 + 0.8 * Math.min(1, Math.abs(x.evidence) / 3)).toFixed(2) }
        : { class: "tie few" });
      texts.set(e, `${nameOf(byKey.get(e.a)).text} with ${nameOf(byKey.get(e.b)).text}: tournament decks with both, ${known ? winText(x)
        : `too few to tell (${x.decks})`} (all ${decksText(ties.decks)}: ${percent1(ties.rate)})`);
      root.append(node, hitFor(node, e));
    }
  } else {
    for (const e of ranked) {
      const node = line(byKey.get(e.a), byKey.get(e.b), e.strength < 0 ? { class: "tie apart" }
        : { class: "tie", style: tierStyle(Math.floor(together.indexOf(e) * TIERS / together.length)) });
      if (lineTip) texts.set(e, lineTip(e, byKey.get(e.a), byKey.get(e.b)));
      root.append(node, ...(texts.has(e) ? [hitFor(node, e)] : []));
    }
  }
  // A legend sample: segments, each {class, style or opacity}
  const sample = (segments, long = 10) => {
    const svg = svgEl("svg", { viewBox: `0 0 ${(long + 2) * segments.length + 4} 10`, "aria-hidden": "true",
      style: `width: ${(long + 2) * segments.length + 4}px` });
    segments.forEach((attrs, i) => svg.append(svgEl("line", { x1: 3 + (long + 2) * i, y1: 5, x2: 3 + (long + 2) * i + long, y2: 5, ...attrs })));
    return svg;
  };
  const wins = winView ? ranked.map(pairWin) : [];
  legendBox.replaceChildren(...(winView ? [
    wins.some(x => x.lift !== null && x.lift >= 0) && [sample([0.6, 0.85, 1].map(o => ({ class: "tie win pos", "stroke-opacity": o }))),
      "Tournament decks with both win more than the rest (darker: clearer)"],
    wins.some(x => x.lift !== null && x.lift < 0) && [sample([0.6, 0.85, 1].map(o => ({ class: "tie win neg", "stroke-opacity": o }))),
      "Tournament decks with both win less than the rest"],
    wins.some(x => x.lift === null) && [sample([{ class: "tie few" }], 28), "Too few tournament decks with both to tell"],
  ] : [
    together.length && [sample(Array.from({ length: TIERS }, (_, t) => ({ class: "tie", style: tierStyle(t) }))), legend.together],
    ranked.length > together.length && [sample([{ class: "tie apart" }], 28), legend.apart],
    graph.nodes.some(n => n.held !== undefined) && [el("span", { className: "held-sample", textContent: "2/4" }),
      "Your deck has only some of its cards (2 of 4)"],
  ]).filter(Boolean).map(([svg, text]) => el("li", {}, svg, text)));
  // A package's name ("A + B") is drawn under it cut short to fit: it shows in full over the graph, in place
  // of the short one, while its node is pointed at
  const full = n => n.kind === "package" && n !== hub;
  const labels = new Map(); // each node's name under it
  const hoverName = svgEl("text", { class: "hover-name", "text-anchor": "middle" });
  const showName = n => {
    hoverName.replaceChildren();
    for (const [o, t] of labels) t.style.visibility = o === n && full(n) ? "hidden" : "";
    if (!n || !full(n)) return;
    const [x, y] = at(n), r = radius(n), rows = nameOf(n).text.split(" + ").map((p, i, all) => (i < all.length - 1 ? `${p} +` : p));
    const half = Math.max(...rows.map(row => row.length)) * charW / 2;
    const tx = Math.min(W - 2 - half, Math.max(2 + half, x));
    // under it, or above it at the bottom of the graph
    const below = y + r + 4 + rows.length * lineH <= H;
    rows.forEach((row, i) => hoverName.append(svgEl("tspan", { x: tx.toFixed(1),
      y: (below ? y + r + (narrow ? 15 : 18) + i * lineH : y - r - 8 - (rows.length - 1 - i) * lineH).toFixed(1) }, row)));
  };
  const focusLine = (shown, e) => {
    for (const [node] of lines) {
      node.classList.toggle("dim", node !== shown);
      node.classList.toggle("lit", node === shown);
    }
    noteBox.textContent = texts.get(e);
    showName(null);
  };
  const focus = n => {
    for (const [node, a, b] of lines) {
      node.classList.toggle("dim", !!n && a !== n && b !== n);
      node.classList.remove("lit");
    }
    noteBox.textContent = n ? tipOf(n) : winView ? "Each line: how the tournament decks with both its cards do. Point at one for its numbers." : hint;
    showName(n);
  };
  // As tall as its longest text, so pointing at a node doesn't change the page's height: when it's
  // scrolled to the bottom, that would move the graph out from under the pointer and back
  let tallest = 0;
  for (const n of [null, ...graph.nodes]) {
    focus(n);
    tallest = Math.max(tallest, noteBox.offsetHeight);
  }
  for (const text of texts.values()) {
    noteBox.textContent = text;
    tallest = Math.max(tallest, noteBox.offsetHeight);
  }
  noteBox.style.minHeight = `${tallest}px`;
  focus(null);
  for (const n of graph.nodes) {
    const [x, y] = at(n), r = radius(n);
    const have = n.have === false || n.have === "none" ? " missing" : n.have === "some" ? " partial" : "";
    const g = svgEl("g", { class: `node ${n.kind}${n === hub ? " hub" : ""}${lift.has(n.key) ? lift.get(n.key) > 0 ? " wins" : " loses" : ""}${have}`,
      transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` });
    g.append(svgEl("title", {}, tipOf(n)), svgEl("circle", { class: "back", r }));
    // Its card's art, or each of its cards' in its slice, centred on the slice's middle
    const arts = artsOf(n), k = arts.length;
    arts.forEach((a, i) => {
      const [dx, dy] = k > 1 ? edge(0.45 * r, (slice(k, i)[0] + slice(k, i)[1]) / 2) : [0, 0];
      const img = svgEl("image", { x: -r * 1.4 + dx, y: -r + dy, width: r * 2.8, height: r * 2,
        preserveAspectRatio: "xMidYMid slice", "clip-path": `url(#syn-clip-${drawing}-${r}-${k > 1 ? k : 1}-${i})` });
      cardInfo(a).then(info => img.setAttribute("href", artCrop(info.id)));
      g.append(img);
    });
    if (k > 1) for (let i = 0; i < k; i++) {
      const [ex, ey] = edge(r, slice(k, i)[1]);
      g.append(svgEl("line", { class: "split", x1: 0, y1: 0, x2: ex.toFixed(2), y2: ey.toFixed(2) }));
    }
    // A package's own node is named by the breadcrumb above: a name under it would run into its cards
    if (!(n === hub && n.kind === "package")) {
      labels.set(n, label(n, x, y, r));
      g.append(labels.get(n));
    }
    // Only some of a package's cards in your deck: how many, on a badge
    if (n.held !== undefined) {
      const text = `${n.held}/${n.cards.length}`, w = 9 + 7 * text.length, [bx, by] = [r * 0.62, -r * 0.92];
      g.append(svgEl("rect", { class: "held", x: (bx - w / 2).toFixed(1), y: (by - 9).toFixed(1), width: w, height: 18, rx: 9 }),
        svgEl("text", { class: "held", "text-anchor": "middle", x: bx.toFixed(1), y: (by + 4.5).toFixed(1) }, text));
    }
    g.append(svgEl("circle", { class: "ring", r }));
    // The hub picked only with onHub (a package's own node: its details)
    const pick = n === hub ? onHub : onPick;
    if (n !== hub || onHub) {
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", tipOf(n));
      if (pick) {
        g.addEventListener("click", () => pick(n));
        g.addEventListener("keydown", e => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          pick(n);
        });
      }
    }
    g.addEventListener("pointerenter", () => focus(n));
    g.addEventListener("pointerleave", () => focus(null));
    g.addEventListener("focus", () => focus(n));
    g.addEventListener("blur", () => focus(null));
    root.append(g);
  }
  root.append(hoverName); // last: over everything
  chart.append(root);
}

// The card dialog's synergy graph (synergyGraph's): the card in the middle, the cards its decks play more
// with it around it
// A graph line's numbers in words: how many of the decks play (or run) both its ends, and what share of those with each
export const pairText = (c, a, b, verb = "play") => `${a} and ${b}: ${c.both.toLocaleString()} of ${decksText(c.decks)} ${verb} both, `
  + `${c.a ? percent(c.both / c.a) : "–"} of the ${decksText(c.a)} with ${a} and ${c.b ? percent(c.both / c.b) : "–"} of the ${decksText(c.b)} with ${b}`;

// A commander's packages as a map (packageMap's) in box; picking one shows its graph (packageGraph's) in
// its place, with a way back, and picking a card there opens it. The package open is kept on the box, so
// drawing again (with the tournament decks, once loaded) stays on it. these: the decks' name ("these
// decks"); lists, w, period: the tournament decks, if any; have: a pasted deck's cards (a Set), if any.
// noun: "package", or "combo" for Commander Spellbook's combos (packages: [{cards: its pieces but the
// commander, makes: what it makes}]; least: the decks one needs to be on the map)
export function packageCharts(box, { shard, packages, members, names, lead, these, lists = null, w = 0, period = "", have = null, noun = "package", least = null }) {
  const nouns = `${noun}s`, Nouns = noun === "combo" ? "Combos" : "Packages";
  const makes = new Map(packages.filter(p => p.makes).map(p => [p.cards.join("."), p.makes]));
  const what = cards => (makes.get(cards.join(".")) ? `; makes ${makes.get(cards.join("."))}` : "");
  const front = c => frontName(names[c]);
  const title = cards => cards.map(front).join(" + ");
  const m = members.length;
  const share = k => `${percent(k / m)} of ${these} (${decksText(k)})`;
  // "tournament decks with them: win rate 6.4 points higher than with none (120 decks against 300)"
  const higher = ({ lift, tested: [a, b] }, who, than) => `tournament decks with ${who}: win rate ${Math.abs(lift * 100).toFixed(1)} `
    + `points ${lift > 0 ? "higher" : "lower"} than with ${than} (${decksText(a)} against ${b.toLocaleString()})`;
  const yours = n => {
    if (!have) return [];
    if (n.kind !== "package") return n.have === false ? ["not in your deck"] : [];
    const k = n.cards.filter(c => have.has(c)).length;
    return [`your deck has ${k === n.cards.length ? "all of them" : k ? `${k} of them` : "none of them"}`];
  };
  const map = () => {
    delete box.dataset.open;
    // A pasted deck's: just the packages it runs (all its cards, or at least half), placed by the whole map
    const keep = have && (p => 2 * p.cards.filter(c => have.has(c)).length >= p.cards.length);
    const graph = packageMap(shard, packages, members, { lists, w, have, keep, least, aspect: graphAspect(box), ...(box.clientWidth < 520 && { n: 8 }) });
    if (graph.nodes.length < 3) {
      box.replaceChildren(el("p", { className: "muted deck-lede", textContent: have
        ? `Your deck runs too few of the ${nouns} ${lead} decks play to map (${graph.nodes.length}).`
        : `Too few ${nouns} in ${these} to map.` }));
      return;
    }
    graphChart(box, graph, {
      title: `${Nouns} ${these} play`,
      hint: `Each circle is a ${noun} ${have ? `${lead} decks play that your deck runs` : `${these} play`}, showing and named by `
        + `its cards; linked ones sit close together. Point at one for its numbers, or pick it to see its cards.`,
      legend: {
        together: "Decks that run one tend to run the other (thicker: more so)",
        apart: "Decks run one or the other, rarely both",
      },
      label: n => ({ text: title(n.cards), art: n.cards }),
      tip: n => `${n.cards.map(front).join(", ")}${what(n.cards)}: ${percent(n.decks / m)} of ${these} run all of them (${decksText(n.decks)})`
        + [...(n.lift === undefined ? [] : [higher(n, "them", "none")]), ...yours(n)].map(t => `; ${t}`).join(""),
      onPick: n => open(n.cards),
      win: lists && { lists, w, sets: n => n.cards },
      lineTip: (e, a, b) => pairText(pairCounts(shard, a.cards, b.cards, members), title(a.cards), title(b.cards), "run"),
    });
  };
  const open = cards => {
    box.dataset.open = cards.join(".");
    const graph = packageGraph(shard, cards, members, { lists, w, have, mine: !!have, aspect: graphAspect(box), ...(box.clientWidth < 520 && { extra: 4 }) });
    const k = graph.nodes[0].decks;
    if (graph.nodes.length < 3) { // too little of it in a pasted deck to draw: say so, with the way back
      graphChart(box, { nodes: [], edges: [] }, { breadcrumb: [[`All ${nouns}`, map], [title(cards), null]] });
      box.append(el("p", { className: "muted deck-lede", textContent: `Your deck runs ${graph.nodes.length - 1} of its `
        + `${cards.length} cards, and none of the cards decks with it add most.` }));
      return;
    }
    graphChart(box, graph, {
      title: `${title(cards)}: its cards, and the cards decks with it add most`,
      breadcrumb: [[`All ${nouns}`, map], [title(cards), null]],
      hint: `The ${noun} in the middle, ${have ? "the cards of it your deck runs" : "its cards"} beside it, linked to each other; further `
        + `out, the cards decks with it add most${have ? " that your deck runs too" : ""}. Pick a card to open it, or the ${noun} for `
        + "its price, tournament results and trends.",
      legend: {
        together: "Decks that play one tend to play the other (thicker: more so)",
        apart: "Decks play one or the other, rarely both",
      },
      label: n => ({ text: n.card === undefined ? title(cards) : front(n.card), art: n.card ?? cards }),
      tip: n => {
        if (n.key === "pkg") return `${cards.map(front).join(", ")}${what(cards)}: ${percent(k / m)} of ${these} run all of them (${decksText(k)})`
          + (n.lift === undefined ? "" : `; ${higher(n, "them", "none")}`) + `. Pick it for the ${noun}'s price, results and trends.`;
        const bits = n.kind === "extra"
          ? [`${percent(n.base)} of decks without the ${noun}, ${percent(n.with)} of the ${decksText(k)} with it`]
          : [`in ${share(n.decks)}`];
        if (n.lift !== undefined) bits.push(higher(n, `the ${noun} and it`, `the ${noun} alone`));
        return `${names[n.card]}: ${[...bits, ...yours(n)].join("; ")}`;
      },
      onPick: n => openByNumber(n.card),
      onHub: () => openPackage(cards, { shard, names, lead, these, lists, w, period, makes: makes.get(cards.join(".")), decks: k, all: m }),
      win: lists && { lists, w, sets: n => n.cards ?? [n.card] },
      lineTip: (e, a, b) => pairText(pairCounts(shard, a.cards ?? [a.card], b.cards ?? [b.card], members),
        a.cards ? title(a.cards) : front(a.card), b.cards ? title(b.cards) : front(b.card)),
    });
  };
  const opened = packages.find(p => p.cards.join(".") === box.dataset.open);
  opened ? open(opened.cards) : map();
}

// A package's (or combo's) details, opened from the middle of its graph: its cards and what they cost (each
// at its cheapest printing), cheaper cards for any of them, how its tournament decks do (lists, window w,
// "the last <period>"), and its play rate and tournament win rate over time. decks: of all (these), the
// ones running it; makes: what a combo makes
let packageKind = "play"; // the chart shown last, kept from package to package
async function openPackage(cards, { shard, names, lead, these, lists, w, period, makes, decks, all }) {
  const dialog = $("package-modal"), opened = cards.join(".");
  const still = () => dialog.open && dialog.dataset.cards === opened; // not closed, or another opened, meanwhile
  dialog.dataset.cards = opened;
  const front = c => frontName(names[c]);
  const title = cards.map(front).join(" + ");
  const price = c => index.columns.price[c], cost = c => (price(c) >= 0 ? money.formatUsd(price(c) / 100) : "no price");
  $("package-name").textContent = title;
  $("package-what").textContent = `${percent(decks / all)} of ${these} run all of them (${decksText(decks)})${makes ? `; makes ${makes}` : ""}.`;
  $("package-tiles").replaceChildren(...cards.map(c => miniCard(c, cost(c))));
  const priced = cards.filter(c => price(c) >= 0), total = priced.reduce((sum, c) => sum + price(c), 0);
  $("package-price").replaceChildren(...(priced.length ? [`${cards.length === 2 ? "Both" : `All ${cards.length}`} for `,
    el("strong", { textContent: money.formatUsd(total / 100) }), ", each at its cheapest printing"
      + (priced.length < cards.length ? ` (${cards.length - priced.length} without a price)` : "") + "."] : ["No prices for these cards."]));
  // In tournaments: as on Test a package
  $("package-tournaments").hidden = !lists;
  if (lists) {
    const { tiles, note } = packageView(lists, cards, w, lead, period);
    $("package-stats").replaceChildren(...tiles);
    $("package-stats-note").textContent = note;
  }
  $("package-alts").hidden = true;
  if (!dialog.open) dialog.showModal(); // before the chart: it's drawn at the size it's shown at
  // Over time: from the first month with enough decks, as a card's
  const byMonth = playRateByMonth(shard, cards);
  byMonth.splice(0, Math.max(0, byMonth.findIndex(r => r.decks >= FEW_MONTH_DECKS)));
  const months = lists ? resultsByMonth(lists, cards) : [];
  $("package-time").hidden = byMonth.filter(r => r.decks).length < 2 && !months.some(r => r.decks);
  const draw = () => overTime("package", { name: `all of ${title}`, lead, shard, byMonth, months }, packageKind, k => { packageKind = k; draw(); });
  if (!$("package-time").hidden) draw();
  // Cheaper cards for any of its cards
  const alts = await Promise.all(cards.map(altsOf));
  const rows = await Promise.all(cards.flatMap((c, i) => (alts[i]?.length ? [Promise.all(alts[i].map(cardInfo)).then(infos => el("li", {},
    el("small", { textContent: `For ${front(c)} (${cost(c)}): ` }),
    ...infos.flatMap((info, j) => [j ? ", " : "", el("button", { type: "button", className: "term", textContent: info.name,
      onclick: () => openCard(info.id, alts[i][j]) }), " ", el("small", { textContent: cost(alts[i][j]) })])))] : [])));
  if (!still() || !rows.length) return;
  $("package-alts-list").replaceChildren(...rows);
  $("package-alts").hidden = false;
}

// DECK_WORK (deck.js) done by deck-worker.js, off the page's own thread; here instead if the browser can't
let deckWorker, workId = 0;
const working = new Map(); // id -> [resolve, reject]
export async function workOut(work, shard, options) {
  try {
    deckWorker ??= Object.assign(new Worker(new URL("./deck-worker.js", import.meta.url), { type: "module" }), {
      onmessage: ({ data: { id, result, error } }) => {
        const [done, fail] = working.get(id);
        working.delete(id);
        if (error) fail(new Error(error)); else done(result);
      },
      onerror: () => { // it couldn't start
        for (const [, fail] of working.values()) fail(new Error("deck-worker.js didn't start"));
        working.clear();
        deckWorker = null;
      },
    });
    const id = ++workId, packed = packShard(shard);
    return await new Promise((done, fail) => {
      working.set(id, [done, fail]);
      deckWorker.postMessage({ id, work, shard: packed, options }, [packed.counts.buffer, packed.all.buffer]);
    });
  } catch (err) {
    console.warn("Working out builds or packages on the page:", err);
    return DECK_WORK[work](shard, options);
  }
}

// A commander's packages (findPackages'), strongest first, compared among decks of the same build, as tuned
// and with as many Game Changers (packageGroups): [{cards: card numbers, combos: how many combos have all of it}]
export async function commanderPackages(shard, { lands, builds, staples }) {
  return (await workOut("packages", shard, { lands, builds, gameChangers: new Set(index.game_changers ?? []),
    staples: new Set(staples.map(c => shard.position.get(c))) }))
    .map(p => p.cards.map(q => shard.cards[q]))
    .map(cards => ({ cards, combos: shard.combos.filter(c => cards.every(x => c.cards.includes(x))).length }));
}
// The positions in a shard (or lists file) of its lands
export const landsIn = shard => new Set(shard.cards.flatMap((c, p) => (index.columns.types[c] & (1 << index.types.indexOf("Land")) ? [p] : [])));

// Cheaper cards that do the same thing (prices/alts/<block>.json, from build_prices.py's
// alternatives()), under a card's prices in its details
const ALT_BLOCK = 256; // ALT_BLOCK in build_prices.py
const altBlocks = new Map();
// A card's cheaper alternatives (card numbers; undefined: none)
export async function altsOf(card) {
  const k = Math.floor(card / ALT_BLOCK);
  if (!altBlocks.has(k)) altBlocks.set(k, getJson(`prices/alts/${k}.json`).catch(() => ({}))); // none for that block: {}
  return (await altBlocks.get(k))[card % ALT_BLOCK];
}
