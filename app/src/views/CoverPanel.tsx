/**
 * 3 · The cover: ladder, numbers, coverage, and the one buy button.
 */
import type { ReactNode } from "react";
import {
  IMPACT_WARN_PP,
  fmtCountdown,
  fmtPrice,
  fmtUsd,
  maturityLabel,
  type CoverOption,
  type Side,
} from "../lib/cover";
import type { Holding } from "../lib/markets";
import { REPO_URL, SOLSCAN } from "../lib/constants";
import { Ladder } from "../components/Ladder";
import { CoverageBadge } from "./Coverage";

type TxState = { status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string };

export function CoverPanel({
  loading,
  error,
  marketsCount,
  groups,
  activeKey,
  onPickMaturity,
  cards,
  selected,
  liq,
  side,
  onPick,
  now,
  floor,
  margin,
  buy,
  covered,
  myCover,
  paidPremium,
  onBuy,
  walletStatus,
  ruleCard,
}: {
  loading: boolean;
  error: string | null;
  marketsCount: number;
  groups: { key: string; label: string; days: number; options: CoverOption[] }[];
  activeKey: string | null;
  onPickMaturity: (k: string) => void;
  cards: CoverOption[];
  selected: CoverOption | null;
  liq: number;
  side: Side;
  onPick: (id: number) => void;
  now: number;
  floor: number;
  margin: number;
  buy: TxState;
  covered: boolean;
  myCover: Holding | null;
  paidPremium: Record<number, number>;
  onBuy: () => void;
  walletStatus: string;
  ruleCard?: ReactNode;
}) {
  const busy = buy.status === "pending";
  return (
    <div className="card cover" data-tour="cover">
      <h2>
        3 · Your cover{" "}
        {selected && <span className="muted small">· {maturityLabel(selected.days)}</span>}
      </h2>
      {loading && <p className="muted">Reading cover markets from devnet…</p>}
      {!loading && marketsCount === 0 && (
        <p className="muted">
          No live cover markets right now. The keeper opens a fresh strike grid every few hours —
          reload in a minute. ({error})
        </p>
      )}
      {selected && liq > 0 ? (
        <>
          <Ladder
            groups={groups}
            activeKey={activeKey}
            onPickMaturity={onPickMaturity}
            cards={cards}
            selectedId={selected.marketId}
            onPick={onPick}
            side={side}
            now={now}
          />

          <CoverageBadge payout={selected.payout} margin={margin} depthLimit={selected.depthLimit} />

          <div className="figs">
            <div>
              <span>Payout if liquidated</span>
              <b className="good">{fmtUsd(selected.payout, 2)}</b>
            </div>
            <div>
              <span>You pay</span>
              <b>{fmtUsd(selected.premium, 2)}</b>
            </div>
            <div>
              <span>Cover per $ of margin</span>
              <b>
                {selected.premiumOfMargin ? (selected.premiumOfMargin * 100).toFixed(1) : "—"}¢
              </b>
            </div>
            <div>
              <span>Loss floor with cover</span>
              <b className={floor > -margin ? "good" : ""}>{fmtUsd(floor, 2)}</b>
            </div>
          </div>

          <p className="muted small cap">
            {side === "long" ? "NO" : "YES"} on “{selected.name}” ·{" "}
            {(selected.priceBefore * 100).toFixed(0)}% YES now · depth limit{" "}
            {fmtUsd(selected.depthLimit)} per buy
            {selected.capped ? " · this buy is capped by depth" : ""}
          </p>

          {selected.impactPp > IMPACT_WARN_PP && (
            <p className="note warn">
              This trade moves the market {selected.impactPp.toFixed(1)}%p. Split the cover across
              two strikes to keep the pool healthy for the next visitor.
            </p>
          )}
          {!selected.coversLiquidation && (
            <p className="note warn">
              Strike {fmtPrice(selected.strike)} leaves a {Math.abs(selected.gapPct).toFixed(1)}%
              band uncovered: a liquidation beyond {fmtPrice(selected.strike)} pays nothing. The
              tight card covers exactly at your liquidation price.
            </p>
          )}

          <button className="buy" disabled={busy || walletStatus !== "ready"} onClick={onBuy}>
            {busy
              ? "Buying cover…"
              : walletStatus !== "ready"
                ? "Setting up your wallet…"
                : `Buy ${maturityLabel(selected.days)} cover for ${fmtUsd(selected.premium, 2)}`}
          </button>

          {(buy.status === "done" || covered) && (
            <div className="covered">
              <b>
                {myCover && paidPremium[myCover.market.marketId] !== undefined
                  ? `Covered — floor at ${fmtUsd(
                      -margin + myCover.tokens - paidPremium[myCover.market.marketId],
                      2,
                    )}`
                  : myCover
                    ? `Covered — ${fmtUsd(myCover.tokens, 2)} payout at expiry`
                    : `Covered — floor at ${fmtUsd(floor, 2)}`}
              </b>
              <span className="muted small">
                {myCover ? `${myCover.tokens.toFixed(2)} tokens · ` : ""}
                expires in {fmtCountdown(myCover?.market.endTs ?? selected.endTs, now)}
              </span>
              {buy.status === "done" && buy.sig && (
                <a href={SOLSCAN(buy.sig)} target="_blank" rel="noreferrer">
                  {buy.sig.slice(0, 8)}… on Solscan ↗
                </a>
              )}
            </div>
          )}
          {buy.status === "error" && <p className="note warn">{buy.msg}</p>}

          {ruleCard}

          <p className="fine">
            {selected.rule === "touch-below" || selected.rule === "touch-above"
              ? "This market settles on the touch rule: it pays if SOL reached the strike in any minute of the window, so an intraday liquidation is covered even if the price closes back above it."
              : `The cover pays only if SOL ends ${side === "long" ? "below" : "above"} ${fmtPrice(
                  selected.strike,
                )} at expiry. An intraday touch that liquidates you is not covered by this market — that is the case the touch rule was built for.`}{" "}
            <a href={`${REPO_URL}/blob/main/docs/limits.md`}>Limits ↗</a>
          </p>
        </>
      ) : (
        !loading &&
        marketsCount > 0 &&
        liq > 0 && (
          <p className="note warn">No live strike covers a liquidation at {fmtPrice(liq)} ({side}).</p>
        )
      )}
    </div>
  );
}
