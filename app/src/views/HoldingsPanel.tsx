/**
 * The demo wallet's covers: payout, expiry, claim.
 *
 * Selling is a transaction like buying, so it gets a step of its own: the first
 * click opens an inline confirmation with the amount this wallet would actually
 * receive (a pm-AMM quote, not an estimate), the second click sends it. The
 * receipt below says which of the two happened.
 */
import { useState } from "react";
import { fmtCountdown, fmtPrice, fmtUsd } from "../lib/cover";
import { quoteSwap } from "../lib/helpers";
import type { Holding } from "../lib/markets";
import { SOLSCAN } from "../lib/constants";

type TxState = { status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string; kind?: "claim" | "sell" };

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
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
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
            const key = `${h.market.marketId}-${h.side}`;
            // What this sell would put in the wallet, straight from the curve.
            let proceeds = NaN;
            try {
              proceeds = quoteSwap(
                h.market.account,
                h.side === "no" ? "noToUsdc" : "yesToUsdc",
                Math.floor(h.tokens * 1_000_000),
              ).out / 1_000_000;
            } catch {
              proceeds = NaN;
            }
            const confirming = confirmKey === key;
            return (
              <div className="hold" key={key}>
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
                  {confirming && (
                    <div className="hold-confirm" role="group" aria-label="Confirm sell back">
                      <span>
                        Sell {h.tokens.toFixed(2)} tokens back for{" "}
                        <b>{Number.isFinite(proceeds) ? `≈ ${fmtUsd(proceeds, 2)}` : "the market quote"}</b>{" "}
                        mUSDC? The quote moves with the pool, so the fill can differ by a cent or two.
                      </span>
                      <span className="hold-confirm-actions">
                        <button
                          className="mini"
                          onClick={() => {
                            setConfirmKey(null);
                            onSell(h);
                          }}
                          disabled={claim.status === "pending"}
                        >
                          Sell now
                        </button>
                        <button className="mini ghost" onClick={() => setConfirmKey(null)} disabled={claim.status === "pending"}>
                          Keep it
                        </button>
                      </span>
                    </div>
                  )}
                </div>
                {h.market.state.resolved && won ? (
                  <button className="mini" onClick={() => onClaim(h)} disabled={claim.status === "pending"}>
                    Claim {fmtUsd(h.tokens, 2)}
                  </button>
                ) : !h.market.state.resolved ? (
                  <button
                    className={`mini ${confirming ? "ghost" : ""}`}
                    onClick={() => setConfirmKey(confirming ? null : key)}
                    disabled={claim.status === "pending"}
                    aria-expanded={confirming}
                  >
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
          {claim.kind === "sell" ? "Sold back." : "Claimed."}{" "}
          <a href={SOLSCAN(claim.sig!)} target="_blank" rel="noreferrer">
            {claim.sig!.slice(0, 8)}… on Solscan ↗
          </a>
        </p>
      )}
      {claim.status === "error" && <p className="note warn">{claim.msg}</p>}
    </section>
  );
}
