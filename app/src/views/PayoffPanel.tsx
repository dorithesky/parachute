/**
 * At expiry: PnL of the perp plus the cover, minus the premium.
 */
import { fmtUsd, type CoverOption, type Position } from "../lib/cover";
import { PayoffChart } from "../components/PayoffChart";

export function PayoffPanel({
  series,
  selected,
  liq,
  entry,
  margin,
  floor,
}: {
  series: { price: number; naked: number; covered: number }[];
  selected: CoverOption;
  liq: number;
  entry: number;
  margin: number;
  floor: number;
}) {
  if (series.length === 0) return null;
  return (
    <section className="card chart-card">
      <div className="chart-head">
        <h2>At expiry</h2>
        <div className="legend">
          <span className="l bad">no cover</span>
          <span className="l good">with cover</span>
        </div>
      </div>
      <PayoffChart series={series} strike={selected.strike} liq={liq} entry={entry} />
      <p className="muted small">
        PnL of the perp plus the cover, minus the premium. Without a cover the line drops to −
        {fmtUsd(margin, 0)} and stops; with it, it stops at {fmtUsd(floor, 2)}.
      </p>
    </section>
  );
}

export type { Position };
