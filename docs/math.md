# The math

## 1. Liquidation price (isolated margin)

Notation: entry `E`, size `S` (SOL), leverage `L`, maintenance margin rate `m`, margin
`M = E·S/L`.

Long: equity at price `P` is `M + (P − E)·S`. Liquidation when equity equals the maintenance
requirement `m·P·S`:

```
M + (P − E)·S = m·P·S
P = (E − M/S) / (1 − m) = E·(1 − 1/L) / (1 − m)
```

Short: equity `M + (E − P)·S = m·P·S` gives

```
P = (E + M/S) / (1 + m) = E·(1 + 1/L) / (1 + m)
```

`m = 0.005` in the app (Phoenix-like). The number is a model: each venue has its own maintenance
margin and fee schedule, and the app says "liquidation price" — not "the venue's liquidation price".

## 2. Cover sizing

At liquidation the position loses exactly its margin, so the cover has to pay `M`:

```
payout target  = M                       (mUSDC)
tokens to buy  = M                       (1 token = 1 mUSDC when the cover wins)
premium        = AMM quote for those tokens, 2% swap fee included
```

Buying is `usdcToNo` for a long (pays when SOL ends below the strike) and `usdcToYes` for a short.
The premium is solved by binary search over the USDC input, using the same `quoteSwap` the trade
uses, so the number on screen is the number that executes.

## 3. Payoff at expiry

```
perp PnL(P)  = (P − E)·S          (long; floored at −M past the liquidation price)
cover PnL(P) = M − premium        if the cover's side wins at P, else −premium
total(P)     = perp PnL(P) + cover PnL(P)
```

With a long, a strike `X ≥ liq`, and `P < X`:

```
total = −M + (M − premium) = −premium
```

That is the whole product: **the worst case becomes the premium**. Between the strike and the
liquidation price the trader still loses some of the margin, so the protected curve is a step, not
a smooth hedge — which is exactly what the payoff chart shows.

## 4. Why the pm-AMM rather than a CPMM

For a binary market the pm-AMM holds reserves `(x, y)` and prices with

```
P = Φ((y − x)/L),     V(P) = L·φ(Φ⁻¹(P)),     L_eff = L0·√(T − t)
```

- `Φ` and `φ` are the normal CDF/PDF. At `P = 0.5`, `V(P)` is maximised; at the extremes the pool
  is thin — which is why a deep-OTM cover is cheap but capacity-limited.
- Uniform LVR: a liquidity provider's expected loss per unit of liquidity is independent of `P`
  and of `t`. Underwriting a cover is therefore a priced risk, not a directional bet.
- `L_eff ∝ √(T − t)` withdraws liquidity as expiry approaches, linearising LP loss. Short-dated
  markets are viable, which is what "a cover for today's position" needs.
- The AMM always quotes, so a strike nobody would make a market in (a liquidation price) is
  tradeable.

Sources: Paradigm, *pm-AMM: A Uniform AMM for Prediction Markets* (Moallemi & Robinson, 2024);
the pm-AMM program and SDK documentation.
