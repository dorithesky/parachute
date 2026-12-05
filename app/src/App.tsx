import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useBurnerWallet } from "./lib/useBurnerWallet";
import { getSpot, type SpotPrice } from "./lib/pyth";
import { loadHoldings, loadLiveMarkets, liveOnly, type Holding, type LiveMarket } from "./lib/markets";
import { quoteSwap, minOutput } from "./lib/helpers";
import {
  buildCoverPlan,
  fmtCountdown,
  fmtPct,
  fmtPrice,
  fmtUsd,
  liqPrice,
  marginOf,
  payoffSeries,
  pickStrike,
  strikeGapPct,
  type Position,
  type Side,
} from "./lib/cover";
import { BUILDER, PROGRAM_ID, REPO_URL, SOLSCAN, SOLSCAN_ACCOUNT } from "./lib/constants";
import { PayoffChart } from "./components/PayoffChart";

type TxState = { status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string };

const PRESETS: { label: string; pos: Omit<Position, "entry"> }[] = [
  { label: "5x long", pos: { side: "long", size: 10, leverage: 5 } },
  { label: "10x long", pos: { side: "long", size: 10, leverage: 10 } },
  { label: "20x long", pos: { side: "long", size: 10, leverage: 20 } },
  { label: "10x short", pos: { side: "short", size: 10, leverage: 10 } },
];

