# PlainSight's visual language, and three directions for a refresh

## What it is today

All of it is in the `<style>` block of `site/index.html` (about 820 lines). The character: **a lamplit library
by night, aged paper by day**. Warm browns, brass rules, a serif body, Magic's own card-name face for headings,
and the cards' art doing most of the colour.

### Type

- **Display and headings:** Beleren Bold (the card-name face, `fonts/Beleren2016-Bold.woff`, 22 KB), for `h1`
  to `h3`, card names on tiles, stat values, the primary button, deck similarity numbers.
- **Body:** a Palatino stack ("Palatino Linotype", Palatino, "Book Antiqua", "URW Palladio L", Georgia), 17 px
  / 1.55, 16 px on phones. No web font for it, so it varies by system: Palatino on a Mac, Palatino Linotype on
  Windows, often Georgia or URW Palladio on Android and Linux.
- **Labels:** all small caps with letter spacing (`.label`, table headers, the tagline).
- **Monospace:** only the decklist box.
- **Sizes in use:** 26 distinct font sizes: 11, 12, 13, 13.5, 14, 14.5, 15, 15.5, 16, 17, 18, 19, 20, 21, 22, 24,
  26, 28, 30 px, a few `em`s and three `clamp()`s. 15 px is the most common (25 rules), then 14 (17), 16 and 13
  (10 each). There's no scale: neighbouring sizes 0.5 px apart do the same job in different places.
- **Heading sizes for the same level:** a results section's `h2` is 24 px, a sub-heading 19, the average deck's
  `h3` 20, a type group's `h3` 17, a landing tile's `h2` 21, the card dialog's `h2` 28, the terms dialog's 26.

### Colour tokens

| token | light | dark | used for |
|---|---|---|---|
| `--bg-top`, `--bg`, `--bg-edge` | #f6eedc, #eee3cb, #e2d3b2 | #221a14, #18120e, #0f0b08 | the page's radial gradient |
| `--paper`, `--paper-2`, `--paper-3` | #faf4e6, #f1e7d2, #e7dabe | #231b15, #2b2119, #36291f | surfaces, from field to panel to inset |
| `--ink`, `--ink-soft`, `--ink-faint` | #2b1e14, #6a5440, #8f7a63 | #ecdfc8, #bba586, #8c7860 | text, from body to notes |
| `--rule`, `--brass` | #d5c19b, #a8834a | #4a3929, #c29a5c | borders; ornament, focus glow, hover |
| `--accent`, `--accent-hover`, `--on-accent`, `--accent-soft` | #3f6b4c, #345a40, #f7f1e3, #dfe7d6 | #4c8459, #589767, #f6f0e2, #2c3a2b | pressed chips, primary button, bars |
| `--link`, `--up`, `--down` | #3a6447, same, #a3402a | #8cc39b, same, #e5937c | links, rises, falls |
| `--focus` | #a8642a | #d9a35b | focus rings |
| `--tie-strong`, `--tie-weak`, `--vs-missed`, `--vs-made` | | | the graphs' lines, made/missed the cut |

