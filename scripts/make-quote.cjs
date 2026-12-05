#!/usr/bin/env node
/**
 * Publish the live quote snapshot the browser SDK reads.
 *
 * `@parachute/sdk` (app/public/sdk/parachute.esm.js) has no dependencies and no
 * RPC: it reads one small JSON file that the keeper writes from chain. That is
 * the whole integration story — a cover quote is arithmetic over the market's
 * own reserves, so it does not need a program client to be honest.
 *
 * Writes app/public/quote.json:
 *   { at, spot, markets: [{ marketId, name, rule, strike, endTs, createdAt,
 *                           yesPrice, noPrice, xUsdc, yUsdc, lEff, depth }] }
 *
 *   node scripts/make-quote.cjs
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("../bot/node_modules/@solana/web3.js");
const { AnchorProvider, Wallet } = require("../bot/node_modules/@anchor-lang/core");
const { PmAmmClient } = require("../bot/node_modules/@pm-amm/sdk");
const { i80f48ToNumber } = require("../bot/node_modules/@pm-amm/sdk/dist/math.cjs");

const ROOT = path.resolve(__dirname, "..");
const CATALOG = path.join(ROOT, "app", "public", "markets.json");
const OUT = path.join(ROOT, "app", "public", "quote.json");
const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const COLLATERAL = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const num = (v) => (typeof v === "number" ? v : Number(v?.toString?.() ?? v));
const raw = (v) => i80f48ToNumber(v);

/** Φ, same approximation the app uses (max error 7.5e-8). */
function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

async function spot() {
  const r = await fetch("https://api.exchange.coinbase.com/products/SOL-USD/ticker");
  if (!r.ok) throw new Error(`coinbase ticker ${r.status}`);
  const j = await r.json();
  return Number(j.price);
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(conn, new Wallet(Keypair.generate()), { commitment: "confirmed" });
  const pm = PmAmmClient.fromProvider(provider, PROGRAM_ID, COLLATERAL);

  const body = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const entries = (Array.isArray(body) ? body : body.markets || []).filter(
    (m) => Number.isFinite(m.marketId) && !m.hidden,
  );
  const pdas = entries.map((e) => pm.marketPda(e.marketId));
  const accounts = await pm.program.account.market.fetchMultiple(pdas);

  const now = Date.now() / 1000;
  const markets = [];
  accounts.forEach((acc, i) => {
    if (!acc || acc.resolved) return;
    const endTs = num(acc.endTs);
    if (endTs <= now + 30) return;
    const lZero = i80f48ToNumber(acc.lZero);
    const secondsLeft = Math.max(endTs - now, 0);
    const lEff = lZero * Math.sqrt(Math.max(secondsLeft, 1));
    const lLast = lZero * Math.sqrt(Math.max(endTs - num(acc.lastAccrualTs), 1));
    const scale = lLast > 0 ? lEff / lLast : 0;
    // Reserves and liquidity are in the same 1e6 (mUSDC) units here, so the
    // price is Phi((y - x) / L) exactly as the program computes it.
    const x = raw(acc.reserveYes) * scale;
    const y = raw(acc.reserveNo) * scale;
    if (!(lEff > 0)) return;
    const yesPrice = normCdf((y - x) / lEff);
    markets.push({
      marketId: entries[i].marketId,
      name: Buffer.from(acc.name || []).toString("utf8").replace(/\u0000/g, ""),
      rule: entries[i].rule || "expiry",
      strike: entries[i].strike,
      endTs,
      createdAt: entries[i].createdAt || null,
      windowStart: entries[i].windowStart || null,
      yesPrice: Number(yesPrice.toFixed(6)),
      noPrice: Number((1 - yesPrice).toFixed(6)),
      xUsdc: Number((x / 1e6).toFixed(4)),
      yUsdc: Number((y / 1e6).toFixed(4)),
      lEff: Number(lEff.toFixed(4)),
      depth: Number(((Math.min(x, y) / 1e6) * 0.03).toFixed(4)),
      secondsLeft: Math.round(secondsLeft),
      resolved: false,
    });
  });
  markets.sort((a, b) => a.endTs - b.endTs || a.strike - b.strike);

  let sp = null;
  try {
    sp = await spot();
  } catch (e) {
    console.log(`spot unavailable (${e.message}) — writing the file without it`);
  }

  const out = {
    at: new Date().toISOString(),
    cluster: "devnet",
    program: PROGRAM_ID.toBase58(),
    collateralMint: COLLATERAL.toBase58(),
    spot: sp,
    note: "Live YES/NO reserves and prices for every open cover market, read from the pm-AMM program. The browser SDK quotes covers from this file with plain arithmetic; the trade panel quotes the pool directly.",
    markets,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${path.relative(ROOT, OUT)} — ${markets.length} live markets, spot ${sp ?? "n/a"}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
