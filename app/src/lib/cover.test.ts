/**
 * Cover math tests — run with `npm test` (node's built-in runner, TS stripped).
 * Twelve-plus cases: liquidation for 5x/10x/20x long and short, margin and PnL
 * floors, payout ceilings, the depth cap, impact reporting, the ladder shapes,
 * grouping and the default pick — plus the touch-market direction: on a market
 * whose rule pays YES when a barrier is reached, a long buys YES, never NO.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_PAYOUT_USD,
  bestCover,
  buildOption,
  coverDirection,
  coverTokenSide,
  ladder,
  ladderCards,
  liqPrice,
  marginOf,
  payoffPhrase,
  payoffSeries,
  perpPnl,
  pickStrike,
  ruleFitsSide,
  type OptionInput,
  type Position,
} from "./cover.ts";

const near = (a: number, b: number, digits = 3) =>
  assert.ok(Math.abs(a - b) < Math.pow(10, -digits), `${a} !~ ${b}`);

/** A flat quote: `p` USD per token, 2% fee (like the pm-AMM's USDC leg). */
const quoteAt = (p: number) => (_dir: any, micro: number) => ({
  out: Math.max(0, Math.floor((micro / 1e6) * (1 - 0.02) / p) * 1e6),
});
const afterFlat = (price: number) => (_dir: any, _micro: number) => price;

const market = (strike: number, price: number, days = 2, extra: Partial<OptionInput> = {}): OptionInput => ({
  marketId: Math.round(strike * 100),
  strike,
  endTs: Date.now() / 1000 + days * 86400,
  name: `SOL >= $${strike}`,
  price,
  x: 5000 * price,
  y: 5000 * (1 - price),
  ...extra,
});

const long10: Position = { side: "long", entry: 57.14, size: 10, leverage: 10 };

describe("liquidation math", () => {
  it("10x long liquidates ~9.5% below entry", () => {
    const liq = liqPrice(long10);
    near(liq, (57.14 * 0.9) / 0.995, 4);
    assert.ok((57.14 - liq) / 57.14 > 0.09);
  });

  it("20x long liquidates ~4.5% below entry", () => {
    const liq = liqPrice({ ...long10, leverage: 20 });
    near((57.14 - liq) / 57.14, 0.0452, 3);
  });

  it("5x long liquidates ~19.6% below entry", () => {
    const liq = liqPrice({ ...long10, leverage: 5 });
    near((57.14 - liq) / 57.14, 0.1955, 3);
  });

  it("10x short liquidates ~9.5% above entry", () => {
    const liq = liqPrice({ side: "short", entry: 57.14, size: 10, leverage: 10 });
    near((liq - 57.14) / 57.14, 0.0955, 3);
  });

  it("an exchange liquidation price overrides the model", () => {
    assert.equal(liqPrice({ ...long10, liqOverride: 50 }), 50);
  });

  it("margin is notional / leverage and perp PnL floors at -margin", () => {
    near(marginOf(long10), 57.14, 6);
    near(perpPnl(long10, 10), -57.14, 6);
  });
});

describe("cover sizing", () => {
  it("pays the margin, never more, and costs price x payout", () => {
    const o = buildOption(long10, market(52, 0.92), quoteAt(0.08), afterFlat(0.92))!;
    assert.ok(o.payout > 56);
    assert.ok(o.payout <= marginOf(long10) + 1); // token rounding at most
    assert.ok(o.efficiency > 0.07);
    assert.equal(o.capped, false);
  });

  it("caps a payout at the $250 ceiling", () => {
    const big: Position = { side: "long", entry: 57.14, size: 100, leverage: 5 }; // margin 1142
    const deep = market(52, 0.92, 2, { x: 40000, y: 40000 });
    const o = buildOption(big, deep, quoteAt(0.08), afterFlat(0.92))!;
    near(o.payout, MAX_PAYOUT_USD, 0);
  });

  it("stops at 3% of the reserve the cover buys and flags it", () => {
    const thin = market(52, 0.92, 2, { x: 460, y: 40 }); // y = 40 mUSDC → cap $1.20
    const o = buildOption(long10, thin, quoteAt(0.08), afterFlat(0.92))!;
    assert.equal(o.capped, true);
    near(o.premium, 1.2, 2);
  });

  it("reports the price impact of the trade", () => {
    const o = buildOption(long10, market(52, 0.92), quoteAt(0.08), (dir, micro) => {
      void dir;
      return 0.92 - micro / 1e6 / 1000;
    })!;
    assert.ok(o.impactPp > 0);
    assert.ok(o.priceAfter < o.priceBefore);
  });
});

