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

## What isn't finished, and where to resume

1. **Bracket names elsewhere (S).** The commander page's bracket row still uses the old names (Core, Upgraded,
   Optimized, cEDH; AUDIT, Correctness 1). `BRACKET_NAMES` in `deck.js` on the feature branch has the new ones;
   once it merges, use them in the commander page's bracket chips and README. The crawl stores the number, so no
   data change.
2. **`names.json` off the critical path (M; AUDIT perf 6).** Needs a build change (each commander's link name
   in `decks/index.json`), which phase 2 deliberately left alone. Start in `scripts/build_decks.py`, where
   `index.json` is written, then `showCommander` in `app.js`.
3. **Kinnan's page's 1 s of k-means (M; AUDIT perf 7).** `findBuilds` in a module Worker, or yielding between
   rounds. Don't rewrite `Math.hypot(...c)`: a loop isn't bit-for-bit the same. Prove sameness with
   `duet-notes/perf/same-results.mjs`.
4. **Small speedups (S each; AUDIT perf 9 to 12):** `ranking.json` when Pilots opens; the first two landing tiles
   eager; the exchange rate cached in localStorage; `released.json` only for Trends.
5. **Contrast (S; AUDIT, Correctness 2; DESIGN rollout step 1).** The token values are in
   `duet-notes/mockups/a-polish/override.css` (the first two `:root` blocks). Check with
   `duet-notes/audit/walk.mjs`.
6. **Titles and link previews (S; AUDIT, SEO 1 and 2).** Set `document.title` on every view; add static Open
   Graph tags (one image for the site).
7. **Splitting `app.js` by page (M; AUDIT perf 8).** Mind the deploy's `sed`, which adds `?v=` only in
   `index.html` and `app.js`.
8. **The visual refresh (DESIGN rollout).** Six steps, starting with tokens only.

## Next steps, in order

| # | Step | Difficulty | Suggested model and effort |
|---|---|---|---|
| 1 | Review and merge `duet/perf` (it changes nothing users see) | S | Opus, medium, for the review |
| 2 | Merge `duet/feature-bracket-check`, then the new bracket names everywhere | S | Opus, medium |
| 3 | Merge `duet/crawl`; watch two daily runs' logs for 429s | S | Sonnet, low, to read the logs |
| 4 | Contrast tokens and views as tabs (DESIGN steps 1 and 3) | S | Sonnet, medium |
| 5 | The four small speedups (AUDIT perf 9 to 12) | S | Sonnet, medium |
| 6 | Titles and Open Graph tags | S | Sonnet, low |
| 7 | Crawl option A from CRAWL.md: crawl in the second daily run too | S | Sonnet, medium |
| 8 | `names.json` off the critical path (build change plus app change) | M | Opus, high |
| 9 | `findBuilds` in a Worker, results proven the same | M | Opus, high |
| 10 | Feature #2, Upgrade on a budget (FEATURES.md) | M | Opus, high |
| 11 | DESIGN steps 2, 4, 5 and 6 (type scale, flatter panels, B's commander header and landing) | M | Opus, medium |
| 12 | Split `app.js` into page modules | L | Opus, high |

## Running the tools

- Chromium: Playwright's own download host was blocked here, so the scripts take `CHROMIUM=/path/to/chrome`
  (default `/tmp/chromium`); on a normal machine `npx playwright install chromium` and point to it.
- `duet-notes/perf/fill-mirror.mjs` copies the live site's data into a local mirror; `serve-mirror.mjs <port>
  <folder>` serves a code folder over it (never port 8000).
- `profile.mjs` measures pages on the phone profile; `summary.mjs` turns its JSON into the tables above.
