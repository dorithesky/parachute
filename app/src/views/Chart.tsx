/**
 * The terminal: 300 real candles, live ticks, and the three lines that matter —
 * where you entered, where you are liquidated, and where the cover pays.
 *
 * The liquidation line is also a handle. Drag it and the position's leverage,
 * margin and the cover premium follow: the liquidation price becomes something
 * you set with your hand, which is the whole idea of the product.
 *
 * Data: Coinbase Exchange SOL-USD (public, no key). 5-minute candles for 25
 * hours, then a 1-tick/second WebSocket feed that updates the newest candle. If
 * the socket cannot open the badge switches to "polling" and the last 1-minute
 * close is fetched every 8 seconds instead — a screen that says what it is doing.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { fetchCandles, subscribeTicks, type Candle, type FeedStatus } from "../lib/pricefeed";
import { fmtPrice } from "../lib/cover";

const BUCKET = 300; // 5-minute candles

export function Chart({
  liq,
  entry,
  strike,
  rule,
  side,
  onDragLiq,
}: {
  liq: number;
  entry: number;
  strike: number | null;
  rule: string;
  side: "long" | "short";
  /** When set, the liquidation line can be dragged; the price lands here. */
  onDragLiq?: (price: number) => void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastCandle = useRef<Candle | null>(null);
  const levels = useRef<{ liq: number; entry: number; strike: number | null }>({
    liq,
    entry,
    strike,
  });
  levels.current = { liq, entry, strike };
  const drag = useRef(false);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedStatus>("connecting");
  const [feedNote, setFeedNote] = useState<string>("");
  const [lastTick, setLastTick] = useState<{ price: number; at: number } | null>(null);
  const [gripY, setGripY] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  // --- data ---------------------------------------------------------------
  useEffect(() => {
    let stop = false;
    const t0 = performance.now();
    fetchCandles(BUCKET, 300)
      .then((cs) => {
        if (stop) return;
        setCandles(cs);
        setLoadMs(Math.round(performance.now() - t0));
      })
      .catch((e) => !stop && setError(String(e.message ?? e)));
    return () => {
      stop = true;
    };
  }, []);

  // --- chart lifecycle ----------------------------------------------------
  useEffect(() => {
    if (!host.current) return;
    const c = createChart(host.current, {
      // Not autoSize: the library's own ResizeObserver keeps firing after the
      // chart is removed on a page switch and throws "Object is disposed" as an
      // uncaught error. One observer we disconnect before remove() avoids it.
      autoSize: false,
      width: host.current.clientWidth || 600,
      height: host.current.clientHeight || 290,
      layout: {
        background: { color: "transparent" },
        textColor: "#8b98ab",
        fontSize: 12,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "#151c28" },
        horzLines: { color: "#151c28" },
      },
      rightPriceScale: { borderColor: "#1b2231", scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: "#1b2231", timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
      handleScale: { axisPressedMouseMove: false },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: "#38bdf8",
      downColor: "#f97362",
      borderVisible: false,
      wickUpColor: "#38bdf8",
      wickDownColor: "#f97362",
      priceLineVisible: true,
      lastValueVisible: true,
      // The three levels must be on screen in the default view. The candles
      // alone autoscale to their own high/low, which put a liquidation $5 away
      // outside the axis while the legend still named it — the product's one
      // sentence was false on its own first screen.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        let base: { minValue: number; maxValue: number } | null = null;
        try {
          base = original()?.priceRange ?? null;
        } catch {
          base = null;
        }
        return { priceRange: rangeFor(levels.current, base) };
      },
    });
    chart.current = c;
    series.current = s;
    const ro = new ResizeObserver(() => {
      const el = host.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      try {
        c.resize(Math.floor(r.width), Math.floor(r.height), true);
      } catch {
        /* disposed between the frame and the callback */
      }
    });
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      chart.current = null;
      series.current = null;
      // Removing inside the unmount ran while the library still had a resize
      // or paint callback queued for this frame, and it threw "Object is
      // disposed" as an uncaught error. Let that frame finish first.
      requestAnimationFrame(() => {
        try {
          c.remove();
        } catch {
          /* already gone */
        }
      });
    };
  }, []);

  // --- candles in, price lines on ----------------------------------------
  useEffect(() => {
    const s = series.current;
    if (!s || candles.length === 0) return;
    const data: CandlestickData<UTCTimestamp>[] = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    s.setData(data);
    lastCandle.current = { ...candles[candles.length - 1] };
    chart.current?.timeScale().fitContent();
  }, [candles]);

  // Overlays: entry, liquidation, strike. Re-created when the values change.
  const overlays = useMemo(() => {
    if (candles.length === 0) return [];
    return [
      entry > 0 && {
        price: entry,
        color: "#8b98ab",
        title: "entry",
        lineStyle: LineStyle.Dotted,
      },
      liq > 0 && {
        price: liq,
        color: "#f97362",
        title: "liquidation",
        lineStyle: LineStyle.Dashed,
      },
      strike && {
        price: strike,
        color: "#34d399",
        title:
          rule === "touch-below" ? "touch ≤ pays" : rule === "touch-above" ? "touch ≥ pays" : "strike",
        lineStyle: LineStyle.Solid,
      },
    ].filter(Boolean) as { price: number; color: string; title: string; lineStyle: LineStyle }[];
  }, [candles, entry, liq, strike, rule, side]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    let lines: ReturnType<typeof s.createPriceLine>[] = [];
    try {
      lines = overlays.map((o) =>
        s.createPriceLine({
          price: o.price,
          color: o.color,
          lineWidth: 1,
          lineStyle: o.lineStyle,
          // The entry line sits a few cents from spot, so its axis chip covered
          // the price scale; the legend below already names it.
          axisLabelVisible: o.title !== "entry",
          title: o.title,
        }),
      );
    } catch {
      return; // the chart was disposed between render and this effect
    }
    return () => {
      for (const l of lines) {
        try {
          s.removePriceLine(l);
        } catch {
          /* series replaced */
        }
      }
    };
  }, [overlays]);

  // The handle rides the liquidation price. priceToCoordinate is the only
  // honest way to know where the line was drawn, so it is re-read on every
  // price change and on a slow tick while the chart resizes.
  useEffect(() => {
    const sync = () => {
      const s = series.current;
      if (!s || drag.current) return;
      const y = liq > 0 ? s.priceToCoordinate(liq) : null;
      setGripY(typeof y === "number" && Number.isFinite(y) ? y : null);
    };
    sync();
    const t = setInterval(sync, 350);
    return () => clearInterval(t);
  }, [liq, candles.length]);

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onDragLiq || !host.current) return;
    e.preventDefault();
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    drag.current = true;
    setDragging(true);
    // A moving axis under the finger would make the line chase its own
    // coordinate; freeze the scale for the length of the drag.
    try {
      series.current?.priceScale().applyOptions({ autoScale: false });
    } catch {
      /* chart gone */
    }
  };

  const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !onDragLiq || !host.current) return;
    const s = series.current;
    if (!s) return;
    const box = host.current.getBoundingClientRect();
    const y = e.clientY - box.top;
    const price = s.coordinateToPrice(y);
    if (price !== null && Number.isFinite(price)) onDragLiq(price);
    setGripY(y);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = false;
    setDragging(false);
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    try {
      series.current?.priceScale().applyOptions({ autoScale: true });
    } catch {
      /* chart gone */
    }
  };

  // --- live ticks ---------------------------------------------------------
  useEffect(() => {
    if (candles.length === 0) return;
    const handle = subscribeTicks(
      (price, atMs) => {
        setLastTick({ price, at: atMs });
        const s = series.current;
        const prev = lastCandle.current;
        if (!s || !prev) return;
        const bucket = Math.floor(atMs / 1000 / BUCKET) * BUCKET;
        if (bucket < prev.time) return;
        const next: Candle =
          bucket === prev.time
            ? {
                ...prev,
                high: Math.max(prev.high, price),
                low: Math.min(prev.low, price),
                close: price,
              }
            : { time: bucket, open: prev.close, high: price, low: price, close: price };
        lastCandle.current = next;
        try {
          s.update({
            time: next.time as UTCTimestamp,
            open: next.open,
            high: next.high,
            low: next.low,
            close: next.close,
          });
        } catch {
          /* out-of-order tick while the series is mid-update */
        }
      },
      (status, detail) => {
        setFeed(status);
        setFeedNote(detail ?? "");
      },
    );
    return () => handle.close();
  }, [candles.length]);

  const feedText =
    feed === "live"
      ? "live"
      : feed === "polling"
        ? "polling"
        : feed === "connecting"
          ? "connecting…"
          : "offline";

  return (
    <section className="card terminal" data-tour="chart" aria-label="SOL price and cover levels">
      <div className="chart-head">
        <h2>SOL price and cover levels</h2>
        <div className="chart-badges">
          <span
            className={`feed ${feed}`}
            title={[feedNote || "Coinbase ticker WebSocket", loadMs !== null ? `${loadMs} ms to first candle` : null]
              .filter(Boolean)
              .join(" · ")}
          >
            {feedText}
          </span>
          {lastTick && (
            <span className="muted small">{fmtPrice(lastTick.price)}</span>
          )}
        </div>
      </div>
      {/* No inline skeleton: the host is always exactly chart-height, so
          candles arriving never move the panels below (CLS, G7). */}
      <div ref={host} className="chart-host" aria-busy={candles.length === 0}>
        {gripY !== null && liq > 0 && (
          <div
            className={`liq-grip ${dragging ? "dragging" : ""} ${onDragLiq ? "" : "locked"}`}
            style={{ top: `${gripY}px` }}
            role={onDragLiq ? "slider" : undefined}
            tabIndex={onDragLiq ? 0 : undefined}
            aria-label={onDragLiq ? "Liquidation price" : undefined}
            aria-valuetext={fmtPrice(liq)}
            aria-valuemin={onDragLiq ? 1 : undefined}
            aria-valuemax={onDragLiq ? 25 : undefined}
            title={
              onDragLiq
                ? "Drag to set your liquidation price"
                : "The exchange's liquidation price (read-only)"
            }
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(e) => {
              if (!onDragLiq) return;
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                onDragLiq(liq + (e.key === "ArrowUp" ? 0.25 : -0.25));
              }
            }}
          >
            liq
          </div>
        )}
      </div>
      {error && (
        <p className="note warn">candles unavailable ({error}) — retrying with the price feed only</p>
      )}
      <div className="legend">
        <span className="l">entry {entry > 0 ? fmtPrice(entry) : "—"}</span>
        <span className="l bad">liquidation {liq > 0 ? fmtPrice(liq) : "—"}</span>
        {strike && (
          <span className="l good">
            {rule === "touch-below" || rule === "touch-above" ? "touch strike" : "strike"}{" "}
            {fmtPrice(strike)}
          </span>
        )}
      </div>
      {onDragLiq ? (
        <p className="chart-hint">
          Drag the red <b>liq</b> line: leverage moves in 0.5× steps and the cover price follows.
        </p>
      ) : (
        <p className="chart-hint">Live candles (Coinbase), 5-minute bars, one tick a second.</p>
      )}
    </section>
  );
}

/** The visible price range: the candles, plus the three levels with 8% air. */
function rangeFor(
  l: { liq: number; entry: number; strike: number | null },
  base: { minValue: number; maxValue: number } | null,
) {
  const vals = [l.liq, l.entry, l.strike].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
  );
  if (base && Number.isFinite(base.minValue) && Number.isFinite(base.maxValue)) {
    vals.push(base.minValue, base.maxValue);
  }
  if (vals.length === 0) return { minValue: 0, maxValue: 1 };
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || hi * 0.02 || 1;
  return { minValue: lo - pad, maxValue: hi + pad };
}
