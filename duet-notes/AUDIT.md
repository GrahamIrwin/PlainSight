# PlainSight audit (Phase 1)

Measured on 2026-12-23 against `main` at `cf4f061` (the live site's code, byte for byte), with the live
site's data. Nothing here changes the site; the fixes that were safe and clear are on `duet/perf`
(see the end, and `duet-notes/perf/results/perf-before-after.md`).

## How it was measured

- **The site:** `duet-notes/perf/serve-mirror.mjs` serves the code from a checkout and the data from a
  mirror of the live site (each file fetched from GitHub Pages once, then kept), gzipping text as Pages
  does, so bytes over the wire match the live site's within a few percent. Port 8137 (not 8000).
- **The phone:** `duet-notes/perf/profile.mjs`: Chromium 158 through Playwright, a 384×854 viewport at 2x,
  4x CPU throttling (Chrome DevTools Protocol), and DevTools' own Fast 4G and Slow 4G presets, a fresh
  profile for every load (nothing cached), 3 runs each, medians below.
- **Time to usable:** from navigation (from pressing "Get recommendations", for a pasted deck) until the
  page's own content shows, its loading message is gone and, on pages of cards, the first card image in
  view has loaded.
- **Main thread:** all of it (Performance.getMetrics' TaskDuration), and the part in tasks over 50 ms,
  when a tap or a scroll waits ("blocked" below is the time past 50 ms in those, as Lighthouse counts it).
- **Where the time goes:** `duet-notes/perf/cpuprofile.mjs` (the V8 profiler, at 4x CPU).
- The pasted deck is a real public Derevi deck from the corpus (`duet-notes/perf/deck-derevi.txt`).
- Card images come from Scryfall's CDN and are counted apart: they depend on Scryfall, not on PlainSight.

## Baseline (main)

| network | page | usable (s) | own requests | own KB | of it data | images (KB) | main thread (ms) | in long tasks | longest | blocked |
|---|---|---|---|---|---|---|---|---|---|---|
| fast 4G | landing | 1.6 | 7 | 172 | 0 | 6 (448) | 704 | 112 | 112 | 62 |
| fast 4G | search | 4.2 | 37 | 428 | 256 | 10 (887) | 2,583 | 1,071 | 764 | 838 |
| fast 4G | Kinnan's page | 7.6 | 45 | 1,322 | 1,150 | 2 (205) | 5,498 | 3,875 | 2,277 | 3,575 |
| fast 4G | Trends | 5.5 | 62 | 1,125 | 953 | 3 (224) | 4,599 | 2,488 | 1,571 | 2,138 |
| fast 4G | Prices | 4.1 | 60 | 943 | 771 | 2 (250) | 3,988 | 1,594 | 763 | 1,244 |
| fast 4G | Tournaments | 3.8 | 41 | 1,210 | 1,038 | 0 | 2,733 | 1,519 | 1,211 | 1,294 |
| fast 4G | pasted deck | 6.4 | 51 | 1,689 | 1,517 | 2 (174) | 5,353 | 3,143 | 1,782 | 2,593 |
| slow 4G | landing | 6.3 | 7 | 172 | 0 | 6 (448) | 940 | 108 | 108 | 58 |
| slow 4G | search | 13.0 | 37 | 428 | 256 | 18 (1,055) | 4,278 | 1,311 | 923 | 1,061 |
| slow 4G | Kinnan's page | 20.5 | 45 | 1,322 | 1,150 | 5 (454) | 7,534 | 4,975 | 2,526 | 4,625 |
| slow 4G | Trends | 16.5 | 62 | 1,125 | 953 | 6 (488) | 4,874 | 2,081 | 1,254 | 1,781 |
| slow 4G | Prices | 14.1 | 60 | 943 | 771 | 5 (597) | 4,737 | 1,407 | 735 | 1,057 |
| slow 4G | Tournaments | 11.5 | 41 | 1,210 | 1,038 | 0 | 2,739 | 1,736 | 1,413 | 1,536 |
| slow 4G | pasted deck | 17.3 | 51 | 1,689 | 1,517 | 4 (398) | 4,725 | 2,093 | 1,154 | 1,693 |

What each page downloads most (KB over the wire): **Kinnan:** `names.json` 277, `results/index.json` 228,
its deck file 211, `columns.json` 122, its results 97, `app.js` 86, `released.json` 54, `meta.json` 53.
**Trends:** `trends.json` 290, `names.json` 277, `columns.json` 122. **Prices:** `names.json` 277,
`movers-30.json` 159, `columns.json` 122. **Tournaments:** `names.json` 277, `results/index.json` 228,
`ranking.json` 202, `columns.json` 122. **Pasted deck:** its commander's deck file 387, `signatures.json` 284,
`names.json` 277, `prices/cards.json` 186, `columns.json` 122. **Every page:** 172 KB of code (`app.js` 86,
`deck.js` 26, the font 22, `search.js` 7, `spindown.js` 4, `currency.js` 2), the landing page included.

### Where the main thread goes (4x CPU)

The same work came first on nearly every page that loads deck data:

| Work | ms at 4x | Pages | Needed there? |
|---|---|---|---|
| `buildIndex`: the tags' words, and which type each word implies (checks every tag name for every word) | ~700 (370 of it the check) | all but landing | only to read a search |
| `nameLookup` for decklists | ~260 | every deck-data page | only on Deck recommendations |
| `slugTable` (a slug for every card's name) | ~230 | every deck-data page | one or two lookups |
| Kinnan: `findBuilds` (k-means) | ~1,030 | commander pages | yes |
| Kinnan: `commanderPackages` (`packageGroups` 390, `findPackages` 390) | ~790 | commander pages | only in Combos & packages |
| Kinnan: `showCombos` (`comboDecks`) | ~380 | commander pages | only in Combos & packages |

## Findings, ranked (impact on real users ÷ effort)

Difficulty: **S** under a day, **M** a few days, **L** more. ✔ = done on `duet/perf`.

### Performance

1. ✔ **S. The index's tag words were worked out on every page, slowly.** `buildIndex` checked every tag name
   for every word (O(words × names)) on every page that loads the index, though only a search reads them.
   Now worked out the first time a query is read, from a list of names per word. −0.6 s of main thread at
   4x on every page but the landing page.
2. ✔ **S. Name lookup and slug table built on every deck-data page.** Now built only when used: the lookup
   when a decklist is read, slugs found by reading the names in order until one matches (the same card the
   table gives: the most played of two that share a name). −0.5 s at 4x.
3. ✔ **S. A commander's packages and combos were worked out on load, and again for every build picked**,
   though they show only in Combos & packages. Now worked out the first time that view shows. Also
   `packageGroups` counted each deck again at every comparison of its sort; now once. −1.2 s at 4x on Kinnan.
4. ✔ **S. Prices downloaded `names.json` (277 KB) for an empty watchlist.** The Prices lookup also kept its
   own copy of the names; now shared.
5. ✔ **S. A pasted deck fetched its commander's tournament results twice.** And a commander page fetched
   `results/index.json` (228 KB) while its decks were still coming in, for one sentence; now after the page
   shows, so on slow 4G it doesn't compete for the connection.
6. **M. `names.json` (277 KB) still holds up the commander, card, Trends, Tournaments and deck pages.** On a
   commander page it's on the critical path twice over: the link names the commander, and the page can't
   know which deck file to fetch until the names are in (1.5 s of slow 4G before the deck file starts). The
   names the page shows are mostly in the card chunks it fetches anyway. Fix in two steps: (a) the build
   writes each commander's link name into `decks/index.json` (about 15 KB gzipped for every commander), so
   the deck file is fetched at once and the names come in beside it; (b) pages show names from the chunks
   (`cardInfo`) and fetch `names.json` only for searching by name, decklists and the watchlist. (a) is a
   build change, so it wasn't done here.
7. **M. Kinnan's page still runs 1.2 to 1.6 s of script in one task** (`findBuilds` 1.0 s at 4x: `center()`
   allocates a dense vector and spreads it into `Math.hypot` for every build in every round). Two options that
   keep results identical: move `findBuilds` and the packages to a module Worker (it can import `deck.js`, fetch
   and decode the deck file itself, and post back the builds), drawing "All decks" while it works and
   prefetching the chunks of the cards the first gallery will show; or keep it on the main thread and yield
   between rounds. Rewriting `Math.hypot(...c)` as a loop would be faster but isn't bit-for-bit the same.
8. **M. All of `app.js` (86 KB gzipped, 283 KB of script) loads on every page**, the landing page included,
   where it does almost nothing. It splits cleanly by page (search, card details and graphs, deck
   recommendations, commander, tournaments and pilots, Trends, Prices, card pages), so each page could
   `import()` its own module: no bundler needed. One catch: the deploy's `sed` puts `?v=` only on `.js"` in
   `index.html` and `app.js`; modules that import each other need it run over every `site/*.js`.
9. **S. Tournaments downloads `ranking.json` (202 KB) before the Pilots view is opened** (`showTournaments`
   fetches it at once). Fetch it when Pilots is first shown, as Prices does for its sections.
10. **S. The landing page's first two tiles' art is `loading="lazy"`**, though they're in view on a phone: the
    browser waits for layout before asking for them (6.3 s to usable on slow 4G, nearly all of it the six
    art crops, 448 KB). Make the first two eager with `fetchpriority="high"`.
11. **S. The exchange rate (Frankfurter) is on the critical path** of every deck-data page for anyone not in
    US dollars (`loadDeckData` waits for `usdRate`). Keep the day's rate in localStorage and refresh it after
    the page shows.
12. **S. `released.json` (54 KB) loads on every commander and Tournaments page** for new-card marks; it's
    small, but it could wait for the Trends view, where "New cards" are.

### Code health

- **One 4,600-line module** holds every page. It's well commented and consistent, and not over-engineered for
  what it does; the cost is that every page parses all of it (finding 8) and that a page's state is spread
  through long closures (`showCommander` is 450 lines, `findSimilar` 330). Splitting by page is the natural
  seam: shared helpers (`el`, `chipRow`, `getJson`, `cardInfo`, `cardTile`, `typedGallery`, `showSections`,
  money and dates) into `ui.js`; then `commander.js`, `deck-page.js`, `tournaments.js`, `trends.js`,
  `prices.js`, `card-details.js` (the dialog, its graphs and price chart: about 1,000 lines on their own).
- **No dead code** found: every exported function of `deck.js`, `search.js` and `currency.js` is used, and no
  top-level function or constant of `app.js` goes unused.
- **Small duplicates:** five copies of the `xMessage` helper (`deckMessage`, `commanderMessage`, ...); "N decks"
  written out inline 14 times beside `decksText`, and `x === 1 ? "deck" : "decks"` 11 times; `percent`
  and `percent1` beside 7 inline `(x * 100).toFixed(...)`; `money.formatUsd(c / 100)` inline 5 times beside
  `dollars()`. The Prices lookup kept a second copy of `names.json` (fixed on `duet/perf`).
- **Caches by hand:** a dozen `x ??= getJson(...).catch(() => (x = null))` memos, each written slightly
  differently (some keep a failure, some retry). One `memo(url)` helper would make them all retry the same way.
- **The README** is thorough and matches the code wherever checked; it's the spec, as intended. It doesn't
  say the tests need Node 24 features (they pass on Node 22 too).

### Correctness and UX

Walked at 1280 and 384 wide, dark and light (`duet-notes/audit/walk.mjs`; screenshots in
`duet-notes/audit/shots/`). No page threw an error or overflowed the window at either width.

1. **S. The bracket names are out of date.** Wizards renamed the brackets on 2026-12-14 (Exhibition,
   Battlecruiser, Clash, High-Power, Unlimited) and merged the old 4 and 5 into 5. Every bracket filter on the
   site still says "2 Core, 3 Upgraded, 4 Optimized, 5 cEDH", and "bracket 5" means cEDH in several places
   (tournament notes, `tournamentLink`). The numbers in the data are what builders picked, mostly under the old
   meaning, so the honest fix is labels that say both ("4 (Optimized before Dec 14)"), and cEDH features keyed
   to tournament decks rather than bracket 5. The Bracket check prototype shows one way.
2. **S. Contrast (axe-core, WCAG 2.1 AA): 110 elements on 20 page-and-theme pairs.** Nearly all are white text
   on the accent green: pressed chips and their counts, the primary button, the filter badge. Dark theme
   on-accent on accent is 3.9:1 (4.5 needed for 15 to 16 px text). Also `--ink-faint` is 3.2 to 4.4:1 in both themes
   and is used for small text (dialog printings' details at 13.5 px, chart ticks at 12 px, legend notes), and
   light-theme `--brass` is 2.7 to 3.2:1 where it colours text (numerals, "★ Watching"). Darken the dark theme's
   `--accent` a step for fills (or lighten `--on-accent`'s weight), and give `--ink-faint` a darker light value
   and a lighter dark one.
3. **M. On a phone, a page's controls push its content below the fold.** The masthead and its six links wrap
   to three rows (about 230 of 854 px). Then Prices has four rows of chips (sections, period, finish, price)
   before the first card; a commander page has build, bracket and view rows. A one-line header on phones (name
   and a menu) and the view chips as a scrolling row would bring content up by a screen.
4. **S. Filters and views look the same.** Build, bracket and the page's views are identical chip rows one
   under another, so it isn't clear the third row switches what's shown rather than narrowing it. The views could
   be tabs (underlined, a different shape), which DESIGN.md's directions do.
5. **S. Some build and theme names read as raw tag slugs:** "Tutor mv", "Removal destroy", "Counterspell free",
   "Mana sink" (Kinnan). `tagLabel` turns `tutor-mv` into "Tutor mv"; a short table of readable names for
   the common Tagger tags (tutor by mana value, destroy removal, free counterspells) would read better.
6. **S. Keyboard:** the tab order is sensible (skip link, currency, theme, site name, sections), focus rings show
   everywhere, and dialogs close on Escape. The spindown is `aria-hidden` and mouse-only by design, which is fine
   because the page still scrolls by keyboard, but its +1/+1 counters (jump to a section) have no keyboard way in;
   the view chips already offer that, so nothing is lost.
7. **S. Reduced motion is respected** (a global rule turns off animations and transitions, the die doesn't
   tumble, card flips skip the turn, "To top" jumps). Nothing found.
8. **S. Small:** the Prices lookup's placeholder is cut off on a phone ("…every pri"); the landing page's tile art
   has `alt=""` with the card in `title`, fine for decoration, but the card names aren't available to a screen
   reader user who wants them.

### SEO and shareability

1. **S. Titles:** only commander, card and pilot pages set `document.title`. Trends, Prices, Tournaments,
   Commanders, Deck recommendations and searches are all "PlainSight" in tabs, history and bookmarks. Set
   "Trends · PlainSight", "“cheap green elves that ramp” · PlainSight", and so on.
2. **S. Link previews:** there are no Open Graph or Twitter tags, so a link pasted in Discord shows only
   "PlainSight" and the one meta description, which only mentions card search. Static-only: one `og:image`
   (a 1200×630 image of the landing page, in `site/`), `og:title`, `og:description` (what the whole site does),
   `og:url`, `twitter:card=summary_large_image`. Per-page previews would need a page per address, which query
   strings can't have on Pages, so one good card for the site is the static answer.
3. **S. State in the address:** every view keeps its state in the URL: searches and their filters and sort,
   a commander's build, bracket, view and average deck, Trends' and Tournaments' filters and period, Prices'
   section and filters, a pasted link (`deck=`), a tournament list or average deck to compare with, a package to
   test, a watchlist (`watch=`). The one exception is a pasted decklist (kept in localStorage, not the address),
   which is by design: a list is too long for a link.

## Done on `duet/perf`

Findings 1 to 5 above. Same profile, medians of 3 runs (`duet-notes/perf/results/perf-before-after.md`):

| page | fast 4G usable | blocked | slow 4G usable | blocked |
|---|---|---|---|---|
| Kinnan's page | 7.6 → 5.9 s | 3.6 → 1.8 s | 20.5 → 18.0 s | 4.6 → 1.3 s |
| Trends | 5.5 → 4.4 s | 2.1 → 0.8 s | 16.5 → 15.7 s | 1.8 → 0.8 s |
| Tournaments | 3.8 → 2.8 s | 1.3 → 0.2 s | 11.5 → 10.2 s | 1.5 → 0.2 s |
| Prices | 4.1 → 3.4 s (943 → 667 KB) | 1.2 → 0.5 s | 14.1 → 13.0 s | 1.1 → 0.4 s |
| search | 4.2 → 3.5 s | 0.8 → 0.3 s | 13.0 → 12.4 s | 1.1 → 0.3 s |
| pasted deck | 6.4 → 4.9 s | 2.6 → 1.1 s | 17.3 → 17.0 s | 1.7 → 1.3 s |

The same results: `same-results.mjs` (1,805 searches' rankings, all 34,852 slugs, 7 commanders' builds,
deck groups and packages) and `same-pages.mjs` (19 pages and all 118 of their sections' text and graphs,
main against the branch) found no difference.
