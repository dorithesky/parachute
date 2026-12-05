/**
 * Pyth SOL/USD straight from the on-chain PriceUpdateV2 account — no API key,
 * no rate-limited Hermes. Falls back to a public spot ticker only for display;
 * settlement always uses the on-chain account (see bot/resolve-markets.cjs).
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { MAINNET_RPC_FALLBACKS, PYTH_SOL_USD } from "./constants";

export interface SpotPrice {
  price: number;
  conf: number;
  publishTime: number;
  source: "pyth-onchain" | "coinbase";
  /** Why the on-chain read failed, when a fallback was used. */
  fallbackReason?: string;
  feedId?: string;
  verificationLevel?: number;
}

const mainnetConnections = MAINNET_RPC_FALLBACKS.map((url) => new Connection(url, "confirmed"));

export function parsePriceUpdateV2(data: Uint8Array): {
  price: number;
  conf: number;
  publishTime: number;
  feedId: string;
  verificationLevel: number;
} {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const verificationLevel = data[40];
  const feedId = Buffer.from(data.subarray(41, 73)).toString("hex");
  const raw = Number(dv.getBigInt64(73, true));
  const conf = Number(dv.getBigUint64(81, true));
  const expo = dv.getInt32(89, true);
  const publishTime = Number(dv.getBigInt64(93, true));
  const scale = Math.pow(10, expo);
  return { price: raw * scale, conf: conf * scale, publishTime, feedId: "0x" + feedId, verificationLevel };
}

export async function readPythSpot(): Promise<SpotPrice> {
  let lastError: unknown = null;
  for (const conn of mainnetConnections) {
    try {
      const info = await conn.getAccountInfo(PYTH_SOL_USD);
      if (!info) throw new Error("Pyth account not found on mainnet");
      const p = parsePriceUpdateV2(info.data);
      return { ...p, source: "pyth-onchain" };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Pyth account unreachable");
}

async function coinbaseSpot(): Promise<SpotPrice> {
  const res = await fetch("https://api.coinbase.com/v2/prices/SOL-USD/spot");
  if (!res.ok) throw new Error(`spot ticker ${res.status}`);
  const body = await res.json();
  return {
    price: Number(body.data.amount),
    conf: 0,
    publishTime: Math.floor(Date.now() / 1000),
    source: "coinbase",
  };
}

/** Pyth first; a public ticker if the mainnet RPC is unreachable from the browser. */
export async function getSpot(): Promise<SpotPrice> {
  try {
    return await readPythSpot();
  } catch (e: any) {
    const spot = await coinbaseSpot();
    return { ...spot, fallbackReason: String(e?.message ?? e).slice(0, 120) };
  }
}
