/**
 * How it settles — the four sentences a sceptic needs, plus every link.
 */
import { PROGRAM_ID, REPO_URL, SOLSCAN_ACCOUNT } from "../lib/constants";

export function Evidence({ marketsCount }: { marketsCount: number }) {
  return (
    <section className="card evidence" data-tour="evidence">
      <h2>How it settles</h2>
      <ol>
        <li>
          A cover market is a binary pm-AMM market — “SOL ≥ $X at expiry”, or “TOUCH SOL ≤ $X by”
          for the barrier rule — seeded deep enough that one buy moves it a few percentage points at
          most ({marketsCount} live now).
        </li>
        <li>
          Buying the cover = buying the losing side of your liquidation (NO for a long, YES for a
          short) on the pm-AMM. The premium is the market's implied probability — no counterparty to
          find, and LPs on the other side earn the 2% fee.
        </li>
        <li>
          A closing-price market resolves from the <strong>Pyth SOL/USD account on-chain</strong>; a
          touch market from the published Coinbase 1-minute rule. Either way the resolver calls{" "}
          <code>resolveMarket</code> with the evidence in the transaction memo, and every settlement
          goes into a public ledger with the price it read and the transaction.
        </li>
        <li>
          Winners press Claim: 1 token = 1 mUSDC, paid by the pm-AMM vault with an on-chain solvency
          check — and the header badge measures that vault against the tokens outstanding on every
          page load.
        </li>
      </ol>
      <div className="links">
        <a href={SOLSCAN_ACCOUNT(PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
          pm-AMM program ↗
        </a>
        <a href={`${REPO_URL}/blob/main/docs/resolutions.json`} target="_blank" rel="noreferrer">
          settlement ledger ↗
        </a>
        <a href={REPO_URL} target="_blank" rel="noreferrer">
          source ↗
        </a>
        <a href={`${REPO_URL}/blob/main/docs/limits.md`} target="_blank" rel="noreferrer">
          honest limits ↗
        </a>
      </div>
    </section>
  );
}
