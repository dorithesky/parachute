/**
 * The crash replay — the reason the product exists.
 *
 * Real 1-minute / 5-minute Coinbase candles, the liquidation prices that sat
 * inside the move, and the two settlement rules side by side: what a
 * closing-price cover paid ($0) and what a touch cover would have paid.
 *
 * R1 and R2 carry real wallets. R3–R5 are labelled examples and say so.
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
  expiryPays?: boolean;
  touchPays?: boolean;
  real?: boolean;
}

interface ReplayWindow {
  key: string;
  id: string;
  title: string;
  note: string;
  source: string;
  sourceUrl?: string;
  granularity: number;
  from: string;
  to: string;
  low: { price: number; at: string };
  high: { price: number; at: string };
  expiry: { at: string; price: number | null };
  liquidations: ReplayLiquidation[];
  candles: { t: number; o: number; h: number; l: number; c: number }[];
}

const hhmm = (iso: string) => iso.slice(11, 16);

export function ReplayModal({ windowId, onClose }: { windowId: string; onClose: () => void }) {
  const [windows, setWindows] = useState<ReplayWindow[]>([]);
  const [active, setActive] = useState<string>(windowId === "squeeze-1123" ? "R2" : "R1");
  const [err, setErr] = useState<string | null>(null);
  const [showTouch, setShowTouch] = useState(false);
  const [hover, setHover] = useState<{ t: number; o: number; h: number; l: number; c: number } | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}crash.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`crash.json ${r.status}`))))
      .then((body) => {
        const list: ReplayWindow[] = body?.windows ?? [];
        if (list.length === 0) throw new Error("crash.json has no windows");
        setWindows(list);
        const wanted = list.find((w) => w.id === windowId || w.key === active);
        if (wanted) setActive(wanted.key);
      })
      .catch((e) => setErr(String(e.message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const data = windows.find((w) => w.key === active) ?? null;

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
    const step = data.granularity;
    // The biggest five-minute move, in either direction (a squeeze matters as
    // much as a wick), measured open-to-extreme inside the window that opens on
    // each candle.
    let best: { t: number; move: number } | null = null;
    for (let i = 0; i < data.candles.length; i++) {
      const start = data.candles[i];
      const window = data.candles.filter((c) => c.t >= start.t && c.t < start.t + 5 * step);
      if (window.length === 0) continue;
      const low = Math.min(...window.map((c) => c.l));
      const high = Math.max(...window.map((c) => c.h));
      const down = (start.o - low) / start.o;
      const up = (high - start.o) / start.o;
      const move = Math.abs(down) >= Math.abs(up) ? -down : up;
      if (!best || Math.abs(move) > Math.abs(best.move)) best = { t: start.t, move };
    }
    return best;
  }, [data]);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!geom || !data) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * geom.W;
    const tFrac = (x - geom.pad.l) / (geom.W - geom.pad.l - geom.pad.r);
    const t = geom.t0 + tFrac * (geom.t1 - geom.t0);
    let nearest = data.candles[0];
    for (const c of data.candles) {
      if (Math.abs(c.t - t) < Math.abs(nearest.t - t)) nearest = c;
    }
    setHover(nearest);
  };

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

        {windows.length > 0 && (
          <div className="seg replay-toggle" role="tablist" aria-label="Crash window">
            {windows.map((w) => (
              <button
                key={w.key}
                role="tab"
                aria-selected={w.key === active}
                className={w.key === active ? "on" : ""}
                onClick={() => {
                  setActive(w.key);
                  setHover(null);
                }}
              >
                {w.key}
              </button>
            ))}
          </div>
        )}

        {data && geom && wick && (
          <>
            <div className="replay-heads">
              <div>
                <span>Biggest 5-minute move</span>
                <b className={wick.move < 0 ? "bad" : "good"}>
                  {wick.move < 0 ? "−" : "+"}
                  {(Math.abs(wick.move) * 100).toFixed(1)}%
                </b>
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
                <b>{(data.liquidations ?? []).filter((l) => l.touchedAt).length}</b>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${geom.W} ${geom.H}`}
              className="chart replay-chart"
              role="img"
              aria-label={`SOL price ${data.from} to ${data.to}`}
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
            >
              {[geom.lo, (geom.lo + geom.hi) / 2, geom.hi].map((p) => (
                <g key={p}>
                  <line x1={geom.pad.l} x2={geom.W - geom.pad.r} y1={geom.sy(p)} y2={geom.sy(p)} stroke="#1b2231" />
                  <text x={geom.pad.l - 6} y={geom.sy(p) + 3} textAnchor="end" className="axis">
                    ${p.toFixed(0)}
                  </text>
                </g>
              ))}
              {(data.liquidations ?? []).map((l) => (
                <g key={`${l.wallet}-${l.price}`}>
                  <line
                    x1={geom.pad.l}
                    x2={geom.W - geom.pad.r}
                    y1={geom.sy(l.price)}
                    y2={geom.sy(l.price)}
                    stroke="#f97362"
                    strokeDasharray="4 4"
                  >
                    <title>
                      {`${l.side} liq ${fmtPrice(l.price)} · ${l.wallet}${l.marginUsd ? ` · ${fmtPrice(l.marginUsd)} margin` : ""}${l.touchedAt ? ` · reached ${hhmm(l.touchedAt)}Z at ${fmtPrice(l.touchedPrice ?? l.price)}` : " · not reached"}`}
                    </title>
                  </line>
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
              <line
                x1={geom.sx(new Date(data.expiry.at).getTime() / 1000)}
                x2={geom.sx(new Date(data.expiry.at).getTime() / 1000)}
                y1={geom.pad.t}
                y2={geom.H - geom.pad.b}
                stroke="#8b98ab"
                strokeDasharray="2 5"
              />
              <path d={geom.path} stroke="#38bdf8" strokeWidth="1.6" fill="none" />
              {(data.liquidations ?? [])
                .filter((l) => l.touchedAt)
                .map((l) => (
                  <circle
                    key={`dot-${l.price}`}
                    cx={geom.sx(new Date(l.touchedAt!).getTime() / 1000)}
                    cy={geom.sy(l.touchedPrice ?? l.price)}
                    r="3.5"
                    fill="#f97362"
                  >
                    <title>{`${l.wallet} ${l.side} reached ${fmtPrice(l.touchedPrice ?? l.price)} at ${l.touchedAt}`}</title>
                  </circle>
                ))}
              {hover && (
                <g pointerEvents="none">
                  <line
                    x1={geom.sx(hover.t)}
                    x2={geom.sx(hover.t)}
                    y1={geom.pad.t}
                    y2={geom.H - geom.pad.b}
                    stroke="#8b98ab"
                    strokeOpacity=".8"
                  />
                  <g transform={`translate(${Math.min(geom.sx(hover.t) + 8, geom.W - 168)},${geom.pad.t + 8})`}>
                    <rect width="160" height="58" rx="6" fill="#0d1320" stroke="#253044" />
                    <text x="8" y="16" className="axis" fill="#cbd5e1">
                      {new Date(hover.t * 1000).toISOString().slice(5, 16).replace("T", " ")}Z
                    </text>
                    <text x="8" y="32" className="axis" fill="#38bdf8">
                      O {hover.o.toFixed(2)} H {hover.h.toFixed(2)}
                    </text>
                    <text x="8" y="48" className="axis" fill="#38bdf8">
                      L {hover.l.toFixed(2)} C {hover.c.toFixed(2)}
                    </text>
                  </g>
                </g>
              )}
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
              {(data.liquidations ?? []).map((l) => {
                const touched = Boolean(l.touchedAt);
                const pays = showTouch ? touched : Boolean(l.expiryPays);
                return (
                  <div className="tr" key={`${l.wallet}-row`}>
                    <span className="name">
                      {l.wallet} {l.side}
                      {l.marginUsd ? ` · ${fmtPrice(l.marginUsd)} margin` : ""}
                      {l.real === false ? " · example" : ""}
                    </span>
                    <span className="mono">{fmtPrice(l.price)}</span>
                    <span className="mono">
                      {touched ? `${hhmm(l.touchedAt!)}Z · ${fmtPrice(l.touchedPrice ?? l.price)}` : "no"}
                    </span>
                    <span className={`mono ${pays ? "good" : "bad"}`}>{pays ? "pays" : "$0"}</span>
                  </div>
                );
              })}
            </div>

            <p className="fine">
              {showTouch
                ? "Touch rule: the cover pays if SOL reached the strike in any minute between the market's creation and expiry. The keeper records min(low) and the minute it printed in the resolve transaction, and anyone can re-run the same Coinbase query."
                : "Closing-price rule: the cover pays only if SOL is past the strike at expiry. Every price on the left was touched, and the close was above all of them — so this rule paid nothing."}
            </p>
            {data.note && <p className="muted small">{data.note}</p>}
            <p className="muted small">
              Source: {data.source}, {data.granularity / 60}-minute candles, {data.from.slice(0, 16).replace("T", " ")} →{" "}
              {data.to.slice(0, 16).replace("T", " ")} UTC.
              {data.sourceUrl && (
                <>
                  {" "}
                  <a href={data.sourceUrl} target="_blank" rel="noreferrer">
                    raw candles ↗
                  </a>
                </>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
