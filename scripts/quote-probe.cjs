// quick capacity probe: exact pm-AMM quote for buying cover tokens
const { Connection, PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, capitalPhi, phi } = require("@pm-amm/sdk/math");

const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, increasing) {
  let lo = -40, hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => x + solveU((v) => base(v) - v, x / L, false) * L;

function state(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const l0 = i80f48ToNumber(m.lZero);
  const L = l0 * Math.sqrt(Math.max(endTs - now, 1));
  const Llast = l0 * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (L / Llast);
  const y = i80f48ToNumber(m.reserveNo) * (L / Llast);
  return { x, y, L, p: capitalPhi((y - x) / L) };
}

function quote(direction, s, amountIn) {
  const fee = Math.floor((amountIn * 200) / 10000);
  const d = amountIn - fee;
  const { x, y, L } = s;
  const clamp = (z) => Math.max(-5.9, Math.min(5.9, z));
  let out;
  if (direction === "usdcToNo") out = d + (y - yFromX(x + d, L));
  else if (direction === "usdcToYes") out = d + (x - xFromY(y + d, L));
  else if (direction === "noToUsdc") out = Math.max(0, x - L * (base(clamp((y - x + d) / L)) - clamp((y - x + d) / L)));
  return Math.max(0, Math.floor(out));
}

(async () => {
  const c = new Connection("https://api.devnet.solana.com", "confirmed");
  const cl = PmAmmClient.readOnly(
    c,
    new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
    new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  );
  for (const id of process.argv.slice(2).map(Number)) {
    const m = await cl.fetchMarket(cl.marketPda(id));
    const s = state(m);
    const name = Buffer.from(m.name).toString().replace(/\u0000/g, "");
    console.log(`\n${name}  YES ${(s.p * 100).toFixed(2)}%  L ${s.L.toFixed(0)}  x ${s.x.toFixed(1)}  y ${s.y.toFixed(1)}`);
    for (const usdc of [1, 3, 5, 10, 20, 40]) {
      const tokens = quote("usdcToNo", s, usdc * 1e6) / 1e6;
      console.log(`  buy NO with $${usdc}: ${tokens.toFixed(2)} tokens (avg ${(usdc / (tokens || 1)).toFixed(3)} per token)`);
    }
  }
})();
