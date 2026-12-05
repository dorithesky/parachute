/**
 * 6 · Payoff — the same position, the same cover, two settlement rules.
 *
 * Expiry: the position's PnL at the closing price, plus the cover if the close
 * is past the strike. Touch: the same PnL, plus the cover if any minute in the
 * window reached the strike. The hatched band is the place where the position is
 * liquidated and an expiry cover pays nothing — the Dec 4 gap that the touch
 * rule closes.
 *
 * Hover anywhere on the chart for the exact numbers at that price.
 */
import { useMemo, useState } from "react";
import { fmtPrice, fmtUsd, type CoverOption, type Side } from "../lib/cover";

interface Point {
  price: number;
  naked: number;
  covered: number;
}

export function Payoff({
  series,
  selected,
  liq,
  entry,
  margin,
  floor,
  side,
  model,
}: {
  series: Point[];
  selected: CoverOption;
  liq: number;
  entry: number;
  margin: number;
  floor: number;
  side: Side;
  model: { touchProb: number; terminalProb: number } | null;
}) {
  const marketIsTouch = selected.rule === "touch-below" || selected.rule === "touch-above";
  const [mode, setMode] = useState<"expiry" | "touch">(marketIsTouch ? "touch" : "expiry");
  const [hover, setHover] = useState<number | null>(null);

  const W = 720;
  const H = 274;
  const pad = { l: 48, r: 16, t: 18, b: 50 };

  const geom = useMemo(() => {
    if (series.length === 0) return null;
    // In touch mode the x axis is the lowest price the window printed; the payout
    // depends on that path, not on the close.
    const xs = series.map((p) => p.price);
    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    const payout = (x: number) => {
      const past = side === "long" ? x < selected.strike : x > selected.strike;
      return past ? selected.payout : 0;
    };
    const rows = series.map((p) => {
      const liquidated = side === "long" ? p.price <= liq : p.price >= liq;
      const naked = liquidated ? -margin : p.naked;
      const pay = mode === "touch" ? payout(p.price) : payout(p.price);
      const covered = naked + pay - selected.premium;
      return { price: p.price, naked, covered, liquidated, pay };
    });
    const ys = rows.flatMap((r) => [r.naked, r.covered, 0]);
    const yMin = Math.min(...ys) * 1.08;
    const yMax = Math.max(...ys) * 1.12;
    const sx = (x: number) => pad.l + ((x - xMin) / (xMax - xMin)) * (W - pad.l - pad.r);
    const sy = (y: number) => pad.t + ((yMax - y) / (yMax - yMin)) * (H - pad.t - pad.b);
    const path = (key: "naked" | "covered") =>
      rows
        .map((r, i) => `${i === 0 ? "M" : "L"}${sx(r.price).toFixed(1)},${sy(r[key]).toFixed(1)}`)
        .join(" ");
    return { rows, xMin, xMax, yMin, yMax, sx, sy, pathNaked: path("naked"), pathCovered: path("covered") };
  }, [series, mode, liq, margin, selected, side]);

  if (!geom) return null;
  const { rows, sx, sy, pathNaked, pathCovered, xMin, xMax, yMin, yMax } = geom;

  // The band that matters: between the strike and the liquidation price.
  const bandLo = Math.min(selected.strike, liq);
  const bandHi = Math.max(selected.strike, liq);
  const bandW = Math.max(1.5, sx(bandHi) - sx(bandLo));
  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);
  const hovered = hover !== null ? rows[Math.min(rows.length - 1, Math.max(0, hover))] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    const t = (x - pad.l) / (W - pad.l - pad.r);
    const idx = Math.round(t * (rows.length - 1));
    setHover(Math.min(rows.length - 1, Math.max(0, idx)));
  };

  return (
    <section className="card chart-card" data-tour="payoff">
      <div className="chart-head">
        <h2>6 · Payoff</h2>
        <BitToggle
          a="Expiry"
          b="Touch"
          aOn={mode === "expiry"}
          onA={() => setMode("expiry")}
          onB={() => setMode("touch")}
        />
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart"
        role="img"
        aria-label={`Payoff with ${mode === "touch" ? "a touch" : "an expiry"} cover`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <pattern id="hatch" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#f97362" strokeWidth="2" strokeOpacity="0.35" />
          </pattern>
          <linearGradient id="cov2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7cf7c4" stopOpacity=".26" />
            <stop offset="100%" stopColor="#7cf7c4" stopOpacity="0" />
          </linearGradient>
        </defs>

        {yTicks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} stroke="#1b2231" />
            <text x={pad.l - 6} y={sy(v) + 3} textAnchor="end" className="axis">
              {fmtUsd(v)}
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={sy(0)} y2={sy(0)} stroke="#334155" strokeDasharray="4 4" />

        {/* Liquidated and unpaid under an expiry rule; paid under the touch rule. */}
        <rect
          x={sx(bandLo)}
          y={pad.t}
          width={bandW}
          height={H - pad.t - pad.b}
          fill={mode === "touch" ? "rgba(124,247,196,0.10)" : "url(#hatch)"}
        />
        <text x={sx(bandLo) + 4} y={pad.t + 10} className="axis" fill={mode === "touch" ? "#7cf7c4" : "#f97362"}>
          {mode === "touch" ? "touch happens here — pays" : "liquidated, cover pays $0"}
        </text>

        <path d={`${pathCovered} L${sx(xMax)},${sy(0)} L${sx(xMin)},${sy(0)} Z`} fill="url(#cov2)" />
        <path d={pathNaked} stroke="#f97362" strokeWidth="2.1" fill="none" strokeLinejoin="round" />
        <path d={pathCovered} stroke="#7cf7c4" strokeWidth="2.5" fill="none" strokeLinejoin="round" />

        {[
          { x: liq, label: `liq ${fmtPrice(liq)}`, color: "#f97362" },
          { x: selected.strike, label: `strike ${fmtPrice(selected.strike)}`, color: "#7cf7c4" },
          { x: entry, label: `entry ${fmtPrice(entry)}`, color: "#64748b" },
        ]
          .filter((m) => m.x >= xMin && m.x <= xMax)
          .map((m, i) => (
            <g key={m.label}>
              <line
                x1={sx(m.x)}
                x2={sx(m.x)}
                y1={pad.t}
                y2={H - pad.b}
                stroke={m.color}
                strokeOpacity=".45"
                strokeDasharray="3 3"
              />
              <text x={sx(m.x)} y={H - pad.b + 14 + (i % 2) * 12} textAnchor="middle" className="axis" fill={m.color}>
                {m.label}
              </text>
            </g>
          ))}

        {hovered && (
          <g pointerEvents="none">
            <line x1={sx(hovered.price)} x2={sx(hovered.price)} y1={pad.t} y2={H - pad.b} stroke="#8b98ab" strokeOpacity=".7" />
            <circle cx={sx(hovered.price)} cy={sy(hovered.naked)} r="3.4" fill="#f97362" />
            <circle cx={sx(hovered.price)} cy={sy(hovered.covered)} r="3.8" fill="#7cf7c4" />
            <g transform={`translate(${Math.min(sx(hovered.price) + 8, W - 190)},${pad.t + 22})`}>
              <rect width="182" height="76" rx="6" fill="#0d1320" stroke="#253044" />
              <text x="8" y="16" className="axis" fill="#cbd5e1">
                {mode === "touch" ? "lowest" : "close"} {fmtPrice(hovered.price)}
              </text>
              <text x="8" y="34" className="axis" fill="#f97362">
                no cover {fmtUsd(hovered.naked, 2)}
              </text>
              <text x="8" y="50" className="axis" fill="#7cf7c4">
                with cover {fmtUsd(hovered.covered, 2)}
              </text>
              <text x="8" y="66" className="axis" fill="#8b98ab">
                cover pays {fmtUsd(hovered.pay, 2)}
              </text>
            </g>
          </g>
        )}
      </svg>

      <div className="payoff-notes">
        <span className="muted small">
          {mode === "touch"
            ? "Touch: the cover pays if SOL reached the strike in any minute of the window — here the x axis is the lowest price the window printed."
            : "Expiry: the cover pays only if SOL is past the strike at the close — here the x axis is the closing price."}
        </span>
        {model && (
          <span className="muted small">
            model: touch {(model.touchProb * 100).toFixed(0)}% · closing price{" "}
            {(model.terminalProb * 100).toFixed(0)}% · market: {selected.side === "no" ? "NO" : "YES"}{" "}
            {(Math.min(selected.priceBefore, 1 - selected.priceBefore) * 100).toFixed(0)}¢ — a touch is
            worth about twice a close.
          </span>
        )}
      </div>
      <p className="muted small">
        With cover the loss floor is {fmtUsd(floor, 2)} instead of −{fmtUsd(margin, 0)}
        {marketIsTouch ? " · this market settles on the touch rule" : " · this market settles at expiry"}.
      </p>
    </section>
  );
}

function BitToggle({
  a,
  b,
  aOn,
  onA,
  onB,
}: {
  a: string;
  b: string;
  aOn: boolean;
  onA: () => void;
  onB: () => void;
}) {
  return (
    <div className="seg" role="tablist" aria-label="Settlement rule">
      <button role="tab" aria-selected={aOn} className={aOn ? "on" : ""} onClick={onA}>
        {a}
      </button>
      <button role="tab" aria-selected={!aOn} className={aOn ? "" : "on"} onClick={onB}>
        {b}
      </button>
    </div>
  );
}
