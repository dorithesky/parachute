/**
 * 100% collateral invariant — measured, not claimed.
 *
 * `app/public/invariants.json` is written by bot/invariants.cjs (on-chain vault
 * balance vs YES/NO supply). The badge shows it; pressing it lists every live
 * market and can re-measure in this browser against the same devnet program.
 */
import { useCallback, useEffect, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { LiveMarket } from "../lib/markets";

interface InvariantRow {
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

interface InvariantFile {
  checkedAt: string;
  slot: number;
  cluster: string;
  checked: number;
  ok: number;
  withSupply?: number;
  minRatio: number | null;
  markets: InvariantRow[];
}

const clock = (iso: string) => iso.slice(11, 19);

/** Re-measure in the browser: same rule, same program, one batched RPC call. */
async function measure(client: PmAmmClient, markets: LiveMarket[]): Promise<InvariantFile> {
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

export function InvariantBadge({
  client,
  markets,
}: {
  client: PmAmmClient | null;
  markets: LiveMarket[];
}) {
  const [file, setFile] = useState<InvariantFile | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}invariants.json?t=${Math.floor(Date.now() / 600000)}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`invariants ${r.status}`))))
      .then(setFile)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  const recheck = useCallback(async () => {
    if (!client || markets.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      setFile(await measure(client, markets));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }, [client, markets]);

  const ok = file ? file.ok === file.checked : false;
  const ageH = file ? (Date.now() - new Date(file.checkedAt).getTime()) / 3_600_000 : 0;
  const stale = ageH > 2;
  const label = file
    ? ok
      ? `100% collateral · ${file.ok}/${file.checked}`
      : `INVARIANT BROKEN · ${file.ok}/${file.checked}`
    : "collateral · reading…";

  return (
    <>
      <button
        className={`inv ${file ? (ok ? "ok" : "bad") : "pending"}`}
        onClick={() => setOpen(true)}
        title="Every live market's vault, measured against the tokens it owes"
        data-tour="invariant"
      >
        <span className="inv-dot" />
        <span className="inv-label">{label}</span>
        {file?.minRatio != null && <span className="inv-ratio">{file.minRatio.toFixed(4)}×</span>}
        {file && stale && <span className="inv-age">{ageH < 24 ? `${Math.round(ageH)}h old` : `${Math.round(ageH / 24)}d old`}</span>}
        {file && <span className="inv-slot">slot {file.slot.toLocaleString("en-US")}</span>}
      </button>

      {open && (
        <div className="modal-back" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="chart-head">
              <h2>Vault ≥ tokens owed, every live market</h2>
              <button className="mini ghost" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <p className="muted small">
              ratio = vault ÷ max(supply YES, supply NO). The pm-AMM mints YES and NO only 1:1
              against a deposit, so anything below 1.0000× is a solvency bug. Measured on{" "}
              {file ? `${file.cluster} at ${clock(file.checkedAt)}Z, slot ${file.slot.toLocaleString("en-US")}` : "…"}.
            </p>
            {err && <p className="note warn">re-check failed: {err}</p>}
            <div className="table inv-table">
              <div className="tr th">
                <span>Market</span>
                <span>Vault</span>
                <span>YES</span>
                <span>NO</span>
                <span>Ratio</span>
              </div>
              {(file?.markets ?? []).map((m) => (
                <div className={`tr ${m.ok ? "" : "sel"}`} key={m.marketId}>
                  <span className="name">{m.name.slice(0, 34)}</span>
                  <span className="mono">{m.vault.toFixed(2)}</span>
                  <span className="mono">{m.yes.toFixed(2)}</span>
                  <span className="mono">{m.no.toFixed(2)}</span>
                  <span className={`mono ${m.ok ? "good" : "bad"}`}>
                    {m.ratio === null ? "no tokens yet" : `${m.ratio.toFixed(4)}×`}
                  </span>
                </div>
              ))}
            </div>
            <div className="inv-actions">
              <button className="mini" onClick={recheck} disabled={busy || !client}>
                {busy ? "Measuring…" : "Re-measure now"}
              </button>
              <span className="muted small">
                reads {markets.length} live markets' vault + mints in one RPC call
              </span>
            </div>
            <p className="fine">
              A row with no tokens issued owes nothing, so its ratio is not a number yet — it is
              listed rather than hidden. {file && file.withSupply != null ? `${file.withSupply} market(s) currently carry supply.` : ""}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
