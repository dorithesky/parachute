/**
 * Touch-rule settlement source (devnet cover markets with a price barrier).
 *
 * A "touch" cover pays when the price *reaches* the strike at any minute inside
 * the market window, not only at expiry. The instrument is the same pm-AMM YES/NO
 * token; only the settlement rule changes, and that rule is mechanical:
 *
 *   TOUCH SOL <= $X by T   ->  YES pays when min(low) of the 1-minute SOL-USD
 *                              candles in [createdAt, endTs] is <= X
 *   TOUCH SOL >= $X by T   ->  YES pays when max(high) ... is >= X
 *
 * Source: Coinbase Exchange public candles (no key):
 *   GET https://api.exchange.coinbase.com/products/SOL-USD/candles
 *       ?granularity=60&start=<iso>&end=<iso>
 * Rows are [time, low, high, open, close, volume], newest first, max 300 rows
 * per call, so a 48h window is 10 pages. Anything we report carries the exact
 * query so a reader can re-run it.
 *
 * Limits (kept honest in docs/rules.md):
 *  - 1-minute granularity: a spike and recovery inside one minute is invisible.
 *  - One exchange: Coinbase spot, not the perp venue where a position lives.
 *  - The keeper decides; the rule is public and the evidence goes into the
 *    resolve transaction memo, so anyone can recompute it.
 */

const PRODUCT = "SOL-USD";
const BASE = `https://api.exchange.coinbase.com/products/${PRODUCT}/candles`;
const MAX_CANDLES = 300; // Coinbase caps a single response at 300 rows
const RETRIES = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function iso(tsSecs) {
  return new Date(tsSecs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

async function fetchPage(startTs, endTs, granularity = 60) {
  const url = `${BASE}?granularity=${granularity}&start=${encodeURIComponent(iso(startTs))}&end=${encodeURIComponent(iso(endTs))}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": "parachute-keeper/3 (devnet; touch rule)" },
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`http ${res.status}`);
      if (!res.ok) throw new Error(`http ${res.status} ${res.statusText}`);
      const body = await res.json();
      if (!Array.isArray(body)) throw new Error("unexpected payload");
      return body;
    } catch (e) {
      lastErr = e;
      if (attempt < RETRIES) await sleep(400 * attempt * attempt);
    }
  }
  throw new Error(`coinbase candles failed after ${RETRIES} tries: ${lastErr?.message || lastErr}`);
}

/**
 * Every candle with startTs <= t <= endTs, ascending by time.
 * Pages backwards 300 minutes at a time; de-duplicates the boundary row.
 */
async function candlesBetween(startTs, endTs, granularity = 60) {
  if (!Number.isFinite(startTs) || !Number.isFinite(endTs)) throw new Error("bad window");
  if (endTs <= startTs) throw new Error("empty window");
  const span = MAX_CANDLES * granularity;
  const byTime = new Map();
  let cursorEnd = Math.floor(endTs);
  const floor = Math.floor(startTs);
  while (cursorEnd > floor) {
    const cursorStart = Math.max(floor, cursorEnd - span);
    const rows = await fetchPage(cursorStart, cursorEnd, granularity);
    for (const r of rows) {
      const t = Number(r[0]);
      if (!Number.isFinite(t) || t < floor || t > Math.floor(endTs)) continue;
      byTime.set(t, { t, low: Number(r[1]), high: Number(r[2]), open: Number(r[3]), close: Number(r[4]) });
    }
    cursorEnd = cursorStart - granularity;
    if (rows.length === 0 && cursorStart === floor) break;
    await sleep(120); // be a good citizen on a public endpoint
  }
  const out = [...byTime.values()].sort((a, b) => a.t - b.t);
  return out;
}

/** Lowest low in the window, with the candle it happened on. */
async function minLowSince(startTs, endTs, granularity = 60) {
  const candles = await candlesBetween(startTs, endTs, granularity);
  if (candles.length === 0) throw new Error("no candles returned for the window");
  let min = Infinity;
  let at = null;
  for (const c of candles) {
    if (c.low < min) {
      min = c.low;
      at = c.t;
    }
  }
  return { min, at: at === null ? null : iso(at), samples: candles.length, granularity, product: PRODUCT };
}

/** Highest high in the window, with the candle it happened on. */
async function maxHighSince(startTs, endTs, granularity = 60) {
  const candles = await candlesBetween(startTs, endTs, granularity);
  if (candles.length === 0) throw new Error("no candles returned for the window");
  let max = -Infinity;
  let at = null;
  for (const c of candles) {
    if (c.high > max) {
      max = c.high;
      at = c.t;
    }
  }
  return { max, at: at === null ? null : iso(at), samples: candles.length, granularity, product: PRODUCT };
}

/**
 * Decide a market the way its published rule says.
 * @param {"touch-below"|"touch-above"} rule
 * @param {number} strike
 * @param {number} startTs  market createdAt (unix seconds)
 * @param {number} endTs    market expiry (unix seconds)
 * @returns {triggered, observed, observedAt, samples, query, rule}
 */
async function evaluateTouch(rule, strike, startTs, endTs) {
  if (rule === "touch-below") {
    const r = await minLowSince(startTs, endTs);
    return {
      rule,
      triggered: r.min <= strike,
      observed: r.min,
      observedAt: r.at,
      samples: r.samples,
      query: `${BASE}?granularity=60&start=${iso(startTs)}&end=${iso(endTs)}`,
    };
  }
  if (rule === "touch-above") {
    const r = await maxHighSince(startTs, endTs);
    return {
      rule,
      triggered: r.max >= strike,
      observed: r.max,
      observedAt: r.at,
      samples: r.samples,
      query: `${BASE}?granularity=60&start=${iso(startTs)}&end=${iso(endTs)}`,
    };
  }
  throw new Error(`unknown rule ${rule}`);
}

/** The memo the resolver writes on chain — the public evidence string. */
function evidenceMemo(result, strike) {
  const kind = result.rule === "touch-above" ? "max" : "min";
  // Plain ASCII, short enough for a transaction memo; the full query is in
  // docs/rules.md and the ledger.
  return `rule=${result.rule} strike=${strike} ${kind}=${result.observed.toFixed(2)} at=${result.observedAt} src=coinbase-1m samples=${result.samples}`;
}

module.exports = {
  PRODUCT,
  BASE,
  candlesBetween,
  minLowSince,
  maxHighSince,
  evaluateTouch,
  evidenceMemo,
};

// CLI: node bot/lib/touch.cjs 2026-12-04T21:00:00Z 2026-12-05T01:00:00Z [strike]
if (require.main === module) {
  (async () => {
    const [startIso, endIso, strikeArg] = process.argv.slice(2);
    const start = Date.parse(startIso) / 1000;
    const end = Date.parse(endIso) / 1000;
    const { min, at, samples } = await minLowSince(start, end);
    const high = await maxHighSince(start, end);
    const strike = strikeArg ? Number(strikeArg) : null;
    console.log(JSON.stringify({
      window: { start: iso(start), end: iso(end) },
      min, minAt: at, max: high.max, maxAt: high.at, samples,
      strike,
      touchBelow: strike === null ? undefined : min <= strike,
      touchAbove: strike === null ? undefined : high.max >= strike,
    }, null, 2));
  })().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
