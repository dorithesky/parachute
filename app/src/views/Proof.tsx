/**
 * /proof — the receipts page.
 *
 * Everything here is copied from `proof.json`, which `scripts/make-proof.cjs`
 * builds from the keeper's own files: the catalogue with create signatures, the
 * settlement ledger with the price each resolver read, every cover bought with
 * its transaction, the hourly invariant measurement, and the last keeper runs.
 *
 * The point is not the numbers being big. It is that each one is a transaction
 * on devnet that anyone can open, and that the page says out loud how small the
 * numbers are and why.
 */
import { useEffect, useMemo, useState } from "react";
import { REPO_URL, SOLSCAN, SOLSCAN_ACCOUNT } from "../lib/constants";

interface ProofMarket {
  marketId: number;
  name: string;
  strike: number;
  endTs: number;
  rule: string;
  createdAt: string | null;
  createSig: string | null;
  createTx: string | null;
  resolved: boolean;
  winningSide: string | null;
  hidden: boolean;
}
interface Settlement {
  at: string;
  marketId: number;
  strike: number;
  pythSolUsd: number | null;
  rule: string;
  winningSide: string;
  resolveSig: string | null;
  resolveTx: string | null;
  payoutTx: string | null;
}
interface CoverBuy {
  at: string;
  marketId: number;
  name: string;
  rule: string;
  /** The side actually bought on chain ("usdcToYes" = YES tokens). */
  direction?: string | null;
  tokenSide?: "YES" | "NO" | null;
  buyer: string;
  buyerLabel: string;
  premiumUsdc: number;
  payoutUsdc: number;
  protects: string;
  note?: string;
  tx: string | null;
  txLink: string | null;
}
export interface ProofFile {
  generatedAt: string;
  cluster: string;
  program: string;
  headline: {
    markets: number;
    live: number;
    settled: number;
    settledMarkets?: number;
    claims: number;
    swaps: number;
    uniqueWallets: number;
    volumeUsdc: number;
    feesUsdc: number;
    feeToCreatorsUsdc: number;
    statsAt: string;
  };
  wallets: { signing: number; note: string };
  markets: ProofMarket[];
  settlements: Settlement[];
  covers: CoverBuy[];
  invariants: { checkedAt: string; slot: number; checked: number; ok: number; minRatio: number | null; withSupply?: number } | null;
  keeper: Record<string, any>;
}

