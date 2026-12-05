/**
 * Jupiter Perps position parsing — pure functions, no browser, no network.
 *
 * The live API (GET https://perps-api.jup.ag/v1/positions?walletAddress=…)
 * returns positions with this shape (captured 2026-12-05T12:05Z):
 *
 *   marketMint        "So111…112" for SOL, "3NZ9J…mJh" BTC, "7vfCXT…voxs" ETH
 *   entryPrice        decimal USD string            "56.67"
 *   liquidationPrice  decimal USD string            "54.92"
 *   size              decimal USD string (notional) "10185.25"
 *   sizeUsdDelta      1e6-scaled USD string         "10185249270"
 *   collateralUsd     1e6-scaled USD string         "342256481"
 *   collateral        decimal, already USD here     "342.26"
 *   markPrice         decimal USD string            "56.68"
 *   leverage          decimal string                "29.75"
 *   pnlChangePctAfterFees  percent string           "-3.22"
 *   sizeTokenAmount   raw base units of the market  "179736932452"  (9 dp SOL)
 *   side              "long" | "short"
 *   positionPubkey, createdTime (unix s), updatedTime, tpslRequests[]
 *
 * The v2 code read `asset`, `entryPriceUsd`, `liquidationPriceUsd`, `sizeUsd`,
 * `pnlAfterFeesPct` — none of which exist — so every real position came back
 * empty. This module maps the real names, filters to SOL, and says out loud
 * when the shape is not the one it knows (`schema`), so the app can show a
 * banner instead of silently showing nothing.
 */
import type { Position, Side } from "./cover";

export const SOL_MINT = "So11111111111111111111111111111111111111112";

/** Markets Jupiter Perps lists that we recognise, with the token decimals. */
export const JUP_MARKETS: Record<string, { symbol: string; decimals: number }> = {
  [SOL_MINT]: { symbol: "SOL", decimals: 9 },
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": { symbol: "BTC", decimals: 8 },
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": { symbol: "ETH", decimals: 8 },
};

export type SchemaState = "ok" | "changed" | "empty";

export interface PerpLeg {
  positionPubkey: string;
  asset: string;
  marketMint: string;
  side: Side;
  /** USD per token. */
  entry: number;
  /** Tokens (SOL for a SOL-PERP leg). */
  size: number;
  sizeUsd: number;
  collateralUsd: number;
  mark: number;
  liq: number;
  leverage: number;
  pnlPct: number;
  createdAt: number;
  /** Take-profit / stop-loss triggers, passed through for the detail line. */
  tpsl: { type: string; triggerUsd: number }[];
  /** Fields in the raw leg we did not consume — evidence for the banner. */
  unknownFields: string[];
}

export interface ParsedPositions {
  /** SOL-PERP legs only: those are the ones Parachute can cover today. */
  legs: PerpLeg[];
  /** Legs on other markets (BTC, ETH) that were filtered out. */
  otherAssets: { symbol: string; side: Side; liq: number }[];
  /** Raw legs received, before filtering. */
  count: number;
  schema: SchemaState;
  /** Why the schema is not "ok" — shown in the UI banner. */
  schemaNote?: string;
  /** Raw field names of the first leg, for the developer panel. */
  rawFields: string[];
}

const KNOWN = new Set([
  "borrowFees",
  "borrowFeesUsd",
  "closeFees",
  "closeFeesUsd",
  "collateral",
  "collateralUsd",
  "collateralMint",
  "createdTime",
  "entryPrice",
  "leverage",
  "liquidationPrice",
  "marketMint",
  "markPrice",
  "openFees",
  "openFeesUsd",
  "pnlAfterFees",
  "pnlAfterFeesUsd",
  "pnlBeforeFees",
  "pnlBeforeFeesUsd",
  "pnlChangePctAfterFees",
  "pnlChangePctBeforeFees",
  "positionPubkey",
  "side",
  "size",
  "sizeUsdDelta",
  "sizeTokenAmount",
  "totalFees",
  "totalFeesUsd",
  "tpslRequests",
  "updatedTime",
  "value",
]);

/** Decimal string (already in human units) → number. */
function dec(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : NaN;
}

/** 1e6-scaled USD string → number. */
function micro(v: unknown): number {
  const n = dec(v);
  return Number.isFinite(n) ? n / 1e6 : NaN;
}

/** The first finite candidate, so a missing field never turns into 0. */
function first(...vals: number[]): number {
  for (const v of vals) if (Number.isFinite(v)) return v;
  return NaN;
}

