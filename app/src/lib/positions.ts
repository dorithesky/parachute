/**
 * Live perp positions, read from the wallet (no signing).
 *
 * Two sources, both read-only:
 *  - an injected wallet (Phantom / Solflare / Backpack) — we only ask for the
 *    public key, so no transaction is signed and no approval is needed to look;
 *  - a pasted address, for a visitor who does not want to connect.
 *
 * Positions come from Jupiter Perps (mainnet public API, CORS-enabled, no key).
 * The response is parsed by `positions.parse.ts`, which owns the field mapping
 * and the schema-change detection; this file only does the fetching.
 * Parachute's cover markets are devnet pm-AMM markets; the app never touches
 * mainnet funds — it only reads the position so the cover can be sized to it.
 */
import { liqPrice, type Position } from "./cover";
import {
  parseJupiterPositions,
  toPosition,
  type ParsedPositions,
  type PerpLeg,
  type SchemaState,
} from "./positions.parse";

export type WalletKind = "phantom" | "solflare" | "backpack";

export interface InjectedWallet {
  kind: WalletKind;
  name: string;
  provider: any;
}

/** Wallets that are actually installed on this browser. */
export function detectWallets(): InjectedWallet[] {
  const w = window as any;
  const out: InjectedWallet[] = [];
  if (w.phantom?.solana) {
    out.push({ kind: "phantom", name: "Phantom", provider: w.phantom.solana });
  }
  if (w.solflare?.isSolflare) {
    out.push({ kind: "solflare", name: "Solflare", provider: w.solflare });
  }
  if (w.backpack) {
    out.push({ kind: "backpack", name: "Backpack", provider: w.backpack });
  }
  return out;
}

export interface ConnectedWallet {
  kind: WalletKind;
  name: string;
  address: string;
}

export async function connectInjected(wallet: InjectedWallet): Promise<ConnectedWallet> {
  const res = await wallet.provider.connect();
  const address =
    res?.publicKey?.toString?.() ??
    wallet.provider.publicKey?.toString?.() ??
    (typeof res === "string" ? res : null);
  if (!address) throw new Error(`${wallet.name} did not return an address`);
  return { kind: wallet.kind, name: wallet.name, address };
}

export async function disconnectInjected(wallet: InjectedWallet): Promise<void> {
  try {
    await wallet.provider.disconnect?.();
  } catch {
    /* some wallets throw when already disconnected */
  }
}

// ---- Jupiter Perps ---------------------------------------------------------

export const JUP_POSITIONS = "https://perps-api.jup.ag/v1/positions";
export const JUP_STATS =
  "https://perps-api.jup.ag/v1/market-stats?mint=So11111111111111111111111111111111111111112";
/** The leaderboard the Watch-a-trader rail is built from. */
export const JUP_TOP_TRADERS = "https://perps-api.jup.ag/v1/top-traders";

export interface PerpPosition extends Position {
  positionPubkey: string;
  asset: string;
  sizeUsd: number;
  collateralUsd: number;
  markPriceUsd: number;
  liqUsd: number;
  pnlPct: number;
  leverageFromExchange: number;
}

export interface PositionLookup {
  ok: boolean;
  positions: PerpPosition[];
  /** SOL-PERP legs exactly as parsed (kept for the developer panel). */
  legs: PerpLeg[];
  /** Positions on BTC/ETH inside the same wallet, filtered out of the ladder. */
  otherAssets: { symbol: string; side: "long" | "short"; liq: number }[];
  mark: number;
  error?: string;
  /** True when the API answered for this wallet (even with no positions). */
  answered: boolean;
  /** "ok" | "changed" | "empty" — see positions.parse.ts. */
  schema: SchemaState;
  schemaNote?: string;
  /** When the answer arrived, so a card can say "read at 21:04:12". */
  readAt: string;
  /** The address this answer belongs to. */
  address: string;
}

/**
 * Read SOL-PERP positions for an address (no signature, no key).
 *
 * `fetchImpl` is injectable so the parser can be exercised against the live API
 * from a test without a browser.
 */
export async function fetchJupiterPositions(
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PositionLookup> {
  const readAt = new Date().toISOString();
  const empty = (error: string, mark = NaN): PositionLookup => ({
    ok: false,
    positions: [],
    legs: [],
    otherAssets: [],
    mark,
    answered: false,
    error,
    schema: "changed",
    readAt,
    address,
  });

  let mark = NaN;
  try {
    const s = await fetchImpl(JUP_STATS, { cache: "no-store" });
    if (s.ok) {
      const b = await s.json();
      mark = Number(b?.price) || NaN;
    }
  } catch {
    /* stats are only a fallback price */
  }

  try {
    const res = await fetchImpl(`${JUP_POSITIONS}?walletAddress=${encodeURIComponent(address)}`, {
      cache: "no-store",
    });
    if (!res.ok) return empty(`Jupiter API ${res.status}`, mark);
    const body = await res.json();
    const parsed: ParsedPositions = parseJupiterPositions(body);
    return {
      ok: parsed.schema !== "changed",
      positions: parsed.legs.map(toPosition),
      legs: parsed.legs,
      otherAssets: parsed.otherAssets,
      mark,
      answered: true,
      schema: parsed.schema,
      schemaNote: parsed.schemaNote,
      readAt,
      address,
    };
  } catch (e: any) {
    return empty(e?.message ? String(e.message).slice(0, 120) : "Jupiter API unreachable", mark);
  }
}

/** A short display form of an address. */
export function shortAddr(a: string): string {
  return a.length > 9 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** PnL of a position at a price, from the exchange fields when available. */
export function positionLoss(p: Position): number {
  const liq = liqPrice(p);
  const perSol = p.side === "long" ? p.entry - liq : liq - p.entry;
  return Math.abs(perSol * p.size);
}

export interface SolStats {
  price: number;
  change24h: number;
  volume24h: number;
}

/** SOL mark price + 24h change from Jupiter's public stats (no key). */
export async function fetchSolStats(): Promise<SolStats | null> {
  try {
    const res = await fetch(JUP_STATS, { cache: "no-store" });
    if (!res.ok) return null;
    const b = await res.json();
    const price = Number(b?.price);
    const change24h = Number(b?.priceChange24H);
    if (!Number.isFinite(price)) return null;
    return {
      price,
      change24h: Number.isFinite(change24h) ? change24h : 0,
      volume24h: Number(b?.volume) || 0,
    };
  } catch {
    return null;
  }
}
