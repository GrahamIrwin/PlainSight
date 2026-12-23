// Similar decks and card recommendations for a pasted decklist. Pure functions, tested by
// deck.test.mjs (node --test). The deck data is built by build_decks.py.

// === Decklist parsing ===
// Accepts what deck sites export: "1 Sol Ring", "1x Sol Ring (CMM) 400 *F*",
// "Commander"/"Deck"/"Sideboard" section headers (Arena, Moxfield), and Archidekt's
// "1x Atraxa, Praetors' Voice (2x2) 190 [Commander{top}]" categories.
const SECTION = /^(?:\/\/\s*)?(commanders?|deck|main(?:board)?|sideboard|maybeboard|considering|companion|tokens?)\s*:?\s*(?:\(\d+\))?$/i;
// Groups: copies, name, set code, collector number, markers (*F* foil, *E* etched, *CMDR*), category
const LINE = /^(?:(\d+)\s*x?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([^\s*\[^]\S*))?)?((?:\s+\*[A-Z]+\*)*)(?:\s+\[([^\]]*)\])?(?:\s+\^[^^]*\^)?\s*$/;
const OUT_OF_DECK = /^(sideboard|maybeboard|considering|tokens?)$/i;

const fold = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’`]/g, "'").trim();

// === Cards in addresses ===
// Links name cards ("kinnan-bonder-prodigy") rather than number them: a card's number is its place by popularity,
// which every deploy works out again, so in six weeks nearly every commander's number had changed and a link
// with one opened another card. A name stays put. Older links' numbers are still read, as they were.

// A card's name for an address: its front face, lowercase, accents dropped, words joined by "-"
export const slugOf = name => fold(name.split(" // ")[0]).replace(/æ/g, "ae").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// {slug: card number} for every name (names: by card number, most played first, so of two cards that share a
// name, the more played wins, as nameLookup has it)
export function slugTable(names) {
  const slugs = new Map();
  names.forEach((name, card) => {
    const slug = name && slugOf(name);
    if (slug && !slugs.has(slug)) slugs.set(slug, card);
  });
  return slugs;
}

// slugTable's lookup without the table: {get(slug)}, the same card for every slug, found by looking through the
// names in order until one has it (a page reads one or two, of cards near the top), the whole table built only
// once a few are looked up
export function slugFinder(names) {
  let table = null;
  const found = new Map();
  return {
    get(slug) {
      if (!slug || typeof slug !== "string") return undefined;
      if (table) return table.get(slug);
      if (found.has(slug)) return found.get(slug);
      if (found.size >= 3) return (table = slugTable(names)).get(slug);
      let card;
      for (let c = 0; c < names.length; c++) {
        if (names[c] && slugOf(names[c]) === slug) { card = c; break; }
      }
      found.set(slug, card);
      return card;
    },
  };
}

// A card as an address has it: its slug, or (from an older link) its number. null: no such card
export const cardFromParam = (text, slugs) => (/^\d+$/.test(text ?? "") ? Number(text) : slugs.get(text) ?? null);

// A commander's file name (card numbers joined by "-") as an address writes it: its cards' slugs joined by "_"
// ("thrasios-triton-hero_tymna-the-weaver"), and back again (or an older link's numbers). null: no such cards
export const keyParam = (key, names) => key.split("-").map(c => slugOf(names[c])).join("_");
export function keyFromParam(text, slugs) {
  if (/^\d+(-\d+)?$/.test(text ?? "")) return text;
  const cards = (text ?? "").split("_").map(slug => slugs.get(slug));
  return !cards.length || cards.includes(undefined) ? null : cards.sort((a, b) => a - b).join("-");
}

// names: every card name, by card number (index/names.json). Double-faced cards can be
// written with just their front face ("Delver of Secrets"), and a card by another name it's
// printed under (aliases: [[name, card]], index/aliases.json: Glittering Caves of Aglarond)
export function nameLookup(names, aliases = []) {
  const lookup = new Map();
  names.forEach((name, card) => {
    for (const n of [name, name.split(" // ")[0]]) if (!lookup.has(fold(n))) lookup.set(fold(n), card);
  });
  for (const [name, card] of aliases) if (!lookup.has(fold(name))) lookup.set(fold(name), card);
  return lookup;
}

// Returns { cards: Set of card numbers, commanders: [card numbers], possible: [card numbers], unknown: [lines],
// printings: Map of card number -> { set, number, finish (0 nonfoil, 1 foil, 2 etched) } for lines that name one,
// copies: Map of card number -> how many the deck has (marked commanders and the sideboard left out) }.
// A commander is marked (*CMDR*, an Archidekt [Commander] category or a Commander section), wherever
// it is, a sideboard included. With none marked, `possible` are the cards at the bottom that may be
// the commanders (findSimilar takes them if they are): Moxfield's MTGO export puts them in the
// sideboard, plain text after a blank line, 1 or 2 of them
export function parseDecklist(text, lookup) {
  const cards = new Set();
  const commanders = [];
  const unknown = [];
  const sideboard = [];
  const printings = new Map();
  const copies = new Map();
  let group = []; // the cards since the last blank line or section header
  let groups = 0; // groups of cards before it
  let section = "deck";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (group.length) groups++;
      group = [];
      continue;
    }
    if (line.startsWith("#")) continue;
    const header = line.match(SECTION);
    if (header) {
      section = header[1].toLowerCase();
      if (group.length) groups++;
      group = [];
      continue;
    }
    const m = line.match(LINE);
    const tags = (m?.[6] ?? "").toLowerCase();
    const name = m?.[2].replace(/\s+\*CMDR\*$/i, "");
    const card = name && lookup.get(fold(name));
    if (card === undefined) {
      unknown.push(line);
      continue;
    }
    if (m[3] && m[4] && !printings.has(card)) {
      printings.set(card, { set: m[3].toLowerCase(), number: m[4], finish: /\*E\*/.test(m[5]) ? 2 : /\*F\*/.test(m[5]) ? 1 : 0 });
    }
    const category = tags.split(/[,{]/)[0].trim();
    if (section.startsWith("commander") || /\*cmdr\*/i.test(line) || category === "commander") {
      if (!commanders.includes(card)) commanders.push(card);
      cards.add(card);
      continue;
    }
    if (OUT_OF_DECK.test(section) || /^(sideboard|maybeboard|considering)$/.test(category)) {
      if (section === "sideboard" || category === "sideboard") sideboard.push(card);
      continue;
    }
    cards.add(card);
    copies.set(card, (copies.get(card) ?? 0) + Number(m[1] ?? 1));
    group.push(card);
  }
  const fewAtTheEnd = list => list.length >= 1 && list.length <= 2;
  const possible = commanders.length ? []
    : fewAtTheEnd(sideboard) ? sideboard
    : groups && fewAtTheEnd(group) ? group : [];
  return { cards, commanders, possible, unknown, printings, copies };
}

// === Similar decks ===
// A commander's file (see build_decks.py): cards = card numbers, most played first;
// decks = [id (Archidekt's number or Moxfield's string), name, updated, gaps between positions in
// `cards`, made (date, "" if unknown)]; tags = [tag, gaps between positions];
// price (US cents), bracket and themes: what a typical deck costs, its bracket, what they're known for
export function decodeShard(shard) {
  const decks = shard.decks.map(([id, name, updated, gaps, made = "", bracket = 0]) => {
    const cards = new Int32Array(gaps.length);
    let p = 0;
    gaps.forEach((gap, i) => (cards[i] = p += gap));
    return { id, name, updated, cards, made, bracket };
  });
  // How many decks play each card, and its weight: cards every deck plays (Sol Ring) say little
  // about a deck, rare ones say a lot (IDF)
  const plays = new Int32Array(shard.cards.length);
  for (const d of decks) for (const p of d.cards) plays[p]++;
  const weight = Float64Array.from(plays, n => Math.log(decks.length / Math.max(n, 1)) ** 2);
  const position = new Map(shard.cards.map((card, p) => [card, p]));
  const tags = (shard.tags ?? []).map(([name, gaps]) => {
    let p = 0;
    return { name, positions: gaps.map(gap => (p += gap)) };
  });
  let q = 0;
  const precon = new Set((shard.precon ?? []).map(gap => (q += gap)));
  const combos = (shard.combos ?? []).map(([id, cards, needs, makes, how = ["", "", "", ""]]) =>
    ({ id, cards, needs, makes, how: { mana: how[0], easy: how[1], notable: how[2], steps: how[3] } }));
  return { cards: shard.cards, decks, plays, weight, position, tags, precon, combos, signature: shard.signature,
    price: shard.price ?? -1, bracket: shard.bracket ?? 0, themes: shard.themes ?? [], results: shard.results ?? 0,
    months: shard.months ?? null, // ["YYYY-MM" first month, [decks made each month]] over all its decks, or null
    alike: shard.alike ?? [] }; // [[file name, % alike, [cards both play that count most]]], most alike first
}

// Cosine similarity between the pasted deck and every deck in the file, over the cards they
// play, weighted by rarity. deckCards: card numbers (commanders and basic lands left out).
// Returns [{deck, similarity, shared}], most similar first.
export function similarDecks(shard, deckCards) {
  const { decks, weight, position } = shard;
  const unseen = Math.log(decks.length) ** 2; // a card no deck here plays
  const mine = new Set();
  let norm = 0;
  for (const card of deckCards) {
    const p = position.get(card);
    if (p === undefined) norm += unseen;
    else if (!mine.has(p)) { mine.add(p); norm += weight[p]; }
  }
  return decks.map(deck => {
    let dot = 0, theirs = 0, shared = 0;
    for (const p of deck.cards) {
      theirs += weight[p];
      if (mine.has(p)) { dot += weight[p]; shared++; }
    }
    return { deck, similarity: dot ? dot / Math.sqrt(norm * theirs) : 0, shared };
  }).sort((a, b) => b.similarity - a.similarity || b.shared - a.shared);
}

// Near-copies (a precon with a few changes, "Copy of …") fold into the first deck like them,
// so the list isn't the same deck twenty times. Returns [{...result, copies}].
const COPY = 0.9; // share of cards in common (Jaccard)
export function foldCopies(results, limit) {
  const shown = [];
  for (const r of results) {
    if (shown.length >= limit) break;
    const set = new Set(r.deck.cards);
    const like = shown.find(s => {
      const both = s.deck.cards.reduce((n, p) => n + set.has(p), 0);
      return both / (set.size + s.deck.cards.length - both) >= COPY;
    });
    if (like) like.copies++;
    else shown.push({ ...r, copies: 0 });
  }
  return shown;
}

// === Recommendations ===
// The decks at least NEIGHBORS.ratio as similar as the most similar one vote for cards, by
// similarity: never fewer than NEIGHBORS.min, nor more than NEIGHBORS.max. A card's score is its
// share of the votes minus part of how often any deck with this commander plays it, so the list
// is what decks like yours play more than usual, not just staples.
// Tuned by hiding 10 cards of real decks and recommending them back (tune_recommend.mjs)
const NEIGHBORS = { ratio: 0.3, min: 10, max: 100 };
export const STAPLE_DISCOUNT = 0.5;
export function recommend(shard, similar, deckCards, { neighbors = NEIGHBORS, discount = STAPLE_DISCOUNT } = {}) {
  const cut = neighbors.ratio * (similar[0]?.similarity ?? 0);
  const top = similar.filter((r, i) => r.similarity > 0 && i < neighbors.max && (i < neighbors.min || r.similarity >= cut));
  const total = top.reduce((s, r) => s + r.similarity, 0) || 1;
  const share = new Float64Array(shard.cards.length);
  const decks = new Int32Array(shard.cards.length); // how many of them play it, for display
  for (const r of top) {
    for (const p of r.deck.cards) {
      share[p] += r.similarity / total;
      decks[p]++;
    }
  }
  const mine = new Set(deckCards);
  const adds = [];
  shard.cards.forEach((card, p) => {
    if (!mine.has(card) && share[p] > 0) {
      adds.push({ card, share: share[p], decks: decks[p], score: share[p] - discount * shard.plays[p] / shard.decks.length });
    }
  });
  adds.sort((a, b) => b.score - a.score);
  // Cuts: your cards that decks like yours rarely play
  const cuts = [...mine].map(card => ({ card, share: shard.position.has(card) ? share[shard.position.get(card)] : 0 }))
    .sort((a, b) => a.share - b.share);
  return { adds, cuts, neighbors: top.length };
}

// === Upgrading on a budget ===
// The cards to add (recommend's adds) worth the most together for the money: at most `most` of them, their
// prices (priceOf(card), negative: none known) adding up to at most total. "Worth" is recommend's score, so the
// best set isn't just the cheapest cards, nor the first few that fit. Best first
export const MAX_SWAPS = 15;
export function spendOn(adds, priceOf, total, most = MAX_SWAPS) {
  const STEPS = 1000; // the money, in steps: prices round up to one, so the sum never goes over
  const cards = adds.filter(a => a.score > 0 && priceOf(a.card) >= 0 && priceOf(a.card) <= total);
  const cost = cards.map(a => (total ? Math.ceil(priceOf(a.card) / total * STEPS - 1e-9) : 0));
  const width = STEPS + 1;
  // best[k * width + s]: the most worth of k cards costing s steps or less; took: whether card i is one of them
  const best = new Float64Array((most + 1) * width), took = cards.map(() => new Uint8Array((most + 1) * width));
  cards.forEach((a, i) => {
    for (let k = most; k > 0; k--) for (let s = STEPS; s >= cost[i]; s--) {
      const worth = best[(k - 1) * width + s - cost[i]] + a.score;
      if (worth > best[k * width + s]) {
        best[k * width + s] = worth;
        took[i][k * width + s] = 1;
      }
    }
  });
  const picked = new Set();
  for (let i = cards.length - 1, k = most, s = STEPS; i >= 0 && k > 0; i--) {
    if (!took[i][k * width + s]) continue;
    picked.add(cards[i]);
    k--;
    s -= cost[i];
  }
  // What rounding up left over
  let rest = total - [...picked].reduce((sum, a) => sum + priceOf(a.card), 0);
  for (const a of cards) {
    if (picked.size >= most || picked.has(a) || priceOf(a.card) > rest) continue;
    picked.add(a);
    rest -= priceOf(a.card);
  }
  return cards.filter(a => picked.has(a));
}

// For each card to add, one of your cards (cuts: recommend's) to take out for it: the one
// the most of the similar decks playing the add leave out, at least half of them; of those left out as often, one of
// the same type (kindOf(card)) first, then the one the fewest of all the commander's decks play. A land only makes room for a land, and each of your
// cards for one add. Returns Map add -> {card, without, of}: "without" of the "of" decks with the add don't play it
export function pairCuts(shard, decks, adds, cuts, kindOf) {
  const sets = decks.map(d => new Set(d.cards));
  const plays = card => shard.plays[shard.position.get(card)] ?? 0;
  const left = new Set(cuts.map(c => c.card).sort((a, b) => plays(a) - plays(b)));
  const pairs = new Map();
  for (const add of adds) {
    const having = sets.filter(s => s.has(shard.position.get(add)));
    let best = null;
    for (const card of left) {
      if ((kindOf(card) === "Land") !== (kindOf(add) === "Land")) continue;
      const p = shard.position.get(card);
      const without = having.reduce((k, s) => k + !s.has(p), 0), same = kindOf(card) === kindOf(add);
      if (without * 2 < having.length || !without) continue;
      if (!best || without > best.without || (without === best.without && same && !best.same)) best = { card, without, same };
    }
    if (!best) continue;
    left.delete(best.card);
    pairs.set(add, { card: best.card, without: best.without, of: having.length });
  }
  return pairs;
}

// === Builds: a commander's decks, grouped by the cards they share ===
// Spherical k-means over the decks' cards, each weighted by how rare it is among them (IDF),
// starting from a build per DECKS_PER_BUILD decks (up to MAX_BUILDS): one with under MIN_BUILD of
// the decks is dropped, and of two whose typical decks are ALIKE, one is dropped, its decks going
// to the build nearest them. ignore: positions in shard.cards to leave out (lands, which say more
// about a deck's budget than its plan).
// Returns [[deck numbers in shard.decks]], biggest build first, or [] for a single build.
export const MAX_BUILDS = 6;
export const DECKS_PER_BUILD = 50;
export const MIN_BUILD = 0.08;
export const ALIKE = 0.75; // cosine similarity of two builds' centers
export function findBuilds(shard, { ignore = new Set(), seed = 1 } = {}) {
  const { decks, plays } = shard;
  const n = decks.length;
  const k = Math.min(MAX_BUILDS, Math.floor(n / DECKS_PER_BUILD));
  if (k < 2) return [];
  // Cards a few decks play are noise here; cards every deck plays weigh nothing anyway
  const rare = Math.max(2, 0.02 * n);
  const idf = Float64Array.from(plays, (c, p) => (c >= rare && !ignore.has(p) ? Math.log(n / c) : 0));
  const norm = decks.map(d => Math.sqrt(d.cards.reduce((s, p) => s + idf[p] ** 2, 0)) || 1);
  // Run millions of times for a big commander, so a plain loop (same sum, same order as a reduce)
  const sim = (d, c) => {
    const cards = decks[d].cards;
    let s = 0;
    for (let j = 0; j < cards.length; j++) s += idf[cards[j]] * c[cards[j]];
    return s / norm[d];
  };
  const center = members => {
    const c = new Float64Array(plays.length);
    for (const d of members) for (const p of decks[d].cards) c[p] += idf[p] / norm[d];
    const len = Math.hypot(...c) || 1;
    return c.map(x => x / len);
  };
  const random = mulberry32(seed);

  // k-means++: each next center is a deck far from the ones chosen so far
  let centers = [center([Math.floor(random() * n)])];
  while (centers.length < k) {
    const far = decks.map((_, d) => (1 - Math.max(...centers.map(c => sim(d, c)))) ** 2);
    let r = random() * far.reduce((a, b) => a + b, 0);
    centers.push(center([far.findIndex(f => (r -= f) <= 0)]));
  }
  let groups;
  const settle = () => {
    for (let round = 0; round < 30; round++) {
      const next = centers.map(() => []);
      decks.forEach((_, d) => { // to the nearest center, the first on a tie
        let best = 0, most = -Infinity;
        centers.forEach((c, i) => {
          const s = sim(d, c);
          if (s > most) [best, most] = [i, s];
        });
        next[best].push(d);
      });
      const same = groups && next.every((g, i) => g.length === groups[i].length && g.every((d, j) => d === groups[i][j]));
      groups = next;
      if (same) break;
      centers = groups.map((g, i) => (g.length ? center(g) : centers[i]));
    }
  };
  settle();
  for (;;) {
    const smallest = groups.reduce((s, g, i) => (g.length < groups[s].length ? i : s), 0);
    let drop = groups[smallest].length < MIN_BUILD * n ? smallest : -1;
    for (let i = 0; drop < 0 && i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        if (centers[i].reduce((s, x, p) => s + x * centers[j][p], 0) > ALIKE) {
          drop = groups[i].length < groups[j].length ? i : j;
          break;
        }
      }
    }
    if (drop < 0 || centers.length === 1) break;
    centers.splice(drop, 1);
    groups = null;
    settle();
  }
  return centers.length > 1 ? groups.sort((a, b) => b.length - a.length) : [];
}

function mulberry32(seed) { // a small seeded random number generator, so builds don't change between visits
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// How many of these decks (numbers in shard.decks) play each card, by position in shard.cards
export function playCounts(shard, members) {
  const counts = new Int32Array(shard.cards.length);
  for (const d of members) for (const p of shard.decks[d].cards) counts[p]++;
  return counts;
}

// The cards a group of decks plays far more often than all this commander's decks do
// (positions in shard.cards, most distinctive first)
export function distinctive(shard, members, { n = 12, ignore = new Set() } = {}) {
  const counts = playCounts(shard, members);
  const lift = p => counts[p] / members.length - shard.plays[p] / shard.decks.length;
  return [...counts.keys()].filter(p => counts[p] && !ignore.has(p)).sort((a, b) => lift(b) - lift(a)).slice(0, n);
}

// An average deck: the spells these decks play most, as many as they play on average, and the
// same for lands (positions in shard.cards; lands: a Set of positions). Basic lands aren't in
// the deck files, so they're left to fill the rest. Returns { spells, lands }.
export function averageDeck(shard, members, lands) {
  const counts = playCounts(shard, members);
  const landCount = members.reduce((s, d) => s + shard.decks[d].cards.reduce((k, p) => k + lands.has(p), 0), 0);
  const cardCount = members.reduce((s, d) => s + shard.decks[d].cards.length, 0);
  const most = isLand => [...counts.keys()].filter(p => counts[p] && lands.has(p) === isLand)
    .sort((a, b) => counts[b] - counts[a] || a - b);
  return {
    spells: most(false).slice(0, Math.round((cardCount - landCount) / members.length)),
    lands: most(true).slice(0, Math.round(landCount / members.length)),
  };
}

// === Lands: how many a deck wants ===
// Frank Karsten's formula for 99-card decks: 31.42 + 3.13 × the average mana value of the cards that
// aren't lands, less 0.28 of a land for each ramp or card draw spell costing 2 or less. Fast mana (ramp
// costing 0 or 1, rituals aside) counts as 3/4 of a land here, and a spell with a land on its back as
// half of one: over 142,000 public decks, at Karsten's 0.28 cEDH decks played 5 lands under the formula
// and casual ones 2; at 3/4 every bracket is about as far under it.
export const LAND_BASE = 31.42, PER_MANA_VALUE = 3.13, CHEAP_SPELL = 0.28, FAST_MANA = 0.75, SPELL_LAND = 0.5;
// The Scryfall Tagger tags deck-page.js reads for about(): ramp, rituals, card draw, and removal that gives its
// target's controller a land (Path to Exile), which is tagged ramp too but isn't ours
export const LAND_TAGS = ["tag:ramp", "tag:ritual", "tag:card-advantage", "tag:cantrip", "tag:donate-rampant-growth"];
// copies: Map card -> copies, of the deck but its commanders. about(card): {land (its front is one),
// spellLand (a spell with a land on its back), cmc, ramp, ritual, draw}. Returns { lands, cards, spells,
// mv, curve: [cards that aren't lands at mana value 0, 1, ... 7 or more], rows: [{key, amount, n, cards}],
// total, suggested }: rows add up to total, cards most costly first
export function landAdvice(copies, about) {
  let lands = 0, cards = 0, spells = 0, mana = 0;
  const groups = { curve: [], fast: [], cheap: [], spellLands: [] };
  const curve = new Array(8).fill(0);
  const count = list => list.reduce((s, c) => s + copies.get(c), 0);
  for (const [card, n] of copies) {
    const c = about(card);
    cards += n;
    if (c.land) { lands += n; continue; }
    spells += n;
    mana += n * c.cmc;
    curve[Math.min(7, Math.floor(c.cmc))] += n;
    groups.curve.push(card);
    const group = c.spellLand ? "spellLands" : c.cmc > 2 ? null
      : c.ramp && !c.ritual && c.cmc <= 1 ? "fast" : c.ramp || c.draw ? "cheap" : null;
    if (group) groups[group].push(card);
  }
  const mv = spells ? mana / spells : 0;
  const byCost = list => list.sort((a, b) => about(b).cmc - about(a).cmc || a - b);
  const rows = [
    { key: "base", amount: LAND_BASE, n: 0, cards: [] },
    { key: "curve", amount: PER_MANA_VALUE * mv, n: spells, cards: byCost(groups.curve) },
    ...[["fast", FAST_MANA], ["cheap", CHEAP_SPELL], ["spellLands", SPELL_LAND]].map(([key, each]) =>
      ({ key, amount: -each * count(groups[key]), n: count(groups[key]), cards: byCost(groups[key]) })),
  ];
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return { lands, cards, spells, mv, curve, rows, total, suggested: Math.round(total) };
}

// === Brackets: which of the Commander Brackets a deck's cards allow ===
// The brackets as Wizards' update of 2026-12-14 has them (1 and 2 differ only in a deck's intent, not its
// cards; the old 4 and 5 are 5 now), and its Game Changers that are permanent fast mana, which 3 allows none
// of and 4 three of (as names: Scryfall's list of Game Changers doesn't say which they are)
export const BRACKET_NAMES = ["", "Exhibition", "Battlecruiser", "Clash", "High-Power", "Unlimited"];
export const FAST_MANA_CHANGERS = ["Ancient Tomb", "Chrome Mox", "Gaea's Cradle", "Gemstone Caverns", "Grim Monolith", "Lion's Eye Diamond",
  "Mana Vault", "Mishra's Workshop", "Mox Amber", "Mox Diamond", "Mox Opal", "Serra's Sanctum"];
export const BRACKET_LIMITS = { clash: 3, highPower: 6, highPowerFastMana: 3 };
// cards: the deck's card numbers, its commanders among them. Sets of card numbers: gameChangers (Scryfall's list),
// fastMana (those of them in FAST_MANA_CHANGERS), landDenial and extraTurns (Scryfall Tagger's mass-land-denial and
// extra-turn), tutors (its tutor tag: no bracket limits them, shown for context); combos: Commander Spellbook's
// ({cards, needs}, a commander file's), of which the two-card ones are those of two cards needing nothing else.
// Returns { least: the lowest bracket its cards allow (2: 1 or 2, by intent), rules: [{key, cards (or combos), least,
// fast (the Game Changers' fast mana)}] }: mass land denial only in 5, more than one extra turn and two-card combos
// from 4, Game Changers none to 2, 3 (none fast mana) to 3, 6 (3 fast mana) to 4, any to 5
export function bracketCheck(cards, { gameChangers, fastMana, landDenial, extraTurns, tutors, combos }) {
  const inDeck = new Set(cards);
  const of = set => [...inDeck].filter(c => set.has(c)).sort((a, b) => a - b);
  const gc = of(gameChangers), fast = gc.filter(c => fastMana.has(c));
  const twoCard = combos.filter(c => c.cards.length === 2 && !c.needs.length && c.cards.every(x => inDeck.has(x)));
  const mld = of(landDenial), turns = of(extraTurns);
  const { clash, highPower, highPowerFastMana } = BRACKET_LIMITS;
  const rules = [
    { key: "gameChangers", cards: gc, fast,
      least: !gc.length ? 2 : gc.length <= clash && !fast.length ? 3 : gc.length <= highPower && fast.length <= highPowerFastMana ? 4 : 5 },
    { key: "combos", combos: twoCard, least: twoCard.length ? 4 : 2 },
    { key: "landDenial", cards: mld, least: mld.length ? 5 : 2 },
    { key: "extraTurns", cards: turns, least: turns.length > 1 ? 4 : 2 },
    { key: "tutors", cards: of(tutors), least: 2 },
  ];
  return { least: Math.max(...rules.map(r => r.least)), rules };
}

// The brackets their builders gave decks ({bracket: 0 for none}): [[bracket, decks]] for 1 to 5, and how many gave one
export function givenBrackets(decks) {
  const counts = [0, 0, 0, 0, 0, 0];
  for (const d of decks) if (d.bracket >= 1 && d.bracket <= 5) counts[d.bracket]++;
  return { counts: counts.map((k, b) => [b, k]).slice(1), given: counts.reduce((s, k) => s + k, 0) };
}

// How many lands these decks (a shard's) play, the middle one: their cards leave out basic lands and
// commanders, so it's 100 less the commanders and the cards that aren't lands (isLand(card): its front
// is one). Returns { median, decks }
export function medianLands(shard, decks, leaders, isLand) {
  const spell = shard.cards.map(c => !isLand(c));
  const counts = decks.map(d => 100 - leaders - d.cards.reduce((k, p) => k + spell[p], 0)).sort((a, b) => a - b);
  const mid = counts.length >> 1;
  return { median: counts.length % 2 ? counts[mid] : (counts[mid - 1] + counts[mid]) / 2, decks: counts.length };
}

// The cards two groups of decks play most differently (decks that missed the top cut and decks that
// made it): a and b are {plays: Map card -> decks playing it, decks: how many}. Cards at least `least`
// of either group plays, and `only` lets through, n each way. Returns { more, less }: [{card, a, b,
// aDecks, bDecks, evidence}] (a, b: shares; evidence: how many standard errors apart they are, so
// under 2 could well be chance), the ones b plays more, by the most more first, and the ones it plays
// less, by the most less first
export function playedDifferently(a, b, { least = 0.15, n = 6, only = () => true } = {}) {
  const rows = [...new Set([...a.plays.keys(), ...b.plays.keys()])].filter(only).map(card => {
    const aDecks = a.plays.get(card) ?? 0, bDecks = b.plays.get(card) ?? 0;
    const p = (aDecks + bDecks) / (a.decks + b.decks);
    const se = Math.sqrt(p * (1 - p) * (1 / a.decks + 1 / b.decks));
    const row = { card, aDecks, bDecks, a: aDecks / a.decks, b: bDecks / b.decks };
    return { ...row, evidence: se ? (row.b - row.a) / se : 0 };
  }).filter(r => Math.max(r.a, r.b) >= least);
  const by = sign => rows.filter(r => sign * (r.b - r.a) > 0).sort((x, y) => sign * ((y.b - y.a) - (x.b - x.a)) || x.card - y.card);
  return { more: by(1).slice(0, n), less: by(-1).slice(0, n) };
}

// The Scryfall Tagger tags (shard.tags) whose cards these decks play the most more of than all
// this commander's decks do, per deck, relative to how many they play anyway. A tag mostly on
// the same cards as a better one ("tutor" after "tutor-to") is skipped. Returns tag names.
export function buildTags(shard, members, n = 3) {
  const counts = playCounts(shard, members);
  const scored = shard.tags.map(tag => {
    let here = 0, all = 0;
    for (const p of tag.positions) { here += counts[p]; all += shard.plays[p]; }
    here /= members.length;
    all /= shard.decks.length;
    return { ...tag, more: here - all, score: (here - all) / Math.sqrt(all + 1) };
  }).filter(t => t.more >= 0.5).sort((a, b) => b.score - a.score);
  const picked = [];
  for (const t of scored) {
    if (picked.length >= n) break;
    const mine = new Set(t.positions);
    const alike = picked.some(p => {
      const both = p.positions.reduce((k, x) => k + mine.has(x), 0);
      return both / (mine.size + p.positions.length - both) >= 0.5;
    });
    if (!alike) picked.push(t);
  }
  return picked.map(t => t.name);
}

// Packages: a few different cards these decks play together far more often than chance would have
// it (Displacer Kitten and Teferi; Intuition and Sevinne's Reclamation), by the phi correlation of
// each pair's plays within groups of alike decks (see packageGroups). A package grows from its
// strongest pair, adding the card whose weakest link to the cards already in is strongest, while that
// link is at least PHI, so a chain A–B–C doesn't join A and C.
// Left out: staples played together (Force of Will and Force of Negation; Rhystic Study and Mystic
// Remora), every card in staples (a Set of positions); a package most of whose pairs are in packages
// found before (a card can be in more than one); and one mostly of the commander's precon
// (shard.precon: decks barely changed from it). Lands (a Set of positions) can join a package but not start one, or
// the duals would be one. Cards most decks play (Sol Ring) or few do are left out.
// Returns [{ cards: positions in shard.cards, decks: how many play them all }], strongest first.
export const PHI = 0.3, MAX_PACKAGE = 8;
export function findPackages(shard, { lands = new Set(), staples = new Set(), phi = PHI, max = MAX_PACKAGE, groups } = {}) {
  const { decks, plays } = shard;
  const n = decks.length;
  const least = Math.max(5, 0.03 * n);
  const picked = [...plays.keys()].filter(p => plays[p] >= least && plays[p] <= 0.8 * n);
  const m = picked.length;
  const index = new Int32Array(plays.length).fill(-1);
  picked.forEach((p, i) => (index[p] = i));
  const both = new Int32Array(m * m);
  for (const d of decks) {
    const mine = [];
    for (const p of d.cards) if (index[p] >= 0) mine.push(index[p]);
    for (const a of mine) for (const b of mine) if (a < b) both[a * m + b]++;
  }
  // With groups (a group number per deck), the correlation is within groups, pooled: cards a
  // group plays a lot of (cEDH staples) don't link just by being in the same group
  const g = groups ?? decks.map(() => 0);
  const G = Math.max(...g) + 1;
  const size = new Int32Array(G), per = new Int32Array(G * m);
  decks.forEach((d, i) => { size[g[i]]++; for (const p of d.cards) if (index[p] >= 0) per[g[i] * m + index[p]]++; });
  const spread = Float64Array.from(picked, (_, a) => size.reduce((s, z, j) => s + (z && per[j * m + a] - per[j * m + a] ** 2 / z), 0));
  const link = (a, b) => {
    const k = a < b ? both[a * m + b] : both[b * m + a];
    if (k < 5) return 0;
    let cov = k;
    for (let j = 0; j < G; j++) if (size[j]) cov -= per[j * m + a] * per[j * m + b] / size[j];
    return cov / Math.sqrt(spread[a] * spread[b] || 1);
  };
  // Every pair's link, worked out once: growing the packages below looks them up many times
  const linked = new Float64Array(m * m);
  const linkOf = (a, b) => (a < b ? linked[a * m + b] : linked[b * m + a]);
  const pairs = [];
  for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) {
    const s = (linked[a * m + b] = link(a, b));
    if (s >= phi && !lands.has(picked[a]) && !lands.has(picked[b])) pairs.push([s, a, b]);
  }
  pairs.sort((x, y) => y[0] - x[0]);
  const together = new Uint8Array(m * m); // pairs already in a package
  const packages = [];
  for (const [, a, b] of pairs) {
    if (together[a * m + b]) continue;
    const members = [a, b];
    while (members.length < max) {
      let best = -1, bestLink = phi;
      for (let c = 0; c < m; c++) {
        if (members.includes(c)) continue;
        const weakest = Math.min(...members.map(x => linkOf(x, c)));
        if (weakest >= bestLink) [best, bestLink] = [c, weakest];
      }
      if (best < 0) break;
      members.push(best);
    }
    const old = members.reduce((k, x, i) => k + members.slice(i + 1).filter(y => together[x * m + y]).length, 0);
    for (const x of members) for (const y of members) together[x * m + y] = 1;
    const cards = members.map(x => picked[x]);
    if (old * 4 > members.length * (members.length - 1) || cards.filter(p => shard.precon.has(p)).length * 2 >= cards.length
      || cards.every(p => staples.has(p))) continue;
    const all = decks.reduce((k, d) => k + cards.every(p => d.cards.includes(p)), 0);
    if (all >= 5) packages.push({ cards, decks: all });
  }
  return packages;
}

// === Combos: Commander Spellbook's, that a commander's decks play (shard.combos, see build_decks.py) ===
// How many of these decks (numbers in shard.decks) play every card of each combo, but those has(card)
// says are there anyway (the commander). Returns [{...combo, decks}], most played first.
export function comboDecks(shard, members, has = () => false) {
  shard.sets ??= shard.decks.map(d => new Set(d.cards));
  return shard.combos.map(combo => {
    const need = combo.cards.filter(c => !has(c)).map(c => shard.position.get(c));
    const decks = need.includes(undefined) ? 0 : members.reduce((k, d) => k + need.every(p => shard.sets[d].has(p)), 0);
    return { ...combo, decks };
  }).sort((a, b) => b.decks - a.decks);
}

// Combos that differ in one card (Teferi, Displacer Kitten and Sol Ring, or Mana Vault, ...), need the same
// other pieces and make the same thing first, as one:
// [{core: the cards they share, options: [{card: the one that differs (null for a lone combo), decks, combo}]}],
// in the order given. A combo with the same cards as one before it is left out.
export function groupCombos(combos) {
  const groups = [], seen = new Set();
  for (const combo of combos) {
    const key = [...combo.cards].sort((a, b) => a - b).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const size = combo.cards.length;
    const like = String([combo.needs, combo.makes?.[0]]);
    const group = groups.find(g => g.size === size && g.like === like && g.core.filter(c => combo.cards.includes(c)).length === size - 1);
    if (!group) {
      groups.push({ size, like, core: combo.cards, options: [{ card: null, decks: combo.decks, combo }] });
      continue;
    }
    if (group.core.length === size) { // a lone combo, now a group
      group.core = group.core.filter(c => combo.cards.includes(c));
      group.options[0].card = group.options[0].combo.cards.find(c => !group.core.includes(c));
    }
    group.options.push({ card: combo.cards.find(c => !group.core.includes(c)), decks: combo.decks, combo });
  }
  return groups.map(({ core, options }) => ({ core, options }));
}

// Groups of alike decks for findPackages, a number per deck: cards are played together for being in
// the same kind of deck, as much as for working together, so they're compared within decks of the
// same build (builds: findBuilds'), as tuned (how many of its build's TUNED_TOP most played nonland
// cards a deck plays, in bands of at least BAND_DECKS decks, up to TUNED_BANDS) and with as many Game
// Changers (bands as the brackets': none, up to 3, 4 to 7, more; gameChangers: a Set of card numbers).
export const TUNED_TOP = 60, BAND_DECKS = 100, TUNED_BANDS = 5;
export function packageGroups(shard, builds, { lands = new Set(), gameChangers = new Set() } = {}) {
  const groups = shard.decks.map(() => 0);
  (builds.length ? builds : [shard.decks.map((_, d) => d)]).forEach((members, b) => {
    const counts = playCounts(shard, members);
    const top = new Set([...counts.keys()].filter(p => !lands.has(p)).sort((x, y) => counts[y] - counts[x]).slice(0, TUNED_TOP));
    // Each deck's count, once: the sort below would count it again at every comparison
    const tuned = new Map(members.map(d => [d, shard.decks[d].cards.reduce((k, p) => k + top.has(p), 0)]));
    const bands = Math.max(1, Math.min(TUNED_BANDS, Math.floor(members.length / BAND_DECKS)));
    [...members].sort((x, y) => tuned.get(x) - tuned.get(y)).forEach((d, i) => {
      const k = shard.decks[d].cards.reduce((n, p) => n + gameChangers.has(shard.cards[p]), 0);
      groups[d] = (b * TUNED_BANDS + Math.floor(i * bands / members.length)) * 4 + (k === 0 ? 0 : k <= 3 ? 1 : k <= 7 ? 2 : 3);
    });
  });
  return groups;
}

// === Work for deck-worker.js: a commander's builds and packages, worked out away from the page ===
// What they need of a shard, small and quick to hand over: the decks' cards in one list, with each deck's count
export function packShard({ cards, plays, precon, decks }) {
  const counts = Int32Array.from(decks, d => d.cards.length);
  const all = new Int32Array(counts.reduce((a, b) => a + b, 0));
  let i = 0;
  for (const d of decks) {
    all.set(d.cards, i);
    i += d.cards.length;
  }
  return { cards, plays, precon, counts, all };
}
export function unpackShard({ cards, plays, precon, counts, all }) {
  let i = 0;
  return { cards, plays, precon, decks: Array.from(counts, k => ({ cards: all.subarray(i, i += k) })) };
}
// lands, staples: Sets of positions in shard.cards; gameChangers: a Set of card numbers; builds: findBuilds', if known
export const DECK_WORK = {
  builds: (shard, { lands }) => findBuilds(shard, { ignore: lands }),
  packages: (shard, { lands, staples, gameChangers, builds = findBuilds(shard, { ignore: lands }) }) =>
    findPackages(shard, { lands, staples, groups: packageGroups(shard, builds, { lands, gameChangers }) }),
};

// Combos as Markdown for a deck's primer: each one's cards, other pieces it needs, what comes first,
// its steps and what it makes. Cards are [[Card Name]] (their front face) and mana symbols
// [[symbol:g]], which Moxfield's primers show as the card and the symbol. combos: shard.combos';
// names: card names by number.
export function comboPrimer(combos, names) {
  const card = c => `[[${names[c].split(" // ")[0]}]]`;
  const lines = text => text.replace(/\{([^}]+)\}/g, (_, s) => `[[symbol:${s.replace("/", "").toLowerCase()}]]`)
    .split("\n").map(t => t.trim()).filter(Boolean);
  return ["# Combos", "", ...combos.flatMap(({ cards, needs, makes, how }) => {
    const first = [...needs.map(n => `Any ${n}`), ...lines(how.easy), ...lines(how.notable), ...lines(how.mana).map(m => `${m} available`)];
    return [
      `## ${cards.map(c => names[c]).join(" + ")}`, "",
      `**Cards:** ${cards.map(card).join(" + ")}`, "",
      ...(first.length ? ["**First:**", ...first.map(t => `- ${t}`), ""] : []),
      "**Steps:**", ...lines(how.steps).map((t, i) => `${i + 1}. ${t}`), "",
      `**Result:** ${makes.join(", ") || "a combo"}`, "",
    ];
  })].join("\n");
}

