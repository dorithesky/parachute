#!/usr/bin/env node
/**
 * 100% collateral invariant — on-chain measurement, no trust.
 *
 * For every live cover market:
 *   vault  = collateral token balance of the market's vault account
 *   yes    = supply of the YES mint
 *   no     = supply of the NO mint
 *   ratio  = vault / max(yes, no)
 *
 * YES and NO are only minted 1:1 against a USDC deposit, so `ratio >= 1` must
 * always hold; anything below 1.0000 is an invariant violation and the badge
 * says so. The output carries the slot it was read at, so anyone can reproduce
 * the same numbers at the same slot.
 *
 * Writes app/public/invariants.json.
 *
 *   node bot/invariants.cjs
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const ROOT = path.resolve(__dirname, "..");
const CATALOG = process.env.CATALOG_PATH || path.join(ROOT, "app", "public", "markets.json");
const OUT = process.env.OUT || path.join(ROOT, "app", "public", "invariants.json");
const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const COLLATERAL = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const usd = (raw) => Number(raw) / 1e6;

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(conn, new Wallet(Keypair.generate()), {
    commitment: "confirmed",
  });
  const pm = PmAmmClient.fromProvider(provider, PROGRAM_ID, COLLATERAL);

  const catalogBody = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const entries = (Array.isArray(catalogBody) ? catalogBody : catalogBody.markets || []).filter(
    // `hidden` is the keeper's archive flag; the app does not show those markets.
    (m) => Number.isFinite(m.marketId) && !m.hidden,
  );

  const pdas = entries.map((e) => pm.marketPda(e.marketId));
  const accounts = await pm.program.account.market.fetchMultiple(pdas);

  const now = Date.now() / 1000;
  const live = [];
  accounts.forEach((acc, i) => {
    if (!acc) return;
    const endTs = acc.endTs.toNumber();
    if (acc.resolved || endTs <= now) return;
    live.push({
      marketId: entries[i].marketId,
      strike: entries[i].strike,
      endTs,
      name: Buffer.from(acc.name ?? []).toString("utf8").replace(/\u0000/g, ""),
      vault: acc.vault,
      yesMint: acc.yesMint,
      noMint: acc.noMint,
    });
  });
  if (live.length === 0) throw new Error("no live markets to check");

  const addresses = live.flatMap((m) => [m.vault, m.yesMint, m.noMint]);
  const res = await conn.getMultipleParsedAccounts(addresses);
  const slot = res.context.slot;

  const markets = live.map((m, i) => {
    const vault = res.value[i * 3]?.data;
    const yes = res.value[i * 3 + 1]?.data;
    const no = res.value[i * 3 + 2]?.data;
    const read = (d) => {
      const info = d?.parsed?.info;
      const amount = info?.tokenAmount?.amount ?? info?.supply;
      return Number(amount ?? NaN);
    };
    const vaultRaw = read(vault);
    const yesRaw = read(yes);
    const noRaw = read(no);
    const owed = Math.max(yesRaw, noRaw);
    const ratio = owed > 0 ? vaultRaw / owed : vaultRaw > 0 ? Infinity : 1;
    return {
      marketId: m.marketId,
      strike: m.strike,
      endTs: m.endTs,
      name: m.name,
      vault: usd(vaultRaw),
      yes: usd(yesRaw),
      no: usd(noRaw),
      ratio: Number.isFinite(ratio) ? Number(ratio.toFixed(6)) : null,
      ok: ratio >= 1.0,
      vaultAccount: m.vault.toBase58(),
      yesMint: m.yesMint.toBase58(),
      noMint: m.noMint.toBase58(),
    };
  });

  markets.sort((a, b) => a.endTs - b.endTs || a.strike - b.strike);
  const ok = markets.filter((m) => m.ok).length;
  const withSupply = markets.filter((m) => m.ratio !== null).length;
  const finite = markets.map((m) => (m.ratio === null ? Infinity : m.ratio));
  const out = {
    checkedAt: new Date().toISOString(),
    slot,
    cluster: "devnet",
    program: PROGRAM_ID.toBase58(),
    collateralMint: COLLATERAL.toBase58(),
    rule: "ratio = vault / max(supplyYES, supplyNO); the pm-AMM mints YES and NO only 1:1 against a deposit, so ratio >= 1 is the solvency invariant",
    checked: markets.length,
    ok,
    withSupply,
    minRatio: Number.isFinite(Math.min(...finite)) ? Math.min(...finite) : null,
    markets,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(
    `invariants: ${ok}/${out.checked} live markets at ratio >= 1.0000 ` +
      `(${withSupply} carrying supply, min ${out.minRatio === null ? "n/a" : out.minRatio.toFixed(4)}x, slot ${slot})`,
  );
  for (const m of markets) {
    console.log(
      `  ${String(m.strike).padStart(5)} ${m.name.slice(0, 28).padEnd(28)} ` +
        `vault ${m.vault.toFixed(2).padStart(9)} yes ${m.yes.toFixed(2).padStart(9)} ` +
        `no ${m.no.toFixed(2).padStart(9)} ratio ${m.ratio === null ? "—" : m.ratio.toFixed(4)}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
