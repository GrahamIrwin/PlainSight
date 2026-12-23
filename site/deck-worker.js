// Works out a commander's builds and packages away from the page (a Web Worker graphs.js starts), so scrolling and
// tapping never wait for them: a second or more on a phone for a commander with thousands of decks. The working out
// is deck.js's, the same as on the page itself.
import { DECK_WORK, unpackShard } from "./deck.js";

onmessage = ({ data: { id, work, shard, options } }) => {
  try {
    postMessage({ id, result: DECK_WORK[work](unpackShard(shard), options) });
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};