// A name for a build from the word its deck names use far more than the commander's other
// decks do ("Poison", "Superfriends"), or null. skip: words that say nothing (the commander's name)
const NAME_WORDS = /[\p{L}\p{N}][\p{L}\p{N}'+-]*/gu;
const FILLER = new Set(["the", "of", "a", "an", "and", "my", "deck", "edh", "commander", "copy", "v1", "v2", "v3",
  "new", "list", "build", "upgraded", "upgrade", "precon", "budget", "cedh", "test", "wip", "in", "to", "with",
  "for", "is", "on", "de", "la", "el", "untitled", "version", "primer", "optimized", "casual"]);
export function buildName(shard, members, skip = new Set()) {
  const wordsOf = d => new Set((shard.decks[d].name.toLowerCase().match(NAME_WORDS) ?? [])
    .filter(w => !FILLER.has(w) && !skip.has(w) && w.length > 2));
  const all = new Map();
  shard.decks.forEach((_, d) => { for (const w of wordsOf(d)) all.set(w, (all.get(w) ?? 0) + 1); });
  const here = new Map();
  for (const d of members) for (const w of wordsOf(d)) here.set(w, (here.get(w) ?? 0) + 1);
  const best = [...here]
    .filter(([, k]) => k >= Math.max(3, 0.1 * members.length))
    .map(([w, k]) => [w, k / members.length - all.get(w) / shard.decks.length])
    .filter(([, lift]) => lift >= 0.08)
    .sort((a, b) => b[1] - a[1]);
  return best.length ? best[0][0][0].toUpperCase() + best[0][0].slice(1) : null;
}

// Commanders whose decks look most like this one, by how many of their signature cards it plays
// (decks/index.json: [file name, deck count]; decks/signatures.json: {file name: signature cards})
export function closestCommanders(index, signatures, deckCards, n = 6) {
  const mine = new Set(deckCards);
  return index.commanders
    .map(([key, decks]) => ({ key, decks, overlap: (signatures[key] ?? []).reduce((k, c) => k + mine.has(c), 0) }))
    .filter(c => c.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap || b.decks - a.decks)
    .slice(0, n);
}

// === Trends: decks/trends.json, trend-cards/ and card-commanders/ (see build_decks.py) ===
// Window 0 is all time; 1, 2, 3 are the last 90, 30 and 7 days (index.json's windows).
// Each commander: { key, made: decks made [ever, per window], price (US cents, -1 unknown),
// bracket (0: none), themes (numbers in themes) }, and once its trend-cards/ file is read (withCards),
// cards (card numbers) and plays ([per window, per card]). everything: all their decks, as one.
const decodeCards = ([gaps, plays]) => {
  let card = 0;
  return { cards: gaps.map(g => (card += g)), plays };
};
export function decodeTrends(data) {
  const [made, ...cards] = data.everything;
  return {
    themes: data.themes,
    everything: { key: "", made, ...decodeCards(cards) },
    commanders: data.commanders.map(([key, made, price, bracket, themes]) => ({ key, made, price, bracket, themes })),
  };
}
// rows: a trend-cards/ file, [commander number, gaps, plays] for some of the commanders
export const withCards = (commanders, rows) => rows.forEach(([i, ...cards]) => Object.assign(commanders[i], decodeCards(cards)));

// The commanders that pass the filters. identity: each commander's color identity bitmask, set by
// the caller. colors: the bitmask theirs must be exactly (0: colorless), or null; maxPrice: US cents;
// themes: a Set of theme numbers, any of which will do; kind: "single" or "partners";
// min: decks made in `window`
export function filterCommanders(commanders, { window = 0, colors = null, maxPrice = null, themes = null,
  brackets = [], kind = "", min = 0 } = {}) {
  return commanders.filter(c =>
    (colors === null || c.identity === colors) &&
    (maxPrice === null || (c.price >= 0 && c.price <= maxPrice)) &&
    (!themes || c.themes.some(t => themes.has(t))) &&
    (!brackets.length || brackets.includes(c.bracket)) &&
    (!kind || (kind === "partners") === c.key.includes("-")) &&
    c.made[window] >= min);
}

// Popular: most decks made in the window. Rising: the most more decks than their share of all
// decks would give them, relative to that (so a commander going from 5 decks to 20 beats one going
// from 300 to 330), from at least MIN_RISING decks. ratio: how many times their usual share.
export const MIN_RISING = 3;
// How far a share rose, relative to where it was: 1% -> 4% counts for more than 60% -> 66%
const rise = x => (x.share - x.was) / Math.sqrt(x.was);
export function trendingCommanders(scope, window) {
  const total = scope.reduce((s, c) => s + c.made[0], 0);
  const recent = scope.reduce((s, c) => s + c.made[window], 0);
  const popular = scope.filter(c => c.made[window]).sort((a, b) => b.made[window] - a.made[window] || b.made[0] - a.made[0]);
  const rising = !window || !recent ? [] : scope
    .map(c => {
      const expected = recent * c.made[0] / total;
      return { ...c, score: (c.made[window] - expected) / Math.sqrt(expected), ratio: c.made[window] / expected };
    })
    .filter(c => c.score > 0 && c.made[window] >= MIN_RISING)
    .sort((a, b) => b.score - a.score);
  return { popular, rising, total, recent };
}

// Popular: the share of the window's decks (of these commanders) that play each card. Rising:
// the most above the share of all their decks (was), relative to it (see rise), from at least
// MIN_RISING decks and 1% of them.
export function trendingCards(scope, window) {
  const plays = new Map(); // card -> [decks ever, decks in the window]
  let total = 0, recent = 0;
  for (const c of scope) {
    total += c.made[0];
    recent += c.made[window];
    c.cards.forEach((card, i) => {
      const p = plays.get(card) ?? plays.set(card, [0, 0]).get(card);
      p[0] += c.plays[0][i];
      p[1] += c.plays[window][i];
    });
  }
  const popular = [...plays].filter(([, [, now]]) => now)
    .map(([card, [ever, now]]) => ({ card, decks: now, share: now / recent, was: ever / total }))
    .sort((a, b) => b.share - a.share || a.card - b.card);
  const rising = !window ? [] : popular
    .filter(x => x.share > x.was && x.decks >= Math.max(MIN_RISING, 0.01 * recent))
    .sort((a, b) => rise(b) - rise(a));
  return { popular, rising, total, recent };
}

// Trends' combos (decks/trend-combos.json): each combo's decks among those of the color identities kept
// (identities: a Set of WUBRG bits, null: all), ever and in the window, as trendingCards counts cards.
// Popular: the share of the window's decks that play every card of each; rising: the most above its share
// of all the decks (by a tenth or more), from at least MIN_RISING decks and COMBO_FLOOR of them. Each {id, cards, needs, makes, decks,
// share, was, index (its place in data.combos, for its steps)}
export function trendingCombos(data, identities, window) {
  const kept = colors => !identities || identities.has(colors);
  let total = 0, recent = 0;
  for (const [colors, ever, ...made] of data.totals) {
    if (!kept(colors)) continue;
    total += ever;
    recent += window ? made[window - 1] : ever;
  }
  const popular = data.combos.flatMap(([id, cards, needs, makes, rows], index) => {
    let ever = 0, now = 0;
    for (const [colors, e, ...made] of rows) {
      if (!kept(colors)) continue;
      ever += e;
      now += window ? made[window - 1] : e;
    }
    return now ? [{ id, cards, needs, makes, decks: now, share: now / recent, was: ever / total, index }] : [];
  }).sort((a, b) => b.share - a.share || a.id.localeCompare(b.id));
  const rising = !window ? [] : popular
    .filter(x => x.share >= RISING_COMBO * x.was && x.decks >= Math.max(MIN_RISING, COMBO_FLOOR * recent))
    .sort((a, b) => rise(b) - rise(a));
  return { popular, rising, total, recent };
}
const RISING_COMBO = 1.1; // a tenth more of the window's decks than of all of them, at least: less reads as no change
const COMBO_FLOOR = 0.002; // of the window's decks: combos are far rarer than cards, so a lower bar than their 1%

// The commanders whose decks play a card, most of their decks first: [{...commander, decks, share}].
// pairs: its row of a card-commanders/ file, [commander number, decks playing it, ...]
export function commandersPlaying(commanders, pairs) {
  const playing = [];
  for (let j = 0; j < pairs.length; j += 2) {
    const c = commanders[pairs[j]];
    playing.push({ ...c, decks: pairs[j + 1], share: pairs[j + 1] / c.made[0] });
  }
  return playing.sort((a, b) => b.share - a.share || b.decks - a.decks);
}

// The commanders whose tournament decks play a card, in the narrowest window any did: {w, playing: [{key,
// decks (playing it), of (all its decks), share, games, wins, rate (share of games won), few}]}. index:
// results/index.json; pairs: the card's row of a results/card-commanders/ file, [commander number, then for
// each window its decks playing it, their games and wins, ...]. sort: "play" (the highest share of the
// commander's decks first) or "win" (the highest win rate first). Under MIN_RESULT_DECKS decks playing it is
// too few to go on (few): those come last, most decks first
export function tournamentCommanders(index, pairs, sort = "play") {
  const n = index.windows.length, rows = [];
  for (let j = 0; j < pairs.length; j += 3 * n + 1) rows.push([index.commanders[pairs[j]], pairs.slice(j + 1, j + 1 + 3 * n)]);
  const w = index.windows.findIndex((_, w) => rows.some(([, d]) => d[3 * w]));
  if (w < 0) return { w: 0, playing: [] };
  const playing = rows.filter(([, d]) => d[3 * w]).map(([[key, totals], d]) => {
    const [decks, games, wins] = d.slice(3 * w, 3 * w + 3), of = totals[6 * w];
    return { key, decks, of, share: decks / of, games, wins, rate: games ? wins / games : 0, few: decks < MIN_RESULT_DECKS };
  });
  const by = sort === "win" ? r => r.rate : r => r.share;
  return { w, playing: playing.sort((a, b) => a.few - b.few || (a.few ? 0 : by(b) - by(a)) || b.decks - a.decks) };
}

// On a commander's page: the cards a group's recent decks (deck numbers in shard.decks) play more
// often than all its decks do, most above first: [{p (position in shard.cards), share, was}]
export function risingCards(shard, members, recent) {
  const now = playCounts(shard, recent), ever = playCounts(shard, members);
  return [...now.keys()]
    .map(p => ({ p, decks: now[p], share: now[p] / recent.length, was: ever[p] / members.length }))
    .filter(x => x.share > x.was && x.decks >= Math.max(MIN_RISING, 0.01 * recent.length))
    .sort((a, b) => rise(b) - rise(a));
}

// === Tournament results (decks/results/<commander>.json: cEDH tournaments, from TopDeck.gg) ===
// How the tournament decks that play each card did against the commander's other tournament
// decks, over window w (an index into results.windows), for the cards at least MIN_RESULT_DECKS
// decks play and at least as many don't. lift: how much more of their games those decks win (0.03
// is 3 points), after pulling both sides toward the commander's win rate by PRIOR_GAMES games'
// worth, so a card few decks play needs a big difference to show one. evidence: how many standard
// errors the difference is, counting a deck's games as half as many independent ones (a deck's
// games share a pilot and a list). conversion: the share of decks in events with a top cut that
// made it (null: none). [{card, decks, share, games, winRate, winRateWithout, lift, evidence,
// conversion, conversionWithout}]
export const PRIOR_GAMES = 100;
export const MIN_RESULT_DECKS = 10;
const DESIGN_EFFECT = 2;
export function cardResults(results, w) {
  const [decks, games, wins, cutDecks, cuts] = results.totals[w];
  if (decks < 2 * MIN_RESULT_DECKS) return [];
  const rate = wins / games;
  const share = (k, n) => (n ? k / n : null);
  return results.cards.flatMap((card, i) => {
    const [d, g, k, cd, c] = results.stats[i].slice(5 * w, 5 * w + 5);
    if (d < MIN_RESULT_DECKS || decks - d < MIN_RESULT_DECKS) return [];
    return [{
      card, decks: d, share: d / decks, games: g, winRate: k / g, winRateWithout: (wins - k) / (games - g),
      ...compare(k, g, wins - k, games - g, rate),
      conversion: share(c, cd), conversionWithout: share(cuts - c, cutDecks - cd),
    }];
  });
}

// Decks winning k1 of n1 games against decks winning k2 of n2, where the commander's decks win
// `rate` of theirs: lift and evidence, as in cardResults
function compare(k1, n1, k2, n2, rate) {
  const toward = (k, n) => (k + PRIOR_GAMES * rate) / (n + PRIOR_GAMES);
  return {
    lift: toward(k1, n1) - toward(k2, n2),
    evidence: (k1 / n1 - k2 / n2) / Math.sqrt(DESIGN_EFFECT * rate * (1 - rate) * (1 / n1 + 1 / n2)),
  };
}

// A package of cards (one or more) in a commander's tournament decks (results/lists/<key>.json),
// over window w: the decks that play all of them against the decks that play none, as cardResults
// compares a card's. Decks playing only some of them are counted apart. Each side: {decks, games,
// wins, cutDecks (in events with a top cut), cuts}; lift and evidence: null with no decks on a side.
// gap: the two sides' win rates' difference as they are, and spread its standard error (evidence is
// gap / spread: the gap is clear when gap ± 2 spreads leaves out 0).
export function packageResults(lists, cards, w) {
  const position = new Map(lists.cards.map((c, p) => [c, p]));
  const wanted = cards.map(c => position.get(c));
  const side = () => ({ decks: 0, games: 0, wins: 0, cutDecks: 0, cuts: 0 });
  const all = side(), none = side(), some = side();
  for (const [narrowest, games, wins, cut, ...gaps] of lists.decks) {
    if (narrowest > w) continue;
    let p = 0;
    const plays = new Set(gaps.map(g => (p += g)));
    const n = wanted.filter(q => plays.has(q)).length;
    const s = n === wanted.length ? all : n ? some : none;
    s.decks++;
    s.games += games;
    s.wins += wins;
    s.cutDecks += cut > 0;
    s.cuts += cut === 2;
  }
  const rate = (all.wins + none.wins + some.wins) / (all.games + none.games + some.games);
  const comparable = all.games && none.games && rate > 0 && rate < 1;
  return { all, none, some, ...(comparable ? { ...compare(all.wins, all.games, none.wins, none.games, rate), gap: all.wins / all.games - none.wins / none.games,
    spread: Math.sqrt(DESIGN_EFFECT * rate * (1 - rate) * (1 / all.games + 1 / none.games)) } : { lift: null, evidence: null }) };
}

// === A card with a commander: what its decks play more with it, and win more with it ===
// shard: decodeShard's (a raw decks/<key>.json is decoded first); card: a card number.
// Played more with: the cards the decks playing `card` (at least `least` of them) play more often than
// all the commander's decks do, in at least `min` of them and `evidence` standard errors above (a share
// of k decks against all decks' share). Sorted by how many decks more, pulled toward all decks' share by
// `prior` decks' worth, so 6 of 10 decks doesn't beat 600 of 1,000. [{card, base (share of all decks),
// with (share of the decks playing `card`), decks (playing `card`), decksWith (playing both), evidence}]
export const MIN_WITH = 5, MIN_PLAYING = 10, PRIOR_DECKS = 20;
const decoded = shard => (shard.position ? shard : decodeShard(shard));
const playing = (shard, p) => (p === undefined ? [] : shard.decks.flatMap((d, i) => (d.cards.includes(p) ? [i] : [])));
export function playedMoreWith(shard, card, { min = MIN_WITH, least = MIN_PLAYING, prior = PRIOR_DECKS, evidence = 2 } = {}) {
  shard = decoded(shard);
  const p = shard.position.get(card);
  const members = playing(shard, p);
  const k = members.length, n = shard.decks.length;
  if (k < least) return [];
  const rows = [];
  playCounts(shard, members).forEach((c, q) => {
    const base = shard.plays[q] / n, share = c / k;
    if (q === p || c < min || share <= base) return;
    const z = (share - base) / Math.sqrt(base * (1 - base) / k);
    if (z >= evidence) rows.push({ card: shard.cards[q], base, with: share, decks: k, decksWith: c, evidence: z, score: (c - k * base) / (k + prior) });
  });
  return rows.sort((a, b) => b.score - a.score || a.card - b.card).map(({ score, ...row }) => row);
}

// Wins more with: among a commander's tournament decks (results/lists/<key>.json) playing `card` (or all of
// several: a package), over
// window w (as packageResults), those also playing each other card against those that don't, compared as
// cardResults does (pulled toward the win rate of the decks playing `card`). Both sides need `min` decks:
// twice a single card's, since with fewer a shuffled corpus turns up as many "wins more" rows as the real one.
// [{card, without: {decks, games, wins}, with: {decks, games, wins}, lift, evidence}], highest lift first;
// an evidence of SIGNAL (2) or more is a clear difference
export const MIN_PAIR_DECKS = 2 * MIN_RESULT_DECKS;
export function winsMoreWith(lists, card, w, { min = MIN_PAIR_DECKS } = {}) {
  const need = [card].flat().map(c => lists.cards.indexOf(c));
  if (need.includes(-1)) return [];
  const side = () => ({ decks: 0, games: 0, wins: 0 });
  const add = (s, games, wins) => { s.decks++; s.games += games; s.wins += wins; };
  const total = side(), both = new Map(); // position -> the decks playing it and `card`
  for (const [narrowest, games, wins, , ...gaps] of lists.decks) {
    if (narrowest > w) continue;
    let q = 0;
    const plays = gaps.map(g => (q += g));
    if (!need.every(p => plays.includes(p))) continue;
    add(total, games, wins);
    for (const o of plays) if (!need.includes(o)) add(both.get(o) ?? both.set(o, side()).get(o), games, wins);
  }
  const rate = total.wins / total.games;
  if (!(rate > 0 && rate < 1)) return [];
  return [...both].flatMap(([o, wi]) => {
    const wo = { decks: total.decks - wi.decks, games: total.games - wi.games, wins: total.wins - wi.wins };
    if (wi.decks < min || wo.decks < min || !wi.games || !wo.games) return [];
    return [{ card: lists.cards[o], without: wo, with: wi, ...compare(wi.wins, wi.games, wo.wins, wo.games, rate) }];
  }).sort((a, b) => b.lift - a.lift || a.card - b.card);
}

// A commander's finishes (results/<key>.json's top rows) by decks playing card (their number in
// results/lists/<key>.json is the row's last: -1 or none in older files), best first: highest place,
// then the biggest event, then the newest
export function finishesWith(lists, top, card) {
  const p = lists.cards.indexOf(card);
  if (p < 0) return [];
  return top.filter(f => {
    const deck = lists.decks[f[10]];
    let q = 0;
    return deck !== undefined && deck.slice(4).some(g => (q += g) === p);
  }).sort((a, b) => a[3] - b[3] || b[2] - a[2] || b[0].localeCompare(a[0]));
}

// How many of members (numbers in shard.decks; all of them when null) play all of a's cards, all of b's,
// and both: a graph line's numbers. {a, b, both, decks}
export function pairCounts(shard, a, b, members = null) {
  shard = decoded(shard);
  const pa = a.map(c => shard.position.get(c)), pb = b.map(c => shard.position.get(c));
  const list = members ?? [...shard.decks.keys()];
  if ([...pa, ...pb].includes(undefined)) return { a: 0, b: 0, both: 0, decks: list.length };
  shard.sets ??= shard.decks.map(d => new Set(d.cards));
  let na = 0, nb = 0, both = 0;
  for (const d of list) {
    const s = shard.sets[d], ha = pa.every(p => s.has(p)), hb = pb.every(p => s.has(p));
    na += ha;
    nb += hb;
    both += ha && hb;
  }
  return { a: na, b: nb, both, decks: list.length };
}

// A graph's win rates, for its Win rate view: how the tournament decks (lists, window w) playing each of
// its nodes (sets: Map key -> its cards; a deck plays a package when it plays all of them) did, and those
// playing both ends of each line (pairs: [[key, key]]), against the rest of the decks, as cardResults
// compares (pulled toward the decks' win rate). Each {decks, games, wins, lift, evidence}, lift and
// evidence null under MIN_RESULT_DECKS decks. Returns {nodes: Map key -> it, pairs: Map "a|b" -> it,
// decks (in the window), rate (their win rate)}
export function winTies(lists, w, sets, pairs) {
  const position = new Map(lists.cards.map((c, p) => [c, p]));
  const keys = [...sets.keys()], want = keys.map(k => sets.get(k).map(c => position.get(c)));
  const has = keys.map(() => []), decks = [];
  let games = 0, wins = 0;
  for (const [narrowest, g, k, , ...gaps] of lists.decks) {
    if (narrowest > w) continue;
    games += g;
    wins += k;
    let p = 0;
    const plays = new Set(gaps.map(x => (p += x)));
    want.forEach((ps, i) => { if (ps.length && ps.every(q => q !== undefined && plays.has(q))) has[i].push(decks.length); });
    decks.push([g, k]);
  }
  const rate = games ? wins / games : 0;
  const stat = these => {
    let n = 0, k = 0;
    for (const d of these) [n, k] = [n + decks[d][0], k + decks[d][1]];
    const fair = these.length >= MIN_RESULT_DECKS && n && games - n > 0 && rate > 0 && rate < 1;
    return { decks: these.length, games: n, wins: k, ...(fair ? compare(k, n, wins - k, games - n, rate) : { lift: null, evidence: null }) };
  };
  const at = new Map(keys.map((k, i) => [k, i]));
  return {
    nodes: new Map(keys.map((k, i) => [k, stat(has[i])])),
    pairs: new Map(pairs.filter(([a, b]) => at.has(a) && at.has(b)).map(([a, b]) => {
      const one = new Set(has[at.get(a)]);
      return [`${a}|${b}`, stat(has[at.get(b)].filter(d => one.has(d)))];
    })),
    decks: decks.length, rate,
  };
}

// A card's synergy graph: the card in the middle, and on a ring around it the cards played with it
// clearly more than chance (their phi with it, over all the commander's decks, PARTNER_PHI or more; the
// strongest n). Every line is a phi, the correlation between two cards being in a deck: positive, played
// together; negative, rarely. edges: {a, b, strength: phi, kind}: "spoke", the card to each partner;
// "together", partners played together far more than the card's other partners are (their phi among the
// decks playing the card, at least LINK and STAND_OUT above the typical pair's: those decks mostly share
// one build, so most partners go together a little), each partner's TOGETHER_LINKS strongest at most;
// "apart", partners rarely played together (APART or less: an either/or, like two packages or two color
// builds), the clearest TOGETHER_LINKS a partner at most. With tournament results, won: the partners whose
// tournament decks win clearly more or less with them ([{card, lift}], evidence 2 or more either way), the
// lift on their nodes. The layout is the same for the same data (no randomness), in a 0..1 box: partners
// linked to each other sit side by side. nodes: [{card, x, y, kind: "center" | "partner", ...partner row, phi, lift}]
export const GRAPH_PARTNERS = 12, PARTNER_PHI = 0.2, LINK = 0.3, STAND_OUT = 0.12, TOGETHER_LINKS = 2, APART = -0.15;
export function synergyGraph(shard, lists, card, w, { n = GRAPH_PARTNERS, link = LINK, min = MIN_PAIR_DECKS, aspect = 1 } = {}) {
  shard = decoded(shard);
  const all = shard.decks.length;
  const withCard = (x, b = x.base * all) => (x.decksWith * all - x.decks * b) / Math.sqrt(x.decks * (all - x.decks) * b * (all - b));
  const partners = playedMoreWith(shard, card).map(x => ({ ...x, phi: withCard(x) })).filter(x => x.phi >= PARTNER_PHI)
    .sort((a, b) => b.phi - a.phi || a.card - b.card).slice(0, n);
  const inRing = new Set(partners.map(x => x.card));
  const won = (lists ? winsMoreWith(lists, card, w, { min }) : [])
    .filter(x => inRing.has(x.card) && Math.abs(x.evidence) >= 2).map(({ card, lift }) => ({ card, lift }));
  const m = partners.length, k = partners[0]?.decks ?? 0;
  const pos = partners.map(x => shard.position.get(x.card));
  const together = new Int32Array(m * m);
  for (const d of playing(shard, shard.position.get(card))) {
    const here = pos.flatMap((q, i) => (shard.decks[d].cards.includes(q) ? [i] : []));
    for (const i of here) for (const j of here) together[i * m + j]++;
  }
  const phi = (i, j) => {
    const a = partners[i].decksWith, b = partners[j].decksWith, ab = together[i * m + j];
    const spread = Math.sqrt(a * (k - a) * b * (k - b));
    return spread ? (ab * k - a * b) / spread : 0;
  };
  const edges = partners.map(x => ({ a: card, b: x.card, strength: x.phi, kind: "spoke" }));
  const pairs = [];
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) pairs.push([phi(i, j), i, j]);
  const typical = [...pairs].sort((p, q) => p[0] - q[0])[pairs.length >> 1]?.[0] ?? 0;
  const links = new Array(m).fill(0), aparts = new Array(m).fill(0);
  pairs.sort((p, q) => q[0] - p[0] || p[1] - q[1] || p[2] - q[2]);
  for (const [s, i, j] of pairs) {
    if (s >= Math.max(link, typical + STAND_OUT) && together[i * m + j] >= MIN_WITH && (links[i] < TOGETHER_LINKS || links[j] < TOGETHER_LINKS)) {
      links[i]++;
      links[j]++;
      edges.push({ a: partners[i].card, b: partners[j].card, strength: s, kind: "together" });
    }
  }
  for (const [s, i, j] of pairs.reverse()) { // the clearest either/ors first, a few a card (two packages: one line will do)
    if (s <= APART && aparts[i] < TOGETHER_LINKS && aparts[j] < TOGETHER_LINKS) {
      aparts[i]++;
      aparts[j]++;
      edges.push({ a: partners[i].card, b: partners[j].card, strength: s, kind: "apart" });
    }
  }

  const lift = new Map(won.map(x => [x.card, x.lift]));
  if (!m) return { nodes: [{ card, x: 0.5, y: 0.5, kind: "center" }], edges, won };
  const keyOf = c => (c === card ? "hub" : `c${c}`);
  const at = layoutGraph([{ key: "hub" }, ...partners.map(x => ({ key: keyOf(x.card) }))],
    edges.map(e => ({ a: keyOf(e.a), b: keyOf(e.b), strength: e.strength })), { hub: "hub", aspect });
  const place = k => ({ x: at.get(k)[0], y: at.get(k)[1] });
  const nodes = [{ card, ...place("hub"), kind: "center" },
    ...partners.map(x => ({ ...x, ...place(keyOf(x.card)), kind: "partner", ...(lift.has(x.card) && { lift: lift.get(x.card) }) }))];
  return { nodes, edges, won };
}

