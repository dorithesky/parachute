/**
 * The collateral invariant, measured from chain.
 *
 *   ratio = vault balance / max(supply YES, supply NO)
 *
 * The pm-AMM mints YES and NO only 1:1 against a USDC deposit, so ratio >= 1
 * must hold for every market with tokens outstanding. `bot/invariants.cjs`
 * measures it hourly into app/public/invariants.json; the same function runs in
 * this browser against the same program, so a judge can re-measure instead of
 * trusting the file.
 */
import type { PmAmmClient } from "@pm-amm/sdk";
import type { LiveMarket } from "./markets";

export interface InvariantRow {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
  vault: number;
  yes: number;
  no: number;
  ratio: number | null;
  ok: boolean;
  vaultAccount?: string;
  yesMint?: string;
  noMint?: string;
}

export interface InvariantFile {
  checkedAt: string;
  slot: number;
  cluster: string;
  checked: number;
  ok: number;
  withSupply?: number;
  minRatio: number | null;
  markets: InvariantRow[];
}

export const clockOf = (iso: string) => iso.slice(11, 19);

/** Re-measure in the browser: same rule, same program, one batched RPC call. */
export async function measureInvariants(
  client: PmAmmClient,
  markets: LiveMarket[],
): Promise<InvariantFile> {
  const live = markets.filter((m) => !m.state.resolved && m.state.secondsLeft > 30);
  const addresses = live.flatMap((m) => [m.account.vault, m.account.yesMint, m.account.noMint]);
  const res = await client.connection.getMultipleParsedAccounts(addresses);
  const read = (d: any) => {
    const info = d?.parsed?.info;
    return Number(info?.tokenAmount?.amount ?? info?.supply ?? NaN);
  };
  const rows: InvariantRow[] = live.map((m, i) => {
    const vaultRaw = read(res.value[i * 3]?.data);
    const yesRaw = read(res.value[i * 3 + 1]?.data);
    const noRaw = read(res.value[i * 3 + 2]?.data);
    const owed = Math.max(yesRaw, noRaw);
    const ratio = owed > 0 ? vaultRaw / owed : vaultRaw > 0 ? null : 1;
    return {
      marketId: m.marketId,
      strike: m.strike,
      endTs: m.endTs,
      name: m.name.replace(/\u0000/g, ""),
      vault: vaultRaw / 1e6,
      yes: yesRaw / 1e6,
      no: noRaw / 1e6,
      ratio: ratio === null ? null : Number(ratio.toFixed(6)),
      ok: ratio === null ? true : ratio >= 1,
    };
  });
  const ratios = rows.map((r) => (r.ratio === null ? Infinity : r.ratio));
  return {
    checkedAt: new Date().toISOString(),
    slot: res.context.slot,
    cluster: "devnet",
    checked: rows.length,
    ok: rows.filter((r) => r.ok).length,
    withSupply: rows.filter((r) => r.ratio !== null).length,
    minRatio: Number.isFinite(Math.min(...ratios)) ? Math.min(...ratios) : null,
    markets: rows.sort((a, b) => a.endTs - b.endTs || a.strike - b.strike),
  };
}
