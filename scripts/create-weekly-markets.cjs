// Open the weekly tier of the strike grid (a second expiry so the demo has live
// markets even between daily refreshes).
const { Connection, PublicKey, Keypair } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const fs = require("fs");

const SEED = Number(process.env.SEED_USDC || 22);
const HOURS = Number(process.env.EXPIRY_HOURS || 168);
const MULTS = (process.env.MULTS || "0.9,0.95,1.05,1.1").split(",").map(Number);

function seedBps(spot, strike, days) {
  const sigma = 0.9;
  const t = Math.max(days / 365, 1 / (48 * 365));
  const z = Math.log(spot / strike) / (sigma * Math.sqrt(t));
  const cdf = (x) => {
    const k = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989423 * Math.exp((-x * x) / 2);
    const p = d * k * (0.3193815 + k * (-0.3565638 + k * (1.781478 + k * (-1.821256 + k * 1.330274))));
    return x > 0 ? 1 - p : p;
  };
  return Math.min(9500, Math.max(500, Math.round(cdf(z) * 10000)));
}

(async () => {
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))),
  );
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const pm = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" }),
    new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
    new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  );
  const spot = 57.4; // refreshed from the market grid below
  const catalogPath = "../app/public/markets.json";
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const endTs = Math.floor(Date.now() / 1000) + HOURS * 3600;
  const endIso = new Date(endTs * 1000).toISOString().slice(0, 10);
  const created = [];
  for (const mult of MULTS) {
    const strike = Math.round(spot * mult * 2) / 2;
    const name = `SOL ≥ $${strike} at ${endIso}`.slice(0, 64);
    const bps = seedBps(spot, strike, HOURS / 24);
    const res = await pm.send.createMarket({
      name,
      durationSecs: HOURS * 3600,
      initialPriceBps: bps,
      depositUsdc: SEED,
    });
    console.log(`weekly ${res.marketId} ${name} seed ${SEED} @ ${bps / 100}% YES · ${res.signature}`);
    created.push({
      marketId: res.marketId,
      strike,
      endTs,
      name,
      createdAt: new Date().toISOString(),
      seedPriceBps: bps,
      createSig: res.signature,
      weekly: true,
    });
    await new Promise((r) => setTimeout(r, 800));
  }
  fs.writeFileSync(catalogPath, JSON.stringify([...created, ...catalog], null, 2) + "\n");
  console.log(`catalogue ${created.length} added`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
