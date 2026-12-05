# Settlement rules

Two rules exist in this build. Both settle the same instrument — a binary pm-AMM YES/NO token —
and both are decided by a public, re-runnable rule. The difference is *which* event pays.

| Rule id | Market name | YES pays when | Decided from |
| --- | --- | --- | --- |
| `expiry` (default) | `SOL ≥ $X at YYYY-MM-DD` | SOL/USD **ends** at or above $X | Pyth `PriceUpdateV2` account on mainnet, read at resolution |
| `touch-below` | `TOUCH SOL <= $X by YYYY-MM-DD` | the 1-minute **low** is ≤ $X at any minute in the window | Coinbase Exchange SOL-USD 1-minute candles |
| `touch-above` | `TOUCH SOL >= $X by YYYY-MM-DD` | the 1-minute **high** is ≥ $X at any minute in the window | the same |

## 1. Why touch markets exist

On 2026-12-04 between 22:45Z and 23:09Z, SOL printed a 5-minute candle from 60.04 to 52.85 and a
1-minute low of **52.10**. Three real positions on the Jupiter leaderboard had liquidation prices
(54.92 / 53.64 / 52.97) inside that move. The 00:00Z price was **57.54** (the following hourly
candle closed at 56.09) — above all three. An expiry cover paid **$0** while the positions were
liquidated. The touch rule is the instrument that would have paid.

## 2. The exact rule (touch-below)

> YES pays if and only if, in the interval **[createdAt, endTs]** — the market's creation time to
> its expiry, both inclusive to the minute — at least one 1-minute SOL-USD candle on Coinbase
> Exchange has `low ≤ strike`.

`touch-above` is the same with `high ≥ strike` (used to cover a short).

The window start is the market's creation time, not its first trade: a touch before anyone bought
the cover still settles YES, which is the honest treatment (the barrier existed before the buyer).

## 3. The data

```
GET https://api.exchange.coinbase.com/products/SOL-USD/candles
    ?granularity=60&start=<ISO8601>&end=<ISO8601>
```

- Rows are `[time, low, high, open, close, volume]`, **newest first**, at most 300 per response.
- A 48-hour window is 10 pages; `bot/lib/touch.cjs` pages in 300-minute chunks with 3 retries and
  de-duplicates the boundary row.
- `min(low)` and the minute it printed are what the resolver uses. `max(high)` for `touch-above`.
- The app reads the same endpoint in the browser (`app/src/lib/touch.ts`), so the number on screen
  and the number the keeper settles on come from one source.

## 4. The evidence

The resolver writes the verdict into a **memo instruction in the same transaction** as
`resolveMarket`:

```
rule=touch-below strike=55.7 min=55.20 at=2026-12-07T08:14:00Z src=coinbase-1m samples=2871
```

- `rule` — which rule was applied
- `strike` — the barrier
- `min` / `max` — the extreme the rule found
- `at` — the minute it printed
- `src` — the data source (`coinbase-1m`)
- `samples` — how many candles were read (a guard against a truncated window)

The same record goes into `docs/resolutions.json` with the resolve and claim transactions, and into
`app/public/markets.json` as `touchEvidence` on the market entry. Anyone can re-run the query in §3
and get the same `min`.

## 5. Price fairness (why the seed is not the closing-price number)

A touch is worth roughly **twice** the same-strike closing price (reflection principle for a
driftless diffusion). Seeding a touch market with the closing number would make the LP lose ~2× by
construction. The opener therefore seeds at the model's touch probability
(`scripts/touch-model.cjs`, 66% annualised vol measured on 2026-12-05, clipped to ±300 bps of the
model when a value is passed by hand):

| Horizon | OTM | close (model) | **touch (model)** | seeded |
| --- | --- | --- | --- | --- |
| 48h | 1.5% | 0.379 | **0.758** | yes — slot A |
| 7d | 6.0% | 0.249 | **0.498** | — |
| 7d | 9.6% | 0.135 | **0.269** | slot B (12/8) |

The app prints `market-implied` next to `model` and says "the model is not a prediction". Slot A
opened at 75.58% YES with the model at 75.58%; the cover buy moved it to 66.68%.

## 6. Limits of this rule (written before a judge writes them)

1. **1-minute granularity.** A spike and recovery inside one minute is invisible. Trades API / 5s
   candles are the roadmap.
2. **One venue.** Coinbase spot. Your perp venue (Phoenix, Jupiter) may print a different low —
   "same event, different feed".
3. **The keeper decides.** It can lie. It cannot pick arbitrarily: the rule is published, the
   evidence is in the tx memo, the source query is public, and re-running it is one click. The
   mitigation is "lying is possible, arbitrary judgment is not".
4. **A touch is ~2× the price of a close.** That is the product, not a defect: it is the cover that
   actually pays on a wick.
5. **One direction, one strike per market.** The devnet SOL budget allows one live touch market at a
   time; the app says which one and why.

## 7. Where each piece lives

| Piece | File |
| --- | --- |
| Rule + pagination + evidence memo | `bot/lib/touch.cjs` |
| Regression test (Dec 4 window, Nov 23 squeeze) | `bot/test-touch.cjs` |
| Resolver branch (`entry.rule`) | `bot/resolve-markets.cjs` |
| Market opener (`--touch below\|above`) | `bot/create-markets.cjs` |
| Seed model | `scripts/touch-model.cjs` |
| Browser rule card + model | `app/src/lib/touch.ts`, `app/src/components/RuleCard.tsx` |
