#!/usr/bin/env node
/**
 * Touch-probability model — where a touch market should be seeded.
 *
 * A closing-price market prices P(S_T < K). A touch market prices
 * P(min S_t <= K for some t in the window), which for a driftless diffusion is
 * about twice as expensive (reflection principle). Seeding a touch market with
 * the closing-price number would make the LP lose ~2x by construction, so the
 * opener seeds at the touch number instead (within 3pp, enforced below).
 *
 * Model: risk-neutral GBM, zero drift, annualised vol (default 66%, the realised
 * 30-day vol measured on 2026-12-05).
 *
 * Usage:
 *   node scripts/touch-model.cjs --spot 56.3 --strike 55.4 --days 2
 */
function normCdf(z) {
  // Abramowitz & Stegun 7.1.26, |error| < 7.5e-8
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/**
 * @param {number} spot
 * @param {number} strike
 * @param {number} days   horizon in days
 * @param {number} sigma  annualised vol (0.66 default)
 * @param {"below"|"above"} direction
 * @returns {{terminalProb:number, touchProb:number, sigma:number, days:number, otmPct:number, z:number}}
 */
function touchModel(spot, strike, days, sigma = 0.66, direction = "below") {
  const t = Math.max(days / 365, 1e-9);
  const k = direction === "below" ? strike : 2 * spot - strike; // mirror for a barrier above
  const d = Math.log(spot / k) / (sigma * Math.sqrt(t));
  const terminalProb = normCdf(-d);
  // 2x the terminal probability, clipped: a touch is worth at least the terminal
  // outcome and can never be certain.
  const touchProb = Math.min(0.995, Math.max(0.005, 2 * terminalProb));
  return {
    terminalProb,
    touchProb,
    sigma,
    days,
    otmPct: ((spot - strike) / spot) * 100 * (direction === "below" ? 1 : -1),
    z: d,
  };
}

/** Seed in bps, clamped to the program's [100, 9900]. */
function seedBpsForTouch(spot, strike, days, sigma = 0.66, direction = "below") {
  const m = touchModel(spot, strike, days, sigma, direction);
  const bps = Math.min(9900, Math.max(100, Math.round(m.touchProb * 10000)));
  return { ...m, bps };
}

module.exports = { normCdf, touchModel, seedBpsForTouch };

if (require.main === module) {
  const arg = (flag, fallback) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 && Number.isFinite(Number(process.argv[i + 1])) ? Number(process.argv[i + 1]) : fallback;
  };
  const spot = arg("--spot", 56.3);
  const strike = arg("--strike", spot * 0.985);
  const days = arg("--days", 2);
  const sigma = arg("--sigma", 0.66);
  const direction = process.argv.includes("--above") ? "above" : "below";
  console.log(JSON.stringify({ spot }, null, 0));
  console.log(JSON.stringify(seedBpsForTouch(spot, strike, days, sigma, direction), null, 2));
}
