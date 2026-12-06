/**
 * Payoff — the same position, the same cover, two settlement rules.
 *
 * Expiry: the position's PnL at the closing price, plus the cover if the close
 * is past the strike. Touch: the same PnL, plus the cover if any minute in the
 * window reached the strike. The hatched band is the place where the position is
 * liquidated and an expiry cover pays nothing — the Dec 4 gap that the touch
 * rule closes.
 *
 * Three things it can do with a hand: scrub the curve for the exact numbers at
 * any price, drag the green strike line to switch markets (the curve morphs over
 * 0.3s), and switch Expiry↔Touch, which lifts the dotted "if it dipped" ceiling.
 */
import { useMemo, useRef, useState } from "react";
import { fmtPrice, fmtUsd, perpPnl, type CoverOption, type Position, type Side } from "../lib/cover";
import { useTween } from "../lib/useTween";

interface Point {
  price: number;
  naked: number;
  covered: number;
}

export function Payoff({
  position,
  selected,
  entry,
  liq,
  margin,
  floor,
  side,
  model,
  strikes,
  onStrike,
}: {
  position: Position;
  selected: CoverOption;
  entry: number;
  liq: number;
  margin: number;
  floor: number;
  side: Side;
  model: { touchProb: number; terminalProb: number } | null;
  /** Strikes the current expiry tab can switch to (drag targets). */
  strikes: number[];
  onStrike: (strike: number) => void;
}) {
  const marketIsTouch = selected.rule === "touch-below" || selected.rule === "touch-above";
  const [mode, setMode] = useState<"expiry" | "touch">(marketIsTouch ? "touch" : "expiry");
  const [hover, setHover] = useState<number | null>(null);
  const [dragStrike, setDragStrike] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const W = 720;
  const H = 280;
  const pad = { l: 56, r: 18, t: 20, b: 54 };

  // The curve moves between covers instead of teleporting: strike, payout,
  // premium and the touch ceiling are tweened together (300ms).
  const shown = useTween(
    {
      strike: selected.strike,
      payout: selected.payout,
      premium: selected.premium,
      blend: mode === "touch" ? 1 : 0,
    },
    300,
  );

  const geom = useMemo(() => {
    if (!(entry > 0) || !(liq > 0)) return null;
    const low = Math.min(liq, entry, shown.strike) * 0.94;
    const high = Math.max(liq, entry, shown.strike) * 1.06;
    const rows: (Point & { pay: number; liquidated: boolean })[] = [];
    const steps = 80;
    for (let i = 0; i <= steps; i++) {
      const price = low + ((high - low) * i) / steps;
      const liquidated = side === "long" ? price <= liq : price >= liq;
      const raw = perpPnl(position, price);
      const naked = liquidated ? -margin : raw;
      const past = side === "long" ? price < shown.strike : price > shown.strike;
      // Guaranteed payout past the strike; above it in touch mode the dotted
      // ceiling is the most the cover can pay if the window dipped (blend 0..1).
      const pay = past ? shown.payout : mode === "touch" ? shown.payout * shown.blend : 0;
      const covered = naked + pay - shown.premium;
      rows.push({ price, naked, covered, pay, liquidated });
    }
    const ys = rows.flatMap((r) => [r.naked, r.covered, 0]);
    const yMin = Math.min(...ys) * 1.06;
    const yMax = Math.max(...ys) * 1.08;
    const sx = (x: number) => pad.l + ((x - low) / (high - low)) * (W - pad.l - pad.r);
    const sy = (y: number) => pad.t + ((yMax - y) / (yMax - yMin)) * (H - pad.t - pad.b);
    const path = (key: "naked" | "covered") =>
      rows
        .map((r, i) => `${i === 0 ? "M" : "L"}${sx(r.price).toFixed(1)},${sy(r[key]).toFixed(1)}`)
        .join(" ");
    return {
      rows,
      low,
      high,
      yMin,
      yMax,
      sx,
      sy,
      pathNaked: path("naked"),
      pathCovered: path("covered"),
    };
  }, [entry, liq, margin, side, position, shown.strike, shown.payout, shown.premium, shown.blend, mode]);

  if (!geom) return null;
  const { rows, sx, sy, pathNaked, pathCovered, low, high, yMin, yMax } = geom;
  const strikeX = Math.min(W - pad.r, Math.max(pad.l, sx(shown.strike)));

  // --- axes ---------------------------------------------------------------
  const yTicks = niceTicks(yMin, yMax, 5);
  const xTicks = niceTicks(low, high, 5);
  const bandLo = Math.min(shown.strike, liq);
  const bandHi = Math.max(shown.strike, liq);
  const bandW = Math.max(1.5, sx(bandHi) - sx(bandLo));
  const at = hover !== null ? rows[Math.min(rows.length - 1, Math.max(0, hover))] : rows[Math.round(rows.length / 2)];
  const hovered = hover !== null ? rows[Math.min(rows.length - 1, Math.max(0, hover))] : null;

  const xToIndex = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return 0;
    const box = svg.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * W;
    const t = (x - pad.l) / (W - pad.l - pad.r);
    return Math.min(rows.length - 1, Math.max(0, Math.round(t * (rows.length - 1))));
  };
  const xToPrice = (clientX: number) => rows[xToIndex(clientX)]?.price ?? shown.strike;

  // Dragging the strike: the nearest strike the tab actually sells wins.
  const dragMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (!dragStrike) return;
    const price = xToPrice(e.clientX);
    if (strikes.length === 0) return;
    let best = strikes[0];
    for (const s of strikes) if (Math.abs(s - price) < Math.abs(best - price)) best = s;
    if (Math.abs(best - selected.strike) > 0.001) onStrike(best);
  };

  return (
    <section className="card chart-card" data-tour="payoff">
      <div className="chart-head">
        <h2>Payoff</h2>
        <BitToggle
          a="Expiry"
          b="Touch"
          aOn={mode === "expiry"}
          onA={() => setMode("expiry")}
          onB={() => setMode("touch")}
        />
      </div>
      <div className="payoff-wrap">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="chart"
          data-strikes={strikes.length}
          data-drag={dragStrike ? "1" : "0"}
          role="img"
          aria-label={`Payoff with ${mode === "touch" ? "a touch" : "an expiry"} cover`}
          onPointerMove={(e) => {
            if (dragStrike) return;
            setHover(xToIndex(e.clientX));
          }}
          onPointerLeave={() => {
            if (!dragStrike) setHover(null);
          }}
        >
          <defs>
            <pattern id="hatch" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="7" stroke="#f97362" strokeWidth="2" strokeOpacity="0.35" />
            </pattern>
            <linearGradient id="cov2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7cf7c4" stopOpacity={0.26 * shown.blend + 0.04} />
              <stop offset="100%" stopColor="#7cf7c4" stopOpacity="0" />
            </linearGradient>
          </defs>

          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} stroke="#1b2231" />
              <text x={pad.l - 8} y={sy(v) + 4} textAnchor="end" className="payoff-axis">
                {fmtUsd(v)}
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <g key={`x${v}`}>
              <line x1={sx(v)} x2={sx(v)} y1={pad.t} y2={H - pad.b} stroke="#131a26" />
              <text x={sx(v)} y={H - pad.b + 18} textAnchor="middle" className="payoff-axis">
                {fmtPrice(v)}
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
          <text
            x={sx(bandLo) + 5}
            y={pad.t + 12}
            className="payoff-axis"
            fill={mode === "touch" ? "#7cf7c4" : "#f97362"}
          >
            {mode === "touch" ? "touch happens here — pays" : "liquidated, cover pays $0"}
          </text>

          <path d={`${pathCovered} L${sx(high)},${sy(0)} L${sx(low)},${sy(0)} Z`} fill="url(#cov2)" />
          <path d={pathNaked} stroke="#f97362" strokeWidth="2.1" fill="none" strokeLinejoin="round" />
          <path d={pathCovered} stroke="#7cf7c4" strokeWidth="2.5" fill="none" strokeLinejoin="round" />

          {/* liquidation / entry markers */}
          {[
            { x: liq, label: `liq ${fmtPrice(liq)}`, color: "#f97362" },
            { x: entry, label: `entry ${fmtPrice(entry)}`, color: "#64748b" },
          ]
            .filter((m) => m.x >= low && m.x <= high)
            .map((m, i) => (
              <g key={m.label} pointerEvents="none">
                <line
                  x1={sx(m.x)}
                  x2={sx(m.x)}
                  y1={pad.t}
                  y2={H - pad.b}
                  stroke={m.color}
                  strokeOpacity=".45"
                  strokeDasharray="3 3"
                />
                <text
                  x={sx(m.x)}
                  y={H - pad.b + 38 + (i % 2) * 0}
                  textAnchor="middle"
                  className="payoff-axis"
                  fill={m.color}
                >
                  {m.label}
                </text>
              </g>
            ))}

          {/* the strike: a line you can take hold of */}
          <line
            x1={strikeX}
            x2={strikeX}
            y1={pad.t}
            y2={H - pad.b}
            stroke="#7cf7c4"
            strokeOpacity=".8"
            strokeDasharray={dragStrike ? "0" : "4 3"}
          />
          <text x={strikeX} y={pad.t - 6} textAnchor="middle" className="payoff-axis" fill="#7cf7c4">
            strike {fmtPrice(shown.strike)}
          </text>
          <rect
            className="strike-grip"
            x={strikeX - 9}
            y={pad.t}
            width={18}
            height={H - pad.t - pad.b}
            fill="transparent"
            role={strikes.length > 1 ? "slider" : undefined}
            tabIndex={strikes.length > 1 ? 0 : undefined}
            aria-label={strikes.length > 1 ? "Cover strike" : undefined}
            aria-valuetext={fmtPrice(selected.strike)}
            onPointerDown={(e) => {
              if (strikes.length < 2) return;
              e.preventDefault();
              (e.currentTarget as SVGRectElement).setPointerCapture(e.pointerId);
              setDragStrike(true);
              setHover(null);
            }}
            onPointerMove={dragMove}
            onPointerUp={(e) => {
              setDragStrike(false);
              try {
                (e.currentTarget as SVGRectElement).releasePointerCapture(e.pointerId);
              } catch {
                /* released */
              }
            }}
            onPointerCancel={() => setDragStrike(false)}
            onKeyDown={(e) => {
              if (strikes.length < 2) return;
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                const i = strikes.indexOf(selected.strike);
                const next = strikes[Math.min(strikes.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))];
                if (next !== undefined && next !== selected.strike) onStrike(next);
              }
            }}
          >
            <title>Drag to choose the strike</title>
          </rect>

          {hovered && (
            <g pointerEvents="none">
              <line
                x1={sx(hovered.price)}
                x2={sx(hovered.price)}
                y1={pad.t}
                y2={H - pad.b}
                stroke="#8b98ab"
                strokeOpacity=".7"
              />
              <circle cx={sx(hovered.price)} cy={sy(hovered.naked)} r="3.4" fill="#f97362" />
              <circle cx={sx(hovered.price)} cy={sy(hovered.covered)} r="3.8" fill="#7cf7c4" />
            </g>
          )}
        </svg>

        {/* A fixed readout, not a tooltip that follows the pointer away. */}
        <div className="payoff-chip" aria-live="off">
          <b>
            {mode === "touch" ? "low" : "close"} {fmtPrice(at.price)}
          </b>
          <span className="neg">no cover {fmtUsd(at.naked, 2)}</span>
          <br />
          <span className="pos">with cover {fmtUsd(at.covered, 2)}</span>
          <br />
          <span className="muted">
            {at.pay > 0.01 ? `cover pays ${fmtUsd(at.pay, 2)}` : at.liquidated ? "liquidated" : "cover pays $0"}
          </span>
        </div>
      </div>

      <div className="payoff-notes">
        <span className="muted">
          {mode === "touch"
            ? "Touch: pays if SOL reached the strike in any minute — the dotted part above the strike is that conditional, not a promise at the close."
            : "Expiry: pays only if SOL is past the strike at the close. Drag the strike line to compare markets; scrub anywhere for the numbers."}
        </span>
        {model && (
          <span className="muted">
            model: touch {(model.touchProb * 100).toFixed(0)}% · closing{" "}
            {(model.terminalProb * 100).toFixed(0)}% · market: {selected.side === "no" ? "NO" : "YES"}{" "}
            {(Math.min(selected.priceBefore, 1 - selected.priceBefore) * 100).toFixed(0)}¢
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

/** 5 round ticks across [lo, hi]. */
function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  const start = Math.ceil(lo / step) * step;
  for (let v = start; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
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
