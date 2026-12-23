# Handoff: the PlainSight deep dive (Dec 22 to 23, 2026)

Everything is on `duet/*` branches. Nothing was pushed to `main`, nothing was merged, and no data in `data/` or on
the releases was changed. Each branch is based on `main` plus one shared commit (`21831a5`, the mirror and the
profiler in `duet-notes/perf/`). Merge order doesn't matter, except that the perf and feature branches both
touch `app.js` and `deck.js` (different functions; expect a small conflict near the imports at the top of each).

## What was done, by branch

### `duet/notes`: the written work

- `duet-notes/AUDIT.md`: phase 1. Every page measured on a phone profile (384×854, 4x CPU, fast and slow 4G,
  3 runs each, medians), where the script time goes, code health, accessibility (axe-core on 20 page-and-theme
  pairs), SEO and sharing, every finding ranked with S/M/L. Screenshots of every page at both widths and
  themes are in `duet-notes/audit/shots/`.
- `duet-notes/FEATURES.md`: phase 3. 13 ideas, the top three marked (1 Bracket check, 2 Upgrade on a budget,
  3 Precon upgrade guide).
- `duet-notes/CRAWL.md`: why the deck crawl falls behind, what `duet/crawl` changes, and five more options.
- `duet-notes/DESIGN.md`: phase 4. The design today (type, colour tokens, spacing, components, what's
  inconsistent), three directions, a recommendation and a rollout plan.
- `duet-notes/mockups/{a-polish,b-editorial,c-tabletop}/`: each an `override.css` (B also an `extra.html`)
  that `build.py` adds to a copy of `site/index.html`, plus 16 screenshots (landing, search, Kinnan, Prices ×
  1280/384 × dark/light). They run against the real code and data:
  `node duet-notes/perf/serve-mirror.mjs 8140 duet-notes/mockups/a-polish`.

### `duet/perf`: phase 2, pages start sooner (`1e39bd6`)

Less work before a page shows, with the same results: the search index's tag words worked out the first time a
search needs them; card slugs looked up by scanning until a few lookups make a table worth it; the decklist name
lookup built only for Deck recommendations; packages and combos worked out the first time Combos & packages is
opened; tournament results fetched once and after the page shows; Prices uses the names it already has.

Phone profile, median of 3 runs, main versus the branch ("blocked" is time the main thread was busy past 50 ms):

| Page | Fast 4G: usable | Fast 4G: blocked | Slow 4G: usable | Slow 4G: blocked |
|---|---|---|---|---|
| Kinnan's commander page | 7.6 → 5.9 s | 3.6 → 1.8 s | 20.5 → 18.0 s | 4.6 → 1.3 s |
| Trends | 5.5 → 4.4 s | 2.1 → 0.8 s | 16.5 → 15.7 s | 1.8 → 0.8 s |
| Tournaments | 3.8 → 2.8 s | 1.3 → 0.2 s | 11.5 → 10.2 s | 1.5 → 0.2 s |
| Prices | 4.1 → 3.4 s | 1.2 → 0.5 s | 14.1 → 13.0 s | 1.1 → 0.4 s |
| Search | 4.2 → 3.5 s | 0.8 → 0.3 s | 13.0 → 12.4 s | 1.1 → 0.3 s |
| Pasted deck | 6.4 → 4.9 s | 2.6 → 1.1 s | 17.3 → 17.0 s | 1.7 → 1.3 s |

Prices downloads 667 KB instead of 943 KB. The landing page is unchanged.

Same results: `same-results.mjs` compared 1,805 searches, 34,852 slugs, and 7 commanders' builds, groups and
packages, old against new (all 36,689 the same); `same-pages.mjs` compared the text of 19 pages and 118
sections in the browser (all the same). `node --test` and the three Python test files pass. Results are in
`duet-notes/perf/results/`.

### `duet/crawl`: more decks a day (`85cbdc5`, `d115e02`, `8eb7979`)

The Dec 22 crawl spent 83 of Archidekt's 143 minutes waiting out 429s, all of them on searches, and 555 of its
638 commander searches found nothing new. The branch paces searches apart (Archidekt 6 s, Moxfield 3 s), searches
commanders with no new printing for a long time less often (weekly after two years, monthly for the oldest), and
runs both sites at once for 4.8 hours (`--site both`), each still at its own pace. Rough estimate: about 9,200
decks a day now, 19,000 to 23,000 with all three. The workflow change (`d115e02`) is its own commit, so it can be
dropped to keep the two-step crawl. Python tests pass, with new tests for the pacing, the recrawl schedule and
`crawl_both`.

### `duet/feature-bracket-check`: feature #1, working (`252f747`)

