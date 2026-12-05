/**
 * Live SOL-USD price for the trading terminal.
 *
 * Candles: Coinbase Exchange public REST (300 rows per call, no key).
 * Ticks:   Coinbase WebSocket `ticker` channel, throttled to one update per
 *          second (the chart only needs that). If the socket cannot open or
 *          drops, the client falls back to polling the last 1-minute candle
 *          every 8 seconds and says so in the badge — the screen never freezes
 *          silently.
 */
export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

const REST = "https://api.exchange.coinbase.com/products/SOL-USD/candles";
const WS = "wss://ws-feed.exchange.coinbase.com";

/** The last `limit` candles (max 300 per call), oldest first. */
export async function fetchCandles(granularity: 60 | 300, limit = 300): Promise<Candle[]> {
  const res = await fetch(`${REST}?granularity=${granularity}&limit=${Math.min(limit, 300)}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`coinbase ${res.status}`);
  const rows = (await res.json()) as number[][];
  return rows
    .map(([time, low, high, open, close]) => ({ time, low, high, open, close }))
    .sort((a, b) => a.time - b.time)
    .slice(-limit); // the exchange may answer with more rows than asked for
}

export type FeedStatus = "connecting" | "live" | "polling" | "down";

export interface FeedHandle {
  close(): void;
}

/**
 * Subscribe to SOL-USD ticks. Calls `onTick(price, atMs)` at most once a second
 * (the latest price in that second wins). Returns a handle to close.
 */
export function subscribeTicks(
  onTick: (price: number, atMs: number) => void,
  onStatus: (s: FeedStatus, detail?: string) => void,
): FeedHandle {
  let ws: WebSocket | null = null;
  let closed = false;
  let last = 0;
  let pending: { price: number; at: number } | null = null;
  let poller: number | null = null;
  let reconnect: number | null = null;

  const flush = () => {
    if (pending) {
      onTick(pending.price, pending.at);
      pending = null;
    }
  };
  const timer = window.setInterval(flush, 1000);

  const startPolling = (why: string) => {
    if (closed || poller !== null) return;
    onStatus("polling", why);
    const poll = async () => {
      try {
        const cs = await fetchCandles(60, 2);
        const c = cs[cs.length - 1];
        if (c) onTick(c.close, Date.now());
      } catch {
        /* keep trying */
      }
    };
    poll();
    poller = window.setInterval(poll, 8_000);
  };

  const connect = () => {
    if (closed) return;
    onStatus("connecting");
    try {
      ws = new WebSocket(WS);
    } catch (e: any) {
      startPolling("websocket unavailable");
      return;
    }
    ws.onopen = () => {
      ws?.send(
        JSON.stringify({
          type: "subscribe",
          product_ids: ["SOL-USD"],
          channels: ["ticker"],
        }),
      );
      onStatus("live");
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "ticker" && msg.price) {
          const price = Number(msg.price);
          const at = Date.parse(msg.time ?? "") || Date.now();
          if (Number.isFinite(price)) {
            pending = { price, at };
            if (poller !== null) {
              window.clearInterval(poller);
              poller = null;
            }
            void last;
          }
        } else if (msg.type === "error") {
          startPolling(msg.message ?? "subscription error");
        }
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onclose = () => {
      if (closed) return;
      startPolling("websocket closed");
      reconnect = window.setTimeout(() => {
        if (poller !== null) {
          window.clearInterval(poller);
          poller = null;
        }
        connect();
      }, 20_000);
    };
  };

  connect();

  return {
    close() {
      closed = true;
      if (timer) window.clearInterval(timer);
      if (poller !== null) window.clearInterval(poller);
      if (reconnect !== null) window.clearTimeout(reconnect);
      try {
        ws?.close();
      } catch {
        /* already closed */
      }
    },
  };
}
