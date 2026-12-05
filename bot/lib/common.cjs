// Shared plumbing for the Parachute keeper (devnet only).
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const bs58 = require("bs58").default || require("bs58");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PRICE_RPC = process.env.PRICE_RPC || "https://api.mainnet-beta.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

// The catalogue the web app reads. GitHub Actions runs from the repo root.
const CATALOG_PATH = process.env.CATALOG_PATH || path.join("app", "public", "markets.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadWallet() {
  const raw = process.env.BUILDER_KEYPAIR;
  if (!raw) throw new Error("BUILDER_KEYPAIR is not set (JSON array or base58 secret key)");
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed)));
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed));
}

function client(connection, keypair) {
  const provider = new AnchorProvider(connection, new Wallet(keypair), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

/** SOL/USD from the Pyth PriceUpdateV2 account on mainnet — no API key. */
async function readPythSol() {
  const conn = new Connection(PRICE_RPC, "confirmed");
  const info = await conn.getAccountInfo(PYTH_SOL_USD);
  if (!info) throw new Error("Pyth SOL/USD account not found");
  const d = info.data;
  const price = Number(d.readBigInt64LE(73)) * Math.pow(10, d.readInt32LE(89));
  const publishTime = Number(d.readBigInt64LE(93));
  return { price, publishTime, verificationLevel: d[40] };
}

/**
 * Seed probability for "SOL >= strike at expiry": a lognormal estimate with
 * 90% annualised vol, clamped to the program's 1%..99% range. The AMM takes
 * over from there — this only decides where the market opens.
 */
function seedPriceBps(spot, strike, daysToExpiry) {
  const sigma = 0.9; // annualised vol
  const t = Math.max(daysToExpiry / 365, 1 / (48 * 365)); // years
  const z = Math.log(spot / strike) / (sigma * Math.sqrt(t));
  const p = normalCdf(z);
  return Math.min(9500, Math.max(500, Math.round(p * 10000)));
}

function normalCdf(z) {
  // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

function readCatalog() {
  try {
    const body = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    const list = Array.isArray(body) ? body : body.markets || [];
    return list;
  } catch {
    return [];
  }
}

function writeCatalog(list) {
  const clean = list
    .filter((m) => Number.isFinite(m.marketId) && Number.isFinite(m.strike))
    .sort((a, b) => b.marketId - a.marketId)
    .slice(0, 80);
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(clean, null, 2) + "\n");
  return clean;
}

/** Ask the pm-AMM faucet for mUSDC when the keeper's balance is low (1/hour/wallet). */
async function ensureUsdc(connection, owner, minUsdc = 200) {
  const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  const bal = await connection
    .getTokenAccountBalance(ata)
    .then((b) => Number(b.value.uiAmount ?? 0))
    .catch(() => 0);
  if (bal >= minUsdc) return bal;
  try {
    const res = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58() }),
    });
    const body = await res.json();
    console.log(`faucet ${res.status}: ${JSON.stringify(body).slice(0, 140)}`);
    if (res.ok && body.signature) await connection.confirmTransaction(body.signature, "confirmed");
  } catch (e) {
    console.log(`faucet unavailable: ${(e.message || "").split("\n")[0]}`);
  }
  return connection
    .getTokenAccountBalance(ata)
    .then((b) => Number(b.value.uiAmount ?? 0))
    .catch(() => 0);
}

function marketName(strike, kind, endIso) {
  const name = `SOL ≥ $${strike} at ${endIso}`;
  return name.slice(0, 64);
}

module.exports = {
  RPC,
  PROGRAM_ID,
  USDC_MINT,
  CATALOG_PATH,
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
  PublicKey,
};
