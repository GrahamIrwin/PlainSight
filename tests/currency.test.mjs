// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { usdRate } from "../site/currency.js";

test("usdRate: the last rate is used at once for a week, today's fetched behind it once it's a day old", async () => {
  const kept = {}, DAY = 864e5;
  let asked = 0, rate = 1.4;
  globalThis.localStorage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
  globalThis.fetch = async () => { asked++; if (rate === null) throw new Error("offline"); return { json: async () => ({ rates: { CAD: rate, EUR: 0.9 } }) }; };
  const settled = () => new Promise(done => setTimeout(done));
  assert.equal(await usdRate("USD", 0), 1);
  assert.equal(await usdRate("CAD", 0), 1.4); // none kept: waits for it
  rate = 1.5;
  assert.equal(await usdRate("CAD", DAY / 2), 1.4);
  assert.equal(asked, 1); // under a day old: not asked again
  assert.equal(await usdRate("CAD", 2 * DAY), 1.4); // older: used, and today's asked for
  await settled();
  assert.equal(await usdRate("CAD", 2 * DAY), 1.5);
  assert.equal(asked, 2);
  assert.equal(await usdRate("CAD", 20 * DAY), 1.5); // over a week: waits for today's
  assert.equal(asked, 3);
  assert.equal(await usdRate("EUR", 20 * DAY), 0.9); // another currency's isn't used
  rate = null;
  assert.equal(await usdRate("CAD", 20 * DAY), null);
  kept.rate = "nonsense";
  assert.equal(await usdRate("CAD", 20 * DAY), null);
});
