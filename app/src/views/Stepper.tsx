/**
 * The transaction, opened up: quote → simulate → sign → send → confirm → Solscan.
 *
 * Most apps hide these behind a spinner. A judge's question is "does this work
 * end to end?", so every stage is shown with its own evidence: the quote from
 * the on-chain curve, the program's simulation verdict and compute units, the
 * signature, the confirmation, and the explorer link. A failure at any stage
 * stops there and says which stage it was; retry rebuilds from a fresh blockhash.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Connection, Keypair } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import { fmtPrice, fmtUsd, type CoverOption } from "../lib/cover";
import { minOutput, quoteSwap } from "../lib/helpers";
import type { LiveMarket } from "../lib/markets";
import { SOLSCAN } from "../lib/constants";
import { buildSwapTx, simulateUnsigned } from "../lib/txbuild";

type State = "idle" | "run" | "ok" | "fail";

interface Step {
  key: string;
  label: string;
  state: State;
  detail: string;
  ms?: number;
}

const STEPS: { key: string; label: string; blurb: string }[] = [
  { key: "quote", label: "Quote", blurb: "read the pm-AMM curve for this exact trade" },
  { key: "simulate", label: "Simulate", blurb: "run it against the program without sending" },
  { key: "sign", label: "Sign", blurb: "one signature, from the demo wallet" },
  { key: "send", label: "Send", blurb: "broadcast to devnet" },
  { key: "confirm", label: "Confirm", blurb: "wait for the cluster to include it" },
  { key: "solscan", label: "Solscan", blurb: "the receipt, public" },
];

export function Stepper({
  open,
  onClose,
  client,
  connection,
  signer,
  selected,
  market,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  client: PmAmmClient | null;
  connection: Connection;
  signer: Keypair | null;
  selected: CoverOption | null;
  market: LiveMarket | null;
  onDone: () => void;
}) {
  const [steps, setSteps] = useState<Step[]>(() => blank());
  const [sig, setSig] = useState<string | null>(null);
  const [awaitingSign, setAwaitingSign] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const running = useRef(false);
  const armed = useRef(false);

  const reset = useCallback(() => {
    setSteps(blank());
    setSig(null);
    setErr(null);
    setAwaitingSign(false);
    running.current = false;
  }, []);

  const mark = (key: string, state: State, detail: string, ms?: number) =>
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, state, detail, ms } : s)));

  const run = useCallback(async () => {
    if (!client || !selected || !market || !signer || running.current) return;
    running.current = true;
    setErr(null);
    setSig(null);
    setAwaitingSign(false);
    const direction = selected.direction;
    const amountIn = selected.premiumMicro;

    const step = async (key: string, fn: () => Promise<string>) => {
      const t0 = performance.now();
      mark(key, "run", "…");
      try {
        const detail = await fn();
        mark(key, "ok", detail, Math.round(performance.now() - t0));
        return true;
      } catch (e: any) {
        const msg = why(e);
        mark(key, "fail", msg);
        setErr(msg);
        running.current = false;
        return false;
      }
    };

    let quoteOut = 0;
    let minOut = 0;
    const quoteOk = await step("quote", async () => {
      const q = quoteSwap(market.account, direction, amountIn);
      quoteOut = q.out;
      minOut = minOutput(q);
      return `${fmtUsd(amountIn / 1e6, 2)} → ${(q.out / 1e6).toFixed(2)} tokens · min ${(minOut / 1e6).toFixed(2)} · fee ${fmtUsd(q.fee / 1e6, 2)}`;
    });
    if (!quoteOk) return;

    let txRef: Awaited<ReturnType<typeof buildSwapTx>> | null = null;
    const simOk = await step("simulate", async () => {
      txRef = await buildSwapTx(client, {
        market: market.pda,
        account: market.account,
        direction,
        amountInMicro: amountIn,
        minOutputMicro: minOut,
        owner: signer.publicKey,
      });
      const sim = await simulateUnsigned(client, txRef.tx);
      if (!sim.ok) throw new Error(`program would reject it: ${JSON.stringify(sim.err)}`);
      return `${sim.unitsConsumed.toLocaleString("en-US")} CU · ${txRef.instructionCount} instructions · no signature sent`;
    });
    if (!simOk || !txRef) return;

    // Stop here and wait for the one click that means "spend my money".
    mark("sign", "idle", "ready — press Sign & send");
    setAwaitingSign(true);
    running.current = false;
  }, [client, selected, market, signer]);

  const signAndSend = useCallback(async () => {
    if (!client || !selected || !market || !signer || running.current) return;
    running.current = true;
    setAwaitingSign(false);
    const direction = selected.direction;
    const amountIn = selected.premiumMicro;
    const t0 = performance.now();
    try {
      const q = quoteSwap(market.account, direction, amountIn);
      const { tx } = await buildSwapTx(client, {
        market: market.pda,
        account: market.account,
        direction,
        amountInMicro: amountIn,
        minOutputMicro: minOutput(q),
        owner: signer.publicKey,
      });
      mark("sign", "run", "…");
      tx.sign(signer);
      mark("sign", "ok", `signed by ${signer.publicKey.toBase58().slice(0, 6)}…`, Math.round(performance.now() - t0));

      mark("send", "run", "…");
      const sig = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
      setSig(sig);
      mark("send", "ok", `${sig.slice(0, 16)}…`);

      mark("confirm", "run", "…");
      const conf = await connection.confirmTransaction(
        { signature: sig, blockhash: tx.recentBlockhash!, lastValidBlockHeight: tx.lastValidBlockHeight! },
        "confirmed",
      );
      if (conf.value.err) throw new Error(`confirmation error ${JSON.stringify(conf.value.err)}`);
      mark("confirm", "ok", "confirmed on devnet");

      mark("solscan", "ok", "open the receipt");
      running.current = false;
      onDone();
    } catch (e: any) {
      const msg = why(e);
      setErr(msg);
      setSteps((prev) =>
        prev.map((s) => (s.state === "run" ? { ...s, state: "fail" as State, detail: msg.slice(0, 160) } : s)),
      );
      running.current = false;
    }
  }, [client, selected, market, signer, connection, onDone]);

  useEffect(() => {
    if (!open) {
      reset();
      armed.current = false;
      return;
    }
    // Quote + simulate once per opening. The parent re-renders every 15s (the
    // "now" tick), which changes `run`'s identity; re-running here would wipe
    // the steps mid-flight and look like a failure.
    if (armed.current) return;
    armed.current = true;
    void run();
  }, [open, run, reset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !selected) return null;
  const done = steps.every((s) => s.state === "ok");

  return (
    <div className="modal-back" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal stepper" onClick={(e) => e.stopPropagation()}>
        <div className="chart-head">
          <h2>Buy {selected.days < 1.6 ? "48h" : `${Math.round(selected.days)}d`} cover · {fmtPrice(selected.strike)}</h2>
          <button className="mini ghost" onClick={onClose}>
            Close (Esc)
          </button>
        </div>
        <p className="muted small">
          {selected.side === "no" ? "NO" : "YES"} on “{selected.name}” · payout {fmtUsd(selected.payout, 2)} · premium{" "}
          {fmtUsd(selected.premium, 2)} · {(selected.priceBefore * 100).toFixed(0)}% YES now
        </p>

        <ol className="step-list">
          {STEPS.map((meta) => {
            const s = steps.find((x) => x.key === meta.key)!;
            return (
              <li key={meta.key} className={`step ${s.state}`}>
                <span className="step-dot" aria-hidden="true" />
                <div className="step-body">
                  <b>{meta.label}</b>
                  <span className="muted small">{s.detail || meta.blurb}</span>
                </div>
                {s.ms !== undefined && <span className="step-ms muted small">{s.ms} ms</span>}
              </li>
            );
          })}
        </ol>

        {err && <p className="note warn">{err}</p>}

        <div className="stepper-actions">
          {awaitingSign && (
            <button className="buy" onClick={signAndSend}>
              Sign &amp; send — {fmtUsd(selected.premium, 2)} from the demo wallet
            </button>
          )}
          {sig ? (
            <a className="buy ghost" href={SOLSCAN(sig)} target="_blank" rel="noreferrer">
              {done ? "Done — open on Solscan ↗" : "Open on Solscan ↗"}
            </a>
          ) : (
            !awaitingSign && (
              <button className="mini ghost" onClick={run}>
                retry
              </button>
            )
          )}
        </div>
        <p className="fine">
          Every stage above is the real thing on devnet: play-money mUSDC, a real
          pm-AMM program, a real signature. The simulate stage is what the program itself answers
          before anything is signed.
        </p>
      </div>
    </div>
  );
}

/** An error's one-line reason; a thrown object with no message still names itself. */
function why(e: any): string {
  return String(e?.message || e?.name || e || "failed").split("\n")[0].slice(0, 160);
}

function blank(): Step[] {
  return STEPS.map((s) => ({ key: s.key, label: s.label, state: "idle" as State, detail: "" }));
}