// A graph's layout, the same every time (no randomness): nodes ([{key}], given x and y here) pushed apart,
// lines pulling the cards they join together (links: [{a, b, strength}]; the stronger, the closer;
// negative ones, an either/or, pushing apart), and every node pulled toward the middle the more lines it
// has, so the most linked sit in the middle and the least at the edges. A node too close to a line it's
// not on is pushed off it, so no line runs under a node. hub: a key kept in the middle (a card's or a
// package's own node); pulls: [{key, length}] held about that far from the hub with no line drawn (a
// package's own cards). degrees: how many lines each node has (a Map), when they're to count lines not
// drawn. aspect: the shape of the room it's drawn in (width / height), which it's spread to fit. Scaled
// into a 0..1 box. Returns {key: [x, y]}.
const GAP = 0.3, CLEAR = 0.1, STEPS = 600, STARTS = 10, MEET = 0.03, UNTANGLE = 25, UNTANGLE_STARTS = 4;
function layoutGraph(nodes, links, { hub = null, pulls = [], aspect = 1, degrees = null } = {}) {
  const index = new Map(nodes.map((n, i) => [n.key, i]));
  const m = nodes.length;
  const pinned = i => nodes[i].key === hub;
  const degree = new Array(m).fill(0);
  if (degrees) nodes.forEach((n, i) => { degree[i] = degrees.get(n.key) ?? 0; });
  else for (const l of links) if (l.strength > 0 && l.a !== hub && l.b !== hub) { degree[index.get(l.a)]++; degree[index.get(l.b)]++; }
  const free = [...nodes.keys()].filter(i => !pinned(i)).sort((i, j) => degree[j] - degree[i] || String(nodes[i].key).localeCompare(String(nodes[j].key)));
  const isFree = new Set(free);
  const drawn = links.map(l => [index.get(l.a), index.get(l.b), l.strength]);
  const springs = pulls.map(p => [index.get(hub), index.get(p.key), p.length]);
  const held = new Set(springs.map(([, j]) => j));
  const h = hub === null ? -1 : index.get(hub);
  // How close a line comes to a node it doesn't join, as a share of the layout's size
  const worst = (x, y) => {
    const span = Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) || 1;
    let least = Infinity;
    for (const [a, b] of drawn) {
      const ux = x[b] - x[a], uy = y[b] - y[a], len2 = ux * ux + uy * uy || 1e-9;
      for (let i = 0; i < m; i++) {
        if (i === a || i === b) continue;
        const t = Math.max(0, Math.min(1, ((x[i] - x[a]) * ux + (y[i] - y[a]) * uy) / len2));
        least = Math.min(least, Math.hypot(x[i] - x[a] - t * ux, y[i] - y[a] - t * uy) / span);
      }
    }
    return least;
  };
  // Points where three lines or more meet: two lines crossing (away from their ends), and a third line
  // within MEET of the crossing (a share of the layout's size). [{line: the third's [a, b], px, py: the
  // way off the crossing, need: how far}]
  const crowded = (x, y) => {
    const span = Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) || 1, near = MEET * span;
    const out = [];
    for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
      const [a, b] = drawn[i], [c, e] = drawn[j];
      if (a === c || a === e || b === c || b === e) continue;
      const den = (x[b] - x[a]) * (y[e] - y[c]) - (y[b] - y[a]) * (x[e] - x[c]);
      if (Math.abs(den) < 1e-12) continue;
      const t = ((x[c] - x[a]) * (y[e] - y[c]) - (y[c] - y[a]) * (x[e] - x[c])) / den;
      const u = ((x[c] - x[a]) * (y[b] - y[a]) - (y[c] - y[a]) * (x[b] - x[a])) / den;
      if (t <= 0.02 || t >= 0.98 || u <= 0.02 || u >= 0.98) continue;
      const cx = x[a] + t * (x[b] - x[a]), cy = y[a] + t * (y[b] - y[a]);
      for (let k = 0; k < drawn.length; k++) {
        if (k === i || k === j) continue;
        const [f, g] = drawn[k];
        const ux = x[g] - x[f], uy = y[g] - y[f], len2 = ux * ux + uy * uy || 1e-9;
        const v = Math.max(0, Math.min(1, ((cx - x[f]) * ux + (cy - y[f]) * uy) / len2));
        if (v <= 0.02 || v >= 0.98) continue; // at its end: a node, not a crossing
        let px = x[f] + v * ux - cx, py = y[f] + v * uy - cy, d = Math.hypot(px, py);
        if (d >= near) continue;
        if (d < 1e-9) [px, py, d] = [-uy, ux, Math.sqrt(len2)];
        out.push({ line: [f, g], px: px / d, py: py / d, need: (near - d) * 0.6 });
      }
    }
    return out;
  };
  // One try, from a spiral turned by `turn`: the most linked first (nearest the middle); cards held to the hub start bunched on its left, so lines between them don't
  // enclose it
  const attempt = turn => {
    const x = new Float64Array(m), y = new Float64Array(m);
    const loose = free.filter(i => !held.has(i)), bunch = free.filter(i => held.has(i));
    loose.forEach((i, j) => {
      const r = (hub === null ? 0.05 : 0.2) + 0.35 * Math.sqrt((j + 1) / loose.length), a = turn + j * 2.39996;
      [x[i], y[i]] = [r * Math.cos(a), r * Math.sin(a)];
    });
    bunch.forEach((i, j) => {
      const a = Math.PI + turn / 4 + (j - (bunch.length - 1) / 2) * 0.7;
      [x[i], y[i]] = [0.2 * Math.cos(a), 0.2 * Math.sin(a)];
    });
    for (let step = 0; step < STEPS; step++) {
      const heat = 0.05 * (1 - step / STEPS) + 0.002;
      const dx = new Float64Array(m), dy = new Float64Array(m);
      const push = (i, fx, fy) => { dx[i] += fx; dy[i] += fy; };
      for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) { // apart
        const ux = x[j] - x[i] || 1e-6 * (j - i), uy = y[j] - y[i], d = Math.hypot(ux, uy);
        if (d > 2 * GAP) continue;
        const f = 0.02 * (GAP / d) ** 2;
        push(i, -f * ux / d, -f * uy / d);
        push(j, f * ux / d, f * uy / d);
      }
      for (const [i, j, s] of drawn) { // lines: the stronger, the shorter (the hub's longer: it has one to each); either/ors apart
        const ux = x[j] - x[i], uy = y[j] - y[i], d = Math.hypot(ux, uy) || 1e-6;
        const rest = (i === h || j === h ? 0.55 : 0.34) - 0.12 * Math.min(1, s);
        const f = s > 0 ? 0.06 * (0.25 + s) * (d - rest) : d < 0.9 ? -0.03 * -s : 0;
        push(i, f * ux / d, f * uy / d);
        push(j, -f * ux / d, -f * uy / d);
      }
      for (const [i, j, length] of springs) {
        const ux = x[j] - x[i], uy = y[j] - y[i], d = Math.hypot(ux, uy) || 1e-6;
        push(j, -0.1 * (d - length) * ux / d, -0.1 * (d - length) * uy / d);
      }
      // To the middle, the more linked the harder; less across than down when it's to be wide (aspect: width / height)
      // (one with no lines at all a little harder, or nothing holds it near the rest)
      for (const i of free) {
        const g = 0.012 * (1 + degree[i]) + (degree[i] ? 0 : 0.02);
        push(i, -g * x[i] / aspect, -g * y[i] * aspect);
      }
      for (const [a, b] of drawn) { // off the lines they're not on
        const ux = x[b] - x[a], uy = y[b] - y[a], len2 = ux * ux + uy * uy || 1e-9;
        for (let i = 0; i < m; i++) {
          if (i === a || i === b) continue;
          const t = Math.max(0, Math.min(1, ((x[i] - x[a]) * ux + (y[i] - y[a]) * uy) / len2));
          const px = x[i] - (x[a] + t * ux), py = y[i] - (y[a] + t * uy), d = Math.hypot(px, py) || 1e-6;
          if (d >= CLEAR) continue;
          const f = 0.5 * (CLEAR - d);
          push(i, f * px / d, f * py / d);
          push(a, -0.25 * f * px / d, -0.25 * f * py / d);
          push(b, -0.25 * f * px / d, -0.25 * f * py / d);
        }
      }
      for (const i of free) {
        const d = Math.hypot(dx[i], dy[i]), cap = d > heat ? heat / d : 1;
        x[i] += dx[i] * cap;
        y[i] += dy[i] * cap;
      }
    }
    // Then made to hold, not just leaned toward: a node a line runs under moved off it (or the line moved,
    // when the node is kept in place), nodes too close moved apart, until nothing's left to move
    const hold = rounds => {
    for (let round = 0; round < rounds; round++) {
      const span = Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) || 1;
      const clear = 0.07 * span, apart = 0.19 * span;
      let moved = false;
      for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
        const ux = x[j] - x[i] || 1e-6 * (j - i), uy = y[j] - y[i], d = Math.hypot(ux, uy);
        if (d >= apart) continue;
        const movers = [i, j].filter(k => isFree.has(k)), f = (apart - d) / Math.max(1, movers.length);
        for (const k of movers) { const sgn = k === i ? -1 : 1; x[k] += sgn * f * ux / d; y[k] += sgn * f * uy / d; }
        moved ||= movers.length > 0;
      }
      for (const [a, b] of drawn) {
        const ux = x[b] - x[a], uy = y[b] - y[a], len2 = ux * ux + uy * uy || 1e-9;
        for (let i = 0; i < m; i++) {
          if (i === a || i === b) continue;
          const t = Math.max(0, Math.min(1, ((x[i] - x[a]) * ux + (y[i] - y[a]) * uy) / len2));
          let px = x[i] - (x[a] + t * ux), py = y[i] - (y[a] + t * uy), d = Math.hypot(px, py);
          if (d >= clear) continue;
          if (d < 1e-6) [px, py, d] = [-uy, ux, Math.sqrt(len2)]; // right on it: off to one side
          const f = (clear - d) * 0.6;
          if (isFree.has(i)) { x[i] += f * px / d; y[i] += f * py / d; moved = true; } else {
            for (const k of [a, b]) if (isFree.has(k)) { x[k] -= f * px / d; y[k] -= f * py / d; moved = true; }
          }
        }
      }
      if (!moved) break;
    }
    };
    hold(800);
    // Where a third line runs through two lines' crossing, it's hard to tell which line is which: the
    // third moved aside (its free ends, as one), then held again
    for (let round = 0; round < UNTANGLE; round++) {
      const meets = crowded(x, y);
      if (!meets.length) break;
      for (const { line: [a, b], px, py, need } of meets) {
        const movers = [a, b].filter(k => isFree.has(k));
        // with one end kept in place, the free one moves further, so the line moves `need` where it crossed
        const f = movers.length === 2 ? need : need * 2;
        for (const k of movers) { x[k] += f * px; y[k] += f * py; }
      }
      hold(30);
    }
    hold(800);
    return { x, y, gap: worst(x, y), crowded: crowded(x, y).length };
  };
  // Tried from other turns of the spiral while a line still runs under a node or three lines meet: kept,
  // the one with no line under a node, then the fewest meetings, then the clearest
  const better = (p, q) => (p.gap >= 0.06) !== (q.gap >= 0.06) ? p.gap >= 0.06 : p.crowded !== q.crowded ? p.crowded < q.crowded : p.gap > q.gap;
  let best = attempt(0);
  for (let t = 1; t < STARTS && (best.gap < 0.06 || (best.crowded && t < UNTANGLE_STARTS)); t++) {
    const next = attempt(t * 2 * Math.PI / STARTS + 0.4);
    if (better(next, best)) best = next;
  }
  const { x, y } = best;
  // Into a 0..1 box, its shape kept
  const x0 = Math.min(...x), y0 = Math.min(...y), span = Math.max(Math.max(...x) - x0, Math.max(...y) - y0) || 1;
  const yPad = (1 - (Math.max(...y) - y0) / span) / 2, xPad = (1 - (Math.max(...x) - x0) / span) / 2;
  return new Map(nodes.map((n, i) => [n.key, [+((x[i] - x0) / span + xPad).toFixed(4), +((y[i] - y0) / span + yPad).toFixed(4)]]));
}