export default function App() {
  const { client, publicKey, balances, status, error, refresh, reset } = useBurnerWallet({
    storageKey: "parachute-burner",
  });

  const [spot, setSpot] = useState<SpotPrice | null>(null);
  const [spotError, setSpotError] = useState<string | null>(null);
  const [markets, setMarkets] = useState<LiveMarket[]>([]);
  const [marketsError, setMarketsError] = useState<string | null>(null);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [side, setSide] = useState<Side>("long");
  const [entry, setEntry] = useState<string>("");
  const [size, setSize] = useState<string>("10");
  const [leverage, setLeverage] = useState<string>("10");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [buy, setBuy] = useState<TxState>({ status: "idle" });
  const [claim, setClaim] = useState<TxState>({ status: "idle" });
  const [now, setNow] = useState(Date.now() / 1000);
  const autoEntry = useRef(true);

  // --- price ---------------------------------------------------------------
  const loadSpot = useCallback(async () => {
    try {
      const s = await getSpot();
      setSpot(s);
      setSpotError(null);
    } catch (e: any) {
      setSpotError(e?.message ?? "price unavailable");
    }
  }, []);

  useEffect(() => {
    loadSpot();
    const t = setInterval(loadSpot, 30_000);
    return () => clearInterval(t);
  }, [loadSpot]);

  useEffect(() => {
    if (spot && autoEntry.current) {
      setEntry(spot.price.toFixed(2));
    }
  }, [spot]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 15_000);
    return () => clearInterval(t);
  }, []);

  // --- markets -------------------------------------------------------------
  const loadMarkets = useCallback(async () => {
    if (!client) return;
    try {
      const all = await loadLiveMarkets(client);
      setMarkets(liveOnly(all));
      setMarketsError(null);
    } catch (e: any) {
      setMarketsError(e?.message ?? "could not read markets");
    } finally {
      setMarketsLoading(false);
    }
  }, [client]);

  useEffect(() => {
    loadMarkets();
    const t = setInterval(loadMarkets, 60_000);
    return () => clearInterval(t);
  }, [loadMarkets]);

  const refreshHoldings = useCallback(async () => {
    if (!client || !publicKey) return;
    try {
      const all = await loadLiveMarkets(client);
      setHoldings(await loadHoldings(client, publicKey, all));
    } catch {
      /* holdings are a nice-to-have; the trade path does not depend on them */
    }
  }, [client, publicKey]);

  useEffect(() => {
    refreshHoldings();
  }, [refreshHoldings, markets.length]);

  // --- position ------------------------------------------------------------
  const position: Position = useMemo(
    () => ({
      side,
      entry: Number(entry) || 0,
      size: Number(size) || 0,
      leverage: Number(leverage) || 1,
    }),
    [side, entry, size, leverage],
  );

  const liq = useMemo(() => (position.entry > 0 ? liqPrice(position) : 0), [position]);
  const margin = useMemo(() => (position.entry > 0 ? marginOf(position) : 0), [position]);

  const selected = useMemo(() => {
    if (markets.length === 0 || liq <= 0) return null;
    const explicit = markets.find((m) => m.marketId === selectedId);
    if (explicit) return explicit;
    return pickStrike(markets, liq, side);
  }, [markets, liq, side, selectedId]);

  const plan = useMemo(() => {
    if (!selected || liq <= 0) return null;
    try {
      const quote = (direction: any, amountInMicro: number) =>
        quoteSwap(selected.account, direction, amountInMicro);
      const capacity = quoteSwap(
        selected.account,
        side === "long" ? "usdcToNo" : "usdcToYes",
        40_000_000,
      ).out;
      return buildCoverPlan(position, selected.strike, quote, capacity / 1_000_000);
    } catch {
      return null;
    }
  }, [selected, position, side, liq]);

  const series = useMemo(() => {
    if (!plan || liq <= 0 || position.entry <= 0) return [];
    const low = Math.min(liq, plan.strike) * 0.9;
    const high = Math.max(position.entry, plan.strike) * 1.08;
    return payoffSeries(position, plan, low, high, 70);
  }, [plan, liq, position]);

  const gap = selected && liq > 0 ? strikeGapPct(liq, selected.strike) : 0;

  // A confirmation belongs to the position it was made for.
  useEffect(() => {
    setBuy({ status: "idle" });
  }, [side, entry, size, leverage, selectedId]);

  // --- actions -------------------------------------------------------------
  async function buyCover() {
    if (!client || !selected || !plan) return;
    setBuy({ status: "pending" });
    try {
      const q = quoteSwap(selected.account, plan.direction, plan.premiumMicro);
      const sig = await client.send.swap(
        selected.pda,
        plan.direction,
        plan.premiumMicro,
        minOutput(q),
      );
      setBuy({ status: "done", sig });
      await refresh();
      await loadMarkets();
      await refreshHoldings();
    } catch (e: any) {
      setBuy({ status: "error", msg: e?.message?.split("\n")[0] ?? "swap failed" });
    }
  }

  async function claimOne(h: Holding) {
    if (!client) return;
    setClaim({ status: "pending" });
    try {
      const sig = await client.send.claimWinnings(h.market.pda);
      setClaim({ status: "done", sig });
      await refresh();
      await refreshHoldings();
    } catch (e: any) {
      setClaim({ status: "error", msg: e?.message?.split("\n")[0] ?? "claim failed" });
    }
  }

  async function sellOne(h: Holding) {
    if (!client) return;
    setBuy({ status: "idle" });
    setClaim({ status: "pending" });
    try {
      const dir = h.side === "no" ? "noToUsdc" : "yesToUsdc";
      const q = quoteSwap(h.market.account, dir, Math.floor(h.tokens * 1_000_000));
      const sig = await client.send.swap(
        h.market.pda,
        dir,
        Math.floor(h.tokens * 1_000_000),
        minOutput(q),
      );
      setClaim({ status: "done", sig });
      await refresh();
      await loadMarkets();
      await refreshHoldings();
    } catch (e: any) {
      setClaim({ status: "error", msg: e?.message?.split("\n")[0] ?? "sell failed" });
    }
  }

  const walletLabel = publicKey ? `${publicKey.toBase58().slice(0, 4)}…${publicKey.toBase58().slice(-4)}` : "…";
  const busy = buy.status === "pending";

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}parachute.svg`} alt="" width={26} height={26} />
          <span className="brand-name">Parachute</span>
          <span className="pill devnet">devnet</span>
        </div>
        <div className="top-right">
          <div className="spot">
            <span className="spot-label">SOL</span>
            <span className="spot-value">{spot ? fmtPrice(spot.price) : "—"}</span>
            <span
              className={`spot-src ${spot?.source === "pyth-onchain" ? "ok" : "warn"}`}
              title={spot?.fallbackReason ?? "Pyth SOL/USD PriceUpdateV2, read from the account"}
            >
              {spot?.source === "pyth-onchain" ? "Pyth on-chain" : "ticker"}
            </span>
          </div>
          <div
            className="wallet"
            title={`${publicKey?.toBase58() ?? ""} · ${balances?.sol?.toFixed(3) ?? "0"} SOL`}
          >
            <span className="dot" data-status={status} />
            {status === "ready" ? (
              <>
                <span className="wallet-amt">{balances?.usdc?.toFixed(0) ?? "0"} mUSDC</span>
                <span className="wallet-addr">{walletLabel}</span>
              </>
            ) : status === "error" ? (
              <>
                <span className="wallet-amt">wallet: {error?.slice(0, 34)}</span>
                <button className="mini" onClick={reset}>
                  New wallet
                </button>
              </>
            ) : (
              <span className="wallet-amt">funding demo wallet…</span>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <h1>
            Liquidation is an accident.
            <br />
            Give your perp a <span className="hl">parachute</span>.
          </h1>
          <p>
            Type your position. Parachute finds the prediction market at your liquidation price,
            priced by the <strong>pm-AMM</strong>, and buys the cover in one tap — so the worst case
            has a number on it instead of a zero.
          </p>
          <div className="stats">
            <div>
              <span className="k">{markets.length}</span>
              <span className="v">cover markets live</span>
            </div>
            <div>
              <span className="k">$132M</span>
              <span className="v">SOL liquidated in 24h (5 Dec)</span>
            </div>
            <div>
              <span className="k">1 tap</span>
              <span className="v">no wallet, no setup</span>
            </div>
          </div>
        </section>

        <section className="calc">
          <div className="card pos">
            <h2>Your position</h2>
            <div className="seg">
              <button className={side === "long" ? "on" : ""} onClick={() => setSide("long")}>
                Long
              </button>
              <button className={side === "short" ? "on" : ""} onClick={() => setSide("short")}>
                Short
              </button>
            </div>

            <label>
              Entry price
              <div className="input">
                <span>$</span>
                <input
                  inputMode="decimal"
                  value={entry}
                  onChange={(e) => {
                    autoEntry.current = false;
                    setEntry(e.target.value);
                  }}
                />
              </div>
            </label>
            <label>
              Size (SOL)
              <div className="input">
                <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} />
                <span>SOL</span>
              </div>
            </label>
            <label>
              Leverage
              <div className="input">
                <input
                  inputMode="decimal"
                  value={leverage}
                  onChange={(e) => setLeverage(e.target.value)}
                />
                <span>x</span>
              </div>
            </label>

            <div className="presets">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  className={side === p.pos.side && Number(leverage) === p.pos.leverage ? "chip on" : "chip"}
                  onClick={() => {
                    setSide(p.pos.side);
                    setLeverage(String(p.pos.leverage));
                    setSize(String(p.pos.size));
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="derived">
              <div>
                <span>Liquidation price</span>
                <b className="bad">{liq > 0 ? fmtPrice(liq) : "—"}</b>
              </div>
              <div>
                <span>Margin at risk</span>
                <b>{margin > 0 ? fmtUsd(margin, 2) : "—"}</b>
              </div>
              <div>
                <span>Notional</span>
                <b>{margin > 0 ? fmtUsd(margin * Number(leverage)) : "—"}</b>
              </div>
            </div>
          </div>

          <div className="card cover">
            <h2>Your cover</h2>
            {marketsLoading && <p className="muted">Reading cover markets from devnet…</p>}
            {!marketsLoading && markets.length === 0 && (
              <p className="muted">
                No live cover markets right now. The keeper opens a fresh strike grid every few
                hours — reload in a minute. ({marketsError})
              </p>
            )}
            {selected && plan ? (
              <>
                <div className="cover-head">
                  <div>
                    <div className="strike-line">
                      {side === "long" ? "NO" : "YES"} on{" "}
                      <strong>
                        SOL {side === "long" ? "≥" : "≥"} {fmtPrice(selected.strike)}
                      </strong>
                    </div>
                    <div className="muted small">
                      expires in {fmtCountdown(selected.endTs, now)} ·{" "}
                      {selected.state.resolved
                        ? "resolved"
                        : `${fmtPct(selected.state.price, 0)} YES`}
                    </div>
                  </div>
                  <div className={`gap ${Math.abs(gap) < 1.5 ? "ok" : "warn"}`}>
                    {Math.abs(gap) < 1.5 ? "at your liq" : `${gap > 0 ? "+" : ""}${gap.toFixed(1)}% vs liq`}
                  </div>
                </div>

                <div className="figs">
                  <div>
                    <span>Payout if liquidated</span>
                    <b className="good">{fmtUsd(plan.payout, 2)}</b>
                  </div>
                  <div>
                    <span>You pay</span>
                    <b>{fmtUsd(plan.premium, 2)}</b>
                  </div>
                  <div>
                    <span>Cover per $ of margin</span>
                    <b>{plan.premiumOfMargin ? (plan.premiumOfMargin * 100).toFixed(1) : "—"}¢</b>
                  </div>
                </div>

                <p className="muted small cap">
                  Liquidity now: this market can pay out about {fmtUsd(plan.capacity, 0)} to cover
                  buyers ({fmtPct(selected.state.price, 0)} YES / {fmtPct(1 - selected.state.price, 0)} NO).
                </p>

                {plan.capped && (
                  <p className="note warn">
                    This market can pay out {fmtUsd(plan.payout, 2)} right now — the pool depth caps
                    the cover. Smaller position, or split across strikes.
                  </p>
                )}
                {Math.abs(gap) >= 1.5 && (
                  <p className="note warn">
                    Nearest live strike is {Math.abs(gap).toFixed(1)}% away from your liquidation
                    price, so a small gap stays uncovered.
                  </p>
                )}

                <button className="buy" disabled={busy || status !== "ready"} onClick={buyCover}>
                  {busy
                    ? "Buying cover…"
                    : status !== "ready"
                      ? "Setting up your wallet…"
                      : `Buy cover for ${fmtUsd(plan.premium, 2)}`}
                </button>

                {buy.status === "done" && (
                  <p className="note ok">
                    Covered.{" "}
                    <a href={SOLSCAN(buy.sig!)} target="_blank" rel="noreferrer">
                      {buy.sig!.slice(0, 8)}…{buy.sig!.slice(-6)} on Solscan ↗
                    </a>
                  </p>
                )}
                {buy.status === "error" && <p className="note warn">{buy.msg}</p>}

                <p className="fine">
                  The cover pays only if SOL <em>ends</em> {side === "long" ? "below" : "above"}{" "}
                  {fmtPrice(selected.strike)} at expiry.
                  An intraday touch that liquidates you is not covered — that is what a rolling daily
                  cover is for. <a href={`${REPO_URL}/blob/main/docs/limits.md`}>Limits ↗</a>
                </p>
              </>
            ) : (
              !marketsLoading &&
              markets.length > 0 && (
                <p className="note warn">
                  No live strike covers a liquidation at {fmtPrice(liq)} ({side}). The grid runs
                  roughly ±15% around spot — widen the strike by opening a market (see the keeper),
                  or adjust the position.
                </p>
              )
            )}
          </div>
        </section>

        {series.length > 0 && plan && (
          <section className="card chart-card">
            <div className="chart-head">
              <h2>At expiry</h2>
              <div className="legend">
                <span className="l bad">no cover</span>
                <span className="l good">with cover</span>
              </div>
            </div>
            <PayoffChart series={series} strike={plan.strike} liq={liq} entry={position.entry} />
            <p className="muted small">
              PnL of the perp plus the cover, minus the premium. The floor is the point: without a
              cover the line drops to −{fmtUsd(margin, 0)} and stops; with it, the loss is bounded
              above that.
            </p>
          </section>
        )}

        <section className="card">
          <div className="chart-head">
            <h2>Live cover markets</h2>
            <span className="muted small">
              created and resolved on-chain by{" "}
              <a href={`${REPO_URL}/blob/main/bot/resolve-markets.cjs`} target="_blank" rel="noreferrer">
                the keeper
              </a>{" "}
              · builder {BUILDER.toBase58().slice(0, 4)}…{BUILDER.toBase58().slice(-4)}
            </span>
          </div>
          <div className="table">
            <div className="tr th">
              <span>Market</span>
              <span>Strike</span>
              <span>YES</span>
              <span>NO</span>
              <span>Expires</span>
              <span />
            </div>
            {markets.map((m) => (
              <div className={`tr ${selected?.marketId === m.marketId ? "sel" : ""}`} key={m.marketId}>
                <span className="name">{m.name.replace(/\u0000/g, "")}</span>
                <span className="mono">{fmtPrice(m.strike)}</span>
                <span className="mono">{fmtPct(m.state.price, 1)}</span>
                <span className="mono">{fmtPct(1 - m.state.price, 1)}</span>
                <span className="mono">{fmtCountdown(m.endTs, now)}</span>
                <span>
                  <button
                    className="mini"
                    onClick={() => {
                      setSelectedId(m.marketId);
                      setBuy({ status: "idle" });
                      window.scrollTo({ top: 260, behavior: "smooth" });
                    }}
                  >
                    Cover
                  </button>
                </span>
              </div>
            ))}
            {markets.length === 0 && <div className="tr empty">No live markets.</div>}
          </div>
        </section>

        <section className="card">
          <div className="chart-head">
            <h2>Your covers</h2>
            <span className="muted small">burner {walletLabel}</span>
          </div>
          {holdings.length === 0 ? (
            <p className="muted">
              Nothing yet. Buy a cover above and it shows up here with its payout and expiry.
            </p>
          ) : (
            <div className="holds">
              {holdings.map((h) => {
                const won = h.market.state.resolved && h.market.state.winner === h.side;
                return (
                  <div className="hold" key={`${h.market.marketId}-${h.side}`}>
                    <div>
                      <b>
                        {h.side.toUpperCase()} · SOL ≥ {fmtPrice(h.market.strike)}
                      </b>
                      <span className="muted small">
                        {h.tokens.toFixed(2)} tokens ·{" "}
                        {h.market.state.resolved
                          ? won
                            ? "won — claimable"
                            : "expired worthless"
                          : `${fmtCountdown(h.market.endTs, now)} left`}
                      </span>
                    </div>
                    {h.market.state.resolved && won ? (
                      <button className="mini" onClick={() => claimOne(h)} disabled={claim.status === "pending"}>
                        Claim {fmtUsd(h.tokens, 2)}
                      </button>
                    ) : !h.market.state.resolved ? (
                      <button className="mini ghost" onClick={() => sellOne(h)} disabled={claim.status === "pending"}>
                        Sell back
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          {claim.status === "done" && (
            <p className="note ok">
              Settled.{" "}
              <a href={SOLSCAN(claim.sig!)} target="_blank" rel="noreferrer">
                {claim.sig!.slice(0, 8)}… on Solscan ↗
              </a>
            </p>
          )}
          {claim.status === "error" && <p className="note warn">{claim.msg}</p>}
        </section>

        <section className="card evidence">
          <h2>How it settles</h2>
          <ol>
            <li>
              A cover market is a binary pm-AMM market: “SOL ≥ $X at expiry”. The keeper opens a
              strike grid around spot every few hours ({markets.length} live now).
            </li>
            <li>
              Buying the cover = buying the losing side of your liquidation (NO for a long, YES for a
              short) on the pm-AMM. The premium is the market’s implied probability — no counterparty
              to find.
            </li>
            <li>
              After expiry the resolver reads the <strong>Pyth SOL/USD account on-chain</strong>, not
              an API, and calls <code>resolveMarket</code>. Every settlement goes into a public
              ledger with the price it read and the transaction.
            </li>
            <li>
              Winners press Claim: 1 token = 1 mUSDC, paid by the pm-AMM vault with an on-chain
              solvency check.
            </li>
          </ol>
          <div className="links">
            <a href={SOLSCAN_ACCOUNT(PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
              pm-AMM program ↗
            </a>
            <a href={`${REPO_URL}/blob/main/docs/resolutions.json`} target="_blank" rel="noreferrer">
              settlement ledger ↗
            </a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              source ↗
            </a>
            <a href={`${REPO_URL}/blob/main/docs/limits.md`} target="_blank" rel="noreferrer">
              honest limits ↗
            </a>
          </div>
        </section>
      </main>

      <footer>
        <span>
          Parachute · built during the Solana Perps &amp; Prediction Markets hackathon (5–8 Dec 2026)
          · devnet play money only
        </span>
        <span className="muted small">
          pm-AMM SDK 0.2.0 · Pyth · burner wallet kit — open-source components
        </span>
      </footer>
    </div>
  );
}
