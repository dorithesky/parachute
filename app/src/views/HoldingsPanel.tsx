/**
 * The demo wallet's covers: payout, expiry, claim.
 */
import { fmtCountdown, fmtPrice, fmtUsd } from "../lib/cover";
import type { Holding } from "../lib/markets";
import { SOLSCAN } from "../lib/constants";

type TxState = { status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string };

export function HoldingsPanel({
  holdings,
  walletLabel,
  claim,
  onClaim,
  onSell,
  now,
}: {
  holdings: Holding[];
  walletLabel: string;
  claim: TxState;
  onClaim: (h: Holding) => void;
  onSell: (h: Holding) => void;
  now: number;
}) {
  return (
    <section className="card">
      <div className="chart-head">
        <h2>Your covers</h2>
        <span className="muted small">demo wallet {walletLabel} · devnet mUSDC</span>
      </div>
      {holdings.length === 0 ? (
        <p className="muted">
          Nothing yet. Buy a cover above and it shows up here with its payout and expiry.
        </p>
      ) : (
        <div className="holds">
          {holdings.map((h) => {
            const won = h.market.state.resolved && h.market.state.winner === h.side;
            return (
              <div className="hold" key={`${h.market.marketId}-${h.side}`}>
                <div>
                  <b>
                    {h.side.toUpperCase()} · {h.market.name || `SOL ≥ ${fmtPrice(h.market.strike)}`}
                  </b>
                  <span className="muted small">
                    {h.tokens.toFixed(2)} tokens ·{" "}
                    {h.market.state.resolved
                      ? won
                        ? "won — claimable"
                        : "expired worthless"
                      : `${fmtCountdown(h.market.endTs, now)} left`}
                  </span>
                </div>
                {h.market.state.resolved && won ? (
                  <button className="mini" onClick={() => onClaim(h)} disabled={claim.status === "pending"}>
                    Claim {fmtUsd(h.tokens, 2)}
                  </button>
                ) : !h.market.state.resolved ? (
                  <button className="mini ghost" onClick={() => onSell(h)} disabled={claim.status === "pending"}>
                    Sell back
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {claim.status === "done" && (
        <p className="note ok">
          Settled.{" "}
          <a href={SOLSCAN(claim.sig!)} target="_blank" rel="noreferrer">
            {claim.sig!.slice(0, 8)}… on Solscan ↗
          </a>
        </p>
      )}
      {claim.status === "error" && <p className="note warn">{claim.msg}</p>}
    </section>
  );
}