function parseLeg(raw: any): PerpLeg | null {
  if (!raw || typeof raw !== "object") return null;
  const marketMint = String(raw.marketMint ?? "");
  const market = JUP_MARKETS[marketMint];
  const side: Side = raw.side === "short" ? "short" : raw.side === "long" ? "long" : "long";

  const entry = first(dec(raw.entryPrice), dec(raw.entryPriceUsd));
  const liq = first(dec(raw.liquidationPrice), dec(raw.liquidationPriceUsd));
  const sizeUsd = first(dec(raw.size), micro(raw.sizeUsdDelta), dec(raw.sizeUsd));
  const collateralUsd = first(micro(raw.collateralUsd), dec(raw.collateral));
  const mark = first(dec(raw.markPrice), dec(raw.markPriceUsd));
  const leverage = first(dec(raw.leverage));
  const pnlPct = first(dec(raw.pnlChangePctAfterFees), dec(raw.pnlAfterFeesPct));
  const decimals = market?.decimals ?? 0;
  const sizeTokens = decimals > 0 ? dec(raw.sizeTokenAmount) / Math.pow(10, decimals) : NaN;
  const size = first(sizeTokens, sizeUsd / (entry || mark));

  // A leg without these cannot be sized or covered; keeping it would put a
  // wrong liquidation price on screen.
  if (!(entry > 0) || !(size > 0) || !(liq > 0)) return null;

  const unknownFields = Object.keys(raw).filter((k) => !KNOWN.has(k));

  return {
    positionPubkey: String(raw.positionPubkey ?? ""),
    asset: market?.symbol ?? (marketMint ? marketMint.slice(0, 4) : "?"),
    marketMint,
    side,
    entry,
    size,
    sizeUsd: Number.isFinite(sizeUsd) ? sizeUsd : entry * size,
    collateralUsd: Number.isFinite(collateralUsd) ? collateralUsd : NaN,
    mark: Number.isFinite(mark) ? mark : NaN,
    liq,
    leverage: Number.isFinite(leverage) && leverage > 0 ? leverage : sizeUsd / collateralUsd,
    pnlPct,
    createdAt: dec(raw.createdTime) || 0,
    tpsl: Array.isArray(raw.tpslRequests)
      ? raw.tpslRequests.map((t: any) => ({
          type: String(t?.requestType ?? ""),
          triggerUsd: dec(t?.triggerPriceUsd),
        }))
      : [],
    unknownFields,
  };
}

/**
 * Parse a whole `/v1/positions` answer.
 *
 * `schema` is "ok" when every raw leg carried the fields this parser knows,
 * "changed" when the response arrived but not in a shape we can trust, and
 * "empty" when the wallet simply has no open positions.
 */
export function parseJupiterPositions(body: unknown): ParsedPositions {
  const dataList: any[] = Array.isArray((body as any)?.dataList) ? (body as any).dataList : [];
  const rawFields = dataList[0] && typeof dataList[0] === "object" ? Object.keys(dataList[0]) : [];
  const legs: PerpLeg[] = [];
  const otherAssets: { symbol: string; side: Side; liq: number }[] = [];
  const unknown = new Set<string>();

  for (const raw of dataList) {
    const leg = parseLeg(raw);
    if (!leg) {
      const shape = Object.keys(raw ?? {});
      if (shape.length > 0) unknown.add(`unparsed:${shape.slice(0, 3).join(",")}`);
      continue;
    }
    leg.unknownFields.forEach((f) => unknown.add(f));
    if (leg.marketMint && !JUP_MARKETS[leg.marketMint]) unknown.add(`market:${leg.marketMint}`);
    if (leg.asset === "SOL") legs.push(leg);
    else otherAssets.push({ symbol: leg.asset, side: leg.side, liq: leg.liq });
  }

  let schema: SchemaState = "ok";
  let schemaNote: string | undefined;
  if (dataList.length === 0) {
    schema = "empty";
  } else if (legs.length === 0 && otherAssets.length === 0) {
    schema = "changed";
    schemaNote = `Jupiter answered with ${dataList.length} position(s) but none had the fields we parse (entryPrice, liquidationPrice, size, marketMint). Fields seen: ${rawFields.slice(0, 6).join(", ")}`;
  } else if (dataList[0] && !("marketMint" in dataList[0])) {
    schema = "changed";
    schemaNote = `Position legs no longer carry marketMint — the parser fell back to legacy field names. Verify liquidation prices before sizing a cover.`;
  } else if (unknown.size > 0) {
    // New fields appear all the time; only a field we *need* missing is fatal.
    schemaNote = undefined;
  }

  legs.sort((a, b) => b.sizeUsd - a.sizeUsd);
  return { legs, otherAssets, count: dataList.length, schema, schemaNote, rawFields };
}

/** A PerpLeg as the cover math wants it (liq and margin from the exchange). */
export function toPosition(leg: PerpLeg): Position & {
  positionPubkey: string;
  asset: string;
  sizeUsd: number;
  collateralUsd: number;
  markPriceUsd: number;
  liqUsd: number;
  pnlPct: number;
  leverageFromExchange: number;
} {
  return {
    side: leg.side,
    entry: leg.entry,
    size: leg.size,
    leverage: leg.leverage,
    liqOverride: leg.liq,
    marginOverride: Number.isFinite(leg.collateralUsd) ? leg.collateralUsd : undefined,
    source: "Jupiter Perps",
    positionPubkey: leg.positionPubkey,
    asset: leg.asset,
    sizeUsd: leg.sizeUsd,
    collateralUsd: leg.collateralUsd,
    markPriceUsd: leg.mark,
    liqUsd: leg.liq,
    pnlPct: leg.pnlPct,
    leverageFromExchange: leg.leverage,
  };
}
