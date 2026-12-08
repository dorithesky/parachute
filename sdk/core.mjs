// Generated from packages/core by scripts/sync-sdk.cjs — edit the package, not this file.
/**
 * @parachute/core — position math, touch probability, cover sizing.
 *
 * Zero dependencies, no Solana client: a cover quote is arithmetic over a
 * position and the market's own reserves. That is the point of the SDK — a perp
 * bot can put a cover on a position with three lines and no wallet.
 *
 * The same file is served to browsers as `/sdk/core.mjs` (generated copy —
 * edit here, run `node scripts/sync-sdk.cjs`).
 */

/** Hard ceiling on one cover's payout, in mUSDC (devnet play money). */
export const MAX_PAYOUT_USD = 250;
/** Maintenance margin rate the liquidation calculator assumes (Phoenix-like). */
export const MMR = 0.005;
/** 30-day realised SOL vol measured 2026-12-05 (6h candles, 66%/yr). */
export const TOUCH_SIGMA = 0.66;
/**
 * Default home of the published quote snapshot.
 *
 * In a browser this resolves next to the module (`/parachute/quote.json`), so a
 * page can import the ESM from any host and still find the data. In Node the
 * module is a file:// URL, so it falls back to the published copy.
 */
export const DEFAULT_QUOTE_URL = (() => {
  try {
    const u = new URL("../quote.json", import.meta.url);
    if (u.protocol === "http:" || u.protocol === "https:") return u.href;
  } catch {
    /* not a URL context */
  }
  return "https://dorithesky.github.io/parachute/quote.json";
})();

/** Standard normal CDF (Abramowitz & Stegun 7.1.26; |err| < 7.5e-8). */
export function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Standard normal PDF. */
export function normPdf(z) {
  return Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
}

/**
 * Isolated-margin liquidation price.
 * A real exchange position should pass its own `liq`; this is the estimate the
 * app uses for a hand-typed position.
 */
export function liquidationPrice({ side, entry, leverage, liq }, mmr = MMR) {
  if (Number.isFinite(liq) && liq > 0) return liq;
  if (!(entry > 0) || !(leverage > 0)) return 0;
  return side === "long" ? (entry * (1 - 1 / leverage)) / (1 - mmr) : (entry * (1 + 1 / leverage)) / (1 + mmr);
}

/** Margin posted = the most a liquidation can take (isolated). */
export function marginOf({ entry, size, leverage, margin }) {
  if (Number.isFinite(margin) && margin > 0) return margin;
  return (entry * size) / Math.max(leverage, 1);
}

/**
 * Touch vs closing probability under driftless GBM, 66% vol by default
 * (reflection principle: a barrier is reached about twice as often as the price
 * ends past it).
 */
export function touchProbability(spot, strike, days, direction = "below", sigma = TOUCH_SIGMA) {
  const t = Math.max(days / 365, 1e-9);
  const mirrored = direction === "below" ? strike : 2 * spot - strike;
  const d = Math.log(spot / mirrored) / (sigma * Math.sqrt(t));
  const terminal = normCdf(-d);
  const touch = Math.min(0.995, Math.max(0.005, 2 * terminal));
  const otmPct = (((spot - strike) / spot) * 100) * (direction === "below" ? 1 : -1);
  return {
    terminal: Number(terminal.toFixed(6)),
    touch: Number(touch.toFixed(6)),
    otmPct: Number(otmPct.toFixed(3)),
    days: Number(days.toFixed(4)),
    sigma,
  };
}

/** Where the pool sits on its value curve: V(P)/L = φ(Φ⁻¹(P)). */
export function poolValueRatio(p) {
  return normPdf(invNormCdf(p));
}

