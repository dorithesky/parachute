// Print live cover markets with their on-chain state and the cost of a small
// NO/YES buy (the number a first-time visitor would see). Devnet read-only.
//   node scripts/inspect-markets.cjs [maxUsdc]
const { Connection, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, capitalPhi, phi } = require("@pm-amm/sdk/math");
const fs = require("fs");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FEE_BPS = 200;
const Z_CLAMP = 5.9;

function marketState(m, now = Math.floor(Date.now() / 1000)) {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const price = lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, endTs, secondsLeft: Math.max(endTs - now, 0) };
}

const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, inc) {
  let lo = -40, hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (inc ? f(mid) < target : f(mid) > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => { const u = solveU((v) => base(v) - v, x / L, false); return x + u * L; };
const clamp = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));

function quote(s, dir, amountIn) {
  const { x, y, lEff: L } = s;
  const usdcIn = dir === "usdcToYes" || dir === "usdcToNo";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10000) : 0;
  const dIn = amountIn - feeIn;
  let gross;
  switch (dir) {
    case "usdcToYes": gross = dIn + (x - xFromY(y + dIn, L)); break;
    case "usdcToNo": gross = dIn + (y - yFromX(x + dIn, L)); break;
    case "yesToUsdc": gross = y - L * base(clamp((y - x - dIn) / L)); break;
    case "noToUsdc": { const z = clamp((y - x + dIn) / L); gross = x - L * (base(z) - z); break; }
    case "yesToNo": gross = y - yFromX(x + dIn, L); break;
    case "noToYes": gross = x - xFromY(y + dIn, L); break;
  }
  return Math.max(Math.floor(gross), 0) / 1e6;
}

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const anyKp = (() => {
    const raw = JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"));
    return require("@solana/web3.js").Keypair.fromSecretKey(Uint8Array.from(raw));
  })();
  const client = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(anyKp), { commitment: "confirmed" }),
    PROGRAM_ID, USDC_MINT,
  );
  const catalog = JSON.parse(fs.readFileSync(__dirname + "/../app/public/markets.json", "utf8"));
  const size = Number(process.argv[2] || 3) * 1e6;
  for (const e of catalog) {
    if (e.hidden) continue;
    const m = await client.fetchMarket(client.marketPda(e.marketId)).catch(() => null);
    if (!m) { console.log(e.marketId, e.strike, "unreadable"); continue; }
    const s = marketState(m);
    if (m.resolved || s.secondsLeft <= 0) { console.log(e.marketId, e.strike, "ended", m.resolved ? "resolved" : ""); continue; }
    const noOut = quote(s, "usdcToNo", size);
    const yesOut = quote(s, "usdcToYes", size);
    const days = (s.secondsLeft / 86400).toFixed(2);
    console.log(
      `${e.marketId} $${e.strike} ${days}d YES ${(s.price * 100).toFixed(1)}% | x=${s.x.toFixed(0)} y=${s.y.toFixed(0)} L=${s.lEff.toFixed(0)} | ` +
      `$${(size / 1e6).toFixed(0)} buys NO ${noOut.toFixed(2)} (${(size / 1e6 / noOut).toFixed(3)}$/$1) / YES ${yesOut.toFixed(2)} (${(size / 1e6 / yesOut).toFixed(3)}$/$1)`,
    );
  }
})();
