import { useEffect, useState } from "react";

export interface TractionStats {
  generatedAt: string;
  days: number;
  markets: number;
  liveMarkets: number;
  actions: number;
  swaps: number;
  uniqueWallets: number;
  volumeUsdc: number;
  feesUsdc: number;
  settled: number;
  claims: number;
  note?: string;
}

/** On-chain traction of the Parachute markets, published by the keeper bot. */
export function TractionPanel() {
  const [stats, setStats] = useState<TractionStats | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}stats.json?t=${Math.floor(Date.now() / 60000)}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`stats ${r.status}`))))
      .then(setStats)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  return (
    <section className="card traction" id="traction">
      <div className="chart-head">
        <h2>On-chain traction</h2>
        <span className="muted small">
          counted from devnet transactions the keeper reads · play money, real ledger
        </span>
      </div>
      {err && <p className="muted small">stats unavailable ({err})</p>}
      {!err && !stats && <p className="muted small">reading the ledger…</p>}
      {stats && (
        <>
          <div className="traction-grid">
            <div>
              <b>{stats.swaps}</b>
              <span>cover trades</span>
            </div>
            <div>
              <b>{stats.uniqueWallets}</b>
              <span>unique wallets</span>
            </div>
            <div>
              <b>{stats.volumeUsdc.toFixed(0)}</b>
              <span>mUSDC traded</span>
            </div>
            <div>
              <b>{stats.feesUsdc.toFixed(1)}</b>
              <span>mUSDC fees → LPs</span>
            </div>
            <div>
              <b>{stats.settled}</b>
              <span>markets settled</span>
            </div>
            <div>
              <b>
                {stats.liveMarkets}/{stats.markets}
              </b>
              <span>live / opened</span>
            </div>
          </div>
          <p className="muted small">
            {stats.actions} on-chain actions across {stats.markets} markets over the last{" "}
            {stats.days} days, read {new Date(stats.generatedAt).toISOString().slice(0, 16)}Z.{" "}
            {stats.note}
          </p>
        </>
      )}
    </section>
  );
}