const stamp = (iso: string | null | undefined) => (iso ? `${iso.slice(5, 10)} ${iso.slice(11, 19)}Z` : "—");
const usd = (n: number | null | undefined) =>
  n == null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function Proof() {
  const [file, setFile] = useState<ProofFile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"markets" | "settlements" | "covers">("markets");

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}proof.json?t=${Math.floor(Date.now() / 300000)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`proof.json ${r.status}`))))
      .then(setFile)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  const live = useMemo(() => (file?.markets ?? []).filter((m) => !m.hidden), [file]);
  const archived = useMemo(() => (file?.markets ?? []).filter((m) => m.hidden).length, [file]);
  const h = file?.headline;

  return (
    <section className="panel-page" data-tour="proof">
      <header className="panel-head">
        <span className="pill devnet">Proof</span>
        <h1>Every number here is a transaction</h1>
        <p className="lede">
          Markets the keeper opened, settlements with the price each resolver read, covers bought
          against real wallets, and the vault measured against what it owes. Devnet play money, on
          chain, with a signature for each line — including the lines that make the numbers look
          small.
        </p>
      </header>

      {err && <p className="note warn">proof feed: {err}</p>}

      <div className="kpis wide">
        <Kpi k="markets opened" v={h ? String(h.markets) : "—"} s={h ? `${h.live} live now` : ""} />
        <Kpi
          k="settled"
          v={h ? String(h.settled) : "—"}
          s={
            h?.settledMarkets && h.settledMarkets !== h.settled
              ? `resolver receipts · ${h.settledMarkets} markets ended`
              : "resolved by the keeper"
          }
        />
        <Kpi k="claims paid" v={h ? String(h.claims) : "—"} s="1 token = 1 mUSDC" />
        <Kpi k="swaps" v={h ? String(h.swaps) : "—"} s={h ? `${usd(h.volumeUsdc)} moved` : ""} />
        <Kpi k="signing wallets" v={h ? String(h.uniqueWallets) : "—"} s="all devnet burners" />
        <Kpi k="fees" v={h ? usd(h.feesUsdc) : "—"} s={h ? `${usd(h.feeToCreatorsUsdc)} to market creators` : ""} />
      </div>

      <div className="cards two">
        <div className="card">
          <h2>Whose wallets these are</h2>
          <p className="muted small">{file?.wallets.note}</p>
          <p className="fine">
            The counters above were measured on chain at {stamp(h?.statsAt)}. A cover buy is counted
            when its transaction moved mUSDC through a market vault, not when a button was pressed.
          </p>
        </div>
        <div className="card">
          <h2>Why the numbers are small</h2>
          <p className="muted small">
            This is a devnet submission: the collateral is mUSDC from a devnet faucet, and no real
            money can enter. The traction that matters for a judge is that the loop is real —
            {" "}open → quote → buy → settle → claim — and that the ledger above is the chain's, not a
            dashboard's.
          </p>
          <div className="links">
            <a href={`${REPO_URL}/blob/main/docs/limits.md`} target="_blank" rel="noreferrer">
              honest limits ↗
            </a>
            <a href={`${REPO_URL}/blob/main/docs/rules.md`} target="_blank" rel="noreferrer">
              settlement rules ↗
            </a>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="split">
          <h2>
            The ledger{" "}
            <span className="muted small">
              {live.length} markets{archived ? ` · ${archived} archived test markets` : ""}
            </span>
          </h2>
          <div className="tabs small" role="tablist" aria-label="Ledger">
            {(["markets", "settlements", "covers"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={`tab ${tab === t ? "on" : ""}`}
                onClick={() => setTab(t)}
              >
                {t}
                {file ? ` (${t === "markets" ? live.length : t === "settlements" ? file.settlements.length : file.covers.length})` : ""}
              </button>
            ))}
          </div>
        </div>

        {tab === "markets" && (
          <div className="table proof-table">
            <div className="tr th">
              <span>Market</span>
              <span>Rule</span>
              <span>Expiry</span>
              <span>Status</span>
              <span>Create tx</span>
            </div>
            {live.map((m) => (
              <div className="tr" key={m.marketId}>
                <span className="name">{m.name.replace(/\u0000/g, "")}</span>
                <span className={`mono ${m.rule === "expiry" ? "" : "good"}`}>{m.rule.replace("-", " ")}</span>
                <span className="mono">{stamp(m.endTs ? new Date(m.endTs * 1000).toISOString() : null)}</span>
                <span className={m.resolved ? "muted" : "good"}>{m.resolved ? (m.winningSide ? `${m.winningSide} won` : "ended") : "live"}</span>
                <span>
                  {m.createTx ? (
                    <a href={m.createTx} target="_blank" rel="noreferrer" className="mono xsmall">
                      {m.createSig?.slice(0, 8)}… ↗
                    </a>
                  ) : (
                    <span className="muted small">no sig recorded</span>
                  )}
                </span>
              </div>
            ))}
            {!file && <div className="tr"><span className="muted small">loading…</span></div>}
          </div>
        )}

        {tab === "settlements" && (
          <div className="table proof-table">
            <div className="tr th">
              <span>When</span>
              <span>Market</span>
              <span>Price read</span>
              <span>Winner</span>
              <span>Transactions</span>
            </div>
            {(file?.settlements ?? []).map((s) => (
              <div className="tr" key={`${s.marketId}-${s.at}`}>
                <span className="mono small">{stamp(s.at)}</span>
                <span className="name">
                  SOL ≥ ${s.strike} · {s.marketId}
                </span>
                <span className="mono">{s.pythSolUsd != null ? `$${s.pythSolUsd.toFixed(2)}` : "rule"}</span>
                <span className="mono good">{s.winningSide.toUpperCase()}</span>
                <span className="row-links">
                  {s.resolveTx && (
                    <a href={s.resolveTx} target="_blank" rel="noreferrer" className="mono xsmall">
                      resolve ↗
                    </a>
                  )}
                  {s.payoutTx && (
                    <a href={s.payoutTx} target="_blank" rel="noreferrer" className="mono xsmall">
                      payout ↗
                    </a>
                  )}
                </span>
              </div>
            ))}
            {(file?.settlements ?? []).length === 0 && (
              <div className="tr"><span className="muted small">no settlements yet</span></div>
            )}
          </div>
        )}

        {tab === "covers" && (
          <div className="table proof-table">
            <div className="tr th">
              <span>When</span>
              <span>Market</span>
              <span>Buyer</span>
              <span>Paid → payout</span>
              <span>tx</span>
            </div>
            {(file?.covers ?? []).map((c) => (
              <div className="tr" key={c.tx ?? c.at}>
                <span className="mono small">{stamp(c.at)}</span>
                <span className="name">{c.name.replace(/\u0000/g, "")}</span>
                <span className="mono small" title={c.buyer}>
                  {c.buyerLabel}
                  {c.tokenSide ? ` · ${c.tokenSide}` : ""}
                </span>
                <span className="mono">
                  {usd(c.premiumUsdc)} → {usd(c.payoutUsdc)}
                </span>
                <span>
                  {c.txLink ? (
                    <a href={c.txLink} target="_blank" rel="noreferrer" className="mono xsmall">
                      {c.tx?.slice(0, 8)}… ↗
                    </a>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            ))}
            {(file?.covers ?? []).length === 0 && (
              <div className="tr"><span className="muted small">no covers yet</span></div>
            )}
          </div>
        )}
      </div>

      <div className="cards two">
        <div className="card">
          <h2>The vault, measured</h2>
          {file?.invariants ? (
            <>
              <div className="kpis">
                <div className="kpi">
                  <span className="k">ratio ≥ 1</span>
                  <b className={`v ${file.invariants.ok === file.invariants.checked ? "good" : "bad"}`}>
                    {file.invariants.ok}/{file.invariants.checked}
                  </b>
                </div>
                <div className="kpi">
                  <span className="k">lowest</span>
                  <b className="v">{file.invariants.minRatio?.toFixed(4)}×</b>
                </div>
                <div className="kpi">
                  <span className="k">slot</span>
                  <b className="v">{file.invariants.slot.toLocaleString("en-US")}</b>
                </div>
              </div>
              <p className="fine">
                Measured at {stamp(file.invariants.checkedAt)}. The same rule re-runs in your browser
                on the <a href="?p=why">Why</a> page — same program, same numbers, no trust in this
                file.
              </p>
            </>
          ) : (
            <p className="muted small">loading…</p>
          )}
        </div>

        <div className="card">
          <h2>The keeper that did it</h2>
          <p className="muted small">
            A scheduled job reads the price (Pyth on-chain for the closing rule, Coinbase 1-minute
            candles for the touch rule), settles what has expired, writes the evidence into the
            transaction memo, and re-measures the vaults hourly.
          </p>
          <p className="muted small">Last runs (the log is state, kept out of git; these lines are the tail):</p>
          {(file?.keeper.runs ?? []).slice(-3).map((r: any, i: number) => (
            <p key={i} className="mono xsmall muted">
              {stamp(r.at)} · {r.actions} settle{r.actions === 1 ? "" : "s"} · spot{" "}
              {Number(r.spot).toFixed(2)}
              {(r.results ?? []).map((x: any) => ` · ${x.marketId}`).join("")}
            </p>
          ))}
          <div className="links">
            <a href={file?.keeper.lastResolveUrl ?? `${REPO_URL}/blob/main/bot/resolve-markets.cjs`} target="_blank" rel="noreferrer">
              keeper source ↗
            </a>
            {file?.keeper.touchRuleUrl && (
              <a href={file.keeper.touchRuleUrl} target="_blank" rel="noreferrer">
                touch rule ↗
              </a>
            )}
            <a href={file?.keeper.ledgerUrl ?? `${REPO_URL}/blob/main/docs/resolutions.json`} target="_blank" rel="noreferrer">
              settlement ledger ↗
            </a>
            <a href={file?.keeper.coversUrl ?? `${REPO_URL}/blob/main/docs/covers.json`} target="_blank" rel="noreferrer">
              covers ledger ↗
            </a>
          </div>
        </div>
      </div>

      <p className="fine center">
        Every transaction link goes to Solscan on <b>devnet</b>. The program is{" "}
        <a href={SOLSCAN_ACCOUNT(file?.program ?? "")} target="_blank" rel="noreferrer">
          {file?.program?.slice(0, 8) ?? "GV1FMGHR"}…
        </a>{" "}
        — the same pm-AMM program on mainnet-beta, but this deployment holds play money only.
        Generated {stamp(file?.generatedAt ?? null)}.
      </p>
    </section>
  );
}

function Kpi({ k, v, s }: { k: string; v: string; s?: string }) {
  return (
    <div className="kpi">
      <span className="k">{k}</span>
      <b className="v">{v}</b>
      {s && <span className="fine">{s}</span>}
    </div>
  );
}
