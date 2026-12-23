# Collecting more decks

Graham's question: the corpus isn't growing nearly as fast as decks are made. Why, and how to collect far
more while staying free, polite to Archidekt and Moxfield, and additive.

**Short answer:** the daily crawl spends most of its Archidekt time either waiting out 429s or searching
for old commanders that have no new decks. Fixing those two, and crawling both sites at the same time
instead of one after the other, should take it from about 9,200 decks a day to roughly 20,000 at the same
per-site pace. Going well past that needs more crawl hours each day, which is Graham's call (options below).

Everything here comes from the log of the 2026-12-22 run of **Crawl decks** (run 50961869584) and the
corpus on the `deck-corpus` release that day (`duet-notes/crawl/corpus_stats.py` recounts it).

## Where the time goes today

The crawl job runs once a day: Archidekt for 2.4 hours, then Moxfield for 2.4 hours, each at one
request a second (`DELAY`).

| | Archidekt | Moxfield |
|---|---|---|
| Recently updated pass | 22 min, +1,130 decks (2,500 listings, `MAX_PAGES`) | about 2 h, +6,766 decks (10,000 listings) |
| Commander turns | 121 min, 638 turns, +1,329 decks | 28 min, 252 turns |
| Turns that found nothing | 555 of 638 | 225 of 252 |
| 429s ("wait") | 82, each 61 s: **83 of its 143 minutes** | 42, each 21 s: 15 minutes |
| Decks that day | 2,430 (1,918 new, 512 newer versions) | 6,795 (4,499 new, 2,296 newer versions) |

Two things stand out.

1. **The 429s come from searches, not decks.** Neither site answered 429 while the crawl fetched decks
   (1,130 on Archidekt, 6,766 on Moxfield, one a second). They began once the crawl took turns through
   commanders, where every turn is a search or two in quick succession. On Archidekt, after each
   one-minute wait it got about a dozen requests through before the next 429: it spent more than half
   its time waiting.
2. **The turns go to the wrong commanders.** `crawl_order` puts every commander with fewer than 50 decks
   first, every day, oldest printing first. There are thousands of those, nearly all old cards that almost
   nobody builds (Portal Three Kingdoms legends, the Kamigawa myojin), so the turns that day searched
   Rashka the Slayer, Guan Yu, Lu Meng and hundreds more, and 87% found nothing.

How many decks are made a day? The corpus can't say how many it missed, but the recently updated
passes give a rough floor: of Moxfield's 10,000 most recently updated complete public decks, 6,766 were
new or changed since the day before, which suggests (an inference, not a count) that Moxfield sees 5,000
to 7,000 complete public Commander decks made or changed a day, and Archidekt about 1,100.
The corpus has 2,950 decks a day made in December so far, against 6,500 a day in October, when local
top-up crawls ran.

## What's on `duet/crawl` (implemented)

All three keep each site at one request a second or less, and the corpus, its format and
`crawl_state.json`'s format as they are.

1. **Searches paced apart** (`SEARCH_DELAY`): at most one search every 6 seconds on Archidekt and every
   3 on Moxfield, as well as a second apart like every request. Deck fetches still go out in between, so
   the crawl isn't slower when it's fetching. The peak request rate goes down, and the 83 minutes of
   waiting should mostly go. The 6 and 3 are inferred from the log, not published limits: the crawl's
   output still prints every 429, so the next runs' logs will show whether they need tuning (count them
   with `grep -c "answered 429"`).
2. **Old commanders searched less often** (`recrawl_days`): a commander with fewer than 50 decks is
   searched every day while its card is under 120 days old, weekly until it's two years old, then
   monthly. New commanders stay daily, as before. The time freed goes to the next turns in line: the
   commanders crawled longest ago, which are the ones with decks to find. A deck for an old commander
   is still found the day it's made or changed by the recently updated pass, which searches every deck.
