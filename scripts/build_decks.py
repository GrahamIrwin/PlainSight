"""Crawl public Commander decks from Archidekt and Moxfield into decks.jsonl.gz, the deck corpus,
and cEDH tournament results from TopDeck.gg into results.jsonl.gz, and turn them into site/decks/,
the data behind "Find similar decks" and the commander pages.

    python scripts/build_decks.py crawl --hours 5     # resumable: stop and restart any time
    python scripts/build_decks.py crawl --site moxfield --hours 5
    python scripts/build_decks.py crawl --top 3500 --per-commander 20 --rate 3   # fill in popular commanders
    python scripts/build_decks.py crawl --only "Derevi, Empyrial Tactician" --bracket 5 --per-commander 1000
    python scripts/build_decks.py results --hours 1   # resumable: the last two years' tournaments, newest first
    python scripts/build_decks.py share               # merge with the release and upload (a crawl does this itself)
    python scripts/build_decks.py build               # after build_index.py (uses its card numbers)
"""
import argparse
import bisect
import gzip
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zlib
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone

from build_index import ROOT, by_popularity, in_data, load_cards, load_oracle_tags, load_printings, write_json

ARCHIDEKT = "https://archidekt.com/api"
MOXFIELD = "https://api2.moxfield.com"
HEADERS = {"User-Agent": "PlainSight/1.0 (+https://github.com/GrahamIrwin/PlainSight)",
           "Accept": "application/json", "Accept-Encoding": "gzip"}
COMMANDER_FORMAT = 3  # Archidekt's deckFormat id for Commander / EDH
DELAY = 1.0  # seconds between requests; Archidekt is a small team, so crawl politely
MIN_CARDS, MAX_CARDS = 95, 105  # roughly complete 100-card decks
MAX_PAGES = 50  # the search API stops returning results after ~50 pages
COVERED = 50  # decks a commander should have: one with fewer is looked for again (see crawl_order)
# How often a commander with fewer than COVERED decks is searched for again, by how long ago its card was first
# printed: [(days since first printed, days between searches)]. On 2026-12-22, 555 of the 638 searches of
# Archidekt's daily turns, nearly all for cards printed years ago, found no new deck
RECRAWL = [(120, 1), (730, 7)]  # older: RECRAWL_OLD
RECRAWL_OLD = 30
# Searches go out at most one per SEARCH_DELAY seconds to each site, besides DELAY between all its requests:
# on 2026-12-22, Archidekt answered 429 (wait a minute) 82 times, about every dozen requests once a crawl's
# turns searched for commander after commander, and Moxfield 42 times; never while it fetched decks
SEARCH_DELAY = {"Archidekt": 6.0, "Moxfield": 3.0}
MOX_PAGES = 100  # Moxfield's search stops at 10,000 decks: 100 pages of 100
STATE = "crawl_state.json"  # when each commander was last crawled, so crawls take turns
# (Moxfield's turns are "moxfield:<commander>"). A deck's id says where it's from: Archidekt's are
# numbers, Moxfield's strings (its public id, the one in the deck's link).
RELEASE = "deck-corpus"  # the GitHub release the corpus lives on (too big for git)
COMBOS_URL = "https://json.commanderspellbook.com/variants.json.gz"  # Commander Spellbook's combos, updated daily
COMBOS = "combos.json.gz"


_last = {}  # per site (and per site's searches): when its next request may go out
_lock = threading.Lock()


def is_search(path):
    """A search of decks or cards (Archidekt's /decks/v3/, Moxfield's /v2/.../search), which the sites
    limit more tightly than fetching a deck"""
    return path.startswith("/decks/v3/") or "/search?" in path


def get_json(path, base=ARCHIDEKT, post=None, headers=None):
    """GET an Archidekt (or Moxfield, or TopDeck.gg) API path, or POST `post` (as JSON) to one, at most
    one request per DELAY seconds to each site (TOPDECK_DELAY to TopDeck) and one search per
    SEARCH_DELAY, across threads, retrying on errors. headers: more to send (an API key)."""
    site = {MOXFIELD: "Moxfield", TOPDECK: "TopDeck.gg"}.get(base, "Archidekt")
    sent = post and json.dumps(post).encode()
    headers = {**HEADERS, **({"Content-Type": "application/json"} if post else {}), **(headers or {})}
    searching = base != TOPDECK and is_search(path)
    for attempt in range(5):
        if searching:  # its turn among searches first (other requests go out meanwhile), then the site's next
            with _lock:
                now = time.time()
                _last[(base, "search")] = max(_last.get((base, "search"), 0) + SEARCH_DELAY.get(site, 0), now)
                wait = _last[(base, "search")] - now
            time.sleep(wait)
        with _lock:
            now = time.time()  # one reading: a second, later one could make the wait negative
            _last[base] = max(_last.get(base, 0) + (TOPDECK_DELAY if base == TOPDECK else DELAY), now)
            wait = _last[base] - now
        time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(base + path, sent, headers), timeout=120) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return json.loads(body)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code not in (408, 424, 429, 500, 502, 503, 504):  # 424: Moxfield's search, now and then
                raise
            problem, asked = f"answered {e.code}", e.headers.get("Retry-After", "")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            problem, asked = f"didn't answer ({getattr(e, 'reason', e)})", ""
        # As long as the site asks (Moxfield's 429s say a few seconds), else back off: 30s, 1m, 2m, 4m, 8m
        wait = int(asked) + 1 if asked.isdigit() else 30 * 2 ** attempt
        with _lock:  # every thread backs off, not just this one
            _last[base] = max(_last.get(base, 0), time.time() + wait)
        print(f"  ! {site} {problem}; trying again in {duration(wait)}", flush=True)
    raise RuntimeError(f"{site} keeps failing for {path}")


def search_decks(commander=None, pages=MAX_PAGES, bracket=None):
    """(id, last update date, creation date) of complete Commander decks, most recently updated first,
    optionally only those led by this commander, or of this bracket. A search stops after MAX_PAGES
    (3,000 decks), so a commander's search then goes on from its oldest decks: twice as many in all."""
    query = {"deckFormat": COMMANDER_FORMAT, "pageSize": 50}
    if commander:  # Archidekt finds "Eowyn, Lady of Rohan" but not "Éowyn, Lady of Rohan"
        query["commanderName"] = unicodedata.normalize("NFKD", commander).encode("ascii", "ignore").decode()
    if bracket:
        query["edhBracket"] = bracket
    for order in ["-updatedAt", "updatedAt"] if commander else ["-updatedAt"]:
        for page in range(1, pages + 1):
            data = get_json("/decks/v3/?" + urllib.parse.urlencode({**query, "orderBy": order, "page": page}))
            for d in (data or {}).get("results") or []:
                if MIN_CARDS <= d.get("size", 0) <= MAX_CARDS and not d.get("private") and not d.get("unlisted"):
                    yield d["id"], (d.get("updatedAt") or "")[:10], (d.get("createdAt") or "")[:10]
            if not data or not data.get("next"):
                break


def slim_deck(deck):
    """Just what similarity needs: commanders and mainboard cards, by Scryfall oracle id.
    Returns None for decks that aren't a usable Commander deck."""
    in_deck = {c["name"]: c.get("includedInDeck", True) for c in deck.get("categories") or []}
    commanders, cards = set(), {}  # a set: a list can name its commander twice (two printings)
    for entry in deck.get("cards") or []:
        categories = entry.get("categories") or []
        # A card's first category decides where it is (Maybeboard and Sideboard aren't in the deck)
        if categories and not in_deck.get(categories[0], True):
            continue
        oracle = (entry.get("card") or {}).get("oracleCard") or {}
        if not oracle.get("uid") or entry.get("quantity", 1) < 1:  # (a list can say 0 copies)
            continue
        if "Commander" in categories:
            commanders.add(oracle["uid"])
        cards[oracle["uid"]] = cards.get(oracle["uid"], 0) + entry.get("quantity", 1)
    if not 1 <= len(commanders) <= 2 or not MIN_CARDS <= sum(cards.values()) <= MAX_CARDS:
        return None
    return {"id": deck["id"], "name": deck.get("name", ""), "updated": deck.get("updatedAt", "")[:10],
            "created": (deck.get("createdAt") or "")[:10],
            "bracket": deck.get("edhBracket"), "views": deck.get("viewCount", 0),
            "commanders": sorted(commanders), "cards": cards}


def search_moxfield(commander=None, pages=MOX_PAGES, bracket=None):
    """search_decks, on Moxfield: (public id, last update date, creation date) of complete public
    Commander decks, most recently updated first; for a commander, then its oldest too."""
    query = {"fmt": "commander", "pageSize": 100, "sortType": "updated"}
    if bracket:
        query["minBracket"] = query["maxBracket"] = bracket
    if commander:  # Moxfield finds a commander's decks by its own card id
        found = get_json("/v2/cards/search?" + urllib.parse.urlencode({"q": commander}), MOXFIELD) or {}
        ids = [c["id"] for c in found.get("data") or [] if c.get("name", "").lower() == commander.lower()]
        if not ids:
            return
        query["commanderCardId"] = ids[0]
    for order in ["Descending", "Ascending"] if commander else ["Descending"]:
        for page in range(1, pages + 1):
            data = get_json("/v2/decks/search?" + urllib.parse.urlencode(
                {**query, "sortDirection": order, "pageNumber": page}), MOXFIELD)
            for d in (data or {}).get("data") or []:
                # mainboardCount counts the commanders too
                if MIN_CARDS <= d.get("mainboardCount", 0) <= MAX_CARDS and d.get("visibility") == "public":
                    yield d["publicId"], (d.get("lastUpdatedAtUtc") or "")[:10], (d.get("createdAtUtc") or "")[:10]
            if not data or page >= data.get("totalPages", 0):
                break


def slim_moxfield(deck, oracles):
    """slim_deck, for a Moxfield deck. Its cards are printings: oracles is {Scryfall id: oracle id}."""
    boards = deck.get("boards") or {}

    def board(name):
        for e in ((boards.get(name) or {}).get("cards") or {}).values():
            oracle = oracles.get((e.get("card") or {}).get("scryfall_id"))
            if oracle and e.get("quantity", 1) >= 1:  # (a list can say 0 copies)
                yield oracle, e.get("quantity", 1)
    commanders = sorted({o for o, _ in board("commanders")})
    cards = {}
    for o, k in [*board("commanders"), *board("mainboard")]:  # the sideboard and maybeboard aren't in the deck
        cards[o] = cards.get(o, 0) + k
    if not 1 <= len(commanders) <= 2 or not MIN_CARDS <= sum(cards.values()) <= MAX_CARDS:
        return None
    return {"id": deck["publicId"], "name": deck.get("name", ""), "updated": (deck.get("lastUpdatedAtUtc") or "")[:10],
            "created": (deck.get("createdAtUtc") or "")[:10],
            "bracket": deck.get("bracket"), "views": deck.get("viewCount", 0),
            "commanders": commanders, "cards": cards}


def printing_oracles(printings_file="default_cards.jsonl.gz"):
    """{Scryfall id: oracle id} for every printing (from build_index.py), digital ones too."""
    oracles = {}
    with gzip.open(printings_file, "rt", encoding="utf-8") as f:
        for c in map(json.loads, filter(str.strip, f)):
            oracle_id = c.get("oracle_id") or (c.get("card_faces") or [{}])[0].get("oracle_id")
            if oracle_id:
                oracles[c["id"]] = oracle_id
    return oracles


def load_corpus(path):
    """{id: record} from a gzipped JSONL file appended to as records come, so the last copy wins
    (results.jsonl.gz, and the deck corpus before it was split)."""
    decks = {}
    if os.path.exists(path):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            try:
                for line in f:
                    deck = json.loads(line)
                    decks[deck["id"]] = deck
            except (EOFError, json.JSONDecodeError):  # cut off mid-write by a stopped crawl
                pass
    return decks


def save_corpus(corpus, path):
    """One gzip stream, without replaced copies (about half the size)."""
    with gzip.open(path + ".tmp", "wt", encoding="utf-8") as f:
        f.writelines(json.dumps(d, separators=(",", ":")) + "\n" for d in corpus.values())
    os.replace(path + ".tmp", path)


# === The deck corpus ===
# Split by commander into PARTS gzipped JSONL files, decks-00.jsonl.gz to decks-63.jsonl.gz, so no file
# nears GitHub's 2 GiB limit for a release asset and a build holds one at a time. A deck is
# slim_deck's, with its cards as numbers in decks-cards.json, a list of oracle ids (only ever added
# to, so a card's number never changes; new cards most played first): a card's number once for each
# copy, sorted. A deck found gone (deleted, made private) keeps its record, with "removed": that date.
# A crawl appends decks to decks-new.jsonl.gz as they come (cards by oracle id, as slim_deck has them;
# one gzip member each, so a stopped crawl loses at most the last), and notes: {id, created} (when a
# deck crawled before those were kept was made) or {id, removed}. compact() folds those in.
CORPUS = "decks.jsonl.gz"  # the corpus before it was split: one file, cards by oracle id
BACKUP = "decks-backup.jsonl.gz"  # what CORPUS is renamed once it's folded in
PARTS, PART = 64, "decks-{:02d}.jsonl.gz"
CARD_TABLE = "decks-cards.json"
NEW = "decks-new.jsonl.gz"


