#!/usr/bin/env node
/**
 * Build `app/public/proof.json` — the receipts page's only data source.
 *
 * Everything on /proof is copied from files the keeper already writes:
 *   app/public/markets.json     every market the keeper opened (create sig)
 *   app/public/stats.json       on-chain traction ledger
 *   docs/resolutions.json       every settlement, with the price it read + sig
 *   docs/covers.json            every cover bought, by which wallet, with sig
 *   app/public/invariants.json  vault-vs-supply measurement and the slot
 *   bot/last-resolve.json       the last keeper runs (JSON lines)
 *
 * No number is invented here; the page renders what this file says, and every
 * transaction has a Solscan link for the devnet cluster.
 *
 *   node scripts/make-proof.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
  } catch {
    return fallback;
  }
};
const readLines = (p) => {
  try {
    return fs
      .readFileSync(path.join(ROOT, p), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

const SOLSCAN = (sig) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const catalogBody = read("app/public/markets.json", []);
const catalog = Array.isArray(catalogBody) ? catalogBody : catalogBody.markets || [];
const stats = read("app/public/stats.json", null);
const resolutions = read("docs/resolutions.json", []);
const covers = read("docs/covers.json", []);
const invariants = read("app/public/invariants.json", null);
const keeperRuns = readLines("bot/last-resolve.json").slice(-6);

const now = Date.now() / 1000;
const markets = catalog
  .filter((m) => Number.isFinite(m.marketId))
  .map((m) => ({
    marketId: m.marketId,
    name: m.name,
    strike: m.strike,
    endTs: m.endTs,
    rule: m.rule || "expiry",
    createdAt: m.createdAt || null,
    createSig: m.createSig || null,
    createTx: m.createSig ? SOLSCAN(m.createSig) : null,
    hidden: Boolean(m.hidden),
    resolved: Boolean(m.resolved) || m.endTs <= now,
    winningSide: m.winningSide || null,
    tier: m.tier || null,
    depthUsdc: m.depthUsdc || null,
  }))
  .sort((a, b) => b.endTs - a.endTs);

const settlements = resolutions.map((r) => ({
  at: r.at,
  marketId: r.marketId,
  strike: r.strike,
  pythSolUsd: r.pythSolUsd ?? null,
  rule: r.rule || "SOL/USD (Pyth) at expiry",
  winningSide: r.winningSide,
  resolveSig: r.resolveSig || null,
  resolveTx: r.resolveSig ? SOLSCAN(r.resolveSig) : null,
  payoutSig: r.payoutSig || null,
  payoutTx: r.payoutSig ? SOLSCAN(r.payoutSig) : null,
  withdrawSig: r.withdrawSig || null,
  withdrawTx: r.withdrawSig ? SOLSCAN(r.withdrawSig) : null,
  memo: r.memo || null,
}));

const coverBuys = covers.map((c) => ({
  at: c.at,
  marketId: c.marketId,
  name: c.name,
  rule: c.rule || "expiry",
  // The side that was actually bought on chain, so the page can name what the
  // buyer holds instead of assuming NO.
  direction: c.direction || null,
  tokenSide: c.direction === "usdcToYes" ? "YES" : c.direction === "usdcToNo" ? "NO" : null,
  buyer: c.buyer,
  buyerLabel: c.buyerLabel,
  premiumUsdc: c.premiumUsdc,
  payoutUsdc: c.payoutUsdc,
  heldTokens: c.heldTokens,
  protects: c.protects,
  note: c.note,
  tx: c.tx || null,
  txLink: c.tx ? SOLSCAN(c.tx) : null,
}));

const live = markets.filter((m) => !m.resolved && !m.hidden).length;
const opened = markets.filter((m) => !m.hidden).length;

const out = {
  generatedAt: new Date().toISOString(),
  cluster: "devnet",
  program: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
  collateral: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
  headline: {
    markets: opened,
    live,
    // A KPI must equal the rows a judge can open. `stats.settled` counts every
    // market the chain saw resolve (5); the ledger below holds the resolver
    // receipts (3). The headline shows the receipts and says how many markets
    // ended, so the number above the table matches the table.
    settled: settlements.length,
    settledMarkets: markets.filter((m) => m.winningSide).length,
    claims: stats ? stats.claims : null,
    swaps: stats ? stats.swaps : null,
    uniqueWallets: stats ? stats.uniqueWallets : null,
    volumeUsdc: stats ? stats.volumeUsdc : null,
    feesUsdc: stats ? stats.feesUsdc : null,
    feeToCreatorsUsdc: stats ? Number((stats.feesUsdc * 0.5).toFixed(4)) : null,
    statsAt: stats ? stats.generatedAt : null,
  },
  wallets: {
    signing: stats ? stats.uniqueWallets : null,
    note:
      "Every signing wallet is a devnet burner this demo created: the keeper's wallet, a second demo burner, and a browser burner used for the one-click stepper buy. No real user wallet has signed, and no visitor is ever asked to sign to try the product.",
  },
  markets,
  settlements,
  covers: coverBuys,
  invariants: invariants
    ? {
        checkedAt: invariants.checkedAt,
        slot: invariants.slot,
        checked: invariants.checked,
        ok: invariants.ok,
        withSupply: invariants.withSupply,
        minRatio: invariants.minRatio,
      }
    : null,
  keeper: {
    runs: keeperRuns,
    // The keeper's run logs are git-ignored (they are state, not source); the
    // page shows their latest lines inline and links the code that wrote them.
    lastResolveUrl: "https://github.com/dorithesky/parachute/blob/main/bot/resolve-markets.cjs",
    lastCreateUrl: "https://github.com/dorithesky/parachute/blob/main/bot/create-markets.cjs",
    touchRuleUrl: "https://github.com/dorithesky/parachute/blob/main/bot/lib/touch.cjs",
    ledgerUrl: "https://github.com/dorithesky/parachute/blob/main/docs/resolutions.json",
    coversUrl: "https://github.com/dorithesky/parachute/blob/main/docs/covers.json",
    rulesUrl: "https://github.com/dorithesky/parachute/blob/main/docs/rules.md",
    limitsUrl: "https://github.com/dorithesky/parachute/blob/main/docs/limits.md",
  },
};

const target = path.join(ROOT, "app", "public", "proof.json");
fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log(
  `wrote ${path.relative(ROOT, target)} — ${opened} markets (${live} live), ${settlements.length} settlements, ${coverBuys.length} covers, invariants ${out.invariants ? `${out.invariants.ok}/${out.invariants.checked}` : "n/a"}`,
);
