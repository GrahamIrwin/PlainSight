// Prices as pages show them, and the watchlist kept in this browser
import { getJson, money } from "./page.js";

// === Watchlist: printings to keep an eye on, kept in this browser, and shared as a link ===
// An entry: { card (its number), id (the printing's Scryfall id), finish ("usd" or "usd_foil"), set }
const WATCH_KEY = "watchlist";
export function readWatch() {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY)) ?? []; } catch { return []; }
}
export function writeWatch(list) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); } catch {}
}
export const watching = (list, id, finish) => list.findIndex(w => w.id === id && w.finish === finish);
export let onWatchChange = () => {}; // the Prices page redraws its list
export const setOnWatchChange = redraw => { onWatchChange = redraw; };

// === Prices (build_prices.py makes the data in prices/) ===
// A deck's worth: its cards at their cheapest printings now, against 30 days and a year ago, and
// the cards that moved most in 30 days (prices/cards.json)
let cardPrices;
export const getCardPrices = () => (cardPrices ??= getJson("prices/cards.json").catch(err => { cardPrices = null; throw err; }));
export const windowName = w => (w === 365 ? "a year" : `${w} days`);

export const PRICE_WINDOWS = [7, 30, 90, 365]; // WINDOWS in build_prices.py
export const FINISHES = ["", "foil", "etched"];
export const dollars = cents => money.formatUsd(cents / 100);
export const wholeDollars = cents => (cents >= 10000 ? money.formatUsdWhole(cents / 100) : dollars(cents));
export const dayName = day => new Date(Date.UTC(1993, 0, 1) + day * 864e5)
  .toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// "+38%", "−4.5%": a change in price, to a tenth of a percent when it's under 10%
export function priceChange(now, was) {
  const x = (now / was - 1) * 100;
  const digits = Math.abs(x) < 9.95 ? 1 : 0;
  return (x > 0 ? "+" : x < 0 ? "−" : "")
    + Math.abs(x).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) + "%";
}
let priceDays; // prices/days.json: the days with prices
export const getPriceDays = () => (priceDays ??= getJson("prices/days.json"));
// Estimated prices, [days since the point before, change in cents (null: none until the next point),
// ...] (build_prices.py's daily()), flat between points, as [[day, cents, true, starts after none]]
export function estimated(points = []) {
  const out = [];
  let d = 0, c = 0, on = false;
  for (let k = 0; k < points.length; k += 2) {
    d += points[k];
    if (on && points[k] > 1) out.push([d - 1, c, true]);
    const starts = !on;
    on = points[k + 1] !== null;
    if (on) out.push([d, (c += points[k + 1]), true, starts]);
  }
  return out;
}
// A series' price on each day with prices: series = [[day, cents or null]], where it changed
export function onDays(series, days) {
  const out = [];
  let k = 0, c = null;
  for (const d of days) {
    while (k < series.length && series[k][0] <= d) c = series[k++][1];
    if (c !== null) out.push([d, c]);
  }
  return out;
}

// A price tag, the same on every tab: the price now, its change since `was` (green up, red down),
// and under it the printing (set, foil) and what it cost then, saying when ("$80.96 30 days ago")
export function priceTag(now, was, when, printing = []) {
  const has = was > 0;
  return {
    price: now, detail: has ? priceChange(now, was) : "", tone: has && now > was ? "up" : has && now < was ? "down" : "",
    note: [...printing, has && `${dollars(was)} ${when}`].filter(Boolean).join(" · "),
  };
}