def part(commanders):
    """The partition of the decks with these commanders (sorted oracle ids)"""
    return zlib.crc32(" ".join(commanders).encode()) % PARTS


def corpus_files(where="."):
    """The corpus's files in a directory, oldest first: [(path, its card table; None: cards by oracle id)]"""
    table = []
    if os.path.exists(os.path.join(where, CARD_TABLE)):
        with open(os.path.join(where, CARD_TABLE), encoding="utf-8") as f:
            table = json.load(f)
    return [(os.path.join(where, CORPUS), None), *[(os.path.join(where, PART.format(p)), table) for p in range(PARTS)],
            (os.path.join(where, NEW), None)]


def read_lines(path):
    """A corpus file's lines, none if it isn't there; a line cut off mid-write by a stopped crawl is left out"""
    if os.path.exists(path):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            try:
                for line in f:
                    if line.endswith("\n"):
                        yield line
            except EOFError:
                pass


def read_part(path, table):
    """A partition's decks, with their cards by oracle id again ({oracle id: copies}, as slim_deck has them)"""
    for line in read_lines(path):
        d = json.loads(line)
        cards = {}
        for c in d["cards"]:
            cards[table[c]] = cards.get(table[c], 0) + 1
        d["cards"] = cards
        yield d


class Copy:
    """Where a deck's newest copy is, and what's known of the deck"""
    __slots__ = ("updated", "source", "line", "commanders", "created", "dated", "removed")


def winners(sources, seen=None):
    """{deck id: Copy}: each deck's newest copy in these corpus files (see corpus_files), the later
    file's on a tie, with a creation date any copy or note has (dated: the copy has its own), and
    removed if it was found gone since. seen: counts the cards of the decks with cards by oracle id."""
    best, notes, leads = {}, {}, {}
    for s, (path, table) in enumerate(sources):
        for n, line in enumerate(read_lines(path)):
            d = json.loads(line)
            i, created = d["id"], d.get("created") or ""
            if "cards" not in d:  # a note
                note = notes.setdefault(i, ["", ""])
                note[0], note[1] = note[0] or created, max(note[1], d.get("removed") or "")
                continue
            if table is None and seen is not None:
                seen.update(d["cards"])
            old = best.get(i)
            if not old or d["updated"] >= old.updated:
                c = best[i] = Copy()
                c.updated, c.source, c.line, c.removed = d["updated"], s, n, d.get("removed") or ""
                c.commanders = leads.setdefault(tuple(d["commanders"]), tuple(d["commanders"]))
                c.created, c.dated = created or (old.created if old else ""), bool(created)
            elif not old.created:
                old.created = created
    for i, (created, removed) in notes.items():
        c = best.get(i)
        if c:
            c.created = c.created or created
            if removed >= c.updated:  # gone since this version (a newer one means it's back)
                c.removed = max(c.removed, removed)
    return best


def compact(sources, out="."):
    """Fold corpus files (see corpus_files) into the partitions in `out`: each deck's newest copy, as
    winners() finds. Card numbers are the first card table's, the others' numbered to match (two
    crawls can number new cards apart). Then `out`'s decks-new.jsonl.gz, if folded in, is deleted
    and its decks.jsonl.gz kept as BACKUP. Returns winners()."""
    seen = Counter()
    best = winners(sources, seen)
    number = {}
    for _, table in sources:
        for o in table or []:
            number.setdefault(o, len(number))
    for o, _ in sorted(seen.items(), key=lambda x: (-x[1], x[0])):
        number.setdefault(o, len(number))
    wanted = [{} for _ in sources]
    for c in best.values():
        wanted[c.source][c.line] = c
    outs = [gzip.open(os.path.join(out, PART.format(p) + ".tmp"), "wt", encoding="utf-8") for p in range(PARTS)]
    for (path, table), keep in zip(sources, wanted):
        renumber = [number[o] for o in table] if table else None
        if renumber == list(range(len(renumber or []))):
            renumber = None
        for n, line in enumerate(read_lines(path)):
            c = keep.get(n)
            if not c:
                continue
            if table is None or renumber or c.removed or c.created and not c.dated:  # else copied as it is
                d = json.loads(line)
                if table is None:
                    d["cards"] = sorted(number[o] for o, k in d["cards"].items() for _ in range(k))
                elif renumber:
                    d["cards"] = sorted(renumber[k] for k in d["cards"])
                if c.created:
                    d["created"] = c.created
                if c.removed:
                    d["removed"] = c.removed
                line = json.dumps(d, separators=(",", ":")) + "\n"
            outs[part(c.commanders)].write(line)
    for f in outs:
        f.close()
    with open(os.path.join(out, CARD_TABLE + ".tmp"), "w", encoding="utf-8") as f:
        json.dump(list(number), f)
    for p in range(PARTS):
        os.replace(os.path.join(out, PART.format(p) + ".tmp"), os.path.join(out, PART.format(p)))
    os.replace(os.path.join(out, CARD_TABLE + ".tmp"), os.path.join(out, CARD_TABLE))
    paths = [path for path, _ in sources]
    if os.path.join(out, NEW) in paths and os.path.exists(os.path.join(out, NEW)):
        os.remove(os.path.join(out, NEW))
    if os.path.join(out, CORPUS) in paths and os.path.exists(os.path.join(out, CORPUS)):
        if os.path.exists(os.path.join(out, BACKUP)):  # never written over
            print(f"Folded in {CORPUS}; {BACKUP} is already there, so it's left as it is", flush=True)
        else:
            os.replace(os.path.join(out, CORPUS), os.path.join(out, BACKUP))
    return best


def all_decks(where="."):
    """Every deck of the corpus in a directory, once compacted: {id: deck}"""
    table = corpus_files(where)[1][1]
    return {d["id"]: d for p in range(PARTS) for d in read_part(os.path.join(where, PART.format(p)), table)}


# === Tournament results, from TopDeck.gg's API (where cEDH tournaments are run) ===
# results.jsonl.gz: one cEDH tournament per line, like the deck corpus (the last copy wins):
#   {id: TopDeck's tournament id, name, date, size: players, top_cut: players in the top cut (0: none),
#    decklists: how many of its players gave one (absent in the first ones fetched),
#    entries: [[commander(s) ("A / B" for partners, by name), standing, wins, losses, draws, decklist link,
#               [card names], pilot (our player number, 0: unknown), pilot's name, their TopDeck
#               profile id ("": none)]]}, only the entries with a decklist
# The first two years came from edhtop16 (which gets them from TopDeck), whose player numbers are
# kept: a player new since is numbered after the highest (fetch_results), so tournaments should be
# fetched in one place at a time (the daily crawl), or two could number a new player apart.
RESULTS = "results.jsonl.gz"
RESULT_DAYS = 730
MIN_EVENT = 16  # players: smaller events are few games against few decks
REFETCH_DAYS = 3  # recent events are fetched again: results and decklists come in after they start
QUERY_DAYS = 7  # days of tournaments a query asks for
TOPDECK = "https://topdeck.gg/api"
TOPDECK_DELAY = 6.0  # seconds between its queries: whole tournaments at a time, which it limits more tightly
TOPDECK_KEY = "topdeck_key.txt"  # in data/, if not in the environment's TOPDECK_API_KEY
COLUMNS = ["name", "id", "decklist", "deckObj", "wins", "losses", "draws"]


def piloted(tournament):
    """Whether its entries say who played them, with their TopDeck profiles (the first ones fetched don't)"""
    return all(len(e) > 9 for e in tournament["entries"])


def topdeck_key():
    """The TopDeck.gg API key (free, from its developer portal): TOPDECK_API_KEY, or data/topdeck_key.txt"""
    key = os.environ.get("TOPDECK_API_KEY", "").strip()
    if not key and os.path.exists(TOPDECK_KEY):
        with open(TOPDECK_KEY, encoding="utf-8") as f:
            key = f.read().strip()
    if not key:
        raise SystemExit("No TopDeck.gg API key: make one (free) at https://topdeck.gg, then put it in "
                         f"data/{TOPDECK_KEY} or the TOPDECK_API_KEY environment variable")
    return key


def topdeck_record(t, pilots):
    """A tournament from TopDeck's API as a results.jsonl.gz record, or None without a decklist in it.
    pilots: {TopDeck profile id: our player number}; a player new to it is numbered after the highest."""
    standings = t.get("standings") or []
    entries = []
    for standing, s in enumerate(standings, 1):
        deck = s.get("deckObj") or {}
        commanders, cards = sorted(deck.get("Commanders") or {}), list(deck.get("Mainboard") or {})
        if not commanders or not cards:
            continue
        who = s.get("id") or ""
        if who and who not in pilots:
            pilots[who] = max(pilots.values(), default=0) + 1
        listed = s.get("decklist") or ""
        link = listed if re.match(r"https?://", listed) else f"https://topdeck.gg/deck/{t['TID']}/{who}" if who else ""
        entries.append([" / ".join(commanders), s.get("standing") or standing, s.get("wins") or 0, s.get("losses") or 0,
                        s.get("draws") or 0, link, cards, pilots.get(who, 0), (s.get("name") or "").strip(), who])
    if not entries:
        return None
    return {"id": t["TID"], "name": (t.get("tournamentName") or "").strip(),
            "date": datetime.fromtimestamp(t["startDate"], timezone.utc).date().isoformat(), "size": len(standings),
            "top_cut": t.get("topCut") or 0, "decklists": sum(bool(s.get("decklist")) for s in standings), "entries": entries}


def fetch_results(hours=None, path=RESULTS, today=None, days=None):
    """Bring results.jsonl.gz up to date with TopDeck.gg: EDH tournaments of MIN_EVENT players or more
    with a decklist, QUERY_DAYS at a time, from REFETCH_DAYS before the newest it has (or `days` ago,
    to fill in older ones; RESULT_DAYS with none) to today. Additive: a tournament it has is replaced
    only by one with as many decklists or more. Each query's are saved as they arrive, so it can stop
    (`hours`, Ctrl+C) and go on later. Older tournaments stay (the build uses the last RESULT_DAYS days')."""
    key = topdeck_key()
    today = today or date.today()
    oldest = today - timedelta(RESULT_DAYS)
    results = load_corpus(path)
    pilots = {e[9]: e[7] for t in results.values() for e in t["entries"] if len(e) > 9 and e[9] and e[7]}
    newest = max((t["date"] for t in results.values()), default=None)
    start = today - timedelta(days) if days else date.fromisoformat(newest) - timedelta(REFETCH_DAYS) if newest else oldest
    start = max(start, oldest)
    queries = -(-((today - start).days + 1) // QUERY_DAYS)
    print(f"{len(results):,} tournaments in {path}; asking TopDeck.gg for {start} to {today} ({queries:,} "
          f"{'query' if queries == 1 else 'queries'})", flush=True)
    deadline = time.time() + hours * 3600 if hours else float("inf")
    began, fetched, asked = time.time(), 0, 0
    midnight = lambda day: int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())
    with open(path, "ab") as out:
        try:
            for first in (start + timedelta(QUERY_DAYS * q) for q in range(queries)):
                if time.time() > deadline:
                    break
                last = min(first + timedelta(QUERY_DAYS - 1), today)
                got = get_json("/v2/tournaments", TOPDECK, {
                    "game": "Magic: The Gathering", "format": "EDH", "start": midnight(first),
                    "end": midnight(last + timedelta(1)) - 1, "participantMin": MIN_EVENT, "columns": COLUMNS,
                }, headers={"Authorization": key}) or []
                asked += 1
                new = 0
                for t in got:
                    record = topdeck_record(t, pilots)
                    old = results.get(record and record["id"])
                    if not record or old and len(old["entries"]) > len(record["entries"]):
                        continue  # nothing to go on, or fewer decklists than the copy it has
                    results[record["id"]] = record
                    out.write(gzip.compress((json.dumps(record, separators=(",", ":")) + "\n").encode()))
                    new += 1
                out.flush()
                fetched += new
                print(f"  {first} to {last}: {len(got):,} tournaments, {new:,} with decklists  [{asked:,}/{queries:,}]",
                      flush=True)
        except KeyboardInterrupt:
            print("\nStopped. Everything fetched so far is saved.", flush=True)
    save_corpus(results, path)
    print(f"Done in {duration(time.time() - began)}: {fetched:,} tournaments from TopDeck.gg; {len(results):,} in {path}, "
          f"{sum(len(t['entries']) for t in results.values()):,} decklists.", flush=True)


