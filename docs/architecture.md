# Architecture

```
                 ┌──────────────────────────── browser ────────────────────────────┐
                 │  React app (GitHub Pages, static)                                │
                 │  • position form → liquidation price → strike match             │
                 │  • pm-AMM quote (curve math, 2% fee) → premium, payout, capacity │
                 │  • burner wallet (keypair in localStorage, funded by faucet)    │
                 │  • payoff chart, holdings, claim                                 │
                 └───────┬───────────────────────────┬─────────────────────────────┘
                         │ devnet RPC                │ mainnet RPC (read-only)
                         ▼                           ▼
             pm-AMM program (devnet)        Pyth SOL/USD PriceUpdateV2
             createMarket / swap /          account 7UVimffx…LiE
             resolveMarket / claimWinnings  (price for display; no API key)
                         ▲
                         │ signed by the builder/authority wallet
        ┌────────────────┴──────────────────────────────────────────────┐
        │ Keeper (scheduled job; GitHub Actions definition in ci/)      │
        │  resolve: expired market → read Pyth on-chain → resolveMarket │
        │           → claimLpResiduals + claimWinnings (recovery)        │
        │  create : keep a ±10% strike grid alive, seed each market     │
        │  writes app/public/markets.json (the catalogue the app reads) │
        │         docs/resolutions.json (public settlement ledger)      │
        └───────────────────────────────────────────────────────────────┘
```

## Why a keeper at all

The pm-AMM has no built-in expiry trigger: the market authority resolves after `endTs`. A product
that sells covers has to resolve them, or the cover is a promise nobody settles. So the keeper is
part of the product, not glue:

- one rule, written down (`price < strike → NO`),
- the price read from the **chain**, not an HTTP oracle API, so the input is verifiable,
- the whole run in a public log with the transaction signatures,
- liquidity recycled after settlement so the next day's grid can be seeded (`withdrawLiquidity`,
  `claimLpResiduals`).

## Why the app has no backend

Everything the app needs is on-chain or in the catalogue file:

- market state (price, expiry, resolution) — `getMultipleAccounts` on market PDAs,
- quotes — the pm-AMM curve computed in the browser (`quoteSwap` from the pm-AMM helpers),
- signing — a burner keypair in `localStorage`, funded by the pm-AMM faucet,
- the catalogue — a JSON file the keeper commits, so the app does not have to scan the program's
  7,500 devnet markets.

A static site also means a judge can open the deployed URL, and the app is the same build that is
in this repository.

## The strike grid

Spot `S`; multipliers `{0.90, 0.925, 0.95, 0.975, 1.025, 1.05, 1.075, 1.10}`; strikes rounded to
$0.50. That band is where 5x–20x isolated liquidations sit:

| Leverage | Long liq (× entry) | Short liq (× entry) |
| --- | --- | --- |
| 5x | 0.799 | 1.204 |
| 10x | 0.899 | 1.104 |
| 20x | 0.950 | 1.054 |

(computed with a 0.5% maintenance margin: `E(1−1/L)/(1−m)` and `E(1+1/L)/(1+m)`)

Each market opens at a lognormal seed probability with 90% annualised vol, clamped to the
program's 1%–99% range, and the AMM takes over from there.

## Failure modes and what happens

| Failure | Behaviour |
| --- | --- |
| devnet RPC rate-limits | batch reads only, 30–60 s polling, the app keeps the last good state on screen |
| faucet refuses (1/hour) | wallet panel shows the faucet's reason; trading still works with the existing balance |
| keeper fails | markets simply do not resolve until the next run; the app shows the countdown, then "expired" — no funds are lost |
| Pyth account stale | the keeper logs the publish age and the verification level; the run summary records the price it used |
| market missing on chain | catalogue entry is skipped by the app (no crash), pruned by the keeper on the next write |