/** Inverse normal CDF (Acklam's rational approximation, |err| < 1.15e-9). */
export function invNormCdf(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  const hi = 1 - lo;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= hi) {
    const q = p - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -((((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1));
}

/** Fetch and cache the published quote snapshot. */
let quoteCache = null;
export async function loadQuote(url = DEFAULT_QUOTE_URL, fetchImpl = globalThis.fetch) {
  if (quoteCache && quoteCache.url === url && Date.now() - quoteCache.at < 60_000) return quoteCache.data;
  const res = await fetchImpl(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`quote.json ${res.status}`);
  const data = await res.json();
  quoteCache = { url, at: Date.now(), data };
  return data;
}

/**
 * A strike this far inside the liquidation price still counts as covering it:
 * the position is only liquidated past the strike, and the app labels a band
 * that thin ("0.3% inside your liq") instead of hiding it. Slot B on 2026-12-08
 * sat 0.3% inside the default position's liquidation.
 */
export const NEAR_STRIKE_BAND = 0.01;

/**
 * Nearest strike that actually covers the liquidation: for a long the cover
 * pays when SOL is below the strike, so the strike sits at or above the
 * liquidation price; for a short, at or below.
 *
 * A touch market pays YES when its barrier is reached, so only `touch-below`
 * can cover a long and only `touch-above` a short; a barrier pointing the other
 * way is not a cover and is never picked.
 */
export function pickMarket(markets, liq, side, { rule, horizonDays, now = Date.now() / 1000 } = {}) {
  const long = side === "long";
  const want = long
    ? (m) => m.strike >= liq * (1 - NEAR_STRIKE_BAND)
    : (m) => m.strike <= liq * (1 + NEAR_STRIKE_BAND);
  const horizon = horizonDays ? horizonDays * 86400 * 1.05 : Infinity;
  const usable = markets
    .filter((m) => m.endTs - now > 60 && m.endTs - now <= horizon)
    .filter((m) => (rule ? (rule === "touch" ? m.rule !== "expiry" : m.rule === "expiry") : true))
    .filter((m) => coversSide(m.rule, side))
    .filter(want);
  if (usable.length === 0) return null;
  usable.sort((a, b) =>
    side === "long" ? a.strike - b.strike || a.endTs - b.endTs : b.strike - a.strike || a.endTs - b.endTs,
  );
  return usable[0];
}

/** Which token this market's rule pays, and whether it can pay for `side`. */
export function buysToken(side, rule) {
  if (rule === "touch-below" || rule === "touch-above") return "YES";
  return side === "long" ? "NO" : "YES";
}

function coversSide(rule, side) {
  if (rule === "touch-below") return side === "long";
  if (rule === "touch-above") return side === "short";
  return true;
}

/**
 * Price a cover for one position.
 *
 *   const q = await coverQuote(pos, { horizon: "7d" });
 *   // { strike, premium, payout, coverage, market, model }
 *
 * `payout` is what the cover pays if it wins (capped at the margin at risk and
 * MAX_PAYOUT_USD); `premium` is what it costs at the market's own price;
 * `coverage` is payout / margin.
 *
 * `rule` picks the instrument: "touch" (a price barrier), "expiry" (the
 * closing price). Left out, the quote takes the nearest strike that can pay
 * this side, of whichever rule — a short is not offered a `touch-below` market
 * and a long is not offered a `touch-above` one, because neither pays in the
 * liquidation it would be sold to protect. The response always says which rule
 * it priced, and `buys` says which token.
 */
export async function coverQuote(position, opts = {}) {
  const { rule, horizon, horizonDays, quote, quoteUrl, spot, now } = opts;
  const q = quote ?? (await loadQuote(quoteUrl, opts.fetch));
  const px = Number.isFinite(spot) && spot > 0 ? spot : Number(q.spot);
  const nowSecs = Number.isFinite(now) ? now : Date.now() / 1000;

  const liq = liquidationPrice(position);
  const margin = marginOf(position);
  if (!(liq > 0) || !(margin > 0)) throw new Error("position needs an entry, size, leverage or a liquidation price");

  const days = horizonDays ?? parseHorizon(horizon, q.markets, liq, position.side, rule, nowSecs);
  const market = pickMarket(q.markets, liq, position.side, { rule, horizonDays: days, now: nowSecs });
  if (!market) throw new Error("no live market covers this liquidation price in that horizon");

  const payout = Math.min(margin, MAX_PAYOUT_USD);
  // The cover buys the side this market's rule pays: YES on a touch market (the
  // barrier is the event), NO-for-long / YES-for-short at expiry. Picking it
  // from the position side alone bought NO on a touch market — the complement
  // of the cover, paying $0 in the liquidation it was sold to protect.
  const buys = buysToken(position.side, market.rule);
  const perToken = buys === "NO" ? market.noPrice : market.yesPrice;
  const premium = payout * perToken;
  const mDays = Math.max(0, (market.endTs - nowSecs) / 86400);
  // The model prices the bad event for THIS position: below the strike for a
  // long (or a touch-below barrier), above it for a short (or touch-above).
  // Read from the rule alone, a short's cover was priced with the long's
  // probability — a 0.81 where the risk was 0.19.
  const barrier = market.rule === "touch-above" ? "above" : market.rule === "touch-below" ? "below" : position.side === "long" ? "below" : "above";
  const model = px ? touchProbability(px, market.strike, mDays, barrier) : null;
  // A touch market pays on the barrier; an expiry market only on the close.
  const winsAt = model ? (market.rule === "expiry" ? model.terminal : model.touch) : null;

  return {
    marketId: market.marketId,
    market: market.name,
    rule: market.rule,
    strike: market.strike,
    endTs: market.endTs,
    side: position.side,
    buys,
    perToken: Number(perToken.toFixed(4)),
    premium: Number(premium.toFixed(4)),
    payout: Number(payout.toFixed(4)),
    coverage: Number((payout / margin).toFixed(4)),
    margin: Number(margin.toFixed(4)),
    liquidation: Number(liq.toFixed(4)),
    gapPct: Number((((market.strike - liq) / liq) * 100).toFixed(2)),
    model,
    marketImplied: Number((perToken).toFixed(4)),
    expectedCost: model ? Number((premium - winsAt * payout).toFixed(4)) : null,
    spot: Number.isFinite(px) ? px : null,
    quotedAt: q.at,
  };
}

function parseHorizon(horizon, markets, liq, side, rule, nowSecs = Date.now() / 1000) {
  const key = String(horizon ?? "auto").toLowerCase();
  if (key !== "auto") {
    const m = /^(\d+(?:\.\d+)?)\s*(h|d|w)?$/.exec(key);
    if (m) {
      const n = Number(m[1]);
      const unit = m[2] || "d";
      return unit === "h" ? n / 24 : unit === "w" ? n * 7 : n;
    }
  }
  // "auto" is the nearest market that can actually cover, of the rule the
  // caller asked for: with a touch cover the nearest expiry market is useless
  // (the touch market may run days longer), and taking its horizon made
  // `horizon: "auto"` throw as soon as the touch market was the long one.
  const near = pickMarket(markets, liq, side, { ...(rule ? { rule } : {}), now: nowSecs });
  return near ? Math.max(0.1, (near.endTs - nowSecs) / 86400) : 7;
}