def full_names(wanted, names):
    """Archidekt only finds a commander by its exact, full name, so: the full names of these
    cards, written in any case and double-faced ones by their front face. names: {oracle id: name}"""
    # Reversible printings are named twice over ("Atraxa, Praetors' Voice // Atraxa, Praetors' Voice")
    real = [n for n in names.values() if len(set(n.split(" // "))) == len(n.split(" // "))]
    full = {name.split(" // ")[0].lower(): name for name in real}
    full.update({name.lower(): name for name in real})  # a whole name beats a front face
    unknown = [w for w in wanted if w.lower() not in full]
    if unknown:
        raise SystemExit(f"Not card names: {', '.join(unknown)}")
    return [full[w.lower()] for w in wanted]


def card_names(oracle_file="oracle_cards.jsonl.gz"):
    with gzip.open(oracle_file, "rt", encoding="utf-8") as f:
        return {c["oracle_id"]: c["name"] for c in map(json.loads, f) if c.get("oracle_id")}


def top_commanders(n, oracle_file="oracle_cards.jsonl.gz", ranked=True):
    """(oracle id, name) of the n most played cards that can lead a Commander deck (None: all), by EDHREC rank.
    ranked=False: the ones with no rank yet too (a new set's), last."""
    def can_lead(c):
        front = c.get("type_line", "").split(" // ")[0]
        text = c.get("oracle_text") or " ".join(f.get("oracle_text", "") for f in c.get("card_faces") or [])
        return (c.get("edhrec_rank") or not ranked) and c.get("legalities", {}).get("commander") == "legal" and (
            ("Legendary" in front and "Creature" in front) or "can be your commander" in text)
    with gzip.open(oracle_file, "rt", encoding="utf-8") as f:
        cards = sorted((c for c in map(json.loads, f) if can_lead(c)), key=lambda c: c.get("edhrec_rank") or float("inf"))
    return [(c["oracle_id"], c["name"]) for c in cards[:n]]


def first_printed(printings_file="default_cards.jsonl.gz"):
    """{oracle id: when its first paper printing came out} (from build_index.py's default_cards)"""
    first = {}
    with gzip.open(printings_file, "rt", encoding="utf-8") as f:
        for c in map(json.loads, filter(str.strip, f)):
            oracle_id = c.get("oracle_id") or (c.get("card_faces") or [{}])[0].get("oracle_id")
            if oracle_id and c.get("released_at") and not c.get("digital"):
                first[oracle_id] = min(first.get(oracle_id, "~"), c["released_at"])
    return first


def recrawl_days(printed, today):
    """Days between searches for a commander with fewer than COVERED decks, its card first printed on
    `printed` ("~": unknown, as for a card not printed yet): daily while it's new, then less often"""
    if printed == "~" or not printed:
        return 1
    age = (date.fromisoformat(today) - date.fromisoformat(printed)).days
    return next((every for within, every in RECRAWL if age <= within), RECRAWL_OLD)


def crawl_order(decks, crawled, first, today):
    """The commanders to crawl, in turn (names): decks: {name: decks of it}; crawled(name): when it was
    last crawled on this site ("": never); first: {name: first printed} of the cards that can lead a
    deck (others are in decks as old decks' commanders). First every one with fewer than COVERED
    decks that's due a search (recrawl_days: every day while its card is new, weekly, then monthly), oldest
    first: new ones' decks keep coming, and an old card with few decks seldom gets one. Then the rest,
    crawled longest ago first, oldest first among those, and last the ones not due a search yet."""
    due = lambda c: not crawled(c) or (date.fromisoformat(today) - date.fromisoformat(crawled(c))).days >= recrawl_days(first[c], today)
    few = {c for c in decks if c in first and decks[c] < COVERED}
    under = sorted((c for c in few if crawled(c) < today and due(c)), key=lambda c: (first[c], c))
    rest = sorted(set(decks) - set(under), key=lambda c: (c in few, crawled(c), first.get(c, "~"), c))
    return under + rest


def duration(seconds):
    """3725 -> "1h 2m", 95 -> "1m 35s"."""
    m, s = divmod(int(seconds), 60)
    h, m = divmod(m, 60)
    return f"{h}h {m}m" if h else f"{m}m {s}s" if m else f"{s}s"


def merge(other_dir, state, state_path=STATE):
    """Fold another copy of the corpus (in other_dir) into this one (see compact: decks only it has,
    and newer versions of decks), and its crawl state into state (the later of each commander's
    dates). Returns how many decks it gave, and how many there are now."""
    theirs = corpus_files(other_dir)
    best = compact(theirs + corpus_files())
    taken = sum(c.source < len(theirs) for c in best.values())
    if os.path.exists(os.path.join(other_dir, state_path)):
        with open(os.path.join(other_dir, state_path), encoding="utf-8") as f:
            for commander, day in json.load(f).items():
                state[commander] = max(state.get(commander, ""), day)
    return taken, len(best)


def merge_results(mine, theirs):
    """Add the tournaments another copy of results.jsonl.gz has that this one doesn't, or has more
    decklists of, or pilots for. Returns how many it took."""
    taken = [i for i, t in theirs.items() if i not in mine or len(t["entries"]) > len(mine[i]["entries"])
             or piloted(t) and not piloted(mine[i])]
    mine.update((i, theirs[i]) for i in taken)
    return len(taken)


def share(state, state_path=STATE, results_path=RESULTS):
    """Upload the corpus, crawl state and tournament results to the release, after merging in what
    the release has that they don't (another crawl's, e.g. the daily one on GitHub Actions), so
    nothing there is lost: uploading over it unmerged loses whatever arrived since it was downloaded.
    Returns whether it uploaded."""
    print(f"\nSharing with the {RELEASE} release...", flush=True)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            # CORPUS: the release's, if it's from before the corpus was split
            got = subprocess.run(["gh", "release", "download", RELEASE, "--dir", tmp, "--pattern", "decks-[0-9]*.jsonl.gz",
                                  "--pattern", CARD_TABLE, "--pattern", CORPUS, "--pattern", state_path,
                                  "--pattern", results_path])
            if got.returncode:  # uploading anyway could replace decks we couldn't see
                raise RuntimeError("couldn't download the release to merge with")
            print("Merging...", flush=True)
            taken, decks = merge(tmp, state, state_path)
            results = load_corpus(results_path)
            took = merge_results(results, load_corpus(os.path.join(tmp, results_path)))
        if results:
            save_corpus(results, results_path)
        with open(state_path, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=0, sort_keys=True)
        print(f"Merged in {taken:,} decks and {took:,} tournaments from the release; {decks:,} decks "
              f"and {len(results):,} tournaments in all", flush=True)
        # The card table first: the release's partitions can still be read with a longer one
        files = [[CARD_TABLE], [PART.format(p) for p in range(PARTS)] + [state_path] + ([results_path] if results else [])]
        if any(subprocess.run(["gh", "release", "upload", RELEASE, *f, "--clobber"]).returncode for f in files):
            raise RuntimeError("the upload failed")
        print("Uploaded.", flush=True)
        # The site only reads the corpus when it's built, so build it now rather than on Monday
        deployed = not subprocess.run(["gh", "workflow", "run", "deploy.yml"]).returncode
        print("Started a deploy; the site has the new decks in a few minutes." if deployed else
              "Couldn't start a deploy: Actions → Build and deploy → Run workflow", flush=True)
        return True
    except (OSError, RuntimeError) as e:  # OSError: gh isn't installed
        print(f"Couldn't share it ({e}). Everything is saved here; to try again:\n"
              "  python scripts/build_decks.py share", flush=True)
        return False