describe("the ladder", () => {
  const opts = [
    buildOption(long10, market(52, 0.92, 2), quoteAt(0.08), afterFlat(0.92))!,
    buildOption(long10, market(49, 0.96, 2), quoteAt(0.04), afterFlat(0.96))!,
    buildOption(long10, market(46, 0.985, 2), quoteAt(0.015), afterFlat(0.985))!,
    buildOption(long10, market(52, 0.71, 12), quoteAt(0.29), afterFlat(0.71))!,
  ];

  it("labels tight, standard and wide correctly", () => {
    assert.equal(opts[0].shape, "tight");
    assert.equal(opts[1].shape, "standard");
    assert.equal(opts[2].shape, "wide");
  });

  it("groups by expiry, nearest first", () => {
    const g = ladder(opts);
    assert.equal(g.length, 2);
    assert.ok(g[0].days < g[1].days);
    assert.equal(g[0].options.length, 3);
  });

  it("offers three cards for a maturity", () => {
    const cards = ladderCards(ladder(opts)[0].options, "long");
    assert.equal(cards.length, 3);
    assert.deepEqual(
      cards.map((c) => c.shape),
      ["tight", "standard", "wide"],
    );
  });

  it("defaults to the cheapest full cover, and never to a capped one", () => {
    const best = bestCover(opts, marginOf(long10))!;
    assert.equal(best.capped, false);
    assert.equal(best.shape, "tight");
    near(best.efficiency, 0.08, 2);
  });

  it("prefers a 100% cover with a 0.5% gap over a depth-capped 8% one", () => {
    const liq = liqPrice(long10);
    // A thin market can only sell a few dollars of cover (the 8% hero).
    const thin = buildOption(long10, market(60, 0.5, 0.05, { x: 100, y: 100 }), quoteAt(0.5), afterFlat(0.5))!;
    assert.equal(thin.capped, true);
    assert.ok(thin.payout < marginOf(long10) * 0.5);
    // The 24h strike sits 0.4% inside the liquidation price and pays the margin.
    const nearFull = buildOption(long10, market(liq * 0.996, 0.93, 1), quoteAt(0.07), afterFlat(0.93))!;
    assert.equal(nearFull.coversLiquidation, false);
    assert.ok(Math.abs(nearFull.gapPct) < 1);
    const best = bestCover([thin, nearFull], marginOf(long10))!;
    assert.equal(best.marketId, nearFull.marketId, "the full-payout cover must win the default");
    near(best.payout, marginOf(long10), 0);
  });

  it("never drops the selected market from the cards", () => {
    // Seven over-protected strikes (all shape "over") are what the HiDS card
    // had: shape dedupe kept the two farthest, and the selected strike was not
    // among them, so the panel showed $0 cards and bought an invisible market.
    const over = [62.5, 61, 60.5, 60, 59.5, 59].map(
      (s, i) => buildOption(long10, market(s, 0.2 + i * 0.01, 0.05), quoteAt(0.8), afterFlat(0.2))!,
    );
    const chosen = buildOption(long10, market(55, 0.5, 0.05), quoteAt(0.5), afterFlat(0.5))!;
    const cards = ladderCards([...over, chosen], "long", chosen);
    assert.ok(
      cards.some((c) => c.marketId === chosen.marketId),
      `selected ${chosen.marketId} missing from [${cards.map((c) => c.marketId)}]`,
    );
  });

  it("payoff stops at -premium once the cover wins", () => {
    const o = opts[0];
    const series = payoffSeries(long10, o, 40, 70, 30);
    const low = series[0];
    near(low.covered, -marginOf(long10) + o.payout - o.premium, 4);
    assert.ok(low.covered > low.naked);
  });
});

