/**
 * The touch rule, in the browser.
 *
 * A touch cover is an ordinary pm-AMM YES/NO market whose settlement rule is a
 * price barrier instead of the closing price:
 *
 *   TOUCH SOL <= $X by T  → YES pays if any 1-minute Coinbase SOL-USD candle
 *                           between the market's creation and T has low <= X.
 *
 * This file holds (1) the probability model that decides where such a market is
 * seeded and (2) the human-readable rule and the exact API query, so the app can
 * show "you can re-run this yourself" next to every number.
 */

/** 30-day realised vol measured on 2026-12-05 (6h candles, 66%/yr). */
export const TOUCH_SIGMA = 0.66;
export const COINBASE_PRODUCT = "SOL-USD";
export const COINBASE_CANDLES = "https://api.exchange.coinbase.com/products/SOL-USD/candles";

export type RuleKind = "expiry" | "touch-below" | "touch-above";

export function isTouch(rule: string | undefined | null): rule is "touch-below" | "touch-above" {
  return rule === "touch-below" || rule === "touch-above";
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, |err| < 7.5e-8). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Standard normal PDF — the pm-AMM pool value V(P)/L = φ(Φ⁻¹(P)). */
export function normPdf(z: number): number {
  return Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
}

/** Inverse normal CDF (Acklam; |err| < 1.15e-9). */
export function invNormCdf(p: number): number {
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

export interface TouchModel {
  /** P(close past the strike) — what an expiry market prices. */
  terminalProb: number;
  /** P(touched any minute) — what a touch market prices (≈ 2x terminal). */
  touchProb: number;
  /** Distance of the strike from spot, %, positive = out of the money. */
  otmPct: number;
  days: number;
  sigma: number;
}

/**
 * Driftless GBM with a reflecting barrier (reflection principle):
 *   P(touch) ≈ 2 · P(close past) = 2 · Φ(−|ln(S/K)| / (σ√T))
 * clipped to [0.005, 0.995].
 */
export function touchModel(
  spot: number,
  strike: number,
  days: number,
  direction: "below" | "above" = "below",
  sigma = TOUCH_SIGMA,
): TouchModel {
  const t = Math.max(days / 365, 1e-9);
  const mirrored = direction === "below" ? strike : 2 * spot - strike;
  const d = Math.log(spot / mirrored) / (sigma * Math.sqrt(t));
  const terminalProb = normCdf(-d);
  const touchProb = Math.min(0.995, Math.max(0.005, 2 * terminalProb));
  return {
    terminalProb,
    touchProb,
    otmPct: (((spot - strike) / spot) * 100) * (direction === "below" ? 1 : -1),
    days,
    sigma,
  };
}

/** `touchModel` under the name the SDK and the Why page use. */
export const touchProbability = touchModel;

/** "TOUCH SOL <= $55.7 by 2026-12-07 21:02Z" — the question a market answers. */
export function ruleSentence(
  rule: RuleKind,
  strike: number,
  endTs: number,
  windowStart?: number,
): string {
  // Seoul time, like the expiry tabs: a rule a person has to convert in their
  // head is a rule they will misread.
  const stamp = (t: number) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Seoul",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(t * 1000)) + " KST";
  const end = stamp(endTs);
  const start = windowStart ? `${stamp(windowStart)} to ` : "";
  if (rule === "expiry") {
    return `SOL/USD is ${"<"} $${strike.toFixed(2)} at expiry ${end} (Pyth).`;
  }
  const op = rule === "touch-above" ? ">=" : "<=";
  return `SOL/USD touches $${strike.toFixed(2)} or ${rule === "touch-above" ? "above" : "below"} at any minute between ${start}${end}.`;
}

/** The exact Coinbase query behind a verdict — copyable, re-runnable. */
export function coinbaseQueryUrl(startTs: number, endTs: number, granularity = 60): string {
  const iso = (t: number) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${COINBASE_CANDLES}?granularity=${granularity}&start=${encodeURIComponent(iso(startTs))}&end=${encodeURIComponent(iso(endTs))}`;
}

export interface Extremes {
  min: number;
  minAt: string;
  max: number;
  maxAt: string;
  samples: number;
  query: string;
}

/**
 * min(low) / max(high) of the 1-minute candles in [start, end], paged 300 at a
 * time (the exchange caps a response at 300 rows). Same source the keeper's
 * resolver reads, so the app and the settlement agree.
 */
export async function fetchExtremes(
  startTs: number,
  endTs: number,
  granularity = 60,
): Promise<Extremes> {
  const span = 300 * granularity;
  const byTime = new Map<number, { t: number; l: number; h: number }>();
  let cursorEnd = Math.floor(endTs);
  const floor = Math.floor(startTs);
  let guard = 0;
  while (cursorEnd > floor && guard++ < 40) {
    const cursorStart = Math.max(floor, cursorEnd - span);
    const url = coinbaseQueryUrl(cursorStart, cursorEnd, granularity);
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`coinbase ${res.status}`);
    const rows = (await res.json()) as number[][];
    for (const r of rows) {
      const t = Number(r[0]);
      if (t >= floor && t <= Math.floor(endTs)) byTime.set(t, { t, l: Number(r[1]), h: Number(r[2]) });
    }
    cursorEnd = cursorStart - granularity;
    await new Promise((r) => setTimeout(r, 60));
  }
  const rows = [...byTime.values()];
  if (rows.length === 0) throw new Error("no candles in the window");
  let lo = rows[0];
  let hi = rows[0];
  for (const r of rows) {
    if (r.l < lo.l) lo = r;
    if (r.h > hi.h) hi = r;
  }
  const iso = (t: number) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    min: lo.l,
    minAt: iso(lo.t),
    max: hi.h,
    maxAt: iso(hi.t),
    samples: rows.length,
    query: coinbaseQueryUrl(startTs, endTs, granularity),
  };
}
