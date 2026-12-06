import { useCallback, useEffect, useMemo, useState, lazy, Suspense } from "react";
import { useBurnerWallet } from "./lib/useBurnerWallet";
import { getSpot, type SpotPrice } from "./lib/pyth";
import { loadHoldings, loadLiveMarkets, liveOnly, ruleOf, windowStartOf, type Holding, type LiveMarket } from "./lib/markets";
import { quoteSwap, minOutput, stateAfter } from "./lib/helpers";
import {
  MAX_PAYOUT_USD,
  MMR,
  bestCover,
  buildOption,
  coverWhen,
  liqPrice,
  marginOf,
  ladder,
  ladderCards,
  type CoverOption,
  type Position,
  type Side,
} from "./lib/cover";
import {
  connectInjected,
  detectWallets,
  disconnectInjected,
  fetchJupiterPositions,
  fetchSolStats,
  shortAddr,
  type ConnectedWallet,
  type InjectedWallet,
  type PerpPosition,
  type PositionLookup,
} from "./lib/positions";
import { JUDGE_COPY, parseDeeplink, type JudgeView, type Panel } from "./lib/deeplink";
import { TopBar } from "./views/TopBar";
import { Hero } from "./views/Hero";
import { TraderRail } from "./views/TraderRail";
import { WalletPanel } from "./views/WalletPanel";
import { PositionPanel } from "./views/PositionPanel";
import { CoverPanel } from "./views/CoverPanel";
import { Payoff } from "./views/Payoff";
import { Stepper } from "./views/Stepper";
import { RuleCard } from "./components/RuleCard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { touchModel } from "./lib/touch";
import { snapHalf } from "./lib/useTween";
// The chart library is the largest single dependency; it loads after first paint
// so the page is interactive before the trading terminal arrives.
const Chart = lazy(() => import("./views/Chart").then((m) => ({ default: m.Chart })));
// The three evidence pages are their own chunks: the terminal's first paint must
// not carry the argument it does not show.
const Why = lazy(() => import("./views/Why").then((m) => ({ default: m.Why })));
const Proof = lazy(() => import("./views/Proof").then((m) => ({ default: m.Proof })));
const Developers = lazy(() => import("./views/Developers").then((m) => ({ default: m.Developers })));
import { MarketsTable } from "./views/MarketsTable";
import { HoldingsPanel } from "./views/HoldingsPanel";
import { Evidence } from "./views/Evidence";
import { InvariantBadge } from "./views/Invariant";
import { JudgeTour, VStrip } from "./views/JudgeTour";
import { ReplayModal } from "./views/ReplayModal";
import { TractionPanel } from "./components/TractionPanel";
import { CrashSim } from "./components/CrashSim";
import { Underwrite } from "./components/Underwrite";

type TxState = { status: "idle" | "pending" | "done" | "error"; sig?: string; msg?: string; kind?: "claim" | "sell" };

