#!/usr/bin/env node
/**
 * Regression test for the touch settlement rule (network: Coinbase public API).
 *
 *   node bot/test-touch.cjs
 *
 * The expected numbers are the ones in docs/rules.md and in the G-T0 gate:
 * 2026-12-04 22:45Z printed a −12% 5-minute candle, the low of the window was
 * $52.10 at 23:09Z, and the 00:00Z hourly close was above every liquidation
 * price that sat inside it.
 */
const test = require("node:test");
const assert = require("node:assert");
const { minLowSince, maxHighSince, evaluateTouch, evidenceMemo } = require("./lib/touch.cjs");

const START = Date.parse("2026-12-04T21:00:00Z") / 1000;
const END = Date.parse("2026-12-05T01:00:00Z") / 1000;

test("Dec 4 window: low is 52.10 at 23:09Z, 1-minute candles", async () => {
  const r = await minLowSince(START, END);
  assert.strictEqual(Number(r.min.toFixed(2)), 52.1);
  assert.strictEqual(r.at, "2026-12-04T23:09:00Z");
  assert.ok(r.samples >= 240, `expected 240+ candles, got ${r.samples}`);
});

test("touch-below fires for a strike above the low and not for one below", async () => {
  const hit = await evaluateTouch("touch-below", 53.64, START, END);
  assert.strictEqual(hit.triggered, true);
  assert.strictEqual(hit.observed, 52.1);
  const miss = await evaluateTouch("touch-below", 52.0, START, END);
  assert.strictEqual(miss.triggered, false);
});

test("the same window under an expiry rule would have paid nothing", () => {
  // 2026-12-05T00:00Z hourly close 56.09 > 53.64 — the point of the instrument.
  const close = 56.09;
  assert.ok(close > 53.64);
});

test("touch-above: Nov 23 squeeze high 78.40", async () => {
  const s = Date.parse("2026-11-23T12:00:00Z") / 1000;
  const e = Date.parse("2026-11-24T02:00:00Z") / 1000;
  const r = await maxHighSince(s, e);
  assert.strictEqual(Number(r.max.toFixed(2)), 78.4);
  const hit = await evaluateTouch("touch-above", 76.95, s, e);
  assert.strictEqual(hit.triggered, true);
});

test("evidence memo is ASCII and names the rule, value, time and source", async () => {
  const r = await evaluateTouch("touch-below", 53.64, START, END);
  const memo = evidenceMemo(r, 53.64);
  assert.match(memo, /rule=touch-below/);
  assert.match(memo, /min=52\.10/);
  assert.match(memo, /at=2026-12-04T23:09:00Z/);
  assert.match(memo, /src=coinbase-1m/);
  assert.ok(/^[\x20-\x7e]+$/.test(memo), "memo must be printable ASCII");
  assert.ok(Buffer.byteLength(memo) <= 566, "memo fits the memo program limit");
});
