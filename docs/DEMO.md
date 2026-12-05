# Demo

**2:03 narrated video (v3):** https://dorithesky.github.io/parachute/demo.mp4 (also `app/public/demo.mp4` in the repo)

# 60-second demo (for judges)

Open **https://dorithesky.github.io/parachute/** — no wallet, no setup.

1. **The page opens on a live position.** Entry is the current Pyth SOL price (read from the Pyth
   account on Solana mainnet, not an API), 10 SOL at 10x. Liquidation price and margin are computed
   on the spot: `E·(1−1/L)/(1−m)`.
2. **The cover card finds the market.** It picks the nearest live cover strike at or above your
   liquidation price from the 8 markets the keeper has open on devnet, quotes the pm-AMM for the
   exact payout you need (2% swap fee and slippage included), and shows the premium as cents per
   dollar of margin — here about 10¢ per $1 of margin.
3. **Press “Buy cover”.** A devnet wallet is created for you in the browser and funded on first
   load, so the swap is one tap. You get a Solscan link for the transaction and the cover appears
   under “Your covers” with its payout and expiry.
4. **The payoff chart is the pitch.** The red line is the perp alone: past the liquidation price it
   drops to −margin and stops. The green line is perp + cover − premium: the same shape, floored
   above the loss by the payout.
5. **Everything settles on-chain.** At expiry the keeper reads the Pyth `PriceUpdateV2` SOL/USD
   account and calls `resolveMarket` with a one-line rule (`SOL < strike → NO`). The settlement is
   appended to [`docs/resolutions.json`](resolutions.json) with the price and the transaction. If
   your cover won, “Claim” in Your covers pays 1 mUSDC per token out of the pm-AMM vault.

## Things to poke at

- **Change the position.** 20x long → the liquidation price moves up, the strike selection follows.
  10x short → the cover flips to YES on a strike below your liquidation price.
- **Oversize it.** Bump the size to 200 SOL: the card says the market can only pay out what its LPs
  can pay, and the cover is capped. That is the honest limit of a young insurance market.
- **Sell back.** A cover is a token; before expiry you can sell it back to the AMM (that is the
  “Sell back” button) at the market's price.

## What is actually on chain

| | |
| --- | --- |
| Program | pm-AMM devnet `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral | mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Markets | opened by the keeper wallet `Q4ibdQbG6BXQaEcrKDknDph9sYsGkUFhzQK784KF947` |
| Oracle | Pyth SOL/USD `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (mainnet, read-only) |
| B1 gate | [`docs/b1-gate.json`](b1-gate.json) — create → buy cover → resolve → claim, with a winning cover paid out |

No mainnet funds are touched anywhere; every wallet in the demo is devnet play money.
