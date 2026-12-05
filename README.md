# Parachute

**Liquidation is an accident. Give your perp a parachute.**

Type your perp position → Parachute finds the prediction market at your liquidation price →
you buy the cover in one tap. If SOL ends past your liquidation price at expiry, the cover
pays you the margin you would have lost.

- **Live app (devnet, no wallet needed):** https://dorithesky.github.io/parachute/
- **Built for:** Solana Perps & Prediction Markets Hackathon, 1–8 December 2026
- **On-chain:** pm-AMM devnet program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- **Oracle:** Pyth SOL/USD read straight from the on-chain account (no API key)
- **60-second walkthrough for judges:** [`docs/DEMO.md`](docs/DEMO.md)

![Parachute](docs/screenshot.png)

![Payoff at expiry](docs/screenshot-payoff.png)

---

## The problem

A leveraged perp has one catastrophic state: liquidation takes the **entire margin**. Today a
trader's only tools are a stop loss, more margin, or a partial close — none of them puts a
*ceiling* on the loss while keeping the position open. On-chain options come with a fixed list
of expiries and strikes, so you cannot buy protection at *your* liquidation price.

On 5 December 2026 alone, $132M of SOL perp positions were liquidated, 93% of them longs.

## The product

A **cover market** is an ordinary binary prediction market — "SOL ≥ $X at expiry" — opened on the
pm-AMM at a strike chosen to sit at the trader's liquidation price.

| Your position | The cover | Pays when |
| --- | --- | --- |
| Long at 10x, liq ≈ $51 | **NO** on "SOL ≥ $52.5" | SOL ends below $52.5 → 1 token = 1 mUSDC |
| Short at 10x, liq ≈ $61 | **YES** on "SOL ≥ $60" | SOL ends at $60 or above → 1 token = 1 mUSDC |

1. You enter entry price, size and leverage. Parachute computes the isolated-margin liquidation
   price and the margin at risk.
2. It picks the nearest live strike that actually covers that liquidation, quotes the pm-AMM for
   exactly the payout you need (the 2% fee and real slippage included), and shows the premium as
   "cents per dollar of margin".
3. One tap buys it from a burner wallet created in the browser and funded by the pm-AMM faucet —
   no extension, no devnet setup, no popups.
4. At expiry the keeper reads the Pyth SOL/USD account **on-chain** and resolves the market. If it
   won, you press Claim and the pm-AMM vault pays 1 mUSDC per token.

## Why the pm-AMM (and not an order book, LMSR or CPMM)

A cover is an insurance contract: the buyer needs a seller **always available**, at **any strike**,
for a **short expiry**, and the seller must be able to be solvent. The pm-AMM gives exactly that:

- **Uniform LVR.** LP loss per unit of liquidity is the same at any price and any time to expiry,
  so underwriting a cover is a priced, bounded business instead of a lottery. With a CPMM, an LP
  near expiry loses the whole pool.
- **Dynamic liquidity `L_eff = L0·√(T−t)`.** Liquidity is withdrawn as expiry approaches, which
  linearises LP loss and makes short-dated (1-day) cover markets viable to re-open every day.
- **Always a counterparty.** Deep-OTM liquidation strikes have no natural maker in an order book.
  The AMM quotes them anyway — which is the entire reason a trader can protect *their* price.
- **On-chain solvency.** YES + NO redeem 1:1 against the vault, and the program checks solvency on
  redemption, so a cover that wins actually pays.
- **Creator fee.** 50% of the 2% swap fee goes to the market creator, which is the product's
  business model: Parachute opens the markets.

## What runs on-chain today (devnet)

- A keeper opens a **strike grid** around SOL spot (±10%, the band 5x–20x liquidations sit in),
  seeding each market with real liquidity, and re-opens the grid as markets expire.
- Every market is a real pm-AMM market: `createMarket`, `swap`, `resolveMarket`, `claimWinnings`,
  and LP recycling (`withdrawLiquidity`, `claimLpResiduals`) after settlement.
- The resolver reads Pyth's `PriceUpdateV2` SOL/USD account and settles mechanically:
  `SOL < strike → NO`, otherwise `YES`. Every settlement is appended to
  [`docs/resolutions.json`](docs/resolutions.json) with the price it read and the transaction
  signature, and the whole keeper is in [`bot/`](bot/). (The GitHub Actions definitions are in
  [`ci/`](ci/) — this repository's push credential cannot create files under `.github/workflows/`,
  so the keeper currently runs on a schedule outside Actions. See `ci/README.md`.)

B1 gate evidence (a full create → buy cover → resolve → claim, including a payout of 5.67 mUSDC
on a winning cover): [`docs/b1-gate.json`](docs/b1-gate.json).

## Repository layout

```
app/                  Vite + React + TypeScript web app (GitHub Pages)
  src/lib/            pm-AMM client, burner wallet, Pyth reader, cover math
bot/                  keeper: opens the strike grid, resolves from Pyth on-chain
docs/                 limits, architecture, math, B1 gate evidence
scripts/              local devnet smoke test of the pm-AMM loop
```

## Run it locally

```bash
cd app && npm install && npm run dev          # http://localhost:5173/parachute/
cd bot && npm install                          # keeper needs BUILDER_KEYPAIR (devnet only)
BUILDER_KEYPAIR='[...]' node bot/resolve-markets.cjs
```

The app is read + trade only: everything it needs is the devnet RPC, the pm-AMM program and the
Pyth account. There is no backend.

## Honest limits

Read [`docs/limits.md`](docs/limits.md). The short version:

- The cover pays on the **expiry price**, not on an intraday touch. A liquidation in the middle of
  the day is not covered; a rolling daily cover approximates it. Barrier (touch) markets are the
  roadmap.
- The strike grid runs roughly **±10% around spot**; deeper liquidations need a market opened for
  them.
- Pool depth caps how big a cover one market can sell; the app shows the real payout the market can
  serve rather than a promise.
- Resolution is a **rule-based keeper**, not a decentralized oracle. It reads Pyth on-chain, the
  rule and the logs are public, and an on-chain oracle adapter is the roadmap.
- This is devnet with play money. No mainnet USDC is used anywhere.

## Licences and credits

MIT. Built on the open-source [pm-AMM](https://predict-pm-amm.dev) SDK (MIT), the pm-AMM burner
wallet kit, Pyth price feeds, and Solana web3.js. Everything else — the product, the cover math,
the keeper, the strike grid and this app — was written during the hackathon (5–8 Dec 2026).