Deck recommendations gets a Bracket section: the lowest bracket a pasted deck's cards allow under the Dec 14,
2026 rules (Exhibition, Battlecruiser, Clash, High-Power, Unlimited), rule by rule (Game Changers with the
fast-mana limit, two-card combos, mass land denial, extra turns), with "Decks like yours say …" from the brackets
their builders gave, shown only with 10 or more. Checked in the browser on a Kinnan deck (Bracket 5: 12 Game
Changers, 8 of them fast mana, 2 two-card combos) and the Derevi deck (Bracket 3). README updated; `node --test`
passes with a new `bracketCheck` test.

## All twelve next steps are done, and wait to be merged

Each step is a branch on top of the one before it, so they merge in this order (or all at once, by merging the last).
Every one passes `node --test` and the three Python test files, and none conflicts with `main` as of Dec 23.

| Merge order | Branch | Steps | What it does |
|---|---|---|---|
| 1 | `duet/perf-and-bracket` | 1, 2 | `duet/perf` and `duet/feature-bracket-check` together, conflicts resolved |
| 2 | `duet/bracket-names` | 2 | The new bracket names everywhere, with a note that most decks were labelled under the old ones |
| 3 | `duet/contrast-and-tabs` | 4 | Text at 4.5:1 or better in both themes; a page's sections as tabs |
| 4 | `duet/small-speedups` | 5 | `ranking.json` with Pilots, `released.json` with new cards, the exchange rate kept, two landing pictures first |
| 5 | `duet/titles-and-previews` | 6 | A title for every page, Open Graph tags and `site/preview.jpg` |
| 6 | `duet/names-off-critical-path` | 8 | `decks/leaders.json` (50 KB) opens a commander's page; `names.json` (285 KB) fills in after |
| 7 | `duet/builds-in-worker` | 9 | Builds and packages in `site/deck-worker.js`, the same results |
| 8 | `duet/upgrade-on-a-budget` | 10 | A budget for cards to add, per card or together, each with a cut (`budget=`, `spend=all`) |
| 9 | `duet/type-and-spacing` | 11 | 7 text sizes and 7 gaps |
| 10 | `duet/flatter-panels` | 11 | Sections without boxes; two cards across on a phone |
| 11 | `duet/commander-opening` | 11 | A commander's page opens on its art |
| 12 | `duet/landing-cover` | 11 | The landing page's mosaic; the README's pictures retaken |
| 13 | `duet/page-modules` | 12 | `app.js` split by page |

Apart from those, on `main` alone:

- `duet/crawl` (step 3), with one fix on top: a commander that isn't due a search waits behind every one with enough
  decks, so "weekly" and "monthly" hold. After merging, look at two daily runs' logs for 429s
  (`grep -c "answered 429"`).
- `duet/crawl-twice-a-day` (step 7) sits on it. Merge it only once those two runs show few.

### How the same results were checked

- `same-results.mjs`: 36,801 checks, among them 67 commanders' builds and packages through the worker, as `main`'s.
- `same-pages.mjs`: before and after the split, 19 pages and 119 sections, their text and drawings the same.
- `same-dialogs.mjs`: before and after the split, a card's details and every tab in them on six pages, a package's
  details, the search's terms and filters, comparing with an average deck, the watchlist, theme and currency.
- axe-core on every page, a computer's width and a phone's, nothing found. It can't judge text over a gradient or
  a picture, so those were worked out: 4.5:1 or better on the page out to its edges, 5:1 or better over any art.

Median of 2 runs before and after the split alone, on a phone at 4x CPU, 150 ms latency and about 10 Mbit/s: landing 1.0 → 0.7 s, a search
2.2 → 2.0 s, Trends 3.3 → 3.1 s, Tournaments 2.7 → 2.5 s, a commander's page 12.9 → 12.8 s (its data, not its
script, is what it waits for; that server doesn't gzip the data as the live site does).

### Not checked

- Exchange rates live (the rate's host was blocked here): prices in other currencies weren't seen converted.
- `screenshot-deck-lands.webp` and `screenshot-overtime.webp` in the README are still the old look:
  `docs/figures/screenshots.py` has no step that takes them.
- The deploy itself. Its `sed` now runs over every `site/*.js`; that was tried on served copies only.

### Worth knowing next

- A commander's page is still the slowest: its deck file is the biggest thing it waits for.
- The Tournaments data's first two years link to a site that also ranks commanders (credited in the README). Whether
  to keep the link is the owner's call.

## Running the tools

- Chromium: Playwright's own download host was blocked here, so the scripts take `CHROMIUM=/path/to/chrome`
  (default `/tmp/chromium`); on a normal machine `npx playwright install chromium` and point to it.
- `duet-notes/perf/fill-mirror.mjs` copies the live site's data into a local mirror; `serve-mirror.mjs <port>
  <folder>` serves a code folder over it (never port 8000).
- `profile.mjs` measures pages on the phone profile; `summary.mjs` turns its JSON into the tables above.
