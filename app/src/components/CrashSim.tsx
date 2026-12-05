import { useEffect, useMemo, useState } from "react";
import { fmtPrice, fmtUsd } from "../lib/cover";

export interface CrashData {
  source: string;
  pair: string;
  granularity: number;
  from: string;
  to: string;
  candles: { t: number; o: number; h: number; l: number; c: number }[];
  scenario: {
    side: "long";
    entry: number;
    size: number;
    leverage: number;
    liquidatedAt: { t: number; price: number } | null;
    nakedLoss: number;
    dailyPremiumPct: number;
    coveredLoss: number;
    covers: number;
    note: string;
  };
}

/**
 * Replays the 4–5 Dec 2026 SOL crash (Coinbase hourly candles) against a 10x
 * long, and against the same position with a rolling daily cover. The premium
 * is a MODEL (5¢ per $1 of margin, the app's short-dated quote that day) — the
 * label says so, and the price line is real market data.
 */
export function CrashSim({ onOpenReplay }: { onOpenReplay?: () => void }) {
  const [data, setData] = useState<CrashData | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}sol-crash.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`crash ${r.status}`))))
      .then(setData)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  const geom = useMemo(() => {
    if (!data || data.candles.length === 0) return null;
    const W = 720;
    const H = 240;
    const pad = { l: 44, r: 12, t: 12, b: 24 };
    const ys = data.candles.map((c) => c.c);
    const lo = Math.min(...ys) * 0.985;
    const hi = Math.max(...ys) * 1.01;
    const t0 = data.candles[0].t;
    const t1 = data.candles[data.candles.length - 1].t;
    const sx = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
    const sy = (p: number) => pad.t + ((hi - p) / (hi - lo)) * (H - pad.t - pad.b);
    const path = data.candles.map((c, i) => `${i === 0 ? "M" : "L"}${sx(c.t).toFixed(1)},${sy(c.c).toFixed(1)}`).join(" ");
    return { W, H, pad, sx, sy, path, lo, hi };
  }, [data]);

  return (
    <section className="card crash">
      <div className="chart-head">
        <h2>What Dec 4–5 did to a 10x long</h2>
        <span className="muted small">real SOL/USD candles · cover cost is a model</span>
      </div>
      {onOpenReplay && (
        <button className="mini replay-open" onClick={onOpenReplay}>
          Open the 1-minute replay · three liquidation prices inside one candle →
        </button>
      )}
      {err && <p className="muted small">simulator unavailable ({err})</p>}
      {!err && !data && <p className="muted small">loading candles…</p>}
      {data && geom && (
        <>
          <svg viewBox={`0 0 ${geom.W} ${geom.H}`} className="chart" role="img" aria-label="SOL price, Dec 4-5">
            {[geom.lo, (geom.lo + geom.hi) / 2, geom.hi].map((p) => (
              <g key={p}>
                <line x1={geom.pad.l} x2={geom.W - geom.pad.r} y1={geom.sy(p)} y2={geom.sy(p)} stroke="#1b2231" />
                <text x={geom.pad.l - 6} y={geom.sy(p) + 3} textAnchor="end" className="axis">
                  ${p.toFixed(0)}
                </text>
              </g>
            ))}
            {data.scenario.liquidatedAt && (
              <g>
                <line
                  x1={geom.pad.l}
                  x2={geom.W - geom.pad.r}
                  y1={geom.sy(data.scenario.liquidatedAt.price)}
                  y2={geom.sy(data.scenario.liquidatedAt.price)}
                  stroke="#f97362"
                  strokeDasharray="4 4"
                />
                <text
                  x={geom.pad.l + 4}
                  y={geom.sy(data.scenario.liquidatedAt.price) - 5}
                  className="axis"
                  fill="#f97362"
                >
                  liquidated {fmtPrice(data.scenario.liquidatedAt.price)}
                </text>
              </g>
            )}
            <path d={geom.path} stroke="#38bdf8" strokeWidth="2" fill="none" />
          </svg>
          <div className="crash-figs">
            <div>
              <span>Entry</span>
              <b>{fmtPrice(data.scenario.entry)}</b>
            </div>
            <div>
              <span>Naked 10x long</span>
              <b className="bad">{fmtUsd(-data.scenario.nakedLoss, 2)}</b>
            </div>
            <div>
              <span>With rolling daily cover</span>
              <b className="good">{fmtUsd(-data.scenario.coveredLoss, 2)}</b>
            </div>
            <div>
              <span>Cover cost</span>
              <b>
                {(data.scenario.dailyPremiumPct * 100).toFixed(1)}¢/$1 · {data.scenario.covers} day
                {data.scenario.covers > 1 ? "s" : ""}
              </b>
            </div>
          </div>
          <p className="muted small">
            {data.source}: {data.pair}, {data.granularity / 60}-minute candles,{" "}
            {data.from.slice(0, 16).replace("T", " ")} → {data.to.slice(0, 16).replace("T", " ")} UTC.{" "}
            {data.scenario.note}
          </p>
        </>
      )}
    </section>
  );
}
