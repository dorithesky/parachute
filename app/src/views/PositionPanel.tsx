/**
 * Your position — read live from Jupiter Perps, or set by hand with the two
 * controls that matter: leverage and size. A slider is a thing you touch; a
 * text field is a thing you fill in. The coverage meter beside them says, in
 * the same breath, how much of this margin the selected cover can actually pay.
 */
import { fmtPrice, fmtUsd, type Position, type Side } from "../lib/cover";
import type { PerpPosition } from "../lib/positions";

const PRESETS: { label: string; pos: { side: Side; size: number; leverage: number } }[] = [
  { label: "5x long", pos: { side: "long", size: 10, leverage: 5 } },
  { label: "10x long", pos: { side: "long", size: 10, leverage: 10 } },
  { label: "20x long", pos: { side: "long", size: 10, leverage: 20 } },
  { label: "10x short", pos: { side: "short", size: 10, leverage: 10 } },
];

const LEV_MIN = 1;
const LEV_MAX = 25;
const SIZE_MIN = 0.1;
const SIZE_MAX = 100;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fill = (v: number, lo: number, hi: number) => `${((clamp(v, lo, hi) - lo) / (hi - lo)) * 100}%`;

export function PositionPanel({
  exchangePosition,
  walletName,
  walletAddr,
  side,
  setSide,
  entry,
  setEntry,
  size,
  setSize,
  leverage,
  setLeverage,
  onManualEdit,
  liq,
  margin,
  posUsd,
  coverage,
}: {
  exchangePosition: PerpPosition | null;
  walletName?: string;
  walletAddr?: string;
  side: Side;
  setSide: (s: Side) => void;
  entry: string;
  setEntry: (v: string) => void;
  size: string;
  setSize: (v: string) => void;
  leverage: string;
  setLeverage: (v: string) => void;
  onManualEdit: () => void;
  liq: number;
  margin: number;
  posUsd: number;
  /** 0..1 — the selected cover's payout over this margin. */
  coverage: number;
}) {
  const lev = clamp(Number(leverage) || 1, LEV_MIN, LEV_MAX);
  const sz = clamp(Number(size) || 0.1, SIZE_MIN, SIZE_MAX);
  const pct = Math.round(clamp(coverage, 0, 1) * 100);
  const partial = pct < 100;

  return (
    <div className="card pos" data-tour="position">
      <h2>Your position</h2>
      {exchangePosition ? (
        <>
          <div className="live-badge">
            Live from Jupiter Perps
            {walletAddr
              ? ` · ${walletAddr.slice(0, 4)}…${walletAddr.slice(-4)}`
              : walletName
                ? ` · ${walletName}`
                : ""}
          </div>
          <div className="derived">
            <div>
              <span>Side</span>
              <b>{exchangePosition.side.toUpperCase()}</b>
            </div>
            <div>
              <span>Entry</span>
              <b>{fmtPrice(exchangePosition.entry)}</b>
            </div>
            <div>
              <span>Size</span>
              <b>
                {exchangePosition.size.toFixed(2)} SOL · {fmtUsd(exchangePosition.sizeUsd)}
              </b>
            </div>
            <div>
              <span>Liquidation price</span>
              <b className="bad">{liq > 0 ? fmtPrice(liq) : "—"}</b>
            </div>
            <div>
              <span>Collateral at risk</span>
              <b>{margin > 0 ? fmtUsd(margin, 2) : "—"}</b>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="seg">
            <button className={side === "long" ? "on" : ""} onClick={() => setSide("long")}>
              Long
            </button>
            <button className={side === "short" ? "on" : ""} onClick={() => setSide("short")}>
              Short
            </button>
          </div>

          <div className="control">
            <div className="control-head">
              <span>Leverage</span>
              <span>
                <b>{lev % 1 === 0 ? lev.toFixed(0) : lev.toFixed(1)}×</b>
              </span>
            </div>
            <div className="control-row">
              <input
                className="slider"
                type="range"
                min={LEV_MIN}
                max={LEV_MAX}
                step={0.5}
                value={lev}
                style={{ ["--fill" as string]: fill(lev, LEV_MIN, LEV_MAX) }}
                onChange={(e) => {
                  onManualEdit();
                  setLeverage(String(Number(e.target.value)));
                }}
                aria-label="Leverage"
              />
              <div className="num-input">
                <input
                  inputMode="decimal"
                  value={leverage}
                  onChange={(e) => {
                    onManualEdit();
                    setLeverage(e.target.value);
                  }}
                  aria-label="Leverage, exact"
                />
                <span>×</span>
              </div>
            </div>
          </div>

          <div className="control">
            <div className="control-head">
              <span>Position size</span>
              <span className="hint">
                {margin > 0 ? `${fmtUsd(margin, 2)} margin` : ""}
              </span>
            </div>
            <div className="control-row">
              <input
                className="slider"
                type="range"
                min={SIZE_MIN}
                max={SIZE_MAX}
                step={0.1}
                value={sz}
                style={{ ["--fill" as string]: fill(sz, SIZE_MIN, SIZE_MAX) }}
                onChange={(e) => {
                  onManualEdit();
                  setSize(String(Number(e.target.value)));
                }}
                aria-label="Position size in SOL"
              />
              <div className="num-input">
                <input
                  inputMode="decimal"
                  value={size}
                  onChange={(e) => {
                    onManualEdit();
                    setSize(e.target.value);
                  }}
                  aria-label="Position size, exact"
                />
                <span>SOL</span>
              </div>
            </div>
          </div>

          <div className="control">
            <div className="control-head">
              <span>Entry price</span>
            </div>
            <div className="num-input">
              <span>$</span>
              <input
                inputMode="decimal"
                value={entry}
                onChange={(e) => {
                  onManualEdit();
                  setEntry(e.target.value);
                }}
                aria-label="Entry price"
              />
            </div>
          </div>

          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                className={
                  side === p.pos.side && Number(leverage) === p.pos.leverage ? "chip on" : "chip"
                }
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
              <span>Notional</span>
              <b>{margin > 0 ? fmtUsd(posUsd) : "—"}</b>
            </div>
          </div>
        </>
      )}

      <div className={`meter ${partial ? "partial" : ""}`} aria-live="polite">
        <div className="meter-head">
          <span>Cover pays for this margin</span>
          <b>{pct}%</b>
        </div>
        <div className="meter-bar" aria-hidden>
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="meter-ticks" aria-hidden>
          <span>0</span>
          <span>50</span>
          <span>100%</span>
        </div>
      </div>
    </div>
  );
}

export type { Position };
