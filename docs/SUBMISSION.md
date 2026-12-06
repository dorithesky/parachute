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

## Description (saved on the form 2026-12-06 10:47 KST; kept here verbatim — proof/quote figures refreshed by the deploy at 10:16 KST)

**The problem.** A leveraged perp has one catastrophic state: liquidation takes the whole margin. Stop losses, more margin and partial closes all give up the position; on-chain options come with a fixed list of expiries and strikes, so you cannot buy protection at *your* liquidation price. On 4 December SOL fell 12% in five minutes and closed above three real liquidation prices — a closing-price cover paid $0.

**What Parachute does.** Parachute reads any live SOL-PERP position from Jupiter Perps — read-only, no signature — and opens a binary pm-AMM market at the liquidation price. A long buys NO, a short buys YES; the premium is the market's own price. Four pages: the terminal (live chart, position, cover ladder, six-step transaction stepper), Why the pm-AMM, Proof, and Developers.
**New in v3 — the cover that pays on a touch.** v3 adds a second settlement rule to the same pm-AMM instrument: YES pays if any 1-minute Coinbase SOL-USD candle's low reaches the strike, any minute between the market's creation and expiry. The rule is public (docs/rules.md), the evidence (min, timestamp, source) goes into the settlement transaction's memo, and anyone can re-run the API query. A live touch market was opened for this submission (seeded 75.58% by the touch model), and a real 95.9× long with a $52.98 liquidation bought 125 NO tokens for 36.69 mUSDC 77 seconds after it existed. The app shows the Expiry and Touch prices side by side instead of hiding the difference.
**Also new in v3.** Real-position parser verified on 3 wallets × 5 reads; a Watch-a-trader rail of live leaderboard positions; deep links (?v=judge, ?trader=, ?preset=wick-1204) that fill the ladder from a public wallet; the 100% collateral invariant measured on chain on every page load (20/20 markets, lowest 3.4876× at slot 529,875,527) and re-measurable in the browser; an interactive payoff with the uncovered gap hatched; multi-window crash replays from real candles; a Proof page where every line is a transaction; and @parachute/sdk — core, jupiter and a parachute-quote CLI, plus one dependency-free browser ESM that reads a position and prices a cover in three lines. The terminal is an instrument now: the liquidation line on the chart is draggable and the leverage moves with it, leverage and size are sliders with a live coverage meter, the payoff chart scrubs and its strike line can be dragged to compare markets, and the judge tour starts at the hero without covering the Buy button.
**Why the pm-AMM.** A liquidation cover needs a counterparty at any strike the moment it exists, a payout that cannot fail, and a cost an underwriter can price. An order book needs a maker, LMSR needs a subsidy, and a CPMM holds the wrong asset at the extremes. The pm-AMM gives all three: custom seeding 1–99%, vault ≥ tokens enforced on every swap, and L_eff = L0·√(T−t) so an underwriter's capital is released on a schedule. Half of the 2% fee goes to the market creator — Parachute earns by opening cover markets.
**What is actually running (devnet).** 20 live markets, 3 settlements with a resolver receipt (5 markets have ended), 8 claims, 11 swaps, $195.33 of mUSDC volume and $3.91 of fees, all on chain and linked from the Proof page; the keeper reads Pyth's on-chain account for expiry markets and Coinbase candles for touch markets, and settles with the evidence in the memo. Traction is small because the collateral is devnet play money and no real wallet has signed — the Proof page says so, next to the numbers.

**Quality.** 42 unit tests (cover math, position parser, SDK), 13 end-to-end browser tests against the deployed build (terminal, deep links, replay, Why, Proof, Developers, 390px, the six-stage stepper, 20× hero honesty, the draggable liquidation line, unique expiry labels, the payoff strike drag, the judge tour), Lighthouse 96 performance / 100 accessibility / CLS 0.007, and 230 KB gzip for the first route.
**Honest limits** (docs/limits.md): 1-minute candle granularity; one venue (Coinbase spot, not the perp venue's own feed); the keeper signs the verdict (it can lie, it cannot decide arbitrarily); a touch is ~2× the price of a close; the devnet SOL budget allows one touch market live at a time; positions are read from Jupiter Perps only; market depth caps a single buy and a payout is capped at $250. Devnet only, no real funds anywhere.

**Links:** 2-minute judge route https://dorithesky.github.io/parachute/?v=judge · video https://dorithesky.github.io/parachute/demo.mp4 (2:03, narrated) · code https://github.com/dorithesky/parachute · settlement rules docs/rules.md · SDK packages/
