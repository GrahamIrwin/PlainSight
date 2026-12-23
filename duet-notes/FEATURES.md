# Feature ideas

Ideas that fit a free static site and the data PlainSight already builds: Scryfall's bulk data (with
Tagger's tags and the Game Changers list), the per-commander deck files, the cEDH tournament results and
the price history. None needs a server, a key or a new crawl. Shelved ideas aren't repeated here (an
"optimal deck" from a win-rate model; skill-adjusted "wins more or less" lists).

Each has: who it's for, the data (and whether it exists), a rough design, difficulty (S/M/L) and a suggested
model and effort for building it. **Top 3 are marked ★**, in order.

---

## 1. ★ Bracket check for a pasted deck (prototype on `duet/feature-bracket-check`)

**What and who:** a section of Deck recommendations that says which Commander bracket the deck's cards
allow under the bracket rules as they stand (Wizards' update of 2026-12-14), and what the decks most
like it call themselves. For anyone about to sit down at a table and say a number: casual players most of
all, since the rules changed eight days ago (brackets renamed, the old 4 and 5 merged, Game Changer limits
of 3 and 6, a "permanent fast mana" category).

**Data:** all there. `meta.game_changers` (Scryfall's list, rebuilt weekly); Tagger's
`tag:mass-land-denial` and `tag:extra-turn` (and `tag:tutor`, for information); the commander file's
Commander Spellbook combos (two-card ones are those with two cards and no other pieces); the brackets
decks' builders gave them, in the same file. The 12 "permanent fast mana" Game Changers are named in
Wizards' article; they'd be a short list in `deck.js` until Scryfall marks them.

**Design:** the lowest bracket the cards allow, as a stat tile ("Bracket 3, Clash"), then a row per rule
with what in the deck decides it, each with its cards as small tiles: Game Changers (with how many are
permanent fast mana), two-card combos, mass land denial, extra turns, and tutors (no limit, shown for
context). Then "Decks like yours": the brackets the most alike decks' builders gave them ("31 of the 60 that
give one: bracket 4"), with a note that builders picked those before the update. A bracket's intent rules
(how many turns before a win, bracket 1's theme) can't be read from a list, so the section says so.

**Difficulty:** S to M. **Build with:** a mid-size model at medium effort; the rules are small, the care is in
wording and sample sizes.

## 2. ★ Upgrade on a budget

**What and who:** on Deck recommendations, a price limit on cards to add ("under $5 each", or a total
budget), each add paired with the cut that similar decks make room for it with. For the many players
upgrading a precon or a casual deck on a budget.

**Data:** there: recommendations already have a score per card, `columns.price` has each card's cheapest
price, and cards to cut are ranked. Pairing an add with a cut: for the similar decks that play the add,
which of your cards they leave out most.

**Design:** a "Budget" field beside the cards-to-add type chips (in the visitor's currency, as the search's
price filter is), and in the total mode, the best adds whose sum fits, greedily by score per dollar. Each tile
says "instead of Cultivate (12 of the 18 decks with it don't play Cultivate)".

**Difficulty:** S (per-card limit) to M (paired cuts, total budget). **Build with:** mid-size model, medium effort.

## 3. ★ Precon upgrade guide

**What and who:** for a commander that leads a precon, what the decks built from that precon change:
the cards they add and cut most, and the order people make the changes in (decks barely changed from it
against decks far from it). For new players with a precon in hand, the biggest group of Commander
players.

**Data:** there: each commander file has its precon's cards (`precon`), and every deck's cards, so a deck's
distance from the precon is how many of its cards it still has. Prices give each step's cost.

**Design:** a "From the precon" section on the commander page (only for commanders with one): three
steps by how far decks have moved (a few changes, half the deck, a new deck), each listing the most
common adds and cuts with counts ("added by 41% of decks that kept most of the precon (310 decks)"), and the
total cost of the first step's adds.

**Difficulty:** M. **Build with:** a stronger model at medium effort (choosing the steps well is the work).

---

## 4. Opening-hand odds on Lands

**What and who:** under the Lands section's suggestion, the chance of 2 to 4 lands in an opening seven,
and of hitting a land drop each turn to 4, with the deck's lands and with the suggested count. Players
tuning their mana.

**Data:** the deck's land count (already worked out); plain hypergeometric arithmetic, no data file.

**Design:** a small table (deck's count vs suggested), with a sentence such as "With 37 lands, 82% of
opening hands have 2 to 4 lands; with 34, 77%." Mulligan rules (one free) as a note.

**Difficulty:** S. **Build with:** small model, low effort.

## 5. Collection-aware recommendations

**What and who:** paste or upload the cards you own once (kept in the browser), then cards to add can be
narrowed to cards you own, or shown with an "owned" mark. For players building from their binder.

**Data:** the existing name lookup reads a pasted collection the way it reads a decklist (Moxfield and
Archidekt export collections in the same line format).

**Design:** a "Your cards" box beside Your decks; a "Cards I own" chip on cards to add and on a commander's
average deck ("you own 71 of these 99").

**Difficulty:** M. **Build with:** mid-size model, medium effort (localStorage size: a 10,000-card collection is
about 40 KB as card numbers, but numbers change between deploys, so it has to keep names).

## 6. Similar cards, for every card

**What and who:** in a card's details, the cards with the most of the same Tagger tags and types, at any
price (today's "cheaper cards that do the same thing" only shows for cards at $5 or more, cheaper ones only).
For deck builders looking for redundancy.

**Data:** the search index's terms are each card's tags; the build already does this for `prices/alts/`, so it's
a second, unfiltered list in the same files, or worked out in the browser from the term postings a card's tags
need (a few dozen small files).

**Difficulty:** M. **Build with:** mid-size model, medium effort.

## 7. A new set's first weeks

**What and who:** a page per new set: its cards by how many new decks play them, which commanders
picked each up, and how their prices have moved since release. For players and speculators in the weeks after
a release.

**Data:** there: `released.json`, Trends' new cards per window, `card-commanders/`, and `prices/`.

**Design:** Trends' "New cards" view grouped by set, with the set's art and release date, and each card's price
since release beside its play rate.

**Difficulty:** M. **Build with:** mid-size model, medium effort.

## 8. Commander side by side

**What and who:** two commanders' pages in one: the cards both play and how much, the ones only one
plays, typical price and bracket. For players choosing between two commanders (and for alike commanders'
links: "compare").

**Data:** two commander files, already per commander.

**Difficulty:** M. **Build with:** mid-size model, medium effort.

## 9. cEDH metagame share over time

**What and who:** each cEDH commander's share of tournament decks month by month, and the field's size: who's
rising and falling in tournaments, not only in public decks. For competitive players.

**Data:** the results lists keep each deck's month; the index has commanders' totals per window. A small new
file from the build (commander × month counts) would avoid fetching every commander's lists.

**Difficulty:** M (a build output, so a deploy to see it). **Build with:** mid-size model, medium effort.

## 10. Deck value over time

**What and who:** a chart of what a pasted deck has cost over the last year, at the printings it names (or its
cheapest), and which cards moved it most. For players watching what their deck is worth.

**Data:** price history exists per printing, but one file per 3 characters of id: a 100-card deck could need
70-odd files of about 25 KB. A per-card monthly series (built once, a few MB total, split like the chunks) would
make it one or two fetches.

**Difficulty:** M to L. **Build with:** stronger model, medium effort.

## 11. Watchlist changes since your last visit

**What and who:** the Prices tab's watchlist remembers when you last looked and opens with what moved since:
"3 of your 12 printings moved 10% or more since Dec 15". For anyone who uses the watchlist.

**Data:** the watchlist already reads each printing's history; store the date and prices of the last visit in
localStorage.

**Difficulty:** S. **Build with:** small model, low effort.

## 12. Offline and instant repeat visits

**What and who:** a service worker that keeps the site's code and its small index files, so a repeat visit opens
with no network wait and the card search works offline. For phone users, the slow 4G case above.

**Data:** none new. The deploy's version (`?v=`) names the cache.

**Difficulty:** M (caching is easy to get subtly wrong; needs a way out on a new deploy). **Build with:** stronger
model, medium effort.

## 13. Precise "decks playing it" for a card across brackets

**What and who:** a card's page split by the brackets its decks' builders give them: "Rhystic Study: 64% of
bracket 4 decks, 18% of bracket 2". For players deciding whether a card fits a table.

**Data:** `card-commanders/` counts decks per commander, not per bracket; the build would add the bracket
split to those rows (a small build change).

**Difficulty:** M. **Build with:** mid-size model, medium effort.

---

### Why these three

- **Bracket check** answers the question every Commander table asks now, on the page people already paste
  decks into, from data that's all there, and the rules changed this month, so the site can be first with a
  clear answer. It's also small enough to build well in one go.
- **Upgrade on a budget** turns the existing recommendations into the decision most players face.
- **Precon upgrade guide** serves the biggest group of players with something the site's data can say better
  than an article can.
