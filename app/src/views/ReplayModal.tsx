/**
 * The Dec 4 replay — the reason the product exists.
 *
 * Real 1-minute Coinbase candles, three real liquidation prices inside one
 * five-minute candle, and the two settlement rules side by side: what a
 * closing-price cover paid ($0) and what a touch cover would have paid.
 */
import { useEffect, useMemo, useState } from "react";
import { fmtPrice } from "../lib/cover";

interface ReplayLiquidation {
  price: number;
  side: "long" | "short";
  wallet: string;
  marginUsd: number | null;
  touchedAt: string | null;
  touchedPrice: number | null;
}

interface ReplayWindow {
  id: string;
  title: string;
  source: string;
  granularity: number;
  from: string;
  to: string;
  low: { price: number; at: string };
  high: { price: number; at: string };
  expiry: { at: string; price: number | null };
  expiryPrice: number | null;
  liquidations: ReplayLiquidation[];
  candles: { t: number; o: number; h: number; l: number; c: number }[];
}

const hhmm = (iso: string) => iso.slice(11, 16);

export function ReplayModal({ windowId, onClose }: { windowId: string; onClose: () => void }) {
  const [data, setData] = useState<ReplayWindow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showTouch, setShowTouch] = useState(false);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}replay.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`replay ${r.status}`))))
      .then((body) => {
        const w = body?.windows?.[windowId];
        if (!w) throw new Error(`no window ${windowId}`);
        setData(w);
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, [windowId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const geom = useMemo(() => {
    if (!data || data.candles.length === 0) return null;
    const W = 760;
    const H = 280;
    const pad = { l: 48, r: 14, t: 14, b: 26 };
    const prices = data.candles.flatMap((c) => [c.h, c.l]);
    const lo = Math.min(...prices) * 0.995;
    const hi = Math.max(...prices) * 1.005;
    const t0 = data.candles[0].t;
    const t1 = data.candles[data.candles.length - 1].t;
    const sx = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
    const sy = (p: number) => pad.t + ((hi - p) / (hi - lo)) * (H - pad.t - pad.b);
    const path = data.candles
      .map((c, i) => `${i === 0 ? "M" : "L"}${sx(c.t).toFixed(1)},${sy(c.c).toFixed(1)}`)
      .join(" ");
    return { W, H, pad, sx, sy, path, lo, hi, t0, t1 };
  }, [data]);

  const wick = useMemo(() => {
    if (!data) return null;
    const step = data.granularity * 1000;
    let best: { t: number; o: number; c: number; drop: number } | null = null;
    for (let i = 0; i < data.candles.length; i++) {
      const start = data.candles[i];
      const endT = start.t * 1000 + 5 * 60 * 1000; // the 5-minute window it opens
      const window = data.candles.filter((c) => c.t * 1000 >= start.t * 1000 && c.t * 1000 < endT);
      if (window.length === 0) continue;
      const low = Math.min(...window.map((c) => c.l));
      const drop = (start.o - low) / start.o;
      if (!best || drop > best.drop) best = { t: start.t, o: start.o, c: low, drop };
    }
    void step;
    return best;
  }, [data]);

  return (
    <div className="modal-back" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal replay" onClick={(e) => e.stopPropagation()}>
        <div className="chart-head">
          <h2>{data ? data.title : "Loading the tape…"}</h2>
          <button className="mini ghost" onClick={onClose}>
            Close (Esc)
          </button>
        </div>
        {err && <p className="note warn">replay unavailable ({err})</p>}
        {data && geom && wick && (
          <>
            <div className="replay-heads">
              <div>
                <span>Biggest 5-minute drop</span>
                <b className="bad">−{(wick.drop * 100).toFixed(1)}%</b>
              </div>
              <div>
                <span>Window low</span>
                <b>
                  {fmtPrice(data.low.price)} <em className="muted small">at {hhmm(data.low.at)}Z</em>
                </b>
              </div>
              <div>
                <span>Price at expiry</span>
                <b>
                  {data.expiry.price != null ? fmtPrice(data.expiry.price) : "—"}{" "}
                  <em className="muted small">at {hhmm(data.expiry.at)}Z</em>
                </b>
              </div>
              <div>
                <span>Liquidation prices inside</span>
                <b>{data.liquidations.filter((l) => l.touchedAt).length}</b>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${geom.W} ${geom.H}`}
              className="chart replay-chart"
              role="img"
              aria-label={`SOL price ${data.from} to ${data.to}`}
            >
              {[geom.lo, (geom.lo + geom.hi) / 2, geom.hi].map((p) => (
                <g key={p}>
                  <line
                    x1={geom.pad.l}
                    x2={geom.W - geom.pad.r}
                    y1={geom.sy(p)}
                    y2={geom.sy(p)}
                    stroke="#1b2231"
                  />
                  <text x={geom.pad.l - 6} y={geom.sy(p) + 3} textAnchor="end" className="axis">
                    ${p.toFixed(0)}
                  </text>
                </g>
              ))}
              {data.liquidations.map((l) => (
                <g key={`${l.wallet}-${l.price}`}>
                  <line
                    x1={geom.pad.l}
                    x2={geom.W - geom.pad.r}
                    y1={geom.sy(l.price)}
                    y2={geom.sy(l.price)}
                    stroke="#f97362"
                    strokeDasharray="4 4"
                  />
                  <text
                    x={geom.W - geom.pad.r - 4}
                    y={geom.sy(l.price) - 4}
                    textAnchor="end"
                    className="axis"
                    fill="#f97362"
                  >
                    liq {fmtPrice(l.price)} · {l.wallet}
                  </text>
                </g>
              ))}
              {data.expiry.price != null && (
                <line
                  x1={geom.sx(new Date(data.expiry.at).getTime() / 1000)}
                  x2={geom.sx(new Date(data.expiry.at).getTime() / 1000)}
                  y1={geom.pad.t}
                  y2={geom.H - geom.pad.b}
                  stroke="#8b98ab"
                  strokeDasharray="2 5"
                />
              )}
              <path d={geom.path} stroke="#38bdf8" strokeWidth="1.6" fill="none" />
              {data.liquidations
                .filter((l) => l.touchedAt)
                .map((l) => (
                  <circle
                    key={`dot-${l.price}`}
                    cx={geom.sx(new Date(l.touchedAt!).getTime() / 1000)}
                    cy={geom.sy(l.touchedPrice ?? l.price)}
                    r="3.5"
                    fill="#f97362"
                  />
                ))}
            </svg>

            <div className="seg replay-toggle" role="tablist" aria-label="Settlement rule">
              <button className={showTouch ? "" : "on"} onClick={() => setShowTouch(false)}>
                Expiry cover
              </button>
              <button className={showTouch ? "on" : ""} onClick={() => setShowTouch(true)}>
                Touch cover
              </button>
            </div>

            <div className="table replay-table">
              <div className="tr th">
                <span>Position</span>
                <span>Liquidation</span>
                <span>Price reached it</span>
                <span>Pays</span>
              </div>
              {data.liquidations.map((l) => {
                const touched = Boolean(l.touchedAt);
                const pays = showTouch ? touched : false;
                return (
                  <div className="tr" key={`${l.wallet}-row`}>
                    <span className="name">
                      {l.wallet} {l.side}
                      {l.marginUsd ? ` · ${fmtPrice(l.marginUsd)} margin` : ""}
                    </span>
                    <span className="mono">{fmtPrice(l.price)}</span>
                    <span className="mono">
                      {touched ? `${hhmm(l.touchedAt!)}Z · ${fmtPrice(l.touchedPrice ?? l.price)}` : "no"}
                    </span>
                    <span className={`mono ${pays ? "good" : "bad"}`}>
                      {pays ? "pays the margin" : "$0"}
                    </span>
                  </div>
                );
              })}
            </div>

            <p className="fine">
              {showTouch
                ? "Touch rule: the cover pays if SOL reached the strike in any minute between the market's creation and expiry. The keeper records min(low) and the minute it printed in the resolve transaction, and anyone can re-run the same Coinbase query."
                : "Closing-price rule: the cover pays only if SOL is past the strike at expiry. Every price on the left was touched, and the close was above all of them — so this rule paid nothing."}
            </p>
            <p className="muted small">
              Source: {data.source}, {data.granularity / 60}-minute candles, {data.from.slice(0, 16).replace("T", " ")} →{" "}
              {data.to.slice(0, 16).replace("T", " ")} UTC. Liquidation prices are the ones Jupiter
              Perps reported for these wallets on 2026-12-05T12:05Z.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
