// Generated from packages/jupiter by scripts/sync-sdk.cjs — edit the package, not this file.
/**
 * @parachute/jupiter — read a wallet's live Jupiter Perps positions, read-only.
 *
 *   const [pos] = await readSolPerp("8LXPFB…");
 *
 * No key, no signature, no RPC: Jupiter's public perps API is CORS-enabled, so
 * the same three lines run in a browser console, in Node 18+, and in a bot.
 *
 * The API returns every market in one list (SOL, BTC, ETH). Parachute sells SOL
 * covers today, so only SOL-PERP legs come back; the rest are reported in
 * `otherAssets` rather than silently dropped.
 *
 * Served to browsers as `/sdk/jupiter.mjs` (generated copy — edit here, run
 * `node scripts/sync-sdk.cjs`).
 */

export const JUP_POSITIONS = "https://perps-api.jup.ag/v1/positions";
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const JUP_MARKETS = {
  [SOL_MINT]: { symbol: "SOL", decimals: 9 },
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": { symbol: "BTC", decimals: 8 },
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": { symbol: "ETH", decimals: 8 },
};

const dec = (v) => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : NaN;
};
const micro = (v) => {
  const n = dec(v);
  return Number.isFinite(n) ? n / 1e6 : NaN;
};
const first = (...vals) => {
  for (const v of vals) if (Number.isFinite(v)) return v;
  return NaN;
};

function parseLeg(raw) {
  if (!raw || typeof raw !== "object") return null;
  const marketMint = String(raw.marketMint ?? "");
  const market = JUP_MARKETS[marketMint];
  const side = raw.side === "short" ? "short" : "long";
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
  if (!(entry > 0) || !(size > 0) || !(liq > 0)) return null;
  return {
    asset: market?.symbol ?? (marketMint ? marketMint.slice(0, 4) : "?"),
    marketMint,
    positionPubkey: String(raw.positionPubkey ?? ""),
    side,
    entry,
    size,
    sizeUsd: Number.isFinite(sizeUsd) ? sizeUsd : entry * size,
    leverage: Number.isFinite(leverage) && leverage > 0 ? leverage : sizeUsd / collateralUsd,
    liq,
    mark: Number.isFinite(mark) ? mark : NaN,
    margin: Number.isFinite(collateralUsd) ? collateralUsd : NaN,
    pnlPct,
    createdAt: dec(raw.createdTime) || 0,
  };
}

/**
 * Read SOL-PERP positions for an address.
 * @returns {Promise<{positions: object[], otherAssets: object[], count: number, readAt: string}>}
 */
export async function readSolPerp(address, { fetch: fetchImpl = globalThis.fetch, url = JUP_POSITIONS } = {}) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(address ?? "").trim())) {
    throw new Error("that is not a Solana address");
  }
  const res = await fetchImpl(`${url}?walletAddress=${encodeURIComponent(String(address).trim())}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Jupiter API ${res.status}`);
  const body = await res.json();
  const list = Array.isArray(body?.dataList) ? body.dataList : [];
  const positions = [];
  const otherAssets = [];
  for (const raw of list) {
    const leg = parseLeg(raw);
    if (!leg) continue;
    if (leg.asset === "SOL") positions.push(leg);
    else otherAssets.push({ symbol: leg.asset, side: leg.side, liq: leg.liq });
  }
  positions.sort((a, b) => b.sizeUsd - a.sizeUsd);
  return { positions, otherAssets, count: list.length, readAt: new Date().toISOString() };
}

export default readSolPerp;
