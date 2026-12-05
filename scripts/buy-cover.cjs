#!/usr/bin/env node
/**
 * Buy one real cover on a live market — the "insurance keeper" transaction.
 *
 *   node scripts/buy-cover.cjs --market 119112909655768 --wallet 6 --payout 125
 *   node scripts/buy-cover.cjs --market 119112909655768 --wallet builder --premium 30 --dry
 *
 * --direction defaults from the buyer side of the cover: NO for a long's cover,
 * YES for a short's. --payout is in mUSDC (1 token pays 1). The premium is
 * solved against the live curve, capped by --maxPremium (default $150).
 *
 * What it writes: docs/covers.json — one line per real cover bought, with the
 * trader it protects, the rule, the premium, the payout and the tx.
 *
 * Env: BUILDER_KEYPAIR (required), RPC_URL, DRY_RUN=1
 */
const fs = require("fs");
const {
  RPC,
  loadWallet,
  client,
  sleep,
  Connection,
} = require("../bot/lib/common.cjs");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const bs58 = require("bs58").default || require("bs58");
const { Keypair, PublicKey } = require("@solana/web3.js");
const { marketState, quoteSwap, premiumForPayout, stateAfter } = require("./quote-lib.cjs");

const argOf = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const COVERS_PATH = process.env.COVERS_PATH || "docs/covers.json";
const DRY = process.env.DRY_RUN === "1" || process.argv.includes("--dry");

function buyerKeypair() {
  const which = argOf("--wallet") ?? "builder";
  if (which === "builder") return { kp: loadWallet(), label: "builder" };
  const pool = JSON.parse(fs.readFileSync(__dirname + "/../app/public/burner-pool.json", "utf8"));
  const idx = Number(which);
  if (!Number.isInteger(idx) || idx < 0 || idx >= pool.wallets.length) {
    throw new Error(`--wallet must be "builder" or 0..${pool.wallets.length - 1}`);
  }
  const kp = Keypair.fromSecretKey(bs58.decode(pool.wallets[idx]));
  return { kp, label: `burner#${idx}` };
}

(async () => {
  const marketId = Number(argOf("--market"));
  if (!Number.isFinite(marketId)) throw new Error("--market <id> is required");
  const direction = argOf("--direction") || "usdcToNo";
  if (!["usdcToNo", "usdcToYes"].includes(direction)) throw new Error("bad --direction");
  const payout = Number(argOf("--payout") || 0);
  const premium = Number(argOf("--premium") || 0);
  const maxPremium = Number(argOf("--maxPremium") || 150);
  const protects = argOf("--protects") || null;
  const note = argOf("--note") || null;

  const conn = new Connection(RPC, "confirmed");
  const { kp, label } = buyerKeypair();
  const pm = client(conn, kp);
  const pda = pm.marketPda(marketId);
  const m = await pm.fetchMarket(pda);
  if (!m) throw new Error(`market ${marketId} not found`);
  const s = marketState(m);
  const name = Buffer.from(m.name).toString("utf8").replace(/\u0000/g, "");
  console.log(`${name} · pda ${pda.toBase58()} · yes ${(s.price * 100).toFixed(2)}% · ${Math.round(s.secondsLeft / 3600)}h left`);

  const sideReserve = direction === "usdcToNo" ? s.y : s.x;
  let premiumMicro;
  if (payout > 0) {
    premiumMicro = premiumForPayout(m, direction, Math.round(payout * 1e6), Math.round(maxPremium * 1e6));
  } else if (premium > 0) {
    premiumMicro = Math.round(premium * 1e6);
  } else throw new Error("give --payout or --premium");
  const q = quoteSwap(m, direction, premiumMicro);
  const after = stateAfter(m, direction, premiumMicro);
  const perToken = q.out > 0 ? premiumMicro / q.out : 0;
  console.log(
    `buy ${(premiumMicro / 1e6).toFixed(2)} mUSDC of ${direction === "usdcToNo" ? "NO" : "YES"} → ` +
      `${(q.out / 1e6).toFixed(2)} tokens · fee ${(q.fee / 1e6).toFixed(2)} · ${(perToken * 100).toFixed(1)}¢/token ` +
      `· YES ${(q.state.price * 100).toFixed(2)}% → ${(after.price * 100).toFixed(2)}% · side reserve $${(sideReserve / 1e6).toFixed(0)}`,
  );
  if (premiumMicro > maxPremium * 1e6) throw new Error(`premium above the $${maxPremium} cap`);
  if (q.out <= 0) throw new Error("quote returned nothing");

  const sol = (await conn.getBalance(kp.publicKey)) / 1e9;
  const ata = getAssociatedTokenAddressSync(
    direction === "usdcToNo" ? m.noMint : m.yesMint,
    kp.publicKey,
  );
  const ataExists = await conn.getAccountInfo(ata).then((i) => Boolean(i));
  console.log(`buyer ${label} ${kp.publicKey.toBase58()} · ${sol.toFixed(4)} SOL · cover ATA ${ataExists ? "exists" : "will be created (0.000754)"}`);

  if (DRY) {
    console.log("dry run — nothing sent");
    return;
  }

  const minOut = Math.floor((q.out * 9_900) / 10_000); // 1% slippage
  const sig = await pm.send.swap(pda, direction, premiumMicro, minOut);
  console.log(`swap ${sig}`);
  await sleep(600);

  // Verify the position the buyer now holds (1 token = 1 mUSDC at settlement).
  const balAfter = await conn.getTokenAccountBalance(ata).catch(() => null);
  const held = balAfter ? Number(balAfter.value.uiAmount) : 0;
  const record = {
    at: new Date().toISOString(),
    marketId,
    name,
    rule: catalogRule(marketId),
    direction,
    buyer: kp.publicKey.toBase58(),
    buyerLabel: label,
    premiumUsdc: Number((premiumMicro / 1e6).toFixed(6)),
    payoutUsdc: Number((q.out / 1e6).toFixed(6)),
    perTokenUsdc: Number((perToken).toFixed(6)),
    heldTokens: held,
    avgPrice: Number(q.avgPrice.toFixed(6)),
    yesPriceBefore: Number(q.state.price.toFixed(6)),
    yesPriceAfter: Number(after.price.toFixed(6)),
    protects,
    note,
    tx: sig,
    solBefore: Number(sol.toFixed(6)),
  };

  let ledger = [];
  try {
    ledger = JSON.parse(fs.readFileSync(COVERS_PATH, "utf8"));
  } catch {
    ledger = [];
  }
  if (!Array.isArray(ledger)) ledger = ledger.covers ?? [];
  ledger.push(record);
  fs.mkdirSync(require("path").dirname(COVERS_PATH), { recursive: true });
  fs.writeFileSync(COVERS_PATH, JSON.stringify(ledger.slice(-200), null, 2) + "\n");
  console.log(`holdings ${held} tokens · covers ledger -> ${COVERS_PATH}`);
  console.log(JSON.stringify(record));
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});

/** The catalogue's settlement rule for this market, when the keeper recorded one. */
function catalogRule(marketId) {
  try {
    const body = JSON.parse(fs.readFileSync(__dirname + "/../app/public/markets.json", "utf8"));
    const list = Array.isArray(body) ? body : body.markets ?? [];
    return list.find((m) => m.marketId === marketId)?.rule ?? "expiry";
  } catch {
    return "expiry";
  }
}