// === Packages as graphs ===
// The correlation (phi) of two yes/no things over n decks: a and b decks have each, k both
const phiOf = (k, a, b, n) => {
  const spread = Math.sqrt(a * (n - a) * b * (n - b));
  return spread ? (k * n - a * b) / spread : 0;
};
// The members (numbers in shard.decks) running a package: playing all its cards (card numbers)
function running(shard, cards, members) {
  shard.sets ??= shard.decks.map(d => new Set(d.cards));
  const ps = cards.map(c => shard.position.get(c));
  return ps.includes(undefined) ? [] : members.filter(d => ps.every(p => shard.sets[d].has(p)));
}
// How much of a package a deck has (have: a Set of card numbers)
const hasOf = (have, cards) => {
  const k = cards.filter(c => have.has(c)).length;
  return k === cards.length ? "all" : k ? "some" : "none";
};
// A package's tournament results (packageResults'), when its decks clearly win more or less than those
// with none of it: enough decks a side (as for a single card), 2 standard errors or more
const clearResult = r => r.evidence !== null && Math.abs(r.evidence) >= 2
  && r.all.decks >= MIN_RESULT_DECKS && r.none.decks >= MIN_RESULT_DECKS;

// The map of a commander's packages: one node per package (packages: [{cards: card numbers}], strongest
// cards first, as the commander page builds them) run by enough of these decks (members: numbers in
// shard.decks; running: playing all its cards), the n most run; every line the phi between decks running
// two packages, among members: positive ones that stand out (PACKAGE_LINK and STAND_OUT above the typical
// pair's, each package's TOGETHER_LINKS strongest at most), negative ones of PACKAGE_APART or less (an
// either/or: two builds), the clearest few a package. With tournament decks (lists, window w), won: the
// packages whose decks clearly win more or less, the lift on their nodes. have (a Set of card numbers,
// a pasted deck's): how much of each package it has. Laid out as synergyGraph does, with no card in the
// middle. nodes: [{key: "p<index in packages>", kind: "package", x, y, cards, decks
// (members running it), name: its two strongest cards, lift?, tested?, have?}]; edges: [{a, b, strength}]; won: [{key,
// lift, tested: [tournament decks with it, with none of it]}]
export const MAP_PACKAGES = 12, PACKAGE_LINK = 0.15, PACKAGE_APART = -0.1;
export function packageMap(shard, packages, members, { lists = null, w = 0, have = null, n = MAP_PACKAGES, aspect = 1, keep = null, least = null } = {}) {
  shard = decoded(shard);
  const all = members.length;
  least ??= Math.max(3, 0.03 * all); // run by this many decks or more (combos: as many as their list asks)
  const enough = packages.map(({ cards }, i) => ({ key: `p${i}`, cards, runs: running(shard, cards, members) }))
    .filter(p => p.runs.length >= least).map((p, i) => ({ ...p, i }))
    .sort((a, b) => b.runs.length - a.runs.length || a.i - b.i);
  // keep (a pasted deck's: the packages it runs): just those shown, but placed by all the commander's: a
  // package linked to many of them sits in the middle here too; and lines need to stand out as much as on
  // the commander's map (its n most run)
  const top = linkPackages(enough.slice(0, n), all);
  const shown = keep ? enough.filter(p => keep(p)).slice(0, n) : enough.slice(0, n);
  const { edges } = keep ? linkPackages(shown, all, top.typical) : top;
  const degrees = new Map();
  if (keep) {
    for (const e of linkPackages(enough, all, top.typical).edges) {
      if (e.strength > 0) for (const k of [e.a, e.b]) degrees.set(k, (degrees.get(k) ?? 0) + 1);
    }
  }
  const won = lists ? shown.flatMap(p => {
    const r = packageResults(lists, p.cards, w);
    return clearResult(r) ? [{ key: p.key, lift: r.lift, tested: [r.all.decks, r.none.decks] }] : [];
  }) : [];

  const lift = new Map(won.map(x => [x.key, x.lift])), tested = new Map(won.map(x => [x.key, x.tested]));
  const at = shown.length ? layoutGraph(shown, edges, { aspect, ...(keep && { degrees }) }) : new Map();
  const nodes = shown.map(({ key, cards, runs }) => ({ key, kind: "package", x: at.get(key)[0], y: at.get(key)[1],
    cards, decks: runs.length, name: cards.slice(0, 2), ...(lift.has(key) && { lift: lift.get(key), tested: tested.get(key) }),
    ...(have && { have: hasOf(have, cards) }), ...(have && hasOf(have, cards) === "some" && { held: cards.filter(c => have.has(c)).length }) }));
  return { nodes, edges, won };
}