def crawl(per_commander, only=None, hours=None, top=None, upload=False, state_path=STATE, site="archidekt",
          bracket=None, together=None):
    """First the decks updated most recently on `site` (new decks, and new versions of ones we have),
    then up to per_commander more decks for each commander in crawl_order's turn (every one with
    fewer than COVERED decks, every day, oldest first), until `hours` run out.
    With `top`: instead, the `top` most played commanders, each topped up to per_commander of the
    site's decks, several at once (as fast as DELAY allows). With `bracket`: only decks their
    builders gave that bracket. Decks go to decks-new.jsonl.gz (see compact).
    together: {state, lock, stop} shared with a crawl of the other site running beside this one (crawl_both):
    the crawl state both write, the lock around it, and the Event that stops both."""
    moxfield = site == "moxfield"
    if moxfield:
        oracles = printing_oracles()  # Moxfield decks list printings
        site_search, link = search_moxfield, "moxfield.com/decks/{}"
        get_deck = lambda i: slim_moxfield(get_json(f"/v3/decks/all/{i}", MOXFIELD) or {}, oracles)
    else:
        site_search, link = search_decks, "archidekt.com/decks/{}"
        get_deck = lambda i: slim_deck(get_json(f"/decks/{i}/") or {})
    search = lambda commander=None: site_search(commander, bracket=bracket)
    # A commander's key in state; a bracket's crawl takes its own turns, apart from the commander's
    turn = lambda c: ("moxfield:" if moxfield else "") + c + (f" (bracket {bracket})" if bracket else "")
    deadline = time.time() + hours * 3600 if hours else float("inf")
    stop = together["stop"] if together else threading.Event()  # Ctrl+C: threads finish their request but save nothing more
    lock = together["lock"] if together else threading.Lock()  # around the corpus, the file, the counts and the state
    corpus = winners(corpus_files())  # what's known of each deck, not the decks: those stay on disk
    have = {i: "" if d.removed else d.updated for i, d in corpus.items()}  # a deck found gone is fetched again
    state = together["state"] if together else {}
    if not together and os.path.exists(state_path):
        with open(state_path, encoding="utf-8") as f:
            state = json.load(f)
    names = card_names() if os.path.exists("oracle_cards.jsonl.gz") else {}  # from build_index.py
    today, first = date.today().isoformat(), {}
    if only and names:
        only = full_names(only, names)
    start, before = time.time(), len(corpus)
    counts = {"new": 0, "updated": 0}
    print(f"{len(corpus):,} decks in the corpus" + (f"; crawling for {hours:g} hours" if hours else "")
          + (f"; only bracket {bracket} decks" if bracket else "")
          + "\n  + new deck   ~ newer version of a deck we had\n", flush=True)

    def progress():
        rate = (counts["new"] + counts["updated"]) / max(time.time() - start, 1) * 3600
        left = f", {duration(max(0, deadline - time.time()))} left" if hours else ""
        return f"{len(corpus):,} decks, {rate:,.0f}/hour{left}"

    # Each deck is its own gzip member, so stopping the crawl can only cut off the last one
    with open(NEW, "ab") as out:
        def save(record):
            out.write(gzip.compress((json.dumps(record, separators=(",", ":")) + "\n").encode()))
            out.flush()

        def fetch(found, limit):
            added = 0
            for deck_id, updated, created in found:
                if added >= limit or time.time() > deadline or stop.is_set():
                    break
                with lock:
                    if have.get(deck_id, "") >= updated:  # already have this version
                        mine = corpus.get(deck_id)  # (None for one that isn't a usable deck)
                        if created and mine and not mine.created:  # crawled before dates were kept
                            mine.created = created
                            save({"id": deck_id, "created": created})
                        continue
                    have[deck_id] = updated
                deck = get_deck(deck_id)
                with lock:
                    if not deck or stop.is_set():
                        continue
                    save(deck)
                    kind = "updated" if deck_id in corpus else "new"
                    counts[kind] += 1
                    known = corpus[deck_id] = Copy()
                    known.updated, known.commanders, known.created, known.removed = \
                        deck["updated"], deck["commanders"], deck["created"], ""
                    added += 1
                    lead = " & ".join(names.get(o, "?") for o in deck["commanders"])
                    print(f"  {'~' if kind == 'updated' else '+'} {len(corpus):>7,}  {deck['name'][:40]:<40}  "
                          f"{lead[:40]:<40}  {link.format(deck_id)}", flush=True)
            return added

        def crawl_one(commander, want):
            """fetch() for one commander: None when the site keeps failing for it, so it's skipped (and,
            not marked as crawled, first in line next time) rather than stopping the crawl"""
            try:
                return fetch(search(commander), want)
            except (urllib.error.HTTPError, RuntimeError) as e:
                print(f"  ! Skipping {commander}: {e}", flush=True)
                return None

        def take_turns(queue):  # threads take commanders off the queue: [(name, decks wanted)]
            jobs = iter(enumerate(queue, 1))

            def work():
                for i, (commander, want) in jobs:
                    if time.time() > deadline or stop.is_set():
                        return
                    added = crawl_one(commander, want)
                    if added is None:
                        continue
                    with lock:
                        state[turn(commander)] = date.today().isoformat()
                        with open(state_path, "w", encoding="utf-8") as f:
                            json.dump(state, f, ensure_ascii=False, indent=0, sort_keys=True)
                        print(f"[{i:,}/{len(queue):,}] {commander}: +{added} decks ({progress()})", flush=True)
            # ponytail: 8 threads keep up with a few requests a second; DELAY is the real limit
            threads = [threading.Thread(target=work, daemon=True) for _ in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                while t.is_alive():
                    t.join(1)  # with a timeout, so Ctrl+C gets through on Windows

        try:
            if top:
                count = Counter(o for i, d in corpus.items() if isinstance(i, str) == moxfield and not d.removed
                                for o in d.commanders)
                queue = [(name, per_commander - count[o]) for o, name in top_commanders(top) if count[o] < per_commander]
                print(f"{len(queue):,} of the top {top:,} commanders have fewer than {per_commander} decks\n", flush=True)
                take_turns(queue)
            elif not only:
                print(f"Recently updated decks on {site.capitalize()}:", flush=True)
                print(f"Recently updated: +{fetch(search(), float('inf'))} decks ({progress()})\n", flush=True)
            done = set()
            leaders = top_commanders(None, ranked=False) if names else []
            if leaders and not top and not only and per_commander:
                printed = first_printed() if os.path.exists("default_cards.jsonl.gz") else {}
                first = {name: printed.get(o, "~") for o, name in leaders}
            while not top and per_commander and time.time() < deadline and not stop.is_set():
                if only:
                    queue = [c for c in only if c not in done]
                else:  # recounted each time: crawling one commander turns up decks for others
                    by_lead = Counter(names[o] for d in corpus.values() if not d.removed for o in d.commanders if o in names)
                    by_lead.update({name: 0 for _, name in leaders})  # and commanders with no decks yet
                    queue = [c for c in crawl_order(by_lead, lambda c: state.get(turn(c), ""), first, today) if c not in done]
                if not queue:
                    break
                commander = queue[0]
                done.add(commander)
                last = state.get(turn(commander))
                print(f"[{len(done)}] {commander}" + (f" (last crawled {last})" if last else ""), flush=True)
                added = crawl_one(commander, per_commander)
                if added is None:
                    continue
                with lock:
                    state[turn(commander)] = date.today().isoformat()
                    with open(state_path, "w", encoding="utf-8") as f:
                        json.dump(state, f, ensure_ascii=False, indent=0, sort_keys=True)
                print(f"[{len(done)}] {commander}: +{added} decks ({progress()})\n", flush=True)
        except KeyboardInterrupt:
            with lock:  # waits out a deck being written, and no thread writes another
                stop.set()
            print("\nStopped. Everything fetched so far is saved.", flush=True)

    print(f"Done in {duration(time.time() - start)}: {counts['new']:,} new decks, {counts['updated']:,} updated, "
          f"in {NEW}; {len(corpus):,} in the corpus (was {before:,}).", flush=True)
    if upload:
        share(state, state_path)
    else:
        print("Share it with the site (merged with the release first): python scripts/build_decks.py share", flush=True)


def crawl_both(per_commander, only=None, hours=None, top=None, upload=False, state_path=STATE, bracket=None):
    """crawl() on Archidekt and Moxfield at once, each at its own pace (DELAY and SEARCH_DELAY are per
    site), so each gets the whole time rather than half of it. They share the crawl state, and append
    to the same decks-new.jsonl.gz under one lock. Ctrl+C stops both; then the upload, if asked for."""
    together = {"state": {}, "lock": threading.Lock(), "stop": threading.Event()}
    if os.path.exists(state_path):
        with open(state_path, encoding="utf-8") as f:
            together["state"] = json.load(f)
    failed = []

    def run(site):
        try:
            crawl(per_commander, only, hours, top, upload=False, state_path=state_path, site=site, bracket=bracket,
                  together=together)
        except Exception as e:  # the other site goes on: what this one fetched is saved
            failed.append(site)
            print(f"  ! The {site.capitalize()} crawl stopped: {e!r}", flush=True)
    threads = [threading.Thread(target=run, args=(site,), daemon=True) for site in ("archidekt", "moxfield")]
    for t in threads:
        t.start()
    try:
        for t in threads:
            while t.is_alive():
                t.join(1)  # with a timeout, so Ctrl+C gets through on Windows
    except KeyboardInterrupt:
        with together["lock"]:  # waits out a deck being written, and no thread writes another
            together["stop"].set()
        print("\nStopped. Everything fetched so far is saved.", flush=True)
        for t in threads:
            t.join()
    if upload:
        share(together["state"], state_path)
    else:
        print("Share it with the site (merged with the release first): python scripts/build_decks.py share", flush=True)
    return not failed


# === Build site/decks/ ===
# One file per commander (or partner pair), named after its card number(s) in the card index, so
# a search downloads just the decks for the pasted deck's commander:
#   <card>.json / <card>-<card>.json
#       cards  the cards these decks play (card numbers), most played first
#       decks  [id, name, last updated, cards, made, bracket], the newest MAX_DECKS; id is Archidekt's (a
#              number) or Moxfield's (a string); cards are positions in `cards`, sorted and stored
#              as gaps (popular cards have small positions, so the gaps are small numbers; same
#              idea as index/t/); made: when the deck was made (see made_dates; "" if unknown);
#              bracket: what its builder gave it (0: none)
#       months  ["YYYY-MM", [decks made that month, then each month after, through the last]] over every
#              one of its decks (not just the newest MAX_DECKS), leaving out those made "" (absent: none dated)
#       signature  the SHOWN_SIGNATURE cards these decks play far more often than other decks do
#       tags   [Scryfall Tagger tag, gaps between positions in `cards`], over the nonland cards
#              at least COMMON of the decks play: what the site names a commander's builds by
#              (only for BUILD_DECKS decks or more, as fewer aren't split into builds)
#       precon  gaps between the positions in `cards` of the cards in the commander's precon: the
#              oldest Commander set it's in, every deck of it (decks barely changed from it play
#              these together, which the site's packages leave out)
#       combos  Commander Spellbook combos at least COMMON of the decks play every card of (MIN_COMBO_DECKS
#              at least), most played first: [Spellbook id, card numbers (with the commander's), other
#              pieces it needs ("Mana Dork"), what it makes (its first three results), how it works:
#              [mana needed, easy prerequisites, notable ones, steps (one a line)] ("": none)]
#       price  what a typical (median) deck costs, in US cents (-1: unknown)
#       bracket  the typical bracket of the decks that give one (0: none do)
#       themes  the Tagger tags these decks play far more of than other decks do
#       results  how many of its decks are in the last two years' cEDH tournament results (absent: none)
#       alike  the commanders whose decks play the most of the same cards: [file name, % alike, [the cards both
#              play that count the most]], most alike first (see commanders_alike; absent: under ALIKE_FEW decks)
#   results/<card>.json  a commander's cEDH tournament results (from results.jsonl.gz), for each
#              of RESULT_WINDOWS (days back): totals: [decks, games, wins, decks in events with a
#              top cut, top cuts, draws] per window; cards: what the decks play (card numbers, most
#              played first; in at least MIN_RESULT_DECKS decks); stats: for each card, the totals
#              of the decks that play it (less draws), one window after another; top: the newest finishes in the
#              top TOP_FINISH, [date, event, players, standing, wins, losses, draws, decklist link,
#              pilot, pilot's name, the deck's number in results/lists/, its tournament's TopDeck id]; pilots: every pilot of its decks, [pilot, name, totals one window
#              after another], most decks first (pilot: our player number, see RESULTS);
#              field: the totals of every tournament deck (with draws, a deck wins less than a
#              quarter of its games, so this is what a commander's decks are measured against)
#   results/lists/<card>.json  a commander's tournament decks one by one, fetched to test a package
#              of cards: cards (every card they play, most played first) and decks: [narrowest
#              window, games, wins, top cut (0: none in the event, 1: missed, 2: made), gaps
#              between the positions in cards of the cards it plays]; months: the month ("YYYY-MM")
#              of each deck's tournament, in the same order as decks; tournaments: their TopDeck ids, and events:
#              each deck's [its tournament there, standing], which a link finds it by (its place in decks changes
#              as tournaments age out of the two years; a day and standing repeat for a fifth of decks)
#   results/card-commanders/<block>.json  for each of a block of CARD_BLOCK cards, the commanders whose
#              tournament decks play it (MIN_RESULT_DECKS or more in two years), flat: [commander's number in
#              results/index.json, then for each window the decks playing it, their games and wins, ...]
#   results/pilots.json  every pilot, for finding one by name or commander: see pilot_index()
#   results/pilots/<block>.json  for the pilots numbered in a block of PILOT_BLOCK: {pilot: [name,
#              [[date, event, players, top cut (players; 0: none), standing, wins, losses, draws, commander file name ("": not
#              known), commander as results.jsonl.gz writes it, decklist link, its number in results/lists/
#              (-1: none), its tournament's TopDeck id]], newest first, the cards they like (see pilot_cards), TopDeck profile id, the pilots
#              at the most of the same events (see pilot_rivals)]}
#   results/ranking.json  the pilots with RANKED_DECKS tournament decks or more: windows as above, and
#              pilots: [pilot, name, totals one window after another], most decks first
#   results/index.json  the Tournaments tab: windows and field as above; highlights: see highlights();
#              commanders: every commander
#              with tournament decks, [file name, totals one window after another], most decks first;
#              cards: the cards at least MIN_POOLED_DECKS decks play; stats: for each card, per window,
#              [decks, commanders counted, lift (in hundredths of a point), evidence (hundredths)],
#              from pooled()
#   index.json  staples: the cards at least STAPLE of all decks play, which the site's packages need
#              more than (Force of Will and Force of Negation say nothing about a commander).
#              commanders: every commander with a file: [file name, deck count]. Also windows (days) and
#              since: the date each window starts (null: not known yet). Nearly every page reads it, so
#              it's kept small.
#   leaders.json  the names of the cards that lead a commander with a file: {cards: their numbers, as gaps,
#              names}, so a commander's page can read its address, and show, without index/names.json (every
#              card's name). Left out: a card whose link (link_name) a more played card has, as links go to that one
#   signatures.json  {file name: the SIGNATURE cards its decks play far more often than other decks do},
#              only for a pasted deck: to find decks with other commanders, and for commanders without
#              enough decks.
#   trends.json  themes (tag names); every commander with a file, most decks first: [file name,
#              decks made [ever, in each window], price, bracket, theme numbers]; and everything:
#              [decks made, gaps between the cards they play, [how many play each card, per window]]
#              over all their decks
#   trend-combos.json  the Commander Spellbook combos the decks of the commanders in trends.json play every
#              card of, for Trends: totals: [[identity (WUBRG bits), decks made ever, in each window]], over
#              those commanders' decks; combos: [[Spellbook id, card numbers, other pieces it needs, what it
#              makes, [[identity, decks playing it made ever, in each window]]]], the TREND_COMBOS most played
#              (in MIN_COMBO_DECKS decks or more), most played first
#   trend-combo-details/<block>.json  for each of a block of COMBO_BLOCK of trend-combos.json's combos, in its
#              order, fetched when asked for: [mana needed, easy prerequisites, notable ones, steps (how it
#              works), [[commander file name, its decks playing it ever]] (the COMBO_COMMANDERS most)]
#   trend-cards/<identity>.json  the same as everything, for each commander in trends.json of that
#              color identity (WUBRG bits, as in the card index): [its number in trends.json, gaps,
#              per window]. Most of its cards; a filter fetches just the identities it keeps.
#   card-commanders/<block>.json  for each of a block of CARD_BLOCK cards, the commanders in
#              trends.json that play it, flat: [commander number, decks playing it ever, ...]
OUT_DIR = os.path.join(ROOT, "site", "decks")
RESULT_WINDOWS = [90, 180, 365, 730]  # days back: the periods commander pages show tournament results for
MIN_RESULT_DECKS = 2  # a card fewer of a commander's tournament decks play says nothing yet
MIN_POOLED_DECKS = 10  # tournament decks playing a card for the Tournaments tab to list it
POOL_DECKS = 3  # a commander's decks with a card, and without it, for it to count toward the card's overall result
PRIOR_GAMES, DESIGN_EFFECT = 100, 2  # as in cardResults (site/deck.js)
PILOT_BLOCK = 64  # pilots per results/pilots/ file, by player number
RANKED_DECKS = 5  # tournament decks in two years for a pilot to be ranked
PILOT_CARDS = 48  # the cards a pilot likes, on their page
RIVALS, RIVAL_EVENTS = 8, 3  # on a pilot's page, the pilots at the most of the same events, at RIVAL_EVENTS or more
MONTH, BEFORE = 30, 90  # days: highlights compare the last month with the BEFORE days before it
BEST_DECKS, BREAKOUT_DECKS, RISING_DECKS = 20, 10, 15  # decks a commander needs for each highlight
TOP_FINISH, MAX_FINISHES = 4, 200  # best finishes on a commander page: the newest MAX_FINISHES in the top 4
MIN_DECKS = 5  # fewer decks than this don't make useful recommendations
MIN_COMBO_DECKS = 5  # decks playing every card of a combo, for its commander's file to have it
TREND_COMBOS = 3000  # the most played combos in trend-combos.json
COMBO_BLOCK = 100  # combos per trend-combo-details/ file
COMBO_COMMANDERS = 24  # the commanders playing a combo most, in trend-combo-details/
STAPLE = 0.05  # of all decks: a card played this widely says nothing about a commander's packages
MAX_DECKS = 10000  # per commander, newest first: keeps a file around 1 MB to download (gzipped)
SIGNATURE = 24
SHOWN_SIGNATURE = 60
COMMON = 0.02  # same as `rare` in findBuilds (site/deck.js)
BUILD_DECKS = 100  # 2 * DECKS_PER_BUILD in site/deck.js
MAX_TAG_CARDS = 2000  # tags on more cards than this ("removal") don't tell builds apart
THEMES = 6  # Tagger tags a commander's decks are known for, which Trends finds commanders by
WINDOWS = [90, 30, 7]  # days, for Trends: decks made in the last 90, 30 and 7 days
TREND_SHARE, TREND_DECKS = 0.15, 3  # a commander's cards in trend-cards/ (see build)
CARD_BLOCK = 16  # cards per card-commanders/ file: the most played are in most commanders' decks
ALIKE_DECKS = 50  # decks a commander needs to be compared with the others: fewer say too little
ALIKE_FEW = 10  # decks for a commander with fewer to be compared with those, as a first guess
ALIKE_SHARE = 0.1  # of a commander's decks: the cards that make it up, to compare it by
ALIKE, ALIKE_LEAST, ALIKE_WHY = 12, 10, 4  # the most alike commanders kept, from ALIKE_LEAST% alike, each with the
# ALIKE_WHY cards both play that count the most
# Tags about how a card is worded or printed rather than what a deck does with it
NOT_A_PLAN = re.compile(r"^cycle-|-effect$|vanilla|^multiple-|^passive-ability$|^delayed-trigger$|"
                        r"^inverted-effects$|^intervening-if|out-of-color|^noncreature-typal$|"
                        r"^unique-type-line$|^drawback$|^cheaper-than-mv$|^staple-with")


def commanders_alike(shares, newer=None):
    """{commander file name: [[file name, % alike, [cards]]]}: for each commander in shares ({file name: {card:
    the share of its decks that play it}}, those at least ALIKE_SHARE do), the ALIKE commanders whose decks play
    the most of the same cards (a card in one of them at most), and the ALIKE_WHY cards both play that count the
    most. Each commander is its cards, by share and by how few commanders' decks play them (IDF: Sol Ring says
    little), and two are as alike as the cosine between them, as decks are in site/deck.js. newer: commanders with
    fewer decks, the same way: each found its most alike among shares' (which alone weigh the cards), not
    among each other, as a few decks are a rough guess."""
    import numpy as np  # here, not at the top: the crawl runs without it
    keys = sorted(shares)
    if len(keys) < 2:
        return {}
    cards = sorted({c for s in shares.values() for c in s})
    col = {c: i for i, c in enumerate(cards)}
    # ponytail: dense (commanders × cards, ~300 MB for 3,300 × 23,000); scipy.sparse if there are many more
    m = np.zeros((len(keys), len(cards)), dtype=np.float32)
    for r, k in enumerate(keys):
        for c, share in shares[k].items():
            m[r, col[c]] = share
    idf = np.log(len(keys) / np.count_nonzero(m, axis=0)).astype(np.float32)
    m *= idf
    m /= np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)

    def most_alike(v, near, own=None):
        """The ALIKE of keys most alike v (a commander's row, its cosines with each of keys in near)"""
        kept, shown = [], set()
        for b in np.argsort(-near, kind="stable"):
            pct = round(float(near[b]) * 100)
            if pct < ALIKE_LEAST or len(kept) == ALIKE:
                break
            leads = set(keys[b].split("-"))
            if b == own or leads & shown:  # a card in one of them only: Thrasios's dozen partners would fill the list
                continue
            shown |= leads
            both = v * m[b]
            why = np.argsort(-both, kind="stable")[:ALIKE_WHY]
            kept.append([keys[b], pct, [cards[j] for j in why if both[j] > 0]])
        return kept

    near = m @ m.T  # every pair at once: far quicker than a row at a time
    out = {key: kept for a, key in enumerate(keys) if (kept := most_alike(m[a], near[a], own=a))}
    del near
    later = sorted(newer or {})
    for i in range(0, len(later), 256):  # a block at a time, to hold little at once
        block = np.zeros((len(later[i:i + 256]), len(cards)), dtype=np.float32)
        unseen = np.zeros(len(block), dtype=np.float32)  # its cards none of shares' play: as rare as can be
        for r, k in enumerate(later[i:i + 256]):
            for c, share in newer[k].items():
                if c in col:
                    block[r, col[c]] = share * idf[col[c]]
                else:
                    unseen[r] += (share * math.log(len(keys))) ** 2
        block /= np.maximum(np.sqrt((block * block).sum(axis=1) + unseen), 1e-9)[:, None]
        for r, near in enumerate(block @ m.T):
            if kept := most_alike(block[r], near):
                out[later[i + r]] = kept
    return out


