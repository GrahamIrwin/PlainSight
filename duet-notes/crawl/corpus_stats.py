"""How the deck corpus has grown: decks by site, by the month they were made and the month they were last
updated, and how many commanders each day's crawls took turns on (crawl_state.json).

    python duet-notes/crawl/corpus_stats.py [data folder]
"""
import gzip, json, os, sys
from collections import Counter

data = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..", "data")
sites, made, updated, removed = Counter(), Counter(), Counter(), 0
made_by_site = {"archidekt": Counter(), "moxfield": Counter()}
for p in range(64):
    with gzip.open(os.path.join(data, f"decks-{p:02d}.jsonl.gz"), "rt", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            if d.get("removed"):
                removed += 1
                continue
            site = "moxfield" if isinstance(d["id"], str) else "archidekt"
            sites[site] += 1
            m = (d.get("created") or "")[:7]
            made[m] += 1
            made_by_site[site][m] += 1
            updated[(d.get("updated") or "")[:7]] += 1
print("decks by site:", dict(sites), "found gone:", removed)
print("\nmonth   made(all)  archidekt  moxfield  updated")
for m in sorted(set(made) | set(updated)):
    if m >= "2025-01" or m == "":
        print(f"{m or '(none)':8} {made[m]:9,} {made_by_site['archidekt'][m]:10,} {made_by_site['moxfield'][m]:9,} {updated[m]:8,}")
state = json.load(open(os.path.join(data, "crawl_state.json"), encoding="utf-8"))
days = Counter((("moxfield" if k.startswith("moxfield:") else "archidekt"), v) for k, v in state.items())
print(f"\ncommanders in crawl_state: {len(state):,}")
print("commanders crawled on each of the last days (archidekt, moxfield):")
for day in sorted({d for _, d in days})[-14:]:
    print(f"  {day}: {days[('archidekt', day)]:5,} {days[('moxfield', day)]:5,}")
