# Submission copy — Parachute v3 (submitted 2026-12-06)

**Hackathon:** Solana Perps & Prediction Markets — deadline 2026-12-08 16:00 ET (2026-12-09 06:00 KST)

| Form field | Value |
| --- | --- |
| Project name | Parachute |
| Tagline (one line) | Your perp doesn't have to get wiped out. Parachute reads any live position — yours or a public trader's — and covers it at the liquidation price, on a rule that pays when the price actually touches it. |
| GitHub | https://github.com/dorithesky/parachute |
| Live demo | https://dorithesky.github.io/parachute/?v=judge (devnet, no wallet needed) |
| Video | https://dorithesky.github.io/parachute/demo.mp4 (2:03, narrated, captions) |
| Sponsor track | Best use of the pm-AMM (PREDICT Spark) |
| Categories | Perpetuals, Prediction Markets, Trading, Consumer |

## Description (v3 — saved on the form 2026-12-06; kept here verbatim)

**The problem.** A leveraged perp has one catastrophic state: liquidation takes the whole margin.
A trader's tools today are a stop loss, more margin, or a partial close — none of them puts a ceiling
on the loss while keeping the position open. On-chain options come with a fixed list of expiries and
strikes, so you cannot buy protection at *your* liquidation price. On 5 December 2026, $132M of SOL
perp positions were liquidated across perp venues and SOL fell 19.6% in 30 hours.

**What Parachute does.** Connect Phantom or Solflare (read-only — no signature, no approval to look)
or paste any address: Parachute reads the wallet's **live SOL-PERP position from Jupiter Perps** —
size, collateral, entry and the exchange's own liquidation price — and sizes a cover to it. The
cover is a binary pm-AMM market at that strike ("SOL ≥ $X at expiry"): a long buys NO, a short buys
YES. A **three-rung ladder** shows the real trade-off per maturity: *tight* (pays exactly at your
liquidation price), *standard* (a few percent inside it, cheaper, small gap) and *wide* (cheapest,
bigger gap), with the premium, the payout, the uncovered band and the **price impact of the buy**
next to each. The whole thing is one tap from a devnet wallet the app creates and funds. At expiry a
keeper reads the Pyth SOL/USD account on-chain and calls `resolveMarket`; a winning cover is claimed
at 1 mUSDC per token.

**The numbers a judge will see (devnet, 5 Dec 2026).** A 10 SOL 10x long at $57.44 (liquidation
$51.94) can cap a $57.44 loss for **$4.87 — 8.5¢ per $1 of margin** on the 48-hour strike, or
$17.37 / 30.4¢ on the 12-day strike, with the 7-day rung at 20.8¢. The 24-hour rung is 1.8¢. The
six long-dated markets that carry the app through the judging window (2026-12-17 expiry, strikes
$46–$67.5) are seeded with **700–1,200 mUSDC each**, so one cover moves the market at most a few
percentage points — a single buy is capped at 3% of the market's reserve on the side it buys, and a
cover's payout is capped at $250.

**What is new in v2 (this build).**
1. **Live position reading** — wallet connect (Phantom/Solflare/Backpack injected providers, address
   paste fallback) → Jupiter Perps `/v1/positions` → the exchange's liquidation price, not a model.
2. **Cover ladder + maturity selector** — tight / standard / wide × 24h / 2d / 7d / 12d, each with
   premium, payout, gap and price impact. The default is the cheapest *full* cover.
3. **First screen rebuilt** — “Cap a $57 loss for $4.87”, a live 24h drawdown banner, and a cover
   state that flips to “Covered — floor at −$5.91” with the Solscan transaction.
4. **Underwriter (LP) panel** — deposit mUSDC into the market you are covering from; see your share
   of the pool. 2% of every trade goes to LPs; half of that goes to the market creator.
5. **On-chain traction panel** — swaps, unique signing wallets, mUSDC volume and fees, counted from
   the markets' transactions and published as `app/public/stats.json` by the keeper.
6. **Dec 4–5 crash simulator** — real Coinbase hourly SOL/USD candles replayed against a 10x long:
   liquidated 11 hours after entry for −$70.89; the same position with a rolling daily cover at 5¢
   per $1 loses −$3.54. The premium is labelled a model; the price path is market data.
7. **Depth, caps and honesty in the app** — 3% of reserve per buy, $250 payout ceiling, price-impact
   readout, and an explicit warning when a strike leaves a gap.
8. **Tests and mobile layout** — 15 cover-math tests (`npm test`), 390px breakpoints.

**Why the pm-AMM and not an order book, LMSR or CPMM.** A cover is an insurance contract — the buyer
needs a seller always available, at any strike, for a short expiry, and that seller must be able to
pay. pm-AMM gives uniform LVR (LP loss per unit liquidity is independent of price and time, so
underwriting is priced rather than directional), `L_eff = L0·√(T−t)` decay (short-dated markets are
viable and linearise LP loss), a permanent counterparty even at deep-OTM strikes nobody would make a
market in, and on-chain solvency on redemption. Half of the 2% swap fee goes to the market creator —
which is Parachute's business model, because Parachute is the one opening the markets.

**What is actually running (devnet).** A keeper opens a ±10% strike grid around spot, keeps the
long-dated core tier alive, opens a short-dated front market when the last one is close to expiry,
and recycles liquidity after settlement. Every market is a real pm-AMM market (`createMarket`,
`swap`, `resolveMarket`, `claimWinnings`, plus `claim_lp_residuals` recovery). The resolver reads
Pyth's `PriceUpdateV2` SOL/USD account from the chain (not an API) and settles mechanically,
publishing every settlement with its price and transaction in `docs/resolutions.json`. The B1 gate —
create → buy cover → resolve → claim, including a paid-out winning cover — is in `docs/b1-gate.json`.
The app's own cover purchase, from the deployed site, is on Solscan (see the demo video).

**Built during the hackathon.** Every line of the app, the cover math, the ladder, the position
reader, the keeper and the docs was written 2026-12-05..08; the first commit is dated 5 December.
Open-source components used and credited: pm-AMM SDK 0.2.0 (MIT) and its burner-wallet kit, Pyth
price feeds, Jupiter Perps public API (read-only), Solana web3.js.

**Honest limits** (also in `docs/limits.md`): the cover pays on the expiry price, not on an intraday
touch (rolling short-dated covers approximate continuous protection); the strike is a grid, so a
small gap can stay uncovered and the app prices that gap for you; pool depth caps what one market can
sell, and the app shows the cap instead of promising; positions are read from Jupiter Perps only
(Phoenix/Drift adapters are next); the long-dated tier costs 30¢ per $1 of margin because 12 days of
time is worth that, which is exactly what the ladder exists to show; resolution is a rule-based
keeper, not a decentralized oracle. Devnet only, no real funds anywhere.
