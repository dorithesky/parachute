// Dry-run the resolver's touch branch against the live slot A market window,
// using the catalogue exactly as the keeper reads it (no transaction sent).
const fs = require("fs");
const { evaluateTouch, evidenceMemo } = require("./lib/touch.cjs");

const catalog = JSON.parse(fs.readFileSync("../app/public/markets.json", "utf8"));
const entry = catalog.find((m) => m.marketId === 119112909655768);
if (!entry) throw new Error("slot A market not in the catalogue");
const start = Date.parse(entry.windowStart || entry.createdAt) / 1000;
const end = Math.min(entry.endTs, Date.now() / 1000);

(async () => {
  const r = await evaluateTouch(entry.rule, entry.strike, start, end);
  console.log(JSON.stringify({
    market: entry.name,
    rule: entry.rule,
    strike: entry.strike,
    window: [new Date(start * 1000).toISOString(), new Date(end * 1000).toISOString()],
    observed: r.observed,
    observedAt: r.observedAt,
    samples: r.samples,
    triggeredSoFar: r.triggered,
    wouldResolveSideIfExpiredNow: r.triggered ? "yes" : "no",
    memo: evidenceMemo(r, entry.strike),
  }, null, 2));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
