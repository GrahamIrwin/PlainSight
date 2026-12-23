// Cards: their data and pictures, a gallery's tile, opening one's details
import { getJson, el, money } from "./page.js";

const CHUNK = 64; // cards per index/c/<chunk>.json (CHUNK in build_index.py)
// Other names cards are printed under ([[name, card]]); none if the file's missing
let aliasData;
export const getAliases = () => (aliasData ??= getJson("index/aliases.json").catch(() => []));

export const imageUrl = (id, face = "front") => `https://cards.scryfall.io/normal/${face}/${id[0]}/${id[1]}/${id}.jpg`;

export let index; // the search index (search.js: buildIndex): every card's columns and terms
export const setIndex = built => { index = built; };

// Card names and Scryfall ids come in chunks of CHUNK cards, fetched as results are shown
const chunks = new Map();
export async function cardInfo(card) {
  const k = Math.floor(card / CHUNK);
  if (!chunks.has(k)) {
    chunks.set(k, getJson(`index/c/${k}.json`).catch(err => {
      chunks.delete(k); // a failed fetch is tried again next time, not kept
      throw err;
    }));
  }
  const [name, id, back] = (await chunks.get(k))[card % CHUNK];
  return { name, id, back: !!back };
}

// Turns a card's image over to src: edge-on, the other face in, and back (the face loaded first, so
// it never turns to a blank). `rotate` rather than `transform`, which the hover lift is using
export async function turnOver(img, src) {
  const next = new Image();
  next.src = src;
  await next.decode().catch(() => {});
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    img.src = src;
    return;
  }
  const art = img.parentElement;
  await art.animate([{ rotate: "y 0deg" }, { rotate: "y 90deg" }], { duration: 140, easing: "ease-in" }).finished;
  img.src = src;
  art.animate([{ rotate: "y -90deg" }, { rotate: "y 0deg" }], { duration: 160, easing: "ease-out" });
}

// A double-faced card's tile, with a button over the top right of its art that turns it over
// (beside the tile, not in it: a button can't hold another)
export function withFlip(tile, img, { id, back }) {
  if (!back) return tile;
  let face = "front";
  const flip = el("button", { type: "button", className: "flip", ariaLabel: "Flip card", title: "Flip card", textContent: "↻" });
  flip.onclick = () => {
    face = face === "front" ? "back" : "front";
    turnOver(img, imageUrl(id, face));
    flip.ariaPressed = String(face === "back");
  };
  return el("div", { className: "flip-wrap" }, tile, flip);
}

// A card's image, loaded once near the screen, its placeholder shimmering only while on screen: a
// shimmer apiece on a page of tiles costs a phone a style update every frame, and offscreen ones
// aren't loading anyway
const onScreen = new IntersectionObserver(entries => {
  for (const e of entries) e.target.parentElement?.classList.toggle("near", e.isIntersecting);
});
export function cardImg(alt) {
  const img = el("img", { alt, loading: "lazy", decoding: "async" });
  img.onload = () => {
    img.classList.add("loaded");
    onScreen.unobserve(img);
  };
  onScreen.observe(img);
  return img;
}

// draw() now if el is showing, else the first time it shows (its section picked), the last asked
// for: a gallery in a hidden section doesn't look up or draw its cards until then
const waiting = new Map();
const showing = new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (!target.getClientRects().length || !waiting.has(target)) continue;
    const draw = waiting.get(target);
    waiting.delete(target);
    showing.unobserve(target);
    draw();
  }
});
export function whenShown(el, draw) {
  if (el.getClientRects().length) return draw();
  waiting.set(el, draw);
  showing.observe(el);
}

// Opens a card's details (card-dialog.js): fetched a few seconds in, so it's there by the first click, or on that click
const cardDialog = () => import("./card-dialog.js");
export const openCard = async (...card) => (await cardDialog()).showCardDetails(...card);
setTimeout(() => cardDialog().catch(() => {}), 3000); // failed: tried again on a click

// A card in a results gallery: image, name, price, a detail line and an optional bar (0 to 1)
// extra: a tone for the detail ("up" or "down"), faint (too little to go on), a note under it,
// a printing's own price (US cents) in place of the card's cheapest, and whether it's the foil
export function cardTile(card, info, detail, bar, i, { tone, faint, note, price: own, foil: isFoil } = {}) {
  const { name, id } = info;
  const price = own ?? index.columns.price[card];
  const img = cardImg(name);
  img.src = imageUrl(id);
  const tile = el("button", { className: "card", type: "button", onclick: () => openCard(id, card, isFoil) },
    el("span", { className: "card-art" + (isFoil ? " foil-shimmer" : "") }, img),
    el("span", { className: "card-name", textContent: name }),
    el("span", { className: "card-meta" },
      el("span", { textContent: price >= 0 ? money.formatUsd(price / 100) : "No price" }),
      el("span", { textContent: detail, className: [tone, faint && "faint"].filter(Boolean).join(" ") })));
  if (note) tile.append(el("span", { className: "card-note", textContent: note }));
  tile.title = name;
  if (bar != null) tile.append(el("span", { className: "match-bar" }, el("span", { style: `width:${bar * 100}%` })));
  tile.style.setProperty("--i", i);
  return withFlip(tile, img, info);
}
let columnsData; // index/columns.json, which the Prices page and the deck pages both use
export const getColumns = () => (columnsData ??= getJson("index/columns.json").catch(err => { columnsData = null; throw err; }));
export const openByNumber = card => cardInfo(card).then(info => openCard(info.id, card));
export const artCrop = id => `https://cards.scryfall.io/art_crop/front/${id[0]}/${id[1]}/${id}.jpg`;
