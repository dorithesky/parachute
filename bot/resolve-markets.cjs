#!/usr/bin/env node
/**
 * Parachute keeper — resolver.
 *
 * For every expired cover market: read the Pyth SOL/USD account on-chain
 * (mainnet PriceUpdateV2, no API key), decide YES/NO against the strike the
 * market is named after, call resolveMarket, then recycle the market's
 * liquidity back into the builder wallet.
 *
 * The settlement rule is public and mechanical:
 *     SOL/USD (Pyth) < strike  -> NO wins   (longs get their cover)
 *     SOL/USD (Pyth) >= strike -> YES wins
 *
 * Env: BUILDER_KEYPAIR, RPC_URL, PRICE_RPC, DRY_RUN=1
 */
const fs = require("fs");
const path = require("path");
const {
  RPC,
  loadWallet,
  client,
  readPythSol,
  readCatalog,
  writeCatalog,
  sleep,
  Connection,
} = require("./lib/common.cjs");

const { evaluateTouch, evidenceMemo } = require("./lib/touch.cjs");

const DRY_RUN = process.env.DRY_RUN === "1";
const LEDGER_PATH = process.env.LEDGER_PATH || "docs/resolutions.json";
const GRACE_SECS = Number(process.env.GRACE_SECS || 20);

function strikeFromName(rawName) {
  const name = Buffer.from(rawName).toString("utf8").replace(/\u0000/g, "");
  const m = name.match(/\$\s*([0-9]+(?:\.[0-9]+)?)/);
  return m ? Number(m[1]) : null;
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadWallet();
  const pm = client(conn, kp);
  console.log(`resolver wallet ${kp.publicKey.toBase58()}`);

  const pyth = await readPythSol();
  const ageMin = ((Date.now() / 1000 - pyth.publishTime) / 60).toFixed(1);
  console.log(`pyth SOL/USD $${pyth.price.toFixed(4)} (published ${ageMin} min ago, level ${pyth.verificationLevel})`);

  const catalog = readCatalog();
  if (catalog.length === 0) {
    console.log("catalogue is empty — nothing to resolve");
    return;
  }

  const now = Date.now() / 1000;
  const results = [];

  for (const entry of catalog) {
    const pda = pm.marketPda(entry.marketId);
    let m = await pm.fetchMarket(pda).catch(() => null);
    if (!m) {
      console.log(`#${entry.marketId} missing on chain, skipping`);
      continue;
    }
    const endTs = m.endTs.toNumber();
    if (endTs + GRACE_SECS > now) continue;

    if (m.resolved) {
      // Already settled: record it in the catalogue and recover liquidity once
      // (the program refuses withdrawLiquidity after resolution, so recovery is
      // claim_lp_residuals + claim_winnings; a second pass has nothing to take).
      entry.resolved = true;
      entry.winningSide = m.winningSide === 2 ? "no" : "yes";
      if (!entry.recovered && (entry.recoveryTries || 0) < 2) {
        const recycled = await recycle(pm, pda, entry.marketId, true);
        entry.recoveryTries = (entry.recoveryTries || 0) + 1;
        if (recycled) {
          entry.recovered = true;
          results.push({ marketId: entry.marketId, action: "recycled", ...recycled });
        }
      }
      continue;
    }

    const strike = strikeFromName(m.name) ?? entry.strike;
    if (!Number.isFinite(strike)) {
      console.log(`#${entry.marketId} has no parseable strike, skipping`);
      continue;
    }

    // ---- settlement rule -------------------------------------------------
    // `expiry` (default): Pyth SOL/USD at expiry vs strike.
    // `touch-*`: the barrier rule in docs/rules.md — min(low) / max(high) of
    // Coinbase 1-minute SOL-USD candles between the market's creation and its
    // expiry. An unreadable rule is never guessed: settle nothing, warn.
    const rule = typeof entry.rule === "string" ? entry.rule : "expiry";
    let side;
    let evidence = null;
    let touch = null;
    if (rule === "expiry") {
      side = pyth.price < strike ? "no" : "yes";
    } else if (rule === "touch-below" || rule === "touch-above") {
      const startTs = Date.parse(entry.windowStart || entry.createdAt) / 1000;
      if (!Number.isFinite(startTs)) {
        console.log(`::warning::#${entry.marketId} is ${rule} but has no windowStart — not resolving`);
        continue;
      }
      touch = await evaluateTouch(rule, strike, startTs, endTs).catch((e) => {
        console.log(`::warning::#${entry.marketId} touch evaluation failed: ${e.message}`);
        return null;
      });
      if (!touch) continue;
      side = touch.triggered ? "yes" : "no";
      evidence = evidenceMemo(touch, strike);
    } else {
      console.log(`::warning::#${entry.marketId} has unknown rule \"${rule}\" — not resolving`);
      continue;
    }

    console.log(
      `#${entry.marketId} ended ${new Date(endTs * 1000).toISOString()} · rule ${rule} · strike $${strike} · ` +
        (touch
          ? `${touch.rule === "touch-above" ? "high" : "low"} $${touch.observed.toFixed(2)} at ${touch.observedAt} (${touch.samples} candles) · `
          : `pyth $${pyth.price.toFixed(4)} · `) +
        `-> ${side.toUpperCase()} wins`,
    );

    if (DRY_RUN) {
      results.push({ marketId: entry.marketId, strike, pyth: pyth.price, rule, side, evidence, touch, dryRun: true });
      continue;
    }

    try {
      const sig = evidence ? await resolveWithMemo(pm, kp, pda, side, evidence) : await pm.send.resolveMarket(pda, side);
      console.log(`  resolveMarket(${side}) ${sig}`);
      const rec = await recycle(pm, pda, entry.marketId, true);
      results.push({ marketId: entry.marketId, strike, pyth: pyth.price, rule, side, evidence, touch, resolveSig: sig, ...rec });
      entry.resolved = true;
      entry.winningSide = side;
      entry.resolveSig = sig;
      entry.resolvedPyth = pyth.price;
      if (touch) entry.touchEvidence = { observed: touch.observed, at: touch.observedAt, samples: touch.samples, query: touch.query };
      await sleep(900);
    } catch (e) {
      console.log(`::error::resolve failed for #${entry.marketId}: ${(e.message || "").split("\n")[0]}`);
    }
  }

  writeCatalog(catalog);
  appendLedger(results, pyth);
  const summary = { at: new Date().toISOString(), spot: pyth.price, actions: results.length, results };
  fs.appendFileSync("bot/last-resolve.json", JSON.stringify(summary) + "\n");
  console.log(JSON.stringify(summary));
}

