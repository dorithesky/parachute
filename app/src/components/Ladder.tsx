import type { CoverOption, Side } from "../lib/cover";
import { fmtCountdown, fmtExpiry, fmtPrice, fmtUsd, payoffPhrase } from "../lib/cover";

const SHAPE_LABEL: Record<string, string> = {
  tight: "at your liquidation",
  standard: "small gap",
  wide: "cheapest, bigger gap",
  over: "above spot",
};

export function Ladder({
  groups,
  activeKey,
  onPickMaturity,
  cards,
  selectedId,
  onPick,
  side,
  now,
}: {
  groups: { key: string; label: string; days: number; endTs: number; options: CoverOption[] }[];
  activeKey: string | null;
  onPickMaturity: (key: string) => void;
  cards: CoverOption[];
  selectedId: number | null;
  onPick: (marketId: number) => void;
  side: Side;
  now: number;
}) {
  if (groups.length === 0) return null;
  return (
    <div className="ladder" data-side={side}>
      <div className="maturity-row" role="tablist" aria-label="Cover expiry">
        {groups.map((g) => (
          <button
            key={g.key}
            role="tab"
            aria-selected={g.key === activeKey}
            className={`mat ${g.key === activeKey ? "on" : ""}`}
            onClick={() => onPickMaturity(g.key)}
          >
            <b>{g.label}</b>
            {/* Two markets both called "24h" were day+hour apart; the clock time
                makes every tab a different choice. */}
            <span>
              {fmtExpiry(g.endTs)} · {g.options.length} strike{g.options.length > 1 ? "s" : ""}
            </span>
          </button>
        ))}
      </div>

      <div className="cards">
        {cards.map((o) => {
          const gapAbs = Math.abs(o.gapPct);
          const selected = o.marketId === selectedId;
          return (
            <button
              key={o.marketId}
              className={`opt ${selected ? "sel" : ""} ${o.capped ? "capped" : ""}`}
              onClick={() => onPick(o.marketId)}
              aria-pressed={selected}
            >
              <div className="opt-head">
                {/* The decisive difference between two cards is the strike, not
                    the shape name both of them shared. */}
                <span className="opt-title">Cover at {fmtPrice(o.strike)}</span>
                <span className={`shape ${o.shape}`}>
                  {o.coversLiquidation ? SHAPE_LABEL[o.shape] : "gap cover"}
                  {gapAbs >= 0.15 && gapAbs < 60 ? ` · ${o.gapPct > 0 ? "+" : ""}${o.gapPct.toFixed(1)}% vs liq` : ""}
                </span>
              </div>
              <div className="opt-premium">
                {fmtUsd(o.premium, 2)}
                <span className="unit">/ {fmtUsd(o.payout, 0)} cover</span>
              </div>
              <div className="opt-meta">
                <span>{(o.efficiency * 100).toFixed(1)}¢ per $1</span>
                <span>ends in {fmtCountdown(o.endTs, now)}</span>
              </div>
              <div className="opt-meta">
                <span>
                  {o.side.toUpperCase()} ·{" "}
                  {o.touch
                    ? `touch ${fmtPrice(o.strike)} or ${o.barrier}`
                    : `ends ${o.barrier} ${fmtPrice(o.strike)}`}
                </span>
                <span className={gapAbs < 1.5 ? "ok" : ""}>
                  {gapAbs < 0.15 ? "at your liq" : `${o.gapPct > 0 ? "+" : ""}${o.gapPct.toFixed(1)}%`}
                </span>
              </div>
              {o.capped && <div className="opt-warn">depth cap — partial cover</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
