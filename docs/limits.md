# Honest limits

Parachute is submitted to a hackathon, on devnet, with play money. These are the things it does
**not** do, written down so nobody has to discover them the hard way.

## 1. It covers the expiry price, not the wobble

A binary cover on "SOL ≥ $X at expiry" pays if the price **ends** past the strike. If SOL wicks
through your liquidation price at 3am and recovers by expiry, the position is liquidated and the
cover pays nothing.

Why: the pm-AMM prices terminal outcomes. A barrier ("did it ever touch $X") market is a different
instrument and is not in the SDK's current primitives.

What it does about it: daily covers, bought in a rolling fashion, approximate continuous protection
(a week of daily covers ≈ a week of cover), and the app says this in the buy panel.

**Roadmap:** barrier markets on the same AMM, or a per-day ladder of strikes that a position maps
onto automatically.

## 2. The strike is a grid, not your exact price

The keeper opens strikes on a grid (±10% around spot, $0.50 steps). Parachute picks the nearest
strike that still covers the liquidation — for a long, a strike **at or above** the liquidation
price, so the gap is never on the wrong side.

If the nearest strike is more than ~1.5% away, the app says so and the small band between the
strike and the liquidation price stays uncovered.

## 3. Pool depth caps the cover

A cover payout is limited by what the market's LPs can pay. Parachute quotes the AMM for the payout
you need and reports the payout the pool can actually deliver within a 20 mUSDC spend. When the
position is bigger than the market, the panel says the cover is capped — it does not pretend.

This is the normal state of early insurance markets: the product opens more strikes and deeper
seeds as demand appears (the keeper does this automatically), and a mainnet version would route a
large cover across several strikes.

## 4. It is a prediction market, so the premium is a probability

You pay the market's implied probability of the bad outcome, plus the pm-AMM's 2% swap fee. That is
not a subsidy and not a "free hedge": over many trades, buying cover costs roughly the expected
loss. What it buys is a **bounded worst case**, which is what a leveraged trader actually needs.

## 5. Resolution is a keeper, not an oracle network

The resolver is a GitHub Actions job with the market authority's key. It reads the Pyth SOL/USD
`PriceUpdateV2` account **on-chain** (not an HTTP API), applies a one-line rule
(`price < strike → NO`), and calls `resolveMarket`. The rule, the code and every run's log are
public, and the price it read is written into the run summary.

It is still a trusted operator. A dispute window, a multisig resolver, or the Pyth push-oracle
adapter calling `resolveMarket` permissionlessly is the roadmap.

## 6. Devnet only

- Program: pm-AMM devnet deployment (same program id as mainnet, mock USDC `3WQ8hCq…`).
- Markets are created with a devnet burner wallet funded from the pm-AMM faucet.
- The app's burner wallet lives in `localStorage` and holds play money only.
- No mainnet USDC, no real funds, no user money anywhere in this build.

## 7. What "protection" means numerically

For a long at entry `E`, leverage `L`, size `S`, with maintenance margin `m`:

```
liquidation price  = E·(1 − 1/L)/(1 − m)
margin at risk     = E·S/L
cover payout       = margin at risk      (1 token = 1 mUSDC at expiry)
premium            = AMM quote for that many NO tokens (2% fee included)
```

The payoff chart in the app plots `perp PnL + cover payout − premium` at expiry, floored at
`−margin`, so you can see exactly where the floor sits. It is a floor, not a smooth hedge: below
the strike the covered and uncovered curves differ by a constant.