// The lines between packages (items: [{key, runs: the decks running it}], of `all` decks): the phi between
// decks running two, positive ones that stand out (PACKAGE_LINK and STAND_OUT above the typical pair's,
// or `typical` when given; each package's TOGETHER_LINKS strongest at most), negative ones of PACKAGE_APART
// or less, the clearest few a package. Returns {edges: [{a, b, strength}], typical}
function linkPackages(items, all, typical = null) {
  const m = items.length, sets = items.map(p => new Set(p.runs));
  const pairs = [];
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
    const both = items[i].runs.reduce((k, d) => k + sets[j].has(d), 0);
    pairs.push([phiOf(both, items[i].runs.length, items[j].runs.length, all), i, j, both]);
  }
  typical ??= [...pairs].sort((p, q) => p[0] - q[0])[pairs.length >> 1]?.[0] ?? 0;
  pairs.sort((p, q) => q[0] - p[0] || p[1] - q[1] || p[2] - q[2]);
  const edges = [], links = new Array(m).fill(0), aparts = new Array(m).fill(0);
  for (const [s, i, j, both] of pairs) {
    if (s >= Math.max(PACKAGE_LINK, typical + STAND_OUT) && both >= MIN_WITH && (links[i] < TOGETHER_LINKS || links[j] < TOGETHER_LINKS)) {
      links[i]++;
      links[j]++;
      edges.push({ a: items[i].key, b: items[j].key, strength: s });
    }
  }
  for (const [s, i, j] of pairs.reverse()) {
    if (s <= PACKAGE_APART && aparts[i] < TOGETHER_LINKS && aparts[j] < TOGETHER_LINKS) {
      aparts[i]++;
      aparts[j]++;
      edges.push({ a: items[i].key, b: items[j].key, strength: s });
    }
  }
  return { edges, typical };
}

