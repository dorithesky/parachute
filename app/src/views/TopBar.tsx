/**
 * Header: the brand, the live SOL price, and the demo wallet. Three things —
 * the devnet label, the data-source caption and the measured slot moved into
 * the tooltip and the badge's own panel, where a sceptic can open them.
 */
import type { ReactNode } from "react";
import type { PublicKey } from "@solana/web3.js";
import type { SpotPrice } from "../lib/pyth";
import { fmtPrice } from "../lib/cover";
import { shortAddr } from "../lib/positions";

export function TopBar({
  spot,
  change24h,
  publicKey,
  balances,
  status,
  error,
  reset,
  badge,
}: {
  spot: SpotPrice | null;
  change24h: number | null;
  publicKey: PublicKey | null;
  balances: { sol: number; usdc: number } | null;
  status: string;
  error: string | null;
  reset: () => void;
  badge: ReactNode;
}) {
  const walletLabel = publicKey ? shortAddr(publicKey.toBase58()) : "…";
  return (
    <header className="top">
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}parachute.svg`} alt="" width={26} height={26} />
        <span className="brand-name">Parachute</span>
        {badge}
      </div>
      <div className="top-right">
        <div
          className="spot"
          title={`${spot?.source === "pyth-onchain" ? "Pyth SOL/USD, read on chain" : "ticker"} · devnet play money`}
        >
          <span className="spot-label">SOL</span>
          <span className="spot-value">{spot ? fmtPrice(spot.price) : "—"}</span>
          {change24h !== null && (
            <span className={`chg ${change24h < 0 ? "down" : "up"}`}>
              {change24h > 0 ? "+" : ""}
              {change24h.toFixed(1)}%
            </span>
          )}
        </div>
        <div
          className="wallet"
          title={`${publicKey?.toBase58() ?? ""} · ${balances?.sol?.toFixed(3) ?? "0"} SOL · demo wallet, devnet`}
        >
          <span className="dot" data-status={status} />
          {status === "ready" ? (
            <>
              <span className="wallet-amt">{balances?.usdc?.toFixed(0) ?? "0"} mUSDC</span>
              <span className="wallet-addr">{walletLabel}</span>
            </>
          ) : status === "error" ? (
            <>
              <span className="wallet-amt">demo wallet: {error?.slice(0, 34)}</span>
              <button className="mini" onClick={reset}>
                New wallet
              </button>
            </>
          ) : (
            <span className="wallet-amt">funding demo wallet…</span>
          )}
        </div>
      </div>
    </header>
  );
}
