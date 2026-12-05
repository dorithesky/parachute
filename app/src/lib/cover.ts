/**
 * Perp position math + cover sizing. All of this runs in the browser; the
 * numbers a judge sees are the numbers the trade uses (quotes come from the
 * pm-AMM curve, not a hand-rolled approximation).
 */
import type { SwapDirection } from "@pm-amm/sdk";
import { MMR } from "./constants";

export type Side = "long" | "short";

export interface Position {
  side: Side;
  entry: number; // USD per SOL
  size: number; // SOL
  leverage: number;
}

/** Isolated-margin liquidation price with a maintenance margin rate. */
export function liqPrice({ side, entry, leverage }: Position, mmr = MMR): number {
  if (side === "long") return (entry * (1 - 1 / leverage)) / (1 - mmr);
  return (entry * (1 + 1 / leverage)) / (1 + mmr);
}

/** Margin posted = the most a liquidation can take (isolated). */
export function marginOf({ entry, size, leverage }: Position): number {
  return (entry * size) / leverage;
}

/** Unrealised PnL, floored at the margin: past the liquidation price you are out. */
export function perpPnl(p: Position, price: number): number {
  const liq = liqPrice(p);
  if (p.side === "long" && price <= liq) return -marginOf(p);
  if (p.side === "short" && price >= liq) return -marginOf(p);
  return p.side === "long" ? (price - p.entry) * p.size : (p.entry - price) * p.size;
}

/** Which side of the cover market protects the position. */
export function coverDirection(side: Side): SwapDirection {
  // A long gets hurt when SOL ends BELOW the strike → buy NO. A short → buy YES.
  return side === "long" ? "usdcToNo" : "usdcToYes";
}

export interface CoverMarketLike {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
}

/**
 * Nearest strike that actually covers the liquidation: for a long the cover
 * must pay when SOL is BELOW the strike, so the strike has to sit at or above
 * the liquidation price (otherwise a gap remains). For a short, at or below.
 */
export function pickStrike<T extends CoverMarketLike>(
  markets: T[],
  liq: number,
  side: Side,
): T | null {
  const usable = markets.filter((m) => (side === "long" ? m.strike >= liq : m.strike <= liq));
  if (usable.length === 0) return null;
  usable.sort((a, b) =>
    side === "long" ? a.strike - b.strike : b.strike - a.strike,
  );
  return usable[0];
}

/** Gap between the cover strike and the liquidation price, in %. */
export function strikeGapPct(liq: number, strike: number): number {
  return ((strike - liq) / liq) * 100;
}

export interface CoverPlan {
  side: Side;
  direction: SwapDirection;
  strike: number;
  /** mUSDC paid out if the cover wins (1 token = 1 mUSDC). */
  payout: number;
  /** Tokens to buy. */
  tokens: number;
  /** Cost in mUSDC (from the AMM quote). */
  premium: number;
  /** The same cost in raw 6-dp units, exactly what send.swap takes. */
  premiumMicro: number;
  /** True when 20 mUSDC was not enough to buy the full payout. */
  capped: boolean;
  /** payout / premium. */
  efficiency: number;
  /** Premium as a share of the margin at risk. */
  premiumOfMargin: number;
  /** How much the market can pay out right now (tokens for a 20 mUSDC buy). */
  capacity: number;
}

export function buildCoverPlan(
  p: Position,
  strike: number,
  quote: (direction: SwapDirection, amountInMicro: number) => { out: number } ,
  capacityTokens: number,
): CoverPlan {
  const liq = liqPrice(p);
  const margin = marginOf(p);
  const direction = coverDirection(p.side);
  // Pay out the margin (what a liquidation takes), capped so a demo market can serve it.
  const payout = Math.min(margin, 100);
  const tokens = payout; // 1 token = 1 mUSDC when the cover wins

  // Binary search the USDC input that buys `tokens` (quote includes the 2% fee).
  let lo = 0;
  let hi = 40_000_000; // 40 mUSDC ceiling: deeper sizes need a deeper market
  for (let i = 0; i < 40; i++) {
    const mid = Math.floor((lo + hi) / 2);
    let out = 0;
    try {
      out = quote(direction, mid).out;
    } catch {
      out = 0;
    }
    if (out < tokens * 1_000_000) lo = mid + 1;
    else hi = mid;
  }
  const affordable = hi < 40_000_000;
  const premiumMicro = affordable ? hi : 40_000_000;
  const premium = premiumMicro / 1_000_000;
  const delivered = quote(direction, premiumMicro).out / 1_000_000;

  return {
    side: p.side,
    direction,
    strike,
    payout: delivered,
    tokens,
    premium,
    premiumMicro,
    capped: !affordable,
    efficiency: premium > 0 ? delivered / premium : 0,
    premiumOfMargin: margin > 0 ? premium / margin : 0,
    capacity: capacityTokens,
  };
}

/** PnL at expiry across a price range: unprotected vs protected. */
export function payoffSeries(
  p: Position,
  plan: Pick<CoverPlan, "strike" | "payout" | "premium" | "side">,
  from: number,
  to: number,
  steps = 60,
) {
  const out: { price: number; naked: number; covered: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const price = from + ((to - from) * i) / steps;
    const naked = perpPnl(p, price);
    // The cover pays when the expiry price ends past the strike on the losing side.
    const wins = plan.side === "long" ? price < plan.strike : price > plan.strike;
    const covered = naked + (wins ? plan.payout : 0) - plan.premium;
    out.push({ price, naked, covered });
  }
  return out;
}

export function fmtUsd(n: number, digits = 0): string {
  const abs = Math.abs(n);
  const s = abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${n < 0 ? "-" : ""}$${s}`;
}

export function fmtPct(n: number, digits = 0): string {
  return `${n >= 0 ? "" : "-"}${Math.abs(n * 100).toFixed(digits)}%`;
}

export function fmtPrice(n: number): string {
  return `$${n.toFixed(2)}`;
}

export function fmtCountdown(endTs: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.floor(endTs - now));
  if (s === 0) return "expired";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
