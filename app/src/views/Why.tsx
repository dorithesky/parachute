/**
 * /why — the pm-AMM argument, in three tabs, on live numbers.
 *
 *   ① Exposure is released on a schedule (L_eff = L_0·√(T−t)), so the loss is
 *      paid in time, not in price — and the pool's value at any final price is
 *      a bounded curve you can price before you sell.
 *   ② A market that did not exist this morning: the real TOUCH market's create
 *      transaction, its seed, and its first cover — no maker, no listing, no
 *      liquidity provider.
 *   ③ One dollar comes back as one dollar: every live market's vault measured
 *      against the tokens it owes, re-measurable in this browser.
 *
 * Numbers come from the chain (`markets`) and from `invariants.json`; the
 * settlement-rule math is the same code the trade panel uses.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { LiveMarket } from "../lib/markets";
import { measureInvariants, type InvariantFile } from "../lib/invariants";
import { invNormCdf, normPdf, touchProbability } from "../lib/touch";
import { fmtPrice } from "../lib/cover";
import { SOLSCAN } from "../lib/constants";

const BASE = import.meta.env.BASE_URL;
type Tab = "exposure" | "maker" | "dollar";

const TABS: { id: Tab; no: string; label: string }[] = [
  { id: "exposure", no: "1", label: "Loss is paid in time" },
  { id: "maker", no: "2", label: "No maker needed" },
  { id: "dollar", no: "3", label: "$1 returns $1" },
];

const phi = (p: number) => normPdf(invNormCdf(Math.min(0.9999, Math.max(0.0001, p))));
const span = (s: number) => (s >= 86400 ? `${(s / 86400).toFixed(1)}d` : `${Math.max(0, s / 3600).toFixed(1)}h`);

function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

export function Why({
  client,
  markets,
  spot,
}: {
  client: PmAmmClient | null;
  markets: LiveMarket[];
  spot: number | null;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<Tab>("exposure");
  const [inv, setInv] = useState<InvariantFile | null>(null);
  const [invErr, setInvErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<any>(null);

  useEffect(() => {
    fetch(`${BASE}invariants.json?t=${Math.floor(Date.now() / 600000)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`invariants ${r.status}`))))
      .then(setInv)
      .catch((e) => setInvErr(String(e.message ?? e)));
    fetch(`${BASE}proof.json?t=${Math.floor(Date.now() / 600000)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setProof)
      .catch(() => setProof(null));
  }, []);

  const recheck = useCallback(async () => {
    if (!client || markets.length === 0) return;
    setBusy(true);
    setInvErr(null);
    try {
      setInv(await measureInvariants(client, markets));
    } catch (e: any) {
      setInvErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }, [client, markets]);

  // The market this page argues with: the touch market if one is live, else the
  // nearest expiry — both are real, both are on chain.
  const live = useMemo(() => {
    const touch = markets.filter((m) => (m.rule ?? "expiry") !== "expiry");
    return touch[0] ?? markets[0] ?? null;
  }, [markets]);

  return (
    <section className="panel-page" data-tour="why">
      <header className="panel-head">
        <span className="pill devnet">Why the pm-AMM</span>
        <h1>Why this is the only way to underwrite a liquidation</h1>
        <p className="lede">
          A liquidation cover needs three things at once: a counterparty the moment a strike exists,
          a payout that cannot fail, and a cost an underwriter can put a number on. An order book
          has none of them; a constant-product pool has two. The pm-AMM has all three, and each tab
          shows one, measured.
        </p>
      </header>

      <div className="tabs" role="tablist" aria-label="Why the pm-AMM">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`why-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`why-panel-${t.id}`}
            className={`tab ${tab === t.id ? "on" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span className="tab-no">{t.no}</span>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "exposure" && (
        <div role="tabpanel" id="why-panel-exposure" aria-labelledby="why-tab-exposure">
          <ExposureTab market={live} spot={spot} inv={inv} />
        </div>
      )}
      {tab === "maker" && (
        <div role="tabpanel" id="why-panel-maker" aria-labelledby="why-tab-maker">
          <MakerTab markets={markets} proof={proof} spot={spot} />
        </div>
      )}
      {tab === "dollar" && (
        <div role="tabpanel" id="why-panel-dollar" aria-labelledby="why-tab-dollar">
          <DollarTab inv={inv} err={invErr} busy={busy} onRecheck={recheck} canRecheck={Boolean(client)} />
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ tab 1 */

