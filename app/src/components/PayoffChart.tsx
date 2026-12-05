import { useMemo } from "react";
import { fmtUsd, fmtPrice } from "../lib/cover";

interface Point {
  price: number;
  naked: number;
  covered: number;
}

export function PayoffChart({
  series,
  strike,
  liq,
  entry,
}: {
  series: Point[];
  strike: number;
  liq: number;
  entry: number;
}) {
  const W = 720;
  const H = 260;
  const pad = { l: 46, r: 14, t: 14, b: 26 };

  const { pathNaked, pathCovered, yMin, yMax, xMin, xMax, ticks } = useMemo(() => {
    const xs = series.map((p) => p.price);
    const ys = series.flatMap((p) => [p.naked, p.covered]);
    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    const yMin = Math.min(...ys, 0);
    const yMax = Math.max(...ys, 1);
    const sx = (x: number) => pad.l + ((x - xMin) / (xMax - xMin)) * (W - pad.l - pad.r);
    const sy = (y: number) => pad.t + ((yMax - y) / (yMax - yMin)) * (H - pad.t - pad.b);
    const path = (key: "naked" | "covered") =>
      series.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.price).toFixed(1)},${sy(p[key]).toFixed(1)}`).join(" ");
    const steps = 4;
    const ticks = Array.from({ length: steps + 1 }, (_, i) => {
      const v = yMin + ((yMax - yMin) * i) / steps;
      return { v, y: sy(v) };
    });
    return {
      pathNaked: path("naked"),
      pathCovered: path("covered"),
      yMin,
      yMax,
      xMin,
      xMax,
      ticks,
    };
  }, [series]);

  const sx = (x: number) => pad.l + ((x - xMin) / (xMax - xMin)) * (W - pad.l - pad.r);
  const sy = (y: number) => pad.t + ((yMax - y) / (yMax - yMin)) * (H - pad.t - pad.b);
  const zeroY = sy(0);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Payoff at expiry">
      <defs>
        <linearGradient id="cov" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#7cf7c4" stopOpacity=".28" />
          <stop offset="100%" stopColor="#7cf7c4" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={t.y} y2={t.y} stroke="#1b2231" strokeWidth="1" />
          <text x={pad.l - 6} y={t.y + 3} textAnchor="end" className="axis">
            {fmtUsd(t.v)}
          </text>
        </g>
      ))}
      <line x1={pad.l} x2={W - pad.r} y1={zeroY} y2={zeroY} stroke="#334155" strokeWidth="1" strokeDasharray="4 4" />

      <path d={`${pathCovered} L${sx(xMax)},${zeroY} L${sx(xMin)},${zeroY} Z`} fill="url(#cov)" />
      <path d={pathNaked} stroke="#f97362" strokeWidth="2.2" fill="none" strokeLinejoin="round" />
      <path d={pathCovered} stroke="#7cf7c4" strokeWidth="2.6" fill="none" strokeLinejoin="round" />

      {[
        { x: liq, label: `liq ${fmtPrice(liq)}`, color: "#f97362" },
        { x: strike, label: `strike ${fmtPrice(strike)}`, color: "#7cf7c4" },
        { x: entry, label: `entry ${fmtPrice(entry)}`, color: "#64748b" },
      ]
        .filter((m) => m.x >= xMin && m.x <= xMax)
        .map((m) => (
          <g key={m.label}>
            <line x1={sx(m.x)} x2={sx(m.x)} y1={pad.t} y2={H - pad.b} stroke={m.color} strokeOpacity=".5" strokeDasharray="3 3" />
            <text
              x={sx(m.x)}
              y={H - (Math.abs(sx(m.x) - sx(strike)) < 90 && m.label.startsWith("liq") ? 20 : 8)}
              textAnchor="middle"
              className="axis"
              fill={m.color}
            >
              {m.label}
            </text>
          </g>
        ))}
    </svg>
  );
}
