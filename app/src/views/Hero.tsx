/**
 * The first screen: one number a judge can write down.
 */
import type { ReactNode } from "react";
import { MAX_PAYOUT_USD, fmtUsd, fmtPrice, maturityLabel, type CoverOption } from "../lib/cover";
import { CoverageBadge } from "./Coverage";

export function Hero({
  best,
  margin,
  liq,
  marketsCount,
  loading,
  banner,
}: {
  best: CoverOption | null;
  margin: number;
  liq: number;
  marketsCount: number;
  loading?: boolean;
  banner?: ReactNode | null;
}) {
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

      {best ? (
        <>
          <div className="hero-big">
            <div className="hb-main">
              <span className="hb-label">Cap a {fmtUsd(margin)} loss for</span>
              <b className="hb-num">{fmtUsd(best.premium, 2)}</b>
            </div>
            <div className="hb-meta">
              {(best.efficiency * 100).toFixed(1)}¢ per $1 of cover · {maturityLabel(best.days)}{" "}
              cover · pays {fmtUsd(best.payout)} if SOL{" "}
              {best.side === "no" ? "ends below" : "ends above"} {fmtPrice(best.strike)}
            </div>
          </div>
          <CoverageBadge payout={best.payout} margin={margin} depthLimit={best.depthLimit} />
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
