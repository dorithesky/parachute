// Parachute — B1 gate: prove the pm-AMM devnet loop end to end.
//   stage1: faucet -> create market (cover strike) -> buy NO cover, record txs
//   stage2: wait for expiry -> resolve with Pyth SOL/USD -> claim winnings
// Devnet only. Never point this at mainnet.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
// Pyth SOL/USD as a PriceUpdateV2 account on mainnet (owner: Pyth receiver program).
// Read-only: no key, no cost. The devnet legacy Pyth account is stale (2024).
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const PRICE_RPC = process.env.PRICE_RPC || "https://api.mainnet-beta.solana.com";

const DIR = path.join(__dirname, ".devnet");
const WALLET_FILE = path.join(DIR, "builder.json");
const STATE_FILE = path.join(DIR, process.env.STATE_FILE || "b1-state.json");
const STRIKE_MULT = Number(process.env.STRIKE_MULT || 0.85);
const FORCE_SIDE = process.env.FORCE_SIDE || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadWallet() {
  fs.mkdirSync(DIR, { recursive: true });
  if (fs.existsSync(WALLET_FILE)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  console.log(`created ${WALLET_FILE} (devnet only)`);
  return kp;
}

function marketState(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

async function usdcBalance(conn, owner) {
  try {
    const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
}

async function faucet(conn, owner) {
  const res = await fetch(`${APP}/api/faucet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }),
  });
  const body = await res.json();
  console.log("faucet", res.status, JSON.stringify(body));
  if (res.ok && body.signature) await conn.confirmTransaction(body.signature, "confirmed");
  return body;
}

// Read SOL/USD straight from the on-chain Pyth PriceUpdateV2 account (no API key).
async function pythSolUsd() {
  const conn = new Connection(PRICE_RPC, "confirmed");
  const info = await conn.getAccountInfo(PYTH_SOL_USD);
  if (!info) throw new Error("pyth account not found");
  const d = info.data;
  const verificationLevel = d[40];
  const feedId = d.subarray(41, 73).toString("hex");
  const raw = Number(d.readBigInt64LE(73));
  const conf = Number(d.readBigUInt64LE(81));
  const expo = d.readInt32LE(89);
  const publishTime = Number(d.readBigInt64LE(93));
  return {
    price: raw * Math.pow(10, expo),
    conf: conf * Math.pow(10, expo),
    publishTime,
    verificationLevel,
    feedId: "0x" + feedId,
  };
}

async function ensureSol(conn, kp) {
  let sol = await conn.getBalance(kp.publicKey);
  if (sol >= 0.05 * LAMPORTS_PER_SOL) return sol;
  for (const rpc of [
    "https://solana-devnet.g.alchemy.com/v2/demo",
    process.env.AIRDROP_RPC,
  ].filter(Boolean)) {
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "requestAirdrop", params: [kp.publicKey.toBase58(), 1_000_000_000] }),
      });
      const body = await res.json();
      if (body.result) {
        console.log("airdrop via", rpc, body.result);
        for (let i = 0; i < 20; i++) {
          await sleep(1500);
          sol = await conn.getBalance(kp.publicKey);
          if (sol > 0) break;
        }
        if (sol > 0) return sol;
      } else {
        console.log("airdrop refused", rpc, JSON.stringify(body).slice(0, 160));
      }
    } catch (e) {
      console.log("airdrop error", rpc, e.message.slice(0, 120));
    }
  }
  return conn.getBalance(kp.publicKey);
}

async function stage1() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  console.log("wallet", kp.publicKey.toBase58());

  let sol = await conn.getBalance(kp.publicKey);
  let usdc = await usdcBalance(conn, kp.publicKey);
  console.log("before:", (sol / LAMPORTS_PER_SOL).toFixed(4), "SOL", usdc, "mUSDC");
  if (usdc < 50) await faucet(conn, kp.publicKey);
  sol = await ensureSol(conn, kp);
  usdc = await usdcBalance(conn, kp.publicKey);
  console.log("after :", (sol / LAMPORTS_PER_SOL).toFixed(4), "SOL", usdc, "mUSDC");
  if (usdc < 20) throw new Error("not enough mUSDC after faucet");
  if (sol < 0.05 * LAMPORTS_PER_SOL) throw new Error("not enough devnet SOL");

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  let pyth;
  try {
    pyth = await pythSolUsd();
    console.log(
      "pyth SOL/USD (on-chain mainnet):",
      pyth.price.toFixed(4),
      "conf",
      pyth.conf.toFixed(4),
      "published",
      new Date(pyth.publishTime * 1000).toISOString(),
      "lv",
      pyth.verificationLevel,
    );
  } catch (e) {
    console.log("pyth read failed:", e.message);
  }

  // A cover market: strike 15% below spot, expires in 5 minutes for the gate run.
  const spot = pyth ? pyth.price : 55;
  const strike = Math.floor((spot * STRIKE_MULT) / 0.5) * 0.5;
  const durationSecs = 360; // program requires end_ts > now + 300
  const name = `SOL >= $${strike} at expiry (cover gate)`.slice(0, 64);

  const created = await client.send.createMarket({
    name,
    durationSecs,
    initialPriceBps: 1500, // 15% YES: a deep-OTM cover, NO ~85c
    depositUsdc: 50,
  });
  console.log("createMarket", created);

  const market = new PublicKey(created.marketPda);
  let m = await client.fetchMarket(market);
  const before = marketState(m);
  console.log("YES before", (before.price * 100).toFixed(2) + "%");

  // Buy the cover = NO tokens. 5 mUSDC in, exact quote off 98% of the input.
  const amountIn = 5_000_000;
  const { output } = estimateSwapOutput(before.x, before.y, before.lEff, amountIn * 0.98, "no");
  const minOut = Math.floor(output * 0.99);
  const swapSig = await client.send.swap(market, "usdcToNo", amountIn, minOut);
  console.log("swap(usdcToNo)", swapSig);

  await sleep(1500);
  m = await client.fetchMarket(market);
  const noAta = getAssociatedTokenAddressSync(client.noMint(market), kp.publicKey);
  const noBal = await conn.getTokenAccountBalance(noAta);
  const after = marketState(m);
  console.log("NO balance", noBal.value.uiAmountString, "· YES now", (after.price * 100).toFixed(2) + "%");
  console.log("endTs", new Date(m.endTs.toNumber() * 1000).toISOString());

  const state = {
    programId: PROGRAM_ID.toBase58(),
    usdcMint: USDC_MINT.toBase58(),
    builder: kp.publicKey.toBase58(),
    marketId: created.marketId,
    marketPda: created.marketPda,
    name,
    strike,
    pythPriceAtCreate: pyth ? pyth.price : null,
    endTs: m.endTs.toNumber(),
    txs: { createMarket: created.signature, buyNoCover: swapSig },
    cover: { usdcIn: amountIn / 1e6, noTokens: Number(noBal.value.uiAmountString) },
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log("state ->", STATE_FILE);
  console.log(`app link: ${APP}/market/${created.marketId}`);
}

async function stage2() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const market = new PublicKey(state.marketPda);

  let m = await client.fetchMarket(market);
  const wait = m.endTs.toNumber() + 3 - Math.floor(Date.now() / 1000);
  if (wait > 0) {
    console.log(`market ends in ${wait}s — waiting`);
    await sleep((wait + 2) * 1000);
    m = await client.fetchMarket(market);
  }
  if (m.resolved) throw new Error("already resolved: " + m.winningSide);

  const pyth = await pythSolUsd();
  console.log("pyth SOL/USD at resolution:", pyth.price.toFixed(4), "strike", state.strike);
  const side = FORCE_SIDE || (pyth.price < state.strike ? "no" : "yes");

  const resolveSig = await client.send.resolveMarket(market, side);
  console.log("resolveMarket", side, resolveSig);
  await sleep(1500);

  const before = await usdcBalance(conn, kp.publicKey);
  const claimSig = await client.send.claimWinnings(market);
  console.log("claimWinnings", claimSig);
  await sleep(1500);
  const after = await usdcBalance(conn, kp.publicKey);
  console.log(`mUSDC ${before} -> ${after}`);

  m = await client.fetchMarket(market);
  state.txs.resolveMarket = resolveSig;
  state.txs.claimWinnings = claimSig;
  state.resolution = { side, pythPrice: pyth.price, winningSide: m.winningSide };
  state.usdcBeforeClaim = before;
  state.usdcAfterClaim = after;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(JSON.stringify(state.txs, null, 2));
}

const stage = process.argv[2] || "stage1";
(stage === "stage2" ? stage2() : stage1()).catch((e) => {
  console.error(e);
  process.exit(1);
});
