/**
 * Live perp positions, read from the wallet (no signing).
 *
 * Two sources, both read-only:
 *  - an injected wallet (Phantom / Solflare / Backpack) — we only ask for the
 *    public key, so no transaction is signed and no approval is needed to look;
 *  - a pasted address, for a visitor who does not want to connect.
 *
 * Positions come from Jupiter Perps (mainnet public API, CORS-enabled, no key).
 * Parachute's cover markets are devnet pm-AMM markets; the app never touches
 * mainnet funds — it only reads the position so the cover can be sized to it.
 */
import { liqPrice, type Position, type Side } from "./cover";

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

const JUP_POSITIONS = "https://perps-api.jup.ag/v1/positions";
const JUP_STATS = "https://perps-api.jup.ag/v1/market-stats?mint=So11111111111111111111111111111111111111112";

/** Raw USD values come back as strings scaled by 1e6. */
function usd(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n / 1e6 : NaN;
}
function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : NaN;
}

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

function toPosition(raw: any, markFallback: number): PerpPosition | null {
  const asset = String(raw?.asset ?? "").toUpperCase();
  if (asset !== "SOL") return null;
  const side: Side = raw?.side === "short" ? "short" : "long";
  const entry = usd(raw?.entryPriceUsd);
  const liqUsd = usd(raw?.liquidationPriceUsd);
  const sizeToken = num(raw?.sizeTokenAmount) / 1e9; // SOL custody, 9 dp
  const sizeUsd = usd(raw?.sizeUsd);
  const collateral = usd(raw?.collateralUsd);
  const leverage = num(raw?.leverage) || (collateral > 0 ? sizeUsd / collateral : NaN);
  const size = Number.isFinite(sizeToken) && sizeToken > 0 ? sizeToken : sizeUsd / (entry || markFallback);
  if (!(entry > 0) || !(size > 0)) return null;
  return {
    side,
    entry,
    size,
    leverage: Number.isFinite(leverage) && leverage > 0 ? leverage : sizeUsd / collateral,
    liqOverride: liqUsd > 0 ? liqUsd : undefined,
    marginOverride: collateral > 0 ? collateral : undefined,
    source: "Jupiter Perps",
    positionPubkey: String(raw?.positionPubkey ?? ""),
    asset,
    sizeUsd,
    collateralUsd: collateral,
    markPriceUsd: usd(raw?.markPriceUsd) || markFallback,
    liqUsd,
    pnlPct: num(raw?.pnlAfterFeesPct),
    leverageFromExchange: leverage,
  };
}

export interface PositionLookup {
  ok: boolean;
  positions: PerpPosition[];
  mark: number;
  error?: string;
  /** True when the API answered for this wallet (even with no positions). */
  answered: boolean;
}

/** Read SOL-PERP positions for an address (no signature, no key). */
export async function fetchJupiterPositions(address: string): Promise<PositionLookup> {
  let mark = NaN;
  try {
    const s = await fetch(JUP_STATS, { cache: "no-store" });
    if (s.ok) {
      const b = await s.json();
      mark = Number(b?.price) || NaN;
    }
  } catch {
    /* stats are only a fallback price */
  }
  try {
    const res = await fetch(`${JUP_POSITIONS}?walletAddress=${encodeURIComponent(address)}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, positions: [], mark, answered: false, error: `Jupiter API ${res.status}` };
    }
    const body = await res.json();
    const list: any[] = Array.isArray(body?.dataList) ? body.dataList : [];
    const positions = list
      .map((raw) => toPosition(raw, mark))
      .filter((p): p is PerpPosition => p !== null)
      .sort((a, b) => b.sizeUsd - a.sizeUsd);
    return { ok: true, positions, mark, answered: true };
  } catch (e: any) {
    return {
      ok: false,
      positions: [],
      mark,
      answered: false,
      error: e?.message ? String(e.message).slice(0, 120) : "Jupiter API unreachable",
    };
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
