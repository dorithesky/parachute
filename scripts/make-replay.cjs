#!/usr/bin/env node
/**
 * Replay data for the two windows the product is built around.
 *
 * R1 wick-1204 : 2026-12-04 21:00Z → 12-05 01:00Z, 1-minute candles.
 *                The 5-minute candle at 22:45 ran 60.04 → 52.85 and the low of
 *                the whole window (52.10) printed at 23:09, while the 00:00Z
 *                close was 56.09 — so a closing-price cover paid nothing.
 * R2 squeeze-1123: 2026-11-23 12:00Z → 11-24 02:00Z, 5-minute candles.
 *                78.40 printed at 14:00Z and the 00:00Z close was 72.13.
 *
 * Source: Coinbase Exchange public candles (no key). Writes app/public/replay.json.
 */
const fs = require("fs");
const path = require("path");

const OUT = path.resolve(__dirname, "..", "app", "public", "replay.json");

const WINDOWS = [
  {
    id: "wick-1204",
    title: "Dec 4, 22:45 — $52.85 in five minutes",
    granularity: 60,
    from: "2026-12-04T21:00:00Z",
    to: "2026-12-05T01:00:00Z",
    /** Real liquidation prices that sat inside the wick (fixtures 2026-12-05T12:05Z). */
    liquidations: [
      { price: 54.92, side: "long", wallet: "8LXPFB…ojd5", marginUsd: 342.26 },
      { price: 53.64, side: "long", wallet: "7ZPhwq…KwSo", marginUsd: 100.02 },
      { price: 52.97, side: "long", wallet: "(closed 12/4)", marginUsd: null },
    ],
    expiryClose: { at: "2026-12-05T00:00:00Z", price: 56.09 },
  },
  {
    id: "squeeze-1123",
    title: "Nov 23, 14:00 — $78.40 in one hour",
    granularity: 300,
    from: "2026-11-23T12:00:00Z",
    to: "2026-11-24T02:00:00Z",
    liquidations: [{ price: 76.95, side: "short", wallet: "AhHdYm…EKQ7", marginUsd: 7950.4 }],
    expiryClose: { at: "2026-11-24T00:00:00Z", price: 72.13 },
  },
];

async function candles(granularity, fromIso, toIso) {
  const start = Math.floor(new Date(fromIso).getTime() / 1000);
  const end = Math.floor(new Date(toIso).getTime() / 1000);
  const out = [];
  let cursor = start;
  while (cursor < end) {
    const chunkEnd = Math.min(cursor + granularity * 290, end);
    const url = `https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=${granularity}&start=${new Date(
      cursor * 1000,
    ).toISOString()}&end=${new Date(chunkEnd * 1000).toISOString()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`coinbase ${res.status} ${url}`);
    const rows = await res.json();
    for (const [t, low, high, open, close] of rows) {
      if (t < start || t >= end) continue;
      out.push({ t, o: open, h: high, l: low, c: close });
    }
    cursor = chunkEnd;
    await new Promise((r) => setTimeout(r, 250));
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

async function main() {
  const windows = {};
  for (const w of WINDOWS) {
    const cs = await candles(w.granularity, w.from, w.to);
    if (cs.length === 0) throw new Error(`${w.id}: no candles`);
    const low = cs.reduce((a, b) => (b.l < a.l ? b : a), cs[0]);
    const high = cs.reduce((a, b) => (b.h > a.h ? b : a), cs[0]);
    const expirySec = new Date(w.expiryClose.at).getTime() / 1000;
    const before = cs.filter((c) => c.t < expirySec);
    const close = before[before.length - 1];
    const touched = w.liquidations.map((l) => {
      const hit = cs.find((c) =>
        l.side === "long" ? c.l <= l.price : c.h >= l.price,
      );
      return {
        ...l,
        touchedAt: hit ? new Date(hit.t * 1000).toISOString() : null,
        touchedPrice: hit ? (l.side === "long" ? hit.l : hit.h) : null,
      };
    });
    windows[w.id] = {
      id: w.id,
      title: w.title,
      source: "Coinbase Exchange SOL-USD",
      granularity: w.granularity,
      from: w.from,
      to: w.to,
      low: { price: low.l, at: new Date(low.t * 1000).toISOString() },
      high: { price: high.h, at: new Date(high.t * 1000).toISOString() },
      expiry: { at: w.expiryClose.at, price: close?.c ?? null },
      expiryPrice: close?.c ?? null,
      liquidations: touched,
      candles: cs,
    };
    const t = windows[w.id];
    console.log(
      `${w.id}: ${cs.length} candles · low ${t.low.price} @ ${t.low.at} · high ${t.high.price} @ ${t.high.at} · close ${t.expiryPrice}`,
    );
    for (const l of touched) {
      console.log(
        `  liq ${l.price} ${l.side}: ${l.touchedAt ? `touched at ${l.touchedAt} (${l.touchedPrice})` : "not touched"}`,
      );
    }
  }
  fs.writeFileSync(
    OUT,
    JSON.stringify({ generatedAt: new Date().toISOString(), windows }, null, 0) + "\n",
  );
  console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
