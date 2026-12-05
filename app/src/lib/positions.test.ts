/**
 * Jupiter Perps parser tests — `npm test` (node's runner, TS stripped).
 *
 * Gate G1: the five captured API answers parse to the right positions, the SOL
 * filter drops BTC/ETH, and three real wallets parsed five times each give the
 * same answer 15/15. The live API is exercised too when `LIVE=1` is set.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { JUP_MARKETS, SOL_MINT, parseJupiterPositions, toPosition } from "./positions.parse.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(
  readFileSync(join(here, "fixtures", "jupiter-positions-2026-12-05.json"), "utf8"),
) as Record<string, { wallet: string; capturedAt: string; response: any }>;

const near = (a: number, b: number, eps = 0.005) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

describe("the five captured answers", () => {
  it("one-short: a 13.25x SOL short at $71.74 liquidating at $76.95", () => {
    const p = parseJupiterPositions(fixtures["one-short"].response);
    assert.equal(p.schema, "ok");
    assert.equal(p.count, 1);
    assert.equal(p.legs.length, 1);
    const leg = p.legs[0];
    assert.equal(leg.asset, "SOL");
    assert.equal(leg.side, "short");
    near(leg.entry, 71.74);
    near(leg.liq, 76.95);
    near(leg.leverage, 13.25);
    near(leg.sizeUsd, 105394.3);
    near(leg.collateralUsd, 7950.398969, 0.001);
    near(leg.size, 105394.3 / 71.74, 0.01);
    near(leg.pnlPct, 276.63);
    assert.equal(leg.positionPubkey, "DQ79VV7w8Q9FXDqmS9Q7ESMBzLRZGkYAoqK528gHPfSU");
  });

  it("two-positions: both SOL legs, largest notional first", () => {
    const p = parseJupiterPositions(fixtures["two-positions"].response);
    assert.equal(p.schema, "ok");
    assert.equal(p.legs.length, 2);
    assert.equal(p.otherAssets.length, 0);
    assert.equal(p.legs[0].sizeUsd > p.legs[1].sizeUsd, true);
    const long = p.legs.find((l) => l.side === "long")!;
    const short = p.legs.find((l) => l.side === "short")!;
    near(long.liq, 48.8);
    near(short.liq, 60.1);
    near(short.entry, 55.05);
  });

  it("three-positions: one SOL leg is kept and BTC/ETH are reported, not dropped silently", () => {
    const p = parseJupiterPositions(fixtures["three-positions"].response);
    assert.equal(p.count, 3);
    assert.equal(p.legs.length, 1);
    assert.equal(p.legs[0].asset, "SOL");
    near(p.legs[0].liq, 54.92);
    near(p.legs[0].collateralUsd, 342.256481, 0.001);
    assert.equal(p.otherAssets.length, 2);
    assert.deepEqual(p.otherAssets.map((o) => o.symbol).sort(), ["BTC", "ETH"]);
    near(p.otherAssets.find((o) => o.symbol === "BTC")!.liq, 41715.96);
    near(p.otherAssets.find((o) => o.symbol === "ETH")!.liq, 1366.97);
  });

  it("empty: a wallet with no positions answers, and says so", () => {
    const p = parseJupiterPositions(fixtures.empty.response);
    assert.equal(p.schema, "empty");
    assert.equal(p.count, 0);
    assert.equal(p.legs.length, 0);
  });

  it("one-long: a 40.2x long liquidating at $53.64 with $100 of margin", () => {
    const p = parseJupiterPositions(fixtures["one-long"].response);
    assert.equal(p.legs.length, 1);
    const leg = p.legs[0];
    assert.equal(leg.side, "long");
    near(leg.entry, 54.85);
    near(leg.liq, 53.64);
    near(leg.collateralUsd, 100.023608, 0.001);
    near(leg.leverage, 40.2);
  });

  it("every leg's notional is consistent with entry × size", () => {
    for (const key of ["one-short", "two-positions", "three-positions", "one-long"]) {
      for (const leg of parseJupiterPositions(fixtures[key].response).legs) {
        const ratio = (leg.entry * leg.size) / leg.sizeUsd;
        assert.ok(Math.abs(ratio - 1) < 0.005, `${key}: ${ratio}`);
      }
    }
  });
});

describe("the position handed to the cover math", () => {
  it("uses the exchange's liquidation price and margin, not the model", () => {
    const leg = parseJupiterPositions(fixtures["three-positions"].response).legs[0];
    const pos = toPosition(leg);
    assert.equal(pos.liqOverride, 54.92);
    assert.equal(pos.marginOverride, leg.collateralUsd);
    assert.equal(pos.source, "Jupiter Perps");
    assert.equal(pos.side, "long");
    assert.equal(pos.asset, "SOL");
  });
});

describe("G1 — determinism", () => {
  const wallets = ["one-short", "three-positions", "one-long"];
  it("three real wallets × five parses = 15/15 identical", () => {
    let same = 0;
    let total = 0;
    for (const key of wallets) {
      const first = parseJupiterPositions(fixtures[key].response);
      for (let i = 0; i < 5; i++) {
        total += 1;
        const again = parseJupiterPositions(
          JSON.parse(JSON.stringify(fixtures[key].response)), // fresh bytes, not a shared object
        );
        assert.deepEqual(again, first, `${key} run ${i}`);
        same += 1;
      }
    }
    assert.equal(same, 15);
    assert.equal(total, 15);
  });

  it("a leg is parsed the same whether the answer is re-fetched or re-read", () => {
    const a = fixtures["two-positions"].response;
    const b = JSON.parse(JSON.stringify(a));
    assert.deepEqual(parseJupiterPositions(a), parseJupiterPositions(b));
  });
});

describe("schema changes are said out loud, never swallowed", () => {
  it("flags the old v2 field names instead of returning nothing", () => {
    const legacy = {
      dataList: [
        {
          asset: "SOL",
          side: "long",
          entryPriceUsd: "56000000",
          liquidationPriceUsd: "51000000",
          sizeUsd: "1000000000",
        },
      ],
      count: 1,
    };
    const p = parseJupiterPositions(legacy);
    assert.equal(p.schema, "changed");
    assert.match(p.schemaNote ?? "", /marketMint|fields we parse/);
  });

  it("flags an unknown market mint", () => {
    const body = JSON.parse(JSON.stringify(fixtures["one-long"].response));
    body.dataList[0].marketMint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const p = parseJupiterPositions(body);
    assert.equal(p.legs.length, 0);
    assert.equal(p.otherAssets.length, 1);
    assert.equal(p.otherAssets[0].symbol, "JUPy");
  });

  it("rejects a leg with no usable price rather than showing a $0 liquidation", () => {
    const p = parseJupiterPositions({
      dataList: [{ marketMint: SOL_MINT, side: "long", size: "0" }],
      count: 1,
    });
    assert.equal(p.legs.length, 0);
    assert.equal(p.schema, "changed");
  });

  it("knows the three mints the API uses", () => {
    assert.equal(Object.keys(JUP_MARKETS).length, 3);
    assert.equal(JUP_MARKETS[SOL_MINT].symbol, "SOL");
  });
});

// Live check: `LIVE=1 npm test` re-runs the 15/15 gate against the real API.
describe("G1 live (LIVE=1)", { skip: process.env.LIVE !== "1" }, () => {
  const liveWallets = [
    "AhHdYm4exzexzUdndkUoj9SQUGq3PA1ruFhTQD5LEKQ7",
    "8LXPFBQCkN7wNtZajCg8b8gSabDTFZZUJhJRAiQoojd5",
    "7ZPhwqauSLEjoKMWKNyeMrh1WjVkKk8T6L7Ds9HoKwSo",
  ];
  it("three live wallets × five fetches parse identically (15/15)", async () => {
    let same = 0;
    for (const wallet of liveWallets) {
      let first: string | null = null;
      for (let i = 0; i < 5; i++) {
        const res = await fetch(
          `https://perps-api.jup.ag/v1/positions?walletAddress=${wallet}`,
        );
        assert.equal(res.ok, true, `${wallet} HTTP ${res.status}`);
        const parsed = parseJupiterPositions(await res.json());
        // updatedTime/pnl move between reads; the parsed geometry must not.
        const shape = JSON.stringify(
          parsed.legs.map((l) => [l.positionPubkey, l.asset, l.side, l.entry, l.liq, l.size]),
        );
        if (first === null) first = shape;
        else assert.equal(shape, first, `${wallet} fetch ${i}`);
        same += 1;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    assert.equal(same, 15);
  });
});