def played_combos(decks, here, leaders, by_rarest):
    """The combos (see build: by_rarest) at least COMMON of these decks (here: plays by card) play every
    card of, most played first, as written in a commander's file."""
    least = max(MIN_COMBO_DECKS, COMMON * len(decks))
    sets, masks = [set(played) for _, played in decks], {}

    def mask(c):  # the decks playing c, as bits
        if c not in masks:
            masks[c] = sum(1 << i for i, s in enumerate(sets) if c in s)
        return masks[c]
    found = []
    for c in [*here, *leaders]:
        for id, ns, must, shown in by_rarest.get(c, ()):
            need = [x for x in ns if x not in leaders]
            if must <= leaders and all(here[x] >= least for x in need):
                k = (mask(need[0]) if need else (1 << len(decks)) - 1)
                for x in need[1:]:
                    k &= mask(x)
                k = k.bit_count()
                if k >= least:
                    found.append((-k, id, ns, shown))
    return [[id, ns, *shown] for _, id, ns, shown in sorted(found, key=lambda f: f[:2])]


def gaps(numbers):
    return [b - a for a, b in zip([0] + numbers, numbers)]


def link_name(name):
    """A card's name as links write it: slugOf in site/deck.js ("Kinnan, Bonder Prodigy" -> kinnan-bonder-prodigy)."""
    plain = "".join(ch for ch in unicodedata.normalize("NFD", name.split(" // ")[0]) if not unicodedata.category(ch).startswith("M"))
    return re.sub(r"[^a-z0-9]+", "-", plain.lower().replace("æ", "ae")).strip("-")


def leader_names(keys, names):
    """leaders.json, for the commanders with these file names (names: every card's, by number)."""
    first = {}
    for i, name in enumerate(names):
        first.setdefault(link_name(name), i)
    leaders = [c for c in sorted({int(c) for key in keys for c in key.split("-")}) if first[link_name(names[c])] == c]
    return {"cards": gaps(leaders), "names": [names[c] for c in leaders]}


def themes(here, n, usual, card_tags, count=THEMES):
    """The Scryfall Tagger tags whose cards these n decks (here: plays by card) play the most more of
    than decks in general do (usual: plays per deck by tag), relative to how many they play anyway:
    buildTags in site/deck.js, against every deck instead of the commander's own. A tag mostly on
    the same cards as a better one is skipped."""
    mine = Counter()
    for c, k in here.items():
        for t in card_tags[c]:
            mine[t] += k
    more = {t: mine[t] / n - usual[t] for t in mine}
    picked = []
    for t in sorted((t for t in more if more[t] >= 0.5), key=lambda t: -more[t] / (usual[t] + 1) ** .5):
        if len(picked) >= count:
            break
        played = {c for c in here if t in card_tags[c]}
        if all(len(played & p) / len(played | p) < 0.5 for _, p in picked):
            picked.append((t, played))
    return [t for t, _ in picked]


def made_dates(decks, dated):
    """{deck id: when it was made}: its creation date, or for an Archidekt deck crawled before those
    were kept, that of the last dated deck before it (Archidekt numbers decks as they're made), so
    it's in a window just when it would be by id. "" when nothing tells. dated: (id, creation date)
    of every Archidekt deck that has one, sorted."""
    ids = [i for i, _ in dated]
    made = {}
    for d in decks:
        if d.get("created"):
            made[d["id"]] = d["created"]
        else:
            k = bisect.bisect(ids, d["id"]) if isinstance(d["id"], int) else 0
            made[d["id"]] = dated[k - 1][1] if k else ""
    return made


def month_counts(dates):
    """["YYYY-MM", [how many of these dates fall in that month, then each month after, through the
    last]], leaving out "" (unknown); None if every date is."""
    months = Counter(d[:7] for d in dates if d)
    if not months:
        return None
    y, m, counts = int(min(months)[:4]), int(min(months)[5:7]), []
    while not counts or f"{y:04d}-{m:02d}" <= max(months):
        counts.append(months[f"{y:04d}-{m:02d}"])
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return [min(months), counts]


def window_plays(decks, since, made):
    """For [(deck, cards it plays)]: how many were made ever and in each window (since: the date each
    starts; made: see made_dates), and how many of those play each card: {card: [ever, per window]}."""
    windows = [[1] + [int(s is not None and made[d["id"]] >= s) for s in since] for d, _ in decks]
    counts = [sum(col) for col in zip(*windows)] or [0] * (len(since) + 1)
    plays = defaultdict(lambda: [0] * len(counts))
    for (_, played), w in zip(decks, windows):
        for c in played:
            for k, inside in enumerate(w):
                plays[c][k] += inside
    return counts, plays


def trend_cards(made, plays, share, least):
    """[gaps between the cards at least `share` of the decks and `least` decks play in some window,
    [how many play each, per window]]"""
    kept = sorted(c for c, ks in plays.items() if any(k >= max(least, share * m) for k, m in zip(ks, made)))
    return [gaps(kept), [[plays[c][k] for c in kept] for k in range(len(made))]]


