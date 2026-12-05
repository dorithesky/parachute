// Move mUSDC from the demo (burner) wallets to the builder so one wallet can
// seed several deep markets. Devnet play money only.
//   node scripts/consolidate-usdc.cjs <amountPerWallet>
const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync, createTransferInstruction } = require("@solana/spl-token");
const { Transaction } = require("@solana/web3.js");
const bs58 = require("bs58").default || require("bs58");

const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

(async () => {
  const per = Number(process.argv[2] || 500) * 1e6;
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const builder = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))),
  );
  const dest = getAssociatedTokenAddressSync(USDC_MINT, builder.publicKey);
  const pool = JSON.parse(fs.readFileSync(__dirname + "/../app/public/burner-pool.json", "utf8"));
  for (const secret of pool.wallets) {
    const kp = Keypair.fromSecretKey(bs58.decode(secret));
    const ata = getAssociatedTokenAddressSync(USDC_MINT, kp.publicKey);
    let bal = 0;
    try {
      bal = Math.floor((await conn.getTokenAccountBalance(ata)).value.uiAmount * 1e6);
    } catch {
      continue;
    }
    const amount = Math.min(per, Math.max(0, bal - 50_000_000)); // keep 50 mUSDC for demo buys
    if (amount < 1_000_000) {
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} skip (${(bal / 1e6).toFixed(0)} mUSDC)`);
      continue;
    }
    try {
      const tx = new Transaction().add(createTransferInstruction(ata, dest, kp.publicKey, amount));
      const sig = await conn.sendTransaction(tx, [kp]);
      await conn.confirmTransaction(sig, "confirmed");
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} sent ${(amount / 1e6).toFixed(0)} mUSDC ${sig.slice(0, 10)}`);
    } catch (e) {
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} failed: ${(e.message || "").split("\n")[0]}`);
    }
  }
  const total = await conn.getTokenAccountBalance(dest).then((b) => b.value.uiAmount).catch(() => 0);
  console.log(`builder mUSDC now ${total}`);
})();
