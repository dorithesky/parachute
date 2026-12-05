#!/usr/bin/env node
/**
 * Parachute keeper — traction ledger.
 *
 * Reads the on-chain history of every Parachute market and publishes
 * `app/public/stats.json`: how many cover trades happened, how many wallets
 * signed, how much mUSDC moved through the market vaults, and how much of that
 * was the 2% pool fee. Devnet play money, real ledger.
 *
 *   node bot/traction.cjs [maxTxPerMarket]
 */
const fs = require("fs");
const { RPC, client, loadWallet, readCatalog, USDC_MINT, Connection } = require("./lib/common.cjs");

const MAX_TX = Number(process.argv[2] || 120);
const USDC = USDC_MINT.toBase58();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  const pm = client(conn, kp);
  const catalog = readCatalog();
  const seen = new Set();
  let actions = 0;
  let swaps = 0;
  let deposits = 0;
  let claims = 0;
  const wallets = new Set();
  let volume = 0;
  const perMarket = [];

  for (const entry of catalog) {
    const pda = pm.marketPda(entry.marketId);
    let sigs = [];
    try {
      sigs = await conn.getSignaturesForAddress(pda, { limit: MAX_TX });
    } catch (e) {
      console.log(`market ${entry.marketId}: signatures failed (${(e.message || "").split("\n")[0]})`);
      await sleep(400);
      continue;
    }
    let mSwaps = 0;
    let mVolume = 0;
    for (const s of sigs) {
      if (!s.signature || seen.has(s.signature)) continue;
      seen.add(s.signature);
      let tx = null;
      for (let attempt = 0; attempt < 3 && !tx; attempt++) {
        try {
          tx = await conn.getParsedTransaction(s.signature, {
            maxSupportedTransactionVersion: 0,
            commitment: "confirmed",
          });
        } catch (e) {
          await sleep(600 * (attempt + 1));
        }
      }
      if (!tx) continue;
      const logs = tx.meta?.logMessages ?? [];
      const has = (name) => logs.some((l) => l.includes(`Instruction: ${name}`));
      const keys = tx.transaction?.message?.accountKeys ?? [];
      const signerKey = keys.find?.((k) => (typeof k === "object" ? k.signer : false));
      const payerKey = signerKey
        ? typeof signerKey === "string"
          ? signerKey
          : signerKey.pubkey?.toBase58?.() ?? String(signerKey.pubkey)
        : null;
      if (payerKey) wallets.add(payerKey);
      let kind = "other";
      if (has("Swap")) {
        kind = "swap";
        mSwaps += 1;
        swaps += 1;
      } else if (has("DepositLiquidity")) {
        kind = "deposit";
        deposits += 1;
      } else if (has("ClaimWinnings")) {
        kind = "claim";
        claims += 1;
      } else if (has("ResolveMarket")) {
        kind = "resolve";
      } else if (logs.some((l) => l.includes("Instruction: InitializeMarket"))) {
        kind = "create";
      }
      if (kind !== "create") actions += 1;
      // mUSDC moved through this market's vault in this tx
      const pre = tx.meta?.preTokenBalances ?? [];
      const post = tx.meta?.postTokenBalances ?? [];
      let flow = 0;
      for (const p of post) {
        if (p.mint !== USDC) continue;
        const before = pre.find((q) => q.accountIndex === p.accountIndex)?.uiTokenAmount?.uiAmount ?? 0;
        const after = p.uiTokenAmount?.uiAmount ?? 0;
        flow += Math.abs(after - before);
      }
      // A swap moves mUSDC in and tokens out of two vaults; halve to stay conservative.
      if (kind === "swap") {
        mVolume += flow / 2;
        volume += flow / 2;
      }
      await sleep(110);
    }
    const m = await pm.fetchMarket(pda).catch(() => null);
    perMarket.push({
      marketId: entry.marketId,
      strike: entry.strike,
      endTs: entry.endTs,
      swaps: mSwaps,
      volumeUsdc: Math.round(mVolume),
      resolved: m ? m.resolved : null,
    });
  }

  const settled = perMarket.filter((m) => m.resolved).length;
  const live = perMarket.filter((m) => m.resolved === false).length;
  const stats = {
    generatedAt: new Date().toISOString(),
    days: 1,
    markets: catalog.length,
    liveMarkets: live,
    actions,
    swaps,
    uniqueWallets: wallets.size,
    volumeUsdc: Math.round(volume * 100) / 100,
    feesUsdc: Math.round(volume * 0.02 * 100) / 100,
    settled,
    claims,
    deposits,
    note: `last ${MAX_TX} txs per market; volume is mUSDC through the market vaults; fees = 2% of swap volume.`,
    byMarket: perMarket,
  };
  const out = process.env.STATS_PATH || "app/public/stats.json";
  fs.writeFileSync(out, JSON.stringify(stats, null, 2) + "\n");
  console.log(JSON.stringify({ ...stats, byMarket: undefined }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