export default function App() {
  const link = useMemo(
    () => parseDeeplink(typeof window === "undefined" ? "" : window.location.search),
    [],
  );
  const { client, publicKey, burnerKeypair, connection, balances, status, error, refresh, reset } = useBurnerWallet({
    storageKey: "parachute-burner",
  });

  const [spot, setSpot] = useState<SpotPrice | null>(null);
  const [spotError, setSpotError] = useState<string | null>(null);
  const [change24h, setChange24h] = useState<number | null>(null);
  const [markets, setMarkets] = useState<LiveMarket[]>([]);
  const [marketsError, setMarketsError] = useState<string | null>(null);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [side, setSide] = useState<Side>("long");
  const [entry, setEntry] = useState<string>("");
  const [size, setSize] = useState<string>("10");
  const [leverage, setLeverage] = useState<string>("10");
  const [buy, setBuy] = useState<TxState>({ status: "idle" });
  const [claim, setClaim] = useState<TxState>({ status: "idle" });
  const [now, setNow] = useState(Date.now() / 1000);

  // wallet connection + live positions
  const [wallets, setWallets] = useState<InjectedWallet[]>([]);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [addr, setAddr] = useState(link.trader ?? "");
  const [lookup, setLookup] = useState<PositionLookup | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [posIdx, setPosIdx] = useState(-1);
  const [busyOwner, setBusyOwner] = useState<string | null>(null);

  // cover selection
  const [maturityKey, setMaturityKey] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<number | null>(link.marketId);
  const [paidPremium, setPaidPremium] = useState<Record<number, number>>({});
  const [stepperOpen, setStepperOpen] = useState(false);

  // deep-link surfaces
  const [panel, setPanel] = useState<Panel | null>(link.panel);
  const [tour, setTour] = useState(link.judge);
  const [view, setView] = useState<JudgeView | null>(link.view);
  const [preset, setPreset] = useState<string | null>(link.preset);
  const [linkNote, setLinkNote] = useState<string | null>(null);

  // Switching pages keeps the app mounted (no reload), and the URL keeps the
  // address bar honest so any page can be copied or shared.
  const goPanel = useCallback((next: Panel | null) => {
    setPanel(next);
    try {
      const url = new URL(window.location.href);
      if (next) url.searchParams.set("p", next);
      else url.searchParams.delete("p");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history is a nicety; the click still works */
    }
  }, []);

  // Each page names itself in the tab: three evidence pages that all read
  // "Parachute" are three pages a judge cannot tell apart in a tab strip.
  useEffect(() => {
    const base = "Parachute — liquidation protection for Solana perps";
    document.title =
      panel === "why"
        ? "Why pm-AMM cover — Parachute"
        : panel === "proof"
          ? "Proof: every number is a transaction — Parachute"
          : panel === "developers"
            ? "Developers: three lines to a cover — Parachute"
            : base;
  }, [panel]);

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
    fetchSolStats().then((s) => {
      if (s) setChange24h(s.change24h);
    });
  }, []);

  const autoEntry = useMemo(() => ({ current: true }), []);
  useEffect(() => {
    if (spot && autoEntry.current && posIdx < 0) {
      setEntry(spot.price.toFixed(2));
      autoEntry.current = false;
    }
  }, [spot, posIdx, autoEntry]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setWallets(detectWallets());
    const t = setTimeout(() => setWallets(detectWallets()), 1200);
    return () => clearTimeout(t);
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
  const exchangePosition: PerpPosition | null =
    posIdx >= 0 && lookup && lookup.positions[posIdx] ? lookup.positions[posIdx] : null;

  const position: Position = useMemo(() => {
    if (exchangePosition) return exchangePosition;
    return {
      side,
      entry: Number(entry) || 0,
      size: Number(size) || 0,
      leverage: Number(leverage) || 1,
      source: "manual",
    };
  }, [exchangePosition, side, entry, size, leverage]);

  const liq = useMemo(() => (position.entry > 0 ? liqPrice(position) : 0), [position]);
  const margin = useMemo(() => (position.entry > 0 ? marginOf(position) : 0), [position]);

  // --- cover options -------------------------------------------------------
  const options = useMemo(() => {
    if (liq <= 0 || margin <= 0) return [];
    const out: CoverOption[] = [];
    for (const m of markets) {
      const o = buildOption(
        position,
        {
          marketId: m.marketId,
          strike: m.strike,
          endTs: m.endTs,
          name: m.name,
          rule: ruleOf(m),
          windowStart: windowStartOf(m),
          price: m.state.price,
          x: m.state.x / 1e6,
          y: m.state.y / 1e6,
        },
        (dir, micro) => quoteSwap(m.account, dir, micro),
        (dir, micro) => stateAfter(m.account, dir, micro).price,
        now,
      );
      if (o) out.push(o);
    }
    return out;
  }, [markets, position, liq, margin, now]);

  const groups = useMemo(() => ladder(options), [options]);
  const best = useMemo(() => bestCover(options, Math.min(margin, MAX_PAYOUT_USD)), [options, margin]);

  const activeGroup = useMemo(() => {
    if (groups.length === 0) return null;
    const byKey = maturityKey ? groups.find((g) => g.key === maturityKey) : null;
    if (byKey) return byKey;
    const withBest = best ? groups.find((g) => g.options.some((o) => o.marketId === best.marketId)) : null;
    return withBest ?? groups[0];
  }, [groups, maturityKey, best]);

  // A deep link (?m=) or a Cover click on a market in another maturity must move
  // the ladder to that market's expiry tab, or the cards and the numbers disagree.
  useEffect(() => {
    if (pickedId === null || groups.length === 0) return;
    const g = groups.find((gr) => gr.options.some((o) => o.marketId === pickedId));
    if (g && g.key !== maturityKey) setMaturityKey(g.key);
  }, [pickedId, groups, maturityKey]);

  const pickedOption = useMemo(
    () => (pickedId !== null ? options.find((o) => o.marketId === pickedId) ?? null : null),
    [pickedId, options],
  );

  // The card list always contains the option the panel will buy: the selected
  // market used to fall out of the shape-based pick, so the cards showed $0
  // strikes while the button bought a $51 market that was nowhere on screen.
  const cards = useMemo(() => {
    if (!activeGroup) return [];
    const target = Math.min(margin, MAX_PAYOUT_USD);
    const useful = activeGroup.options.filter((o) => o.payout >= Math.max(1, target * 0.2));
    const keep = pickedOption ?? (best && activeGroup.options.includes(best) ? best : null);
    return ladderCards(useful.length > 0 ? useful : activeGroup.options, position.side, keep);
  }, [activeGroup, position.side, margin, pickedOption, best]);

  const selected: CoverOption | null = useMemo(() => {
    if (pickedOption) return pickedOption;
    const inGroup = best && activeGroup ? activeGroup.options.some((o) => o.marketId === best.marketId) : false;
    if (best && inGroup) return best;
    return cards[0] ?? best;
  }, [pickedOption, cards, best, activeGroup]);

  // The strikes the current expiry tab sells — the payoff chart's drag targets.
  const tabStrikes = useMemo(
    () => (activeGroup ? activeGroup.options.map((o) => o.strike).sort((a, b) => a - b) : []),
    [activeGroup],
  );

  const myCover = useMemo(
    () =>
      holdings.find(
        (h) => selected && h.market.marketId === selected.marketId && h.side === selected.side,
      ) ?? null,
    [holdings, selected],
  );

  useEffect(() => {
    setBuy({ status: "idle" });
  }, [side, entry, size, leverage, posIdx]);

  // --- actions -------------------------------------------------------------
  async function connect(w: InjectedWallet) {
    try {
      const c = await connectInjected(w);
      setWallet(c);
      setAddr(c.address);
      await readPositions(c.address);
    } catch (e: any) {
      setLookup({
        ok: false,
        answered: false,
        positions: [],
        legs: [],
        otherAssets: [],
        mark: NaN,
        error: (e?.message ?? "connection rejected").slice(0, 120),
        schema: "changed",
        readAt: new Date().toISOString(),
        address: addr,
      });
    }
  }

  async function disconnect() {
    const w = wallets.find((x) => x.kind === wallet?.kind);
    if (w) await disconnectInjected(w);
    setWallet(null);
    setLookup(null);
    setPosIdx(-1);
  }

  const readPositions = useCallback(
    async (address: string) => {
      const clean = address.trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) {
        setLookup({
          ok: false,
          answered: false,
          positions: [],
          legs: [],
          otherAssets: [],
          mark: NaN,
          error: "that is not a Solana address",
          schema: "changed",
          readAt: new Date().toISOString(),
          address: clean,
        });
        return;
      }
      setLookupBusy(true);
      try {
        const res = await fetchJupiterPositions(clean);
        setLookup(res);
        setPosIdx(res.positions.length > 0 ? 0 : -1);
        if (res.positions.length === 0) {
          // A deep link that cannot fill the ladder falls back to the replay,
          // which is the other way into the product.
          if (link.trader === clean) {
            setPreset("wick-1204");
            setLinkNote(
              `That wallet has no SOL-PERP position right now (${res.schema === "empty" ? "no open positions" : res.error ?? "not readable"}). Here is the Dec 4 replay instead — and the leaderboard rail below is live.`,
            );
          }
        }
      } finally {
        setLookupBusy(false);
      }
    },
    [link.trader],
  );

  // Deep links: run once on mount. Reading a public wallet needs no wallet
  // connection — it is the same public API a browser can call.
  const deepLinked = useMemo(() => ({ done: false }), []);
  useEffect(() => {
    if (deepLinked.done) return;
    if (!link.trader) {
      deepLinked.done = true;
      return;
    }
    deepLinked.done = true;
    readPositions(link.trader);
  }, [link.trader, readPositions, deepLinked]);

  useEffect(() => {
    if (!link.view) return;
    const anchor = JUDGE_COPY[link.view].anchor;
    const t = setTimeout(() => {
      document.querySelector(`[data-tour="${anchor}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 900);
    return () => clearTimeout(t);
  }, [link.view]);

  async function buyCover() {
    // The buy runs in the stepper so every stage is visible (and simulated)
    // before the signature. Keeping this handler means the button's intent is
    // unchanged.
    setStepperOpen(true);
  }

  async function claimOne(h: Holding) {
    if (!client) return;
    setClaim({ status: "pending", kind: "claim" });
    try {
      const sig = await client.send.claimWinnings(h.market.pda);
      setClaim({ status: "done", sig, kind: "claim" });
      await refresh();
      await refreshHoldings();
    } catch (e: any) {
      setClaim({ status: "error", msg: e?.message?.split("\n")[0] ?? "claim failed", kind: "claim" });
    }
  }

  async function sellOne(h: Holding) {
    if (!client) return;
    setClaim({ status: "pending", kind: "sell" });
    try {
      const dir = h.side === "no" ? "noToUsdc" : "yesToUsdc";
      const q = quoteSwap(h.market.account, dir, Math.floor(h.tokens * 1_000_000));
      const sig = await client.send.swap(
        h.market.pda,
        dir,
        Math.floor(h.tokens * 1_000_000),
        minOutput(q),
      );
      setClaim({ status: "done", sig, kind: "sell" });
      await refresh();
      await loadMarkets();
      await refreshHoldings();
    } catch (e: any) {
      setClaim({ status: "error", msg: e?.message?.split("\n")[0] ?? "sell failed", kind: "sell" });
    }
  }

  const coverPct = selected && margin > 0 ? Math.min(1, selected.payout / margin) : 0;

  // Dragging the liquidation line sets the leverage it implies (isolated
  // margin, the same formula the position panel uses). Only a hand-set
  // position can move; an exchange's liquidation price is a fact.
  const dragLiq = exchangePosition
    ? undefined
    : (price: number) => {
        const e = Number(entry);
        if (!(e > 0) || !(price > 0)) return;
        const r = price / e;
        let lev: number;
        if (side === "long") {
          const q = 1 - r * (1 - MMR);
          if (q <= 0) return;
          lev = 1 / q;
        } else {
          const q = r * (1 + MMR) - 1;
          lev = q <= 0 ? 26 : 1 / q;
        }
        const snapped = snapHalf(lev);
        const clamped = Math.min(25, Math.max(1, snapped));
        if (String(clamped) !== leverage) {
          autoEntry.current = false;
          setLeverage(String(clamped));
        }
      };

  const focusCover = () => {
    const el = document.querySelector<HTMLElement>('[data-tour="cover"]');
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const btn = el.querySelector<HTMLButtonElement>(".buy");
    if (!btn) return;
    window.setTimeout(() => {
      btn.focus({ preventScroll: true });
      btn.classList.add("pulse");
      window.setTimeout(() => btn.classList.remove("pulse"), 1300);
    }, 420);
  };

  const walletLabel = publicKey ? shortAddr(publicKey.toBase58()) : "…";
  const posUsd = exchangePosition?.sizeUsd ?? margin * (Number(leverage) || 1);
  const floor = pickedFloor(selected, margin);
  const covered = myCover !== null;
  const banner =
    change24h !== null && change24h <= -8 ? (
      <>
        <b>SOL {change24h.toFixed(1)}% in 24h.</b> Every 10x long opened above $
        {(spot ? spot.price / 0.905 : 0).toFixed(0)} is already liquidated — the loss is the whole
        margin. A cover turns that into a number you chose.
      </>
    ) : null;

  const nav = (
    <nav className="pnav" aria-label="Pages">
      <button className={panel === null ? "on" : ""} onClick={() => goPanel(null)} aria-current={panel === null ? "page" : undefined}>
        Terminal
      </button>
      <button className={panel === "why" ? "on" : ""} onClick={() => goPanel("why")} aria-current={panel === "why" ? "page" : undefined}>
        Why pm-AMM
      </button>
      <button className={panel === "proof" ? "on" : ""} onClick={() => goPanel("proof")} aria-current={panel === "proof" ? "page" : undefined}>
        Proof
      </button>
      <button className={panel === "developers" ? "on" : ""} onClick={() => goPanel("developers")} aria-current={panel === "developers" ? "page" : undefined}>
        Developers
      </button>
      {panel !== null && (
        <button className="back" onClick={() => goPanel(null)}>
          ← back to the terminal
        </button>
      )}
    </nav>
  );

  return (
    <div className="shell">
      <TopBar
        spot={spot}
        change24h={change24h}
        publicKey={publicKey}
        balances={balances}
        status={status}
        error={error}
        reset={reset}
        badge={<InvariantBadge client={client} markets={markets} />}
      />

      {view && (
        <VStrip
          title={JUDGE_COPY[view].title}
          lines={JUDGE_COPY[view].lines}
          onJump={() =>
            document
              .querySelector(`[data-tour="${JUDGE_COPY[view].anchor}"]`)
              ?.scrollIntoView({ behavior: "smooth", block: "center" })
          }
          onClose={() => setView(null)}
        />
      )}

      {linkNote && (
        <div className="banner">
          {linkNote}{" "}
          <button className="mini ghost" onClick={() => setLinkNote(null)}>
            dismiss
          </button>
        </div>
      )}

      {nav}

      {panel !== null ? (
        <main className="panel-main">
          <Suspense fallback={<p className="card skeleton tall" aria-busy="true" />}>
            {panel === "why" && (
              <Why client={client} markets={markets} spot={spot ? spot.price : null} onBack={() => goPanel(null)} />
            )}
            {panel === "proof" && <Proof />}
            {panel === "developers" && <Developers address={addr} />}
          </Suspense>
        </main>
      ) : (
      <main>
        <Hero
          best={pickedOption ?? best}
          margin={margin}
          liq={liq}
          marketsCount={markets.length}
          loading={marketsLoading}
          banner={banner}
          onCover={focusCover}
          coverBusy={selected === null}
        />

        <section className="stage">
          <div className="pos-cell">
            <PositionPanel
              exchangePosition={exchangePosition}
              walletName={wallet?.name}
              walletAddr={wallet?.address}
              side={side}
              setSide={setSide}
              entry={entry}
              setEntry={setEntry}
              size={size}
              setSize={setSize}
              leverage={leverage}
              setLeverage={setLeverage}
              onManualEdit={() => {
                autoEntry.current = false;
              }}
              liq={liq}
              margin={margin}
              posUsd={posUsd}
              coverage={coverPct}
            />
          </div>

          <div className="chart-cell">
            <Suspense
              fallback={
                <section className="card terminal" aria-busy="true">
                  <div className="chart-head">
                    <h2>SOL price and cover levels</h2>
                  </div>
                  <div className="skeleton chart-skeleton" />
                </section>
              }
            >
              <ErrorBoundary label="The chart could not render">
                <Chart
                  liq={liq}
                  entry={position.entry}
                  strike={selected?.strike ?? null}
                  rule={selected?.rule ?? "expiry"}
                  side={position.side}
                  onDragLiq={dragLiq}
                />
              </ErrorBoundary>
            </Suspense>
          </div>

          <div className="cover-cell">
            <CoverPanel
              loading={marketsLoading}
              error={marketsError}
              marketsCount={markets.length}
              groups={groups}
              activeKey={activeGroup?.key ?? null}
              onPickMaturity={(k) => {
                setMaturityKey(k);
                setPickedId(null);
              }}
              cards={cards}
              selected={selected}
              whenLabel={activeGroup ? coverWhen(activeGroup) : null}
              liq={liq}
              side={position.side}
              onPick={(id) => setPickedId(id)}
              now={now}
              floor={floor}
              margin={margin}
              buy={buy}
              covered={covered}
              myCover={myCover}
              paidPremium={paidPremium}
              onBuy={buyCover}
              walletStatus={status}
              ruleCard={
                selected ? (
                  <RuleCard
                    marketId={selected.marketId}
                    rule={selected.rule}
                    strike={selected.strike}
                    endTs={selected.endTs}
                    windowStart={selected.windowStart}
                    compact
                  />
                ) : null
              }
            />
          </div>

          <div className="holds-cell">
            <HoldingsPanel
              holdings={holdings}
              walletLabel={walletLabel}
              claim={claim}
              onClaim={claimOne}
              onSell={sellOne}
              now={now}
            />
          </div>

          <div className="rail-cell">
            {/* The wallet reader and the leaderboard are how you find a position
                to cover; when you already have one they are reference, so they
                open on demand instead of pushing the Buy button down a screen. */}
            <details className="fold">
              <summary>
                <span>Watch a real trader, or read a wallet</span>
                <span className="chev" aria-hidden>
                  ▾
                </span>
              </summary>
              <div className="fold-body">
                <TraderRail
                  busyOwner={busyOwner}
                  onPick={(owner) => {
                    setBusyOwner(owner);
                    setAddr(owner);
                    readPositions(owner).finally(() => setBusyOwner(null));
                  }}
                />
                <WalletPanel
                  wallets={wallets}
                  wallet={wallet}
                  addr={addr}
                  setAddr={setAddr}
                  onRead={readPositions}
                  onConnect={connect}
                  onDisconnect={disconnect}
                  lookup={lookup}
                  busy={lookupBusy}
                  posIdx={posIdx}
                  setPosIdx={setPosIdx}
                />
              </div>
            </details>
          </div>
        </section>

        {selected && liq > 0 && (
          <Payoff
            position={position}
            selected={selected}
            liq={liq}
            entry={position.entry}
            margin={margin}
            floor={floor}
            side={position.side}
            strikes={tabStrikes}
            onStrike={(strike) => {
              const hit = activeGroup?.options.find((o) => o.strike === strike);
              if (hit) setPickedId(hit.marketId);
            }}
            model={
              spot
                ? touchModel(
                    spot.price,
                    selected.strike,
                    selected.days,
                    selected.rule === "touch-above" ? "above" : "below",
                  )
                : null
            }
          />
        )}

        <MarketsTable
          markets={markets}
          selectedId={selected?.marketId ?? null}
          onCover={(id) => {
            setPickedId(id);
            document.querySelector('[data-tour="cover"]')?.scrollIntoView({ behavior: "smooth" });
          }}
          now={now}
        />

        <details className="fold" data-tour="replay">
          <summary>
            <span>Dec 4: three liquidations inside one candle</span>
            <span className="chev" aria-hidden>
              ▾
            </span>
          </summary>
          <div className="fold-body">
            <CrashSim onOpenReplay={() => setPreset("wick-1204")} />
          </div>
        </details>

        <details className="fold">
          <summary>
            <span>For judges: underwriting, traction, and how it settles</span>
            <span className="chev" aria-hidden>
              ▾
            </span>
          </summary>
          <div className="fold-body">
            <Underwrite
              client={client}
              market={markets.find((m) => m.marketId === selected?.marketId) ?? markets[0] ?? null}
              publicKey={publicKey}
              now={now}
              onDone={() => {
                refresh();
                loadMarkets();
              }}
            />
            <TractionPanel />
            <Evidence marketsCount={markets.length} />
          </div>
        </details>
      </main>
      )}

      <footer>
        <span>
          Parachute · Solana Perps &amp; Prediction Markets hackathon (5–8 Dec 2026) · devnet play
          money · positions read from mainnet Jupiter Perps (read-only, no signature)
        </span>
        <span className="muted small">
          pm-AMM SDK 0.2.0 · Pyth · burner wallet kit ·{" "}
          <a href={`?v=judge`}>2-minute tour</a>
        </span>
      </footer>

      {tour && (
        <JudgeTour quiet={link.quiet} onDone={() => setTour(false)} onPanel={goPanel} />
      )}
      {preset && (
        <ErrorBoundary label="The replay could not render">
          <ReplayModal windowId={preset} onClose={() => setPreset(null)} />
        </ErrorBoundary>
      )}
      <Stepper
        open={stepperOpen}
        onClose={() => setStepperOpen(false)}
        client={client}
        connection={connection}
        signer={burnerKeypair}
        selected={selected}
        market={markets.find((m) => m.marketId === selected?.marketId) ?? null}
        onDone={() => {
          if (selected) setPaidPremium((prev) => ({ ...prev, [selected.marketId]: selected.premium }));
          setBuy({ status: "done" });
          refresh();
          loadMarkets();
          refreshHoldings();
        }}
      />
    </div>
  );
}

function pickedFloor(sel: CoverOption | null, margin: number): number {
  if (!sel) return -margin;
  return -margin + sel.payout - sel.premium;
}