3. **Both sites at once** (`crawl --site both`, and the workflow's one crawl step at 4.8 hours): the two
   crawls already keep separate paces per site, so running them side by side gives each the whole 4.8
   hours instead of 2.4. They share the crawl state and `decks-new.jsonl.gz` under one lock. This one
   does mean twice as many requests a day to each site (still at most one a second); it's its own commit
   (`Crawl decks: both sites at once...`) so it can be dropped on its own.

Tests: `python tests/test_build_decks.py` covers the new order, the search pacing and a crawl of both
sites at once. None of it could be run against the real sites from here; the first real check is the
next daily run's log.

### Estimates (decks a day, new plus newer versions)

| | Archidekt | Moxfield | Total |
|---|---|---|---|
| 2026-12-22 run | 2,430 | 6,795 | 9,225 |
| + searches paced, old commanders less often (same 2.4 h each) | 4,000 to 5,500 | 7,500 | 11,500 to 13,000 |
| + both sites at once (4.8 h each) | 8,000 to 10,000 | 11,000 to 13,000 | 19,000 to 23,000 |

How these are worked out: Archidekt's 121 minutes of turns become roughly 7,000 requests without the 429
waits; if 40% to 60% of them fetch a deck (the rest are searches, at most one per 6 seconds), that's
2,800 to 4,200 decks, against 1,329. Moxfield gets its 15 minutes of waits back. With 4.8 hours each,
the recently updated passes take the same time as now (they fetch what changed in a day), and the rest of
the time goes to turns at the same yield. The ranges are wide because the yield of a turn depends on
which commanders come up; the next week's logs will narrow them.

## Options that need Graham's decision (not implemented)

Ordered by decks gained for the effort. None needs a server or a paid service.

| Option | Decks a day (rough) | Difficulty | Notes |
|---|---|---|---|
| A. Crawl in the second daily run too (the 10:17 UTC one, now prices only) | +15,000 to 20,000 | S | Same pace, about 10 hours of crawling a day in all. The `concurrency: crawl` group already stops two runs overlapping. Each run downloads and uploads the corpus (a few minutes). |
| B. A crawler that runs all day on a machine you already have (your PC, a Raspberry Pi, a free cloud VM) | up to 80,000 to 100,000 while there's a backlog | M | `crawl --site both --hours 24` then `share`, as the README describes. Pause the Actions crawl meanwhile (`gh workflow disable crawl.yml`): they share the crawl state. Sustained one request a second all day is more than the sites see from us now; worth asking them first (D). |
| C. Moxfield per-bracket searches for big commanders | backlog only | S | Moxfield's search stops at 10,000 decks, so a commander with more can't be reached past them. `--bracket 1..5` already searches one bracket at a time, five times the reach. A rotation in the daily crawl (one bracket a day for commanders with 10,000 or more) would reach older decks. The site keeps only the newest 10,000 per commander (`MAX_DECKS`), so this matters for counts and months more than for pages. |
| D. Ask Archidekt and Moxfield for an export or a feed | everything | M (mostly waiting) | The most decks for the least load on them. `build_decks.py delta FILE` already folds in a feed of changed and removed decks. Archidekt's team has been open with its API; a short note saying what PlainSight is, what it fetches and how often, with the User-Agent it sends, is the respectful way to ask for more. |
| E. Raise the rate | 2x per step | S | The README notes Archidekt answers 429 past about 3 requests a second on decks, and Moxfield is unpredictable at 8. Not recommended without D: the limits aren't published, and Archidekt is a small team. |

Not worth doing: spreading crawls over several runners or IP addresses at once. It would multiply the load
on each site past what one polite client sends, which is what their limits are there to stop.

## What to watch after merging

- In the next runs' logs: the 429 count per site (`grep -c "answered 429"`), the `Recently updated: +N
  decks` line, and the `Done in ...: N new decks, M updated` line for each site.
- If Archidekt still answers 429 during turns, raise `SEARCH_DELAY["Archidekt"]` (try 10); if never, it
  could come down to 4.
- The job took 4 h 56 min on 2026-12-22; with `--site both --hours 4.8` it should take about the same
  (the two crawls overlap). Its limit is 340 minutes.
