// Quote a NO/YES buy on one devnet market and show the price impact.
//   node scripts/quote-market.cjs <marketId> <usdc> [usdc...]
const { Connection, PublicKey, Keypair } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, capitalPhi, phi } = require("@pm-amm/sdk/math");
const fs = require("fs");

const FEE_BPS = 200, Z = 5.9;
const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, inc) { let lo = -40, hi = 40; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (inc ? f(m) < target : f(m) > target) lo = m; else hi = m; } return (lo + hi) / 2; }
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => { const u = solveU((v) => base(v) - v, x / L, false); return x + u * L; };
const clamp = (z) => Math.max(-Z, Math.min(Z, z));

function st(m, now = Math.floor(Date.now() / 1000)) {
  const endTs = m.endTs.toNumber(), l0 = i80f48ToNumber(m.lZero);
  const L = l0 * Math.sqrt(Math.max(endTs - now, 1));
  const s = L / (l0 * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1)));
  return { x: i80f48ToNumber(m.reserveYes) * s, y: i80f48ToNumber(m.reserveNo) * s, L, endTs };
}
const price = (x, y, L) => capitalPhi((y - x) / L);

function buyNo(s, usdc) {
  const inFee = Math.floor((usdc * FEE_BPS) / 1e4), d = usdc - inFee;
  const out = d + (s.y - yFromX(s.x + d, s.L));
  return { out, x2: s.x + d, y2: yFromX(s.x + d, s.L) };
}
function buyYes(s, usdc) {
  const inFee = Math.floor((usdc * FEE_BPS) / 1e4), d = usdc - inFee;
  const out = d + (s.x - xFromY(s.y + d, s.L));
  return { out, x2: xFromY(s.y + d, s.L), y2: s.y + d };
}

(async () => {
  const id = Number(process.argv[2]);
  const amounts = process.argv.slice(3).map(Number);
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))));
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const cl = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" }),
    new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
  const m = await cl.fetchMarket(cl.marketPda(id));
  const s = st(m);
  const p0 = price(s.x, s.y, s.L);
  console.log(`market ${id} ${Buffer.from(m.name).toString("utf8").replace(/\0/g, "")}`);
  console.log(`  YES ${(p0 * 100).toFixed(1)}% · x=${(s.x / 1e6).toFixed(1)} y=${(s.y / 1e6).toFixed(1)} L=${(s.L / 1e6).toFixed(0)}m · ${((s.endTs - Date.now() / 1000) / 86400).toFixed(2)}d`);
  for (const a of amounts) {
    const usdc = a * 1e6;
    const no = buyNo(s, usdc), yes = buyYes(s, usdc);
    const pNo = price(no.x2, no.y2, s.L), pYes = price(yes.x2, yes.y2, s.L);
    console.log(`  $${a}: NO out ${(no.out / 1e6).toFixed(2)} (${(a / (no.out / 1e6)).toFixed(3)}$/$1, YES ${(p0 * 100).toFixed(1)}→${(pNo * 100).toFixed(1)}%) · YES out ${(yes.out / 1e6).toFixed(2)} (${(a / (yes.out / 1e6)).toFixed(3)}$/$1, YES ${(p0 * 100).toFixed(1)}→${(pYes * 100).toFixed(1)}%)`);
  }
})();
