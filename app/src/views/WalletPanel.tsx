/**
 * 1 · Read your real position — wallet, pasted address, and what came back.
 *
 * The parser is live API, so the panel says three things plainly: what it read,
 * when it read it, and whether the answer still looked like the schema it knows.
 */
import { fmtPrice, fmtUsd } from "../lib/cover";
import { shortAddr, type ConnectedWallet, type InjectedWallet, type PositionLookup } from "../lib/positions";

const clock = (iso: string) => (iso ? `${iso.slice(11, 19)}Z` : "—");

export function WalletPanel({
  wallets,
  wallet,
  addr,
  setAddr,
  onRead,
  onConnect,
  onDisconnect,
  lookup,
  busy,
  posIdx,
  setPosIdx,
}: {
  wallets: InjectedWallet[];
  wallet: ConnectedWallet | null;
  addr: string;
  setAddr: (v: string) => void;
  onRead: (address: string) => void;
  onConnect: (w: InjectedWallet) => void;
  onDisconnect: () => void;
  lookup: PositionLookup | null;
  busy: boolean;
  posIdx: number;
  setPosIdx: (i: number) => void;
}) {
  return (
    <section className="card walletbox" data-tour="wallet">
      <div className="chart-head">
        <h2>1 · Read your real position</h2>
        <span className="muted small">
          read-only: Parachute never asks for a signature, a seed phrase or an approval to look
        </span>
      </div>
      <div className="wallet-row">
        {wallet ? (
          <div className="connected">
            <span className="dot ok" />
            <b>{wallet.name}</b>
            <span className="mono">{shortAddr(wallet.address)}</span>
            <button className="mini ghost" onClick={onDisconnect}>
              Disconnect
            </button>
          </div>
        ) : (
          <>
            {wallets.map((w) => (
              <button key={w.kind} className="walletbtn" onClick={() => onConnect(w)}>
                Connect {w.name}
              </button>
            ))}
            {wallets.length === 0 && (
              <span className="muted small">No wallet extension found — paste an address instead.</span>
            )}
          </>
        )}
        <div className="addrbox">
          <input
            placeholder="or paste a Solana address"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onRead(addr);
            }}
            spellCheck={false}
            aria-label="Solana address"
          />
          <button className="mini" onClick={() => onRead(addr)} disabled={busy}>
            {busy ? "Reading…" : "Read positions"}
          </button>
        </div>
      </div>

      {lookup && (
        <div className="lookup">
          <p className="muted small readat">
            Jupiter Perps API · {lookup.address.slice(0, 4)}…{lookup.address.slice(-4)} · read at{" "}
            {clock(lookup.readAt)}
            {lookup.positions.length > 0 ? ` · ${lookup.positions.length} SOL-PERP position(s)` : ""}
          </p>

          {lookup.schema === "changed" && (
            <p className="note warn schema">
              <b>Jupiter Perps changed its position schema.</b> {lookup.schemaNote ?? "The fields this parser expects were not in the answer."}{" "}
              The app shows no position rather than a wrong liquidation price.
            </p>
          )}

          {lookup.error && <p className="note warn">Could not read positions: {lookup.error}</p>}

          {lookup.ok && lookup.positions.length === 0 && lookup.otherAssets.length === 0 && (
            <p className="muted small">
              No open SOL-PERP position on this wallet in Jupiter Perps. If you trade on Phoenix or
              Drift, or use hedge mode, the position won't appear yet — use the manual fields below,
              or the presets.
            </p>
          )}

          {lookup.otherAssets.length > 0 && (
            <p className="muted small">
              {lookup.otherAssets.map((o) => `${o.symbol} ${o.side}`).join(", ")}{" "}
              {lookup.otherAssets.length > 1 ? "positions are" : "position is"} in this wallet and
              hidden: Parachute covers SOL perp only (a BTC/ETH cover would need a market this
              program does not price yet).
            </p>
          )}

          {lookup.positions.length > 0 && (
            <div className="posgrid">
              {lookup.positions.map((p, i) => (
                <button
                  key={p.positionPubkey || i}
                  className={`poscard ${i === posIdx ? "on" : ""}`}
                  onClick={() => setPosIdx(i)}
                >
                  <div className="pc-head">
                    <b>
                      SOL-PERP {p.side} · {p.leverage.toFixed(1)}x
                    </b>
                    <span className={p.pnlPct >= 0 ? "good" : "bad"}>
                      {Number.isFinite(p.pnlPct) ? `${p.pnlPct >= 0 ? "+" : ""}${p.pnlPct.toFixed(1)}%` : "—"}
                    </span>
                  </div>
                  <div className="pc-meta">
                    <span>size {fmtUsd(p.sizeUsd)}</span>
                    <span>entry {fmtPrice(p.entry)}</span>
                    <span>liq {p.liqUsd ? fmtPrice(p.liqUsd) : "—"}</span>
                  </div>
                  <div className="pc-meta">
                    <span>collateral {fmtUsd(p.collateralUsd, 2)}</span>
                    <span className="muted small">Jupiter Perps</span>
                  </div>
                </button>
              ))}
            </div>
          )}
          {lookup.positions.length > 0 && (
            <button className="mini ghost" onClick={() => setPosIdx(-1)}>
              Use a manual position instead
            </button>
          )}
        </div>
      )}
    </section>
  );
}
