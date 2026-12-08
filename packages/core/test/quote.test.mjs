/**
 * @parachute/core tests — pure math, no network.
 *
 *   node --test packages/core/test/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PAYOUT_USD,
  coverQuote,
  invNormCdf,
  liquidationPrice,
  marginOf,
  pickMarket,
  poolValueRatio,
  touchProbability,
} from "../src/index.mjs";

const NOW = 1_796_000_000; // unix seconds, used as "now" everywhere

const quote = {
  at: "2026-12-05T22:00:00Z",
  spot: 56.55,
  markets: [
    {
      marketId: 1,
      name: "TOUCH SOL <= $55.7 by 12-07",
      rule: "touch-below",
      strike: 55.7,
      endTs: NOW + 2 * 86400,
      yesPrice: 0.75,
      noPrice: 0.25,
    },
    {
      marketId: 2,
      name: "SOL >= $54 at 12-17",
      rule: "expiry",
      strike: 54,
      endTs: NOW + 12 * 86400,
      yesPrice: 0.62,
      noPrice: 0.38,
    },
    {
      marketId: 3,
      name: "SOL >= $50 at 12-17",
      rule: "expiry",
      strike: 50,
      endTs: NOW + 12 * 86400,
      yesPrice: 0.71,
      noPrice: 0.29,
    },
    {
      marketId: 4,
      name: "TOUCH SOL >= $60 by 12-07",
      rule: "touch-above",
      strike: 60,
      endTs: NOW + 2 * 86400,
      yesPrice: 0.41,
      noPrice: 0.59,
    },
  ],
};

test("liquidation price: 10x long sits one tenth below entry", () => {
  const liq = liquidationPrice({ side: "long", entry: 56.5, leverage: 10 });
  assert.ok(Math.abs(liq - (56.5 * 0.9) / 0.995) < 1e-9, `liq ${liq}`);
  const short = liquidationPrice({ side: "short", entry: 56.5, leverage: 10 });
  assert.ok(short > 56.5);
});

test("liquidation price prefers the exchange value", () => {
  assert.equal(liquidationPrice({ side: "long", entry: 56.5, leverage: 10, liq: 51.2 }), 51.2);
});

test("margin: size * entry / leverage, or the exchange collateral", () => {
  assert.equal(marginOf({ entry: 50, size: 10, leverage: 10 }), 50);
  assert.equal(marginOf({ entry: 50, size: 10, leverage: 10, margin: 342.26 }), 342.26);
});

test("invNormCdf reproduces the standard normal quantiles", () => {
  assert.ok(Math.abs(invNormCdf(0.5)) < 1e-12);
  assert.ok(Math.abs(invNormCdf(0.05) + 1.6448536) < 1e-5);
  assert.ok(Math.abs(invNormCdf(0.975) - 1.959964) < 1e-5);
});

test("pool value curve peaks at 50% with phi(0) = 0.3989", () => {
  assert.ok(Math.abs(poolValueRatio(0.5) - 0.3989423) < 1e-6);
  assert.ok(poolValueRatio(0.1) < poolValueRatio(0.5));
});

test("touch model reproduces the 2026-12-05 planning table (66% vol)", () => {
  // 48h, 1.5% OTM → terminal 0.378, touch ≈ 0.75
  const a = touchProbability(56.55, 55.7, 2);
  assert.ok(Math.abs(a.terminal - 0.378) < 0.01, `terminal ${a.terminal}`);
  assert.ok(Math.abs(a.touch - 0.75) < 0.02, `touch ${a.touch}`);
  // 7d, 6% OTM → terminal 0.248, touch ≈ 0.49
  const b = touchProbability(57.5, 54.05, 7);
  assert.ok(Math.abs(b.terminal - 0.248) < 0.02, `terminal ${b.terminal}`);
  assert.ok(Math.abs(b.touch - 0.49) < 0.03, `touch ${b.touch}`);
});

test("touch probability is about twice the closing probability", () => {
  const m = touchProbability(57.5, 52.0, 7);
  assert.ok(m.touch > m.terminal);
  assert.ok(Math.abs(m.touch / m.terminal - 2) < 0.05);
});

test("pickMarket takes the nearest strike that actually covers a long", () => {
  // 54 is the nearest strike at or above 53.5; 55.7 also covers but is further away
  assert.equal(pickMarket(quote.markets, 53.5, "long", { now: NOW }).marketId, 2);
  // a liquidation between 54 and 55.7 can only be covered by 55.7
  assert.equal(pickMarket(quote.markets, 55.0, "long", { now: NOW }).marketId, 1);
});

test("pickMarket honours the rule filter", () => {
  const m = pickMarket(quote.markets, 53.5, "long", { rule: "expiry", now: NOW });
  assert.equal(m.marketId, 2);
});

test("pickMarket returns null when nothing covers the liquidation", () => {
  assert.equal(pickMarket(quote.markets, 70, "long", { now: NOW }), null);
});

test("pickMarket never picks a barrier that points away from the position", () => {
  // touch-below protects a long, touch-above a short: the wrong barrier is not a cover.
  assert.equal(pickMarket(quote.markets, 61, "long", { rule: "touch", now: NOW }), null);
  assert.equal(pickMarket([quote.markets[0]], 70, "short", { now: NOW }), null);
  assert.equal(pickMarket([quote.markets[3]], 62, "short", { now: NOW }).marketId, 4);
});

test("coverQuote: long buys NO on an expiry market, at the NO price", async () => {
  const q = await coverQuote(
    { side: "long", entry: 56.5, size: 10, leverage: 10, liq: 51.2 },
    { quote, now: NOW, horizon: "12d", rule: "expiry" },
  );
  assert.equal(q.strike, 54);
  assert.equal(q.buys, "NO");
  assert.ok(Math.abs(q.premium - 56.5 * 0.38) < 1e-3, `premium ${q.premium}`);
});

test("coverQuote: a long on a touch market buys YES — the side the barrier pays", async () => {
  // The bug this replaces: a long was quoted NO on a touch-below market, i.e.
  // the bet that the barrier is never reached.
  const q = await coverQuote(
    { side: "long", entry: 56.5, size: 10, leverage: 10, liq: 51.2 },
    { quote, now: NOW, horizon: "7d" },
  );
  assert.equal(q.strike, 55.7);
  assert.equal(q.buys, "YES");
  assert.equal(q.payout, 56.5);
  assert.equal(q.coverage, 1);
  assert.ok(Math.abs(q.premium - 56.5 * 0.75) < 1e-3, `premium ${q.premium}`);
  assert.ok(q.model.touch > 0.5);
});

test("coverQuote: payout is capped at MAX_PAYOUT_USD for a big position", async () => {
  const q = await coverQuote(
    { side: "long", entry: 56.5, size: 180, leverage: 2, liq: 30 },
    { quote, now: NOW, horizon: "7d" },
  );
  assert.equal(q.payout, MAX_PAYOUT_USD);
  assert.ok(q.coverage < 0.1);
});

test("coverQuote: a short buys YES on a touch-above market and settles above the strike", async () => {
  const q = await coverQuote(
    { side: "short", entry: 56.5, size: 10, leverage: 10, liq: 60 },
    { quote, now: NOW, horizon: "7d" },
  );
  assert.equal(q.buys, "YES");
  assert.equal(q.marketId, 4);
  assert.equal(q.strike, 60);
  assert.ok(Math.abs(q.premium - 56.5 * 0.41) < 1e-3, `premium ${q.premium}`);
});

test("coverQuote: horizon \"auto\" follows the rule — a long touch market is not hidden by a nearer expiry", async () => {
  // Slot B on 2026-12-08: the only touch market ran 8 days, the nearest expiry
  // market 2 days. Taking the expiry market's horizon made "auto" throw.
  const longTouch = {
    at: "2026-12-08T00:10:00Z",
    spot: 59.1,
    markets: [
      {
        marketId: 10,
        name: "SOL >= $54 at 12-12",
        rule: "expiry",
        strike: 54,
        endTs: NOW + 2 * 86400,
        yesPrice: 0.7,
        noPrice: 0.3,
      },
      {
        marketId: 11,
        name: "TOUCH SOL <= $53.4 by 12-16",
        rule: "touch-below",
        strike: 53.4,
        endTs: NOW + 8 * 86400,
        yesPrice: 0.3,
        noPrice: 0.7,
      },
    ],
  };
  const q = await coverQuote(
    { side: "long", entry: 58, size: 10, leverage: 10, liq: 52.4 },
    { quote: longTouch, now: NOW, horizon: "auto" },
  );
  assert.equal(q.marketId, 11);
  assert.equal(q.strike, 53.4);
  assert.equal(q.buys, "YES");
  assert.ok(Math.abs(q.premium - 58 * 0.3) < 1e-3, `premium ${q.premium}`);
});

test("coverQuote: a short with only a touch-below market live is refused, not mis-sold", async () => {
  // The live set on 2026-12-08: one touch-below market. A short is not covered by
  // a barrier that pays when SOL falls, so asking for a touch cover must fail
  // loudly; asking for any cover takes the expiry market that pays a short.
  const belowOnly = { ...quote, markets: quote.markets.filter((m) => m.rule !== "touch-above") };
  const short = { side: "short", entry: 61.56, size: 10, leverage: 30, liq: 63 };
  await assert.rejects(coverQuote(short, { quote: belowOnly, now: NOW, rule: "touch" }), /no live market/);
  const q = await coverQuote(short, { quote: belowOnly, now: NOW, horizon: "14d" });
  assert.equal(q.rule, "expiry");
  assert.equal(q.buys, "YES");
  assert.ok(q.strike <= 63, `a short's strike must sit at or below its liquidation, got ${q.strike}`);
});

test("the model prices the bad event of the position, so long and short are complementary", async () => {
  const belowOnly = { ...quote, markets: quote.markets.filter((m) => m.rule !== "touch-above") };
  const long = await coverQuote(
    { side: "long", entry: 56.5, size: 10, leverage: 10, liq: 52 },
    { quote: belowOnly, now: NOW, horizon: "14d" },
  );
  const short = await coverQuote(
    { side: "short", entry: 56.5, size: 10, leverage: 10, liq: 63 },
    { quote: belowOnly, now: NOW, horizon: "14d" },
  );
  assert.equal(long.strike, short.strike);
  // P(ends below the strike) + P(ends above it) = 1. The old code priced both
  // sides with "below", so a short's cover carried the long's probability.
  assert.ok(
    Math.abs(long.model.terminal + short.model.terminal - 1) < 0.02,
    `long ${long.model.terminal} + short ${short.model.terminal}`,
  );
});

test("coverQuote: no market for this liquidation throws, does not invent one", async () => {
  await assert.rejects(
    coverQuote({ side: "long", entry: 56.5, size: 10, leverage: 10, liq: 80 }, { quote, now: NOW }),
    /no live market/,
  );
});
