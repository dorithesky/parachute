#!/usr/bin/env node
/**
 * Parachute keeper — market opener.
 *
 * Keeps a live strike grid of binary pm-AMM markets around SOL spot: each is a
 * cover market "SOL >= $X at <expiry>". Longs buy NO, shorts buy YES.
 * Runs free on a GitHub Actions cron; every line it prints is a public log.
 *
 * Env: BUILDER_KEYPAIR (devnet secret), RPC_URL, PRICE_RPC, GRID_SIZE, SEED_USDC
 */
const fs = require("fs");
const {
  RPC,
  loadWallet,
  client,
  readPythSol,
  seedPriceBps,
  readCatalog,
  writeCatalog,
  marketName,
  ensureUsdc,
  sleep,
  Connection,
} = require("./lib/common.cjs");

const GRID_SIZE = Number(process.env.GRID_SIZE || 8);
const SEED_USDC = Number(process.env.SEED_USDC || 40);
const EXPIRY_HOURS = Number(process.env.EXPIRY_HOURS || 24);
const MIN_LIVE = Number(process.env.MIN_LIVE || 6);

// strikes as a fraction of spot. ±10%: the band a 5x–20x perp liquidation sits in.
const GRID = [0.9, 0.925, 0.95, 0.975, 1.025, 1.05, 1.075, 1.1];

function roundStrike(p) {
  return Math.round(p * 2) / 2; // to the nearest $0.50
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  const pm = client(conn, kp);
  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);

  const pyth = await readPythSol();
  const ageMin = ((Date.now() / 1000 - pyth.publishTime) / 60).toFixed(1);
  console.log(`pyth SOL/USD $${pyth.price.toFixed(2)} (published ${ageMin} min ago, level ${pyth.verificationLevel})`);
  if (pyth.verificationLevel !== 1) console.log("::warning::pyth price is not fully verified");

  const usdc = await ensureUsdc(conn, kp.publicKey, 200);
  const lamports = await conn.getBalance(kp.publicKey);
  const sol = lamports / 1e9;
  console.log(`balance ${usdc} mUSDC · ${sol.toFixed(3)} SOL`);
  // each market costs ~0.018 SOL of rent; never spend the last of the fee money
  const solBudget = Math.max(0, Math.floor((sol - 0.05) / 0.02));

  const catalog = readCatalog();
  // Live = not expired, still readable on chain.
  const live = [];
  for (const entry of catalog) {
    const pda = pm.marketPda(entry.marketId);
    const m = await pm.fetchMarket(pda).catch(() => null);
    if (!m) continue;
    const endTs = m.endTs.toNumber();
    if (!m.resolved && endTs > Date.now() / 1000) live.push({ ...entry, endTs });
    else if (m.resolved && !entry.hidden) { entry.hidden = true; } // archived: settled, drop from the app
    await sleep(120);
  }
  const visibleLive = live.filter((m) => !m.hidden);
  console.log(`catalogue: ${catalog.length} markets, ${visibleLive.length} live (+${live.length - visibleLive.length} archived)`);

  const toCreate = Math.max(0, MIN_LIVE - visibleLive.length);
  const now = Math.floor(Date.now() / 1000);
  const endTs = now + EXPIRY_HOURS * 3600;
  const endIso = new Date(endTs * 1000).toISOString().slice(0, 10);

  const candidates = [];
  for (const mult of GRID) {
    const strike = roundStrike(pyth.price * mult);
    if (visibleLive.some((m) => Math.abs(m.strike - strike) < 0.6)) continue;
    candidates.push({ strike, mult });
  }
  // Nearest-to-spot first: the strikes most positions actually need.
  candidates.sort((a, b) => Math.abs(a.mult - 1) - Math.abs(b.mult - 1));

  const created = [];
  const maxAffordable = Math.max(0, Math.floor((usdc - 20) / SEED_USDC));
  const budgeted = Math.min(toCreate, GRID_SIZE, maxAffordable, solBudget);
  if (solBudget === 0) console.log("devnet SOL is too low to open new markets — settle and wait for a top-up");
  if (budgeted < Math.min(toCreate, GRID_SIZE)) console.log(`mUSDC budget allows ${budgeted} new markets`);
  for (const c of candidates.slice(0, budgeted)) {
    const bps = seedPriceBps(pyth.price, c.strike, EXPIRY_HOURS / 24);
    const name = marketName(c.strike, "cover", endIso);
    try {
      const res = await pm.send.createMarket({
        name,
        durationSecs: EXPIRY_HOURS * 3600,
        initialPriceBps: bps,
        depositUsdc: SEED_USDC,
      });
      console.log(
        `created market ${res.marketId} ${name} seed ${SEED_USDC} mUSDC @ ${bps / 100}% YES · ${res.signature}`,
      );
      created.push({
        marketId: res.marketId,
        strike: c.strike,
        endTs,
        name,
        createdAt: new Date().toISOString(),
        seedPriceBps: bps,
        createSig: res.signature,
      });
      await sleep(700);
    } catch (e) {
      console.log(`::error::create failed for $${c.strike}: ${(e.message || "").split("\n")[0]}`);
    }
  }

  if (created.length > 0) {
    writeCatalog([...created, ...catalog]);
    console.log(`catalogue updated (+${created.length}) -> ${process.env.CATALOG_PATH || "app/public/markets.json"}`);
  } else {
    console.log("nothing to create");
  }

  const summary = { at: new Date().toISOString(), spot: pyth.price, live: live.length, created };
  fs.appendFileSync("bot/last-create.json", JSON.stringify(summary) + "\n");
  console.log(JSON.stringify(summary));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