Plus a paper grain (an inline SVG noise at 5 to 7% opacity) and two shadows. Colours written out instead of
tokens: the mana pips (as printed on cards, fine), the focus glow `rgb(168 131 74 / .22)` in five places (the
light theme's brass, in the dark theme too), the flip button's `rgb(20 14 10 / .55)`, the pip's checked text
`#1b1712`.

**Contrast (WCAG AA):** body text passes everywhere (ink 12.9 to 14.8:1, ink-soft 5.6 to 7.8:1). Three
things don't: `--ink-faint` (3.2 to 4.4:1), used for small text; light `--brass` as text (2.7 to 3.2:1); and
the dark theme's `--on-accent` on `--accent` (3.9:1), which is every pressed chip. axe-core counts 110
elements (AUDIT.md).

### Spacing, radii, elevation

- **Spacing** is in pixels, picked per rule: 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 34, 36, 42,
  44, 48, 52, 56, 84. The common ones are 6, 8, 10, 12, 14, 18 and 22.
- **Radii:** 999 px (pills), 16 (dialogs), 14 (panels, landing tiles, search bar), 12 (filters, stat tiles,
  galleries' cards' focus), 10 (buttons, deck rows), 8 (inputs), 6 and 5 (thumbnails), and the card's own
  4.75% / 3.4%.
- **Elevation:** `--shadow-sm` on pills and panels, `--shadow-md` on the search bar and dialogs, a deeper one
  on card hover.

### Components

- **Masthead:** the name in Beleren at up to 58 px, the small-caps tagline between brass rules, then the six
  parts as text links (the current one a raised pill). The landing page drops it for a 104 px name and six
  art tiles.
- **Pills and chips:** six near-identical kinds: `.pill` (top controls, 14 px, 6/12 padding), `.chip` (filter
  checkboxes, 15.5 px, 5/14), `.type-filter button` (choice rows, 15.5 px, 5/14), `.term` (tags and links,
  15 px, 3/11), `.term-chip` (matched terms, 15 px, 2/11), `.modes a` (the nav, 16 px, 5/16).
- **Panels:** `<details class="panel">`: a paper-2 card with a brass ◆ before its heading, opening and closing.
  Every section of results is one; sections inside them (deck rows, combos, stat tiles) are paper cards again,
  so a page is cards in cards in cards.
- **Card tiles:** the card image at its true aspect and corner radius, its name in Beleren, a price and a detail
  line, sometimes a bar; a lift on hover; a shimmer while loading; foil shimmer for foils.
- **Stat tiles:** a small-caps label, a 30 px Beleren value, a note.
- **Rows:** deck rows (similarity, name, link), combo rows (mini cards joined by "+"), the made-the-cut rows
  (dots on a track), leaderboards (small-caps headers, tabular numbers).
- **Charts and graphs:** price and month charts (an SVG line or bars in the link colour), the synergy and package
  graphs (cards as circles of art, ranked lines from strong green to pale grey).
- **The spindown:** a d20 on a brass rail for every scrollbar on a computer, with +1/+1 counters for sections.
- **Dialogs:** the card's details (art beside text, then tabs), terms, packages.

### What's inconsistent

1. **No type scale:** 26 sizes, and the same level of heading at five sizes.
2. **Six pill styles** where two would do (a choice, and a tag); and **choices and views look the same**: a
   commander page's build, bracket and section rows are identical, though the last switches what's shown.
3. **Cards in cards:** panels hold paper cards that hold more, each with a border, so the eye has no rest and the
   art competes with frames.
4. **Text colour tokens that fail contrast** (above), and the focus glow hard-coded to the light theme's brass.
5. **The body face differs by system**, so line lengths and the feel change between phone and computer.
6. **A phone spends its first screen on chrome:** the masthead's three rows of links, then rows of chips.
7. **Spacing by eye:** 23 different gaps, close ones (12, 14) doing the same job.

What works and should stay: the dark library palette, Beleren for names, the cards at their true shape and
radius, art-first landing tiles, plain sentences under every heading, tabular numbers, the d20.

## Three directions

Each is a mockup in `duet-notes/mockups/<direction>/index.html`: a copy of `site/index.html` whose `<style>`
ends with one override block (and, for B, a five-line script that copies the commander's art into a CSS
variable). They run against the real site's code and data:
`node duet-notes/perf/serve-mirror.mjs 8140 duet-notes/mockups/<direction>` then open http://localhost:8140/.
Screenshots of the landing page, a search, Kinnan's page and Prices, at 1280 and 384 wide, dark and light,
are in `duet-notes/mockups/<direction>/shots/`. All three keep dark as the default, work at phone width,
turn motion off for reduced motion (the site's global rule still applies) and keep the spindown.

### A. Polish: the same library, put in order

The look you have, with its inconsistencies fixed.

- A type scale of 13 / 15 / 17 / 20 / 24 / 32 / 48 (body 17, phone 16), every rule mapped to it; headings by level.
- Contrast fixed in the tokens: dark accent a step deeper for fills (#3f7a4e) with on-accent text that passes,
  ink-faint lifted to 4.5:1 in both themes, light brass darkened where it's text, the focus glow a token.
- Views as tabs (an underline, not a pill), so they read as "what's shown" against the filter chips above.
- Panels flatter: no border on the outer panel, a hairline between sections, inner cards kept.
- A one-row header on phones: the name smaller, the six links in one row that scrolls sideways.
- A spacing scale of 4 / 8 / 12 / 16 / 24 / 32 / 48.

### B. Editorial: the art leads, the page reads like a magazine

- A commander page opens on its art: the art crop across the top, darkened, with the name and figures over it,
  like a feature story's opening spread.
- Big display type (Beleren for names at 48 to 64 px), the body set as a column with generous leading, small
  caps for kickers ("Commander", "Bracket 5").
- No boxes for sections: each is a heading, a rule and its content, with white space between; card galleries
  bigger, with more room around each card; stat tiles as large numbers in a row with hairlines between.
- The landing page as a cover: the six tiles as a mosaic of large art with the names set over them.
- Light theme as an off-white page with black ink; dark as near-black with warm white, the brass kept for
  rules and numerals.

### C. Tabletop: the game on a playmat

- The background a deep felt (green-black in dark, a pale mat in light) with a fine weave, panels as raised
  "zones" with a bevelled edge, like the play areas of a mat.
- Chips as tokens: round-cornered, with a coin-like rim when pressed; stat tiles as life counters (big centred
  numbers in a dial-like frame).
- Headings as engraved plaques; the ◆ becomes a mana-like gem.
- On phones, the six parts move to a bottom tray (fixed, thumb-reachable), so the first screen is content.
- The d20 is at home here: the spindown's rail and die take the zone colours.

## Recommendation: A first, then B's commander and landing pages

**Direction A, rolled out first, then B's art-led commander header and landing cover on top of it.**

Why: A fixes what's measurably wrong (contrast failures, the phone's first screen, views that look like filters,
26 font sizes) without asking anyone to relearn the site, and it makes later changes cheaper because every rule
then draws on a small set of tokens. B's strongest ideas, the commander page opening on its art and the landing
page as a cover, are where PlainSight's character is (the cards' art), and they sit well on A's cleaned-up
base. C is the most distinctive, but its textures and bevels fight the card art for attention, read as heavier
on a phone, and would be the most work to keep consistent across 2,000 lines of markup.

### Rolling it out (each step its own `duet/` branch and README note)

1. **Tokens only (S):** the contrast fixes, the focus-glow token, `--ink-faint` and `--brass` values. No layout
   change; axe-core's 110 contrast failures should go to near 0. Check with `duet-notes/audit/walk.mjs`.
2. **Type and spacing scale (M):** map the 26 sizes and 23 gaps to the scales, one section of the stylesheet at a
   time, comparing screenshots before and after (`walk.mjs` takes them).
3. **Views as tabs and the phone header (S):** `.section-views` restyled; the masthead's links in one row on
   phones. Check every page at 384 px.
4. **Flatter panels (M):** the outer panel border off, sections divided by rules; check the deck page and commander
   page, which nest deepest.
5. **B's commander header (M):** the art crop behind the name (a CSS variable set where the page sets the art, in
   `showCommander`, so it needs a line of app.js), with a scrim that keeps text at 4.5:1 over any art.
6. **B's landing cover (S):** the tiles as a mosaic; the first two tiles' art eager (AUDIT finding 10 too).
