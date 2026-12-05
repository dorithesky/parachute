#!/usr/bin/env node
/**
 * Watch-a-trader rail builder.
 *
 * Reads the Jupiter Perps SOL-PERP leaderboard (public, no key), loads each
 * trader's live positions (read-only), keeps the ones whose liquidation price a
 * live Parachute cover market can actually protect, and writes
 * `app/public/watchlist.json` for the rail on the site.
 *
 * Nothing here is a fixed claim: every number is computed at generation time
 * and the card says when it was read. Opening a card in the app re-reads the
 * wallet live.
 *
 * Usage:
 *   node scripts/watchlist.cjs                 # current + previous 6 weeks, top 6 traders
 *   node scripts/watchlist.cjs --weeks 3 --limit 8 --out app/public/watchlist.json
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { estimateSwapOutput, i80f48ToNumber } = require("@pm-amm/sdk/math");

const ROOT = path.resolve(__dirname, "..");
const CATALOG = path.join(ROOT, "app", "public", "markets.json");
const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const SOL_MINT = "So11111111111111111111111111111111111111112";
const API = "https://perps-api.jup.ag/v1";

// Product limits — the same numbers as app/src/lib/cover.ts.
const MAX_PAYOUT_USD = 250;
const DEPTH_CAP_FRACTION = 0.03;
const MAX_PREMIUM_USD = 150;
const FEE_BPS = 200;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const OUT = path.resolve(ROOT, arg("out", "app/public/watchlist.json"));
const WEEKS = Number(arg("weeks", 7));
const LIMIT = Number(arg("limit", 6));
const SCAN = Number(arg("scan", 120));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (res.ok) return await res.json();
      if (res.status === 429) await sleep(1500 * (i + 1));
      else throw new Error(`${url} → ${res.status}`);
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(800 * (i + 1));
    }
  }
}

/** The current ISO week number in UTC, so "this week" is unambiguous. */
function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { year: t.getUTCFullYear(), week: Math.ceil(((t - yearStart) / 86400000 + 1) / 7) };
}

/** Leaderboard owners across the last `n` weeks, deduped, in rank order. */
async function leaderboard(n) {
  const seen = new Map();
  const now = isoWeek();
  for (let k = 0; k < n; k++) {
    let week = now.week - k;
    let year = now.year;
    while (week < 1) {
      year -= 1;
      week += 52;
    }
    const url = `${API}/top-traders?marketMint=${SOL_MINT}&year=${year}&week=${week}`;
    let body;
    try {
      body = await json(url, 2);
    } catch (e) {
      console.log(`  leaderboard ${year}-W${week}: ${e.message}`);
      continue;
    }
    const list = body?.topTradersByPnl ?? [];
    for (const t of list) {
      if (!t?.owner || seen.has(t.owner)) continue;
      seen.set(t.owner, {
        owner: t.owner,
        week: `${year}-W${String(week).padStart(2, "0")}`,
        pnlUsd: Number(t.totalPnlUsd ?? 0) / 1e6,
        volumeUsd: Number(t.totalVolumeUsd ?? 0) / 1e6,
      });
    }
    console.log(`  leaderboard ${year}-W${week}: ${list.length} traders`);
    await sleep(250);
  }
  return [...seen.values()];
}