describe("touch markets pay YES", () => {
  const touchBelow = (strike: number, price: number, days = 8): OptionInput =>
    market(strike, price, days, { rule: "touch-below" });
  const short10: Position = { side: "short", entry: 57.14, size: 10, leverage: 10 };

  it("a long on a touch-below market buys YES, not NO", () => {
    const o = buildOption(long10, touchBelow(53.4, 0.2983), quoteAt(0.2983), afterFlat(0.2983))!;
    assert.equal(o.side, "yes");
    assert.equal(o.direction, "usdcToYes");
    assert.equal(o.touch, true);
    assert.equal(o.barrier, "below");
    // Slot B (2026-12-08): 8-day touch at 29.83% YES. The NO side of the same
    // market cost 70.17¢ per $1 — the direction bug priced the cover at the
    // complement's price and paid in the complement's event.
    assert.ok(o.efficiency > 0.29 && o.efficiency < 0.32, `efficiency ${o.efficiency}`);
  });

  it("the same market costs the YES price on the YES side and the NO price on the NO side", () => {
    const m = touchBelow(53.4, 0.2983);
    // A curve that charges each side its own price.
    const q = (dir: string, micro: number) => ({
      out: Math.floor(((micro / 1e6) * 0.98) / (dir === "usdcToYes" ? 0.2983 : 0.7017)) * 1e6,
    });
    const yes = buildOption(long10, m, q, afterFlat(0.2983))!;
    const no = buildOption(long10, m, (dir, micro) => q("usdcToNo", micro), afterFlat(0.7017))!;
    assert.ok(yes.efficiency < 0.32, `YES cover ${yes.efficiency}`);
    assert.ok(no.efficiency > 0.68, `NO side ${no.efficiency}`);
    near(yes.payout, no.payout, 2);
  });

  it("a barrier that points the other way is not a cover and is not offered", () => {
    // touch-below pays when SOL falls — a short is not protected by it.
    assert.equal(buildOption(short10, touchBelow(53.4, 0.3), quoteAt(0.3), afterFlat(0.3)), null);
    // touch-above pays when SOL rises — no cover for a long.
    assert.equal(
      buildOption(long10, market(62, 0.35, 8, { rule: "touch-above" }), quoteAt(0.35), afterFlat(0.35)),
      null,
    );
  });

  it("a short on a touch-above market buys YES above the strike", () => {
    const o = buildOption(short10, market(62, 0.35, 8, { rule: "touch-above" }), quoteAt(0.35), afterFlat(0.35))!;
    assert.equal(o.side, "yes");
    assert.equal(o.direction, "usdcToYes");
    assert.equal(o.barrier, "above");
    assert.equal(o.coversLiquidation, true);
  });

  it("the depth cap counts the reserve of the side actually bought", () => {
    // x is the YES reserve: a touch cover buys YES, so 3% of x is its cap.
    const o = buildOption(long10, market(53.4, 0.3, 8, { rule: "touch-below", x: 999, y: 263 }), quoteAt(0.3), afterFlat(0.3))!;
    near(o.depthLimit, 29.97, 2);
  });

  it("side, direction and rule fit read from the rule, not the position", () => {
    assert.equal(coverTokenSide("long", "touch-below"), "yes");
    assert.equal(coverTokenSide("short", "touch-below"), "yes");
    assert.equal(coverTokenSide("long", "expiry"), "no");
    assert.equal(coverTokenSide("short", "expiry"), "yes");
    assert.equal(coverDirection("long", "touch-above"), "usdcToYes");
    assert.equal(coverDirection("long"), "usdcToNo");
    assert.equal(ruleFitsSide("long", "touch-below"), true);
    assert.equal(ruleFitsSide("long", "touch-above"), false);
    assert.equal(ruleFitsSide("short", "touch-below"), false);
  });

  it("payoffPhrase says what the rule pays", () => {
    const touch = buildOption(long10, touchBelow(53.4, 0.3), quoteAt(0.3), afterFlat(0.3))!;
    assert.equal(payoffPhrase(touch), "touches $53.40 or below");
    const expiry = buildOption(long10, market(52, 0.92), quoteAt(0.08), afterFlat(0.92))!;
    assert.equal(payoffPhrase(expiry), "ends below $52.00");
  });

  it("pickStrike skips a barrier that points away and a market about to expire", () => {
    const now = Date.now() / 1000;
    const ms = [
      { marketId: 1, strike: 52, endTs: now + 8 * 86400, name: "TOUCH above", rule: "touch-above" },
      { marketId: 2, strike: 53, endTs: now + 2 * 86400, name: "expiry" },
      { marketId: 3, strike: 50, endTs: now + 10, name: "dead", rule: "touch-below" },
    ];
    assert.equal(pickStrike(ms, 52.5, "long", { now })?.marketId, 2);
  });
});
