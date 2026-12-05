# Submission copy (draft for the hackathon form)

**Hackathon:** Solana Perps & Prediction Markets — deadline 2026-12-08 16:00 ET (2026-12-09 06:00 KST)

| Form field | Value |
| --- | --- |
| Project name | Parachute |
| Tagline (one line) | Liquidation is an accident. Buy a cover on your own liquidation price, priced and settled on-chain by the pm-AMM. |
| GitHub | https://github.com/dorithesky/parachute |
| Live demo | https://dorithesky.github.io/parachute/ (devnet, no wallet needed) |
| Video | *not produced yet* — the form accepts a repo + live demo alone |
| Sponsor track | Best use of the pm-AMM (PREDICT Spark) |
| Categories | Perpetuals, Prediction Markets, Trading, Consumer |

## Description (paste into the form)

**The problem.** A leveraged perp has one catastrophic state: liquidation takes the whole margin.
A trader's tools today are a stop loss, more margin, or a partial close — none of them puts a ceiling
on the loss while keeping the position open. On-chain options come with a fixed list of expiries and
strikes, so you cannot buy protection at *your* liquidation price. On 5 December 2026 alone, $132M of
SOL perp positions were liquidated on Solana, 93% of them longs.

**What Parachute does.** You type your position (entry, size, leverage). Parachute computes the
isolated-margin liquidation price, then finds the nearest live binary market opened at that strike —
"SOL ≥ $X at expiry" — on the pm-AMM. A long buys NO (pays if SOL ends below the strike), a short
buys YES. The premium comes from an exact AMM quote with the 2% fee, the payout is set to the margin
at risk, and the whole thing is one tap from a burner wallet the app creates and funds. At expiry a
keeper reads the Pyth SOL/USD account on-chain and calls `resolveMarket`; a winning cover is claimed
at 1 mUSDC per token. The payoff chart shows exactly what changes: the loss floor moves from −margin
to −premium.

**Why the pm-AMM and not an order book, LMSR or CPMM.** A cover is an insurance contract — the buyer
needs a seller always available, at any strike, for a short expiry, and that seller must be able to
pay. pm-AMM gives uniform LVR (LP loss per unit liquidity is independent of price and time, so
underwriting is priced rather than directional), `L_eff = L0·√(T−t)` decay (short-dated markets are
viable and linearise LP loss), a permanent counterparty even at deep-OTM strikes nobody would make a
market in, and on-chain solvency on redemption. Half of the 2% swap fee goes to the market creator —
which is Parachute's business model, because Parachute is the one opening the markets.

**What is actually running (devnet).** A keeper opens a ±10% strike grid around spot with real
liquidity and re-opens it daily; every market is a real pm-AMM market (`createMarket`, `swap`,
`resolveMarket`, `claimWinnings`, plus `claim_lp_residuals` recovery after settlement). The resolver
reads Pyth's `PriceUpdateV2` SOL/USD account from the chain (not an API) and settles mechanically,
publishing every settlement with its price and transaction in `docs/resolutions.json`. The B1 gate
—create → buy cover → resolve → claim, including a paid-out winning cover— is recorded in
`docs/b1-gate.json`.

**Built during the hackathon.** Every line of the app, the cover math, the keeper, the strike grid and
the docs was written 2026-12-05..08; the first commit is dated 5 December. Open-source components
used and credited: pm-AMM SDK 0.2.0 (MIT) and its burner-wallet kit, Pyth price feeds, Solana
web3.js.

**Honest limits** (also in `docs/limits.md`): the cover pays on the expiry price, not on an intraday
touch (rolling daily covers approximate continuous protection); the strike is a grid, so a small gap
can stay uncovered; pool depth caps the payout a single market can sell, and the app says so instead
of promising; resolution is a rule-based keeper, not a decentralized oracle. Devnet only, no real
funds anywhere.

## What the user still has to decide

1. Whether to record a 3-minute pitch video (optional field; the repo + live demo already satisfy the
   "at least one link" rule).
2. Whether to press **Submit** on the hackathon page (nothing is submitted yet — the project is
   registered only).
