# PlainSight

Search Magic: The Gathering cards by describing them in plain English
("cheap green elves that ramp"), with filters for color identity, card type,
mana value, format, price and set. Or paste a Commander deck (a Moxfield or
Archidekt link, or a decklist) to see which cards similar decks play that
yours doesn't and how many lands it wants for its curve and ramp, browse every commander's decks and what's trending, and see
which cards' decks win more in cEDH tournaments, and which cards' prices are rising
or falling, with every printing's price history since 2020. Dark mode by
default. On a computer every scrollbar is a spindown (`site/spindown.js`): the page's, each dialog's,
the printings list's and Your decks'. A d20 rides a rail down the side, counting up from 1 at the top to 20 at the
bottom, tumbling as you scroll and landing face up when you stop; the rail
fills in as far as you've read. +1/+1 counters on it are the sections showing, each where the die lands
with that section at the top: pick one to jump there (ones not reached yet are hollow). Drag the die,
or pick the rail anywhere, to scroll. A box's die shows only while the box does, coming and going with
it in the same frame (a menu's lives inside it, so it scrolls with the page as one with it). The die
doesn't tumble for anyone who'd rather have less motion. It's a static site: all the heavy lifting happens at build time, and a
search only downloads the small pieces of the index it needs (~200 KB the first
time, a few KB after that).

**Live site:** https://grahamirwin.github.io/PlainSight/

Visits are counted with [GoatCounter](https://www.goatcounter.com) (no cookies, nothing personal
kept): https://plainsight.goatcounter.com. Each page load counts with its address, so
`?commander=derevi-empyrial-tactician` and `?trends` show up separately; filters and sorting within a page don't.
Visits from `localhost` aren't counted.

Links name cards rather than number them (`?commander=kinnan-bonder-prodigy`, partners
`?commander=thrasios-triton-hero_tymna-the-weaver`, `?card=sol-ring`; `slugOf()` in `site/deck.js`). A card's
number is its place by popularity, which every deploy works out again: six weeks on, nearly every commander's
number had changed, so a link with one opened another card. A page read from an older link's numbers writes
its address back with names, so a link copied from it stays put. Two cards that share a name (Un-sets) go to
the more played, as decklists do.

The site's own address is a landing page of its own (no header or search): the name, a line on what
the site is, and a mosaic with a tile for each part (Find cards at `?search`, Deck recommendations, Commanders, Trends, Prices and Tournaments),
each its name and a line on it over a card's art (hard-coded Scryfall art crops, so the page needs no data of its own).

Every page has its own title: a search's words, a commander's, card's or pilot's name, or the part of the site
("Trends · PlainSight"). A link shared in Discord and the like shows the same picture and description whichever page
it's to (the Open Graph tags in `site/index.html` and `site/preview.jpg`): those apps don't run scripts, and pages here
differ only in what's after the `?`. `docs/figures/screenshots.py` retakes the picture.

![The landing page: PlainSight, a line on what the site is, and six tiles with card art: Find cards, Deck recommendations, Commanders, Trends, Prices and Tournaments](docs/images/screenshot-landing.webp)

![Searching “cheap green elves that ramp”: the terms it matched, and Llanowar Elves, Elvish Mystic and other cheap green mana elves, each a 100% match](docs/images/screenshot-search.webp)

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/pipeline-dark.svg">
  <img alt="Scryfall, Archidekt and Moxfield, TopDeck.gg and price archives feed the scripts, which keep their data in data/ and the releases and build site/; GitHub Pages serves it, and the browser does the work" src="docs/images/pipeline-light.svg">
</picture>

1. `build_index.py` downloads Scryfall's `oracle_cards`, `oracle_tags` and
   `default_cards` (every printing, for the cheapest price) bulk data and turns
   each card into a sparse binary vector over a term space:
   - colors, types, keywords, subtypes and mana value
   - the tokens it makes ("create two 1/1 white Spirit creature tokens with
     flying" → makes white / Spirit / creature / flying tokens)
   - **oracle tags** from the community [Scryfall Tagger](https://tagger.scryfall.com)
     project, which describe what cards *do*: `tutor-instant`, `hate-nonbasic-land`,
     `removal-artifact`, `token-doubler`, … (~3,000 tags, with their aliases)

   Keywords, subtypes and tags come from the data itself, so new mechanics are
   picked up automatically. The output, `site/index/`, is split so a search
   only fetches what it uses:
   - `meta.json`: the terms, card counts and tag aliases (for parsing queries)
   - `columns.json`: per-card colors, types (and the one it is listed under: front face, lands first), mana value, formats and price (for filters)
   - `t/<term>.json`: which cards have each term (only the query's terms are fetched)
   - `c/<chunk>.json`: names and image ids, 64 cards each; cards are in
     popularity order, so top results come from the first few chunks. A page's cards are spread
     out (a commander's page looks up about 200 in 40-odd chunks), so small chunks waste less:
     about half the bytes of 256-card chunks, for nearly twice the (small) requests
   - The site's own files are fetched with the deploy's version in their address (`?v=`, taken
     from the scripts' own), and from then on read from the browser's cache on every page until the
     next deploy, without a round trip to check them
   - `names.json`, `released.json`: names and first-release dates, only fetched
     for card-name searches and the name/date sorts (and names for the deck pages and watchlist, whose links
     name cards)
   - `aliases.json`: other names cards are printed under (Universes Beyond's: Glittering
     Caves of Aglarond is Gemstone Caverns; Scryfall's `flavor_name` and English
     `printed_name`). Searching one finds the card, though its words would read as a search
     ("cave"), and decklists and the Prices lookup know them too
   - `s/<n>.json`: the cards printed in each set (`meta.json` lists the sets,
     newest first), only fetched to filter by set
2. In the browser, `site/search.js` maps the query to the same terms:
   - a tag matches when all its words (or an alias's) are in the query, after
     folding plurals, verb forms ("drawing" → draw) and a little slang
     ("punishes" → hate, "makes" → create, "steal" → theft, "non-basic" →
     nonbasic, "can't cast" → silence, "win the game" → win condition)
   - related tags form one group where the most specific gets full credit
     ("instant tutors": `tutor-instant` 100%, `tutor` 50%)
   - words that a tag uses describe its target, not the card ("**artifact** hate"
     isn't looking for artifacts)
   - after "makes"/"creates", words describe the token

   Cards are ranked by IDF-weighted query coverage, so rare features count for
   more than common ones. Ties go to the more popular card, by EDHREC rank.
   "under $5", "less than 3 euros" or "budget" (under US$1) in a query sets
   the price limit; prices are each card's cheapest printing.

   For “cheap green elves that ramp”, Elf is the rarest term (694 cards), so it counts for the most; a
   card scores the share of the query's weight it covers:

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.svg">
     <img alt="The query's four groups, Elf (weight 24.0), cheap (15.4), ramp (13.7) and green (6.8), and four cards: Llanowar Elves covers all (100%), Elvish Visionary all but ramp (77%), Cultivate all but Elf (60%), Sol Ring only cheap and ramp (49%)" src="docs/images/search-light.svg">
   </picture>

   Prices are shown in the visitor's currency: guessed from their time zone
   (then browser language), changeable in the top corner, and converted from
   Scryfall's USD prices with [Frankfurter](https://frankfurter.dev). The last rate is kept in the browser
   (`usdRate()`): one from the last week is used at once, and today's is fetched behind it, so no page waits for it.

   **Sort by** reorders results by best match, popularity, release date (first
   printing), price or mana value. Sorted by anything but match, only cards at
   least 75% as good a match as the best one are kept.

   **Browse all search terms** on the page lists every term with its card count.

   Hovering a card shows its name; clicking it opens its details. A
   double-faced card has a button over the top right of its art that turns it
   over (`index/c/` marks the cards with a back face, whose image is the same
   Scryfall id under `back/`).
3. **Deck recommendations** compares a Commander deck with public decks from
   [Archidekt](https://archidekt.com) and [Moxfield](https://moxfield.com):
   - `build_decks.py crawl` downloads decks through Archidekt's API (one request a
     second) into the deck corpus (see [The deck corpus](#the-deck-corpus)): each deck's
     commanders and cards. It takes the recently updated decks first, then takes turns
     through every card that can lead a deck (a new set's too, before EDHREC ranks them): each one with
     fewer than 50 decks, oldest printing first, every day while its card is under 120 days old, weekly
     until it's two years old and monthly after that (new commanders' decks keep coming, and an old card
     with few decks seldom gets a new one: on 2026-12-22, 555 of the daily crawl's 638 searches of
     Archidekt found nothing), then the rest, least recently crawled first, with those not due a search yet
     last. Searches go out at most one
     every 6 seconds on Archidekt and 3 on Moxfield, as well as a second apart: both answer 429 (wait a
     minute, on Archidekt) to a run of searches far sooner than to decks, 82 times that day on Archidekt,
     which cost the crawl more than half its time there.
     `--site moxfield` does the same on Moxfield, whose search finds a commander
     by its own card id (looked up by name) and stops at 10,000 decks, and whose
     decks list printings (turned into oracle ids with Scryfall's
     `default_cards`). A deck's id says where it's from: Archidekt's are
     numbers, Moxfield's strings.
   - Cards banned in Commander now (Scryfall's legality, read on every build) are left out of
     what the decks play, so nothing suggests them (older decks still have Jeweled Lotus).
   - Every build first checks the data for what a database's keys would refuse (`data_checks()`): a deck in two
     corpus files, a deck updated since the fix naming its commander twice, a standing twice in one event, a TopDeck
     profile on two pilot numbers, and more than 1% of tournament card names matching no card. Each prints a
     `Check:` line, or a warning that shows on the deploy's run. They're the keys of the data loaded into SQLite
     (`docs/database.pdf`), which is where the commanders named twice turned up.
   - `build_decks.py build` writes `site/decks/`: one file per commander (or
     partner pair) with its newest 10,000 decks. Each deck is stored as positions
     in that commander's list of cards, most played first, gap-encoded like the
     card index, which comes to about 100 bytes per deck over the wire.
     Deploys gzip every file in `site/decks/` (names unchanged), which takes it to about a third:
     Pages holds 1 GB a site and these are most of it. `getJson()` in `site/page.js` unzips any
     file that starts gzip's way, so local builds stay plain JSON.
     It also counts the decks made each month over all of the commander's decks, not just the
     10,000 kept (`months`).
     `index.json` lists every commander and its deck count. Nearly every page reads it, so it's
     kept small: about 20 KB over the wire (it was 250 KB with the signature cards in it).
     `leaders.json` has just the commanders' names, under a fifth of the size of `names.json`, so a commander's
     page can read its address and show its signature and most played cards without waiting for every card's name.
     The rest of the page (alike commanders, tournaments, combos, the average deck) fills in once those arrive.
     `signatures.json` (about 245 KB), read only when a deck is pasted, has each commander's
     "signature" cards, the ones its decks play far more often than other decks do.
   - In the browser (`site/deck.js`), decks are compared by cosine similarity
     over the cards they play, each weighted by how rare it is among that
     commander's decks (IDF), so Sol Ring and Command Tower count for almost
     nothing. The decks most like yours (those at least 30% as alike as the
     closest, 10 to 100 of them) vote on **cards to add**, by similarity, minus
     half of how often any deck with that commander plays the card, so the list is what decks like yours play more than usual rather than
     staples. **Cards to cut** are yours that similar decks rarely play, shown
     with their images like the cards to add.
   - **Budget**, on cards to add, keeps to a price for each card, or for all of them together, by each card's
     cheapest printing, in the visitor's currency (`budget=`, `spend=all`). Together, `spendOn()` in `site/deck.js`
     picks the up to 15 cards whose scores add up to the most for the money (a knapsack), not just the cheapest or
     the first that fit. Each card then names one of yours to take out for it (`pairCuts()`): the one the most of the
     similar decks playing the add leave out, at least half of them ("Instead of Cultivate, which 12 of the 18 decks
     with this card don't play"), a land only for a land, and each of your cards once. A deck compared with another
     commander's decks gets no such pairs, as those never play its cards.

     <picture>
       <source media="(prefers-color-scheme: dark)" srcset="docs/images/shared-cards-dark.svg">
       <img alt="Two Derevi decks that share only the six cards the most decks play (Sol Ring, Birds of Paradise, ...) are under 1% alike; two that share three cards few decks play (Commander's Sphere, Brainstorm, Chromatic Lantern) are 4% alike" src="docs/images/shared-cards-light.svg">
     </picture>

     <picture>
       <source media="(prefers-color-scheme: dark)" srcset="docs/images/card-weights-dark.svg">
       <img alt="How much sharing a card counts against the share of Derevi decks that play it: Sol Ring (83%) counts 0, Path to Exile (35%) 1.1, Thought Vessel (6%) 7.9, Garruk's Uprising (0.8%) 23.0, Rishkar's Expertise (0.2%) 39.2" src="docs/images/card-weights-light.svg">
     </picture>

     <picture>
       <source media="(prefers-color-scheme: dark)" srcset="docs/images/recommend-dark.svg">
       <img alt="A Derevi deck's 100 most alike decks vote for the cards they play that it doesn't: Wild Growth gets more of the votes than Archivist of Oghma, but twice as many Derevi decks play Wild Growth, so Archivist of Oghma ranks higher" src="docs/images/recommend-light.svg">
     </picture>

   - A commander with tournament results can be matched with its cEDH tournament lists instead
     (buttons beside "compared with": `decks=tournament`, or `decks=topcut` for only those that
     made the top cut, each with `MIN_AVERAGE_DECKS` decks or more): `tournamentPool()` turns
     `results/lists/<key>.json` into a shard, each list named for its record, so cards to add and
     cut and the similar decks (each with a Compare link) come from those lists.
   - A pasted Moxfield or Archidekt link is read by `worker/deck-link.js`, a
     small Cloudflare Worker: neither site's API can be called from another
     site's page (CORS). It fetches just that one deck and returns it as a
     plain decklist, each line naming its printing as the sites' exports do
     (`1 Sol Ring (CMM) 410 *F*`). A link also goes in the address bar (`?deck=<link>`), so
     results can be shared.
   - **Your decks** (the menu beside the deck box) keeps the last 12 decks you got recommendations
     for, in this browser (localStorage), each with its commander's art (the printing its line names, from
     `prices/sets/`, else the usual one) and its name: a link's deck
     name from Moxfield or Archidekt, or a pasted list's commander. Pick one to get its
     recommendations again, or × to forget it. A link is a deck of its own; a pasted list replaces the
     last list pasted for the same commander. A tournament list or average deck you're comparing
     with isn't saved. The menu widens to fit its names (up to the window's width, then they end in
     …), and from 8 decks it scrolls, with its own spindown on a computer.
   - A commander with too few decks is compared with the commander whose
     signature cards the deck plays the most of. That same match powers "decks
     like yours with other commanders".
   - **Packages & combos** shows (Packages | Combos) the packages, or the combos, of the commander's decks that the deck runs (all their cards, or
     at least half: a badge such as "2/4" says how many), linked as on the commander page; a package's own graph shows just
     the cards of it, and of those decks with it add most, that the deck runs. The
     packages are found the first time the section is opened, which takes a moment for a commander
     with thousands of decks.

     ![The packages of Derevi decks that a pasted Derevi deck runs, linked as on the commander page; two it runs only part of have a badge saying how many of their cards it has](docs/images/screenshot-deck-packages.webp)

   - **Lands** (`view=lands`) says how many lands the deck wants, for a deck you paste or link (not a
     tournament list or average deck looked at as yours: those have no basic lands). It's Frank Karsten's
     formula for 99-card decks, with fast mana and spells with a land on the back counting for more
     (`landAdvice()` in `site/deck.js`):

     ```math
     \text{lands} = 31.42 + 3.13\,\bar{m} - \tfrac{3}{4}f - 0.28\,c - \tfrac{1}{2}s
     ```

     - $\bar{m}$: the average mana value of the cards that aren't lands
     - $f$: fast mana, ramp costing 0 or 1 (rituals aside)
     - $c$: the other ramp and card draw costing 2 or less
     - $s$: spells with a land on the back

     Rounded to a whole land. Ramp, rituals and card draw are Scryfall Tagger's `ramp`, `ritual`,
     `card-advantage` and `cantrip` tags. Karsten counts fast mana as 0.28 like any cheap ramp: over 142,000
     public decks in the corpus, at 0.28 cEDH decks played 5 lands under the formula and casual ones 2, and at
     3/4 every bracket is about as far under it (1 to 2 lands). It shows as
     the other tabs do: stat tiles for the suggestion, the deck's count and what decks typically play
     (`medianLands()`, the middle of their land counts; basic lands are what's left of 100 after the commander
     and the other cards: the decks most like yours, the commander's decks, and its top-cut tournament lists when
     it has enough); then, for a deck short of it, **lands to add** (the lands the decks most like it play that it
     doesn't, the most played first) or, over it, **lands to cut** (its lands they play least), 12 at most, as card
     tiles; then **where the number comes from**: the mana curve as a chart ("calls for about 41 lands on its own"),
     and the cards that stand in for lands (fast mana, cheap ramp and card draw, spells with a land on the back),
     a chip each over their tiles ("about 7 lands for these 9"). Numbers are rounded: whole lands, halves for what
     the stand-ins are worth. Decklists keep
     how many copies of each card they have, for the basic lands.

     ![The Lands section for a cEDH Ob Nixilis deck: tiles for 25 lands suggested, its 24 (1 fewer), and the 25 to 26 the decks most like it, Ob Nixilis decks and top-cut tournament lists typically play; then lands to add, the most played by the decks most like it first: Verdant Catacombs, Urza's Saga, Raucous Theater, Great Furnace, Exotic Orchard](docs/images/screenshot-deck-lands.webp)

   - **Bracket** (`view=bracket`) says which of the Commander Brackets the deck's cards allow, as Wizards' update of
     December 14, 2026 has them (`bracketCheck()` in `site/deck.js`), rule by rule, each with the cards that decide it:
     Game Changers (Scryfall's list; none in brackets 1 and 2, up to 3 in 3 with none of the 12 that are permanent fast
     mana, up to 6 in 4 with 3 of them), two-card combos (Commander Spellbook's of two cards needing nothing else, of
     those the commander's decks play) and more than one extra turn (from 4), and mass land denial (only in 5), the last
     two by Scryfall Tagger's tags, with its tutors for context (no bracket limits them). Brackets 1 and 2 differ only
     in a deck's intent, which a list can't show, so it says "1 or 2". Then the brackets the builders of the decks most
     like it gave them (10 or more needed).

   ![Deck recommendations for a Derevi deck compared with top-cut tournament decks: cards to add, each with how many of the most alike top-cut decks play it](docs/images/screenshot-deck.webp)

   Card-overlap similarity was checked against a "functional" similarity over
   the search terms above (tags, keywords, types) by hiding 10 cards of real
   decks and recommending them back. Card overlap alone did best (about 39% of
   hidden cards in the top 20, against 31% for "most played with this
   commander"), so that's all the browser computes.
   **Pages are laid out the same way** (`showSections()` in `site/decks.js`): what a page is about at
   the top, then what narrows it (a commander's build and bracket, as pills), then one row of tabs for its
   sections (underlined, so what's shown looks different from what narrows it; on a phone the row scrolls
   sideways, as the site's own parts do under its name), shown one at a time (`view=` in the address bar), each with a line on what it is and
   the details under "How these are worked out" at the bottom (`pageSections()`): Prices, a
   commander's page, Trends (commanders, cards), Tournaments (commanders, pilots, cards) and a
   deck's recommendations (against a list, cards to add and cut, lands, combos, packages, tournament check, similar
   decks, what it's worth). A section with nothing to show has no button. A hidden section's
   galleries look up and draw their cards when it's first shown (`whenShown()`), and the small card
   tiles in lists (combos, packages) once they're near the screen, so a page loads what it shows:
   Trends' first view is 49 requests, not 157. The files only one section needs wait for it too: the pilots' ranking
   (200 KB) for Pilots, and cards' release dates for a commander's or Tournaments' new cards (`whenNewShown()`).
   **Price tags read the same everywhere** (`priceTag()`): the price now, its change (green up, red
   down), and under it the printing (set, foil) and what it cost then, saying when ("$80.96 30 days
   ago", "before the reprint"); a change in how often a card is played names its period too.
4. **Commanders** (`?commanders`) lists every commander with decks, which
   Trends' filters narrow down; partners show both cards, overlapped, with a swap
   button (⇄, like a double-faced card's flip button) to bring the one behind forward. Each one's
   page (`?commander=<its name>`) shows its signature cards, every card its
   decks play, an average deck and the decklists themselves. The average deck
   takes as many spells and nonbasic lands as the decks play on average (the
   most played of each), then basic lands to make 100, every deck counting the same. It's of the
   public decks of the build and bracket picked, or (`avg=tournament`) every cEDH tournament list
   of the last two years wherever it placed, or (`avg=topcut`) only those that made their event's
   top cut, from `results/lists/` (each needs `MIN_AVERAGE_DECKS` decks). It copies or
   downloads as a plain list, or opens in Deck recommendations against yours ("Compare your
   deck with it": `?deck&from=avg.<commander>&names=<its cards' names, by .>&of=<build>`, a
   link like a tournament list's, the cards in the average deck and not yours, and in yours and
   not it). Its decks are split into **builds** in the
   browser: spherical k-means over the same IDF-weighted cards, leaving out
   lands (they split decks by budget, not plan), one build per 50 decks to
   start, dropping builds under 8% of the decks and merging ones too alike.
   That and the packages are worked out in a Web Worker (`site/deck-worker.js`), so the page shows all the
   decks and can be scrolled and tapped meanwhile; a browser that can't start it works them out on the page.
   A build is named for the Scryfall Tagger tag whose cards it plays the most
   more of than the commander's other decks ("Poison mechanics", "+1/+1
   counters matter"); `build_decks.py build` stores the tags of each
   commander's commonly played cards in its file for this, for commanders with
   enough decks to split. Picking a build narrows everything on the page to it,
   including its **trends**: the cards its decks made in the last 7, 30 or 90
   days play more often than its decks overall, and the new cards (first
   printed in the last 120 days) they've picked up. The page also shows what a
   typical deck costs, its typical bracket, and what its decks are **known
   for**: the Tagger tags whose cards they play far more of than decks in
   general do (`buildTags`' scoring, against every deck instead of the
   commander's own), so Teysa is known for aristocrats even though all her
   builds are. Each links to Trends, filtered to commanders known for it.
   Under its name, for a commander with tournament results, how often it leads a cEDH tournament deck against a
   public one: "In 7.6% of the last year's cEDH tournament decks (5,475) and 0.20% of public decks (1,416): 38
   times as common in tournaments" for Kinnan, from `results/index.json` and `index.json`, which the page loads anyway.

   ![Derevi, Empyrial Tactician's page: its builds and brackets, and the average deck of its top-cut tournament decks](docs/images/screenshot-commander.webp)

   Derevi's 3,132 public decks fall into four builds, each a region of decks that play alike cards:

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/images/builds-dark.svg">
     <img alt="A map of Derevi's public decks, one panel per build: Manaless value (34%), Untapper creature (33%), Synergy flying (19%) and Symmetrical (13%), each in its own region" src="docs/images/builds-light.svg">
   </picture>

   Decks can also be narrowed to a **bracket**, the one each deck's builder
   gave it (most Moxfield decks have one, few Archidekt ones), alone or with a
   build. Brackets go by Wizards' names since December 14, 2026 everywhere on the site (1 Exhibition, 2 Battlecruiser,
   3 Clash, 4 High-Power, 5 Unlimited: `BRACKET_NAMES` in `site/deck.js`). The corpus keeps the number each builder
   gave, most of them before that, when 2 was Core, 3 Upgraded, 4 Optimized and 5 cEDH (the old 4 and 5 are both 5
   now, and the new 4 is the upper end of the old 3), which "How these are worked out" says.
   The build and bracket are in the address bar
   (`?commander=…&build=…&bracket=5`), so a view is a link to share.
   `build_decks.py crawl --bracket 5` fetches just one bracket's decks.

   **Alike commanders** (`view=alike`), for a commander with 10 decks or more: the 12 commanders whose decks
   play the most of the same cards, each with how alike they are and the cards both play that count the most
   (Derevi, Empyrial Tactician: Thrasios & Bruse Tarl 66%, Chulane 53%, Atraxa, Grand Unifier 52%, all playing Noble
   Hierarch). A card leads one of them at most, or Thrasios's dozen partners would fill every cEDH commander's list.
   `commanders_alike()` in `build_decks.py` works it out on every build: each commander is the cards at least 10% of
   its decks play, weighted by that share and by how few commanders' decks play each (IDF, so Sol Ring counts for
   almost nothing), and two are as alike as the cosine between them, as decks are compared on Deck
   recommendations. Each commander's file keeps its list (`alike`). Partners are commanders of their own here.
   A commander with 10 to 49 decks (894 of them, mostly new) gets a first guess, saying so: its few decks are
   matched with the commanders with 50 or more, which alone weigh the cards. On Deck recommendations, a deck
   whose commander has fewer than 50 decks gets those commanders first among the others to compare with.

   A card's details link to its commander page, if it has one, and to its
   page in commander decks (`?card=<its name>`): the commanders whose decks
   play it most often, grouped by what those decks are known for.

   Opened from a commander's page, a card's details also show it **with that
   commander**: its play rate by month among the commander's decks (and, with
   tournament results, its decks' win rate by month against all the
   commander's decks; months with few decks are faded), **Played more with**
   (cards the decks playing it play more often than the commander's decks as a
   whole, e.g. "42% → 48% of decks (595 decks)"), **Wins more with** (cards
   whose tournament decks with both win more than those with only this card,
   over the page's results period, clear differences only, e.g. "26% → 38% win
   rate (412 decks play both, 300 only Jeska's Will)"), **Best finishes**
   (the commander's top 4 finishes over the page's results period whose decks
   played it, best place first, then the biggest event, each with its decklist
   and a Compare link), and a **synergy graph**:
   the card in the middle and around it the cards played with it clearly more than chance (a
   correlation of 0.2 or more between being in a deck, the strongest 12; 8 on a phone). Every line is
   such a correlation, ranked strongest to weakest and drawn by its fifth of the ranking, thick dark
   green to thin pale grey, so a graph's ties are easy to tell apart; dotted lines are pairs
   rarely played together (one or the other: two packages, two color builds). Between the cards around it, only
   pairs that stand out from the rest show (the decks playing a card mostly share one build, so most
   of its partners go together a little); how tournament decks do is the Win rate view's (below). Picking a card in the
   lists or the graph opens it. The page's **Trends** section charts the decks
   made per month, over all of the commander's decks.

   ![Swords to Plowshares in Derevi decks: its synergy graph, the card in the middle and the cards played with it around it; green lines between cards decks play together, dotted lines from Path to Exile to cards its decks rarely play](docs/images/screenshot-synergy.webp)

   ![Swords to Plowshares' play rate in Derevi decks month by month since December 2023, between about 55% and 80%](docs/images/screenshot-overtime.webp)

   Its **Combos & packages** section (worked out the first time it's shown, as it takes a moment for a
   commander with thousands of decks) lists the Commander Spellbook combos its decks play and its
   **packages**: cards its decks play together far more often than chance (`findPackages`), compared
   among decks of the same build, as tuned and with as many Game Changers (`packageGroups`), so cards
   don't go together just for being in the same kind of deck. Packages show as a list ("31% of these
   decks play all of them (412)") or, with 3 or more, as a **graph** (Graph | List; the graph first):
   one node per package run by enough of the build's decks (`packageMap`, the 12 most run; 8 on a
   phone), named for its cards (each one's art in a slice of it, two cards a half each; the name under it, a line a card, cut short
   to fit, shows whole when it's pointed at), every line the correlation between decks running two
   packages, ranked and coloured like the synergy graph's, dotted for either/or packages (different
   builds). Picking a package swaps in its own graph
   (`packageGraph`, "All packages › Displacer Kitten + Teferi" to go back): its cards close around it,
   every pair of them linked whatever its strength (every package's and combo's graph alike: the line shows
   how the package does, in Play rate and in Win rate), and further out the cards decks running it add most (played far
   more by them than by the other decks; 4 on a phone). Picking a card opens it; picking the package in
   the middle opens its details (`openPackage`): its cards and their prices, all of them together at each
   one's cheapest printing, cheaper cards that do the same thing for any of them, its cEDH tournament
   results (as Test a package shows them), and its play rate and tournament win rate by month (as a card's
   Over time). Combos open the same way, with what they make.

   ![The Bloom Tender + Faeburrow Elder package's details: 41% of these decks run all of them, its two cards and their prices, both for their total at their cheapest printings, cheaper cards that do the same thing for Bloom Tender, and its cEDH tournament results with the difference's likely range](docs/images/screenshot-package-details.webp)

   ![Derevi's package map: packages as nodes, each showing half of its two cards' art, linked when the same decks run them, the most linked in the middle; Bloom Tender + Faeburrow Elder pointed at, its name shown and 41% of these decks run all of them (1,493 decks)](docs/images/screenshot-packages.webp)

   ![The Bloom Tender + Faeburrow Elder package's graph: the package in the middle, its two cards beside it linked to each other, and around them the cards decks running it add most, such as Emiel the Blessed, Delney and Noble Hierarch](docs/images/screenshot-package.webp)

   Its **combos** show the same two ways (Graph | List): the graph is the package map for combos, one
   node per combo in 1% of the decks or more (the most played of each group of combos that differ in one
   card; its pieces but the commander, whose art it shows), the combo's pieces and what it makes when
   pointed at, linked when the same decks run two; picking one shows its graph, its pieces and the cards
   decks running it add most.

   Pointing at a line in any of the graphs lights it up and gives its numbers above the graph: in Play
   rate, how many decks play (or run) both its ends and what share of those with each ("Rograkh, Son of
   Rohgahh and Flare of Duplication: 127 of 1,320 decks play both, 88% of the 145 decks with Rograkh, Son
   of Rohgahh and 45% of the 282 decks with Flare of Duplication", `pairCounts`); in Win rate, the win
   rate of the tournament decks with both.

   With enough tournament decks (20 or more in the period), each of the three graphs has a **Play rate |
   Win rate** toggle (the choice carries over from graph to graph). Win rate keeps the same cards and
   layout, but each line shows how the tournament decks playing both its ends do against the rest
   (`winTies`, pulled toward the decks' win rate as for single cards): green for more, red for less,
   darker the clearer, grey dots where fewer than 10 decks play both; pointing at a line gives its
   numbers ("21.0% win rate in 125 decks (all 1,495 decks: 22.2%)"), and a node is ringed green or red
   when its own decks clearly win more or less. Play rate shows only play rates, so tournament results
   are all in Win rate (a node's numbers, when pointed at, still say how its decks do).

   All three graphs (a card's, the package map, a package's) are laid out the same way
   (`layoutGraph`): nodes push each other apart and lines pull the cards they join together (the
   stronger, the closer; either/ors apart), and each node is pulled toward the middle the more lines it
   has, so the most linked sit in the middle and the least at the edges. A node a line runs under is
   moved off it, and the layout is tried from a few starting points until none is; the rare line it
   still can't clear is drawn bending around the node. It's spread to the shape of the room it's drawn
   in (wide on a computer, tall on a phone) and is the same every time for the same data.

   **Tournament results**, for commanders with cEDH decklists on
   [TopDeck.gg](https://topdeck.gg) (where most cEDH tournaments are run), over the last 3, 6, 12 or
   24 months:
   - `build_decks.py results` keeps `results.jsonl.gz`: every EDH tournament of 16 players or more
     with a decklist in it (the build uses the last two years'; older ones stay in the file), each entry's commander, record, standing,
     decklist link, cards and pilot, from [TopDeck.gg's API](https://topdeck.gg/docs/tournaments-v2)
     (`fetch_results()`). It asks for a week of tournaments at a time, 6 seconds apart, from 3 days
     before the newest it has (results and decklists come in after an event starts) to today, and
     saves each week as it arrives, so it can stop and go on; `--days N` fetches the last N days
     again. It's additive: nothing it has is dropped, and a tournament is only replaced by a copy
     with as many decklists or more. Entries without a decklist are skipped (they rarely say which commander either).
   - It needs a TopDeck.gg API key (free, from its developer portal), which the API's terms ask
     to credit with a visible link (the site's footer and tournament pages have one): in
     `data/topdeck_key.txt` or the `TOPDECK_API_KEY` environment variable locally, and as the
     `TOPDECK_API_KEY` repository secret for the daily crawl (`gh secret set TOPDECK_API_KEY`).
   - The first two years came through another site, which gets them from TopDeck
     too, until it stopped answering outside queries in October 2026. Pilots keep that site's
     numbers (each entry also has the player's TopDeck profile); a player new since gets the next
     number, so tournaments should be fetched in one place at a time: the daily crawl.
   - Entries from before profiles were kept often got a number each, so one person could be several
     pilots. The build puts the numbers without a profile under the one with it (`one_pilot()`) when their
     names match but for team tags and case ("Jake McMillan [BAD]", "jake mcmillan") and no two of them were
     at the same event: 866 numbers fold into others. Two numbers that both have a profile are two accounts,
     maybe two people, and stay apart. Each pilot shows under the newest name they played under (`one_name()`).
     "Unknown Player" (and its typo "Unkonwn") is what TopDeck shows for a player who hid their name, on 600-odd
     accounts, so those are unknown pilots: their decks count, but they're no one's in the rankings, the search
     or a commander's pilots.
     `results.jsonl.gz` keeps the entries as they came.
   - `build_decks.py build` writes `results/<file name>.json` per commander:
     how many decks, games, wins and top cuts its decks had in each period,
     the same for the decks that play each card and for each pilot, and its
     newest top 4 finishes with who played them. Cards are matched by name.
   - **Pilots**: who played its decks, and how it does without the 2 who won
     the most: a commander can look strong because of one or two players.
   - **Points per game** count 5 for a win and 1 for a draw; with draws, the
     average deck scores a little over 1.2.
   - Each card's decks are measured against the commander's other decks, not
     against every deck, so a card in strong commanders' decks doesn't look
     good for it. The measure is games won rather than top cuts (a deck plays
     5 to 8 games, but makes a cut once). To keep small samples from shouting,
     both win rates are pulled toward the commander's by 100 games' worth
     before they're compared, and a card's difference only counts as **wins
     more** or **wins less** when it's two standard errors or more, counting
     a deck's games as half as many independent ones (they share a pilot and
     a list). New cards are listed either way, faded when there's too little
     to go on. Decks with a card winning more doesn't prove the card wins
     more: good players pick up new cards first.


   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/images/shrinkage-dark.svg">
     <img alt="What a real difference in win rate shows as, by the games its decks played: a real 10-point difference shows as about 5 at 100 games and nearly 10 by 1,000; dashed where it's under two standard errors" src="docs/images/shrinkage-light.svg">
   </picture>

   - The headline numbers compare the commander's decks with every deck in
     the period: with draws, an average deck wins about a fifth of its games,
     not a quarter.
   - **Test a card or a package**: its example is a random niche card, one
     5 to 25% of the commander's tournament decks play. Pick one or more cards (in the address bar
     as `package=`, by name) to compare the decks that play all of them with those that
     play none, over the chosen period (`packageResults`). The difference is the two win rates' gap as
     they are, with the range the real one most likely lies in (two standard errors either way, `gapTile`)
     as words and a bar around 0: clear when the range leaves out 0, and greyed with "Too few games to be
     sure" when it doesn't, so a side with a handful of decks shows how little it says rather than an
     adjusted number that disagrees with the win rates above it. It needs each tournament deck's cards, so
     `results/lists/<file name>.json` holds them one by one, fetched only when
     a card is picked, with each one's tournament month (`months`).
   - **Made the cut**: among the decks in events with a top cut, the cards whose share of decks
     differs most between those that made it and those that missed it (`cutGroups()` and
     `playedDifferently()`): what they play more, and less, the biggest gap first, 6 at a time
     (**Show more** for the next), among cards at least 15% of either plays, over the period picked. Each card has a dot for each on a 0–100% track, an arrow
     from missed to made, and the gap over its two shares ("21 pts more", "68% vs 47%", each in its dot's
     colour; a line above the rows says how to read them); pointing at, tapping or tabbing to a dot pops up its share and number of decks (dots
     too close to point at apart share one). With a few hundred decks a small gap can be chance, so
     a difference under two standard errors is faded. It reads `results/lists/` too, so it's
     only counting once that's loaded.

   ![Made the cut for Derevi over 6 months: decks that made the cut play more Sink into Stupor, Rejuvenating Springs and Flare of Denial than those that missed it, and less Displacer Kitten, Mox Diamond and Drannith Magistrate](docs/images/screenshot-topcut.webp)

   - Picking **bracket 5** notes each card's tournament result on the page's
     card tiles. **Deck recommendations** gets a **tournament check** when the
     deck's commander has results (your cards whose decks win less, cards
     whose decks win more that you don't play, and **made the cut, or missed it**: your cards whose
     share of decks differs most between those that made the cut and those that missed it, and the
     cards the ones that made it play more that yours doesn't), and notes on cards to add and
     cut. A card's details say how its decks did, with that commander and
     across commanders. Beside **View in commander decks**, **View in
     tournament decks** (`?card=<its name>&decks=tournament`, `&sort=win`)
     opens a page of the commanders whose tournament decks played it in the
     last 3 months (or the shortest period any did), by **Play rate** or
     **Win rate**, e.g. "82% play it (1,102 of 1,348 decks) · 24.1% win
     rate"; commanders with under 10 decks playing it are too few to go on, so
     they come last, faded. Each links to its page's Tournaments tab
     (`results/card-commanders/<block>.json`: for each of 16 cards, each
     commander's decks playing it, their games and wins, in each period,
     fetched when the card is opened).

     ![Rhystic Study in tournament decks: in 62.5% of the last 3 months' 20,156 tournament decks, and the 313 commanders whose decks played it, by play rate: Tivit, King T'Challa, Thrasios & Vial Smasher, Thrasios & Akiri, Malcolm & Tymna and Geist of Saint Thalia, each with 100% of its decks playing it and its win rate](docs/images/screenshot-card-tournaments.webp)

5. **Trends** (`?trends`) shows rising and most popular commanders and cards,
   and new cards, over decks made in the last 7, 30 or 90 days or all time.
   Filters (color identity, where a commander must be exactly the colors
   picked; typical deck price and bracket; a strategy; single commanders or
   partners; a minimum of decks) narrow it to the commanders that pass; the cards are then those commanders' decks'. Rising compares a share
   of the window's decks with the share of all decks, relative to it, so a
   commander or card going from 1% to 4% beats one going from 60% to 66%.
   - **Combos** (the third tab): Commander Spellbook's combos the decks play every card of (the
     commander counting), as rising, most played and new (with a card first printed in the last few
     months), combos that differ in one card shown as one, as on a commander's page. Rising needs a
     tenth more of the window's decks than of all decks and 0.2% of the window's decks (combos are far
     rarer than cards). `trend-combos.json` counts the 3,000 most played combos' decks by the
     commander's color identity and window, so the color filter narrows combos exactly; the other
     filters don't. Each combo's **How it works** opens its steps, as on a commander's page, and
     **Commanders playing it** the 24 commanders whose decks play it most (their decks and share), each
     linked to its page's combos, both from `trend-combo-details/<block>.json` (100 combos a file,
     fetched when one of them is opened). On a commander's page, each combo's **Decks playing it** lists
     the newest of the decks shown that play it, linked like the decklists.
   - The crawler keeps each deck's creation date (and fills it in for decks it
     already had from the search listings it reads anyway). Archidekt decks
     crawled before dates were kept get the date of the last dated deck before
     them, as Archidekt numbers decks as they're made. Each window starts on a
     date, and every deck falls in or out by when it was made.
   - `trends.json` holds each commander's decks made per window, price,
     bracket and themes, plus exact card counts over all decks, for the
     unfiltered page. Each commander's cards that at least 15% of its decks
     play in some window are split two ways, so a page fetches only what it
     needs: `trend-cards/<color identity>.json` for a filtered page (a color
     filter keeps one of the 32), and `card-commanders/<block>.json` for a
     card's page (the commanders playing each of 16 cards). The Commanders and
     Tournaments tabs fetch `trends.json` only once their filters are used.
6. **Tournaments** (`?tournaments`) ranks every commander with tournament
   decks by decks, points per game, share of games won or share of decks making the top cut,
   each against every deck's, over the last 3, 6, 12 or 24 months. A commander picked here (or on a
   pilot's page) opens on its page's Tournaments tab with its cEDH decks (bracket 5) picked
   (`tournamentLink`). Its cards are
   compared across commanders without letting commanders count: `pooled()` in
   `build_decks.py` takes, for each commander with 3 or more decks with a card
   and without it, the difference in games won between them, and averages
   those differences weighted by how much each can be trusted, then pulls the
   result toward none by 100 games' worth (`results/index.json`).
   The commanders can be narrowed with Trends' filters, less the ones that
   don't fit tournament decks (bracket: they're all cEDH; deck price: a
   casual deck's; minimum decks: the table has its own), and the period,
   sort and filters are in the address bar. Above it, **the last 30 days**: the
   commander with the most points per game (20 decks or more), the breakout
   (the most decks for its share of the 90 days before) and the one whose
   points per game rose most (15 decks or more on each side), three different
   ones (`highlights()`).
   - **Pilots** ranks the players with 5 or more tournament decks in two years
     (`results/ranking.json`) by match points, points per game, games won or
     top cuts. The search at the top of the tab finds pilots by name, with the
     commanders they play (`results/pilots.json`: each pilot's decks of each
     commander). A commander's page lists all its pilots in the period it shows. A pilot's page (`?tournaments&pilot=<number>`)
     is their profile: their main commander, rank by match points, best finish
     (the highest place for the field's size), record against every deck's,
     what they play and how they do on it, who they're **often at the same events** with (`pilot_rivals()`: the 8
     pilots with 5 decks or more they've met at the most events, 3 or more, and at how many they placed higher;
     decklists say who played, not who beat whom), and
     every deck they played, from `results/pilots/<block>.json` (64 players a
     file, by their number: see `fetch_results()`).
   - **Favorite cards** (`pilot_cards()`): the cards in more of a pilot's decks
     than if their decks were like other decks of the same commanders, from 2
     of their decks or more, with their games won with each card and without.
   - **List over time**, for each commander a pilot played 2 or more times:
     their games won in their earlier events against their later ones; the
     cards in some of their lists but not all, with their games won with each
     and without (the clearest differences first: a difference counts for more
     with more games on both sides); and event by event, what they added and
     cut since the list before. All from `results/lists/`, in the browser.
   - **Compare** on any tournament deck (a pilot's, or a commander's best
     finishes) compares your deck with it in Deck recommendations
     (`?deck&from=<commander>.<its tournament's TopDeck id>.<standing>&pilot=<number>`: a deck is its event and
     standing, as `results/lists/` lists them, since its place there changes as events age out of the two years
     and a day and standing repeat for a fifth of decks): the cards
     in their list and not yours, and in yours and not theirs, each ranked by
     how the commander's tournament decks with it did against those without
     (as on its page), so the first are what to add and what to cut. The list
     comes from the cards kept for it in `results/lists/`, since almost every
     decklist is on TopDeck, which Deck recommendations can't read; it can
     also get recommendations for that list itself (without saving it as yours).

   A card can stand for a style of deck: within Kinnan, the creature-heavy
   lists win more than the ones with Force of Will and Mana Vault. So these
   say what winning decks play, not that a card wins on its own, and the page
   says so.


   ![Tournaments: the last 30 days' best results, breakout and rising commanders, the period's numbers, and every commander ranked by decks](docs/images/screenshot-tournaments.webp)

7. **Prices** (`?prices`) shows the printings whose prices rose and fell the most over 7, 30 or
   90 days or a year, and the reserve list, from the price history below. The finish (nonfoil, or
   foil and etched), a price ("$5 and up": at least that on both days, so a 10-cent card doesn't
   top the list going to $5) and **Filters** like the card search's (color identity, mana value,
   format, and the printing's set) go in the address bar (`?prices&w=90&finish=foil&price=20&c=G`).
   The page shows one section at a time, picked under the card lookup (`view=` in the address bar):
   Rising & falling, Spec buys, Buyouts, Tournament spikes, Reprints, Reserve list and Watchlist,
   each with only the controls that apply to it, a line on what it is, and the details under "How
   these are worked out". Each section fetches its data the first time it shows, so the first one
   isn't held up by the rest (Spec buys alone needs over a MB of Trends' data).
   The prices to pick are round amounts of the visitor's currency (C$1, C$5, C$20, C$100), each
   the nearest 1, 2 or 5 times a power of ten to US$1, $5, $20 and $100. Foil printings' tiles
   shimmer like the foil in a card's details, which open on the foil price.


   ![Smothering Tithe's details: its price, up 176% since 2023, and every day's price since its Commander Masters printing](docs/images/screenshot-prices.webp)

   - `build_prices.py site` writes `site/prices/`. A printing's price there is the median of its
     last 3 days within a week, so one odd day doesn't make it rise or fall. `movers-<days>.json`
     keeps the 150 biggest rises and falls of each finish and band of prices (from 50 cents to
     $200 and up, 9 bands), and the size of change each band's list stops at. The page cuts a list
     where the first of its bands runs out, so a list for any amount is never missing a printing
     (about 300 KB a period).
   - **Reserve list**: one of every card on it (its cheapest nonfoil printing) over time, and each
     printing, rising, falling or most expensive.
   - A card's details chart its printing's price (nonfoil or foil, as picked) over 3 months, a
     year, 3 years or all of it, from `prices/p/<first 3 characters of its Scryfall id>.json`
     (4,096 files: the id is the key, so a card's chart reads one file of about 25 KB, never the
     rest). Between our days, a lighter line is estimated (below), a day at a time back to 2010
     or the printing's release; lines across stretches with no prices at all are dashed.
   - Prices aren't split by condition, so a card that rarely sells (Tabernacle) can swing with
     which copies sold; the page says so.
   - **Look up a card** at the top finds cards by name (most played first, names starting with
     what's typed before the rest) and opens one's details, with its price history.
   - Over the chart, how much its price changed in 30 days, a year, and since its first price
     (when that's 2 years back or more).
   - **Reserve list** has a button for every printing or just the tournament-legal ones (not
     Collectors' Edition's, 30th Anniversary's, gold-bordered or oversized: Scryfall's
     `memorabilia` sets), each with its own total over time (`rl=legal` in the address bar).
   - **Spec buys and buyouts**: cards new Commander decks play far more than usual (1.5 times their
     share of all decks, in 0.3% of the last 30 days' decks or more) whose price barely moved (under
     10%), and cards whose price rose 30% or more while new decks play them no more than usual
     (a buyout, speculation, or another format), from Trends' data and `prices/cards.json`.
   - **Tournament spikes**: cards in 1.5 times their year's share of cEDH tournament decks over
     the last 90 days (30 decks or more), with their 90-day price change.
   - **Reprinted lately**: cards with a new paper printing out in the last 120 days, and how the
     older printing that was cheapest 45 days before it came out has moved since
     (`prices/reprints.json`), the biggest falls first.
   - **Watchlist**: ☆ in a card's details watches that printing and finish (kept in the browser);
     the Prices tab lists them with their 30-day and 1-year changes, and copies a link to the list
     (`?prices&watch=<card's name>.<printing>.<0 nonfoil, 1 foil>,…`) that opens it for someone else. Each
     printing keeps its card's name, as a card's number changes; one watched before that looks its name up on
     Scryfall by the printing, once (`watchedCards()`).
   - **Cheaper cards that do the same thing**, in a card's details, for cards at $5 or more: the
     same main type, within its color identity, half its price or less, with most of its Scryfall
     Tagger tags (each weighted by how rare it is), from `prices/alts/<n>.json`.
   - **Deck recommendations** also say what a deck is worth: each card at the printing its line
     names (`1 Sol Ring (CMM) 400 *F*`: set, collector number, `*F*` foil or `*E*` etched, as
     Moxfield and Archidekt export them, or a pasted link), else at its cheapest, now, up or down
     how much over 7 days, 30 days, 90 days or a year as picked (`w=`, over the cards priced
     then), and every card by price (the default) or the ones rising or falling most in that time (`order=`). The
     printings' prices are in `prices/sets/set-<code>.json` (one file per set, so a deck fetches
     only its sets'), the cheapest in `prices/cards.json` (each card's cheapest price now, 7, 30, 90 and
     365 days before, by card number).

## Updating card data

GitHub Actions rebuilds the index and redeploys four times a day (twice in each **Crawl decks** run, below)
and every Monday. To update right away (e.g. on a set's release day), open **Actions → Build and deploy → Run
workflow**. Pages deploys a commit only once (deploying it again reports success and changes
nothing), so each deploy is of a commit of its own: the run's files in a new commit on top of it that
no branch points to. About one in eight of those fails at once ("deployment_failed", Pages' "try again
later"), so the deploy tries again with a new commit, up to 3 times. It then waits for the live site to
serve it, and fails if it doesn't.

The deck corpus is too big for git, so it lives on the `deck-corpus` release.
**Actions → Crawl decks** adds to it twice a day. It's scheduled for 22:17 and 10:17 UTC, but GitHub starts it
hours late (3 to 12.5 hours so far); a run that starts while the other is still going waits for it. Each adds the day's prices and deploys them first (live about 15
minutes after it starts), then crawls the day's tournament results, then both sites at once for 4.8
hours (`--site both`: each at its own pace, so each gets the whole time), then redeploys so Trends
stays current. To grow it faster, crawl locally:

```
gh release download deck-corpus --dir data --pattern 'decks-[0-9]*' --pattern decks-cards.json --pattern crawl_state.json --pattern results.jsonl.gz
python scripts/build_decks.py crawl --hours 24      # stop with Ctrl+C and resume any time
python scripts/build_index.py                       # Moxfield needs default_cards.jsonl.gz first
python scripts/build_decks.py crawl --site moxfield --hours 24
python scripts/build_decks.py crawl --site both --hours 24      # or the two at once
```

When a crawl stops (Ctrl+C, or its hours run out) it uploads the corpus, crawl
state and tournament results to the release (and starts a deploy, so the site
has them), after first merging in any decks and tournaments the release has
that it doesn't (the daily crawl's, say), so an upload never loses any.
`--no-upload` skips that; `python scripts/build_decks.py share` does it on its own. The
daily crawl uploads the same way, since a local crawl may have uploaded while it
ran: replacing the release's files outright would lose what arrived meanwhile.

To fill in commanders the corpus barely has, top up the most played ones (by
EDHREC rank) to a number of decks each, several at a time. Run one crawl at a
time (`--site both` is one): they share `decks-new.jsonl.gz` and the crawl state, and Archidekt answers 429 (everything pauses)
past about 3 requests a second. Moxfield sometimes lets 8 a second through, but often
answers 429 at that rate too, so 2 or 3 gets more decks over a long run. For a long local
crawl, pause the daily one so they don't crawl (and fetch tournaments) side by side:
`gh workflow disable crawl.yml`, then `gh workflow enable crawl.yml` once it has uploaded.

```
python scripts/build_decks.py crawl --top 3500 --per-commander 5 --rate 2    # enough for every commander first
python scripts/build_decks.py crawl --top 3500 --per-commander 20 --rate 2   # then more
python scripts/build_decks.py crawl --only "Atraxa, Praetors' Voice" --per-commander 3000 --rate 2   # one commander's newest 3,000
python scripts/build_decks.py crawl --only "Derevi, Empyrial Tactician" --bracket 5 --per-commander 1000   # just its bracket 5 decks
```

### The deck corpus

The corpus is split by commander into 64 files, `decks-00.jsonl.gz` to `decks-63.jsonl.gz`
(every deck of a commander or partner pair is in the same one), so no file nears GitHub's 2 GB
limit for a release asset, and a build holds one at a time (a full build peaks at 3.5 GB of
memory, from 11 GB with one file). A deck lists its cards as numbers in `decks-cards.json`, a
list of oracle ids that's only added to, so a card's number never changes: 640,000 decks take
101 MB, from 746 MB as oracle ids.

A crawl doesn't load the decks, just what it needs to know of each (its id, last update and
commanders). It appends what it fetches to `decks-new.jsonl.gz`, which `share` and `build` fold
into the 64 files: of each deck's copies, the one updated last wins. The release's copy of the
corpus is folded in the same way before an upload. Card numbers that two crawls gave new cards
differently are matched up then too.

A deck found gone (deleted, made private) keeps its record with `"removed"`: the date it was
found gone. Builds leave it out, and a newer version brings it back. `build_decks.py delta FILE`
folds in a file of decks (as the crawl saves them) and notes such as `{"id": …, "removed":
"2026-10-30"}`, which is how a feed of changes (say, a site's daily export) would come in.

The corpus from before it was split, `decks.jsonl.gz`, is folded in the same way when it's there,
then kept as `decks-backup.jsonl.gz` (on the release too).

## Price history

`build_prices.py` keeps `prices.jsonl.gz` on the `price-history` release: the price of every paper
printing on every day it has, nonfoil, foil and etched each on its own, in US dollars (TCGplayer)
and euros (Cardmarket). The Prices tab and card details read it (see **Prices** above).

- **Crawl decks** adds the day's prices from Scryfall's `default_cards` every day
  (`build_prices.py snapshot`), dated by when Scryfall made the file, and deploys them before it
  crawls decks. Scryfall makes it twice a day (about 09:05 and 21:05 UTC in summer, 10:05 and 22:05
  in winter); the crawl runs before the morning one, so each run adds the day before. The
  second run, at 10:17 UTC, takes them too: a day can only be taken until the next morning's file, and once
  the crawl started 31 hours after the one before and missed a day (2026-11-30).
- `python scripts/build_prices.py backfill` adds every older day it can find: the Wayback Machine's copies of
  Scryfall's bulk files (a day each, 2023 on; older ones are cut off or have no prices), of
  MTGJSON's `AllPrices` (90 days each, from late 2021 and early 2023), its `cardPrices.csv` and
  MTGJSON 4's `AllPrintings` (a day each, back to November 2020), then MTGJSON's current 90 days.
  Run it again any time: it only fetches files it hasn't imported (or found cut off).
  `--no-upload` keeps it local.
  It also reads two Hugging Face datasets: MTGJSON's 90 days as of September 2026 (every day from
  June 22, 2026), and Scryfall's `default_cards` uploaded now and then from December 2025 to March
  2026 (a day each, the day it was uploaded). Those are Parquet files, so they need `pyarrow`
  (`pip install pyarrow`); nothing else does.
- Where Scryfall and MTGJSON both have a week, their prices match (the same median, 97% of US
  prices within 10%).
- **Estimates between our days**: `python scripts/build_prices.py goldfish --hours 24` fetches another
  price guide's daily history (back to 2010) of every printing at 50 cents or more (`--least 1`:
  every printing with a price) and the whole reserve list, the reserve list first, then the
  priciest, one request every 2 seconds, into
  `goldfish.jsonl` (a line per printing and finish as it arrives: stop and run it again any time;
  `python scripts/build_prices.py goldfish --stop` stops a crawl running elsewhere, or Ctrl+C it).
  `--workers 3` runs 3 side by side, each taking every third printing into its own
  `goldfish.<n>.jsonl`, merged in when they stop; each still waits 2 seconds between requests.
  It finds each printing by the guide's set codes (`scripts/goldfish_sets.json`, from its set pages, by
  name or else by code) and, for a name printed more than once in a set, the card's page. Sets
  it has no page of (The List, promo sets, Fallout) and printings not found that way are looked
  for on the card's own page (by a set of it there, ours, or its search), which lists every
  printing in every set: by set, collector number, finish and variant (a promo set's stamped
  or prerelease printing is a variant in the set it's from, or in the guide's own promo sets). A
  history whose latest price isn't near ours (within a factor of 2, or 5 when the printing is
  sure) is taken for another printing and skipped. Its prices are its own measure, 0 to 20% off
  TCGplayer's depending on the year, so they're never stored as ours: `site` scales them to meet
  ours on each of our days (the ratio a straight line from one of our days to the next) and uses
  them only between, marked as estimates. The site gets every day's estimate, kept where it moved
  1% or more (`daily()`: flat in between, invisible at a chart's size), which keeps all of them
  to about 25 KB per file gzipped. `site` works them out with numpy (`pip install numpy`).
- Only changes are stored: each printing's prices are lists of `[day, cents]`, a point only where
  the price changed since the day before (null when it stopped having one). The first line lists
  the days and where each came from. A day with none of a price at all (MTGJSON has a few days
  without Cardmarket's, or TCGplayer's) keeps every printing's price from the day before. A day
  already in it is never replaced, and both commands merge with the release's copy before
  uploading, like the deck corpus.

## The deck link Worker

Deploy it once to a free Cloudflare account, then put the URL it prints in
`DECK_LINK` in `site/deck-page.js`:

```
cd worker
npx wrangler login
npx wrangler deploy
```

It only answers the site (and localhost, for testing), and only fetches Moxfield and
Archidekt deck pages, one per request, cached for 10 minutes.

## Running locally

Python 3.11+ (standard library only):

```
python scripts/build_index.py              # download data + build site/index/ (~1 min)
gh release download deck-corpus --dir data --pattern 'decks-[0-9]*' --pattern decks-cards.json
gh release download deck-corpus --dir data --pattern results.jsonl.gz   # tournament results (optional)
python scripts/build_decks.py build        # site/decks/, for Find similar decks
gh release download price-history --dir data --pattern prices.jsonl.gz
python scripts/build_prices.py site        # site/prices/, for Prices and price charts
python scripts/serve.py                    # http://localhost:8000, changes show on a plain refresh
```

The scripts run from anywhere: they read and write their data in `data/` (not in git) and build
into `site/`.

Tests: `python tests/test_build_index.py`, `python tests/test_build_decks.py`, `python tests/test_build_prices.py`
and `node --test` (Node 24). `tests/index.test.mjs` runs known searches ("board wipe", "token doubler")
on the built `site/index/` and checks they still find their staples, and that the tags Lands reads are
still there: Scryfall's tags change under us. It's skipped until the index is built; the deploy runs it
after building it, and a failure warns on the run rather than holding the deploy back.

## Colors

The palette is the `:root` blocks at the top of `site/index.html`'s stylesheet, light and dark (the default). Text on
any of its papers, on the page itself out to its edges, and on a pressed button's green, is at least 4.5:1 (WCAG AA): brass that's read rather than
ornament is `--brass-text`, and green that's read is `--link`, not `--accent`, which is for fills.

### Type and spacing

Every size of text is one of seven (`--fs-xs` to `--fs-3xl`: 13, 15, 17, 20, 24, 32 and 48 px; body text is `--fs-m`, 16 px
on a phone), and every gap, margin and padding over 2 px one of seven (`--sp-1` to `--sp-7`: 4, 8, 12, 16, 24, 32 and
48 px). Headings go by level: a page's name 32 (the site's own up to 48, and larger on the landing page), a section 24, a
part of one 20, a group of cards 17. Buttons, tabs and card names are 15 or 17; counts and notes 13.
A section (`.panel`) has no frame of its own, only a hairline between it and the next: frames are for what's in it (cards,
rows, figures).

A commander's page opens on its art (Scryfall's art crop; partners' side by side), as wide as the window, with the name
and figures over it (`.opening`). A scrim keeps that text at 5:1 or better over any art, so its colors are the same in
both themes; the card beside it carries the artist's credit.

## Files

- `scripts/build_index.py`: downloads data from Scryfall, vectorizes the cards, writes the index
- `scripts/build_decks.py`: crawls Archidekt and Moxfield decks and TopDeck.gg's tournament results, writes the per-commander deck files
- `scripts/build_prices.py`: keeps the price history of every printing (daily from Scryfall, backfilled from archives)
- `scripts/serve.py`: serves `site/` locally
- `tests/`: the scripts' and the site's self-checks
- `data/`: Scryfall downloads, the deck corpus, tournament results and price history (local, gitignored;
  the corpora live on the `deck-corpus` and `price-history` releases)
- `docs/database.pdf`: the data in `data/` as an ER diagram and relational schema, with the keys and
  functional dependencies checked against the data (`pdflatex database.tex` in `docs/` redraws it)
- `docs/`: background reading (vector space search), and the README's images (`docs/images/`):
  `python docs/figures/make_figures.py` redraws the diagrams and charts from the locally built site
  (with the site's own code, so the numbers match it; needs matplotlib and scikit-learn), and
  `python docs/figures/screenshots.py` retakes the screenshots while `scripts/serve.py` runs (Playwright)
- `site/index.html`: the page's markup and styles, and which scripts each part of the site needs, asked for at once
- `site/app.js`: the shell (theme, currency, which part shows); it fetches the script of the part the address asks for,
  so the landing page reads 7 KB of script and no page reads another's:
  `search-page.js`, `deck-page.js`, `commander-page.js`, `card-page.js`, `tournaments-page.js`, `trends-page.js`, `prices-page.js`
- What those share: `site/page.js` (elements, data files, the address), `tiles.js` (cards' data, pictures and tiles),
  `decks.js` (names, links, the deck data, galleries, a page's sections), `results.js` (tournament results),
  `trends.js`, `prices.js` (with the watchlist), `graphs.js` and `charts.js`. They import only downwards, never in a circle
- `site/card-dialog.js`: a card's details, over any page; fetched a few seconds after the page, or at the first click
- `site/search.js`: query parsing and ranking
- `site/deck-worker.js`: works out builds and packages with `deck.js` in a Web Worker, so the page never freezes for them
- `site/deck.js`: decklist parsing, similar decks, recommendations, builds, trends and tournament results
- `worker/deck-link.js`: Cloudflare Worker that turns a deck link into a decklist
- `site/currency.js`: currency detection, exchange rate and price formatting
- `.github/workflows/deploy.yml`: rebuild and GitHub Pages deploy (on a push, from the crawl, weekly). A
  deploy from the crawl then tells MTGSpecBuy the day's prices are live (its daily check starts on that),
  with the token in the `SPECBUY_DISPATCH` secret; without it, that step is skipped
- `.github/workflows/crawl.yml`: twice a day, the price snapshot and a deploy, then tournament results and the deck crawl, then a deploy
- `.github/workflows/changelog.yml` and `.github/changelog.py`: post each push's code changes (to `site/`,
  `scripts/` or `worker/`, by commit title) to the PlainSight Discord channel, through the webhook in the
  `DISCORD_CHANGELOG` secret

Card data and images come from [Scryfall](https://scryfall.com), decklists from
[Archidekt](https://archidekt.com) and [Moxfield](https://moxfield.com), tournament data provided by
[TopDeck.gg](https://topdeck.gg). PlainSight is
unofficial Fan Content permitted under the Fan Content Policy. Not
approved/endorsed by Wizards. Portions of the materials used are property of
Wizards of the Coast. ©Wizards of the Coast LLC.
