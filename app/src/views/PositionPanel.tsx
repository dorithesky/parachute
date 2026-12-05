/**
 * 2 · The position the cover is sized to: live from Jupiter Perps, or manual.
 */
import { fmtPrice, fmtUsd, type Position, type Side } from "../lib/cover";
import type { PerpPosition } from "../lib/positions";

const PRESETS: { label: string; pos: { side: Side; size: number; leverage: number } }[] = [
  { label: "5x long", pos: { side: "long", size: 10, leverage: 5 } },
  { label: "10x long", pos: { side: "long", size: 10, leverage: 10 } },
  { label: "20x long", pos: { side: "long", size: 10, leverage: 20 } },
  { label: "10x short", pos: { side: "short", size: 10, leverage: 10 } },
];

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
}) {
  return (
    <div className="card pos">
      <h2>2 · Your position</h2>
      {exchangePosition ? (
        <>
          <div className="live-badge">
            Live from Jupiter Perps
            {walletAddr ? ` · ${walletAddr.slice(0, 4)}…${walletAddr.slice(-4)}` : walletName ? ` · ${walletName}` : ""}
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
          <label>
            Entry price
            <div className="input">
              <span>$</span>
              <input
                inputMode="decimal"
                value={entry}
                onChange={(e) => {
                  onManualEdit();
                  setEntry(e.target.value);
                }}
              />
            </div>
          </label>
          <label>
            Size (SOL)
            <div className="input">
              <input
                inputMode="decimal"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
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
              <b>{margin > 0 ? fmtUsd(posUsd) : "—"}</b>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export type { Position };