def median(values, missing):
    values = sorted(values)
    return values[len(values) // 2] if values else missing


def card_numbers(cards):
    """{lowercase name: card number}: whole names, and double-faced cards' front faces"""
    number = {}
    for i, c in enumerate(cards):  # most played printing first, as in the card index
        if c.get("name"):
            number.setdefault(c["name"].lower(), i)
            number.setdefault(c["name"].split(" // ")[0].lower(), i)
    return number


def commander_key(lead, number):
    """A commander file name from a results entry's "A / B", or None for a commander not in the card index"""
    leads = [number.get(n.lower()) for n in lead.split(" / ")] if lead else [None]
    return None if None in leads else "-".join(str(n) for n in sorted(leads))


def tournament_stats(results, cards, today):
    """{commander file name: its results/ file} from the tournaments in results.jsonl.gz ({id:
    tournament}). Cards are matched by name: whole, or a double-faced card's front face."""
    number = card_numbers(cards)
    basic = {i for i, c in enumerate(cards) if "Basic" in c.get("type_line", "")}
    since = [(today - timedelta(days)).isoformat() for days in RESULT_WINDOWS]

    # The windows nest, so a deck is added once, to the narrowest it's in, and each window then takes
    # in the narrower ones' (cumulative)
    def add(counts, w, row):  # row: [decks, games, wins, decks in events with a top cut, top cuts, draws]
        for i, x in enumerate(row):
            counts[w][i] += x

    def cumulative(counts):
        for w in range(1, len(counts)):
            for i in range(len(counts[w])):
                counts[w][i] += counts[w - 1][i]
        return counts

    # Each name as written, looked up once: the same few thousand names fill every decklist
    written = {n for t in results.values() for e in t["entries"] for n in e[6]}
    card_of = {n: number.get(n.lower()) for n in written}
    by_key = defaultdict(list)
    field = [[0] * 6 for _ in since]
    for t in results.values():
        w = next((w for w, day in enumerate(since) if t["date"] >= day), None)
        if w is None:
            continue
        for n, (lead, standing, wins, losses, draws, link, names, *who) in enumerate(t["entries"]):
            cut = t["top_cut"]
            row = [1, wins + losses + draws, wins, int(cut > 0), int(0 < standing <= cut), draws]
            add(field, w, row)
            key = commander_key(lead, number)
            if key is None:
                continue
            played = {card_of[n] for n in names} - {None} - basic - {int(n) for n in key.split("-")}
            by_key[key].append((t, w, standing, [wins, losses, draws], link, played, row, (who or [0, ""])[:2], n))
    cumulative(field)
    out = {}
    for key, entries in by_key.items():
        totals = [[0] * 6 for _ in since]
        stats = defaultdict(lambda: [[0] * 5 for _ in since])  # the same, less draws
        pilots, pilot_names = defaultdict(lambda: [[0] * 6 for _ in since]), {}
        top = []
        for i, (t, w, standing, record, link, played, row, who, _) in enumerate(entries):
            add(totals, w, row)
            if who[0]:
                add(pilots[who[0]], w, row)
                pilot_names[who[0]] = who[1]
            decks, games, wins, cut_decks, cuts, _ = row
            for c in played:  # add(), unrolled: this runs once per card of every deck
                s = stats[c][w]
                s[0] += decks
                s[1] += games
                s[2] += wins
                s[3] += cut_decks
                s[4] += cuts
            if standing <= TOP_FINISH:
                top.append([t["date"], t["name"], t["size"], standing, *record, link, *who, i, str(t["id"])])
        cumulative(totals)
        for counts in [*stats.values(), *pilots.values()]:
            cumulative(counts)
        kept = sorted((c for c in stats if stats[c][-1][0] >= MIN_RESULT_DECKS), key=lambda c: (-stats[c][-1][0], c))
        # Every deck, for testing a package of cards: its narrowest window, games, wins, top cut
        # (0: none in its event, 1: missed it, 2: made it) and cards (positions in `cards`, as gaps)
        everything = sorted(stats, key=lambda c: (-stats[c][-1][0], c))
        position = {c: p for p, c in enumerate(everything)}
        events = {i: k for k, i in enumerate(dict.fromkeys(str(t["id"]) for t, *_ in entries))}  # TopDeck id: its place
        out[key] = {"windows": RESULT_WINDOWS, "totals": totals, "cards": kept,
                    "stats": [sum(stats[c], []) for c in kept],
                    "top": sorted(top, key=lambda f: (f[0], -f[2]), reverse=True)[:MAX_FINISHES], "field": field,
                    "pilots": [[p, pilot_names[p], *sum(counts, [])]
                               for p, counts in sorted(pilots.items(), key=lambda x: (-x[1][-1][0], x[0]))],
                    "lists": {"cards": everything, "decks": [[w, row[1], row[2], row[3] + row[4], *gaps(sorted(position[c] for c in played))]
                                                             for t, w, standing, record, link, played, row, who, _ in entries],
                              "months": [t["date"][:7] for t, *_ in entries],
                              "tournaments": list(events),
                              "events": [[events[str(t["id"])], standing] for t, w, standing, *_ in entries]},
                    "refs": [(t["id"], n) for t, *_, n in entries]}
    return out


def pilot_histories(results, cards, standings=None):
    """{pilot: [name, their tournament decks, newest first, TopDeck profile]} (see results/pilots/
    above), from the tournaments in results.jsonl.gz; the name and profile are the newest known.
    standings: tournament_stats', to find each deck in its commander's results/lists/ file."""
    number = card_numbers(cards)
    where = {ref: i for s in (standings or {}).values() for i, ref in enumerate(s["refs"])}
    out = {}
    for t in sorted(results.values(), key=lambda t: t["date"], reverse=True):
        for n, (lead, standing, wins, losses, draws, link, _, *who) in enumerate(t["entries"]):
            if who and who[0]:
                pilot = out.setdefault(who[0], [who[1], [], ""])
                pilot[1].append([t["date"], t["name"], t["size"], t["top_cut"], standing, wins, losses, draws,
                                 commander_key(lead, number) or "", lead, link, where.get((t["id"], n), -1), str(t["id"])])
                pilot[2] = pilot[2] or (who[2:] or [""])[0]
    return out


def one_name(results):
    """results (copied), with each pilot under the newest name they played under on every entry: an entry
    keeps the name it was entered with, and some pilots change theirs ("Rob King" to "Rob King [DAWG]")"""
    names = {}
    for t in sorted(results.values(), key=lambda t: t["date"]):
        for e in t["entries"]:
            if len(e) > 8 and e[7] and e[8]:
                names[e[7]] = e[8]
    return {i: {**t, "entries": [[*e[:8], names.get(e[7], e[8]), *e[9:]] if len(e) > 8 and e[7] else e
                                 for e in t["entries"]]} for i, t in results.items()}


def base_name(name):
    """A pilot's name less team tags and the like, to tell whether two numbers are one person: "Jake McMillan
    [BAD]" and "Janos Nado // CriticalEDH" are "jake mcmillan" and "janos nado" """
    name = re.split(r"\s+(?://|\||-)\s+", name)[0]
    name = re.sub(r"\[[^]]*\]|\([^)]*\)|\{[^}]*\}", " ", name.lower())
    return " ".join(re.sub(r"[^\w\s]", " ", name).split())


TWICE_FIXED = "2026-12-03"  # decks updated since are read with their commander once (slim_deck)
UNMATCHED_SHARE = 0.01  # of the card names in tournament decklists: more matching no card is a problem


def data_checks(results, cards, repeated, twice):
    """What a database's keys would refuse, checked on every build: [(fine, what was found)]. results: the
    tournaments built from, as they came; repeated: decks found in more than one corpus file; twice: decks
    updated since TWICE_FIXED that name their commander twice."""
    standings = sum(len(t["entries"]) - len({e[1] for e in t["entries"]}) for t in results.values())
    numbers = defaultdict(set)
    for t in results.values():
        for e in t["entries"]:
            if len(e) > 9 and e[9] and e[7]:
                numbers[e[9]].add(e[7])
    shared = sum(len(ps) > 1 for ps in numbers.values())
    number = card_numbers(cards)
    written = [n for t in results.values() for e in t["entries"] for n in e[6]]
    unmatched = Counter(n for n in written if n.lower() not in number)
    share = sum(unmatched.values()) / max(len(written), 1)
    return [(not repeated, f"{repeated:,} decks are in more than one corpus file"),
            (not twice, f"{twice:,} decks updated since {TWICE_FIXED} name their commander twice"),
            (not standings, f"{standings:,} tournament standings are repeated within their event"),
            (not shared, f"{shared:,} TopDeck profiles are on more than one pilot number"),
            (share <= UNMATCHED_SHARE, f"{share:.2%} of the card names in tournament decklists match no card "
                                       f"({len(unmatched):,} names, most often {', '.join(n for n, _ in unmatched.most_common(3)) or 'none'})")]


# A name TopDeck shows for a player who hid theirs: 600-odd accounts, so not one person
HIDDEN_NAME = re.compile(r"^\s*(unknown|unkonwn)(\s+player)?\s*$", re.I)


def one_pilot(results):
    """results (copied), with a pilot split over several numbers under one. Entries from before TopDeck profiles
    were kept often got a number each, so the one number with a profile takes those without one whose name
    (the newest, as one_name) is the same but for team tags and case, as long as no two of them were at one
    event: one person can't sit twice. Two numbers with profiles are two accounts, maybe two people: left apart.
    A pilot under a HIDDEN_NAME is an unknown one (0): their decks count, but not as anyone's."""
    names, profiled, events = {}, set(), defaultdict(set)
    for t in sorted(results.values(), key=lambda t: t["date"]):
        for e in t["entries"]:
            if len(e) > 8 and e[7]:
                events[e[7]].add(t["id"])
                names[e[7]] = e[8] or names.get(e[7], "")
                if len(e) > 9 and e[9]:
                    profiled.add(e[7])
    alike = defaultdict(list)
    for p, name in names.items():
        if len(base_name(name).split()) >= 2:  # one word ("Alex", "Kai") is too many people
            alike[base_name(name)].append(p)
    into = {}
    for ps in alike.values():
        kept = [p for p in ps if p in profiled]
        if len(ps) > 1 and len(kept) == 1 and sum(map(len, (events[p] for p in ps))) == len(set().union(*(events[p] for p in ps))):
            into.update((p, kept[0]) for p in ps if p != kept[0])
    into.update((p, 0) for p, name in names.items() if HIDDEN_NAME.match(name))
    return {i: {**t, "entries": [[*e[:7], into[e[7]], *e[8:]] if len(e) > 8 and e[7] in into else e
                                 for e in t["entries"]]} for i, t in results.items()}


def pilot_index(histories):
    """results/pilots.json: every pilot in pilot_histories(), [pilot, name, tournament decks, then each
    commander file name they played and how many decks of it, most first], the most decks first"""
    out = []
    for p, (name, rows, _) in histories.items():
        played = Counter(r[8] for r in rows if r[8])
        out.append([p, name, len(rows), *[x for key, n in played.most_common() for x in (key, n)]])
    return sorted(out, key=lambda x: (-x[2], x[1].lower()))


def pilot_rivals(results, histories):
    """{pilot: [[pilot, name, events together, events they finished ahead at]]}: for each pilot with RANKED_DECKS
    tournament decks or more, the RIVALS others with as many they sat at the most events with (RIVAL_EVENTS or
    more). Ahead: a better standing (decklists only say who played, not who beat whom)."""
    kept = {p for p, (_, rows, _) in histories.items() if len(rows) >= RANKED_DECKS}
    together, ahead = Counter(), Counter()
    for t in results.values():
        here = sorted((e[7], e[1]) for e in t["entries"] if len(e) > 8 and e[7] in kept)
        for i, (a, at) in enumerate(here):
            for b, bt in here[i + 1:]:
                if a != b:
                    together[a, b] += 1
                    ahead[a, b] += at < bt
                    ahead[b, a] += bt < at
    met = defaultdict(list)
    for (a, b), k in together.items():
        if k >= RIVAL_EVENTS:
            met[a].append((b, k))
            met[b].append((a, k))
    return {p: [[b, histories[b][0], k, ahead[p, b]] for b, k in sorted(ps, key=lambda x: (-x[1], x[0]))[:RIVALS]]
            for p, ps in met.items()}


def pilot_cards(results, cards, standings):
    """The cards each pilot likes: for pilots with 2 or more decks of commanders in standings, the
    PILOT_CARDS cards in the most more of their decks than expected, from 2 of their decks or more.
    Expected: how many would play it if their decks were like the same commanders' tournament decks
    over two years (each commander's share of decks playing it, times the pilot's decks of it).
    {pilot: [[card, decks, games, wins, expected decks (to a tenth)]]}, the most more first"""
    number = card_numbers(cards)
    basic = {i for i, c in enumerate(cards) if "Basic" in c.get("type_line", "")}
    share = {key: {c: row[-5] / s["totals"][-1][0] for c, row in zip(s["cards"], s["stats"])} for key, s in standings.items()}
    card_of = {}  # each name as written, looked up once
    played = defaultdict(lambda: defaultdict(lambda: [0, 0, 0]))  # pilot: card: [decks, games, wins]
    leads = defaultdict(Counter)  # pilot: their decks of each commander
    for t in results.values():
        for lead, _, wins, losses, draws, _, names, *who in t["entries"]:
            key = commander_key(lead, number)
            if not who or not who[0] or key not in share:
                continue
            leads[who[0]][key] += 1
            for n in names:
                if n not in card_of:
                    card_of[n] = number.get(n.lower())
            for c in {card_of[n] for n in names} - {None} - basic - {int(n) for n in key.split("-")}:
                s = played[who[0]][c]
                s[0] += 1
                s[1] += wins + losses + draws
                s[2] += wins
    out = {}
    for p, counts in played.items():
        if sum(leads[p].values()) < 2:
            continue
        liked = [(c, s, sum(k * share[key].get(c, 0) for key, k in leads[p].items())) for c, s in counts.items() if s[0] >= 2]
        out[p] = [[c, *s, round(e, 1)] for c, s, e in sorted(liked, key=lambda x: (x[2] - x[1][0], x[0])) if s[0] > e][:PILOT_CARDS]
    return out


def ranking(histories, today):
    """results/ranking.json's pilots: those with RANKED_DECKS decks or more in pilot_histories(), with
    their totals per window as in tournament_stats"""
    since = [(today - timedelta(days)).isoformat() for days in RESULT_WINDOWS]
    out = []
    for p, (name, rows, _) in histories.items():
        if len(rows) < RANKED_DECKS:
            continue
        totals = [[0] * 6 for _ in since]
        for day, _, _, cut, standing, wins, losses, draws, *_ in rows:
            for w, start in enumerate(since):
                if day >= start:
                    for i, x in enumerate([1, wins + losses + draws, wins, int(cut > 0), int(0 < standing <= cut), draws]):
                        totals[w][i] += x
        out.append([p, name, *sum(totals, [])])
    return sorted(out, key=lambda r: (-r[-6], r[1].lower()))


def points(games, wins, draws):
    """Match points per game: 5 for a win, 1 for a draw"""
    return (5 * wins + draws) / games if games else 0


def highlights(results, cards, today):
    """The last MONTH's standout commanders, against the BEFORE days before it, three different ones
    if they can be: best, the most match
    points a game (from BEST_DECKS decks or more); breakout, the most decks for its share of the
    decks before (from BREAKOUT_DECKS); rising, the biggest gain in points a game (RISING_DECKS on each
    side). Each [file name, decks, points a game, pilots, then] (then: the breakout's share of decks
    before (unsmoothed), or the rising one's points a game; else null), or null for none. field: points a game,
    every deck's in the last month; decks: how many decks that is."""
    number = card_numbers(cards)
    month = (today - timedelta(MONTH)).isoformat()
    before = (today - timedelta(MONTH + BEFORE)).isoformat()
    now, then = defaultdict(lambda: [0, 0, 0, 0]), defaultdict(lambda: [0, 0, 0, 0])  # decks, games, wins, draws
    pilots = defaultdict(set)
    for t in results.values():
        side = now if t["date"] >= month else then if t["date"] >= before else None
        for lead, _, wins, losses, draws, _, _, *who in t["entries"] if side is not None else []:
            key = commander_key(lead, number)
            if key is None:
                continue
            for i, x in enumerate([1, wins + losses + draws, wins, draws]):
                side[key][i] += x
            if side is now and who and who[0]:
                pilots[key].add(who[0])
    ppg = lambda s: points(*s[1:])
    decks_now, decks_then = sum(s[0] for s in now.values()), sum(s[0] for s in then.values())

    taken = set()  # each a different commander

    def pick(least, score, was=lambda k: None):
        found = max((k for k in now if now[k][0] >= least and k not in taken and score(k) is not None),
                    key=lambda k: (score(k), k), default=None)
        taken.add(found)
        return found and [found, now[found][0], round(ppg(now[found]), 3), len(pilots[found]),
                          None if was(found) is None else round(was(found), 4)]
    share_then = lambda k: (then[k][0] + 1) / (decks_then + 1)  # one deck's worth: a commander new this month
    return {
        "days": MONTH, "before": BEFORE, "decks": decks_now,
        "field": round(points(sum(s[1] for s in now.values()), sum(s[2] for s in now.values()), sum(s[3] for s in now.values())), 3),
        "best": pick(BEST_DECKS, lambda k: ppg(now[k])),
        "breakout": pick(BREAKOUT_DECKS, lambda k: now[k][0] / decks_now / share_then(k), lambda k: then[k][0] / max(decks_then, 1)),
        "rising": pick(RISING_DECKS, lambda k: ppg(now[k]) - ppg(then[k]) if then[k][0] >= RISING_DECKS else None,
                       lambda k: ppg(then[k])),
    }


def pooled(standings, field):
    """Each card's result across commanders, from tournament_stats' standings: the difference in
    games won between a commander's decks with the card and its decks without, averaged over the
    commanders whose decks are POOL_DECKS or more on each side, each weighted by how much its
    difference can be trusted (1 / (1/games with + 1/games without)). So a card is only ever
    compared within a commander, and a strong commander playing it doesn't make it look good.
    lift: that average, pulled toward no difference by PRIOR_GAMES games' worth; evidence: how many
    standard errors it is (a deck's games counted as 1/DESIGN_EFFECT as many independent ones), as
    in cardResults (site/deck.js). {card: [[decks, commanders, lift, evidence] per window]}"""
    sums = defaultdict(lambda: [[0.0, 0.0, 0, 0] for _ in RESULT_WINDOWS])  # weighted sum, weights, decks, commanders
    for data in standings.values():
        for card, row in zip(data["cards"], data["stats"]):
            for w, (decks, games, wins, *_) in enumerate(data["totals"]):
                d, g, k = row[5 * w:5 * w + 3]
                s = sums[card][w]
                s[2] += d
                if d >= POOL_DECKS and decks - d >= POOL_DECKS and 0 < g < games:
                    weight = 1 / (1 / g + 1 / (games - g))
                    s[0] += weight * (k / g - (wins - k) / (games - g))
                    s[1] += weight
                    s[3] += 1
    out = {}
    for card, windows in sums.items():
        out[card] = []
        for (total, weights, decks, commanders), (_, games, wins, *_) in zip(windows, field):
            rate = wins / games if games else 0
            if not weights or not 0 < rate < 1:
                out[card].append([decks, 0, 0.0, 0.0])
                continue
            difference = total / weights
            evidence = difference / (DESIGN_EFFECT * rate * (1 - rate) / weights) ** 0.5
            out[card].append([decks, commanders, difference * weights / (weights + PRIOR_GAMES), evidence])
    return out


def commanders_playing(standings, ranked):
    """{card: the commanders whose tournament decks play it, flat: [its number in ranked (results/index.json's
    commanders), then for each window its decks playing the card, their games and wins, ...]}, from
    tournament_stats' standings"""
    out = defaultdict(list)
    for i, key in enumerate(ranked):
        for card, row in zip(standings[key]["cards"], standings[key]["stats"]):
            out[card] += [i, *(x for w in range(0, len(row), 5) for x in row[w:w + 3])]
    return out


def load_combos(path=COMBOS):
    """Commander Spellbook's combos: [(id, oracle ids, those that must be the commander, what a commander's
    file says of it: [other pieces it needs, what it makes, how it works])], see build. Downloads them the
    first time (about 30 MB; unzipped, 2 GB to read)."""
    if not os.path.exists(path):
        print(f"Downloading {COMBOS_URL}...", flush=True)
        with urllib.request.urlopen(urllib.request.Request(COMBOS_URL, headers={"User-Agent": HEADERS["User-Agent"]})) as r,                 open(path, "wb") as f:
            shutil.copyfileobj(r, f)
    with gzip.open(path, "rt", encoding="utf-8") as f:
        variants = json.load(f)["variants"]
    return [(v["id"], [u["card"]["oracleId"] for u in v["uses"]],
             [u["card"]["oracleId"] for u in v["uses"] if u.get("mustBeCommander")],
             [[r["template"]["name"] for r in v["requires"]], [p["feature"]["name"] for p in v["produces"]][:3],
              [v["manaNeeded"], v["easyPrerequisites"], v["notablePrerequisites"], v["description"]]])
            for v in variants if v["status"] == "OK"]


def precon_sets(in_sets, sets):
    """{oracle id: the Commander sets it's in, oldest first}, from load_printings."""
    return {o: sorted((s for s in ss if sets[s][2] == "commander"), key=lambda s: sets[s][1]) for o, ss in in_sets.items()}


def build(corpus, cards, tags=None, out_dir=OUT_DIR, prices=None, today=None, results=None, precons=None, combos=None):
    """corpus: called for the decks (see slim_deck), in lists that each have every deck of their
    commanders (see read_part); twice, first for what's true of every deck, then commander by
    commander, so just one list is held at a time. cards: Scryfall cards in card-index order;
    tags: Scryfall Tagger tags, {slug: (oracle ids, names)} (see load_oracle_tags);
    prices: {oracle id: cheapest USD price} (see load_printings); precons: see precon_sets;
    combos: see load_combos."""
    number = {c["oracle_id"]: i for i, c in enumerate(cards) if c.get("oracle_id")}
    basic = {c["oracle_id"] for c in cards if "Basic" in c.get("type_line", "")}
    # Banned in Commander now (Jeweled Lotus): left out of what its decks play, so nothing suggests it
    banned = {c["oracle_id"] for c in cards if c.get("legalities", {}).get("commander") == "banned"}
    prices, precons = prices or {}, precons or {}
    # Combos by their least played card (the highest number), which a commander's decks must play
    by_rarest = defaultdict(list)
    for id, oracles, must, shown in combos or []:
        if all(o in number for o in oracles):
            ns = [number[o] for o in oracles]
            by_rarest[max(ns)].append((id, ns, {number[o] for o in must}, shown))
    card_tags = defaultdict(list)
    for slug, (ids, _) in (tags or {}).items():
        if len(ids) <= MAX_TAG_CARDS and not NOT_A_PLAN.search(slug):
            for o in ids:
                if o in number:
                    card_tags[number[o]].append(slug)

    def grouped(decks):
        """{commander file name: [(deck, the cards it plays)], newest first}, leaving out decks found gone"""
        groups = defaultdict(list)
        for d in decks:
            if d.get("removed") or not all(o in number for o in d["commanders"]):
                continue
            key = "-".join(str(n) for n in sorted(number[o] for o in d["commanders"]))
            played = sorted({number[o] for o in d["cards"]
                             if o in number and o not in basic and o not in banned and o not in d["commanders"]})
            groups[key].append((d, played))
        for decks in groups.values():  # so nothing depends on the order decks are stored in
            decks.sort(key=lambda x: (x[0]["updated"], str(x[0]["id"])), reverse=True)
        return groups

    everywhere, total, dated, known = Counter(), 0, [], []  # known: the first and last creation dates
    shares, newer = {}, {}  # each commander's cards, to find the commanders most alike (commanders_alike)
    ids, repeated, twice = set(), 0, 0  # for data_checks
    for chunk in corpus():
        for d in chunk:
            repeated += d["id"] in ids
            ids.add(d["id"])
            twice += len(set(d["commanders"])) < len(d["commanders"]) and d["updated"] >= TWICE_FIXED
            if d.get("created") and not d.get("removed"):
                known = [min(known[0], d["created"]), max(known[1], d["created"])] if known else [d["created"]] * 2
                if isinstance(d["id"], int):
                    dated.append((d["id"], d["created"]))
        for key, decks in grouped(chunk).items():
            here = Counter(c for _, played in decks for c in played)
            everywhere.update(here)
            total += len(decks)
            if len(decks) >= ALIKE_FEW:  # a card one of a dozen decks plays isn't the commander's
                cut = ALIKE_SHARE * len(decks) if len(decks) >= ALIKE_DECKS else max(2, ALIKE_SHARE * len(decks))
                (shares if len(decks) >= ALIKE_DECKS else newer)[key] = {c: k / len(decks) for c, k in here.items() if k >= cut}
    alike = commanders_alike(shares, newer)
    dated.sort()
    # A window is every deck made from its first day on. None: no deck known to be made in it, or no
    # known deck is older, so the window isn't filled in yet.
    today = today or date.today()
    since = []
    for days in WINDOWS:
        cutoff = (today - timedelta(days)).isoformat()
        since.append(cutoff if known and known[0] < cutoff <= known[1] else None)
    usual = Counter()
    for c, k in sorted(everywhere.items()):
        for t in card_tags[c]:
            usual[t] += k / total
    if os.path.isdir(out_dir):
        shutil.rmtree(out_dir)
    # The last RESULT_DAYS days' tournaments: results.jsonl.gz keeps older ones too
    oldest = (today - timedelta(RESULT_DAYS)).isoformat()
    results = {i: t for i, t in (results or {}).items() if t["date"] >= oldest}
    for fine, found in data_checks(results, cards, repeated, twice):
        print(f"Check: {found}" if fine else f"::warning::{found}", flush=True)  # a warning shows on the deploy's run
    del ids
    results = one_name(one_pilot(results))
    standings = tournament_stats(results, cards, today)
    os.makedirs(os.path.join(out_dir, "results"))
    if standings:
        field = next(iter(standings.values()))["field"]
        overall = pooled(standings, field)
        kept = sorted((c for c in overall if overall[c][-1][0] >= MIN_POOLED_DECKS), key=lambda c: (-overall[c][-1][0], c))
        ranked = sorted(standings, key=lambda k: (-standings[k]["totals"][-1][0], k))
        write_json(os.path.join(out_dir, "results", "index.json"), {
            "windows": RESULT_WINDOWS, "field": field,
            "highlights": highlights(results, cards, today),
            "commanders": [[key, sum(standings[key]["totals"], [])] for key in ranked],
            "cards": kept,
            "stats": [[x for d, n, lift, evidence in overall[c] for x in (d, n, round(lift * 10000), round(evidence * 100))]
                      for c in kept]})
        playing = commanders_playing(standings, ranked)
        for b in {c // CARD_BLOCK for c in playing}:
            write_json(os.path.join(out_dir, "results", "card-commanders", f"{b}.json"),
                       [playing.get(n, []) for n in range(b * CARD_BLOCK, (b + 1) * CARD_BLOCK)])
    histories = pilot_histories(results, cards, standings)
    if histories:
        write_json(os.path.join(out_dir, "results", "pilots.json"), pilot_index(histories))
        liked = pilot_cards(results, cards, standings)
        rivals = pilot_rivals(results, histories)
        blocks = defaultdict(dict)
        for p, history in histories.items():
            name, rows, profile = history
            blocks[p // PILOT_BLOCK][p] = [name, rows, liked.get(p, []), profile, rivals.get(p, [])]
        for b, block in blocks.items():
            write_json(os.path.join(out_dir, "results", "pilots", f"{b}.json"), block)
        write_json(os.path.join(out_dir, "results", "ranking.json"), {"windows": RESULT_WINDOWS, "pilots": ranking(histories, today)})
    # Trends' combos: for each deck of a commander in trends.json, the combos it plays every card of (the
    # commander counting as played; a combo's must-be-commander cards only when they are), by the commander's
    # color identity, made ever and in each window
    identity_totals, combo_counts = defaultdict(lambda: [0] * (len(WINDOWS) + 1)), {}

    def count_combos(key, decks):
        leaders = {int(n) for n in key.split("-")}
        colors = sum(1 << j for j, color in enumerate("WUBRG") if any(color in cards[n].get("color_identity", []) for n in leaders))
        totals = identity_totals[colors]
        for d, played in decks:
            flags = [1] + [int(s is not None and made[d["id"]] >= s) for s in since]
            for k, f in enumerate(flags):
                totals[k] += f
            has = set(played) | leaders
            for c in has:
                for id, ns, must, shown in by_rarest.get(c, ()):
                    if must <= leaders and all(x in has for x in ns):
                        if id not in combo_counts:
                            combo_counts[id] = [ns, shown[0], shown[1], defaultdict(lambda: [0] * (len(WINDOWS) + 1)), shown[2], Counter()]
                        row = combo_counts[id][3][colors]
                        combo_counts[id][5][key] += 1
                        for k, f in enumerate(flags):
                            row[k] += f

    commanders, trends, signatures = [], [], {}
    # Every deck of the commanders in trends.json, exactly: what Trends shows until a filter is picked
    every_count, every_play = [0] * (len(WINDOWS) + 1), defaultdict(lambda: [0] * (len(WINDOWS) + 1))
    for chunk in corpus():
        made, groups = made_dates(chunk, dated), grouped(chunk)
        for key, decks in sorted(groups.items()):
            if len(decks) < MIN_DECKS:
                continue
            count_combos(key, decks)
            here = Counter(c for _, played in decks for c in played)
            known_themes = themes(here, len(decks), usual, card_tags)
            price = median([round(100 * math.fsum(prices[o] * k for o, k in d["cards"].items() if o in prices and o not in basic))
                            for d, _ in decks], -1)
            bracket = median([d["bracket"] for d, _ in decks if d.get("bracket")], 0)
            # Trends: decks made ever and in each window, and how many of them play each card. Only cards
            # at least TREND_SHARE of the decks play in some window, which keeps the file to about a MB.
            # ponytail: a card under that in every commander's decks is missing from filtered Trends;
            # per-identity totals (exact) if that matters
            counts, plays = window_plays(decks, since, made)
            trends.append([key, counts, price, bracket, known_themes, trend_cards(counts, plays, TREND_SHARE, TREND_DECKS)])
            every_count = [a + b for a, b in zip(every_count, counts)]
            for c, ks in plays.items():
                every_play[c] = [a + b for a, b in zip(every_play[c], ks)]

            months = month_counts(made[d["id"]] for d, _ in decks)  # every deck, before keeping the newest
            decks = decks[:MAX_DECKS]
            here = Counter(c for _, played in decks for c in played)
            played_most = sorted(here, key=lambda c: (-here[c], c))
            position = {c: i for i, c in enumerate(played_most)}
            lift = {c: here[c] / len(decks) - everywhere[c] / total for c in here}
            signature = sorted(here, key=lambda c: -lift[c])
            by_tag = defaultdict(list)
            precon = {precons[o][0] for o in decks[0][0]["commanders"] if precons.get(o)}
            for i, c in enumerate(played_most if len(decks) >= BUILD_DECKS else []):
                if here[c] >= max(2, COMMON * len(decks)) and "Land" not in cards[c].get("type_line", ""):
                    for t in card_tags[c]:
                        by_tag[t].append(i)
            write_json(os.path.join(out_dir, f"{key}.json"), {
                "cards": played_most,
                "decks": [[d["id"], d["name"][:80], d["updated"], gaps(sorted(position[c] for c in played)), made[d["id"]],
                           d.get("bracket") or 0]
                          for d, played in decks],
                "signature": signature[:SHOWN_SIGNATURE],
                "tags": [[t, gaps(ps)] for t, ps in sorted(by_tag.items()) if len(ps) >= 2],
                # ponytail: a commander first printed as one of the 99 in a Commander set (Kenrith in ltc) gets
                # that set's cards; a precon decklist source if that hides real packages
                "combos": played_combos(decks, here, {number[o] for o in decks[0][0]["commanders"]}, by_rarest),
                "precon": gaps([i for i, c in enumerate(played_most) if precon & set(precons.get(cards[c]["oracle_id"], ()))]),
                "price": price, "bracket": bracket, "themes": known_themes,
                **({"months": months} if months else {}),
                **({"results": standings[key]["totals"][-1][0]} if key in standings else {}),
                **({"alike": alike[key]} if key in alike else {}),
            })
            if key in standings:
                write_json(os.path.join(out_dir, "results", f"{key}.json"), {k: v for k, v in standings[key].items() if k not in ("lists", "refs")})
                write_json(os.path.join(out_dir, "results", "lists", f"{key}.json"), standings[key]["lists"])
            commanders.append([key, counts[0]])
            signatures[key] = signature[:SIGNATURE]
    commanders.sort(key=lambda c: (-c[1], c[0]))
    write_json(os.path.join(out_dir, "index.json"),
               {"decks": total, "commanders": commanders, "windows": WINDOWS, "since": since,
                "staples": sorted(c for c, k in everywhere.items() if k >= STAPLE * total)})
    write_json(os.path.join(out_dir, "leaders.json"), leader_names([key for key, _ in commanders], [c["name"] for c in cards]))
    write_json(os.path.join(out_dir, "signatures.json"), signatures)
    trends.sort(key=lambda c: (-c[1][0], c[0]))
    names = sorted({t for c in trends for t in c[4]})
    for c in trends:
        c[4] = [names.index(t) for t in c[4]]
    write_json(os.path.join(out_dir, "trends.json"), {
        "themes": names, "everything": [every_count, *trend_cards(every_count, every_play, 0, TREND_DECKS)],
        "commanders": [c[:5] for c in trends]})
    # Most of each commander's cards, split two ways so a page fetches only what it needs: by color
    # identity for a filtered Trends (a color filter keeps one), and by card for a card's page
    by_identity, by_card = defaultdict(list), defaultdict(list)
    for i, c in enumerate(trends):
        leads = [int(n) for n in c[0].split("-")]
        colors = sum(1 << j for j, color in enumerate("WUBRG")
                     if any(color in cards[n].get("color_identity", []) for n in leads))
        by_identity[colors].append([i, *c[5]])
        card = 0
        for gap, ever in zip(c[5][0], c[5][1][0]):
            card += gap
            if ever:
                by_card[card] += [i, ever]
    for colors, rows in by_identity.items():
        write_json(os.path.join(out_dir, "trend-cards", f"{colors}.json"), rows)
    played_combos_all = sorted(([id, ns, needs, makes, [[colors, *row] for colors, row in sorted(by.items())]]
                                for id, (ns, needs, makes, by, _, _) in combo_counts.items()
                                if sum(row[0] for row in by.values()) >= MIN_COMBO_DECKS),
                               key=lambda c: (-sum(row[1] for row in c[4]), c[0]))[:TREND_COMBOS]
    write_json(os.path.join(out_dir, "trend-combos.json"), {
        "totals": [[colors, *row] for colors, row in sorted(identity_totals.items())], "combos": played_combos_all})
    for k in range(0, len(played_combos_all), COMBO_BLOCK):
        write_json(os.path.join(out_dir, "trend-combo-details", f"{k // COMBO_BLOCK}.json"),
                   [[*combo_counts[c[0]][4], sorted(combo_counts[c[0]][5].items(), key=lambda x: (-x[1], x[0]))[:COMBO_COMMANDERS]]
                    for c in played_combos_all[k:k + COMBO_BLOCK]])
    for k in range(0, len(cards), CARD_BLOCK):
        write_json(os.path.join(out_dir, "card-commanders", f"{k // CARD_BLOCK}.json"),
                   [by_card.get(n, []) for n in range(k, min(k + CARD_BLOCK, len(cards)))])
    size = lambda *path: sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(os.path.join(out_dir, *path))
                             for f in fs) if os.path.isdir(os.path.join(out_dir, *path)) else os.path.getsize(os.path.join(out_dir, *path))
    print(f"Wrote {out_dir}: {total} decks, {len(commanders)} commanders, {size() / 1e6:.1f} MB in total "
          f"(trends.json {size('trends.json') / 1e6:.1f} MB, trend-cards/ {size('trend-cards') / 1e6:.1f} MB "
          f"in {len(by_identity)} files)")


def fold(extra=()):
    """compact() the corpus in this directory, with any other files of decks and notes (see compact)"""
    print("Folding new decks into the corpus...", flush=True)
    files = corpus_files()
    best = compact(files + [(path, None) for path in extra])
    gone = sum(bool(c.removed) for c in best.values())
    print(f"{len(best):,} decks in {PARTS} files ({gone:,} of them found gone)", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("crawl", help="download decks from Archidekt or Moxfield into the corpus")
    c.add_argument("--site", choices=["archidekt", "moxfield", "both"], default="archidekt",
                   help="where to crawl (default: %(default)s; both: the two at once, each at its own pace); "
                        "moxfield needs build_index.py's default_cards")
    c.add_argument("--per-commander", type=int, default=100,
                   help="new decks to fetch per commander (0: only recently updated decks)")
    c.add_argument("--only", nargs="*", help="crawl just these commanders (card names; double-faced ones by either)")
    c.add_argument("--hours", type=float, help="stop after this long")
    c.add_argument("--top", type=int, help="instead: top up the N most played commanders to --per-commander decks each")
    c.add_argument("--bracket", type=int, choices=range(1, 6), help="only decks their builders gave this bracket")
    c.add_argument("--rate", type=float, default=1 / DELAY, help="requests a second to each site (default: %(default)g)")
    c.add_argument("--no-upload", action="store_true",
                   help="don't merge with and upload to the deck-corpus release when the crawl stops")
    r = sub.add_parser("results", help="download the last two years' cEDH tournament results from TopDeck.gg "
                                       "(needs its API key: see topdeck_key)")
    r.add_argument("--hours", type=float, help="stop after this long")
    r.add_argument("--days", type=int, help="fetch the tournaments of the last this many days again (to fill in "
                                             "older ones), not just those since the newest it has")
    sub.add_parser("share", help="merge with the release, upload the corpus, crawl state and results, and deploy")
    sub.add_parser("build", help="write site/decks/ from the corpus")
    d = sub.add_parser("delta", help="fold decks and notes from other files into the corpus: lines of decks as "
                                     "slim_deck makes them, {id, removed: date} for decks found gone, {id, created}")
    d.add_argument("files", nargs="+", help="gzipped JSONL files")
    args = p.parse_args()
    if args.cmd == "delta":
        args.files = [os.path.abspath(f) for f in args.files]  # before moving to data/
    in_data()
    sys.stdout.reconfigure(errors="replace")  # deck names with emoji can't crash a non-UTF-8 console
    if args.cmd == "crawl":
        DELAY = 1 / args.rate
        if args.site == "both":
            sys.exit(0 if crawl_both(args.per_commander, args.only, args.hours, args.top, upload=not args.no_upload,
                                     bracket=args.bracket) else 1)
        crawl(args.per_commander, args.only, args.hours, args.top, upload=not args.no_upload, site=args.site,
              bracket=args.bracket)
    elif args.cmd == "results":
        fetch_results(args.hours, days=args.days)
    elif args.cmd == "share":
        state = json.load(open(STATE, encoding="utf-8")) if os.path.exists(STATE) else {}
        sys.exit(0 if share(state) else 1)
    elif args.cmd == "delta":
        fold(args.files)
    else:
        if os.path.exists(NEW) or os.path.exists(CORPUS):
            fold()
        combos = load_combos()
        prices, _, in_sets, sets, _ = load_printings()
        table = corpus_files()[1][1]
        build(lambda: (list(read_part(PART.format(p), table)) for p in range(PARTS)), by_popularity(load_cards()),
              load_oracle_tags(), prices=prices,
              results=load_corpus(RESULTS), precons=precon_sets(in_sets, sets), combos=combos)
