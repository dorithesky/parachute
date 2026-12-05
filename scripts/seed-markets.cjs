#!/usr/bin/env node
/**
 * Seed cover markets on devnet pm-AMM (builder wallet).
 *
 *   node scripts/seed-markets.cjs '[{"strike":52,"date":"2026-12-17","seed":100,"target":400}]'
 *
 * - `date` is the expiry day (UTC, 09:00 KST on that date).
 * - `seed` is the mUSDC deposited when the market is created; `target` tops the
 *   market up with depositLiquidity (which adds depth without moving price).
 * Prints one JSON line per market and appends the catalogue entries to
 * `scripts/.devnet/seeded.json` so the keeper catalogue can be merged.
 */
const fs = require("fs");
const { RPC, loadWallet, client, readPythSol, seedPriceBps, Connection, PublicKey } = require("../bot/lib/common.cjs");

const PLAN = JSON.parse(process.argv[2] || "[]");

function expiryTs(dateStr) {
  // 2026-12-17 -> 2026-12-17T00:00:00Z (09:00 KST)
  return Math.floor(new Date(`${dateStr}T00:00:00Z`).getTime() / 1000);
}

(async () => {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  const pm = client(conn, kp);
  const pyth = await readPythSol();
  console.log(`spot $${pyth.price.toFixed(2)} · builder ${kp.publicKey.toBase58()} · SOL ${((await conn.getBalance(kp.publicKey)) / 1e9).toFixed(4)}`);
  const out = [];
  for (const item of PLAN) {
    const endTs = expiryTs(item.date);
    const days = (endTs - Date.now() / 1000) / 86400;
    const bps = item.bps ?? seedPriceBps(pyth.price, item.strike, days);
    const name = `SOL ≥ $${item.strike} at ${item.date}${item.tag ? " " + item.tag : ""}`.slice(0, 64);
    const before = (await conn.getBalance(kp.publicKey)) / 1e9;
    try {
      const res = await pm.send.createMarket({
        name,
        durationSecs: Math.max(300, Math.floor(endTs - Date.now() / 1000)),
        initialPriceBps: bps,
        depositUsdc: item.seed ?? 40,
      });
      let extraSig = null;
      if (item.target && item.target > (item.seed ?? 40)) {
        try {
          extraSig = await pm.send.depositLiquidity(pm.marketPda(res.marketId), item.target - (item.seed ?? 40));
        } catch (e) {
          console.log(`topup failed ${res.marketId}: ${(e.message || "").split("\n")[0]}`);
        }
      }
      const after = (await conn.getBalance(kp.publicKey)) / 1e9;
      const entry = {
        marketId: res.marketId,
        strike: item.strike,
        endTs,
        name,
        createdAt: new Date().toISOString(),
        seedPriceBps: bps,
        createSig: res.signature,
        tier: item.tier || "core",
        depthUsdc: item.target ?? item.seed ?? 40,
      };
      if (extraSig) entry.topupSig = extraSig;
      out.push(entry);
      console.log(JSON.stringify({ ...entry, costSol: +(before - after).toFixed(5), days: +days.toFixed(2) }));
    } catch (e) {
      console.log(`FAILED $${item.strike} ${item.date}: ${(e.message || "").split("\n")[0]}`);
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  if (out.length) {
    const p = `${__dirname}/.devnet/seeded.json`;
    let prev = [];
    try {
      prev = JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {}
    fs.writeFileSync(p, JSON.stringify([...out, ...prev], null, 2) + "\n");
    console.log(`wrote ${out.length} entries to ${p}`);
  }
  console.log(`SOL left ${((await conn.getBalance(kp.publicKey)) / 1e9).toFixed(4)}`);
})();
