// Charts over time: prices, and months
import { el } from "./page.js";
import { dollars, wholeDollars, dayName } from "./prices.js";

const GAP_DAYS = 21; // longer stretches without prices are drawn dashed
// A stretch with no prices between two points: estimates run unbroken until one starts again after
// none; between ours (or ours and an estimate), more than GAP_DAYS apart
export const priceGap = (a, b) => (a[2] && b[2] ? !!b[3] : b[0] - a[0] > GAP_DAYS);

// A line chart of prices: points = [[day, cents]], one per day with a price. Lines across more than
// GAP_DAYS without prices are dashed. A crosshair and the day's price follow the pointer
const SVG = "http://www.w3.org/2000/svg";
export function svgEl(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text) node.textContent = text;
  return node;
}
function niceTicks(lo, hi, n) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  return ticks;
}
export function priceChart(box, points, label) {
  box.replaceChildren();
  if (points.length < 2) return;
  // Drawn at the size it's shown at, so its text is the page's size (the box must be showing)
  const W = Math.max(280, box.clientWidth || 640);
  const [H, L, R, T, B] = [Math.min(240, Math.round(W * 0.42)), 74, 14, 30, 26];
  const x0 = points[0][0], x1 = points.at(-1)[0];
  let lo = Math.min(...points.map(p => p[1])), hi = Math.max(...points.map(p => p[1]));
  const pad = Math.max((hi - lo) * 0.1, hi * 0.02, 1);
  lo = Math.max(0, lo - pad);
  hi += pad;
  const x = d => L + ((d - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const y = c => T + (1 - (c - lo) / (hi - lo)) * (H - T - B);
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${label}: ${dollars(points[0][1])} on ${dayName(x0)}, ${dollars(points.at(-1)[1])} on ${dayName(x1)}` });
  for (const c of niceTicks(lo, hi, 3)) {
    root.append(svgEl("line", { class: "grid", x1: L, x2: W - R, y1: y(c), y2: y(c) }),
      svgEl("text", { class: "tick", x: L - 8, y: y(c) + 4, "text-anchor": "end" }, wholeDollars(c)));
  }
  root.append(svgEl("text", { class: "tick", x: L, y: H - 6 }, dayName(x0)),
    svgEl("text", { class: "tick", x: W - R, y: H - 6, "text-anchor": "end" }, dayName(x1)));
  // Over more than a year and a half, each new year too, where it fits between the ends
  if (x1 - x0 > 540) {
    let shown = -Infinity; // where the last year's label went: one at most every 48px
    for (let year = new Date(Date.UTC(1993, 0, 1) + x0 * 864e5).getUTCFullYear() + 1; ; year++) {
      const d = (Date.UTC(year, 0, 1) - Date.UTC(1993, 0, 1)) / 864e5;
      if (x(d) > W - R - 110) break;
      if (x(d) - L < 110 || x(d) - shown < 48) continue;
      shown = x(d);
      root.append(svgEl("line", { class: "grid", x1: x(d), x2: x(d), y1: H - B, y2: H - B + 5 }),
        svgEl("text", { class: "tick", x: x(d), y: H - 6, "text-anchor": "middle" }, String(year)));
    }
  }
  // Each step is a line of ours, a lighter one to or from an estimate, or dashed across a gap
  const paths = { line: "", est: "", gap: "" };
  const dots = [];
  const xy = ([d, c]) => `${x(d).toFixed(1)},${y(c).toFixed(1)}`;
  points.forEach((p, k) => {
    const prev = points[k - 1], next = points[k + 1];
    if (prev) paths[priceGap(prev, p) ? "gap" : prev[2] || p[2] ? "est" : "line"] += `M${xy(prev)}L${xy(p)}`;
    // A day of ours with no other close by would be no line at all: a dot instead
    if (!p[2] && (!prev || priceGap(prev, p) || prev[2]) && (!next || priceGap(p, next) || next[2])) {
      dots.push(svgEl("circle", { class: "dot", cx: x(p[0]), cy: y(p[1]), r: 3 }));
    }
  });
  root.append(...Object.entries(paths).map(([cls, d]) => svgEl("path", { class: cls, d })), ...dots);
  const cross = svgEl("line", { class: "cross", y1: T - 6, y2: H - B, visibility: "hidden" });
  const dot = svgEl("circle", { class: "dot", r: 4.5, visibility: "hidden" });
  const tip = el("span", { className: "tip", hidden: true });
  root.append(cross, dot);
  root.addEventListener("pointermove", e => {
    const rect = root.getBoundingClientRect();
    const day = x0 + ((((e.clientX - rect.left) / rect.width) * W - L) / (W - L - R)) * (x1 - x0);
    let k = points.findIndex(p => p[0] >= day);
    if (k < 0) k = points.length - 1;
    else if (k > 0 && day - points[k - 1][0] < points[k][0] - day) k--;
    const [d, c, est] = points[k];
    for (const [node, attrs] of [[cross, { x1: x(d), x2: x(d) }], [dot, { cx: x(d), cy: y(c) }]]) {
      for (const [a, v] of Object.entries({ ...attrs, visibility: "visible" })) node.setAttribute(a, v);
    }
    tip.textContent = `${dayName(d)} · ${est ? "about " : ""}${c >= 100000 ? wholeDollars(c) : dollars(c)}`;
    tip.style.left = `${Math.min(88, Math.max(12, (x(d) / W) * 100))}%`;
    tip.hidden = false;
  });
  root.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  box.append(root, tip);
}

// A chart by month, in the price chart's look: rows = [{month: "YYYY-MM", ...}], one per month in order.
// value(row): its height (a share with percent, else a count), null for none; a line, or bars with bars.
// other(row): a second, grey line to compare with. few(row): drawn faded (too few decks to go on).
// tip(row): what pointing at the month says
export const monthName = month => new Date(`${month}-15`).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
export function monthChart(box, rows, { value, other = null, few = () => false, tip, label, percent: isShare = false, bars = false }) {
  box.replaceChildren();
  if (!rows.length) return;
  const W = Math.max(260, box.clientWidth || 640);
  const [H, L, R, T, B] = [Math.min(W < 520 ? 220 : 300, Math.max(170, Math.round(W * 0.45))), isShare ? 42 : 48, 10, 30, 26];
  const values = rows.map(value), others = rows.map(r => (other ? other(r) : null));
  const top = Math.max(...values, ...others, isShare ? 0.05 : 1); // nulls count as 0
  const ticks = niceTicks(0, top * 1.05, W < 420 ? 3 : 4);
  const hi = Math.max(top * 1.08, ticks.at(-1));
  const step = (W - L - R) / rows.length;
  const x = i => L + (i + 0.5) * step;
  const y = v => T + (1 - v / hi) * (H - T - B);
  const tick = v => (isShare ? `${+(v * 100).toFixed(1)}%` : v.toLocaleString());
  const root = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${label}, ${monthName(rows[0].month)} to ${monthName(rows.at(-1).month)}` });
  for (const v of ticks) {
    root.append(svgEl("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      svgEl("text", { class: "tick", x: L - 8, y: y(v) + 4, "text-anchor": "end" }, tick(v)));
  }
  // The first and last months, and each January between where it fits
  const ends = rows.length > 1 ? [[0, "start"], [rows.length - 1, "end"]] : [[0, "middle"]];
  for (const [i, anchor] of ends) {
    root.append(svgEl("text", { class: "tick", x: anchor === "start" ? L : anchor === "end" ? W - R : x(i), y: H - 6, "text-anchor": anchor }, monthName(rows[i].month)));
  }
  let shown = -Infinity;
  rows.forEach((r, i) => {
    if (!r.month.endsWith("-01") || x(i) - L < 80 || W - R - x(i) < 80 || x(i) - shown < 44) return;
    shown = x(i);
    root.append(svgEl("line", { class: "grid", x1: x(i), x2: x(i), y1: H - B, y2: H - B + 5 }),
      svgEl("text", { class: "tick", x: x(i), y: H - 6, "text-anchor": "middle" }, r.month.slice(0, 4)));
  });
  if (bars) {
    const width = Math.max(1, step - Math.min(2, step / 3));
    rows.forEach((r, i) => values[i] && root.append(svgEl("rect", { class: `bar${few(r) ? " faint" : ""}`,
      x: (x(i) - width / 2).toFixed(1), y: y(values[i]).toFixed(1), width: width.toFixed(1), height: (y(0) - y(values[i])).toFixed(1),
      rx: Math.min(2, width / 2) })));
  } else {
    // A step between months with a value: faded when either month has few decks; a month on its own: a dot
    const lineOf = (vs, cls, faintCls) => {
      const paths = { [cls]: "", [faintCls]: "" };
      const dots = [];
      const pt = i => `${x(i).toFixed(1)},${y(vs[i]).toFixed(1)}`;
      vs.forEach((v, i) => {
        if (v === null) return;
        if (i && vs[i - 1] !== null) paths[few(rows[i]) || few(rows[i - 1]) ? faintCls : cls] += `M${pt(i - 1)}L${pt(i)}`;
        else if (vs[i + 1] == null) dots.push(svgEl("circle", { class: `dot${few(rows[i]) ? " faint" : ""}`, cx: x(i), cy: y(v), r: 2.5 }));
      });
      return [...Object.entries(paths).map(([c, d]) => svgEl("path", { class: c, d })), ...dots];
    };
    if (other) root.append(...lineOf(others, "other", "other faint"));
    root.append(...lineOf(values, "line", "line faint"));
  }
  const cross = svgEl("line", { class: "cross", y1: T - 6, y2: H - B, visibility: "hidden" });
  const dot = svgEl("circle", { class: "dot", r: 4.5, visibility: "hidden" });
  const tipBox = el("span", { className: "tip", hidden: true });
  root.append(cross, dot);
  root.addEventListener("pointermove", e => {
    const rect = root.getBoundingClientRect();
    const i = Math.min(rows.length - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width * W - L) / step)));
    cross.setAttribute("x1", x(i));
    cross.setAttribute("x2", x(i));
    cross.setAttribute("visibility", "visible");
    if (values[i] !== null && !bars) {
      dot.setAttribute("cx", x(i));
      dot.setAttribute("cy", y(values[i]));
    }
    dot.setAttribute("visibility", values[i] !== null && !bars ? "visible" : "hidden");
    tipBox.textContent = tip(rows[i]);
    tipBox.hidden = false;
    // Kept inside the chart
    const half = tipBox.offsetWidth / 2, at = (x(i) / W) * rect.width;
    tipBox.style.left = `${Math.min(rect.width - half, Math.max(half, at))}px`;
  });
  root.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tipBox.hidden = true;
  });
  box.append(root, tipBox);
}
