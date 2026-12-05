/**
 * 5 · The terminal: 300 real candles, live ticks, and the three lines that
 * matter — where you entered, where you are liquidated, and where the cover
 * pays.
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
}: {
  liq: number;
  entry: number;
  strike: number | null;
  rule: string;
  side: "long" | "short";
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastCandle = useRef<Candle | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedStatus>("connecting");
  const [feedNote, setFeedNote] = useState<string>("");
  const [lastTick, setLastTick] = useState<{ price: number; at: number } | null>(null);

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
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#8b98ab",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "#151c28" },
        horzLines: { color: "#151c28" },
      },
      rightPriceScale: { borderColor: "#1b2231" },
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
    });
    chart.current = c;
    series.current = s;
    return () => {
      // The chart can be torn down while its own resize observer is still
      // queued (a page switch); the library then throws "Object is disposed".
      try {
        c.remove();
      } catch {
        /* already gone */
      }
      chart.current = null;
      series.current = null;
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
    const prices = candles.flatMap((c) => [c.high, c.low]);
    const out = [
      entry > 0 && {
        price: entry,
        color: "#8b98ab",
        title: "entry",
        lineStyle: LineStyle.Dotted,
      },
      liq > 0 && {
        price: liq,
        color: "#f97362",
        title: side === "long" ? "liquidation" : "liquidation",
        lineStyle: LineStyle.Dashed,
      },
      strike && {
        price: strike,
        color: "#34d399",
        title: rule === "touch-below" ? "touch ≤ pays" : rule === "touch-above" ? "touch ≥ pays" : "strike",
        lineStyle: LineStyle.Solid,
      },
    ].filter(Boolean) as { price: number; color: string; title: string; lineStyle: LineStyle }[];
    void prices;
    return out;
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
          axisLabelVisible: true,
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
      ? "live · 1 tick/s"
      : feed === "polling"
        ? "polling · 8s"
        : feed === "connecting"
          ? "connecting…"
          : "offline";

  return (
    <section className="card terminal" data-tour="chart" aria-label="SOL price and cover levels">
      <div className="chart-head">
        <h2>SOL-USD · 5-minute · {candles.length || "…"} candles</h2>
        <div className="chart-badges">
          <span className={`feed ${feed}`} title={feedNote || "Coinbase ticker WebSocket"}>
            {feedText}
          </span>
          {lastTick && (
            <span className="muted small mono">
              {fmtPrice(lastTick.price)} · {new Date(lastTick.at).toISOString().slice(11, 19)}Z
            </span>
          )}
          {loadMs !== null && <span className="muted small">{loadMs} ms</span>}
        </div>
      </div>
      {/* No inline skeleton: the host is always exactly chart-height, so
          candles arriving never move the panels below (CLS, G7). */}
      <div ref={host} className="chart-host" aria-busy={candles.length === 0} />
      {error && <p className="note warn">candles unavailable ({error}) — retrying with the price feed only</p>}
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
      <p className="fine">
        Coinbase Exchange SOL-USD candles ({`granularity=300`}), updated by the public ticker
        WebSocket. The cover pays on this feed&apos;s minute lows — see the settlement rule for the
        exact query.
      </p>
    </section>
  );
}
