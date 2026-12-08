/**
 * The cover: the ladder, the numbers that matter, and the one buy button.
 */
import type { ReactNode } from "react";
import {
  IMPACT_WARN_PP,
  coverWhen,
  fmtCountdown,
  fmtPrice,
  fmtUsd,
  maturityLabel,
  type CoverOption,
  type Side,
} from "../lib/cover";
import { useTween } from "../lib/useTween";
import type { Holding } from "../lib/markets";
import { REPO_URL, SOLSCAN } from "../lib/constants";
import { Ladder } from "../components/Ladder";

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
  whenLabel,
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
  groups: { key: string; label: string; days: number; endTs: number; options: CoverOption[] }[];
  activeKey: string | null;
  onPickMaturity: (k: string) => void;
  cards: CoverOption[];
  selected: CoverOption | null;
  /** The active expiry, formatted exactly as its tab is (header must match tab). */
  whenLabel?: string | null;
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
  // The four figures move to their new value instead of snapping when a
  // different strike is picked.
  const figs = useTween(
    {
      payout: selected?.payout ?? 0,
      premium: selected?.premium ?? 0,
      perMargin: (selected?.premiumOfMargin ?? 0) * 100,
      floor,
    },
    200,
  );
  return (
    <div className="card cover" data-tour="cover">
      <h2>
        Your cover{selected ? <span className="muted small"> · {whenLabel ?? coverWhen(selected)}</span> : null}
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

          <div className="figs">
            <div>
              <span>{selected.touch ? "Payout on a touch" : "Payout if liquidated"}</span>
              <b className="good">{fmtUsd(figs.payout, 2)}</b>
            </div>
            <div>
              <span>You pay</span>
              <b>{fmtUsd(figs.premium, 2)}</b>
            </div>
            <div>
              <span>Per $ of margin</span>
              <b>{figs.perMargin.toFixed(1)}¢</b>
            </div>
            <div>
              <span>Loss floor with cover</span>
              <b className={floor > -margin ? "good" : ""}>{fmtUsd(figs.floor, 2)}</b>
            </div>
          </div>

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
            {selected.touch
              ? `Settles on the touch rule: if SOL touches ${fmtPrice(
                  selected.strike,
                )} or ${selected.barrier} at any minute before expiry, the ${
                  selected.side.toUpperCase()
                } token pays $1 per token.`
              : `Settles at expiry: pays only if SOL ends ${selected.barrier} ${fmtPrice(
                  selected.strike,
                )}.`}{" "}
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
