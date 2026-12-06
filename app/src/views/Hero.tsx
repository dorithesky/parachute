/**
 * The first screen: one number a judge can write down, and the button that
 * starts the trade.
 *
 * The headline is gated on what the cover actually does. `best` may be a
 * partial cover (depth-capped, or a strike with a gap), and saying "cap a $57
 * loss" over a cover that pays 4% of it would be the one lie this product
 * cannot afford. When the cover is not full the hero says what it is instead.
 *
 * A strike half a percent inside the liquidation price is still sold as full
 * protection — it pays the whole margin — but the sentence names the gap so the
 * claim stays exact. That is the difference between the old first screen ("8% of
 * the margin") and this one ("pays $58.91 for $6.90, 0.5% inside your liq").
 */
import type { ReactNode } from "react";
import { MAX_PAYOUT_USD, fmtUsd, fmtPrice, maturityLabel, type CoverOption } from "../lib/cover";
import { coverageOf } from "./Coverage";

export function Hero({
  best,
  margin,
  liq,
  marketsCount,
  loading,
  banner,
  onCover,
  coverBusy,
}: {
  best: CoverOption | null;
  margin: number;
  liq: number;
  marketsCount: number;
  loading?: boolean;
  banner?: ReactNode | null;
  onCover: () => void;
  coverBusy?: boolean;
}) {
  const cov = best ? coverageOf(best.payout, margin) : null;
  const sharesMargin = Boolean(best && cov && !best.capped && cov.coverage >= 0.95);
  // "Cap a …" is only true when the strike is at or beyond the liquidation
  // price. A 0.5% gap still pays the whole margin, but the sentence says so.
  const exact = Boolean(best && best.coversLiquidation && !best.capped && cov && cov.coverage >= 0.995);
  const premiumShown = best ? Math.max(0.01, best.premium) : 0;
  const gapAbs = best ? Math.abs(best.gapPct) : 0;
  const payoffLine = best
    ? `pays ${fmtUsd(best.payout, 2)} if SOL ${best.side === "no" ? "ends below" : "ends above"} ${fmtPrice(best.strike)}`
    : "";

  return (
    <section className="hero" data-tour="hero">
      <p className="kicker">Liquidation is an accident. Insurance shouldn't be.</p>
      <h1>
        Your perp doesn't have to
        <br />
        get <span className="hl">wiped out</span>.
      </h1>
      <p className="lede">
        Parachute reads your live Jupiter Perps position, finds the pm-AMM market at your
        liquidation price, and buys the cover in one tap — so the worst case has a number on it
        instead of a zero.
      </p>

      {banner && <div className="banner">{banner}</div>}

      {best && cov ? (
        <>
          <div className={`hero-big ${sharesMargin ? "" : "capped"}`}>
            <div className="hb-main">
              {exact ? (
                <>
                  <span className="hb-label">Cap a {fmtUsd(margin, 2)} loss for</span>
                  <b className="hb-num">{fmtUsd(premiumShown, 2)}</b>
                </>
              ) : (
                <>
                  <span className="hb-label">This cover pays</span>
                  <b className="hb-num">{fmtUsd(best.payout, 2)}</b>
                </>
              )}
            </div>
            <div className="hb-meta">
              {exact ? (
                <>
                  {(best.efficiency * 100).toFixed(1)}¢ per $1 of cover · {maturityLabel(best.days)}{" "}
                  cover · {payoffLine}
                </>
              ) : sharesMargin ? (
                <>
                  for {fmtUsd(premiumShown, 2)} · {maturityLabel(best.days)} cover ·{" "}
                  {Math.round(cov.coverage * 100)}% of the {fmtUsd(margin, 2)} margin
                  {gapAbs >= 0.05 ? `, ${gapAbs.toFixed(1)}% inside your ${fmtPrice(liq)} liquidation` : ""}
                </>
              ) : (
                <>
                  for {fmtUsd(premiumShown, 2)} · {maturityLabel(best.days)} cover ·{" "}
                  {Math.round(cov.coverage * 100)}% of the {fmtUsd(margin, 2)} margin
                </>
              )}
            </div>
            {!exact && sharesMargin && (
              <p className="hb-sub">
                {payoffLine} — the {gapAbs.toFixed(1)}% between that strike and your{" "}
                {fmtPrice(liq)} liquidation is the only band it does not pay in.
              </p>
            )}
            {!sharesMargin && (
              <p className="hb-sub">
                That is <b>{Math.round(cov.coverage * 100)}%</b> of the{" "}
                {fmtUsd(margin, 2)} at risk — {fmtUsd(Math.max(0, margin - cov.payable), 2)} would
                still be uncovered{best.capped ? ", because this market can only sell that much in one buy" : `, because ${
                  fmtPrice(best.strike)
                } sits ${Math.abs(best.gapPct).toFixed(1)}% from your ${fmtPrice(liq)} liquidation`}.
              </p>
            )}
          </div>
          <div className="hero-cta">
            <button className="cta-primary" onClick={onCover} disabled={coverBusy}>
              Cover this position <span aria-hidden>→</span>
            </button>
            <a className="cta-secondary" href="?v=judge">
              <span className="long-label">2-minute tour</span>
              <span className="short-label">Tour</span>
            </a>
          </div>
        </>
      ) : loading ? (
        <p className="muted small">Reading cover markets from devnet…</p>
      ) : (
        liq > 0 && (
          <p className="note warn">
            No live strike covers a liquidation at {fmtPrice(liq)}. Widen the grid or use a smaller
            position.
          </p>
        )
      )}

      <div className="stats">
        <div>
          <span className="k">{marketsCount}</span>
          <span className="v">cover markets live</span>
        </div>
        <div>
          <span className="k">{fmtUsd(margin)}</span>
          <span className="v">margin at risk</span>
        </div>
        <div>
          <span className="k">{MAX_PAYOUT_USD}</span>
          <span className="v">max payout per cover ($)</span>
        </div>
      </div>
    </section>
  );
}