/** Public settlement ledger the app links to: what price, what side, which tx. */
function appendLedger(results, pyth) {
  if (DRY_RUN || results.length === 0) return;
  let ledger = [];
  try {
    ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
  } catch {
    ledger = [];
  }
  for (const r of results) {
    if (!r.resolveSig) continue;
    ledger.push({
      at: new Date().toISOString(),
      marketId: r.marketId,
      strike: r.strike,
      pythSolUsd: r.pyth,
      pythAccount: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
      winningSide: r.side,
      rule: r.rule ?? "expiry",
      ruleText:
        r.rule === "touch-below"
          ? "YES if Coinbase 1m low <= strike any minute between windowStart and endTs"
          : r.rule === "touch-above"
            ? "YES if Coinbase 1m high >= strike any minute between windowStart and endTs"
            : "SOL/USD (Pyth) < strike -> NO, else YES",
      evidence: r.evidence ?? null,
      observed: r.touch ? { value: r.touch.observed, at: r.touch.observedAt, samples: r.touch.samples, query: r.touch.query } : null,
      resolveSig: r.resolveSig,
      payoutSig: r.claimSig || null,
    });
  }
  fs.mkdirSync(require("path").dirname(LEDGER_PATH), { recursive: true });
  fs.writeFileSync(LEDGER_PATH, JSON.stringify(ledger.slice(-200), null, 2) + "\n");
  console.log(`ledger updated (${ledger.length} settlements) -> ${LEDGER_PATH}`);
}

/**
 * Recover the keeper's liquidity.
 *
 * Before expiry: burn the LP shares (withdrawLiquidity).
 * After expiry the program rejects withdrawLiquidity, so the documented path is
 * claim_lp_residuals (mints the pending YES+NO the LP is owed) followed by
 * claim_winnings on the side that won (1 mUSDC per token). The losing tokens are
 * worth zero, which is exactly why a cover can pay.
 */
async function recycle(pm, pda, marketId, resolved) {
  const owner = pm.walletPubkey();
  const out = {};
  try {
    if (!resolved) {
      const lp = await pm.fetchLpPosition(pda, owner);
      if (lp && lp.shares && !lp.shares.isZero()) {
        out.withdrawSig = await pm.send.withdrawLiquidity(pda, lp.shares);
        console.log(`  withdrawLiquidity ${out.withdrawSig}`);
        await sleep(700);
        const residual = await pm.send.claimLpResiduals(pda).catch(() => null);
        if (residual) out.residualSig = residual;
      }
      return Object.keys(out).length ? out : null;
    }

    // resolved: residuals, then redeem the winning side
    const residual = await pm.send.claimLpResiduals(pda).catch((e) => {
      console.log(`  claimLpResiduals: ${(e.message || "").split("\n")[0]}`);
      return null;
    });
    if (residual) {
      out.residualSig = residual;
      console.log(`  claimLpResiduals ${residual}`);
      await sleep(700);
    }
    const claimed = await pm.send.claimWinnings(pda).catch((e) => {
      console.log(`  claimWinnings: ${(e.message || "").split("\n")[0]}`);
      return null;
    });
    if (claimed) {
      out.claimSig = claimed;
      console.log(`  claimWinnings ${claimed}`);
    }
  } catch (e) {
    console.log(`  recycle skipped for #${marketId}: ${(e.message || "").split("\n")[0]}`);
  }
  return Object.keys(out).length ? out : null;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Resolve with the rule evidence in a memo instruction in the same transaction.
 * The memo is the public proof string (`rule=... min=... at=... src=...`); it
 * costs 5,000 lamports and makes the settlement re-checkable from the tx alone.
 */
async function resolveWithMemo(pm, kp, pda, side, memo) {
  const { ComputeBudgetProgram, PublicKey, TransactionInstruction } = require("@solana/web3.js");
  const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
  const memoIx = new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.from(memo, "utf8"),
  });
  const ix = await pm.ix.resolveMarket({ signer: kp.publicKey, market: pda, side });
  return pm.sendIxs([
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    memoIx,
    ix,
  ]);
}
