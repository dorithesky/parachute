/**
 * The cover-market catalogue. The keeper bot creates markets on devnet, writes
 * `public/markets.json`, and the app reads live market state from chain in one
 * batched RPC call.
 */
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { CATALOG_URL } from "./constants";
import { fetchMarkets, marketState, type MarketState } from "./helpers";

export interface CatalogEntry {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
  createdAt: string;
  /** Settlement rule. Absent = "expiry" (the closing-price rule). */
  rule?: "expiry" | "touch-below" | "touch-above";
  /** For touch markets: the start of the barrier window (= createdAt). */
  windowStart?: string;
}

export interface LiveMarket extends CatalogEntry {
  pda: PublicKey;
  account: MarketAccount;
  state: MarketState;
}

/** Rule of a catalogue entry, defaulted for the markets created before v3. */
export function ruleOf(m: CatalogEntry): "expiry" | "touch-below" | "touch-above" {
  return m.rule ?? "expiry";
}

/** Window start in unix seconds (touch markets), or undefined for expiry. */
export function windowStartOf(m: CatalogEntry): number | undefined {
  const iso = m.windowStart ?? (ruleOf(m) !== "expiry" ? m.createdAt : undefined);
  const t = iso ? Date.parse(iso) / 1000 : NaN;
  return Number.isFinite(t) ? t : undefined;
}

export async function loadCatalog(): Promise<CatalogEntry[]> {
  const res = await fetch(`${CATALOG_URL}?t=${Math.floor(Date.now() / 60000)}`, { cache: "no-store" });
  if (!res.ok) return [];
  const body = await res.json();
  const list: CatalogEntry[] = Array.isArray(body) ? body : body.markets ?? [];
  return list.filter(
    (m) => Number.isFinite(m.marketId) && Number.isFinite(m.strike) && !(m as any).hidden,
  );
}

export async function loadLiveMarkets(client: PmAmmClient): Promise<LiveMarket[]> {
  const catalog = await loadCatalog();
  if (catalog.length === 0) return [];
  const pdas = catalog.map((m) => client.marketPda(m.marketId));
  const accounts = await fetchMarkets(client, pdas);
  const out: LiveMarket[] = [];
  catalog.forEach((entry, i) => {
    const account = accounts[i];
    if (!account) return;
    out.push({
      ...entry,
      endTs: account.endTs.toNumber(), // the chain is the source of truth for expiry
      name: Buffer.from(account.name as unknown as number[])
        .toString("utf8")
        .replace(/\u0000/g, ""),
      pda: pdas[i],
      account,
      state: marketState(account),
    });
  });
  return out;
}

export function liveOnly(markets: LiveMarket[], nowSecs = Date.now() / 1000): LiveMarket[] {
  return markets
    .filter((m) => !m.state.resolved && m.state.secondsLeft > 30)
    .sort((a, b) => a.strike - b.strike);
}

export interface Holding {
  market: LiveMarket;
  side: "yes" | "no";
  tokens: number;
}

/** Token balances of both sides for every catalogued market, in one RPC call. */
export async function loadHoldings(
  client: PmAmmClient,
  owner: PublicKey,
  markets: LiveMarket[],
): Promise<Holding[]> {
  if (markets.length === 0) return [];
  const atas: { market: LiveMarket; side: "yes" | "no"; ata: PublicKey }[] = [];
  for (const m of markets) {
    atas.push({ market: m, side: "yes", ata: ataFor(client.yesMint(m.pda), owner) });
    atas.push({ market: m, side: "no", ata: ataFor(client.noMint(m.pda), owner) });
  }
  const infos = await client.connection.getMultipleParsedAccounts(atas.map((a) => a.ata));
  const out: Holding[] = [];
  infos.value.forEach((info, i) => {
    const parsed = info?.data as any;
    const amount = parsed?.parsed?.info?.tokenAmount?.uiAmount;
    if (typeof amount === "number" && amount > 0) {
      out.push({ market: atas[i].market, side: atas[i].side, tokens: amount });
    }
  });
  return out;
}

function ataFor(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner);
}