/** Live cover markets with their post-accrual state (one batched RPC call). */
async function liveMarkets() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const entries = (Array.isArray(catalog) ? catalog : catalog.markets || []).filter(
    (m) => Number.isFinite(m.marketId) && Number.isFinite(m.strike),
  );
  const provider = new AnchorProvider(new Connection(RPC, "confirmed"), new Wallet(Keypair.generate()), {
    commitment: "confirmed",
  });
  const pm = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const pdas = entries.map((e) => pm.marketPda(e.marketId));
  const accounts = await pm.program.account.market.fetchMultiple(pdas);
  const now = Date.now() / 1000;
  const out = [];
  accounts.forEach((acc, i) => {
    if (!acc) return;
    const endTs = acc.endTs.toNumber();
    if (acc.resolved || endTs - now < 120) return;
    const L = i80f48ToNumber(acc.lZero) * Math.sqrt(Math.max(endTs - now, 1));
    const scale = L / (i80f48ToNumber(acc.lZero) * Math.sqrt(Math.max(endTs - acc.lastAccrualTs.toNumber(), 1)));
    const x = i80f48ToNumber(acc.reserveYes) * scale;
    const y = i80f48ToNumber(acc.reserveNo) * scale;
    const price = estimateSwapOutput(x, y, L, 0, "yes")?.priceAfter ?? 0.5;
    out.push({
      marketId: entries[i].marketId,
      strike: entries[i].strike,
      endTs,
      name: entries[i].name,
      x,
      y,
      L,
      price,
    });
  });
  return out;
}

/** Nearest covering strike, same rule as app pickStrike(). */
function pickMarket(markets, liq, side) {
  const usable = markets.filter((m) => (side === "long" ? m.strike >= liq : m.strike <= liq));
  if (!usable.length) return null;
  usable.sort((a, b) => (side === "long" ? a.strike - b.strike : b.strike - a.strike));
  return usable[0];
}

/** Size a cover the way the app does: pay up to the margin (max $250), never take >3% of the side bought. */
function sizeCover(m, liq, side, margin) {
  const buySide = side === "long" ? "no" : "yes"; // long gets hurt below strike → buy NO
  const reserve = buySide === "no" ? m.y : m.x;
  const depthLimit = Math.max(0, Math.min((reserve * DEPTH_CAP_FRACTION) / 1e6, MAX_PREMIUM_USD));
  const target = Math.min(margin, MAX_PAYOUT_USD);
  const quote = (micro) => {
    const fee = Math.floor((micro * FEE_BPS) / 10000);
    return estimateSwapOutput(m.x, m.y, m.L, micro - fee, buySide).output;
  };
  let lo = 0;
  let hi = Math.floor(depthLimit * 1e6);
  for (let i = 0; i < 40; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (quote(mid) / 1e6 < target) lo = mid + 1;
    else hi = mid;
  }
  const premiumMicro = hi < Math.floor(depthLimit * 1e6) ? hi : Math.floor(depthLimit * 1e6);
  const payout = quote(premiumMicro) / 1e6;
  const premium = premiumMicro / 1e6;
  const sidePrice = buySide === "no" ? 1 - m.price : m.price;
  return {
    buySide,
    strike: m.strike,
    marketId: m.marketId,
    endTs: m.endTs,
    priceYes: m.price,
    sidePrice,
    premium,
    payout,
    efficiency: payout > 0 ? premium / payout : NaN,
    capped: premiumMicro >= Math.floor(depthLimit * 1e6) && payout < target * 0.999,
    depthLimit,
    coverable: payout,
    coverage: margin > 0 ? Math.min(payout, margin) / margin : 0,
  };
}

async function positions(owner) {
  const body = await json(`${API}/positions?walletAddress=${owner}`);
  const legs = Array.isArray(body?.dataList) ? body.dataList : [];
  return legs
    .filter((l) => l.marketMint === SOL_MINT)
    .map((l) => ({
      positionPubkey: l.positionPubkey,
      side: l.side === "short" ? "short" : "long",
      entry: Number(l.entryPrice),
      liq: Number(l.liquidationPrice),
      sizeUsd: Number(l.size),
      margin: Number(l.collateralUsd) / 1e6,
      leverage: Number(l.leverage),
      pnlPct: Number(l.pnlChangePctAfterFees),
      mark: Number(l.markPrice),
      createdAt: Number(l.createdTime),
    }))
    .filter((l) => l.liq > 0 && l.margin > 0 && l.sizeUsd > 0);
}