const W = 560;
const H = 190;
const PAD = { l: 44, r: 12, t: 12, b: 26 };

function ExposureTab({
  market,
  spot,
  inv,
}: {
  market: LiveMarket | null;
  spot: number | null;
  inv: InvariantFile | null;
}) {
  const [p, setP] = useState(0.5);
  const secs = market?.state.secondsLeft ?? 0;
  const lEff = market?.state.lEff ?? 0;
  const l0 = secs > 0 ? lEff / Math.sqrt(secs) : 0;
  const livePrice = market?.state.price ?? 0.5;

  useEffect(() => {
    setP(Number(livePrice.toFixed(3)));
  }, [market?.marketId, livePrice]);

  const maxPool = phi(0.5);
  const y = (pct: number) => PAD.t + (1 - pct / 100) * (H - PAD.t - PAD.b);
  const xT = (frac: number) => PAD.l + frac * (W - PAD.l - PAD.r);
  const xP = (pp: number) => PAD.l + pp * (W - PAD.l - PAD.r);

  const decay = useMemo(() => {
    if (!(secs > 0)) return "";
    let d = "";
    for (let i = 0; i <= 24; i++) {
      const left = Math.max(secs - (secs * i) / 24, 0);
      d += `${i === 0 ? "M" : "L"}${xT(i / 24).toFixed(1)},${y((Math.sqrt(left) / Math.sqrt(secs)) * 100).toFixed(1)}`;
    }
    return d;
  }, [secs, lEff]);

  const valueCurve = useMemo(() => {
    let d = "";
    for (let i = 0; i <= 120; i++) {
      const pp = i / 120;
      d += `${i === 0 ? "M" : "L"}${xP(pp).toFixed(1)},${y((phi(pp) / maxPool) * 100).toFixed(1)}`;
    }
    return d;
  }, []);

  if (!market) return <p className="card skeleton" aria-busy="true">reading live markets…</p>;

  // Reserves and L are stored in 1e6 units, so the pool value is too.
  const poolNow = (lEff / 1e6) * phi(livePrice);
  const poolAt = (lEff / 1e6) * phi(p);
  const ratioRow = inv?.markets.find((m) => m.marketId === market.marketId) ?? null;

  return (
    <>
      <div className="cards two">
        <div className="card">
          <h2>Liquidity is released on a fixed schedule</h2>
          <p className="muted small">
            {market.name.replace(/\u0000/g, "")} · expires in {span(secs)} · L₀ ={" "}
            {(l0 / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} mUSDC·√s
          </p>
          <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Liquidity left over the hours to expiry">
            {[0, 25, 50, 75, 100].map((g) => (
              <g key={g}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} stroke="#1b2231" strokeWidth="1" />
                <text x={PAD.l - 8} y={y(g) + 4} textAnchor="end" fontSize="9" fill="#8b97ab">
                  {g}%
                </text>
              </g>
            ))}
            <path d={decay} fill="none" stroke="#7cf7c4" strokeWidth="2.4" />
            <text x={W - PAD.r} y={PAD.t + 11} textAnchor="end" fontSize="10" fill="#8b97ab">
              L_eff / L₀ = √(T−t)
            </text>
            <text x={PAD.l} y={H - 8} fontSize="9" fill="#8b97ab">
              now
            </text>
            <text x={W - PAD.r} y={H - 8} fontSize="9" fill="#8b97ab" textAnchor="end">
              expiry
            </text>
          </svg>
          <p className="fine">
            The pm-AMM shrinks its effective liquidity as √(T−t), so the capital an underwriter
            risks decays to zero exactly at expiry — the same money can open tomorrow's market. A
            constant-product pool keeps its inventory exposed until the end; an option's premium is
            locked for the whole term.
          </p>
          <div className="kpis">
            <div className="kpi">
              <span className="k">L_eff now</span>
              <b className="v">
                {(lEff / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} mUSDC·√s
              </b>
            </div>
            <div className="kpi">
              <span className="k">released by expiry</span>
              <b className="v">100%</b>
            </div>
            <div className="kpi">
              <span className="k">time left</span>
              <b className="v">{span(secs)}</b>
            </div>
          </div>
        </div>

        <div className="card">
          <h2>What the pool is worth at any final price</h2>
          <p className="muted small">
            V(P) = L·φ(Φ⁻¹(P)): one smooth, bounded curve — the worst case is known before the
            trade. Slide the final price.
          </p>
          <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Pool value as a function of the final probability">
            {[0, 25, 50, 75, 100].map((g) => (
              <g key={g}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} stroke="#1b2231" strokeWidth="1" />
                <text x={PAD.l - 8} y={y(g) + 4} textAnchor="end" fontSize="9" fill="#8b97ab">
                  {g}%
                </text>
              </g>
            ))}
            <path d={valueCurve} fill="none" stroke="#38bdf8" strokeWidth="2.2" />
            <line x1={xP(p)} x2={xP(p)} y1={PAD.t} y2={H - PAD.b} stroke="#7cf7c4" strokeDasharray="3 3" />
            <circle cx={xP(p)} cy={y((phi(p) / maxPool) * 100)} r="3.4" fill="#7cf7c4" />
            <text x={PAD.l} y={H - 8} fontSize="9" fill="#8b97ab">
              P=0
            </text>
            <text x={PAD.l + (W - PAD.l - PAD.r) / 2} y={H - 8} fontSize="9" fill="#8b97ab" textAnchor="middle">
              50%
            </text>
            <text x={W - PAD.r} y={H - 8} fontSize="9" fill="#8b97ab" textAnchor="end">
              P=1
            </text>
          </svg>
          <label className="slider-row">
            <span className="muted small">final YES price</span>
            <input
              type="range"
              min={1}
              max={99}
              value={Math.round(p * 100)}
              onChange={(e) => setP(Number(e.target.value) / 100)}
              aria-label="final YES price"
            />
            <b className="mono">{(p * 100).toFixed(0)}%</b>
          </label>
          <div className="kpis">
            <div className="kpi">
              <span className="k">pool value now</span>
              <b className="v">${poolNow.toLocaleString("en-US", { maximumFractionDigits: 0 })}</b>
            </div>
            <div className="kpi">
              <span className="k">pool value at P</span>
              <b className="v">${poolAt.toLocaleString("en-US", { maximumFractionDigits: 0 })}</b>
            </div>
            <div className="kpi">
              <span className="k">vs the 50/50 peak</span>
              <b className="v">{((phi(p) / maxPool) * 100).toFixed(1)}%</b>
            </div>
          </div>
          <p className="fine">
            The curve peaks at 50/50 ({maxPool.toFixed(4)}·L) and reaches zero only when the market
            has settled fully to one side — the state in which it has already paid the winner. An
            underwriter can integrate this before selling; no path of the price changes its shape.
            {ratioRow?.ratio != null && (
              <> This market's vault currently holds <b>{ratioRow.ratio.toFixed(4)}×</b> what it owes.</>
            )}
            {spot ? <> Spot {fmtPrice(spot)}.</> : null}
          </p>
        </div>
      </div>

      <div className="card">
        <h2>The three requirements, and who has them</h2>
        <div className="table reqs">
          <div className="tr th">
            <span>Requirement</span>
            <span>Order book</span>
            <span>LMSR</span>
            <span>CPMM</span>
            <span>pm-AMM</span>
          </div>
          {[
            ["A counterparty the moment a strike exists", "no — a maker must show up", "yes", "yes", "yes — custom seed 1–99%"],
            ["A payout that cannot fail", "no — counterparty credit", "no — needs a subsidy", "partly — holds the wrong asset at the extremes", "yes — vault ≥ tokens, checked every swap"],
            ["A cost the underwriter can price", "no — inventory risk", "no — b decides, not capital", "no — loss concentrates at expiry", "yes — uniform LVR, √(T−t) decay"],
          ].map((row) => (
            <div className="tr" key={row[0]}>
              <span className="name">{row[0]}</span>
              <span className="no">{row[1]}</span>
              <span className="no">{row[2]}</span>
              <span className="no">{row[3]}</span>
              <span className="yes">{row[4]}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ tab 2 */

function MakerTab({ markets, proof, spot }: { markets: LiveMarket[]; proof: any; spot: number | null }) {
  const [phase, setPhase] = useState(3);
  const touch = markets.filter((m) => (m.rule ?? "expiry") !== "expiry");
  const market = touch[0] ?? markets[0];
  const sc = market as any;

  const cover = useMemo(() => {
    const list = Array.isArray(proof?.covers) ? proof.covers : [];
    return list.find((c: any) => c.marketId === market?.marketId) ?? null;
  }, [proof, market?.marketId]);

  useEffect(() => {
    setPhase(3);
  }, [market?.marketId]);

  const replay = () => {
    setPhase(0);
    [1, 2, 3].forEach((n) => setTimeout(() => setPhase(n), n * 650));
  };

  if (!market) return <p className="card skeleton" aria-busy="true">reading live markets…</p>;

  const created = sc.createdAt ?? null;
  const seed = Number(sc.seedPriceBps) / 100;
  const firstQuote = cover ? Math.max(0, (Date.parse(cover.at) - Date.parse(created)) / 1000) : null;
  const days = Math.max(0.05, market.state.secondsLeft / 86400);
  const dir = market.rule === "touch-above" ? "above" : "below";
  const closeModel = spot ? touchProbability(spot, market.strike, days, dir).terminalProb : null;

  return (
    <div className="cards two">
      <div className="card">
        <h2>A market that did not exist this morning</h2>
        <p className="lede small">
          {market.name.replace(/\u0000/g, "")} — opened{" "}
          {created ? `at ${created.slice(11, 19)}Z, ${ago(created)} ago` : "recently"}, by one script,
          on a strike nobody listed. From that signature the market trades: the AMM is the
          counterparty, so there is no maker to find and no listing to wait for.
        </p>
        <ol className="timeline">
          <li className={`step ${phase >= 0 ? "on" : ""}`}>
            <div>
              <b>create_market</b>
              <span>
                strike ${market.strike.toFixed(2)} · rule {(market.rule ?? "expiry").replace("-", " ")}
                {seed > 0 && seed <= 100 ? ` · seeded at ${seed.toFixed(2)}% YES` : ""}
              </span>
              {sc.createSig && (
                <a href={SOLSCAN(sc.createSig)} target="_blank" rel="noreferrer" className="mono xsmall">
                  create tx {sc.createSig.slice(0, 10)}… ↗
                </a>
              )}
            </div>
          </li>
          <li className={`step ${phase >= 1 ? "on" : ""}`}>
            <div>
              <b>first quote</b>
              <span>
                the pool answers immediately: pricing is a function of its reserves, not of a book
                that has to fill
              </span>
            </div>
          </li>
          <li className={`step ${phase >= 2 ? "on" : ""}`}>
            <div>
              <b>first buyer</b>
              <span>
                {cover
                  ? `${cover.premiumUsdc.toFixed(2)} mUSDC → ${cover.heldTokens.toFixed(2)} ${cover.tokenSide ?? "NO"} tokens${firstQuote !== null ? `, ${firstQuote.toFixed(0)}s after creation` : ""}`
                  : "waiting for the first cover"}
              </span>
              {cover?.txLink && (
                <a href={cover.txLink} target="_blank" rel="noreferrer" className="mono xsmall">
                  buy tx ↗
                </a>
              )}
            </div>
          </li>
          <li className={`step ${phase >= 3 ? "on" : ""}`}>
            <div>
              <b>who it protected</b>
              <span>
                {cover ? `${cover.protects} — ${cover.note ?? "a live Jupiter Perps position"}` : "a real wallet's position, read-only from Jupiter Perps"}
              </span>
            </div>
          </li>
        </ol>
        <button className="mini" onClick={replay}>
          Replay the open
        </button>
        <p className="fine">
          This is the whole market-creation loop: no governance vote, no whitelist, no liquidity
          provider signed up. Half of the 2% fee on this market goes to whoever opened it — which is
          how Parachute earns from opening covers.
        </p>
      </div>

      <div className="card">
        <h2>Why the seed is not an opinion</h2>
        <p className="lede small">
          A touch market is seeded at the model's touch probability, not at the closing probability,
          or the underwriter would systematically sell at half price. The model, the seed and the
          market's own price are three separate numbers, printed side by side.
        </p>
        <div className="kpis">
          <div className="kpi">
            <span className="k">seed (touch model)</span>
            <b className="v">{seed > 0 && seed <= 100 ? `${seed.toFixed(2)}%` : "—"}</b>
          </div>
          <div className="kpi">
            <span className="k">closing model</span>
            <b className="v">{closeModel != null ? `${(closeModel * 100).toFixed(1)}%` : "—"}</b>
          </div>
          <div className="kpi">
            <span className="k">market now</span>
            <b className="v good">{(market.state.price * 100).toFixed(1)}%</b>
          </div>
        </div>
        <div className="table">
          <div className="tr th">
            <span>Horizon · OTM</span>
            <span>closing</span>
            <span>touch</span>
            <span>example</span>
          </div>
          {[
            { d: 2, otm: 0.015, label: "48h, 1.5% out" },
            { d: 2, otm: 0.03, label: "48h, 3% out" },
            { d: 7, otm: 0.06, label: "a week out" },
            { d: 7, otm: 0.096, label: "a 10× long's liquidation" },
          ].map((row) => {
            const m = touchProbability(57.5, 57.5 * (1 - row.otm), row.d);
            return (
              <div className="tr" key={row.label}>
                <span className="name">
                  {row.d}d · {(row.otm * 100).toFixed(1)}%
                </span>
                <span className="mono">{(m.terminalProb * 100).toFixed(1)}%</span>
                <span className="mono good">{(m.touchProb * 100).toFixed(1)}%</span>
                <span className="muted small">{row.label}</span>
              </div>
            );
          })}
        </div>
        <p className="fine">
          The model is driftless GBM at 66% annualised vol (measured 2026-12-05) with a reflection
          barrier. It is not a forecast, and the app never prices from it — the market's own price
          is what you pay. It only decides where a market opens.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ tab 3 */

function DollarTab({
  inv,
  err,
  busy,
  onRecheck,
  canRecheck,
}: {
  inv: InvariantFile | null;
  err: string | null;
  busy: boolean;
  onRecheck: () => void;
  canRecheck: boolean;
}) {
  const rows = useMemo(
    () =>
      [...(inv?.markets ?? [])].sort((a, b) => {
        const ra = a.ratio ?? Infinity;
        const rb = b.ratio ?? Infinity;
        return ra - rb || a.endTs - b.endTs;
      }),
    [inv],
  );
  const okAll = inv ? inv.ok === inv.checked : false;

  return (
    <>
      <div className="card">
        <div className="split">
          <div>
            <h2>
              {inv ? (
                <span className={okAll ? "good" : "bad"}>
                  {okAll ? "100% collateral" : "INVARIANT BROKEN"} · {inv.ok}/{inv.checked}
                </span>
              ) : (
                "reading the vaults…"
              )}
            </h2>
            <p className="lede small">
              ratio = vault ÷ max(supply YES, supply NO). YES and NO are only minted 1:1 against a
              USDC deposit, so any ratio under 1.0000× is a solvency bug — and the swap that would
              cause it is rejected on chain. The header badge is this same measurement.
            </p>
            <p className="muted small">
              {inv
                ? `measured ${inv.checkedAt.slice(11, 19)}Z · slot ${inv.slot.toLocaleString("en-US")} · ${inv.withSupply ?? 0} markets carry tokens`
                : "…"}
            </p>
          </div>
          <div className="right">
            <div className={`kpi big ${inv && inv.minRatio != null && inv.minRatio >= 1 ? "good" : ""}`}>
              <span className="k">lowest ratio</span>
              <b className="v">{inv?.minRatio != null ? `${inv.minRatio.toFixed(4)}×` : "—"}</b>
            </div>
            <button className="mini" onClick={onRecheck} disabled={busy || !canRecheck}>
              {busy ? "Measuring…" : "Re-measure in this browser"}
            </button>
          </div>
        </div>
        {err && <p className="note warn">re-check failed: {err}</p>}
      </div>

      <div className="card">
        <div className="table inv-table wide">
          <div className="tr th">
            <span>Market</span>
            <span>Vault</span>
            <span>YES</span>
            <span>NO</span>
            <span>Ratio</span>
          </div>
          {rows.map((m) => (
            <div className={`tr ${m.ok ? "" : "sel"}`} key={m.marketId}>
              <span className="name">{m.name.slice(0, 34)}</span>
              <span className="mono">{m.vault.toFixed(2)}</span>
              <span className="mono">{m.yes.toFixed(2)}</span>
              <span className="mono">{m.no.toFixed(2)}</span>
              <span className={`mono ${m.ok ? "good" : "bad"}`}>
                {m.ratio === null ? "no tokens yet" : `${m.ratio.toFixed(4)}×`}
              </span>
            </div>
          ))}
          {rows.length === 0 && <div className="tr"><span className="muted">no file yet</span></div>}
        </div>
        <p className="fine">
          A market with no tokens issued owes nothing, so its ratio is not a number yet — it is
          listed rather than hidden. Rows are sorted by the lowest ratio first.
        </p>
      </div>
    </>
  );
}
