/**
 * CJS port of `app/src/lib/helpers.ts` quote math, for keeper-side scripts.
 * Same formulas, same fee (2% on the USDC leg), same accrual rescale — so a
 * CLI buy quotes what the app shows.
 */
const { capitalPhi, i80f48ToNumber, phi } = require("@pm-amm/sdk/math");

const FEE_BPS = 200;
const Z_CLAMP = 5.9;

function marketState(m, now = Math.floor(Date.now() / 1000)) {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner ? (winner === "yes" ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, secondsLeft, expired: secondsLeft === 0, resolved: m.resolved, winner };
}

const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, increasing) {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => x + solveU((v) => base(v) - v, x / L, false) * L;

function curveOut(s, dir, dIn) {
  const { x, y, lEff: L } = s;
  const clampZ = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case "usdcToYes":
      return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo":
      return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc":
      return y - L * base(clampZ((y - x - dIn) / L));
    case "noToUsdc":
      return x - L * (base(clampZ((y - x + dIn) / L)) - clampZ((y - x + dIn) / L));
    case "yesToNo":
      return y - yFromX(x + dIn, L);
    case "noToYes":
      return x - xFromY(y + dIn, L);
  }
}

function quoteSwap(m, dir, amountIn, now) {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw new Error("market is resolved or expired: no swaps");
  const usdcIn = dir === "usdcToYes" || dir === "usdcToNo";
  const usdcOut = dir === "yesToUsdc" || dir === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, dir, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? out / amountIn : 0, state: s };
}

/** Price and a premium that buys `payout` tokens on the bought side. */
function premiumForPayout(m, dir, payoutMicro, limitMicro) {
  let lo = 0;
  let hi = limitMicro;
  for (let i = 0; i < 44; i++) {
    const mid = Math.floor((lo + hi) / 2);
    let out = 0;
    try {
      out = quoteSwap(m, dir, mid).out;
    } catch {
      out = 0;
    }
    if (out < payoutMicro) lo = mid + 1;
    else hi = mid;
  }
  return hi;
}

module.exports = { FEE_BPS, marketState, quoteSwap, premiumForPayout, stateAfter };

/** Reserve state and YES price after a swap (the program computes the same). */
function stateAfter(m, dir, amountIn, now) {
  const s = marketState(m, now);
  const usdcIn = dir === "usdcToYes" || dir === "usdcToNo";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const dIn = amountIn - feeIn;
  const L = s.lEff;
  let x = s.x;
  let y = s.y;
  const clampZ = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case "usdcToYes":
      x = xFromY(y + dIn, L);
      y = y + dIn;
      break;
    case "usdcToNo":
    case "yesToNo":
      x = x + dIn;
      y = yFromX(x, L);
      break;
    case "noToYes":
      y = y + dIn;
      x = xFromY(y, L);
      break;
    case "yesToUsdc": {
      const y2 = y - L * base(clampZ((y - x - dIn) / L));
      x = x + dIn;
      y = y2;
      break;
    }
    case "noToUsdc": {
      const z = clampZ((y - x + dIn) / L);
      const x2 = x - L * (base(z) - z);
      y = y + dIn;
      x = x2;
      break;
    }
  }
  return { x, y, price: capitalPhi((y - x) / L) };
}
