/**
 * /developers — three lines to put a cover on any perp bot.
 *
 * The code on this page is not a snippet in a README: the same three lines run
 * against the live `@parachute/sdk` ESM that this page imports, with the wallet
 * the visitor is looking at substituted into it. Press "Run it here" and the
 * numbers below are what the console would print.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { REPO_URL } from "../lib/constants";

const BASE = import.meta.env.BASE_URL;
const FALLBACK_WALLET = "8LXPFBQCkN7wNtZajCg8b8gSabDTFZZUJhJRAiQoojd5";
const isAddr = (a: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);

const CLI_SAMPLE = `$ node packages/cli/bin/parachute-quote.mjs \\
    --entry 59.20 --size 10 --lev 10 --liq 53.55
{"position":{"source":"manual","side":"long","entry":59.2,"size":10,
 "leverage":10,"liquidation":53.55,"margin":59.2},
 "cover":{"market":"TOUCH SOL <= $53.4 by 12-16 00:10Z","rule":"touch-below",
 "strike":53.4,"buys":"YES","perToken":0.2983,"premium":17.6594,"payout":59.2,
 "coverage":1,"gapPct":-0.28,"model":{"touch":0.288918},"expectedCost":0.5554}}`;

export function Developers({ address }: { address: string }) {
  const wallet = isAddr(address) ? address : FALLBACK_WALLET;
  const [state, setState] = useState<"idle" | "running" | "ok" | "error">("idle");
  const [out, setOut] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const ranFor = useRef<string | null>(null);

  const code = useMemo(
    () => `import { readSolPerp, coverQuote } from "${BASE}sdk/parachute.esm.js";
const { positions: [pos] } = await readSolPerp("${wallet}");            // Jupiter Perps, read-only
const q = await coverQuote(pos, { horizon: "auto" }); // the nearest cover that pays this side`,
    [wallet],
  );

  const run = useCallback(async () => {
    setState("running");
    setErr(null);
    try {
      const sdk: any = await import(/* @vite-ignore */ `${BASE}sdk/parachute.esm.js`);
      const read = await sdk.readSolPerp(wallet);
      const pos = read.positions[0];
      if (!pos) throw new Error("that wallet has no SOL-PERP position right now");
      const q = await sdk.coverQuote(pos, { horizon: "auto" });
      setOut({ position: pos, cover: q, otherAssets: read.otherAssets });
      setState("ok");
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setState("error");
    }
  }, [wallet]);

  useEffect(() => {
    if (ranFor.current === wallet) return;
    ranFor.current = wallet;
    run();
  }, [wallet, run]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="panel-page" data-tour="developers">
      <header className="panel-head">
        <span className="pill devnet">Developers</span>
        <h1>Three lines to put a cover on any perp bot</h1>
        <p className="lede">
          <code>readSolPerp</code> reads a live position with no key and no signature.{" "}
          <code>coverQuote</code> prices the cover against the pm-AMM's own reserves. Both are one
          ESM file with no dependencies — the same file this page imports.
        </p>
      </header>

      <div className="card">
        <div className="split">
          <h2>Your three lines, with this page's wallet</h2>
          <button className="mini" onClick={copy}>
            {copied ? "copied ✓" : "Copy code"}
          </button>
        </div>
        <pre className="dev-code" aria-label="SDK example">
          <code>{code}</code>
        </pre>
        <div className="split">
          <p className="muted small">
            Wallet <span className="mono">{wallet.slice(0, 6)}…{wallet.slice(-6)}</span> · read-only
            from Jupiter Perps (mainnet) · quote from {BASE}quote.json (devnet)
          </p>
          <button className="mini" onClick={run} disabled={state === "running"}>
            {state === "running" ? "Running…" : "Run it here"}
          </button>
        </div>
      </div>

      <div className="cards two">
        <div className="card">
          <h2>What it returned</h2>
          {state === "running" && <p className="skeleton tall" aria-busy="true" />}
          {err && <p className="note warn">{err}</p>}
          {out && (
            <>
              <div className="kpis">
                <div className="kpi">
                  <span className="k">strike</span>
                  <b className="v">${out.cover.strike.toFixed(2)}</b>
                </div>
                <div className="kpi">
                  <span className="k">premium</span>
                  <b className="v">${out.cover.premium.toFixed(2)}</b>
                </div>
                <div className="kpi">
                  <span className="k">payout</span>
                  <b className="v">${out.cover.payout.toFixed(2)}</b>
                </div>
                <div className="kpi">
                  <span className="k">coverage</span>
                  <b className="v">{(out.cover.coverage * 100).toFixed(1)}%</b>
                </div>
              </div>
              <pre className="dev-code small" aria-label="SDK output">
                <code>{JSON.stringify(out.cover, null, 2)}</code>
              </pre>
            </>
          )}
          {!out && !err && state === "idle" && <p className="muted small">press “Run it here”.</p>}
        </div>

        <div className="card">
          <h2>From a shell</h2>
          <pre className="dev-code small">
            <code>{CLI_SAMPLE}</code>
          </pre>
          <p className="fine">
            <code>parachute-quote</code> prints one JSON object — the position it priced and the
            cover it found — so the next thing reading it is a bot, not a person. Same package as
            the browser: <code>packages/core</code>, <code>packages/jupiter</code>,{" "}
            <code>packages/cli</code>.
          </p>
          <div className="links">
            <a href={`${REPO_URL}/tree/main/packages`} target="_blank" rel="noreferrer">
              source ↗
            </a>
            <a href={`${BASE}sdk/parachute.esm.js`} target="_blank" rel="noreferrer">
              the ESM ↗
            </a>
            <a href={`${BASE}quote.json`} target="_blank" rel="noreferrer">
              quote.json ↗
            </a>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>The API</h2>
        <div className="table api-table">
          <div className="tr th">
            <span>Function</span>
            <span>Does</span>
            <span>Returns</span>
          </div>
          {[
            ["readSolPerp(address)", "reads SOL-PERP positions from Jupiter's public API — no key, no signature", "{ positions, otherAssets, readAt }"],
            ["coverQuote(position, opts)", "prices a cover on the nearest strike that covers the liquidation", "{ strike, premium, payout, coverage, model }"],
            ["touchProbability(spot, strike, days)", "reflection-principle barrier model at 66% vol — labelled a model", "{ terminal, touch, otmPct }"],
            ["liquidationPrice(position)", "isolated-margin liquidation price, or the exchange's value", "number"],
            ["marginOf(position)", "the most a liquidation can take", "number"],
          ].map(([a, b, c]) => (
            <div className="tr" key={a}>
              <span className="mono name">{a}</span>
              <span className="muted small">{b}</span>
              <span className="mono xsmall">{c}</span>
            </div>
          ))}
        </div>
        <p className="fine">
          The premium is always the market's own price. The model only decides where a market opens,
          and every quote reports its expected cost next to the probability it implies — a cover
          that is cheap because it rarely pays says so.
        </p>
      </div>
    </section>
  );
}
