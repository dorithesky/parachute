import { useCallback, useEffect, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { fmtCountdown, fmtUsd } from "../lib/cover";
import type { LiveMarket } from "../lib/markets";

export function Underwrite({
  client,
  market,
  publicKey,
  now,
  onDone,
}: {
  client: PmAmmClient | null;
  market: LiveMarket | null;
  publicKey: PublicKey | null;
  now: number;
  onDone: () => void;
}) {
  const [shares, setShares] = useState<number | null>(null);
  const [deposited, setDeposited] = useState<number | null>(null);
  const [state, setState] = useState<{ status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string }>({
    status: "idle",
  });

  const load = useCallback(async () => {
    if (!client || !market || !publicKey) return;
    try {
      const lp = await client.fetchLpPosition(market.pda, publicKey);
      const total = Number(market.account.totalLpShares.toString()) / 1e6;
      setShares(lp ? Number(lp.shares.toString()) / 1e6 : 0);
      setDeposited(lp ? Number(lp.collateralDeposited.toString()) / 1e6 : 0);
      if (!lp) setShares(0);
      void total;
    } catch {
      setShares(null);
    }
  }, [client, market, publicKey]);

  useEffect(() => {
    load();
  }, [load]);

  async function deposit(amount: number) {
    if (!client || !market) return;
    setState({ status: "pending" });
    try {
      const sig = await client.send.depositLiquidity(market.pda, amount);
      setState({ status: "done", sig });
      await load();
      onDone();
    } catch (e: any) {
      setState({ status: "error", msg: (e?.message ?? "deposit failed").split("\n")[0] });
    }
  }

  if (!market) return null;
  const depth = (market.state.x + market.state.y) / 1e6;
  const total = Number(market.account.totalLpShares.toString()) / 1e6;
  const share = shares !== null && total > 0 ? (shares / total) * 100 : 0;

  return (
    <section className="card underwrite" id="underwrite">
      <div className="chart-head">
        <h2>Underwrite this market</h2>
        <span className="muted small">
          the other side of the trade: deposit mUSDC, earn the 2% fee on every cover
        </span>
      </div>
      <div className="uw-grid">
        <div>
          <span>Market</span>
          <b>
            {market.name || `SOL ≥ ${market.strike.toFixed(2)}`} · {fmtCountdown(market.endTs, now)} left
          </b>
        </div>
        <div>
          <span>Pool depth</span>
          <b>{fmtUsd(depth, 0)}</b>
        </div>
        <div>
          <span>Your LP share</span>
          <b>
            {shares === null ? "—" : `${share.toFixed(2)}%`}
            {deposited ? <em className="muted"> · {fmtUsd(deposited, 2)} in</em> : null}
          </b>
        </div>
        <div>
          <span>Max you can lose</span>
          <b>{deposited ? fmtUsd(deposited, 2) : "your deposit"}</b>
        </div>
      </div>
      <div className="uw-actions">
        {[20, 50].map((amt) => (
          <button
            key={amt}
            className="mini"
            disabled={state.status === "pending"}
            onClick={() => deposit(amt)}
          >
            Deposit {amt} mUSDC
          </button>
        ))}
        <span className="muted small">
          Devnet mUSDC only. LP can be withdrawn after the market settles (2% of every trade goes
          to the pool; the market creator takes half).
        </span>
      </div>
      {state.status === "done" && <p className="note ok">Liquidity added — you are an underwriter now.</p>}
      {state.status === "error" && <p className="note warn">{state.msg}</p>}
    </section>
  );
}
