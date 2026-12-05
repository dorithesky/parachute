/**
 * The settlement rule, written where a judge can check it.
 *
 * Every cover market carries a `rule` in the catalogue. This card prints the
 * rule as one sentence, shows what the window has printed so far (read live from
 * the same Coinbase candles the keeper settles from), and hands over the exact
 * query so "verify it yourself" is a copy-paste, not a promise.
 */
import { useEffect, useState } from "react";
import { fmtPrice } from "../lib/cover";
import { REPO_URL } from "../lib/constants";
import { fetchExtremes, ruleSentence, coinbaseQueryUrl, type Extremes } from "../lib/touch";

export function RuleCard({
  marketId,
  rule,
  strike,
  endTs,
  windowStart,
  compact = false,
}: {
  marketId: number;
  rule: string;
  strike: number;
  endTs: number;
  windowStart?: number;
  compact?: boolean;
}) {
  const touch = rule === "touch-below" || rule === "touch-above";
  const [observed, setObserved] = useState<Extremes | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const start = windowStart ?? undefined;
  const query = start ? coinbaseQueryUrl(start, Math.min(endTs, Date.now() / 1000)) : null;

  const check = async () => {
    if (!start) return;
    setBusy(true);
    setErr(null);
    try {
      setObserved(await fetchExtremes(start, Math.min(endTs, Date.now() / 1000)));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  // Read the window once when the card appears; the button re-reads on demand.
  useEffect(() => {
    if (!touch || !start) return;
    let stop = false;
    setBusy(true);
    fetchExtremes(start, Math.min(endTs, Date.now() / 1000))
      .then((x) => !stop && setObserved(x))
      .catch((e) => !stop && setErr(String(e?.message ?? e)))
      .finally(() => !stop && setBusy(false));
    return () => {
      stop = true;
    };
  }, [touch, start, endTs, marketId]);

  const copy = async () => {
    if (!query) return;
    try {
      await navigator.clipboard.writeText(query);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className={`rule-card ${compact ? "compact" : ""}`} data-tour="rule">
      <div className="rule-head">
        <b>{touch ? "Touch rule" : "Closing-price rule"}</b>
        <span className={`pill ${touch ? "good" : "muted"}`}>
          {touch ? "settles on the barrier" : "settles at expiry"}
        </span>
      </div>
      <p className="rule-sentence">{ruleSentence(touch ? (rule as any) : "expiry", strike, endTs, start)}</p>

      {touch && (
        <div className="rule-observe">
          {observed ? (
            <>
              <span>
                <b className={observed.min <= strike ? "good" : ""}>{fmtPrice(observed.min)}</b> lowest
                at {observed.minAt.slice(11, 16)}Z ·{" "}
                <b>{fmtPrice(observed.max)}</b> highest
              </span>
              <span className="muted small">
                {observed.samples} one-minute candles ·{" "}
                {observed.min <= strike ? "the barrier has been touched" : "not touched yet"}
              </span>
            </>
          ) : (
            <span className="muted small">{busy ? "reading the window…" : "window not read yet"}</span>
          )}
          <button className="mini ghost" onClick={check} disabled={busy || !start}>
            {busy ? "checking…" : "re-check now"}
          </button>
        </div>
      )}

      {err && <p className="note warn">Coinbase read failed: {err}</p>}

      <div className="rule-links">
        {query && (
          <>
            <a href={query} target="_blank" rel="noreferrer" className="mono small">
              the exact query ↗
            </a>
            <button className="mini ghost" onClick={copy}>
              {copied ? "copied" : "copy query"}
            </button>
          </>
        )}
        <a href={`${REPO_URL}/blob/main/docs/rules.md`} className="small">
          rule docs ↗
        </a>
      </div>
      <p className="fine">
        {touch
          ? "One-minute candles, Coinbase spot, and the keeper signs the verdict. What that cannot do: catch a spike inside one minute, match your perp venue's feed, or stop a keeper from lying — which is why the rule, the data source and the tx memo are all public."
          : null}
      </p>
    </div>
  );
}
