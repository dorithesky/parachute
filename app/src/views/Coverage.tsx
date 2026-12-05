/**
 * Coverage — the honest layer.
 *
 * A cover pays at most what you would lose (the margin) and at most what the
 * market can actually sell you today. `coverage` is the first-class number:
 *
 *     coverage = min(payable, margin) / margin
 *
 * where `payable` is the payout this single buy can get (depth-capped by the
 * pm-AMM), never above MAX_PAYOUT_USD. Anything below 100% says so, with the
 * reason inline — a big position must be able to read "the market can sell
 * $133 today" instead of a silent partial cover.
 */
import { MAX_PAYOUT_USD } from "../lib/cover";
import { fmtUsd } from "../lib/cover";

export interface Coverage {
  margin: number;
  payable: number;
  coverage: number;
  target: number;
  /** True when the market, not the position, is the limit. */
  depthLimited: boolean;
  /** True when the product's $250 ceiling is the limit. */
  cappedByProduct: boolean;
}

export function coverageOf(payout: number, margin: number): Coverage {
  const target = Math.min(Math.max(margin, 0), MAX_PAYOUT_USD);
  const payable = Math.max(0, Math.min(payout, margin));
  return {
    margin,
    payable,
    coverage: margin > 0 ? payable / margin : 0,
    target,
    depthLimited: payout < target - 0.5,
    cappedByProduct: margin > MAX_PAYOUT_USD,
  };
}

/** One line, used in the hero, the ladder and the trader cards. */
export function coverageText(c: Coverage, opts: { short?: boolean } = {}): string {
  const pct = Math.round(c.coverage * 100);
  if (c.margin <= 0) return "no margin at risk";
  if (pct >= 100) return opts.short ? "100% covered" : `covers the whole ${fmtUsd(c.margin, 2)} margin`;
  const rest = fmtUsd(c.margin - c.payable, 0);
  if (opts.short) return `${pct}% covered`;
  return `covers ${pct}% (${fmtUsd(c.payable, 0)} of ${fmtUsd(c.margin, 0)}); ${rest} stays uncovered`;
}

/** Why it is not 100%, in the order the limits bind. */
export function capReason(c: Coverage, depthLimit?: number): string | null {
  if (c.coverage >= 0.999) return null;
  const bits: string[] = [];
  if (c.cappedByProduct) {
    bits.push(`the product pays at most ${fmtUsd(MAX_PAYOUT_USD, 0)} per cover — a $1 payout is $1 of escrowed collateral, so the ceiling is capital, not policy`);
  }
  if (c.depthLimited) {
    bits.push(
      depthLimit
        ? `this market takes at most ${fmtUsd(depthLimit, 0)} of premium in one buy (3% depth cap), which buys ${fmtUsd(c.payable, 0)} of cover right now`
        : `this market can sell ${fmtUsd(c.payable, 0)} of cover in one buy right now`,
    );
  }
  return bits.length ? bits.join("; ") : null;
}

export function CoverageBadge({
  payout,
  margin,
  depthLimit,
  compact = false,
}: {
  payout: number;
  margin: number;
  depthLimit?: number;
  compact?: boolean;
}) {
  const c = coverageOf(payout, margin);
  const full = c.coverage >= 0.999;
  return (
    <div className={`cov ${full ? "full" : "partial"}`} title={capReason(c, depthLimit) ?? coverageText(c)}>
      <div className="cov-bar" aria-hidden>
        <span style={{ width: `${Math.min(100, Math.round(c.coverage * 100))}%` }} />
      </div>
      <div className="cov-line">
        <b>{Math.round(c.coverage * 100)}%</b> of margin covered
        {!compact && (
          <span className="muted small">
            {" "}
            · {fmtUsd(c.payable, 2)} of {fmtUsd(c.margin, 2)}
            {!full && c.depthLimited ? ` · market can sell ${fmtUsd(c.payable, 0)} today` : ""}
          </span>
        )}
      </div>
      {!compact && !full && capReason(c, depthLimit) && (
        <p className="cov-why muted small">{capReason(c, depthLimit)}</p>
      )}
    </div>
  );
}
