/**
 * The live cover-market catalogue, as read from chain.
 */
import { fmtCountdown, fmtPrice } from "../lib/cover";
import type { LiveMarket } from "../lib/markets";
import { cleanMarketName } from "../lib/cover";
import { BUILDER, REPO_URL } from "../lib/constants";

export function MarketsTable({
  markets,
  selectedId,
  onCover,
  now,
}: {
  markets: LiveMarket[];
  selectedId: number | null;
  onCover: (marketId: number) => void;
  now: number;
}) {
  return (
    <section className="card">
      <div className="chart-head">
        <h2>Live cover markets</h2>
        <span className="muted small">
          opened and settled on-chain by{" "}
          <a href={`${REPO_URL}/blob/main/bot/resolve-markets.cjs`} target="_blank" rel="noreferrer">
            the keeper
          </a>{" "}
          · builder {BUILDER.toBase58().slice(0, 4)}…{BUILDER.toBase58().slice(-4)}
        </span>
      </div>
      <div className="table">
        <div className="tr th">
          <span>Market</span>
          <span>Strike</span>
          <span>YES</span>
          <span>NO</span>
          <span>Expires</span>
          <span />
        </div>
        {markets.map((m) => (
          <div className={`tr ${selectedId === m.marketId ? "sel" : ""}`} key={m.marketId}>
            <span className="name">
              {cleanMarketName(m.name)}
              {m.marketId === selectedId ? "" : ""}
            </span>
            <span className="mono">{fmtPrice(m.strike)}</span>
            <span className="mono">{(m.state.price * 100).toFixed(1)}%</span>
            <span className="mono">{((1 - m.state.price) * 100).toFixed(1)}%</span>
            <span className="mono">{fmtCountdown(m.endTs, now)}</span>
            <span>
              <button className="mini" onClick={() => onCover(m.marketId)}>
                Cover
              </button>
            </span>
          </div>
        ))}
        {markets.length === 0 && <div className="tr empty">No live markets.</div>}
      </div>
    </section>
  );
}
