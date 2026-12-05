#!/usr/bin/env node
/**
 * Parachute keeper — market opener (v2).
 *
 * Two tiers:
 *  - CORE: long-dated markets the app always shows (created ahead of judging,
 *    e.g. the six 2026-12-17 strikes). Never recreated automatically.
 *  - FRONT: one short-dated market at the 10x-long liquidation strike, opened
 *    only when no market expires within FRONT_WITHIN_HOURS. This is what keeps
 *    the first screen cheap (a 48h cover costs 8¢ per $1 instead of 30¢).
 *
 * The front tier is SOL-bound (each market costs ~0.028 SOL of rent), so the
 * keeper opens one only when the builder can afford it, and says so otherwise.
 *
 * Env: BUILDER_KEYPAIR, RPC_URL, PRICE_RPC,
 *      FRONT_HOURS=48 FRONT_SEED=400 FRONT_WITHIN_HOURS=36 MIN_SOL=0.03
 *
 * Policy: `bot/keeper-policy.json` decides whether the automatic opener may run
 * at all. `frontEnabled=false` (the judging window 2026-12-06..12-15) means the
 * keeper settles, archives and reports but never opens a market; slots A/B are
 * opened by hand with `--force`, and that is written to bot/last-create.json.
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
  ensureUsdc,
  sleep,
  Connection,
} = require("./lib/common.cjs");

const POLICY_PATH = process.env.KEEPER_POLICY || "bot/keeper-policy.json";
/** The opener policy, or a fail-closed default when the file is unreadable. */
function readPolicy() {
  const fallback = { frontEnabled: false, minSol: 0.0312, settleReserve: 0.0034 };
  try {
    const body = JSON.parse(fs.readFileSync(POLICY_PATH, "utf8"));
    return {
      frontEnabled: body.frontEnabled === true,
      minSol: Number.isFinite(body.minSol) ? body.minSol : fallback.minSol,
      settleReserve: Number.isFinite(body.settleReserve)
        ? body.settleReserve
        : fallback.settleReserve,
      source: POLICY_PATH,
    };
  } catch (e) {
    return { ...fallback, source: `${POLICY_PATH} (missing — fail-closed)` };
  }
}
const POLICY = readPolicy();
const FORCE = process.argv.includes("--force");
const FRONT_HOURS = Number(process.env.FRONT_HOURS || 48);
const FRONT_SEED = Number(process.env.FRONT_SEED || 400);
const FRONT_WITHIN_HOURS = Number(process.env.FRONT_WITHIN_HOURS || 36);
const MIN_SOL = Number(process.env.MIN_SOL || POLICY.minSol);
const MMR = 0.005;

const roundStrike = (p) => Math.ceil(p * 2) / 2; // up to the nearest $0.50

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
  const sol = (await conn.getBalance(kp.publicKey)) / 1e9;
  console.log(`balance ${usdc} mUSDC · ${sol.toFixed(4)} SOL`);

  const catalog = readCatalog();
  const now = Date.now() / 1000;
  const live = [];
  for (const entry of catalog) {
    const pda = pm.marketPda(entry.marketId);
    const m = await pm.fetchMarket(pda).catch(() => null);
    if (!m) continue;
    const endTs = m.endTs.toNumber();
    if (!m.resolved && endTs > now) {
      live.push({ ...entry, endTs });
    } else if ((m.resolved || endTs <= now) && !entry.hidden) {
      entry.hidden = true; // archived: expired, drop from the app
    }
    await sleep(120);
  }
  const visible = live.filter((m) => !m.hidden);
  const soonest = visible.reduce((a, b) => (a && a.endTs < b.endTs ? a : b), null);
  const hoursToNext = soonest ? (soonest.endTs - now) / 3600 : Infinity;
  console.log(
    `catalogue: ${catalog.length} markets, ${visible.length} live, next expiry in ${
      Number.isFinite(hoursToNext) ? hoursToNext.toFixed(1) + "h" : "none"
    }`,
  );

  // Policy gate: during the judging window the keeper never opens on its own.
  if (!POLICY.frontEnabled && !FORCE) {
    console.log(
      `opener disabled by ${POLICY.source} (frontEnabled=false) — no market opened. ` +
        `Slots A/B use --force. Next expiry in ${
          Number.isFinite(hoursToNext) ? hoursToNext.toFixed(1) + "h" : "none"
        }.`,
    );
    writeCatalog(catalog);
    fs.appendFileSync(
      "bot/last-create.json",
      JSON.stringify({
        at: new Date().toISOString(),
        spot: pyth.price,
        live: visible.length,
        sol,
        usdc,
        opened: false,
        reason: "policy:frontEnabled=false",
      }) + "\n",
    );
    return;
  }
  if (FORCE) console.log(`--force: bypassing keeper-policy (${POLICY.source}) for one manual create`);

  // Front tier: only when nothing short-dated is live.
  if (hoursToNext >= FRONT_WITHIN_HOURS) {
    const liq10x = (pyth.price * (1 - 1 / 10)) / (1 - MMR);
    const strike = roundStrike(liq10x + 0.05);
    if (sol < MIN_SOL) {
      console.log(
        `::warning::no short-dated market is live and builder SOL is ${sol.toFixed(4)} (< ${MIN_SOL}) — front tier skipped`,
      );
    } else if (usdc < FRONT_SEED + 20) {
      console.log(`::warning::not enough mUSDC for a ${FRONT_SEED} mUSDC front market (${usdc})`);
    } else if (visible.some((m) => Math.abs(m.strike - strike) < 0.6 && m.endTs - now < FRONT_HOURS * 3600)) {
      console.log(`front strike ${strike} already live`);
    } else {
      const bps = seedPriceBps(pyth.price, strike, FRONT_HOURS / 24);
      const name = `SOL ≥ $${strike} at ${FRONT_HOURS}h`;
      try {
        const res = await pm.send.createMarket({
          name,
          durationSecs: FRONT_HOURS * 3600,
          initialPriceBps: bps,
          depositUsdc: FRONT_SEED,
        });
        const entry = {
          marketId: res.marketId,
          strike,
          endTs: Math.floor(now + FRONT_HOURS * 3600),
          name,
          createdAt: new Date().toISOString(),
          seedPriceBps: bps,
          createSig: res.signature,
          tier: "front",
          depthUsdc: FRONT_SEED,
        };
        catalog.unshift(entry);
        console.log(`created front market ${res.marketId} ${name} seed ${FRONT_SEED} mUSDC @ ${bps / 100}% YES · ${res.signature}`);
      } catch (e) {
        console.log(`::error::front create failed: ${(e.message || "").split("\n")[0]}`);
      }
    }
  } else {
    console.log(`short-dated market already live (${soonest?.name}) — no front market needed`);
  }

  // Archive anything resolved/expired, keep the catalogue tidy.
  writeCatalog(catalog);
  const summary = {
    at: new Date().toISOString(),
    spot: pyth.price,
    live: visible.length,
    sol,
    usdc,
    forced: FORCE || undefined,
    policy: POLICY.source,
  };
  fs.appendFileSync("bot/last-create.json", JSON.stringify(summary) + "\n");
  console.log(JSON.stringify(summary));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
