# Jupiter Perps fixtures

`jupiter-positions-2026-12-05.json` is the raw answer of

```
GET https://perps-api.jup.ag/v1/positions?walletAddress=<wallet>
```

captured on **2026-12-05T12:05Z** for five wallets, together with the wallet
address and capture time. It is copied verbatim from
`research/parachute_v3_api_fixtures_2026-12-05.json` so that `npm test` runs
from a fresh clone without the research folder.

Cases:

| key | wallet | what it holds |
|---|---|---|
| `one-short` | `AhHdYm…EKQ7` | 1 SOL-PERP short, 13.25x |
| `two-positions` | `CHq7sw…SnVv` | 2 SOL-PERP legs (1.79x long, 10.59x short) |
| `three-positions` | `8LXPFB…ojd5` | SOL long **plus BTC and ETH** — the filter case |
| `empty` | `Q4ibd…F947` | no positions (the builder wallet) |
| `one-long` | `7ZPhwq…KwSo` | 1 SOL-PERP long, 40.2x |

Live positions move (that is the point of the product), so a test that asserts
today's numbers would rot. These are assertions about the *parser*: the same
bytes must always become the same position.