// A package's graph, among members (numbers in shard.decks): the package (cards: card numbers) in the
// middle; its cards close around it, every pair of them linked by its phi (every graph alike: in the Play rate
// and Win rate views, the line shows how the package does); further out the `extra` cards decks running it
// add most, each linked to the package: whose phi with running it is
// PARTNER_PHI or more, played more by the decks running it than by the others. With tournament decks
// (lists, window w), won: the package, if its decks clearly win more or less than those with none of it,
// and the extra cards its tournament decks clearly win more or less with (as winsMoreWith, `min` decks a
// side), the lift on their nodes. have (a Set of card numbers): which cards a pasted deck has.
// nodes: [{key: "pkg" | "c<card>", kind: "package" | "core" | "extra", x, y, ...}]: the
// package {cards, decks (members running it), name}; core {card, decks (members playing it)}; extra
// {card, base (share of the other members playing it), with (share of those running the package),
// decksWith, phi}; lift?, tested? and have? (card nodes) on each. edges: [{a, b, strength}]; won: [{key, lift,
// tested: [tournament decks with it, without it (the package's: with none of it)]}]
export const PACKAGE_EXTRAS = 6;
export function packageGraph(shard, cards, members, { lists = null, w = 0, have = null, extra = PACKAGE_EXTRAS, min = MIN_PAIR_DECKS, mine = false, aspect = 1 } = {}) {
  shard = decoded(shard);
  const all0 = cards;
  // mine (with have): only the cards the pasted deck plays
  if (mine && have) cards = cards.filter(c => have.has(c));
  const all = members.length, runs = running(shard, all0, members), k = runs.length;
  const ps = cards.map(c => shard.position.get(c));
  const counts = playCounts(shard, members), withIt = playCounts(shard, runs);
  shard.sets ??= shard.decks.map(d => new Set(d.cards));
  const plays = p => (p === undefined ? 0 : counts[p]);
  const key = card => `c${card}`;
  // Its cards' pairs, every one (not to the package: its decks play them all)
  const edges = [];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const ab = ps[i] === undefined || ps[j] === undefined ? 0 : members.reduce((n, d) => n + (shard.sets[d].has(ps[i]) && shard.sets[d].has(ps[j])), 0);
    edges.push({ a: key(cards[i]), b: key(cards[j]), strength: phiOf(ab, plays(ps[i]), plays(ps[j]), all) });
  }
  const core = new Set(all0.map(c => shard.position.get(c)));
  const extras = k < MIN_PLAYING ? [] : [...counts.keys()].flatMap(q => {
    if (core.has(q) || withIt[q] < MIN_WITH) return [];
    const phi = phiOf(withIt[q], k, counts[q], all), base = (counts[q] - withIt[q]) / (all - k), share = withIt[q] / k;
    return phi >= PARTNER_PHI && share > base && (!mine || !have || have.has(shard.cards[q])) ? [{ card: shard.cards[q], base, with: share, decksWith: withIt[q], phi }] : [];
  }).sort((a, b) => b.phi - a.phi || a.card - b.card).slice(0, extra);
  for (const x of extras) edges.push({ a: "pkg", b: key(x.card), strength: x.phi });

  const result = lists ? packageResults(lists, all0, w) : null;
  const inRing = new Set(extras.map(x => x.card));
  const won = [...(result && clearResult(result) ? [{ key: "pkg", lift: result.lift, tested: [result.all.decks, result.none.decks] }] : []),
    ...(lists ? winsMoreWith(lists, all0, w, { min }) : []).filter(x => inRing.has(x.card) && Math.abs(x.evidence) >= 2)
      .map(x => ({ key: key(x.card), lift: x.lift, tested: [x.with.decks, x.without.decks] }))];
  const lift = new Map(won.map(x => [x.key, x.lift])), tested = new Map(won.map(x => [x.key, x.tested]));
  const marks = (card, k) => ({ ...(lift.has(k) && { lift: lift.get(k), tested: tested.get(k) }), ...(have && { have: have.has(card) }) });

  // Its cards held close around the middle (every deck running it plays them all: no line to them), the
  // extra cards further out
  const at = layoutGraph([{ key: "pkg" }, ...cards.map(c => ({ key: key(c) })), ...extras.map(x => ({ key: key(x.card) }))], edges,
    { hub: "pkg", pulls: cards.map(c => ({ key: key(c), length: 0.17 })), aspect });
  const place = k => ({ x: at.get(k)[0], y: at.get(k)[1] });
  const nodes = [{ key: "pkg", kind: "package", ...place("pkg"), cards: all0, decks: k, name: all0.slice(0, 2), ...(lift.has("pkg") && { lift: lift.get("pkg"), tested: tested.get("pkg") }) },
    ...cards.map((c, i) => ({ key: key(c), kind: "core", ...place(key(c)), card: c, decks: plays(ps[i]), ...marks(c, key(c)) })),
    ...extras.map(x => ({ key: key(x.card), kind: "extra", ...place(key(x.card)), ...x, ...marks(x.card, key(x.card)) }))];
  return { nodes, edges, won };
}

