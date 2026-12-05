# Parachute SDK

Three packages, no build step, no wallet, no key.

| Package | What it is | Entry |
| --- | --- | --- |
| `@parachute/core` | liquidation price, margin, touch probability, cover sizing | `src/index.mjs` |
| `@parachute/jupiter` | `readSolPerp(address)` — live Jupiter Perps positions, read-only | `src/index.mjs` |
| `@parachute/cli` | `parachute-quote` — the same quote from a shell, as JSON | `bin/parachute-quote.mjs` |

## Three lines

```js
import { readSolPerp, coverQuote } from "https://dorithesky.github.io/parachute/sdk/parachute.esm.js";
const { positions: [pos] } = await readSolPerp("8LXPFB…");
const q = await coverQuote(pos, { rule: "touch", horizon: "7d" });
// { strike: 55.7, premium: 9.28, payout: 26.49, coverage: 0.211, … }
```

`coverQuote` prices against the published `quote.json` (live pm-AMM reserves,
written by the keeper) with plain arithmetic — no RPC, no program client.

## CLI

```sh
node packages/cli/bin/parachute-quote.mjs --entry 56.50 --size 10 --lev 10 --liq 51.2 --touch 7d
node packages/cli/bin/parachute-quote.mjs --address 8LXPFB… --touch 48h --pretty
```

Output is one JSON object: the position it priced and the cover it found.

## Honesty

The probability model is a driftless GBM with 66% annualised vol (measured
2026-12-05) and a reflection-principle barrier — it is a model, not a forecast.
The premium always comes from the market's own price, not the model.
