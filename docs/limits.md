# Honest limits

Parachute is submitted to a hackathon, on devnet, with play money. These are the things it does
**not** do, written down so nobody has to discover them the hard way.

## 1. The wobble gap — closed on 2026-12-06, with limits left over

**The v2 limit:** a cover on "SOL ≥ $X at expiry" pays if the price *ends* past the strike. On
Dec 4 SOL wicked to 52.10 and closed at 57.54 with three real liquidation prices inside the wick —
an expiry cover paid $0. That was the sharpest thing this product could not do.

**What v3 changed:** a second settlement rule, `touch-below` / `touch-above`, on the same pm-AMM
instrument: YES pays when a 1-minute Coinbase candle's low (or high) **reaches** the strike at any
minute between the market's creation and its expiry. The rule, the exact API query and the evidence
memo in the resolve transaction are in [rules.md](rules.md). The app shows both prices side by side
(`Expiry ↔ Touch`) instead of hiding the difference.

**What is still limited about it:**

1. **1-minute granularity** — a spike and recovery inside one minute is invisible.
2. **One venue** — Coinbase spot, not the perp venue where the position lives; the same event can
   print a different low elsewhere.
3. **The keeper signs the verdict** — it can lie, though it cannot decide arbitrarily: the rule is
   public and the evidence is in the transaction memo.
4. **A touch is ~2× the price of a close** — it is the cover that actually pays on a wick, not a
   cheap one.

For a position whose liquidation is far from spot the touch cover still pays early (it triggers at
the strike, before the liquidation). That is over-protection, and it is priced as such.

## 1a. Which token a cover buys — the direction (fixed 2026-12-08)

A cover is only a cover if its token pays in this position's bad event, and that depends on the
market's rule:

| Rule | A long buys | A short buys | Because |
| --- | --- | --- | --- |
| `expiry` (`SOL ≥ $X`) | **NO** | **YES** | NO pays when SOL ends below $X |
| `touch-below` | **YES** | — refused — | YES pays when SOL reaches $X from above |
| `touch-above` | — refused — | **YES** | YES pays when SOL reaches $X from below |

Until 8 Dec 2026 the side was picked from the position alone (a long bought NO everywhere), so on a
touch market a long bought the **complement** of the cover: it paid when the barrier was *not*
reached, and it was priced at the complement's ~70¢ instead of the cover's ~30¢. Slot A's NO buy
settled in the money only because the barrier was never touched (low $55.80 against a $55.70
strike). The quote (`coverQuote`), the ladder card, the six-step stepper and the transaction it
builds now all derive the side from the rule; `pickMarket` never returns a barrier that points the
wrong way, and 19 SDK tests plus 14 browser checks pin it.

The live setup is one `touch-below` market at a time (devnet SOL budget), so a short currently has
to take an expiry cover — the app says so instead of quoting a barrier that cannot pay it.

## 1b. v2 rolling covers (still the fallback when no touch market is live)

A week of daily expiry covers ≈ a week of cover only if each day's close is checked — a wick inside
a day is still missed. The app says this in the buy panel and points at the touch market when one is
live.

## 2. The strike is a grid, not your exact price

The keeper opens strikes on a grid (±10% around spot, $0.50 steps). Parachute picks the nearest
strike that still covers the liquidation — for a long, a strike **at or above** the liquidation
price, so the gap is never on the wrong side.

If the nearest strike is more than ~1.5% away, the app says so and the small band between the
strike and the liquidation price stays uncovered.

## 3. Pool depth caps the cover

A cover payout is limited by what the market's LPs can pay. Parachute quotes the AMM for the payout
you need and reports the payout the pool can actually deliver inside the 3% depth cap on the side it
buys (and a $150 premium ceiling per buy). When the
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
premium            = AMM quote for the token the rule pays (YES on a touch market,
                     NO on an expiry market for a long; 2% fee included)
```

The payoff chart in the app plots `perp PnL + cover payout − premium` at expiry, floored at
`−margin`, so you can see exactly where the floor sits. It is a floor, not a smooth hedge: below
the strike the covered and uncovered curves differ by a constant.

## 8. v2 limits: price is time, depth is a cap, and the app says both

**The premium is mostly time.** Same position, same 10x long at $57.44 (liquidation $51.94),
measured on devnet on 5 Dec 2026:

| Maturity | Cheapest full cover | Premium per $1 of margin |
| --- | --- | --- |
| 24h | NO on SOL ≥ $51 | 1.8¢ |
| 48h | NO on SOL ≥ $52 (at the liquidation price) | **8.5¢** |
| 7d | NO on SOL ≥ $51.5 | 20.8¢ |
| 12d | NO on SOL ≥ $52 | 30.4¢ |

Twelve days of protection genuinely costs six times a two-day cover; that is the market's implied
probability, not a UI choice. The app therefore defaults to the **cheapest full cover** and shows the
ladder, so the trade-off between money and time is visible instead of hidden.

**One buy takes at most 3% of the market's reserve on the side it buys**, and a cover's payout is
capped at **$250**. That is what stops a demo purchase from wrecking the market for the next visitor
(the v1 app once moved a 52.5 market from 95% to 18% YES with a single $40 buy). When the cap binds,
the card says "depth cap — partial cover" rather than pretending the full payout is available. The
app also prints the **price impact** of the exact trade (`YES 92.8% → 90.6%, 2.2%p`) before you buy.

**The strike is a grid.** A long's cover must sit at or above the liquidation price; a strike below it
leaves the band between the two uncovered, which the app prices and labels ("Gap cover"). The keeper
opens strikes around spot (±10%); a liquidation far from spot needs a market opened for it.

**Live positions are read from Jupiter Perps only.** `GET perps-api.jup.ag/v1/positions` is public
and key-free; Parachute parses `sizeTokenAmount`, `collateralUsd`, `entryPriceUsd`, `leverage` and
`liquidationPriceUsd` and uses the exchange's own liquidation price when present. Phoenix and Drift
have no public position API we could verify, so they are a roadmap item, and the manual form plus the
presets always remain as the fallback. The read path was verified empty-wallet end-to-end in the
browser; a populated live position could not be verified here because this build holds no mainnet
perp position, and Parachute never opens one with real money.

**The keeper, not an oracle, settles.** The resolution rule is public and mechanical
(`Pyth SOL/USD < strike → NO`), the price is read from the on-chain Pyth account, and every
settlement is in `docs/resolutions.json` with its transaction. A decentralized oracle adapter is the
roadmap, not a claim.

**The front tier is SOL-bound.** A new devnet market costs ~0.028 SOL of rent, and the public
proof-of-work faucet was empty on 5 Dec 2026. The six long-dated markets (2026-12-17 expiry) are
therefore the guaranteed tier through judging; short-dated (24–48h) markets are opened by the keeper
when the builder has the SOL, which is what keeps the first screen at 8.5¢ instead of 30¢.