async function main() {
  console.log(`watchlist: ${WEEKS} weeks of the SOL-PERP leaderboard, ${SCAN} wallets scanned`);
  const board = await leaderboard(WEEKS);
  console.log(`leaderboard: ${board.length} distinct wallets`);
  const markets = await liveMarkets();
  console.log(`markets: ${markets.length} live`);
  if (!markets.length) throw new Error("no live cover markets — nothing to compare against");

  const spot = Number(process.env.SPOT || 0);
  const rows = [];
  const candidates = board.slice(0, SCAN);
  for (let i = 0; i < candidates.length; i += 3) {
    const batch = candidates.slice(i, i + 3);
    const fetched = await Promise.all(
      batch.map((c) =>
        positions(c.owner).catch((e) => {
          console.log(`  ${c.owner.slice(0, 6)}…: ${e.message}`);
          return [];
        }),
      ),
    );
    batch.forEach((c, j) => {
      for (const leg of fetched[j]) {
        const market = pickMarket(markets, leg.liq, leg.side);
        if (!market) continue;
        const cover = sizeCover(market, leg.liq, leg.side, leg.margin);
        // A cover smaller than $10 is dust: it would not pay a real loss.
        if (!(cover.payout >= 10)) continue;
        rows.push({
          owner: c.owner,
          short: `${c.owner.slice(0, 4)}…${c.owner.slice(-4)}`,
          boardWeek: c.week,
          boardPnlUsd: Math.round(c.pnlUsd),
          boardVolumeUsd: Math.round(c.volumeUsd),
          ...leg,
          cover,
        });
      }
    });
    await sleep(300);
  }

  rows.sort(
    (a, b) =>
      b.cover.coverage - a.cover.coverage ||
      b.margin - a.margin ||
      b.cover.efficiency - a.cover.efficiency,
  );
  const picked = rows.slice(0, LIMIT);

  const out = {
    generatedAt: new Date().toISOString(),
    source: "Jupiter Perps /v1/top-traders + /v1/positions (public, read-only)",
    readAt: new Date().toISOString(),
    spot: spot || undefined,
    math: {
      coverage: "min(payable, margin) / margin — payable is what the live market can sell today, capped at $250",
      maxPayoutUsd: MAX_PAYOUT_USD,
      depthCapFraction: DEPTH_CAP_FRACTION,
      maxPremiumUsd: MAX_PREMIUM_USD,
      feeBps: FEE_BPS,
    },
    scanned: candidates.length,
    traders: picked.map((r) => ({
      owner: r.owner,
      short: r.short,
      boardWeek: r.boardWeek,
      boardPnlUsd: r.boardPnlUsd,
      boardVolumeUsd: r.boardVolumeUsd,
      positionPubkey: r.positionPubkey,
      side: r.side,
      entry: r.entry,
      liquidationPrice: r.liq,
      margin: r.margin,
      sizeUsd: r.sizeUsd,
      leverage: r.leverage,
      pnlPct: r.pnlPct,
      createdAt: r.createdAt,
      cover: {
        marketId: r.cover.marketId,
        strike: r.cover.strike,
        endTs: r.cover.endTs,
        buySide: r.cover.buySide,
        priceYes: r.cover.priceYes,
        sidePrice: r.cover.sidePrice,
        premiumEst: r.cover.premium,
        payoutEst: r.cover.payout,
        efficiency: r.cover.efficiency,
        coverage: r.cover.coverage,
        capped: r.cover.capped,
        depthLimit: r.cover.depthLimit,
      },
    })),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(
    `wrote ${path.relative(ROOT, OUT)}: ${out.traders.length} traders from ${rows.length} coverable legs`,
  );
  for (const t of out.traders) {
    console.log(
      `  ${t.short} ${t.side} liq $${t.liquidationPrice.toFixed(2)} margin $${t.margin.toFixed(0)} ` +
        `strike $${t.cover.strike} premium $${t.cover.premiumEst.toFixed(2)} payout $${t.cover.payoutEst.toFixed(0)} ` +
        `coverage ${(t.cover.coverage * 100).toFixed(0)}%`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