// === Over time ===
// Every month from the first to the last of the rows (a Map "YYYY-MM" -> row), blank() for months with none
const nextMonth = month => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
function everyMonth(rows, blank) {
  const months = [...rows.keys()].sort();
  const out = [];
  for (let m = months[0]; m && m <= months.at(-1); m = nextMonth(m)) out.push({ month: m, ...(rows.get(m) ?? blank()) });
  return out;
}
const rowOf = (rows, month, blank) => rows.get(month) ?? rows.set(month, blank()).get(month);

// A card's (or a package's: an array, all of its cards) play rate by month among a commander's decks, by
// the month each was made (undated decks left out): [{month, decks (made that month), playing (of them,
// play it)}]
export function playRateByMonth(shard, card) {
  shard = decoded(shard);
  const ps = [card].flat().map(c => shard.position.get(c));
  const blank = () => ({ decks: 0, playing: 0 });
  const rows = new Map();
  for (const d of shard.decks) {
    if (!d.made) continue;
    const row = rowOf(rows, d.made.slice(0, 7), blank);
    row.decks++;
    row.playing += ps.every(p => p !== undefined && d.cards.includes(p));
  }
  return everyMonth(rows, blank);
}

// A card's (or a package's: an array, all of its cards) tournament results by month (lists.months: the
// month each of lists.decks was played in; [] for older files without it): [{month, decks, games, wins
// (the decks playing it), allDecks, allGames, allWins (every deck)}]
export function resultsByMonth(lists, card) {
  if (!lists.months) return [];
  const ps = [card].flat().map(c => lists.cards.indexOf(c));
  const blank = () => ({ decks: 0, games: 0, wins: 0, allDecks: 0, allGames: 0, allWins: 0 });
  const rows = new Map();
  lists.decks.forEach(([, games, wins, , ...gaps], i) => {
    if (!lists.months[i]) return;
    const row = rowOf(rows, lists.months[i], blank);
    row.allDecks++;
    row.allGames += games;
    row.allWins += wins;
    let q = 0;
    const plays = new Set(gaps.map(g => (q += g)));
    if (ps.every(p => plays.has(p))) {
      row.decks++;
      row.games += games;
      row.wins += wins;
    }
  });
  return everyMonth(rows, blank);
}
