#!/usr/bin/env node
/**
 * Crash windows for the replay (app/public/crash.json).
 *
 * R1 and R2 are the windows the product is built around — real wallets whose
 * liquidation prices sat inside the move, and a close that paid an expiry cover
 * nothing. R3–R5 are background comparisons that carry no real wallet and are
 * labelled "example" in the JSON so the UI cannot overclaim them.
 *
 * Source: Coinbase Exchange public candles (no key). Each window carries the
 * exact query URL it was built from.
 */
const fs = require("fs");
const path = require("path");

const OUT = path.resolve(__dirname, "..", "app", "public", "crash.json");
const REST = "https://api.exchange.coinbase.com/products/SOL-USD/candles";

const WINDOWS = [
  {
    key: "R1",
    id: "wick-1204",
    title: "Dec 4 — $52.85 in five minutes",
    granularity: 60,
    from: "2026-12-04T21:00:00Z",
    to: "2026-12-05T01:00:00Z",
    expiryClose: { at: "2026-12-05T00:00:00Z", price: 56.09 },
    liquidations: [
      { price: 54.92, side: "long", wallet: "8LXPFB…ojd5", marginUsd: 342.26, real: true },
      { price: 53.64, side: "long", wallet: "7ZPhwq…KwSo", marginUsd: 100.02, real: true },
      { price: 52.97, side: "long", wallet: "(reopened 23:12Z)", marginUsd: null, real: true },
    ],
    note: "Three real liquidation prices sat inside the 22:45 candle. The 00:00Z price was 57.54 (the next hourly candle closed at 56.09), so a closing-price cover paid $0.",
  },
  {
    key: "R2",
    id: "squeeze-1123",
    title: "Nov 23 — $78.40 in one hour",
    granularity: 300,
    from: "2026-11-23T12:00:00Z",
    to: "2026-11-24T02:00:00Z",
    expiryClose: { at: "2026-11-24T00:00:00Z", price: 72.13 },
    liquidations: [
      { price: 76.95, side: "short", wallet: "AhHdYm…EKQ7", marginUsd: 7950.4, real: true },
    ],
    note: "A short squeeze: 78.40 printed at 14:00Z and the 00:00Z price was 71.94 — the short's cover paid $0 under the expiry rule.",
  },
  {
    key: "R3",
    id: "drop-1202",
    title: "Dec 2 — a −4% slide (example strike)",
    granularity: 300,
    from: "2026-12-02T18:00:00Z",
    to: "2026-12-03T06:00:00Z",
    expiryClose: { at: "2026-12-03T00:00:00Z", price: 70.47 },
    liquidations: [{ price: 70, side: "long", wallet: "example strike", marginUsd: null, real: false }],
    note: "No real wallet was confirmed in this window; the strike is a grid example. The low reached 67.69 and the close was 70.47, so an expiry cover at 70 paid $0 and a touch cover paid.",
  },
  {
    key: "R4",
    id: "drop-1114",
    title: "Nov 14 — $67.37 low (example strike)",
    granularity: 300,
    from: "2026-11-14T04:00:00Z",
    to: "2026-11-15T06:00:00Z",
    expiryClose: { at: "2026-11-15T00:00:00Z", price: 70.41 },
    liquidations: [{ price: 68, side: "long", wallet: "example strike", marginUsd: null, real: false }],
    note: "The low touched 67.37 and the close was 70.25: an expiry cover at 68 paid $0, a touch cover paid.",
  },
  {
    key: "R5",
    id: "drop-1105",
    title: "Nov 5 — $88.15 low (example strike)",
    granularity: 300,
    from: "2026-11-05T00:00:00Z",
    to: "2026-11-06T00:00:00Z",
    expiryClose: { at: "2026-11-06T00:00:00Z", price: 90.24 },
    liquidations: [{ price: 89, side: "long", wallet: "example strike", marginUsd: null, real: false }],
    note: "Long-dated comparison: the low touched 88.15 and the close was 89.20 — expiry $0 at an 89 strike, touch pays.",
  },
];

const iso = (t) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
const query = (granularity, from, to) =>
  `${REST}?granularity=${granularity}&start=${encodeURIComponent(from)}&end=${encodeURIComponent(to)}`;

async function candles(granularity, fromIso, toIso) {
  const start = Math.floor(new Date(fromIso).getTime() / 1000);
  const end = Math.floor(new Date(toIso).getTime() / 1000);
  const out = new Map();
  let cursor = start;
  while (cursor < end) {
    const chunkEnd = Math.min(cursor + granularity * 290, end);
    const url = query(granularity, iso(cursor), iso(chunkEnd));
    const res = await fetch(url, { headers: { "user-agent": "parachute-keeper/3 (replay)" } });
    if (!res.ok) throw new Error(`coinbase ${res.status}`);
    const rows = await res.json();
    for (const [t, low, high, open, close] of rows) {
      if (t < start || t >= end) continue;
      out.set(t, { t, o: open, h: high, l: low, c: close });
    }
    cursor = chunkEnd;
    await new Promise((r) => setTimeout(r, 200));
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

async function main() {
  const windows = [];
  for (const w of WINDOWS) {
    const cs = await candles(w.granularity, w.from, w.to);
    if (cs.length === 0) throw new Error(`${w.key}: no candles`);
    const low = cs.reduce((a, b) => (b.l < a.l ? b : a), cs[0]);
    const high = cs.reduce((a, b) => (b.h > a.h ? b : a), cs[0]);
    const expirySec = new Date(w.expiryClose.at).getTime() / 1000;
    const before = cs.filter((c) => c.t < expirySec);
    const close = before.length ? before[before.length - 1].c : null;
    const liquidations = w.liquidations.map((l) => {
      const hit = cs.find((c) => (l.side === "long" ? c.l <= l.price : c.h >= l.price));
      return {
        ...l,
        touchedAt: hit ? iso(hit.t) : null,
        touchedPrice: hit ? (l.side === "long" ? hit.l : hit.h) : null,
        // What each rule pays: expiry only sees the close, touch sees the min/max.
        expiryPays: close != null ? (l.side === "long" ? close < l.price : close > l.price) : false,
        touchPays: Boolean(hit),
      };
    });
    windows.push({
      key: w.key,
      id: w.id,
      title: w.title,
      note: w.note,
      source: "Coinbase Exchange SOL-USD",
      sourceUrl: query(w.granularity, w.from, w.to),
      granularity: w.granularity,
      from: w.from,
      to: w.to,
      low: { price: low.l, at: iso(low.t) },
      high: { price: high.h, at: iso(high.t) },
      expiry: { at: w.expiryClose.at, price: close },
      liquidations,
      candles: cs,
    });
    console.log(
      `${w.key} ${w.id}: ${cs.length} candles · low ${low.l} @ ${iso(low.t)} · close ${close} · ` +
        liquidations.map((l) => `${l.price}${l.side[0]}→${l.touchedAt ? l.touchedAt.slice(11, 16) : "no"}`).join(" "),
    );
  }
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), windows }, null, 0) + "\n");
  const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
  console.log(`wrote ${path.relative(process.cwd(), OUT)} (${kb} KB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
